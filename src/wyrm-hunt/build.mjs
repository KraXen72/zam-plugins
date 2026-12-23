// Builds the Wyrm Hunt widget from this folder into widgets/com.zam.wyrm-hunt/widget.html.
//
//   pnpm build:wyrm-hunt         (then pnpm build:widgets)
//   pnpm build:wyrm-hunt --watch (rebuilds on every change in this folder)
//   pnpm build:wyrm-hunt --web   (the web build in _artifacts/wyrm-hunt-web/; see writeWeb)
//   pnpm build:wyrm-hunt --online (the web build with online matches, in _artifacts/wyrm-hunt-online/,
//                                  served by the Worker in online/)
//
// Zam runs a widget as one self-contained HTML file, so the build inlines everything:
// index.html is the page, style.css its styles, and game.js the entry of a script bundle
// (rules, computer player, 3D board, three.js). SVG files import as text.
//
// The models come from free asset packs (see README.md). The dragon is in models/. The others are
// downloaded at pinned revisions, trimmed to the parts the board uses, compressed (meshopt) and
// cached in node_modules/.cache. The dwarves' clips leave their model, whose format needs more
// room to describe them than they take, and become recordings (see anim/recording.js).
//
// The script, the styles and the page are minified (swc, Lightning CSS and svgo). The page's
// markup and styles go into the script. The script, the models and the clips are compressed
// together. The pictures and sounds, already compressed formats, go next to them as they are, and
// a small loader unpacks it all (see packScript).
// NOMINIFY=1 keeps the script, styles and page readable and unpacked, for debugging.

import { build, context } from "esbuild";
import { transformAsync } from "@babel/core";
import solidPreset from "babel-preset-solid";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { dedup, mergeDocuments, meshopt, prune, quantize, resample, unpartition, weld } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import { minify as swcMinify } from "@swc/core";
import { transform as transformCss } from "lightningcss";
import { optimize as optimizeSvg } from "svgo";
import { PropertyBinding } from "three";
import { packRecording } from "./anim/pack-recording.js";
import { FPS, pack } from "./anim/recording.js";
import { collectCredits, creditsHtml, creditsMarkdown, packagePath } from "./attribution.mjs";
import { gzipSmallest, packScript } from "./pack.mjs";
import { cachedModelBytes, fetchedModelSource, inlineModelSource, packedModelSource } from "./model-source.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const widgetFile = join(root, "widgets", "com.zam.wyrm-hunt", "widget.html");
/** The online build is the web build, started from online/entry.js and served from the site's root. */
const ONLINE = process.argv.includes("--online");
const WEB = ONLINE || process.argv.includes("--web");
/** Whether the files the script needs go next to it, for the loader to unpack (see packScript). */
const PACKED = !WEB && !process.env.NOMINIFY;
const webDir = join(root, "_artifacts", ONLINE ? "wyrm-hunt-online" : "wyrm-hunt-web");
// match links (/m/<code>) show the same page, so its files are addressed from the site's root
const BASE = ONLINE ? "/" : "";
// the picture a chat app shows for a match link: the Matrix invite card (see online/bake-preview.mjs)
const PREVIEW_IMAGE = join(here, "online", "preview.jpg");
const webAssets = join(webDir, "assets");
const cache = join(root, "node_modules", ".cache", "zam-plugin-build", "wyrm-hunt");
mkdirSync(cache, { recursive: true });

const KAYKIT = "https://raw.githubusercontent.com/KayKit-Game-Assets";
const ADVENTURERS = `${KAYKIT}/KayKit-Character-Pack-Adventures-1.0/672074b73ba276876a19e8816ecdc5241817ab47/addons/kaykit_character_pack_adventures/Characters/gltf`;
const HEXAGONS = `${KAYKIT}/KayKit-Medieval-Hexagon-Pack-1.0/84fa4e91af6a88989be7c99e0891cede11f2ca38/addons/kaykit_medieval_hexagon_pack/Assets/gltf`;
// already compressed (see models/README.md)
const DRAGON = "models/dragon.glb";

