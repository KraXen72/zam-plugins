/**
 * Compresses a video to an H.264 MP4 with Mediabunny, which uses the browser's
 * own encoder (WebCodecs, on the GPU where there is one). Built as a separate
 * file, so Zam only loads Mediabunny once there is a video to compress.
 */
import { registerAacEncoder } from "@mediabunny/aac-encoder";
import {
    ALL_FORMATS,
    BlobSource,
    BufferTarget,
    Conversion,
    type ConversionAudioOptions,
    type InputAudioTrack,
    type InputVideoTrack,
    Input,
    Mp4OutputFormat,
    Output,
    Quality,
    canEncodeAudio,
    canEncodeVideo,
} from "mediabunny";
import {
    AUDIO_BITRATE,
    type CompressSettings,
    MAX_FPS,
    estimateBytes,
    fitSize,
    isTooSlow,
    isWorthIt,
    videoBitrate,
} from "./plan";

export interface CompressJob {
    settings: CompressSettings;
    signal: AbortSignal;
    onProgress(fraction: number): void;
}

/** Why the original should be sent. */
export class KeepOriginal extends Error {}

/** Recorders round to rates like 30.02; only convert clearly higher ones. */
const FPS_TOLERANCE = 1;
/** Packets read to estimate the frame rate. */
const FPS_SAMPLE = 300;

async function planVideo(track: InputVideoTrack, settings: CompressSettings) {
    // the encoder writes 8-bit SDR, which would wash out HDR colours
    if (await track.hasHighDynamicRange())
        throw new KeepOriginal("the video is HDR");
    // and H.264 has no transparency
    if (await track.canBeTransparent())
        throw new KeepOriginal("the video can be transparent");

    const size = fitSize(
        await track.getDisplayWidth(),
        await track.getDisplayHeight(),
    );
    const bitrate = videoBitrate(size, settings.quality);
    const quality = new Quality({ bitrate, bitrateMode: "variable" });
    if (!(await canEncodeVideo("avc", { ...size, quality })))
        throw new KeepOriginal("this device has no H.264 encoder");

    const { averagePacketRate } = await track.computePacketStats(FPS_SAMPLE);
    const isFast = averagePacketRate > MAX_FPS + FPS_TOLERANCE;
    return {
        bitrate,
        options: {
            ...size,
            fit: "fill" as const,
            codec: "avc" as const,
            quality,
            frameRate: isFast ? MAX_FPS : undefined,
            forceTranscode: true,
        },
    };
}

/** AAC is copied as it is; anything else becomes AAC, which plays everywhere. */
async function planAudio(
    track: InputAudioTrack,
): Promise<ConversionAudioOptions> {
    if ((await track.getCodec()) === "aac") return {};

    const channels = await track.getNumberOfChannels();
    return {
        codec: "aac",
        numberOfChannels: Math.min(2, channels),
        sampleRate: 48_000,
        quality: new Quality({ bitrate: AUDIO_BITRATE }),
    };
}

/** The compressed copy of `file`. Throws KeepOriginal when the original is the
 *  better thing to send, and other errors when compression fails. */
export async function compressVideo(
    file: File,
    { settings, signal, onProgress }: CompressJob,
): Promise<File> {
    using input = new Input({
        source: new BlobSource(file),
        formats: ALL_FORMATS,
    });
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new KeepOriginal("it has no video track");

    const video = await planVideo(track, settings);
    const seconds = await input.computeDuration();
    const expectedBytes = estimateBytes(video.bitrate, seconds);
    if (!isWorthIt(file.size, expectedBytes))
        throw new KeepOriginal("it is already small for its length");

    // Chromium on Linux and Firefox can't encode AAC themselves
    if (!(await canEncodeAudio("aac"))) registerAacEncoder();

    const target = new BufferTarget();
    const conversion = await Conversion.init({
        input,
        output: new Output({
            format: new Mp4OutputFormat({ fastStart: "in-memory" }),
            target,
        }),
        tracks: "primary",
        video: video.options,
        audio: planAudio,
        // drops the recording device, location and so on
        tags: {},
        showWarnings: false,
    });
    const lost = conversion.discardedTracks.find(({ track }) =>
        ["video", "audio"].includes(track.type),
    );
    if (lost)
        throw new KeepOriginal(
            `can't convert its ${lost.track.type} track (${lost.reason})`,
        );

    let tooSlow = false;
    const start = performance.now();
    const cancel = () => void conversion.cancel();
    conversion.onProgress = (fraction) => {
        onProgress(fraction);
        tooSlow ||= isTooSlow({
            fraction,
            elapsedSeconds: (performance.now() - start) / 1000,
            originalBytes: file.size,
            compressedBytes: expectedBytes,
            uploadMbps: settings.uploadMbps,
        });
        if (tooSlow) cancel();
    };

    signal.addEventListener("abort", cancel, { once: true });
    try {
        signal.throwIfAborted();
        await conversion.execute();
    } catch (error) {
        if (tooSlow)
            throw new KeepOriginal("compressing takes longer than it saves");
        throw error;
    } finally {
        signal.removeEventListener("abort", cancel);
    }

    if (!target.buffer) throw new Error("the encoder produced no file");
    if (!isWorthIt(file.size, target.buffer.byteLength))
        throw new KeepOriginal("the compressed copy isn't much smaller");

    const name = file.name.replace(/\.[^.]+$/, "") + ".mp4";
    return new File([target.buffer], name, {
        type: "video/mp4",
        lastModified: file.lastModified,
    });
}
