import { describe, expect, it } from "vitest";
import {
    describeIcon,
    describeWidget,
    findExternalReferences,
    MAX_ICON_BYTES,
    MAX_WIDGET_BYTES,
    parseManifest,
    sha256Hex,
    sortWidgets,
    validateManifest,
    WidgetError,
} from "./widgetIndex.mjs";

const page = (manifest, extra = "") => `<!doctype html>
<html><head>
<meta charset="utf-8" />
<script type="application/json" id="zam-widget">
${typeof manifest === "string" ? manifest : JSON.stringify(manifest, null, 4)}
</script>
${extra}
</head><body>hi</body></html>`;

const good = {
    format: 1,
    id: "com.zam.dice-roller",
    name: "Dice Roller",
    version: "1.2.3",
    description: "Roll dice.",
    author: "Zam",
    capabilities: [],
};

describe("parseManifest", () => {
    it("reads the zam-widget JSON body", () => {
        expect(parseManifest(page(good)).id).toBe("com.zam.dice-roller");
    });

    it("accepts attributes in any order", () => {
        const html = `<script id="zam-widget" type="application/json">{"id":"a"}</script>`;
        expect(parseManifest(html)).toEqual({ id: "a" });
    });

    it("ignores other script tags", () => {
        const html = `<script>var x = 1;</script>${page(good)}`;
        expect(parseManifest(html).name).toBe("Dice Roller");
    });

    it("fails clearly when the manifest is missing", () => {
        expect(() => parseManifest("<html><head></head></html>")).toThrow(
            /no <script type="application\/json" id="zam-widget">/,
        );
    });

    it("fails clearly on invalid JSON", () => {
        expect(() => parseManifest(page("{ nope"))).toThrow(/not valid JSON/);
    });

    it("rejects a manifest tag with the wrong type", () => {
        const html = `<script type="text/javascript" id="zam-widget">{}</script>`;
        expect(() => parseManifest(html)).toThrow(/type="application\/json"/);
    });
});

describe("validateManifest", () => {
    it("returns the index fields", () => {
        expect(validateManifest(good, "com.zam.dice-roller")).toEqual({
            id: "com.zam.dice-roller",
            name: "Dice Roller",
            version: "1.2.3",
            description: "Roll dice.",
            author: "Zam",
        });
    });

    it("rejects an id that differs from the folder name", () => {
        expect(() => validateManifest(good, "com.zam.other")).toThrow(
            /must equal its folder name "com.zam.other"/,
        );
    });

    it("rejects a missing id", () => {
        const { id, ...rest } = good;
        expect(() => validateManifest(rest, "x")).toThrow(/"id" is missing/);
    });

    it("rejects an empty name", () => {
        expect(() =>
            validateManifest({ ...good, name: "   " }, good.id),
        ).toThrow(/"name" must be a non-empty string/);
    });

    it.each(["1.0", "1.0.0-beta", "v1.0.0", "1.0.0.0", "", 100])(
        "rejects version %j",
        (version) => {
            expect(() =>
                validateManifest({ ...good, version }, good.id),
            ).toThrow(/must be x.y.z/);
        },
    );

    it("rejects a missing description", () => {
        const { description, ...rest } = good;
        expect(() => validateManifest(rest, good.id)).toThrow(
            /"description" must be a non-empty string/,
        );
    });

    it("rejects a non-object manifest", () => {
        expect(() => validateManifest([], good.id)).toThrow(WidgetError);
        expect(() => validateManifest(null, good.id)).toThrow(WidgetError);
    });
});

