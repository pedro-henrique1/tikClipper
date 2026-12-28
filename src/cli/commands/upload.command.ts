import chalk from "chalk";
import type { Command } from "commander";
import "dotenv/config";
import fs from "fs/promises";
import path from "path";
import { CaptionService } from "../../services/caption.service.js";
import { UploadService } from "../../services/upload.service.js";
import type { Clip } from "../../types/index.js";

export function registerUploadCommand(program: Command): void {
    program
        .command("upload <file-or-directory>")
        .description("Envia clips .mp4 já existentes para o TikTok")
        .requiredOption("--cookies <path>", "caminho para o arquivo cookies.json")
        .option("--caption <text>", "legenda para o upload")
        .action(async (fileOrDirectory: string, opts) => {
            const inputPath = path.resolve(process.cwd(), fileOrDirectory);
            const cookiesPath = path.resolve(process.cwd(), opts.cookies);

            try {
                const inputStats = await fs.stat(inputPath);
                let videoPaths: string[];
                let clips: Clip[] = [];
                const metadataDirectory = inputStats.isDirectory()
                    ? inputPath
                    : path.dirname(inputPath);
                const clipsJsonPath = path.join(metadataDirectory, "clips.json");

                try {
                    clips = JSON.parse(
                        await fs.readFile(clipsJsonPath, "utf-8"),
                    ) as Clip[];
                } catch {
                    console.log(
                        "clips.json não encontrado; o upload usará apenas --caption, se informado.",
                    );
                }

                if (inputStats.isDirectory()) {
                    const files = await fs.readdir(inputPath);
                    videoPaths = files
                        .filter((file) => file.toLowerCase().endsWith(".mp4"))
                        .sort()
                        .map((file) => path.join(inputPath, file));
                } else if (inputStats.isFile() && inputPath.toLowerCase().endsWith(".mp4")) {
                    videoPaths = [inputPath];
                } else {
                    throw new Error("O caminho deve ser uma pasta ou um arquivo .mp4.");
                }

                if (videoPaths.length === 0) {
                    throw new Error("Nenhum arquivo .mp4 encontrado.");
                }

                console.log(`Encontrado(s) ${videoPaths.length} vídeo(s). Iniciando uploads...`);
                const uploadService = new UploadService();
                const captionService = new CaptionService();

                for (const [index, videoPath] of videoPaths.entries()) {
                    console.log(`\n--- Enviando: ${path.basename(videoPath)} ---`);
                    const clip = clips[index];
                    let caption = opts.caption as string | undefined;

                    if (!caption && clip?.caption) {
                        caption = clip.caption;
                    }

                    if (!caption && clip?.transcript) {
                        console.log("Gerando título/legenda automático com IA...");
                        caption = await captionService.generateCaption(
                            clip.transcript,
                        );
                    }

                    await uploadService.uploadToTikTok(
                        videoPath,
                        cookiesPath,
                        caption,
                    );
                }

                console.log(chalk.green("\nTodos os uploads foram concluídos!"));
            } catch (error) {
                console.error(
                    chalk.red("Erro durante o upload:"),
                    error instanceof Error ? error.message : error,
                );
                process.exit(1);
            }
        });
}