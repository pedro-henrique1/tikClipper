import { Command } from "commander";
import chalk from "chalk";
import ora from "ora";
import { DownloadService } from "../../services/download.service.js";

export function registerDownloadCommand(program: Command) {
  program
    .command("download <url>")
    .description(
      "Baixa um vídeo de qualquer plataforma (YouTube, TikTok, etc) para a pasta videos",
    )
    .action(async (url: string) => {
      const videosDir = process.env.VIDEOS_DIR;
      if (!videosDir) {
        console.error(chalk.red("Defina VIDEOS_DIR no ambiente (.env ou compose)."));
        process.exit(1);
      }

      const spinner = ora("Baixando vídeo (pode demorar)...").start();
      try {
        const file = await new DownloadService().downloadVideo(url, videosDir);
        spinner.succeed(chalk.green(`Salvo em: ${file}`));
      } catch (error: any) {
        spinner.fail(chalk.red("Erro ao baixar o vídeo!"));
        console.error(chalk.red(error.stderr || error.message || error));
        process.exit(1);
      }
    });
}