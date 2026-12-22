// Bakes the pictures of the flat board (board2d.js) from the 3D board of the built widget: the
// empty valley, a sheet of poses for each figure, and the card pictures.
//
//   pnpm flat:wyrm-hunt                  every picture
//   pnpm flat:wyrm-hunt dragon dwarves   only these (valley, dragon, dwarves, cards)
//
// The widget must be built first, and again afterwards to take in the new pictures. Labelled
// copies of the figures' sheets go to _artifacts/flat/, to look them over.
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DESKTOP, DRAGON, DRAGON_HAND, launch, openScene, root, serveWidget } from "../jig.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const previewDir = join(root, "_artifacts", "flat");
const GROUPS = ["valley", "dragon", "dwarves", "cards"];

/** Takes the pictures in the widget's page (see bake-page.js). */
async function takePictures(groups) {
    const script = await build({ entryPoints: [join(here, "bake-page.js")], bundle: true, write: false, format: "iife" });
    const { url, close } = await serveWidget();
    const browser = await launch();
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

function writePictures(folder, extension, pictures) {
    mkdirSync(folder, { recursive: true });
    for (const [name, dataUrl] of Object.entries(pictures)) {
        const bytes = Buffer.from(dataUrl.split(",")[1], "base64");
        const file = join(folder, `${name}.${extension}`);
        writeFileSync(file, bytes);
        console.log(`${file}: ${(bytes.length / 1024).toFixed(1)} KB`);
    }
}

const wanted = process.argv.slice(2);
for (const name of wanted) if (!GROUPS.includes(name)) throw new Error(`no pictures named ${name}; there are ${GROUPS.join(", ")}`);
const { pictures, previews, cutOff } = await takePictures(wanted.length ? wanted : GROUPS);
writePictures(previewDir, "png", previews);
if (cutOff.length) throw new Error(`these poses are cut off by their cell's edge; change the sheet's halfSize or lift in camera.js:\n  ${cutOff.join("\n  ")}`);
writePictures(here, "webp", pictures);
