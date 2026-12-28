export interface Clip {
    id: string;
    startTime: number;
    endTime: number;
    score: number;
    reason?: string;
    transcript?: string;
    caption?: string;
}

export interface Word {
    word: string;
    start: number;
    end: number;
}

export interface TranscriptSegment {
    start: number;
    end: number;
    text: string;
    words?: Word[];
}

export interface ScoredSegment {
    startTime: number;
    endTime: number;
    score: number;
    reason: string;
    caption?: string;
}

export interface ExportConfig {
    width: number;
    height: number;
    fps?: number;
    format: "mp4";
    aspectRatio: "16:9";
}

export interface PipelineConfig {
    inputPath: string;
    outputDir: string;
    minClipDuration: number;
    maxClipDuration: number;
    targetClips: number;
    exportConfig: ExportConfig;
    karaoke?: boolean;
    upload?: boolean;
    uploadConfig?: UploadConfig;
}

export interface UploadConfig {
    platform: "tiktok" | "reels" | "shorts";
    cookiesPath: string;
    caption?: string;
}

export type JobStatus = "pending" | "processing" | "completed" | "failed";

export type QueueTaskType = "download" | "cut" | "render";

export interface QueueTaskMessage {
    id: string;
    type: QueueTaskType;
    url?: string;
    inputPath: string;
    karaoke?: boolean;
    targetClips?: number;
    minDuration?: number;
    maxDuration?: number;
    upload?: boolean;
    cookiesPath?: string;
    caption?: string;
}

export interface ProcessingJob {
    id: string;
    status: JobStatus;
    inputPath: string;
    clips: Clip[];
    error?: string;
    createdAt: Date;
    completedAt?: Date;
}

export interface ScoringOptions {
    minDuration?: number;
    maxDuration?: number;
    targetClips?: number;
}

export interface ScoringStrategy {
    scoreSegments(
        transcript: TranscriptSegment[],
        options?: ScoringOptions,
    ): Promise<ScoredSegment[]>;
}

export interface DetectionMeta {
    windowsAnalyzed: number;
    tokensUsed?: number;
    tokensSaved?: number;
    earlyStop?: boolean;
}
