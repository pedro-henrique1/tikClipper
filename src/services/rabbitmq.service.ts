import amqplib, { ChannelModel, Channel, ConsumeMessage } from 'amqplib';
import type { QueueTaskMessage } from '../types/index.js';
import { logger } from './logger.service.js';

const DEFAULT_MAX_RETRIES = Number(process.env.RABBITMQ_MAX_RETRIES ?? 2);

interface RegisteredConsumer {
    queue: string;
    onMessage: (msg: QueueTaskMessage) => Promise<void>;
}

export class RabbitMQService {
    private connection: ChannelModel | null = null;
    private channel: Channel | null = null;
    private consumers: RegisteredConsumer[] = [];
    private closing = false;
    private reconnecting = false;

    constructor(private readonly url: string) {}

    async connect(): Promise<void> {
        try {
            if (!this.connection) {
                this.connection = await amqplib.connect(this.url);

                this.connection.on('error', (err) => {
                    logger.error({ err }, 'RabbitMQ connection error');
                    this.connection = null;
                    this.channel = null;
                    if (!this.closing) {
                        void this.scheduleReconnect();
                    }
                });

                this.connection.on('close', () => {
                    logger.warn('RabbitMQ connection closed');
                    this.connection = null;
                    this.channel = null;
                    if (!this.closing) {
                        void this.scheduleReconnect();
                    }
                });
            }

            if (!this.channel) {
                this.channel = await this.connection.createChannel();
                await this.channel.prefetch(1);
            }
        } catch (error) {
            logger.error({ error }, 'Failed to connect to RabbitMQ');
            throw error;
        }
    }

    private async scheduleReconnect(): Promise<void> {
        if (this.reconnecting || this.closing) return;
        this.reconnecting = true;

        let attempt = 0;
        while (!this.closing) {
            attempt++;
            const delayMs = Math.min(30_000, 2_000 * Math.pow(2, attempt - 1));
            logger.info(`Tentando reconectar ao RabbitMQ em ${delayMs / 1000}s (tentativa ${attempt})...`);
            await new Promise((r) => setTimeout(r, delayMs));

            if (this.closing) break;

            try {
                await this.connect();
                for (const consumer of this.consumers) {
                    await this.registerConsumer(consumer.queue, consumer.onMessage);
                }
                logger.info('RabbitMQ reconectado e consumidores restaurados.');
                break;
            } catch (err) {
                logger.warn({ err }, 'Falha na tentativa de reconexão ao RabbitMQ');
            }
        }

        this.reconnecting = false;
    }

    private async assertQueueWithDlq(queue: string): Promise<void> {
        const dlqName = `${queue}.dlq`;
        await this.channel!.assertQueue(dlqName, { durable: true });

        const probeCh = await this.connection!.createChannel();
        probeCh.on('error', () => {});
        try {
            await probeCh.assertQueue(queue, {
                durable: true,
                arguments: {
                    'x-dead-letter-exchange': '',
                    'x-dead-letter-routing-key': dlqName,
                },
            });
            await probeCh.close().catch(() => {});
        } catch (err: any) {
            if (err?.code === 406) {
                logger.warn(
                    `Fila '${queue}' já existe sem DLQ; mantendo configuração existente.`,
                );
                await this.channel!.assertQueue(queue, { durable: true });
            } else {
                throw err;
            }
        }
    }

    async close(): Promise<void> {
        this.closing = true;
        try {
            if (this.channel) {
                await this.channel.close();
                this.channel = null;
            }
            if (this.connection) {
                await this.connection.close();
                this.connection = null;
            }
            logger.info('RabbitMQ connection closed gracefully');
        } catch (error) {
            logger.error({ error }, 'Error closing RabbitMQ connection');
        }
    }

    async publishToQueue(
        queue: string,
        message: QueueTaskMessage,
        headers?: Record<string, any>,
    ): Promise<void> {
        if (!this.channel) {
            await this.connect();
        }
        try {
            await this.assertQueueWithDlq(queue);
            this.channel!.sendToQueue(
                queue,
                Buffer.from(JSON.stringify(message)),
                {
                    persistent: true,
                    headers,
                },
            );
            logger.debug({ queue, message }, 'Message published to queue');
        } catch (error) {
            logger.error({ error, queue }, 'Failed to publish message');
            throw error;
        }
    }

    async consume(
        queue: string,
        onMessage: (msg: QueueTaskMessage) => Promise<void>,
    ): Promise<void> {
        if (!this.channel) {
            await this.connect();
        }

        if (!this.consumers.some((c) => c.queue === queue)) {
            this.consumers.push({ queue, onMessage });
        }

        await this.registerConsumer(queue, onMessage);
    }

    private async registerConsumer(
        queue: string,
        onMessage: (msg: QueueTaskMessage) => Promise<void>,
    ): Promise<void> {
        try {
            await this.assertQueueWithDlq(queue);

            logger.info({ queue }, 'Started consuming messages');

            await this.channel!.consume(
                queue,
                async (msg: ConsumeMessage | null) => {
                    if (!msg) return;
                    const ch = this.channel;
                    if (!ch) return;

                    let content: QueueTaskMessage;
                    try {
                        content = JSON.parse(msg.content.toString());
                    } catch (parseErr) {
                        logger.error(
                            { parseErr, raw: msg.content.toString() },
                            'Invalid JSON in queue message; routing to DLQ',
                        );
                        ch.nack(msg, false, false);
                        return;
                    }

                    try {
                        await onMessage(content);
                        ch.ack(msg);
                    } catch (error) {
                        const retryCount = Number(
                            msg.properties.headers?.['x-retry-count'] ?? 0,
                        );
                        if (retryCount < DEFAULT_MAX_RETRIES) {
                            logger.warn(
                                {
                                    err: error,
                                    jobId: content.id,
                                    retry: retryCount + 1,
                                    maxRetries: DEFAULT_MAX_RETRIES,
                                },
                                'Erro ao processar mensagem; reenfileirando para retry',
                            );
                            await this.publishToQueue(queue, content, {
                                ...msg.properties.headers,
                                'x-retry-count': retryCount + 1,
                            });
                            ch.ack(msg);
                        } else {
                            logger.error(
                                { error, jobId: content.id },
                                'Máximo de tentativas atingido; enviando mensagem para DLQ',
                            );
                            ch.nack(msg, false, false);
                        }
                    }
                },
                { noAck: false },
            );
        } catch (error) {
            logger.error({ error, queue }, 'Failed to setup consumer');
            throw error;
        }
    }

    async getQueueStatus(
        queue: string,
    ): Promise<{ messageCount: number; consumerCount: number }> {
        if (!this.channel) {
            await this.connect();
        }
        try {
            const status = await this.channel!.checkQueue(queue);
            return {
                messageCount: status.messageCount,
                consumerCount: status.consumerCount,
            };
        } catch (error: any) {
            if (error?.code === 404 && this.connection) {
                this.channel = await this.connection.createChannel();
                await this.channel.prefetch(1);
                return { messageCount: 0, consumerCount: 0 };
            }
            logger.error({ error, queue }, 'Failed to get queue status');
            throw error;
        }
    }
}
