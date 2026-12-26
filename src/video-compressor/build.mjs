// Builds the video compressor plugin into this repo, ready to commit and push:
//
//   plugins/org.zam.community.video-compressor/manifest.json
//   plugins/org.zam.community.video-compressor/main.js
//   plugins/org.zam.community.video-compressor/assets/compress.js
//                                  (Mediabunny, loaded for the first video)
//
// and the plugin's entry in index.json. usage, from the repo root:
//   pnpm build:video-compressor [--min-app <version>]

import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    copyFileSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SETTINGS } from "./src/settings.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const nodeModules = join(root, "node_modules");

const PLUGIN = {
    id: "org.zam.community.video-compressor",
    name: "Video compressor",
    version: "1.1.0",
    description:
        "Shrinks large videos on your device before they upload, so screen recordings send and load faster. Makes H.264 MP4s of up to 1080p at 30 fps.",
    author: "KraXen72",
};
const COMPRESSOR = "assets/compress.js";
/** The first Zam with zam.messages.transformOutgoingFile. */
const MIN_APP_VERSION = "1.69.14";

const minAppArgument = process.argv.indexOf("--min-app");
const minAppVersion =
    minAppArgument > 0 ? process.argv[minAppArgument + 1] : MIN_APP_VERSION;
const out = join(root, "plugins", PLUGIN.id);

const writeJson = (path, value, indent) =>
    writeFileSync(path, JSON.stringify(value, null, indent) + "\n");

/** A file's manifest entry. */
function describeFile(path) {
    const bytes = readFileSync(join(out, path));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    return { path, sha256, size: bytes.length };
}

// type-check against Zam's plugin API first (esbuild only strips types)
execFileSync(
    process.execPath,
    [join(nodeModules, "typescript", "bin", "tsc"), "-p", here],
    { stdio: "inherit" },
);

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "assets"), { recursive: true });

const options = {
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    legalComments: "inline",
    logLevel: "warning",
};
await build({
    ...options,
    entryPoints: [join(here, "src/main.ts")],
    outfile: join(out, "main.js"),
});
await build({
    ...options,
    minify: true,
    entryPoints: [join(here, "src/compress.ts")],
    outfile: join(out, COMPRESSOR),
});
for (const file of ["README.md", "LICENSES.md"])
    copyFileSync(join(here, file), join(out, file));

const compressor = describeFile(COMPRESSOR);
const manifest = {
    ...PLUGIN,
    entry: "main.js",
    minAppVersion,
    capabilities: ["messages:send"],
    assets: [compressor],
    settings: SETTINGS,
};
writeJson(join(out, "manifest.json"), manifest, 2);

// this plugin's entry in the repo's index, the others left as they are
const indexPath = join(root, "index.json");
const index = JSON.parse(readFileSync(indexPath, "utf8"));
const entry = { ...PLUGIN, path: `plugins/${PLUGIN.id}` };
const position = index.plugins.findIndex((plugin) => plugin.id === PLUGIN.id);
if (position >= 0) index.plugins[position] = entry;
else index.plugins.push(entry);
writeJson(indexPath, index, 4);

console.log(
    `Built ${PLUGIN.id} ${PLUGIN.version} (min app ${minAppVersion}), assets ${(compressor.size / 1e6).toFixed(1)} MB`,
);
