import chalk from "chalk";
import type { Command } from "commander";
import "dotenv/config";
import logUpdate from "log-update";
import { RedisService } from "../../services/redis.service.js";

interface JobStatus {
    status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
    type?: string;
    transcribeProgress?: number;
    detectProgress?: number;
    renderProgress?: number;
    updatedAt?: number;
    inputPath?: string;
    error?: string;
}

function formatJobStatus(jobId: string, status: JobStatus): string {
    let statusColor = chalk.white;
    switch (status.status) {
        case "PENDING": statusColor = chalk.yellow; break;
        case "PROCESSING": statusColor = chalk.blue; break;
        case "COMPLETED": statusColor = chalk.green; break;
        case "FAILED": statusColor = chalk.red; break;
    }

    const lines = [
        chalk.cyan(`📊 Status do Job: ${chalk.bold(jobId)}`),
        `   Status: ${statusColor(chalk.bold(status.status))}`,
    ];

    if (
        status.type === "cut" ||
        status.transcribeProgress !== undefined ||
        status.detectProgress !== undefined ||
        status.renderProgress !== undefined
    ) {
        const completed = status.status === "COMPLETED";
        lines.push(
            "",
            `   🎧 Transcribing... ${chalk.bold((status.transcribeProgress ?? (completed ? 100 : 0)) + "%")}`,
            `   🧠 Detecting clips... ${chalk.bold((status.detectProgress ?? (completed ? 100 : 0)) + "%")}`,
            `   🎬 Rendering... ${chalk.bold((status.renderProgress ?? (completed ? 100 : 0)) + "%")}`,
        );
    }

    lines.push(
        "",
        `   Atualizado em: ${chalk.gray(new Date(status.updatedAt ?? Date.now()).toLocaleString())}`,
    );
    if (status.type) lines.push(`   Tipo: ${chalk.gray(status.type)}`);
    if (status.inputPath) lines.push(`   Input: ${chalk.gray(status.inputPath)}`);
    if (status.error) lines.push(`   Erro: ${chalk.red(status.error)}`);

    return lines.join("\n");
}

export function registerJobStatusCommand(program: Command): void {
    program
        .command("job-status <jobId>")
        .description(
            "Acompanha em tempo real o status e o progresso de uma tarefa.",
        )
        .action(async (jobId: string) => {
            const redis = new RedisService();
            let interrupted = false;
            const handleInterrupt = () => {
                interrupted = true;
            };
            process.once("SIGINT", handleInterrupt);

            try {
                while (!interrupted) {
                    const status: JobStatus | null = await redis.getJobStatus(jobId);

                    if (!status) {
                        logUpdate.clear();
                        console.log(chalk.yellow(`⚠️ Nenhuma tarefa encontrada com o Job ID: ${jobId}`));
                        break;
                    }

                    const output = formatJobStatus(jobId, status);
                    if (status.status === "COMPLETED" || status.status === "FAILED") {
                        logUpdate.clear();
                        console.log(output);
                        break;
                    }

                    logUpdate(output);
                    await new Promise((resolve) => setTimeout(resolve, 1000));
                }

            } catch (error) {
                logUpdate.clear();
                console.error(chalk.red(`❌ Erro ao consultar o status:`), error);
                process.exitCode = 1;
            } finally {
                process.removeListener("SIGINT", handleInterrupt);
                if (interrupted) {
                    logUpdate.clear();
                    console.log(chalk.gray("\nMonitoramento encerrado."));
                }
                await redis.close();
            }
        });
}
