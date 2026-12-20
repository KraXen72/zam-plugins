import { describe, expect, it } from "vitest";
import {
    describeTheme,
    MAX_THEME_CSS_BYTES,
    sha256Hex,
    sortThemes,
    ThemeError,
    validateThemeCss,
    validateThemeId,
    validateThemeSource,
} from "./themeIndex.mjs";

const good = {
    name: "Midnight",
    version: "1.0.0",
    description: "A dark blue theme.",
    author: "az4521",
    base: "dark",
    colors: { background: "#0f1220", accent: "#7C8CFF" },
};

describe("validateThemeId", () => {
    it("accepts reverse-DNS ids", () => {
        expect(validateThemeId("com.zam.midnight")).toBe("com.zam.midnight");
    });

    it("rejects other shapes", () => {
        for (const bad of [
            "midnight",
            "Com.zam.x",
            "com..zam",
            "com.zam.Mid",
        ]) {
            expect(() => validateThemeId(bad)).toThrow(ThemeError);
        }
    });
});

describe("validateThemeSource", () => {
    it("returns normalised fields with colours in token order", () => {
        const out = validateThemeSource(good, "com.zam.midnight");
        expect(out.colors).toEqual({
            accent: "#7c8cff",
            background: "#0f1220",
        });
        expect(Object.keys(out.colors)).toEqual(["accent", "background"]);
    });

    it("rejects an unknown top-level field", () => {
        expect(() => validateThemeSource({ ...good, id: "x" }, "x")).toThrow(
            /unknown field "id"/,
        );
    });

    it("rejects a base outside the enum", () => {
        expect(() =>
            validateThemeSource({ ...good, base: "blue" }, "x"),
        ).toThrow(/"base" must be one of dark, light, amoled/);
    });

    it("rejects a colour key that is not a Zam token", () => {
        expect(() =>
            validateThemeSource({ ...good, colors: { bg: "#000000" } }, "x"),
        ).toThrow(/colors.bg is not a Zam theme token/);
    });

    it("rejects colours that are not #rrggbb", () => {
        for (const bad of ["#fff", "red", "#12345g", "0f1220"]) {
            expect(() =>
                validateThemeSource({ ...good, colors: { accent: bad } }, "x"),
            ).toThrow(/must be a #rrggbb colour/);
        }
    });

    it("requires semver and non-empty text fields", () => {
        expect(() =>
            validateThemeSource({ ...good, version: "1.0" }, "x"),
        ).toThrow(/"version" must be x.y.z/);
        expect(() => validateThemeSource({ ...good, name: "  " }, "x")).toThrow(
            /"name"/,
        );
    });
});

describe("validateThemeCss", () => {
    it("accepts plain rules and data: URLs", () => {
        expect(
            validateThemeCss(
                `button { border-radius: 0.75rem; }\n.x { background: url("data:image/png;base64,AAAA"); }`,
            ),
        ).toEqual([]);
    });

    it("rejects external url()", () => {
        expect(
            validateThemeCss(`a { background: url(https://x.test/a.png); }`),
        ).not.toEqual([]);
        expect(
            validateThemeCss(`a { background: url( '//x.test/a.png' ); }`),
        ).not.toEqual([]);
        expect(
            validateThemeCss(`a { background: url(relative.png); }`),
        ).not.toEqual([]);
    });

    it("rejects non-data src()", () => {
        expect(
            validateThemeCss(`@font-face { src: src(https://x.test/f); }`),
        ).not.toEqual([]);
    });

    it("rejects image-set, @import, expression and behavior", () => {
        for (const css of [
            `a { background: -webkit-image-set(url(data:image/png;base64,AA) 1x); }`,
            `@import "x.css";`,
            `a { width: expression(1); }`,
            `a { behavior: url(x.htc); }`,
        ]) {
            expect(validateThemeCss(css)).not.toEqual([]);
        }
    });

    it("ignores url() that only appears in a comment", () => {
        expect(
            validateThemeCss(`/* url(https://x) */ a { color: red; }`),
        ).toEqual([]);
    });

    it("rejects backslash escapes outside strings, allows them inside", () => {
        expect(validateThemeCss(`a { content: "\\75 rl"; }`)).toEqual([]);
        expect(validateThemeCss(`a\\62 { color: red; }`)).not.toEqual([]);
    });

    it("enforces the 32 KB limit", () => {
        const big = "a{}".repeat(Math.ceil((MAX_THEME_CSS_BYTES + 1) / 3));
        expect(validateThemeCss(big).join(" ")).toMatch(
            /over the 32768 byte limit/,
        );
    });
});

describe("describeTheme", () => {
    it("writes theme.json with stable key order and matching hash and size", () => {
        const { entry, text } = describeTheme(
            "com.zam.midnight",
            good,
            "a { color: red; }",
        );
        expect(text).toBe(
            `{\n    "name": "Midnight",\n    "base": "dark",\n    "colors": {\n        "accent": "#7c8cff",\n        "background": "#0f1220"\n    },\n    "css": "a { color: red; }"\n}\n`,
        );
        expect(entry).toEqual({
            id: "com.zam.midnight",
            name: "Midnight",
            version: "1.0.0",
            description: "A dark blue theme.",
            author: "az4521",
            path: "themes/com.zam.midnight/theme.json",
            sha256: sha256Hex(Buffer.from(text, "utf8")),
            size: Buffer.byteLength(text, "utf8"),
            base: "dark",
            colors: { accent: "#7c8cff", background: "#0f1220" },
        });
    });

    it("omits css when there is none", () => {
        const { text } = describeTheme("com.zam.midnight", good, "");
        expect(JSON.parse(text)).not.toHaveProperty("css");
    });

    it("refuses invalid css and reports it", () => {
        expect(() =>
            describeTheme(
                "com.zam.midnight",
                good,
                "a { background: url(https://x); }",
            ),
        ).toThrow(ThemeError);
    });
});

describe("sortThemes", () => {
    it("sorts by id", () => {
        const out = sortThemes([
            { id: "com.zam.rose" },
            { id: "com.zam.forest" },
        ]);
        expect(out.map((t) => t.id)).toEqual([
            "com.zam.forest",
            "com.zam.rose",
        ]);
    });
});
