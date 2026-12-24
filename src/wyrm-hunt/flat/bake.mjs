// Bakes the pictures of the flat board (board2d.js) from the 3D board of the built widget: the
// empty valley, a sheet of poses for each figure, and the card pictures.
//
//   pnpm flat:wyrm-hunt                  every picture
//   pnpm flat:wyrm-hunt dragon dwarves   only these (valley, dragon, dwarves, cards)
//
// WYRM_GPU=1 draws on the graphics card (see ../browser.mjs).
//
// The widget must be built first, and again afterwards to take in the new pictures. Labelled
// copies of the figures' sheets go to _artifacts/flat/, to look them over, with the pictures as
// PNGs in _artifacts/flat/lossless/, to compare the AVIFs with.
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { launchBrowser } from "../browser.mjs";
import { DESKTOP, DRAGON, DRAGON_HAND, openScene, root, serveWidget } from "../jig.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const previewDir = join(root, "_artifacts", "flat");
const GROUPS = ["valley", "dragon", "dwarves", "cards"];

/**
 * The AVIF quality (1 to 100) of a picture. The dwarves' small faces need the most. These pictures
 * are what gives when the widget grows over 3500 KB.
 */
function qualityOf(name) {
    if (name === "valley") return 45;
    // the dragon's scales hide the coding's flaws, and would double its pictures' size at 60
    if (name === "dragon" || name === "flight") return 43;
    return name.startsWith("card-") ? 57 : 55;
}

/** Takes the pictures in the widget's page (see bake-page.js). */
async function takePictures(groups) {
    const script = await build({ entryPoints: [join(here, "bake-page.js")], bundle: true, write: false, format: "iife" });
    const { url, close } = await serveWidget();
    const browser = await launchBrowser();
    try {
        const scene = { device: { ...DESKTOP, deviceScaleFactor: 1 }, side: DRAGON, hand: DRAGON_HAND };
        const { page } = await openScene(browser, url, scene, "flat");
        await page.addScriptTag({ content: script.outputFiles[0].text });
        return await page.evaluate((names) => window.bakePictures(names), groups);
    } finally {
        await browser.close();
        close();
    }
}

const bytesOf = (dataUrl) => Buffer.from(dataUrl.split(",")[1], "base64");

function writePngs(folder, pictures) {
    mkdirSync(folder, { recursive: true });
    for (const [name, dataUrl] of Object.entries(pictures)) writeFileSync(join(folder, `${name}.png`), bytesOf(dataUrl));
    console.log(folder);
}

/** Writes the pictures for the widget. AVIF needs about two thirds of WebP's bytes here for the same likeness. */
async function writeAvifs(folder, pictures) {
    for (const [name, dataUrl] of Object.entries(pictures)) {
        const file = join(folder, `${name}.avif`);
        // full colour detail: halving it blurs the figures' small red and gold parts
        const { size } = await sharp(bytesOf(dataUrl)).avif({ quality: qualityOf(name), effort: 6, chromaSubsampling: "4:4:4" }).toFile(file);
        console.log(`${file}: ${(size / 1024).toFixed(1)} KB`);
    }
}

const wanted = process.argv.slice(2);
for (const name of wanted) if (!GROUPS.includes(name)) throw new Error(`no pictures named ${name}; there are ${GROUPS.join(", ")}`);
const { pictures, previews, cutOff } = await takePictures(wanted.length ? wanted : GROUPS);
writePngs(previewDir, previews);
writePngs(join(previewDir, "lossless"), pictures);
if (cutOff.length) throw new Error(`these poses are cut off by their cell's edge; change the sheet's halfSize or lift in camera.js:\n  ${cutOff.join("\n  ")}`);
await writeAvifs(here, pictures);
