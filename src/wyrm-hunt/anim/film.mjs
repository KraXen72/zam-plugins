// Films the game's 3D board playing fixed scenes (film-scenes.js), frame by frame on a synthetic
// clock, so a slow software renderer still gives a smooth video. Output goes to _artifacts/film/.
//
//   node src/wyrm-hunt/anim/film.mjs [scene[:view] ...]   an MP4 per scene and view (no names: every scene)
//
// env FPS=n (default 30), SIZE=WxH (default 800x520), OUT=folder,
//     PLAIN=1 shows the figures on bare ground, brightly lit: several times quicker,
//     STRIP=n also writes a contact sheet of n frames a second, FROM=s TO=s limit the strip,
//     JOLTS=n films nothing and lists each scene's n hardest jolts instead (see film-page.js),
//     SOURCE=folder films another checkout's src/wyrm-hunt with these same scenes, to compare.
//
// The game build (pnpm build:wyrm-hunt) must have run once: it caches the models.
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { inlineModelSource } from "../model-source.mjs";
import { cachedModels, chromiumPath } from "./run.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(process.env.SOURCE || join(here, ".."));
const out = resolve(process.env.OUT || join(here, "..", "..", "..", "_artifacts", "film"));
const fps = Number(process.env.FPS) || 30;
const [width, height] = (process.env.SIZE || "800x520").split("x").map(Number);
/** Frames fetched from the page at a time. */
const BATCH = 10;

async function writePage() {
    const models = cachedModels(source);
    const result = await build({
        entryPoints: [join(here, "film-page.js")],
        bundle: true,
        write: false,
        format: "esm",
        target: "es2022",
        plugins: [
            {
                name: "film-assets",
                setup(b) {
                    // one three.js for the page and the board, whichever checkout that comes from
                    b.onResolve({ filter: /^three$/ }, () => ({ path: fileURLToPath(import.meta.resolve("three")) }));
                    b.onResolve({ filter: /^wyrm-board$/ }, () => ({ path: join(source, "board3d.js") }));
                    b.onResolve({ filter: /^wyrm-assets$/ }, () => ({ path: "wyrm-assets", namespace: "wyrm-assets" }));
                    b.onLoad({ filter: /.*/, namespace: "wyrm-assets" }, () => ({ contents: inlineModelSource(models), loader: "js" }));
                },
            },
        ],
    });
    const page = join(out, "film.html");
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><body style="margin:0"><div id="stage" style="position:relative;width:${width}px;height:${height}px"></div><script type="module">${result.outputFiles[0].text}</script>`);
    return page;
}

/** An ffmpeg that turns JPEG frames written to it into an MP4 at `path`. */
function encoder(path) {
    const args = ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "-", "-c:v", "libx264", "-crf", "19", "-preset", "slow", "-pix_fmt", "yuv420p", "-movflags", "+faststart", path];
    const child = spawn("ffmpeg", args, { stdio: ["pipe", "inherit", "inherit"] });
    const done = new Promise((resolveDone, reject) => child.on("close", (code) => (code ? reject(new Error("ffmpeg failed on " + path)) : resolveDone())));
    return { write: (frame) => child.stdin.write(frame), end: () => (child.stdin.end(), done) };
}

/** A contact sheet of the film at `video`: `rate` frames a second, five in a row. */
function writeStrip(video, length, rate) {
    const from = Number(process.env.FROM) || 0;
    const to = Math.min(length, Number(process.env.TO) || length);
    const rows = Math.ceil(((to - from) * rate) / 5);
    const label = `drawtext=text='%{pts\\:flt}':x=8:y=8:fontsize=30:fontcolor=white:box=1:boxcolor=black@0.5`;
    const args = ["-y", "-loglevel", "error", "-i", video, "-vf", `${label},trim=${from}:${to},fps=${rate},scale=480:-1,tile=5x${rows}`, "-frames:v", "1", video.replace(/\.mp4$/, ".png")];
    const { status } = spawnSync("ffmpeg", args, { stdio: "inherit" });
    if (status) throw new Error("ffmpeg failed on the strip of " + video);
}

async function film(page, name, view) {
    const length = await page.evaluate(([n, w, h, v]) => window.openScene(n, w, h, v), [name, width, height, view]);
    const path = join(out, `${name}-${view}.mp4`);
    const video = encoder(path);
    const frames = Math.round(length * fps);
    for (let f = 0; f < frames; f += BATCH) {
        const batch = await page.evaluate(([n, rate]) => window.record(n, rate), [Math.min(BATCH, frames - f), fps]);
        for (const url of batch) video.write(Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
    }
    await video.end();
    if (process.env.STRIP) writeStrip(path, length, Number(process.env.STRIP));
    console.log(path);
}

mkdirSync(out, { recursive: true });
const file = await writePage();
const browser = await chromium.launch({ executablePath: chromiumPath(), args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
    const page = await browser.newPage({ viewport: { width, height } });
    page.on("pageerror", (e) => console.error("page error:", e.message));
    await page.goto("file://" + file + (process.env.PLAIN ? "?plain" : ""));
    await page.waitForFunction(() => window.filmReady, null, { timeout: 240000 });
    const scenes = await page.evaluate(() => window.scenes);
    const wanted = process.argv.slice(2);
    const jobs = (wanted.length ? wanted : Object.keys(scenes)).flatMap((arg) => {
        const [name, view] = arg.split(":");
        if (!scenes[name]) throw new Error("no scene " + name + "; scenes: " + Object.keys(scenes).join(", "));
        return (view ? [view] : scenes[name].views).map((v) => [name, v]);
    });
    if (process.env.JOLTS) {
        for (const name of new Set(jobs.map(([scene]) => scene))) {
            const jolts = await page.evaluate(([n, w, h]) => (window.openScene(n, w, h), window.jolts()), [name, width, height]);
            console.log("== " + name);
            for (const { figure, bone, t, jolt } of jolts.slice(0, Number(process.env.JOLTS))) console.log(`${jolt.toFixed(1)}  ${figure} ${bone}  at ${t.toFixed(2)}s`);
        }
    } else for (const [name, view] of jobs) await film(page, name, view);
} finally {
    await browser.close();
}
