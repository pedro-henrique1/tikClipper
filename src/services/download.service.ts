import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import path from "path";

const execFileAsync = promisify(execFile);

const FFMPEG_PATH = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE_PATH = process.env.FFPROBE_PATH || "ffprobe";
const YTDLP_PATH = process.env.YTDLP_PATH || "yt-dlp";

async function hasStream(file: string, type: "video" | "audio") {
    const { stdout } = await execFileAsync(FFPROBE_PATH, [
        "-v", "error",
        "-select_streams", type === "video" ? "v" : "a",
        "-show_entries", "stream=codec_type",
        "-of", "csv=p=0",
        file,
    ]);
    return stdout.trim().length > 0;
}

export class DownloadService {
    async downloadVideo(
        url: string,
        outputDir: string,
        signal?: AbortSignal,
    ): Promise<string> {
        signal?.throwIfAborted();

        try {
            await execFileAsync(FFMPEG_PATH, ["-version"], { signal });
        } catch (err: any) {
            if (signal?.aborted || err?.name === "AbortError") throw err;
            throw new Error("ffmpeg não encontrado. Defina FFMPEG_PATH ou rode no Docker.");
        }

        fs.mkdirSync(outputDir, { recursive: true });

        const stamp = new Date().toISOString().replace(/:/g, "-").split(".")[0];
        const outputTemplate = path.join(outputDir, `${stamp}.%(ext)s`);

        let stdout: string;
        try {
            ({ stdout } = await execFileAsync(
                YTDLP_PATH,
                [
                    "--no-playlist",
                    "-f", "bv*+ba/b",
                    "--merge-output-format", "mp4",
                    "-o", outputTemplate,
                    "--no-simulate",
                    "--print", "after_move:filepath",
                    url,
                ],
                { maxBuffer: 10 * 1024 * 1024, signal },
            ));
        } catch (err: any) {
            if (signal?.aborted || err?.name === "AbortError") {
                try {
                    const files = fs.readdirSync(outputDir);
                    for (const file of files) {
                        if (file.startsWith(stamp)) {
                            fs.rmSync(path.join(outputDir, file), { force: true });
                        }
                    }
                } catch {}
                throw err;
            }
            throw new Error(`yt-dlp falhou:\n${err.stderr || err.message}`);
        }

        const finalPath = stdout.trim().split("\n").pop()!;

        if (!fs.existsSync(finalPath)) {
            throw new Error(`Arquivo final não encontrado: ${finalPath}`);
        }
        if (!(await hasStream(finalPath, "video")) || !(await hasStream(finalPath, "audio"))) {
            throw new Error(`O arquivo ${finalPath} ficou sem vídeo ou sem áudio (merge falhou).`);
        }

        return finalPath;
    }
}