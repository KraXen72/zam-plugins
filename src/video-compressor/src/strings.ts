import { LANGUAGES, type Language, translator } from "../../plugin-i18n/index";

export const MESSAGES = {
    en: {
        compressed: "Video compressed",
    },
    aii: {
        compressed: "ܒܝܕܝܘ ܙܥܘܪܐ ܝܠܗ ܗܫܐ",
    },
    de: {
        compressed: "Video komprimiert",
    },
    es: {
        compressed: "Vídeo comprimido",
    },
    fr: {
        compressed: "Vidéo compressée",
    },
    ja: {
        compressed: "動画を圧縮しました",
    },
    pt: {
        compressed: "Vídeo comprimido",
    },
    ru: {
        compressed: "Видео сжато",
    },
    uk: {
        compressed: "Відео стиснуто",
    },
    zh: {
        compressed: "视频已压缩",
    },
};

export const t = translator(MESSAGES);

/** The language Zam shows (the same choice translator() makes). */
const base = (globalThis.document?.documentElement.lang ?? "")
    .toLowerCase()
    .split("-")[0];
export const language: Language = (LANGUAGES as readonly string[]).includes(base)
    ? (base as Language)
    : "en";

/** Number formats for the megabyte figures: the language's own decimal mark. */
const NUMBER_LOCALE: Record<Language, string> = {
    en: "en",
    aii: "syr-u-nu-latn", // Suret, with Latin digits
    de: "de",
    es: "es",
    fr: "fr",
    ja: "ja",
    pt: "pt-BR",
    ru: "ru",
    uk: "uk",
    zh: "zh-Hans",
};

export const megabyteFormat = new Intl.NumberFormat(NUMBER_LOCALE[language], {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    useGrouping: false,
});
