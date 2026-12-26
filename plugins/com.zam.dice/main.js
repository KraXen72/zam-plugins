// Zam plugin: Dice Roller (com.zam.dice)
//
// A small, self-contained EXAMPLE of a repo (GitHub-distributed) Zam plugin.
// Registers a /roll slash command that rolls dice from standard notation
// (e.g. "2d6+1", "d20", "3d8-2") and posts the result as a normal m.text
// message, so recipients on any Matrix client see plain text.
//
// It is written purely against the `zam` host API: no app imports, no
// client.ts, no direct DOM. Copy this file's shape to start your own plugin.
// Metadata + the settings schema live in manifest.json alongside this file;
// the schema is repeated here only so the plugin can seed its own defaults at
// runtime via zam.settings.define().

const SETTINGS = [
    {
        key: "showRolls",
        type: "toggle",
        label: "Show individual dice",
        default: true,
        description: "Include each die's value, e.g. 2d6 -> 8 (3, 5).",
    },
];

// Text the user sees. Zam picks the language from <html lang>.
export const MESSAGES = {
    en: {
        "command.description": "Roll dice, e.g. /roll 2d6+1",
        "notice.invalid": 'Could not roll "{input}". Try 2d6, d20, or 3d8+1.',
    },
    aii: {
        "command.description": "ܪܡܝ ܙܐܪ̈ܐ، ܐܝܟ /roll 2d6+1",
        "notice.invalid": "ܪܡܝܐ ܕ \"{input}\" ܠܐ ܦܠܚܠܗ. ܢܣܝ 2d6، d20 ܝܢ 3d8+1.",
    },
    de: {
        "command.description": "Würfeln, z. B. /roll 2d6+1",
        "notice.invalid": 'Konnte "{input}" nicht würfeln. Probiere 2d6, d20 oder 3d8+1.',
    },
    es: {
        "command.description": "Tira dados, p. ej. /roll 2d6+1",
        "notice.invalid": 'No se pudo tirar "{input}". Prueba con 2d6, d20 o 3d8+1.',
    },
    fr: {
        "command.description": "Lance des dés, par ex. /roll 2d6+1",
        "notice.invalid": "Impossible de lancer « {input} ». Essayez 2d6, d20 ou 3d8+1.",
    },
    ja: {
        "command.description": "サイコロを振ります。例: /roll 2d6+1",
        "notice.invalid": "「{input}」を振れませんでした。2d6、d20、3d8+1 のいずれかを試してください。",
    },
    pt: {
        "command.description": "Rolar dados, ex.: /roll 2d6+1",
        "notice.invalid": 'Não foi possível rolar "{input}". Tente 2d6, d20 ou 3d8+1.',
    },
    ru: {
        "command.description": "Бросить кубики, например: /roll 2d6+1",
        "notice.invalid": "Не удалось бросить «{input}». Попробуйте 2d6, d20 или 3d8+1.",
    },
    uk: {
        "command.description": "Кинути кубики, наприклад: /roll 2d6+1",
        "notice.invalid": "Не вдалося кинути «{input}». Спробуйте 2d6, d20 або 3d8+1.",
    },
    zh: {
        "command.description": "掷骰子，例如 /roll 2d6+1",
        "notice.invalid": "无法掷出“{input}”。请尝试 2d6、d20 或 3d8+1。",
    },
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

// Guards so a hostile "9999d9999" can never hang the send path.
const MAX_DICE = 100;
const MAX_SIDES = 1000;

// Pure: parse "NdM(+/-K)" -> { total, rolls, mod, notation } or null on bad input.
function roll(input) {
    const m = /^\s*(\d*)d(\d+)\s*([+-]\s*\d+)?\s*$/i.exec(input || "");
    if (!m) return null;
    const count = m[1] === "" ? 1 : parseInt(m[1], 10);
    const sides = parseInt(m[2], 10);
    const mod = m[3] ? parseInt(m[3].replace(/\s+/g, ""), 10) : 0;
    if (count < 1 || count > MAX_DICE || sides < 1 || sides > MAX_SIDES) {
        return null;
    }
    const rolls = [];
    let total = 0;
    for (let i = 0; i < count; i++) {
        const r = 1 + Math.floor(Math.random() * sides);
        rolls.push(r);
        total += r;
    }
    total += mod;
    const modStr = mod === 0 ? "" : mod > 0 ? "+" + mod : String(mod);
    return { total, rolls, mod, notation: count + "d" + sides + modStr };
}

export function onload(zam) {
    // Seed the settings defaults so the gear form + get() are stable pre-edit.
    zam.settings.define(SETTINGS);

    zam.commands.register({
        name: "roll",
        description: t("command.description"),
        argKind: "text",
        async run({ roomId, arg }) {
            const result = roll(arg);
            if (!result) {
                // Invalid input: don't spam the room; notify() is a local hint.
                zam.ui.notify({
                    body: t("notice.invalid", { input: arg }),
                });
                return;
            }
            const showRolls = zam.settings.get("showRolls", true);
            let body = "🎲 " + result.notation + " -> " + result.total;
            if (showRolls && result.rolls.length > 1) {
                const modStr =
                    result.mod === 0
                        ? ""
                        : result.mod > 0
                          ? " +" + result.mod
                          : " " + result.mod;
                body += " (" + result.rolls.join(", ") + modStr + ")";
            }
            await zam.matrix.sendMessage(roomId, {
                msgtype: "m.text",
                body: body,
            });
        },
    });
}

export function onunload() {}