describe("findExternalReferences", () => {
    it("passes an inline bundle", () => {
        const html = page(
            good,
            `<style>body{background:url(data:image/png;base64,AAAA)}</style><script>fetch("/x")</script>`,
        );
        expect(findExternalReferences(html)).toEqual([]);
    });

    it("flags an external script", () => {
        const html = page(
            good,
            `<script src="https://cdn.example.com/a.js"></script>`,
        );
        expect(findExternalReferences(html)).toHaveLength(1);
    });

    it("flags an external stylesheet, protocol-relative too", () => {
        expect(
            findExternalReferences(
                page(good, `<link rel="stylesheet" href="//x.example/a.css">`),
            ),
        ).toHaveLength(1);
        expect(
            findExternalReferences(
                page(
                    good,
                    `<link href='http://x.example/a.css' rel=stylesheet>`,
                ),
            ),
        ).toHaveLength(1);
    });

    it("flags an external image and CSS url()", () => {
        expect(
            findExternalReferences(
                page(good, `<img src="https://x.example/a.png">`),
            ),
        ).toHaveLength(1);
        expect(
            findExternalReferences(
                page(
                    good,
                    `<style>a{background:url("https://x.example/a.png")}</style>`,
                ),
            ),
        ).toHaveLength(1);
    });

    it("does not flag a relative script or a plain text mention of http", () => {
        const html = page(
            good,
            `<script src="app.js"></script><p>see https://example.com</p>`,
        );
        expect(findExternalReferences(html)).toEqual([]);
    });
});

describe("describeWidget", () => {
    const bytes = Buffer.from(page(good));

    it("builds the index entry with sha256 and size of the exact bytes", () => {
        expect(describeWidget("com.zam.dice-roller", bytes)).toEqual({
            id: "com.zam.dice-roller",
            name: "Dice Roller",
            version: "1.2.3",
            description: "Roll dice.",
            author: "Zam",
            path: "widgets/com.zam.dice-roller/widget.html",
            sha256: sha256Hex(bytes),
            size: bytes.length,
        });
    });

    it("hashes the bytes, not a re-encoded string", () => {
        const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]);
        const entry = describeWidget("com.zam.dice-roller", withBom);
        expect(entry.size).toBe(bytes.length + 3);
        expect(entry.sha256).toBe(sha256Hex(withBom));
    });

    it("rejects files over 10 MB", () => {
        const big = Buffer.alloc(MAX_WIDGET_BYTES + 1, 0x20);
        expect(() => describeWidget("com.zam.dice-roller", big)).toThrow(
            /10 MB/,
        );
    });

    it("rejects external references", () => {
        const html = page(
            good,
            `<script src="https://x.example/a.js"></script>`,
        );
        expect(() =>
            describeWidget("com.zam.dice-roller", Buffer.from(html)),
        ).toThrow(/must be self-contained/);
    });

    it("rejects CRLF line endings, since the hash must match a raw download", () => {
        const crlf = Buffer.from(page(good).replace(/\n/g, "\r\n"));
        expect(() => describeWidget("com.zam.dice-roller", crlf)).toThrow(
            "widget files must use LF line endings",
        );
    });

    it("rejects a lone CR as well", () => {
        const lone = Buffer.from(page(good) + "\r");
        expect(() => describeWidget("com.zam.dice-roller", lone)).toThrow(
            /LF line endings/,
        );
    });
});

describe("describeIcon", () => {
    const png = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from("rest of the png"),
    ]);

    it("returns path, sha256 and size of the exact PNG bytes", () => {
        expect(describeIcon("com.zam.dice-roller", png)).toEqual({
            path: "widgets/com.zam.dice-roller/icon.png",
            sha256: sha256Hex(png),
            size: png.length,
        });
    });

    it("accepts a file exactly at the 256 KB limit", () => {
        const max = Buffer.alloc(MAX_ICON_BYTES, 0);
        png.copy(max, 0);
        expect(describeIcon("x", max).size).toBe(MAX_ICON_BYTES);
    });

    it("rejects a file over 256 KB", () => {
        const big = Buffer.alloc(MAX_ICON_BYTES + 1, 0);
        png.copy(big, 0);
        expect(() => describeIcon("x", big)).toThrow(/256 KB/);
    });

    it("rejects a file that is not a PNG", () => {
        const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
        expect(() => describeIcon("x", jpeg)).toThrow(/not a PNG/);
    });

    it("rejects an empty file and a truncated signature", () => {
        expect(() => describeIcon("x", Buffer.alloc(0))).toThrow(WidgetError);
        expect(() => describeIcon("x", png.subarray(0, 4))).toThrow(
            /not a PNG/,
        );
    });
});

describe("sortWidgets", () => {
    it("sorts by id without mutating the input", () => {
        const input = [{ id: "b" }, { id: "a" }, { id: "c" }];
        expect(sortWidgets(input).map((w) => w.id)).toEqual(["a", "b", "c"]);
        expect(input[0].id).toBe("b");
    });
});
