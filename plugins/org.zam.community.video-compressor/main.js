// src/video-compressor/src/plan.ts
var PIXELS_1080P = 1920 * 1080;
var VIDEO_EXTENSION = /\.(mp4|m4v|mov|mkv|webm)$/i;
function shouldCompress(file, settings) {
  if (!settings.enabled) return false;
  const isVideo = file.type.startsWith("video/") || file.type === "" && VIDEO_EXTENSION.test(file.name);
  return isVideo && file.size > settings.minMegabytes * 1e6;
}

// src/video-compressor/src/main.ts
var COMPRESSOR = "assets/compress.js";
var DEFAULTS = {
  enabled: true,
  minMegabytes: 10,
  quality: "balanced",
  uploadMbps: 20
};
var megabytes = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
function defineSettings(zam) {
  zam.settings.define([
    {
      key: "enabled",
      type: "toggle",
      label: "Compress videos before uploading",
      default: DEFAULTS.enabled
    },
    {
      key: "minMegabytes",
      type: "number",
      label: "Only videos larger than (MB)",
      default: DEFAULTS.minMegabytes,
      min: 0
    },
    {
      key: "quality",
      type: "select",
      label: "Quality",
      default: DEFAULTS.quality,
      options: [
        { value: "small", label: "Smallest file" },
        { value: "balanced", label: "Balanced" },
        { value: "sharp", label: "Sharpest" }
      ]
    },
    {
      key: "uploadMbps",
      type: "number",
      label: "Your upload speed (Mbit/s)",
      description: "If compressing would take longer than uploading the original at this speed, the original is sent. 0 always compresses.",
      default: DEFAULTS.uploadMbps,
      min: 0
    }
  ]);
}
function readSettings(zam) {
  const { get } = zam.settings;
  return {
    enabled: get("enabled", DEFAULTS.enabled),
    minMegabytes: get("minMegabytes", DEFAULTS.minMegabytes),
    quality: get("quality", DEFAULTS.quality),
    uploadMbps: get("uploadMbps", DEFAULTS.uploadMbps)
  };
}
async function loadCompressor(zam) {
  const url = await zam.assets.url(COMPRESSOR, "text/javascript");
  return import(url);
}
var plugin = {
  onload(zam) {
    defineSettings(zam);
    let compressor;
    let queue = Promise.resolve();
    const results = /* @__PURE__ */ new WeakMap();
    async function compress(file, settings, { signal, onProgress }) {
      signal.throwIfAborted();
      const key = JSON.stringify(settings);
      compressor ??= loadCompressor(zam);
      const { compressVideo, KeepOriginal } = await compressor.catch(
        (error) => {
          compressor = void 0;
          throw error;
        }
      );
      try {
        const copy = await compressVideo(file, {
          settings,
          signal,
          onProgress
        });
        results.set(file, { key, result: copy });
        zam.ui.notify({
          title: "Video compressed",
          body: `${file.name}: ${megabytes(file.size)} \u2192 ${megabytes(copy.size)}`
        });
        return copy;
      } catch (error) {
        if (!(error instanceof KeepOriginal)) throw error;
        results.set(file, { key, result: file });
        console.info(
          `[video-compressor] sending the original ${file.name}: ${error.message}`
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
      queue = result.catch(() => {
      });
      return result;
    });
  }
};
var main_default = plugin;
export {
  main_default as default
};
