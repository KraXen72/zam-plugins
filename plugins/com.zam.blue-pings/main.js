// Zam plugin: Blue Pings (com.zam.blue-pings)
//
// A message that a widget or bot tags with a top-level
// `moe.crafty.matrix.blue_ping: true` still carries normal mentions, so every
// Matrix client pings for it. With this plugin, Zam counts it on a blue badge
// in the room list and space bar instead of the red mention badge. Without
// it, Zam shows those messages as ordinary mentions.
//
// Written purely against the `zam` host API. The match is all it does: the
// host only offers unread mentions of you, so nothing else is read here.

const BLUE_PING_KEY = "moe.crafty.matrix.blue_ping";

// Text the user sees. Zam picks the language from <html lang>.
export const MESSAGES = {
    en: { "badge.label": "Blue pings" },
    aii: {
        "badge.label": "ܕܘܟܪ̈ܢܐ ܙܪ̈ܩܐ",
    },
    de: { "badge.label": "Blaue Erwähnungen" },
    es: { "badge.label": "Menciones azules" },
    fr: { "badge.label": "Mentions bleues" },
    ja: { "badge.label": "青いメンション" },
    pt: { "badge.label": "Menções azuis" },
    ru: { "badge.label": "Синие упоминания" },
    uk: { "badge.label": "Сині згадки" },
    zh: { "badge.label": "蓝色提及" },
};

// Plain-JS copy of translator() in src/plugin-i18n/index.ts; keep in step.
function translator(catalogues, tag = globalThis.document?.documentElement.lang ?? "") {
    const base = tag.toLowerCase().split("-")[0];
    const language = Object.hasOwn(catalogues, base) ? base : "en";
    const plurals = new Intl.PluralRules(language === "aii" ? "en" : language);
    return (key, params = {}) => {
        const message = catalogues[language][key] ?? catalogues.en[key];
        const text =
            typeof message === "string"
                ? message
                : (message[plurals.select(Number(params.count))] ?? message.other ?? "");
        return text.replace(/\{(\w+)\}/g, (whole, name) =>
            name in params ? String(params[name]) : whole,
        );
    };
}
const t = translator(MESSAGES);

let badge = null;

export function onload(zam) {
    badge = zam.rooms.addMentionBadge({
        id: "blue-pings",
        label: t("badge.label"),
        color: "accent",
        match: (e) => e.content?.[BLUE_PING_KEY] === true,
    });
}

export function onunload() {
    if (badge) badge.dispose();
    badge = null;
}
