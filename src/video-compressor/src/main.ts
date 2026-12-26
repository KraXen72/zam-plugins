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
import { readSettings, SETTINGS } from "./settings";
import { language, megabyteFormat, t } from "./strings";

const COMPRESSOR = "assets/compress.js";

// English keeps its toFixed output; other languages use their own decimal mark.
const megabytes = (bytes: number) =>
    language === "en"
        ? `${(bytes / 1e6).toFixed(1)} MB`
        : `${megabyteFormat.format(bytes / 1e6)} MB`;

async function loadCompressor(zam: ZamPluginApi): Promise<typeof Compressor> {
    const url = await zam.assets.url(COMPRESSOR, "text/javascript");
    return import(url);
}

const plugin: PluginModule = {
    onload(zam) {
        zam.settings.define(SETTINGS);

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
                    title: t("compressed"),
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
