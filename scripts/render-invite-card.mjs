// Draws widgets/<id>/dev/invite-card.svg and splices it into the widget as INVITE_CARD.
// Usage, from the repo root: node scripts/render-invite-card.mjs com.zam.mancala [...]
// Then bump the widget version and run pnpm build:widgets.
//
// The card is saved as lossless WebP: lossy WebP showed bands in the background gradients.
// The text uses the system font, so render on Windows to keep the lettering (Segoe UI).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const CARD =
    /const INVITE_CARD = \{ name: "([^"]+)", w: \d+, h: \d+, data: "[^"]*" \};/;

const ids = process.argv.slice(2);
if (ids.length === 0) throw new Error("name at least one widget id");
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    for (const id of ids) {
        const dir = join(root, "widgets", id);
        const svg = readFileSync(join(dir, "dev", "invite-card.svg"), "utf8");
        const file = join(dir, "widget.html");
        const html = readFileSync(file, "utf8");
        const old = CARD.exec(html);
        if (!old)
            throw new Error(`${id}: INVITE_CARD not found in widget.html`);
        const { w, h, url } = await page.evaluate(async (text) => {
            const img = new Image();
            img.src = "data:image/svg+xml," + encodeURIComponent(text);
            await img.decode();
            const c = document.createElement("canvas");
            c.width = img.naturalWidth;
            c.height = img.naturalHeight;
            c.getContext("2d").drawImage(img, 0, 0);
            // Quality 1 is lossless in Chromium.
            return {
                w: c.width,
                h: c.height,
                url: c.toDataURL("image/webp", 1),
            };
        }, svg);
        const prefix = "data:image/webp;base64,";
        if (!url.startsWith(prefix)) throw new Error("no WebP encoder");
        const data = url.slice(prefix.length);
        const card = `const INVITE_CARD = { name: "${old[1]}", w: ${w}, h: ${h}, data: "${data}" };`;
        writeFileSync(
            file,
            html.replace(CARD, () => card),
        );
        console.log(
            `${id}: ${w}x${h}, ${Buffer.from(data, "base64").length} bytes`,
        );
    }
} finally {
    await browser.close();
}
