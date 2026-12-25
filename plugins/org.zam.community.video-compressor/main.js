// src/video-compressor/src/plan.ts
var PIXELS_1080P = 1920 * 1080;
var VIDEO_EXTENSION = /\.(mp4|m4v|mov|mkv|webm)$/i;
function shouldCompress(file, settings) {
  if (!settings.enabled) return false;
  const isVideo = file.type.startsWith("video/") || file.type === "" && VIDEO_EXTENSION.test(file.name);
  return isVideo && file.size > settings.minMegabytes * 1e6;
}

// src/video-compressor/src/settings.ts
var DEFAULTS = {
  enabled: true,
  minMegabytes: 10,
  quality: "balanced",
  uploadMbps: 20
};
var SETTINGS = [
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
];
function readSettings(zam) {
  const { get } = zam.settings;
  return {
    enabled: get("enabled", DEFAULTS.enabled),
    minMegabytes: get("minMegabytes", DEFAULTS.minMegabytes),
    quality: get("quality", DEFAULTS.quality),
    uploadMbps: get("uploadMbps", DEFAULTS.uploadMbps)
  };
}

// src/plugin-i18n/index.ts
var LANGUAGES = [
  "aii",
  "de",
  "en",
  "es",
  "fr",
  "ja",
  "pt",
  "ru",
  "uk",
  "zh"
];
var pluralLanguage = (language2) => language2 === "aii" ? "en" : language2;
function translator(catalogues, tag = globalThis.document?.documentElement.lang ?? "") {
  const base2 = tag.toLowerCase().split("-")[0];
  const language2 = Object.hasOwn(catalogues, base2) ? base2 : "en";
  const plurals = new Intl.PluralRules(pluralLanguage(language2));
  return (key, params = {}) => {
    const message = catalogues[language2][key] ?? catalogues.en[key];
    const text = typeof message === "string" ? message : message[plurals.select(Number(params.count))] ?? message.other ?? "";
    return text.replace(
      /\{(\w+)\}/g,
      (whole, name) => name in params ? String(params[name]) : whole
    );
  };
}

// src/video-compressor/src/strings.ts
var MESSAGES = {
  en: {
    compressed: "Video compressed"
  },
  aii: {
    compressed: "\u0712\u071D\u0715\u071D\u0718 \u0719\u0725\u0718\u072A\u0710 \u071D\u0720\u0717 \u0717\u072B\u0710"
  },
  de: {
    compressed: "Video komprimiert"
  },
  es: {
    compressed: "V\xEDdeo comprimido"
  },
  fr: {
    compressed: "Vid\xE9o compress\xE9e"
  },
  ja: {
    compressed: "\u52D5\u753B\u3092\u5727\u7E2E\u3057\u307E\u3057\u305F"
  },
  pt: {
    compressed: "V\xEDdeo comprimido"
  },
  ru: {
    compressed: "\u0412\u0438\u0434\u0435\u043E \u0441\u0436\u0430\u0442\u043E"
  },
  uk: {
    compressed: "\u0412\u0456\u0434\u0435\u043E \u0441\u0442\u0438\u0441\u043D\u0443\u0442\u043E"
  },
  zh: {
    compressed: "\u89C6\u9891\u5DF2\u538B\u7F29"
  }
};
var t = translator(MESSAGES);
var base = (globalThis.document?.documentElement.lang ?? "").toLowerCase().split("-")[0];
var language = LANGUAGES.includes(base) ? base : "en";
var NUMBER_LOCALE = {
  en: "en",
  aii: "syr-u-nu-latn",
  // Suret, with Latin digits
  de: "de",
  es: "es",
  fr: "fr",
  ja: "ja",
  pt: "pt-BR",
  ru: "ru",
  uk: "uk",
  zh: "zh-Hans"
};
var megabyteFormat = new Intl.NumberFormat(NUMBER_LOCALE[language], {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  useGrouping: false
});

// src/video-compressor/src/main.ts
var COMPRESSOR = "assets/compress.js";
var megabytes = (bytes) => language === "en" ? `${(bytes / 1e6).toFixed(1)} MB` : `${megabyteFormat.format(bytes / 1e6)} MB`;
async function loadCompressor(zam) {
  const url = await zam.assets.url(COMPRESSOR, "text/javascript");
  return import(url);
}
var plugin = {
  onload(zam) {
    zam.settings.define(SETTINGS);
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
          title: t("compressed"),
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
