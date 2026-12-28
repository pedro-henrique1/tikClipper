import path from "path";

export const DEFAULT_EXPORT_CONFIG = {
    width: 1920,
    height: 1080,
    fps: 30,
    format: "mp4" as const,
    aspectRatio: "16:9" as const,
};

export const DEFAULT_CLIP_CONFIG = {
    minDuration: 15,
    maxDuration: 90,
    targetClips: 5,
};

export const OUTPUT_DIR = process.env.OUTPUT_DIR ?? "./output";

export function getSafeVideoName(inputPath: string): string {
    const rawVideoName = path.basename(inputPath, path.extname(inputPath));
    return rawVideoName.length > 40 ? rawVideoName.slice(0, 40) : rawVideoName;
}

export function getVideoOutputDir(inputPath: string): string {
    return path.resolve(OUTPUT_DIR, getSafeVideoName(inputPath));
}