/** Dwarf clips the board plays; the Barbarian file carries them for all three dwarves (they share one skeleton). */
const DWARF_CLIPS = [
    "Idle",
    "2H_Melee_Idle",
    "Walking_A",
    "Running_A",
    "1H_Melee_Attack_Chop",
    "2H_Melee_Attack_Slice",
    "Dualwield_Melee_Attack_Slice",
    "Dodge_Backward",
    "2H_Ranged_Aiming",
    "2H_Ranged_Shoot",
    "2H_Ranged_Reload",
    "Throw",
    "Block",
    "Block_Hit",
    "Hit_B",
    "Jump_Land",
    "Jump_Full_Short",
    "Cheer",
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

async function download(url) {
    const name = createHash("sha256").update(url).digest("hex").slice(0, 16) + "-" + url.split("/").pop();
    const path = join(cache, name);
    if (existsSync(path)) return readFileSync(path);
    console.log(`Downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const bytes = Buffer.from(await res.arrayBuffer());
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

/** Removes every clip whose name is not in `keep`. */
function removeClips(doc, keep = []) {
    for (const clip of doc.getRoot().listAnimations()) {
        if (keep.includes(clip.getName())) continue;
        // disposing the clip alone leaves its samplers holding the keyframe data
        clip.listSamplers().forEach((s) => s.dispose());
        clip.listChannels().forEach((c) => c.dispose());
        clip.dispose();
    }
}

/** One of the characters' files, without its clips. */
async function buildCharacter(io, name) {
    const doc = await io.readBinary(await download(`${ADVENTURERS}/${name}.glb`));
    const keep = new Set(CHARACTER_PARTS[name]);
    for (const node of doc.getRoot().listNodes()) {
        if (node.getMesh() && !keep.has(node.getName())) node.dispose();
    }
    removeClips(doc);
    return io.writeBinary(await compress(doc));
}

/** What three.js calls the part of a bone that a glTF channel moves. */
const TRACK_NAMES = { translation: "position", rotation: "quaternion", scale: "scale" };

/** A glTF channel as a recording's track (see recordClip in anim/recording.js), with all its keys. */
function recordChannel(channel) {
    const part = channel.getTargetPath();
    const sampler = channel.getSampler();
    if (sampler.getInterpolation() !== "LINEAR") throw new Error("only linear clips can be recorded");
    const times = sampler.getInput().getArray();
    const output = sampler.getOutput();
    const values = Array.from({ length: output.getCount() }, (_, k) => output.getElement(k, [])).flat();

    const isRotation = part === "rotation";
    const range = isRotation ? 1 : Math.max(1e-6, ...values.map(Math.abs));
    const frames = Array.from(times, (t) => Math.round(t * FPS));
    if (frames.some((frame, k) => Math.abs(frame / FPS - times[k]) > 1e-4)) throw new Error(`a key lies between two frames at ${FPS} a second`);
    return {
        name: `${PropertyBinding.sanitizeNodeName(channel.getTargetNode().getName())}.${TRACK_NAMES[part]}`,
        type: isRotation ? "quaternion" : "vector",
        ...(!isRotation && { range }),
        // whole numbers below 32767 come through this range unchanged
        frames: pack(frames, 32767),
        values: pack(values, range),
    };
}

/** The dwarves' clips by name, as recordings. */
async function recordDwarfClips(io) {
    const doc = await io.readBinary(await download(`${ADVENTURERS}/Barbarian.glb`));
    removeClips(doc, DWARF_CLIPS);
    // drops the keys that linear interpolation between their neighbours reproduces
    await doc.transform(resample());
    const record = (clip) => {
        const duration = Math.max(...clip.listSamplers().flatMap((sampler) => [...sampler.getInput().getArray()]));
        return [clip.getName(), { duration, tracks: clip.listChannels().map(recordChannel) }];
    };
    return Object.fromEntries(doc.getRoot().listAnimations().map(record));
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
    return [...characters, ...scenery];
}

/** The compressed models and the dwarves' clips, gzipped, as a JS module of base64 strings, cached until this file or the dragon changes. */
async function assetModule() {
    const dragon = readFileSync(join(here, DRAGON));
    const key = createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url))).update(dragon).digest("hex").slice(0, 16);
    const path = join(cache, `assets-${key}.js`);
    if (existsSync(path)) return readFileSync(path, "utf8");
    await MeshoptEncoder.ready;
    const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({
        "meshopt.encoder": MeshoptEncoder,
    });
    const assets = {
        dragon,
        barbarian: await buildCharacter(io, "Barbarian"),
        knight: await buildCharacter(io, "Knight"),
        rogue: await buildCharacter(io, "Rogue"),
        scenery: await buildScenery(io),
        dwarfRecording: Buffer.from(JSON.stringify(await recordDwarfClips(io))),
    };
    const packed = {};
    for (const [name, bytes] of Object.entries(assets)) {
        packed[name] = await gzipSmallest(bytes);
        console.log(`${name}: ${(bytes.length / 1024).toFixed(0)} KB, gzipped ${(packed[name].length / 1024).toFixed(0)} KB`);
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

/** The kinds of the pictures and sounds the script imports. */
const MEDIA_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".avif": "image/avif", ".mp3": "audio/mpeg", ".webm": "audio/webm" };

/** The files for the widget's loader to unpack (see packScript), by name; a build adds those the script imports. */
const packedFiles = { compressed: PACKED ? unpackedModels() : {}, stored: {} };

function unpackedModels() {
    const files = {};
    for (const [name, bytes] of Object.entries(cachedModelBytes(models))) {
        const contents = gunzipSync(bytes);
        files["models/" + name] = name === "dwarfRecording" ? packRecording(JSON.parse(contents)) : contents;
    }
    return files;
}

/** Has the script find its pictures, sounds and recorded clips among the packed files. */
const packFilesPlugin = {
    name: "pack-files",
    setup(b) {
        b.onLoad({ filter: new RegExp(`\\.(${Object.keys(MEDIA_TYPES).map((ext) => ext.slice(1)).join("|")})$`) }, ({ path }) => {
            const name = relative(here, path);
            packedFiles.stored[name] = readFileSync(path);
            return { contents: `import { fileUrl } from "./packed-files.js"; export default fileUrl(${JSON.stringify(name)}, "${MEDIA_TYPES[extname(path)]}");`, resolveDir: here };
        });
        b.onLoad({ filter: /[\\/]anim[\\/][\w-]+\.json$/ }, ({ path }) => {
            const name = relative(here, path);
            packedFiles.compressed[name] = packRecording(JSON.parse(readFileSync(path, "utf8")));
            const source = `import { fileBytes } from "./packed-files.js"; import { unpackRecording } from "./anim/pack-recording.js"; export default unpackRecording(fileBytes(${JSON.stringify(name)}));`;
            return { contents: source, resolveDir: here };
        });
    },
};

function modelModule() {
    if (WEB) return fetchedModelSource(modelFiles);
    return PACKED ? packedModelSource() : inlineModelSource(models);
}

const options = {
    entryPoints: [ONLINE ? "online/entry.js" : "game.js"],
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
    // sounds and pictures: files of their own for the web build, inside the readable widget's script
    loader: Object.fromEntries(Object.keys(MEDIA_TYPES).map((ext) => [ext, WEB ? "file" : "dataurl"])),
    ...(WEB ? { outdir: webAssets, entryNames: "game", assetNames: "[name]-[hash]", publicPath: BASE + "assets" } : {}),
    plugins: [
        ...(PACKED ? [packFilesPlugin] : []),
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
                b.onLoad({ filter: /.*/, namespace: "wyrm-assets" }, () => ({ contents: modelModule(), loader: "js", resolveDir: here }));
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
        files[name] = BASE + "assets/" + file;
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
        local: [DRAGON, ...files.filter((path) => packagePath(path) === null)],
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
        const script = packScript(await minifyScript(addPage + bundle), packedFiles);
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
    const { css, page } = stylesAndPage(inputs, copyFont, (path) => BASE + "assets/" + copyFont(path));
    const styleFile = hashed("style", "css", css);
    const previewFile = ONLINE ? hashed("preview", "jpg", readFileSync(PREVIEW_IMAGE)) : null;

    let scriptFile;
    for (const file of outputs) {
        const name = basename(file.path);
        if (name !== "game.js") write(name, file.contents);
        else scriptFile = hashed("game", "js", process.env.NOMINIFY ? file.text : await minifyScript(file.text));
    }

    // files of earlier builds go; the models stay, writeModelFiles wrote them for this one
    for (const name of readdirSync(webAssets)) if (!written.has(name)) rmSync(join(webAssets, name));
    const assets = [...written].sort().map((name) => "assets/" + name);
    // only browsers without WebGL need the flat board's pictures, and only chat apps the preview
    const onDemand = assets.filter((path) => path.endsWith(".avif") || path.startsWith("assets/preview-"));
    writeFileSync(join(webDir, "sw.js"), serviceWorker(assets, onDemand));

    const html = page
        .replace("<!-- build:style -->", () => (ONLINE ? previewTags(BASE + "assets/" + previewFile) : ""))
        // after the loading screen, which then shows without waiting for the styles
        .replace("<!-- build:page -->", () => `<link rel="stylesheet" href="${BASE}assets/${styleFile}">`)
        .replace(
            "<!-- build:script -->",
            () =>
                `<script src="${BASE}assets/${scriptFile}"></script><script>if("serviceWorker"in navigator)addEventListener("load",()=>navigator.serviceWorker.register("${BASE}sw.js"))</script>`,
        );
    writeFileSync(join(webDir, "index.html"), html);
    const total = assets.reduce((sum, path) => sum + readFileSync(join(webDir, path)).length, Buffer.byteLength(html));
    console.log(`web build: ${assets.length + 2} files, ${(total / 1024).toFixed(0)} KB, in ${webDir}`);
}

/**
 * The tags chat apps such as Discord and WhatsApp read for a link's preview. The Worker makes
 * the picture's address absolute and sets og:url to the link itself (see online/worker.js).
 */
function previewTags(image) {
    const description = "Play Wyrm Hunt with me: one dragon against three dwarves, in the browser.";
    return [
        `<meta name="description" content="${description}">`,
        `<meta property="og:type" content="website">`,
        `<meta property="og:title" content="Wyrm Hunt">`,
        `<meta property="og:description" content="${description}">`,
        `<meta property="og:image" content="${image}">`,
        `<meta property="og:image:width" content="800">`,
        `<meta property="og:image:height" content="420">`,
        `<meta property="og:url" content="/">`,
        `<meta name="twitter:card" content="summary_large_image">`,
    ].join("");
}

/**
 * The web build's service worker. Files in assets/ never change under one name, so it serves
 * them from its cache and fetches only the ones it lacks. Every other file of the page (the
 * page, the worker itself) comes from the network, or from the cache when offline. Once a new
 * build's worker takes over, it drops the cached files the new build no longer lists and adds
 * the ones it lacks, except those in `onDemand`, which it keeps once the page has asked for them.
 * Every match link (m/<code>) shows the same page, so they share one cached copy.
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
    const path = request.url.slice(self.registration.scope.length);
    const key = request.mode === "navigate" && path.startsWith("m/") ? new URL("m/", self.registration.scope).href : request;
    try {
        const response = await fetch(request);
        if (response.ok) await cache.put(key, response.clone());
        return response;
    } catch (error) {
        const hit = await cache.match(key, { ignoreSearch: true });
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
