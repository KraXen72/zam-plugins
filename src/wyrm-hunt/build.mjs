// Builds the Wyrm Hunt widget from this folder into widgets/com.zam.wyrm-hunt/widget.html.
//
//   npm run build:wyrm-hunt            (then npm run build:widgets)
//   npm run build:wyrm-hunt -- --watch (rebuilds on every change in this folder)
//
// Zam runs a widget as one self-contained HTML file, so the build inlines everything:
// index.html is the page, style.css its styles, and game.js the entry of a script bundle
// (rules, computer player, 3D board, three.js). SVG files import as text.
//
// The models come from free asset packs (see README.md). They are downloaded at pinned
// revisions, cached in node_modules/.cache, trimmed to the parts the board uses,
// compressed (meshopt, then gzip, which the browser undoes with DecompressionStream), and
// inlined as base64. The music, sounds and fonts are already compressed formats, which gzip
// shrinks by a few per cent at most, so they go in as they are.
//
// The script, the styles and the page are minified, and the script is gzipped behind a small
// loader (see packScript). NOMINIFY=1 keeps the script readable and unpacked, for debugging.

import { build, context, transformSync } from "esbuild";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { dedup, mergeDocuments, meshopt, prune, quantize, unpartition, weld } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const widgetFile = join(root, "widgets", "com.zam.wyrm-hunt", "widget.html");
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
    await doc.transform(prune(), dedup(), weld(), quantize(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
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
    for (const [name, bytes] of Object.entries(assets))
        console.log(`${name}.glb: ${(bytes.length / 1024).toFixed(0)} KB, gzipped ${(gzipSync(bytes, { level: 9 }).length / 1024).toFixed(0)} KB`);
    const code = Object.entries(assets)
        .map(([name, bytes]) => `export const ${name} = "${gzipSync(bytes, { level: 9 }).toString("base64")}";`)
        .join("\n");
    writeFileSync(path, code);
    return code;
}

const models = await assetModule();
const options = {
    entryPoints: [join(here, "game.js")],
    bundle: true,
    write: false,
    format: "iife",
    minify: !process.env.NOMINIFY,
    legalComments: "inline",
    target: "es2020",
    loader: { ".svg": "text", ".woff2": "dataurl", ".png": "dataurl", ".jpg": "dataurl", ".mp3": "dataurl" },
    plugins: [
        {
            name: "wyrm-assets",
            setup(b) {
                b.onResolve({ filter: /^wyrm-assets$/ }, () => ({ path: "wyrm-assets", namespace: "wyrm-assets" }));
                b.onLoad({ filter: /.*/, namespace: "wyrm-assets" }, () => ({ contents: models, loader: "js" }));
            },
        },
        {
            name: "write-widget",
            setup(b) {
                b.onEnd((result) => {
                    if (result.errors.length) return;
                    writeWidget(result.outputFiles[0].text);
                });
            },
        },
    ],
};

/** Puts the page, its styles and the script bundle together into widget.html. */
function writeWidget(code) {
    if (code.includes("</script")) throw new Error("bundle contains </script");
    // url("font:<package path>") in the styles becomes the font file as a data URL
    const source = readFileSync(join(here, "style.css"), "utf8").replace(
        /url\("font:([^"]+)"\)/g,
        (_, path) => `url("data:font/woff2;base64,${readFileSync(join(root, "node_modules", path)).toString("base64")}")`,
    );
    const css = transformSync(source, { loader: "css", minify: true }).code;
    const page = minifyPage(readFileSync(join(here, "index.html"), "utf8"));
    const script = process.env.NOMINIFY ? `<script>${code}</script>` : packScript(code);
    const html = page.replace("<!-- build:style -->", () => `<style>${css}</style>`).replace("<!-- build:script -->", () => script);
    writeFileSync(widgetFile, html);
    console.log(`widget.html: ${(html.length / 1024).toFixed(0)} KB`);
}

/**
 * The script, gzipped and inlined as base64, with a small loader that unpacks it with the
 * browser's DecompressionStream and runs it. The code shrinks to about a quarter. The
 * licence notices of the bundled libraries stay readable in a plain-text block beside it.
 *
 * Unpacking finishes after the iframe's load event, and Zam sends its first widget API
 * request (`capabilities`) on that event. The loader keeps every message that arrives while
 * it unpacks and hands them to the script's own listeners once the script has run.
 * Without this, Zam's request times out and the widget gets no capabilities.
 */
function packScript(code) {
    // esbuild keeps comments that start with /*! or mention @license or @preserve
    const legal = /\/\*!(?:(?!\*\/)[\s\S])*\*\/|\/\*(?:(?!\*\/)[\s\S])*?@(?:license|preserve)(?:(?!\*\/)[\s\S])*\*\//g;
    const notices = [...new Set(code.match(legal) || [])].join("\n");
    if (notices.includes("</script")) throw new Error("licence notices contain </script");
    const packed = gzipSync(Buffer.from(code), { level: 9 }).toString("base64");
    const loader =
        `(async()=>{const q=[],k=(e)=>q.push(e);addEventListener("message",k);` +
        `const b=atob("${packed}"),u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);` +
        `const t=await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("gzip"))).text();` +
        `const s=document.createElement("script");s.textContent=t;document.body.appendChild(s);removeEventListener("message",k);` +
        `for(const e of q)dispatchEvent(new MessageEvent("message",{data:e.data,origin:e.origin,source:e.source,ports:[...e.ports]}))})()`;
    return `<script type="text/plain" id="third-party-licenses">\n${notices}\n</script><script>${loader}</script>`;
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
