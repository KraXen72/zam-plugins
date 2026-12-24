/** Decides what to compress and how small to make it. No browser APIs. */

export type Quality = "small" | "balanced" | "sharp";

export interface CompressSettings {
    enabled: boolean;
    /** Smaller files are left alone. */
    minMegabytes: number;
    quality: Quality;
    /** Assumed upload speed in Mbit/s. 0 means compress however long it takes. */
    uploadMbps: number;
}

export const MAX_FPS = 30;
export const AUDIO_BITRATE = 128_000;

/** Longest and shortest side of the largest output, in either orientation. */
const MAX_LONG_SIDE = 1920;
const MAX_SHORT_SIDE = 1080;

/** Variable-bitrate targets for 1080p at 30 fps. Mostly still pictures, such as
 *  screen recordings, end up well below them. */
const BITRATE_1080P: Record<Quality, number> = {
    small: 1_800_000,
    balanced: 3_000_000,
    sharp: 6_000_000,
};
const PIXELS_1080P = 1920 * 1080;
const MIN_VIDEO_BITRATE = 400_000;

/** A compressed copy bigger than this share of the original isn't worth the
 *  quality loss. */
const MAX_SIZE_RATIO = 0.75;

/** How long to measure the compression speed before judging it. */
const MEASURE_SECONDS = 3;

const VIDEO_EXTENSION = /\.(mp4|m4v|mov|mkv|webm)$/i;

export function shouldCompress(
    file: { name: string; type: string; size: number },
    settings: CompressSettings,
): boolean {
    if (!settings.enabled) return false;

    // some systems report no type for .mkv files
    const isVideo =
        file.type.startsWith("video/") ||
        (file.type === "" && VIDEO_EXTENSION.test(file.name));
    return isVideo && file.size > settings.minMegabytes * 1e6;
}

/** The size to encode at: within 1080p, never enlarged, both sides even as
 *  H.264 requires. */
export function fitSize(
    width: number,
    height: number,
): { width: number; height: number } {
    const scale = Math.min(
        1,
        MAX_LONG_SIDE / Math.max(width, height),
        MAX_SHORT_SIDE / Math.min(width, height),
    );
    const toEven = (side: number) => Math.max(2, Math.round(side / 2) * 2);
    return { width: toEven(width * scale), height: toEven(height * scale) };
}

export function videoBitrate(
    size: { width: number; height: number },
    quality: Quality,
): number {
    const share = (size.width * size.height) / PIXELS_1080P;
    return Math.max(
        MIN_VIDEO_BITRATE,
        Math.round(BITRATE_1080P[quality] * share),
    );
}

/** The most bytes the compressed copy should need. */
export function estimateBytes(bitrate: number, seconds: number): number {
    return ((bitrate + AUDIO_BITRATE) * seconds) / 8;
}

export function isWorthIt(
    originalBytes: number,
    compressedBytes: number,
): boolean {
    return compressedBytes <= originalBytes * MAX_SIZE_RATIO;
}

/** Whether uploading the original now would finish sooner than compressing the
 *  rest and uploading the copy, judged by the compression speed so far. Time
 *  already spent doesn't count: a nearly finished copy is worth finishing. */
export function isTooSlow(progress: {
    /** Share of the video compressed so far, 0 to 1. */
    fraction: number;
    elapsedSeconds: number;
    originalBytes: number;
    compressedBytes: number;
    uploadMbps: number;
}): boolean {
    const { fraction, elapsedSeconds, uploadMbps } = progress;
    if (uploadMbps <= 0 || elapsedSeconds < MEASURE_SECONDS) return false;
    if (fraction <= 0) return false;

    const bytesPerSecond = (uploadMbps * 1e6) / 8;
    const remainingSeconds = (elapsedSeconds / fraction) * (1 - fraction);
    const savedUploadSeconds =
        (progress.originalBytes - progress.compressedBytes) / bytesPerSecond;
    return remainingSeconds > savedUploadSeconds;
}
