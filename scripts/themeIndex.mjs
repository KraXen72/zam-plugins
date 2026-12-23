// Pure helpers for custom themes under src/themes/<id>/ (theme.json + optional
// theme.css). build-themes.mjs wires these to the filesystem and index.json;
// the logic lives here so it can be tested without touching disk.
//
// A published theme is themes/<id>/theme.json, see THEMES.md for the format.

import { createHash } from "node:crypto";

export const MAX_THEME_FILE_BYTES = 65536;
export const MAX_THEME_CSS_BYTES = 32768;

export const THEME_BASES = ["dark", "light", "amoled"];

// Colour token keys Zam accepts in a theme's "colors" object. Copied from the
// Zam client, src/lib/utils/themePalette.ts (ThemeTokenKey and THEME_TOKENS, in
// the vue_matrix_client repo). If Zam adds a token, add it here too.
export const THEME_TOKEN_KEYS = [
    "accent",
    "background",
    "backgroundSecondary",
    "backgroundTertiary",
    "backgroundHover",
    "backgroundSelected",
    "textPrimary",
    "textSecondary",
    "textMuted",
    "danger",
    "positive",
    "mention",
    "link",
    "warning",
    "online",
    "idle",
    "dnd",
    "offline",
    "divider",
    "spoilerBackground",
    "ownBubbleBackground",
];

// Source fields a theme author writes in src/themes/<id>/theme.json.
const SOURCE_FIELDS = [
    "name",
    "version",
    "description",
    "author",
    "base",
    "colors",
];

// Reverse-DNS, like widget ids: com.zam.midnight
const THEME_ID = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

export class ThemeError extends Error {
    constructor(message) {
        super(message);
        this.name = "ThemeError";
    }
}

export function sha256Hex(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

export function validateThemeId(id) {
    if (typeof id !== "string" || !THEME_ID.test(id)) {
        throw new ThemeError(
            `folder name "${id}" must be a reverse-DNS id like com.zam.midnight`,
        );
    }
    return id;
}

// Removes comments, so the CSS scans below see only rules.
function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, " ");
}

// True when a backslash appears outside a quoted string. Escapes inside
// strings are harmless; outside them they can hide a function name (u\72l()).
function hasBackslashOutsideStrings(css) {
    let quote = null;
    for (let i = 0; i < css.length; i++) {
        const c = css[i];
        if (quote) {
            if (c === "\\") {
                i++;
            } else if (c === quote || c === "\n") {
                quote = null;
            }
            continue;
        }
        if (c === '"' || c === "'") quote = c;
        else if (c === "\\") return true;
    }
    return false;
}

