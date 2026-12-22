// Builds the Wyrm Hunt widget from this folder into widgets/com.zam.wyrm-hunt/widget.html.
//
//   pnpm build:wyrm-hunt         (then pnpm build:widgets)
//   pnpm build:wyrm-hunt --watch (rebuilds on every change in this folder)
//   pnpm build:wyrm-hunt --web   (the web build in _artifacts/wyrm-hunt-web/; see writeWeb)
//
// Zam runs a widget as one self-contained HTML file, so the build inlines everything:
// index.html is the page, style.css its styles, and game.js the entry of a script bundle
// (rules, computer player, 3D board, three.js). SVG files import as text.
//
// The models come from free asset packs (see README.md). They are downloaded at pinned
// revisions, cached in node_modules/.cache, trimmed to the parts the board uses,
// compressed (meshopt, then gzip, which the browser undoes with DecompressionStream), and
// inlined as base64 strings. The music, sounds and fonts are already compressed formats,
// which gzip shrinks by a few per cent at most, so they go in as they are.
//
// The script, the styles and the page are minified (swc, Lightning CSS and svgo). The page's
// markup and styles go into the script, which, with the models and sounds also inside, is
// gzipped once more and stored as 7-bit text behind a small loader (see packScript).
// NOMINIFY=1 keeps the script, styles and page readable and unpacked, for debugging.

import { build, context } from "esbuild";
import { transformAsync } from "@babel/core";
import solidPreset from "babel-preset-solid";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { dedup, mergeDocuments, meshopt, prune, quantize, resample, unpartition, weld } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import { minify as swcMinify } from "@swc/core";
import { transform as transformCss } from "lightningcss";
import { optimize as optimizeSvg } from "svgo";
import { collectCredits, creditsHtml, creditsMarkdown, packagePath } from "./attribution.mjs";
import { gzipSmallest, packScript } from "./pack.mjs";
import { cachedModelBytes, fetchedModelSource, inlineModelSource } from "./model-source.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const widgetFile = join(root, "widgets", "com.zam.wyrm-hunt", "widget.html");
const WEB = process.argv.includes("--web");
const webDir = join(root, "_artifacts", "wyrm-hunt-web");
const webAssets = join(webDir, "assets");
const cache = join(root, "node_modules", ".cache", "zam-plugin-build", "wyrm-hunt");
mkdirSync(cache, { recursive: true });

const KAYKIT = "https://raw.githubusercontent.com/KayKit-Game-Assets";
const ADVENTURERS = `${KAYKIT}/KayKit-Character-Pack-Adventures-1.0/672074b73ba276876a19e8816ecdc5241817ab47/addons/kaykit_character_pack_adventures/Characters/gltf`;
const HEXAGONS = `${KAYKIT}/KayKit-Medieval-Hexagon-Pack-1.0/84fa4e91af6a88989be7c99e0891cede11f2ca38/addons/kaykit_medieval_hexagon_pack/Assets/gltf`;
// poly.pizza serves this file at a fixed address, so its hash pins the version
const DRAGON = {
    url: "https://static.poly.pizza/7523af18-fbad-4f98-a1e4-e88a8dacd4ff.glb",
    sha256: "0cd6af8839fb47442a7ecc5528391ec40513664913c20aedd65ede1295af9e20",
};

/** Dwarf clips the board plays; the Barbarian file carries them for all three dwarves (they share one skeleton). */
const DWARF_CLIPS = [
    "Idle",
    "Walking_A",
    "1H_Melee_Attack_Chop",
    "Dualwield_Melee_Attack_Chop",
    "2H_Ranged_Shoot",
    "Throw",
    "Block",
    "Hit_A",
    "Death_A",
    "Death_A_Pose",
    "Cheer",
    "2H_Melee_Idle",
    "2H_Ranged_Aiming",
    "Jump_Full_Short",
];
/** Meshes each character file contributes. The board assembles the dwarves from these parts. */
const CHARACTER_PARTS = {
    Barbarian: [
        "Barbarian_ArmLeft",
        "Barbarian_ArmRight",
        "Barbarian_Body",
        "Barbarian_Head",
        "Barbarian_LegLeft",
        "Barbarian_LegRight",
        "Barbarian_Cape",
        "Barbarian_Round_Shield",
        "1H_Axe",
        "1H_Axe_Offhand",
        "Barbarian_Hat",
    ],
    Knight: ["Knight_ArmLeft", "Knight_ArmRight", "Knight_Body", "Knight_LegLeft", "Knight_LegRight", "Knight_Helmet"],
    Rogue: ["2H_Crossbow"],
};
/** Hexagon pack pieces for the valley around the board, by folder. */
const SCENERY = {
    "tiles/base": ["hex_grass", "hex_water"],
    "decoration/nature": [
        "hills_A",
        "hills_A_trees",
        "hills_B_trees",
        "hills_C",
        "hills_C_trees",
        "mountain_A",
        "mountain_A_grass",
        "mountain_A_grass_trees",
        "mountain_B",
        "mountain_B_grass_trees",
        "mountain_C",
        "mountain_C_grass",
        "rock_single_A",
        "rock_single_B",
        "rock_single_C",
        "rock_single_D",
        "rock_single_E",
        "tree_single_A",
        "tree_single_B",
        "trees_A_medium",
        "trees_B_large",
        "trees_B_small",
    ],
};

