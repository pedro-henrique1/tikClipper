import 'dotenv/config';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import path from 'path';
import { RabbitMQService } from './services/rabbitmq.service.js';
import { RedisService } from './services/redis.service.js';
import { logger } from './services/logger.service.js';
import { DownloadService } from './services/download.service.js';
import { Pipeline } from './pipeline/index.js';
import { getVideoOutputDir, QUEUE_NAMES } from './config/index.js';
import type { Clip, QueueTaskMessage } from './types/index.js';

class JobCancelledError extends Error {
    constructor(jobId: string) {
        super(`Job ${jobId} cancelado pelo usuário`);
        this.name = 'JobCancelledError';
    }
}

const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://localhost:5672';

function getWorkerQueues(): string[] {
    if (process.env.WORKER_QUEUES) {
        return process.env.WORKER_QUEUES.split(',')
            .map((q) => q.trim())
            .filter(Boolean);
    }
    return Array.from(new Set(Object.values(QUEUE_NAMES)));
}

async function bootstrap() {
    logger.info('Starting Worker...');

    const rabbitmq = new RabbitMQService(RABBITMQ_URL);
    const redis = new RedisService();
    const downloadService = new DownloadService();
    const pipeline = new Pipeline();

    let activeJobId: string | null = null;
    let activeAbortController: AbortController | null = null;
    let unsubscribeCancel: (() => Promise<void>) | null = null;

    try {
        await rabbitmq.connect();

        unsubscribeCancel = await redis.subscribeCancellation((cancelledJobId) => {
            if (activeJobId && activeJobId === cancelledJobId && activeAbortController) {
                logger.warn(`Cancelamento instantâneo recebido via Pub/Sub para o job ${cancelledJobId}. Abortando processos...`);
                activeAbortController.abort(new JobCancelledError(cancelledJobId));
            }
        });

        const queues = getWorkerQueues();
        logger.info({ queues }, 'Worker connected to RabbitMQ. Listening on queues.');

        const handleMessage = async (msg: QueueTaskMessage) => {
            logger.info({ msg }, 'Received message from queue');

            if (msg.id) {
                const currentJob = await redis.getJobStatus(msg.id);
                if (currentJob && currentJob.status === 'FAILED' && currentJob.error === 'Cancelado pelo usuário') {
                    logger.info(`Job ${msg.id} foi cancelado pelo usuário. Descartando mensagem.`);
                    return; 
                }
            }

            const abortController = new AbortController();
            activeJobId = msg.id ?? null;
            activeAbortController = abortController;

            const ensureNotCancelled = async () => {
                if (abortController.signal.aborted) {
                    throw abortController.signal.reason ?? new JobCancelledError(msg.id);
                }
                if (msg.id) {
                    const currentJob = await redis.getJobStatus(msg.id);
                    if (currentJob && currentJob.status === 'FAILED' && currentJob.error === 'Cancelado pelo usuário') {
                        const err = new JobCancelledError(msg.id);
                        abortController.abort(err);
                        throw err;
                    }
                }
            };

            const updateStatus = async (
                status: 'PROCESSING' | 'COMPLETED' | 'FAILED',
                fields?: Record<string, any>
            ) => {
                if (msg.id) {
                    try {
                        await ensureNotCancelled();
                        await redis.setJobStatus(msg.id, status, fields);
                    } catch (err) {
                        if (err instanceof JobCancelledError) throw err;
                        logger.error({ err }, 'Error updating progress in Redis');
                    }
                }
            };

            let cancellationCheckInterval: NodeJS.Timeout | null = null;
            if (msg.id) {
                cancellationCheckInterval = setInterval(async () => {
                    try {
                        const currentJob = await redis.getJobStatus(msg.id);
                        if (currentJob && currentJob.status === 'FAILED' && currentJob.error === 'Cancelado pelo usuário') {
                            logger.warn(`Job ${msg.id} foi cancelado pelo usuário. Abortando processos em andamento.`);
                            abortController.abort(new JobCancelledError(msg.id));
                            if (cancellationCheckInterval) clearInterval(cancellationCheckInterval);
                        }
                    } catch (err) {
                        logger.error({ err }, 'Erro ao verificar cancelamento do job periodicamente');
                    }
                }, 5000);
            }

            await updateStatus('PROCESSING', { startedAt: Date.now() });

            try {
                switch (msg.type) {
                    case 'download': {
                        const downloadUrl = msg.url || msg.inputPath;
                        logger.info(`Iniciando download da URL: ${downloadUrl}`);
                        await downloadService.downloadVideo(
                            downloadUrl,
                            process.env.VIDEOS_DIR || './videos',
                            abortController.signal,
                        );
                        logger.info('Download finalizado com sucesso!');
                        break;
                    }
                    case 'cut': {
                        const inputPath = msg.inputPath || msg.url || '';
                        logger.info(`Iniciando corte do video: ${inputPath}`);
                        await pipeline.run(inputPath, {
                            karaoke: msg.karaoke ?? true,
                            ...(msg.targetClips ? { targetClips: msg.targetClips } : {}),
                            ...(msg.minDuration ? { minClipDuration: msg.minDuration } : {}),
                            ...(msg.maxDuration ? { maxClipDuration: msg.maxDuration } : {}),
                            ...(msg.upload && msg.cookiesPath
                                ? {
                                      upload: true,
                                      uploadConfig: {
                                          platform: 'tiktok',
                                          cookiesPath: msg.cookiesPath,
                                          caption: msg.caption,
                                      },
                                  }
                                : {}),
                        }, (stage, percent) => {
                            if (abortController.signal.aborted) return;
                            void updateStatus('PROCESSING', {
                                [`${stage}Progress`]: percent
                            }).catch(() => {});
                        }, abortController.signal);
                        logger.info('Corte finalizado com sucesso!');
                        break;
                    }
                    case 'render': {
                        const inputPath = msg.inputPath || msg.url || '';
                        logger.info(`Iniciando renderização do video: ${inputPath}`);

                        const absolutePath = path.resolve(process.cwd(), inputPath);
                        const outputDir = getVideoOutputDir(absolutePath);
                        const clipsJsonPath = path.join(outputDir, "clips.json");

                        if (!existsSync(clipsJsonPath)) {
                            throw new Error(`clips.json não encontrado em ${clipsJsonPath}`);
                        }

                        const clips: Clip[] = JSON.parse(await readFile(clipsJsonPath, "utf-8"));

                        await updateStatus('PROCESSING', {
                            detectProgress: 100,
                            transcribeProgress: 0,
                            renderProgress: 0
                        });

                        await pipeline.render(
                            absolutePath,
                            clips,
                            msg.karaoke !== false,
                            (stage, percent) => {
                                if (abortController.signal.aborted) return;
                                void updateStatus('PROCESSING', {
                                    [`${stage}Progress`]: percent
                                }).catch(() => {});
                            },
                            abortController.signal,
                        );

                        logger.info('Renderização finalizada com sucesso!');
                        break;
                    }
                    default:
                        logger.warn(`Unknown message type: ${msg.type}`);
                }

                await ensureNotCancelled();
                await updateStatus('COMPLETED', { completedAt: Date.now() });
            } catch (error: any) {
                if (
                    error instanceof JobCancelledError ||
                    abortController.signal.aborted ||
                    error?.name === 'AbortError'
                ) {
                    logger.warn(error instanceof Error ? error.message : `Job ${msg.id} cancelado pelo usuário`);
                    return;
                }
                logger.error(`Erro ao processar a tarefa: ${error instanceof Error ? error.message : String(error)}`);
                if (error instanceof Error && error.stack) {
                    console.error(error.stack);
                }
                await updateStatus('FAILED', { 
                    completedAt: Date.now(),
                    error: error instanceof Error ? error.message : String(error)
                }).catch(() => {});
            } finally {
                activeJobId = null;
                activeAbortController = null;
                if (cancellationCheckInterval) {
                    clearInterval(cancellationCheckInterval);
                }
            }
        };

        for (const queue of queues) {
            await rabbitmq.consume(queue, handleMessage);
        }

    } catch (error) {
        logger.error({ error }, 'Failed to start worker');
        process.exit(1);
    }

    // Handle graceful shutdown
    const handleShutdown = async (signal: string) => {
        logger.info(`Received ${signal}, shutting down worker...`);
        if (unsubscribeCancel) await unsubscribeCancel();
        await rabbitmq.close();
        await redis.close();
        process.exit(0);
    };

    process.on('SIGINT', () => handleShutdown('SIGINT'));
    process.on('SIGTERM', () => handleShutdown('SIGTERM'));
}

bootstrap();
