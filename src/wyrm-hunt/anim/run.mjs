// Runs the animation harness: bundles anim/harness.js with the game's models, opens it in
// headless Chromium and calls one of its commands. Output goes to _artifacts/anim/.
//
//   node src/wyrm-hunt/anim/run.mjs rig [clip] [t]       bone positions in the rest pose, or in a clip at time t, as JSON
//   node src/wyrm-hunt/anim/run.mjs sheet [clip] [views]  a contact sheet PNG (views: side,front,head,top); env FRAMES=n SIZE=px, or AT=seconds for one moment
//   node src/wyrm-hunt/anim/run.mjs dwarf [clip,clip] [0-2]   a contact sheet PNG of a dwarf's clips, one per row (0 Archer, 1 Warden, 2 Netter); env FRAMES=n SIZE=px
//   node src/wyrm-hunt/anim/run.mjs falls [0-2]           makes the dwarves' deaths (falls.js) with a contact sheet of each; without a number it also records them in dwarf-falls.json
//   node src/wyrm-hunt/anim/run.mjs record                records the dragon's clips and the Archer's reload in clips.json, which the game plays; run it after changing them
//   node src/wyrm-hunt/anim/run.mjs check [clip]          clipping, ground, sliding and jerk faults, worst first (no clip: every clip; env LIMIT=n faults each)
//   node src/wyrm-hunt/anim/run.mjs viewer                writes the live viewer page and prints its address on the dev server
//
// The game build (pnpm build:wyrm-hunt) must have run once: it caches the models.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { inlineModelSource } from "../model-source.mjs";
import { sourceHash } from "./source-hash.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const out = join(root, "_artifacts", "anim");
mkdirSync(out, { recursive: true });

/** The model module that the build of the game in `folder` (a src/wyrm-hunt) has cached; its name comes from the build script and the dragon, as in build.mjs. */
export function cachedModels(folder = join(here, "..")) {
    const hash = createHash("sha256");
    for (const file of ["build.mjs", "models/dragon.glb"]) hash.update(readFileSync(join(folder, file)));
    const path = join(root, "node_modules", ".cache", "zam-plugin-build", "wyrm-hunt", `assets-${hash.digest("hex").slice(0, 16)}.js`);
    if (!existsSync(path)) throw new Error(`no cached models: run node ${join(folder, "build.mjs")} once`);
    return readFileSync(path, "utf8");
}

async function bundle() {
    const models = cachedModels();
    const result = await build({
        entryPoints: [join(here, "harness.js")],
        bundle: true,
        write: false,
        format: "esm",
        target: "es2022",
        plugins: [
            {
                name: "wyrm-assets",
                setup(b) {
                    b.onResolve({ filter: /^wyrm-assets$/ }, () => ({ path: "wyrm-assets", namespace: "wyrm-assets" }));
                    b.onLoad({ filter: /.*/, namespace: "wyrm-assets" }, () => ({ contents: inlineModelSource(models), loader: "js" }));
                },
            },
        ],
    });
    const page = join(out, "harness.html");
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><body style="margin:0"><script type="module">${result.outputFiles[0].text}</script>`);
    return page;
}

/** The newest Chromium that Playwright has installed (any revision works for this page). */
export function chromiumPath() {
    // Off Linux, let Playwright pick its own install for this version
    if (process.platform !== "linux") return undefined;
    // Playwright installs its browsers in PLAYWRIGHT_BROWSERS_PATH when that is set
    const base = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), ".cache", "ms-playwright");
    const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
    for (const d of dirs) {
        const exe = join(base, d, "chrome-linux64", "chrome");
        if (existsSync(exe)) return exe;
    }
    throw new Error("no Playwright Chromium in " + base);
}

/** Opens the harness and returns the page, once the models are built. */
export async function openHarness() {
    const file = await bundle();
    const browser = await chromium.launch({ executablePath: chromiumPath(), args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
    const page = await browser.newPage();
    page.on("pageerror", (e) => console.error("page error:", e.message));
    await page.goto("file://" + file);
    await page.waitForFunction(() => window.harnessReady, null, { timeout: 60000 });
    return { browser, page };
}

/** Writes a PNG data URL to _artifacts/anim/<name>.png and returns its path. */
export function savePng(name, dataUrl) {
    const path = join(out, name + ".png");
    writeFileSync(path, Buffer.from(dataUrl.split(",")[1], "base64"));
    return path;
}

async function main() {
    const [command, clip, extra] = process.argv.slice(2);
    if (command === "viewer") {
        await bundle();
        console.log("http://127.0.0.1:8811/_artifacts/anim/harness.html?view  (serve the repo root on port 8811)");
        return;
    }
    const { browser, page } = await openHarness();
    try {
        if (command === "rig") {
            const rig = await page.evaluate(([name, t]) => (window.harness.pose(name, t), window.harness.rig()), [clip || null, Number(extra) || 0]);
            const path = join(out, "dragon-rig" + (clip ? "-" + clip : "") + ".json");
            writeFileSync(path, JSON.stringify(rig, null, 1));
            console.log(path);
        } else if (command === "sheet") {
            const views = extra ? extra.split(",") : undefined;
            const options = { views, frames: Number(process.env.FRAMES) || undefined, size: Number(process.env.SIZE) || undefined, at: process.env.AT ? Number(process.env.AT) : undefined };
            const url = await page.evaluate(([name, o]) => window.harness.sheet(name, JSON.parse(o)), [clip || null, JSON.stringify(options)]);
            console.log(savePng("sheet-" + (clip || "rest"), url));
        } else if (command === "dwarf") {
            const options = { frames: Number(process.env.FRAMES) || undefined, size: Number(process.env.SIZE) || undefined };
            const url = await page.evaluate(([names, i, o]) => window.harness.dwarfSheet(names, i, JSON.parse(o)), [clip.split(","), Number(extra) || 0, JSON.stringify(options)]);
            console.log(savePng("dwarf-" + clip.split(",")[0], url));
        } else if (command === "falls") {
            const recordings = [];
            for (const i of clip ? [Number(clip)] : [0, 1, 2]) {
                const fall = await page.evaluate((n) => window.harness.fallSheet(n), i);
                recordings.push(fall.recording);
                console.log(savePng("fall-dwarf" + i, fall.sheet), "reach", fall.reach.toFixed(2), "below ground", JSON.stringify(fall.sunk.map((s) => [s.t.toFixed(2), +s.lowest.toFixed(3)])));
            }
            if (!clip) writeFileSync(join(here, "dwarf-falls.json"), JSON.stringify(recordings) + "\n");
        } else if (command === "record") {
            const recording = await page.evaluate(() => window.harness.record());
            const path = join(here, "clips.json");
            writeFileSync(path, JSON.stringify({ source: sourceHash(), ...recording }) + "\n");
            console.log(path);
        } else if (command === "check") {
            const names = clip ? [clip] : await page.evaluate(() => Object.keys(window.harness.clips));
            const limit = Number(process.env.LIMIT) || Infinity;
            for (const name of names) {
                const faults = await page.evaluate((n) => window.harness.check(n), name);
                if (names.length > 1) console.log("== " + name);
                if (!faults.length) console.log("no faults");
                for (const f of faults.slice(0, limit)) console.log(`${f.fault}  ${f.value}  at ${f.t}s`);
            }
        } else console.error("commands: rig, sheet, dwarf, falls, record, check");
    } finally {
        await browser.close();
    }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