// Returns every problem the sanitiser in Zam would act on (empty when clean).
// Conservative on purpose: anything that looks like an external resource, an
// import or an escape is refused rather than guessed at.
export function validateThemeCss(css) {
    const problems = [];
    if (Buffer.byteLength(css, "utf8") > MAX_THEME_CSS_BYTES) {
        problems.push(
            `theme.css is ${Buffer.byteLength(css, "utf8")} bytes, over the ${MAX_THEME_CSS_BYTES} byte limit`,
        );
    }
    const code = stripComments(css);

    // Every url() and src() must point at a data: URL. The argument may be
    // quoted; whitespace before it is allowed.
    for (const fn of ["url", "src"]) {
        const re = new RegExp(`\\b${fn}\\s*\\(`, "gi");
        for (const match of code.matchAll(re)) {
            const rest = code.slice(
                match.index + match[0].length,
                match.index + match[0].length + 300,
            );
            const arg = rest.replace(/^\s*["']?\s*/, "");
            if (!/^data:/i.test(arg)) {
                problems.push(
                    `${fn}() must use a data: URL (external resources are not allowed)`,
                );
                break;
            }
        }
    }
    if (/image-set\s*\(/i.test(code)) {
        problems.push("image-set() is not allowed (use a data: URL in url())");
    }
    if (/\bimage\s*\(/i.test(code)) {
        problems.push("image() is not allowed (use a data: URL in url())");
    }
    if (/@import\b/i.test(code)) {
        problems.push("@import is not allowed");
    }
    if (
        /expression\s*\(/i.test(code) ||
        /-moz-binding/i.test(code) ||
        /behavior\s*:/i.test(code)
    ) {
        problems.push(
            "expression(), -moz-binding and behavior are not allowed",
        );
    }
    if (/<\/?\s*style|<\s*script/i.test(code)) {
        problems.push("HTML tags are not allowed in theme CSS");
    }
    if (hasBackslashOutsideStrings(code)) {
        problems.push(
            "backslash escapes outside quoted strings are not allowed",
        );
    }
    return problems;
}

// Checks a parsed src/themes/<id>/theme.json and returns the normalised
// fields. colors values are lowercased.
export function validateThemeSource(source, folderName) {
    if (!source || typeof source !== "object" || Array.isArray(source)) {
        throw new ThemeError("theme.json must be a JSON object");
    }
    for (const key of Object.keys(source)) {
        if (!SOURCE_FIELDS.includes(key)) {
            throw new ThemeError(`theme.json has unknown field "${key}"`);
        }
    }
    const { name, version, description, author, base, colors } = source;
    if (typeof name !== "string" || name.trim() === "") {
        throw new ThemeError(`"name" must be a non-empty string`);
    }
    if (typeof version !== "string" || !SEMVER.test(version)) {
        throw new ThemeError(
            `"version" must be x.y.z (got ${JSON.stringify(version)})`,
        );
    }
    if (typeof description !== "string" || description.trim() === "") {
        throw new ThemeError(`"description" must be a non-empty string`);
    }
    if (typeof author !== "string" || author.trim() === "") {
        throw new ThemeError(`"author" must be a non-empty string`);
    }
    if (!THEME_BASES.includes(base)) {
        throw new ThemeError(
            `"base" must be one of ${THEME_BASES.join(", ")} (got ${JSON.stringify(base)})`,
        );
    }
    if (!colors || typeof colors !== "object" || Array.isArray(colors)) {
        throw new ThemeError(`"colors" must be an object`);
    }
    const problems = [];
    for (const [key, value] of Object.entries(colors)) {
        if (!THEME_TOKEN_KEYS.includes(key)) {
            problems.push(`colors.${key} is not a Zam theme token`);
        } else if (typeof value !== "string" || !HEX.test(value)) {
            problems.push(
                `colors.${key} must be a #rrggbb colour (got ${JSON.stringify(value)})`,
            );
        }
    }
    if (problems.length > 0) throw new ThemeError(problems.join("; "));

    // Output in token order, so the published file is stable.
    const orderedColors = {};
    for (const key of THEME_TOKEN_KEYS) {
        if (key in colors) orderedColors[key] = colors[key].toLowerCase();
    }
    return {
        name: name.trim(),
        version,
        description: description.trim(),
        author: author.trim(),
        base,
        colors: orderedColors,
    };
}

// Validates one theme and returns { entry, text }: the index.json entry and
// the exact text of themes/<id>/theme.json (the bytes hashed by the entry).
// css is the theme.css contents, or "" when there is no theme.css.
export function describeTheme(folderName, source, css = "") {
    validateThemeId(folderName);
    const meta = validateThemeSource(source, folderName);
    const cssProblems = css ? validateThemeCss(css) : [];
    if (cssProblems.length > 0) throw new ThemeError(cssProblems.join("; "));

    const file = { name: meta.name, base: meta.base, colors: meta.colors };
    if (css) file.css = css;
    const text = JSON.stringify(file, null, 4) + "\n";
    const bytes = Buffer.from(text, "utf8");
    if (bytes.length > MAX_THEME_FILE_BYTES) {
        throw new ThemeError(
            `theme.json is ${bytes.length} bytes, over the ${MAX_THEME_FILE_BYTES} byte limit`,
        );
    }
    const entry = {
        id: folderName,
        name: meta.name,
        version: meta.version,
        description: meta.description,
        author: meta.author,
        path: `themes/${folderName}/theme.json`,
        sha256: sha256Hex(bytes),
        size: bytes.length,
        base: meta.base,
        colors: meta.colors,
    };
    return { entry, text };
}

// Sorts entries by id, the order index.json uses.
export function sortThemes(entries) {
    return [...entries].sort((a, b) =>
        a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
}
