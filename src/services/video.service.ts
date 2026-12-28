import ffmpeg from "fluent-ffmpeg";
import { mkdir, unlink } from "fs/promises";
import path from "path";
import type { Clip, ExportConfig } from "../types/index.js";
import { logger } from "./logger.service.js";
ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH ?? "ffmpeg");
ffmpeg.setFfprobePath(process.env.FFPROBE_PATH ?? "ffprobe");
export class VideoService {
    async extractClip(
        inputPath: string,
        outputPath: string,
        clip: Clip,
        config: ExportConfig,
        subtitlesPath?: string,
        onProgress?: (percent: number) => void,
        signal?: AbortSignal,
    ): Promise<string> {
        signal?.throwIfAborted();
        await mkdir(path.dirname(outputPath), { recursive: true });

        return new Promise((resolve, reject) => {
            if (signal?.aborted) {
                return reject(signal.reason ?? new Error("Aborted"));
            }

            const duration = clip.endTime - clip.startTime;

            const filters: ffmpeg.FilterSpecification[] = [
                {
                    filter: "scale",
                    options: `${config.width}:${config.height}:force_original_aspect_ratio=decrease`,
                    inputs: "0:v",
                    outputs: "scaled",
                },
                {
                    filter: "pad",
                    options: `${config.width}:${config.height}:(ow-iw)/2:(oh-ih)/2:color=black`,
                    inputs: "scaled",
                    outputs: subtitlesPath ? "overlaid" : "out",
                },
            ];

            if (subtitlesPath) {
                const escaped = subtitlesPath
                    .replace(/\\/g, "\\\\\\\\")
                    .replace(/:/g, "\\\\:");
                const isAss = subtitlesPath.toLowerCase().endsWith(".ass");
                filters.push({
                    filter: "subtitles",
                    options: isAss
                        ? escaped
                        : `${escaped}:force_style='FontName=Arial,FontSize=24,PrimaryColour=&H00FFFFFF&,OutlineColour=&H00000000&,Outline=2,Shadow=1,MarginV=20'`,
                    inputs: "overlaid",
                    outputs: "out",
                });
            }

            let settled = false;
            const cleanup = () => {
                signal?.removeEventListener("abort", onAbort);
            };

            const command = ffmpeg()
                .input(inputPath)
                .setStartTime(clip.startTime)
                .setDuration(duration)
                .complexFilter(filters, "[out]")
                .outputOptions([
                    "-map 0:a?",
                    "-c:v libx264",
                    "-preset ultrafast",
                    "-crf 23",
                    "-c:a aac",
                    "-b:a 128k",
                    "-threads 0",
                ])
                .output(outputPath)
                .on("start", () => {
                    logger.debug(
                        `[Video] Iniciando extração: ${path.basename(outputPath)}`,
                    );
                })
                .on("progress", (progress) => {
                    if (progress.percent !== undefined && onProgress) {
                        onProgress(
                            Math.max(0, Math.min(100, progress.percent)),
                        );
                    }
                })
                .on("end", () => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    resolve(outputPath);
                })
                .on("error", (err, stdout, stderr) => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    if (!signal?.aborted) {
                        logger.error(
                            { err: err.message, stderr: stderr?.slice(-500) },
                            "[Video] Erro ffmpeg",
                        );
                    }
                    reject(err);
                });

            const onAbort = () => {
                if (settled) return;
                settled = true;
                cleanup();
                command.kill("SIGKILL");
                void unlink(outputPath).catch(() => {});
                reject(signal?.reason ?? new Error("Aborted"));
            };

            signal?.addEventListener("abort", onAbort, { once: true });
            command.run();
        });
    }

    async extractAudioToWav(
        inputPath: string,
        outputPath: string,
        signal?: AbortSignal,
    ): Promise<string> {
        signal?.throwIfAborted();
        await mkdir(path.dirname(outputPath), { recursive: true });

        return new Promise((resolve, reject) => {
            if (signal?.aborted) {
                return reject(signal.reason ?? new Error("Aborted"));
            }

            let settled = false;
            const cleanup = () => {
                signal?.removeEventListener("abort", onAbort);
            };

            const command = ffmpeg(inputPath)
                .noVideo()
                .audioCodec("pcm_s16le")
                .audioFrequency(16000)
                .audioChannels(1)
                .addOption("-threads 0")
                .addOption("-map 0:a:0")
                .output(outputPath)
                .on("end", () => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    resolve(outputPath);
                })
                .on("error", (err) => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    reject(err);
                });

            const onAbort = () => {
                if (settled) return;
                settled = true;
                cleanup();
                command.kill("SIGKILL");
                void unlink(outputPath).catch(() => {});
                reject(signal?.reason ?? new Error("Aborted"));
            };

            signal?.addEventListener("abort", onAbort, { once: true });
            command.run();
        });
    }

    async getMetadata(inputPath: string): Promise<{
        duration: number;
        width: number;
        height: number;
    }> {
        return new Promise((resolve, reject) => {
            ffmpeg.ffprobe(inputPath, (err, metadata) => {
                if (err) return reject(err);
                const video = metadata.streams.find(
                    (s) => s.codec_type === "video",
                );
                resolve({
                    duration: metadata.format.duration ?? 0,
                    width: video?.width ?? 0,
                    height: video?.height ?? 0,
                });
            });
        });
    }
}
