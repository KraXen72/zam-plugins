// The source of the "wyrm-assets" module that board/models.js imports. It has
//   modelNames        the names of the models, all but the dwarves' own (DWARF_MODELS) always the same
//   modelBytes(name)  the bytes of a model's .glb file
//   dwarfClips()      the dwarves' clips, by name, as recordings (see anim/recording.js)
// The widget's loader has the files unpacked already. The web build fetches them as files of
// their own. The animation tools and the readable widget carry them in the script as base64.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DWARF_MODELS } from "./board/dwarf-model.js";

/** The dwarves' clips, which travel with the models. */
const CLIPS = "dwarfRecording";

/** The scripts whose valley the build makes and caches. */
const VALLEY_SOURCES = ["models/valley.mjs", "models/valley-land.mjs", "models/valley-remains.mjs", "models/field.mjs"];

/** Where the model `name` (one of DWARF_MODELS) lies in the game's folder. */
export const dwarfModelPath = (name) => `models/dwarf-${name.slice("dwarf".length).toLowerCase()}.glb`;

/**
 * The files of the dwarves' own models in `folder` (a src/wyrm-hunt), by model name. A dwarf whose
 * file is missing keeps his old parts. WYRM_DWARF=<file.glb> dresses all three in that one model
 * instead, to try out the shared body.
 */
export function dwarfModelFiles(folder) {
    const tried = process.env.WYRM_DWARF && resolve(process.env.WYRM_DWARF);
    if (tried && !existsSync(tried)) throw new Error("WYRM_DWARF: no file " + tried);
    const files = DWARF_MODELS.map((name) => [name, tried || join(folder, dwarfModelPath(name))]);
    return Object.fromEntries(files.filter(([, file]) => existsSync(file)));
}

/**
 * The name of the file in which the build in `folder` caches its models. It changes with the build
 * script, with every model in models/ and with the scripts that make the valley, so a changed model never shows its old self.
 */
export function modelCacheName(folder) {
    const hash = createHash("sha256");
    const sources = ["build.mjs", "models/dragon.glb"];
    // film.mjs can show an older game, whose valley had fewer scripts or none
    if (existsSync(join(folder, VALLEY_SOURCES[0]))) sources.push(...VALLEY_SOURCES.filter((file) => existsSync(join(folder, file))));
    for (const file of sources) hash.update(readFileSync(join(folder, file)));
    for (const [name, file] of Object.entries(dwarfModelFiles(folder))) hash.update(name).update(readFileSync(file));
    return `assets-${hash.digest("hex").slice(0, 16)}.js`;
}

/** `names` of files as the module's list of models. */
const nameList = (names) => `export const modelNames = ${JSON.stringify(names.filter((name) => name !== CLIPS))};`;

/** Unpacks a gzipped file. */
const UNZIP = `const unzip = (bytes) => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")));`;

/** The module for the packed widget, whose loader has unpacked the files. `cached` as in inlineModelSource. */
export function packedModelSource(cached) {
    return `import { fileBytes } from "./packed-files.js";
import { unpackRecording } from "./anim/pack-recording.js";
${nameList(Object.keys(cachedModelBytes(cached)))}
export const modelBytes = async (name) => fileBytes("models/" + name).buffer;
export const dwarfClips = async () => unpackRecording(fileBytes("models/dwarfRecording"));`;
}

/**
 * The module with the files inside. `cached` is the build cache's module of base64 strings, one
 * per gzipped file (`export const dragon = "..."`).
 */
export function inlineModelSource(cached) {
    const names = Object.keys(cachedModelBytes(cached));
    return `${cached}
const DATA = { ${names.join(", ")} };
${nameList(names)}
${UNZIP}
const unzipFile = (name) => unzip(Uint8Array.from(atob(DATA[name]), (c) => c.charCodeAt(0)));
export const modelBytes = (name) => unzipFile(name).arrayBuffer();
export const dwarfClips = () => unzipFile("dwarfRecording").json();`;
}

/** The module for the web build. `files` maps each file's name to its address, relative to the page. */
export function fetchedModelSource(files) {
    return `const FILES = ${JSON.stringify(files)};
${nameList(Object.keys(files))}
${UNZIP}
async function fetchFile(name) {
    const response = await fetch(FILES[name]);
    if (!response.ok) throw new Error("HTTP " + response.status + " for " + FILES[name]);
    return unzip(await response.arrayBuffer());
}
export const modelBytes = async (name) => (await fetchFile(name)).arrayBuffer();
export const dwarfClips = async () => (await fetchFile("dwarfRecording")).json();`;
}

/** The gzipped bytes of each file, read back from the build cache's module of base64 strings. */
export function cachedModelBytes(cached) {
    const out = {};
    for (const [, name, base64] of cached.matchAll(/export const (\w+) = "([^"]*)";/g)) out[name] = Buffer.from(base64, "base64");
    return out;
}
