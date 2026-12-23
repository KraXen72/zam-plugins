// Builds published themes from src/themes/<id>/ and rebuilds the "themes"
// array in index.json.
// Usage, from the repo root: pnpm build:themes
// Writes themes/<id>/theme.json for each source theme. Every other key in
// index.json is kept as it is. Exits 1 with one line per problem if any theme
// is invalid, and writes nothing in that case.

import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describeTheme, sortThemes, ThemeError } from "./themeIndex.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "src", "themes");
const outDir = join(root, "themes");
const indexPath = join(root, "index.json");

const errors = [];
const entries = [];
const writes = [];

const readIfExists = (file) => {
    if (!existsSync(file)) return null;
    return readFileSync(file, "utf8").replace(/\r\n/g, "\n");
};

if (existsSync(srcDir)) {
    for (const folder of readdirSync(srcDir).sort()) {
        const dir = join(srcDir, folder);
        if (!statSync(dir).isDirectory()) continue;
        const label = `src/themes/${folder}`;
        try {
            const raw = readIfExists(join(dir, "theme.json"));
            if (raw === null) {
                errors.push(`${label}: missing theme.json`);
                continue;
            }
            let source;
            try {
                source = JSON.parse(raw);
            } catch (err) {
                errors.push(
                    `${label}/theme.json: not valid JSON (${err.message})`,
                );
                continue;
            }
            const css = (readIfExists(join(dir, "theme.css")) ?? "").trimEnd();
            const { entry, text } = describeTheme(folder, source, css);
            entries.push(entry);
            writes.push({
                file: join(outDir, folder, "theme.json"),
                text,
            });
        } catch (err) {
            if (err instanceof ThemeError) {
                errors.push(`${label}: ${err.message}`);
            } else {
                throw err;
            }
        }
    }
}

if (errors.length > 0) {
    for (const line of errors) console.error(`error: ${line}`);
    console.error(`index.json not changed (${errors.length} error(s))`);
    process.exit(1);
}

const index = JSON.parse(readFileSync(indexPath, "utf8"));
index.themes = sortThemes(entries);

for (const { file, text } of writes) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
}
writeFileSync(indexPath, JSON.stringify(index, null, 4) + "\n");

console.log(`index.json: ${entries.length} theme(s)`);
for (const t of entries) {
    console.log(`  ${t.id} ${t.version} ${t.size} bytes ${t.sha256}`);
}
