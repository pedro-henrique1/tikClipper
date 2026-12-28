import chalk from "chalk";
import type { Command } from "commander";
import "dotenv/config";
import { existsSync } from "fs";
import path from "path";
import { v4 as uuidv4 } from "uuid";
import { getQueueForTask, getVideoOutputDir } from "../../config/index.js";
import { RabbitMQService } from "../../services/rabbitmq.service.js";
import { RedisService } from "../../services/redis.service.js";
import type { QueueTaskMessage, QueueTaskType } from "../../types/index.js";

export function registerEnqueueCommand(program: Command): void {
    program
        .command("enqueue <type> <inputPath>")
        .description(
            "Envia uma tarefa para a fila do RabbitMQ. Tipos suportados: 'download', 'cut' ou 'render'.",
        )
        .option("--no-karaoke", "desabilitar legendas animadas (para 'cut' e 'render')")
        .option("--target <n>", "número de clips alvo (para 'cut')")
        .option("--min-duration <s>", "duração mínima do clip em segundos")
        .option("--max-duration <s>", "duração máxima do clip em segundos")
        .option("--upload", "fazer upload automático para o TikTok após exportar")
        .option("--cookies <path>", "caminho para o cookies.json (requerido com --upload)")
        .option("--caption <text>", "legenda customizada para o upload")
        .action(async (type: string, inputPath: string, opts) => {
            const rabbitUrl = process.env.RABBITMQ_URL || "amqp://localhost:5672";

            if (!["download", "cut", "render"].includes(type)) {
                console.error(chalk.red(`❌ Tipo de tarefa inválido: ${type}. Use 'download', 'cut' ou 'render'.`));
                process.exit(1);
            }

            const taskType = type as QueueTaskType;

            if (taskType === "cut" || taskType === "render") {
                const absInput = path.resolve(process.cwd(), inputPath);
                if (!existsSync(absInput)) {
                    console.error(chalk.red(`❌ Arquivo não encontrado: ${absInput}`));
                    process.exit(1);
                }

                if (taskType === "render") {
                    const clipsJsonPath = path.join(getVideoOutputDir(absInput), "clips.json");
                    if (!existsSync(clipsJsonPath)) {
                        console.error(chalk.red(`❌ clips.json não encontrado em: ${clipsJsonPath}`));
                        process.exit(1);
                    }
                }
            }

            if (opts.upload) {
                if (!opts.cookies) {
                    console.error(chalk.red("❌ --cookies <path> é obrigatório quando --upload é usado."));
                    process.exit(1);
                }
                const absCookies = path.resolve(process.cwd(), opts.cookies);
                if (!existsSync(absCookies)) {
                    console.error(chalk.red(`❌ Arquivo de cookies não encontrado: ${absCookies}`));
                    process.exit(1);
                }
            }

            const queueName = getQueueForTask(taskType);
            const rabbitmq = new RabbitMQService(rabbitUrl);
            const redis = new RedisService();
            const jobId = uuidv4();
            let savedToRedis = false;

            try {
                await rabbitmq.connect();

                const message: QueueTaskMessage = {
                    id: jobId,
                    type: taskType,
                    url: taskType === "download" ? inputPath : undefined,
                    inputPath,
                    karaoke: opts.karaoke ?? true,
                    targetClips: opts.target ? Number(opts.target) : undefined,
                    minDuration: opts.minDuration ? Number(opts.minDuration) : undefined,
                    maxDuration: opts.maxDuration ? Number(opts.maxDuration) : undefined,
                    upload: opts.upload ? true : undefined,
                    cookiesPath: opts.cookies,
                    caption: opts.caption,
                };

                await redis.setJobStatus(jobId, "PENDING", { type: taskType, inputPath, queue: queueName });
                savedToRedis = true;

                await rabbitmq.publishToQueue(queueName, message);

                console.log(chalk.green(`✅ Tarefa '${taskType}' enfileirada com sucesso!`));
                console.log(chalk.cyan(`   Job ID: ${chalk.bold(jobId)}`));
                console.log(chalk.gray(`   Fila: ${queueName}`));
                console.log(chalk.gray(`   Input: ${inputPath}`));

            } catch (error) {
                if (savedToRedis) {
                    await redis.deleteJob(jobId).catch(() => {});
                }
                console.error(chalk.red(`❌ Erro ao enfileirar a tarefa:`), error);
                process.exit(1);
            } finally {
                await rabbitmq.close();
                await redis.close();
                process.exit(0);
            }
        });
}
