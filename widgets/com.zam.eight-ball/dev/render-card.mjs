// Draws the invite card and splices it into widget.html as INVITE_CARD.
// Run from the repo root: node widgets/com.zam.eight-ball/dev/render-card.mjs
// Then bump the widget version and run pnpm build:widgets.
// Quality 1 makes Chromium save lossless WebP: lossy WebP banded the green gradient.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const W = 600;
const H = 320;
const SCALE = 1;
const here = dirname(fileURLToPath(import.meta.url));
const widget = join(here, "..", "widget.html");
let html = readFileSync(widget, "utf8");

const COLORS = JSON.parse(
    "{" +
        /const BALL_COLORS = \{([^}]*)\}/
            .exec(html)[1]
            .replace(/\/\/.*$/gm, "")
            .replace(/(\d+)\s*:/g, '"$1":')
            .replace(/,\s*$/, "") +
        "}",
);

const ball = (n, x, y, r) => {
    const stripe = n > 8;
    const col = COLORS[n];
    let s = `<g transform="translate(${x} ${y}) scale(${r / 10})"><circle cx="1.8" cy="2.2" r="10" fill="#000" fill-opacity=".28"/>`;
    s += `<circle r="10" fill="${stripe || n === 0 ? "#f5f1e6" : col}"/>`;
    if (stripe) s += `<rect x="-10" y="-5.5" width="20" height="11" fill="${col}" clip-path="url(#c)"/>`;
    if (n) s += `<circle r="4.6" fill="#fbf8ef"/><text y="-.3" font-size="${n > 9 ? 5 : 6.2}">${n}</text>`;
    return s + '<circle r="10" fill="url(#s)"/></g>';
};

const R = 22;
const RACK = [[14], [2, 5], [4, 8, 3], [12, 13, 15, 11], [9, 10, 7, 6, 1]];
const balls =
    RACK.map((row, i) =>
        row.map((n, j) => ball(n, 380 + i * R * 1.75, H / 2 + (j - i / 2) * R * 2.05, R)).join(""),
    ).join("") + ball(0, 120, H / 2 + 70, R);

const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs>` +
    '<linearGradient id="bg" x2="0" y2="1"><stop offset="0" stop-color="#1c8a5e"/><stop offset="1" stop-color="#0f5e3f"/></linearGradient>' +
    '<clipPath id="c"><circle r="10"/></clipPath>' +
    '<radialGradient id="s" fx=".32" fy=".3"><stop offset="0" stop-color="#fff" stop-opacity=".65"/>' +
    '<stop offset=".35" stop-color="#fff" stop-opacity=".08"/><stop offset="1" stop-opacity=".25"/></radialGradient></defs>' +
    `<rect width="${W}" height="${H}" fill="url(#bg)"/>` +
    `<rect width="${W}" height="${H}" fill="none" stroke="#fff" stroke-opacity=".08" stroke-width="30"/>` +
    '<g font-family="system-ui,sans-serif" font-weight="bold">' +
    `<g text-anchor="middle" dominant-baseline="central" fill="#16161a">${balls}</g>` +
    '<text x="40" y="118" font-size="54" fill="#fff">8-Ball</text>' +
    '<text x="42" y="160" font-size="20" fill="#ffd54a">Tap to play</text></g></svg>';

const browser = await chromium.launch();
const page = await browser.newPage();
const data = await page.evaluate(
    async ({ svg, w, h }) => {
        const img = new Image();
        img.src = "data:image/svg+xml," + encodeURIComponent(svg);
        await img.decode();
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        return c.toDataURL("image/webp", 1);
    },
    { svg, w: W * SCALE, h: H * SCALE },
);
await browser.close();
if (!data.startsWith("data:image/webp;base64,")) throw new Error("no WebP encoder");
const b64 = data.slice(data.indexOf(",") + 1);
const card = `const INVITE_CARD = { name: "8-ball.webp", w: ${W * SCALE}, h: ${H * SCALE}, data: "${b64}" };`;
const old = /const INVITE_CARD = \{ name: "8-ball\.webp"[^}]*\};/;
if (!old.test(html)) throw new Error("INVITE_CARD not found in widget.html");
html = html.replace(old, () => card);
writeFileSync(widget, html);
console.log(`card ${W * SCALE}x${H * SCALE}, ${Buffer.from(b64, "base64").length} bytes`);
