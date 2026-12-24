/**
 * Zam plugin: compresses videos before they upload. It gets each attachment
 * through zam.messages.transformOutgoingFile, and hands back a smaller H.264
 * MP4, or the original when that is the better one to send (see plan.ts).
 */
import type {
    OutgoingFileContext,
    PluginModule,
    ZamPluginApi,
} from "../../../zam-api/plugins/types";
import type * as Compressor from "./compress";
import { type CompressSettings, shouldCompress } from "./plan";

const COMPRESSOR = "assets/compress.js";

const DEFAULTS: CompressSettings = {
    enabled: true,
    minMegabytes: 10,
    quality: "balanced",
    uploadMbps: 20,
};

const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

function defineSettings(zam: ZamPluginApi) {
    zam.settings.define([
        {
            key: "enabled",
            type: "toggle",
            label: "Compress videos before uploading",
            default: DEFAULTS.enabled,
        },
        {
            key: "minMegabytes",
            type: "number",
            label: "Only videos larger than (MB)",
            default: DEFAULTS.minMegabytes,
            min: 0,
        },
        {
            key: "quality",
            type: "select",
            label: "Quality",
            default: DEFAULTS.quality,
            options: [
                { value: "small", label: "Smallest file" },
                { value: "balanced", label: "Balanced" },
                { value: "sharp", label: "Sharpest" },
            ],
        },
        {
            key: "uploadMbps",
            type: "number",
            label: "Your upload speed (Mbit/s)",
            description:
                "If compressing would take longer than uploading the original at this speed, the original is sent. 0 always compresses.",
            default: DEFAULTS.uploadMbps,
            min: 0,
        },
    ]);
}

function readSettings(zam: ZamPluginApi): CompressSettings {
    const { get } = zam.settings;
    return {
        enabled: get("enabled", DEFAULTS.enabled),
        minMegabytes: get("minMegabytes", DEFAULTS.minMegabytes),
        quality: get("quality", DEFAULTS.quality),
        uploadMbps: get("uploadMbps", DEFAULTS.uploadMbps),
    };
}

async function loadCompressor(zam: ZamPluginApi): Promise<typeof Compressor> {
    const url = await zam.assets.url(COMPRESSOR, "text/javascript");
    return import(url);
}

const plugin: PluginModule = {
    onload(zam) {
        defineSettings(zam);

        let compressor: Promise<typeof Compressor> | undefined;
        // one at a time: videos would only compete for the encoder
        let queue: Promise<unknown> = Promise.resolve();
        // Zam can ask again when a send is retried. Other settings may give
        // another result, so each is kept with the settings that made it.
        const results = new WeakMap<File, { key: string; result: File }>();

        async function compress(
            file: File,
            settings: CompressSettings,
            { signal, onProgress }: OutgoingFileContext,
        ): Promise<File> {
            signal.throwIfAborted();
            const key = JSON.stringify(settings);
            compressor ??= loadCompressor(zam);
            const { compressVideo, KeepOriginal } = await compressor.catch(
                (error) => {
                    compressor = undefined;
                    throw error;
                },
            );

            try {
                const copy = await compressVideo(file, {
                    settings,
                    signal,
                    onProgress,
                });
                results.set(file, { key, result: copy });
                zam.ui.notify({
                    title: "Video compressed",
                    body: `${file.name}: ${megabytes(file.size)} → ${megabytes(copy.size)}`,
                });
                return copy;
            } catch (error) {
                if (!(error instanceof KeepOriginal)) throw error;
                results.set(file, { key, result: file });
                console.info(
                    `[video-compressor] sending the original ${file.name}: ${error.message}`,
                );
                return file;
            }
        }

        zam.messages.transformOutgoingFile((file, context) => {
            const settings = readSettings(zam);
            if (!shouldCompress(file, settings)) return file;

            const known = results.get(file);
            if (known?.key === JSON.stringify(settings)) return known.result;

            context.onProgress(0);
            const result = queue.then(() => compress(file, settings, context));
            queue = result.catch(() => {});
            return result;
        });
    },
};

export default plugin;
