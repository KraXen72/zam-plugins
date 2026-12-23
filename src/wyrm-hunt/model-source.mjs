// The source of the "wyrm-assets" module that board/models.js imports. It has
//   modelBytes(name)  the bytes of a model's .glb file
//   dwarfClips()      the dwarves' clips, by name, as recordings (see anim/recording.js)
// The widget's loader has the files unpacked already. The web build fetches them as files of
// their own. The animation tools and the readable widget carry them in the script as base64.

/** The model names, in the order board/models.js loads them. */
export const MODEL_NAMES = ["dragon", "barbarian", "knight", "rogue", "scenery"];

/** Unpacks a gzipped file. */
const UNZIP = `const unzip = (bytes) => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")));`;

/** The module for the packed widget, whose loader has unpacked the files (see packedModelFiles). */
export function packedModelSource() {
    return `import { fileBytes } from "./packed-files.js";
import { unpackRecording } from "./anim/pack-recording.js";
export const modelBytes = async (name) => fileBytes("models/" + name).buffer;
export const dwarfClips = async () => unpackRecording(fileBytes("models/dwarfRecording"));`;
}

/**
 * The module with the files inside. `cached` is the build cache's module of base64 strings, one
 * per gzipped file (`export const dragon = "..."`).
 */
export function inlineModelSource(cached) {
    return `${cached}
const DATA = { ${[...MODEL_NAMES, "dwarfRecording"].join(", ")} };
${UNZIP}
const unzipFile = (name) => unzip(Uint8Array.from(atob(DATA[name]), (c) => c.charCodeAt(0)));
export const modelBytes = (name) => unzipFile(name).arrayBuffer();
export const dwarfClips = () => unzipFile("dwarfRecording").json();`;
}

/** The module for the web build. `files` maps each file's name to its address, relative to the page. */
export function fetchedModelSource(files) {
    return `const FILES = ${JSON.stringify(files)};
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