async function download(url, sha256) {
    const name = createHash("sha256").update(url).digest("hex").slice(0, 16) + "-" + url.split("/").pop();
    const path = join(cache, name);
    const sum = (b) => createHash("sha256").update(b).digest("hex");
    if (existsSync(path) && (!sha256 || sum(readFileSync(path)) === sha256)) return readFileSync(path);
    console.log(`Downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (sha256 && sum(bytes) !== sha256) throw new Error(`${url}: SHA-256 mismatch`);
    writeFileSync(path, bytes);
    return bytes;
}

/** Reads a .gltf with its .bin and texture from the hexagon pack. */
async function readHexPiece(io, folder, name) {
    const base = `${HEXAGONS}/${folder}/`;
    const json = JSON.parse((await download(base + name + ".gltf")).toString("utf8"));
    const resources = {};
    for (const entry of [...(json.buffers || []), ...(json.images || [])]) {
        if (entry.uri) resources[entry.uri] = new Uint8Array(await download(base + entry.uri));
    }
    return io.readJSON({ json, resources });
}

async function compress(doc) {
    // resample drops keyframes that linear interpolation between their neighbours reproduces
    await doc.transform(resample(), prune(), dedup(), weld(), quantize(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
    return doc;
}

async function buildCharacter(io, name) {
    const doc = await io.readBinary(await download(`${ADVENTURERS}/${name}.glb`));
    const keep = new Set(CHARACTER_PARTS[name]);
    for (const node of doc.getRoot().listNodes()) {
        if (node.getMesh() && !keep.has(node.getName())) node.dispose();
    }
    for (const clip of doc.getRoot().listAnimations()) {
        if (name === "Barbarian" && DWARF_CLIPS.includes(clip.getName())) continue;
        // disposing the clip alone leaves its samplers holding the keyframe data
        clip.listSamplers().forEach((s) => s.dispose());
        clip.listChannels().forEach((c) => c.dispose());
        clip.dispose();
    }
    return io.writeBinary(await compress(doc));
}

async function buildDragon(io) {
    const doc = await io.readBinary(await download(DRAGON.url, DRAGON.sha256));
    return io.writeBinary(await compress(doc));
}

/** One file with every scenery piece as a top-level node named after the piece. */
async function buildScenery(io) {
    const doc = await io.readJSON({ json: { asset: { version: "2.0" } }, resources: {} });
    const scene = doc.createScene("scenery");
    for (const [folder, names] of Object.entries(SCENERY)) {
        for (const name of names) {
            const piece = await readHexPiece(io, folder, name);
            const map = mergeDocuments(doc, piece);
            for (const pieceScene of piece.getRoot().listScenes()) {
                const merged = map.get(pieceScene);
                const group = doc.createNode(name);
                for (const child of merged.listChildren()) group.addChild(child);
                scene.addChild(group);
                merged.dispose();
            }
        }
    }
    doc.getRoot().setDefaultScene(scene);
    await doc.transform(unpartition());
    return io.writeBinary(await compress(doc));
}

/** The addresses of the model files the build downloads, for the credits. Textures and buffers come from the same folders. */
function modelSources() {
    const characters = Object.keys(CHARACTER_PARTS).map((name) => `${ADVENTURERS}/${name}.glb`);
    const scenery = Object.entries(SCENERY).flatMap(([folder, names]) => names.map((name) => `${HEXAGONS}/${folder}/${name}.gltf`));
    return [DRAGON.url, ...characters, ...scenery];
}

/** The compressed models as a JS module of base64 strings, cached until this file changes. */
async function assetModule() {
    const key = createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url))).digest("hex").slice(0, 16);
    const path = join(cache, `assets-${key}.js`);
    if (existsSync(path)) return readFileSync(path, "utf8");
    await MeshoptEncoder.ready;
    const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({
        "meshopt.encoder": MeshoptEncoder,
    });
    const assets = {
        dragon: await buildDragon(io),
        barbarian: await buildCharacter(io, "Barbarian"),
        knight: await buildCharacter(io, "Knight"),
        rogue: await buildCharacter(io, "Rogue"),
        scenery: await buildScenery(io),
    };
    const packed = {};
    for (const [name, bytes] of Object.entries(assets)) {
        packed[name] = await gzipSmallest(bytes);
        console.log(`${name}.glb: ${(bytes.length / 1024).toFixed(0)} KB, gzipped ${(packed[name].length / 1024).toFixed(0)} KB`);
    }
    const code = Object.entries(packed)
        .map(([name, bytes]) => `export const ${name} = "${Buffer.from(bytes).toString("base64")}";`)
        .join("\n");
    writeFileSync(path, code);
    return code;
}

const models = await assetModule();
// the web build fetches the models as files of their own
const modelFiles = WEB ? writeModelFiles(models) : null;
const options = {
    entryPoints: ["game.js"],
    absWorkingDir: here,
    bundle: true,
    write: false,
    format: "iife",
    // swc minifies the bundle in writeWidget and writeWeb
    minify: false,
    // the licences of bundled code reach the widget through the credits (see credits.mjs)
    legalComments: "none",
    // lists the bundled files, to check that the credits cover them
    metafile: true,
    target: "es2020",
    // sounds and pictures: inside the script for the widget, files of their own for the web build
    loader: Object.fromEntries([".woff2", ".png", ".jpg", ".webp", ".mp3", ".ogg"].map((ext) => [ext, WEB ? "file" : "dataurl"])),
    ...(WEB ? { outdir: webAssets, entryNames: "game", assetNames: "[name]-[hash]", publicPath: "assets" } : {}),
    plugins: [
        {
            // the UI is written in SolidJS: its JSX compiles to plain DOM code with babel-preset-solid
            name: "solid-jsx",
            setup(b) {
                b.onLoad({ filter: /\.jsx$/ }, async (args) => {
                    const source = readFileSync(args.path, "utf8");
                    const out = await transformAsync(source, { filename: args.path, presets: [[solidPreset, { generate: "dom" }]], babelrc: false, configFile: false });
                    return { contents: out.code, loader: "js" };
                });
            },
        },
        {
            name: "minify-svg",
            setup(b) {
                b.onLoad({ filter: /\.svg$/ }, (args) => ({ contents: readIcon(args.path), loader: "text" }));
            },
        },
        {
            name: "wyrm-assets",
            setup(b) {
                b.onResolve({ filter: /^wyrm-assets$/ }, () => ({ path: "wyrm-assets", namespace: "wyrm-assets" }));
                b.onLoad({ filter: /.*/, namespace: "wyrm-assets" }, () => ({
                    contents: WEB ? fetchedModelSource(modelFiles) : inlineModelSource(models),
                    loader: "js",
                }));
            },
        },
        {
            name: "write-widget",
            setup(b) {
                b.onEnd(async (result) => {
                    if (result.errors.length) return;
                    const inputs = Object.keys(result.metafile.inputs);
                    if (WEB) await writeWeb(result.outputFiles, inputs);
                    else await writeWidget(result.outputFiles[0].text, inputs);
                });
            },
        },
    ],
};

/** An icon's minified SVG. 2 decimals is a hundredth of a unit in the icons' 512-unit view box. */
function readIcon(path) {
    return optimizeSvg(readFileSync(path, "utf8"), { multipass: true, floatPrecision: 2 }).data;
}

/** The first 10 hex digits of a SHA-256: enough to tell any two versions of a file apart. */
function contentHash(bytes) {
    return createHash("sha256").update(bytes).digest("hex").slice(0, 10);
}

/** Writes each gzipped model to the web build's assets as <name>-<hash>.bin; returns their addresses. */
function writeModelFiles(cached) {
    rmSync(webDir, { recursive: true, force: true });
    mkdirSync(webAssets, { recursive: true });
    const files = {};
    for (const [name, bytes] of Object.entries(cachedModelBytes(cached))) {
        const file = `${name}-${contentHash(bytes)}.bin`;
        writeFileSync(join(webAssets, file), bytes);
        files[name] = "assets/" + file;
    }
    return files;
}

/**
 * The styles with their fonts, and the page with its credits and its loading screen, whose
 * styles go into the page itself; writes CREDITS.md.
 * `fontUrl(path)` gives the address of a font file from node_modules as style.css needs it,
 * and `pageFontUrl(path)` as the page's own styles need it.
 */
function stylesAndPage(inputs, fontUrl, pageFontUrl = fontUrl) {
    const fonts = [];
    const readStyles = (filename, addressOf) => {
        const source = readFileSync(join(here, filename), "utf8").replace(/url\("font:([^"]+)"\)/g, (_, path) => {
            fonts.push(path);
            return `url("${addressOf(path)}")`;
        });
        return transformCss({ code: Buffer.from(source), filename, minify: true }).code.toString();
    };
    const css = readStyles("style.css", fontUrl);
    const loadingCss = readStyles("loading.css", pageFontUrl);

    const files = inputs.filter((path) => !path.startsWith("wyrm-assets:"));
    const credits = collectCredits({
        local: files.filter((path) => packagePath(path) === null),
        packages: [...files.map(packagePath).filter(Boolean), ...fonts],
        downloads: modelSources(),
    });
    writeFileSync(join(here, "CREDITS.md"), creditsMarkdown(credits));
    // after minifyPage, which would strip the indentation of the licence texts
    const page = minifyPage(readFileSync(join(here, "index.html"), "utf8"))
        .replace("<!-- build:credits -->", () => creditsHtml(credits))
        .replace("<!-- build:emblem -->", () => readIcon(join(here, "icons", "lorc--dragon-head.svg")))
        .replace("<!-- build:style -->", () => `<style>${loadingCss}</style><!-- build:style -->`);
    return { css, page };
}

/**
 * Puts the page, its styles, the credits and the script bundle together into widget.html, and
 * writes CREDITS.md.
 *
 * The page's markup and styles travel inside the packed script, which compresses them about
 * fivefold. The script adds them before its own code runs; until then the body holds only the
 * loading screen, which stays outside the script.
 *
 * @param {string} bundle
 * @param {string[]} inputs the bundled files, relative to this folder
 */
async function writeWidget(bundle, inputs) {
    // the fonts go into the styles as data URLs
    const { css, page } = stylesAndPage(inputs, (path) => `data:font/woff2;base64,${readFileSync(join(root, "node_modules", path)).toString("base64")}`);

    let html;
    if (process.env.NOMINIFY) {
        if (bundle.includes("</script")) throw new Error("bundle contains </script");
        html = page.replace("<!-- build:style -->", () => `<style>${css}</style>`).replace("<!-- build:page -->", "").replace("<!-- build:script -->", () => `<script>${bundle}</script>`);
    } else {
        const markup = page.match(/<!-- build:page -->([\s\S]*)<!-- build:script -->/)[1];
        const addPage =
            `document.body.insertAdjacentHTML("afterbegin",${JSON.stringify(markup)});` +
            `document.head.appendChild(Object.assign(document.createElement("style"),{textContent:${JSON.stringify(css)}}));`;
        const script = await packScript(await minifyScript(addPage + bundle));
        html = page.replace("<!-- build:style -->", "").replace("<!-- build:page -->", "").replace(markup, "").replace("<!-- build:script -->", () => script);
    }

    writeFileSync(widgetFile, html);
    console.log(`widget.html: ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB`);
}

/**
 * Writes the web build: a small index.html, and every other file in assets/ under a name
 * that carries a hash of its contents, so a file's name changes exactly when its contents do.
 * A service worker (sw.js) keeps those files in the browser's Cache Storage and serves them
 * from there: after a change, a phone downloads only the files that changed, usually just the
 * script. The page itself always comes from the network first, so a new build shows at once.
 *
 * @param {import("esbuild").OutputFile[]} outputs the script and the sounds and pictures it imports
 * @param {string[]} inputs the bundled files, relative to this folder
 */
async function writeWeb(outputs, inputs) {
    const written = new Set(readdirSync(webAssets).filter((name) => name.endsWith(".bin")));
    const write = (name, bytes) => {
        writeFileSync(join(webAssets, name), bytes);
        written.add(name);
        return name;
    };
    const hashed = (name, ext, bytes) => write(`${name}-${contentHash(bytes)}.${ext}`, bytes);

    // the fonts are copied next to the styles
    const copyFont = (path) => hashed(basename(path, ".woff2"), "woff2", readFileSync(join(root, "node_modules", path)));
    const { css, page } = stylesAndPage(inputs, copyFont, (path) => "assets/" + copyFont(path));
    const styleFile = hashed("style", "css", css);

    let scriptFile;
    for (const file of outputs) {
        const name = basename(file.path);
        if (name !== "game.js") write(name, file.contents);
        else scriptFile = hashed("game", "js", process.env.NOMINIFY ? file.text : await minifyScript(file.text));
    }

    // files of earlier builds go; the models stay, writeModelFiles wrote them for this one
    for (const name of readdirSync(webAssets)) if (!written.has(name)) rmSync(join(webAssets, name));
    const assets = [...written].sort().map((name) => "assets/" + name);
    // only browsers without WebGL need the flat board's pictures
    const onDemand = assets.filter((path) => path.endsWith(".webp"));
    writeFileSync(join(webDir, "sw.js"), serviceWorker(assets, onDemand));

    const html = page
        .replace("<!-- build:style -->", "")
        // after the loading screen, which then shows without waiting for the styles
        .replace("<!-- build:page -->", () => `<link rel="stylesheet" href="assets/${styleFile}">`)
        .replace(
            "<!-- build:script -->",
            () => `<script src="assets/${scriptFile}"></script><script>if("serviceWorker"in navigator)addEventListener("load",()=>navigator.serviceWorker.register("sw.js"))</script>`,
        );
    writeFileSync(join(webDir, "index.html"), html);
    const total = assets.reduce((sum, path) => sum + readFileSync(join(webDir, path)).length, Buffer.byteLength(html));
    console.log(`web build: ${assets.length + 2} files, ${(total / 1024).toFixed(0)} KB, in ${webDir}`);
}

/**
 * The web build's service worker. Files in assets/ never change under one name, so it serves
 * them from its cache and fetches only the ones it lacks. Every other file of the page (the
 * page, the worker itself) comes from the network, or from the cache when offline. Once a new
 * build's worker takes over, it drops the cached files the new build no longer lists and adds
 * the ones it lacks, except those in `onDemand`, which it keeps once the page has asked for them.
 */
function serviceWorker(assets, onDemand) {
    return `// generated by build.mjs --web
const ASSETS = ${JSON.stringify(assets)};
const ON_DEMAND = ${JSON.stringify(onDemand)};
const CACHE = "wyrm-hunt-assets";
const PAGES = "wyrm-hunt-pages";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
    event.waitUntil((async () => {
        const keep = new Set(ASSETS.map((path) => new URL(path, self.registration.scope).href));
        const cache = await caches.open(CACHE);
        for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request);
        await self.clients.claim();
        // on a first visit the page fetched its files before this worker ran: they are still in
        // the browser's HTTP cache, so "force-cache" stores them here without downloading again
        for (const path of ASSETS) {
            const url = new URL(path, self.registration.scope).href;
            if (ON_DEMAND.includes(path) || (await cache.match(url))) continue;
            const response = await fetch(url, { cache: "force-cache" }).catch(() => null);
            if (response && response.ok) await cache.put(url, response);
        }
    })());
});

self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
    const path = request.url.slice(self.registration.scope.length);
    event.respondWith(path.startsWith("assets/") ? cacheFirst(request) : networkFirst(request));
});

async function cacheFirst(request) {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(request);
    if (hit) return hit;
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
}

async function networkFirst(request) {
    const cache = await caches.open(PAGES);
    try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
    } catch (error) {
        const hit = await cache.match(request, { ignoreSearch: true });
        if (hit) return hit;
        throw error;
    }
}
`;
}

/** Minifies the bundle with swc, which compresses a few per cent smaller than esbuild's minifier. */
async function minifyScript(code) {
    const result = await swcMinify(code, {
        ecma: 2020,
        compress: { passes: 3 },
        mangle: true,
        format: { comments: false },
    });
    return result.code;
}

/**
 * Drops the page's comments (except the build markers) and indentation. Each line break
 * stays as a single whitespace character, so spaces between inline elements still show.
 */
function minifyPage(page) {
    return page
        .replace(/<!--(?! build:)[\s\S]*?-->/g, "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join("\n");
}

if (process.argv.includes("--watch")) {
    const ctx = await context(options);
    await ctx.watch();
    console.log("Watching src/wyrm-hunt for changes");
} else await build(options);
