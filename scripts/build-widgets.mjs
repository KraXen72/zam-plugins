// Rebuilds the "widgets" array in index.json from widgets/<id>/widget.html.
// Usage, from the repo root: npm run build:widgets
// Every other key in index.json is kept as it is. Exits 1 with one line per
// problem if any widget fails validation, and writes nothing in that case.

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describeWidget, sortWidgets, WidgetError } from "./widgetIndex.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const widgetsDir = join(root, "widgets");
const indexPath = join(root, "index.json");

const errors = [];
const entries = [];

for (const folder of readdirSync(widgetsDir).sort()) {
    const dir = join(widgetsDir, folder);
    if (!statSync(dir).isDirectory()) continue;
    const file = join(dir, "widget.html");
    try {
        const bytes = readFileSync(file);
        entries.push(describeWidget(folder, bytes));
    } catch (err) {
        if (err instanceof WidgetError) {
            errors.push(`widgets/${folder}/widget.html: ${err.message}`);
        } else if (err.code === "ENOENT") {
            errors.push(`widgets/${folder}: missing widget.html`);
        } else {
            throw err;
        }
    }
}

if (errors.length > 0) {
    for (const line of errors) console.error(`error: ${line}`);
    console.error(`index.json not changed (${errors.length} error(s))`);
    process.exit(1);
}

const index = JSON.parse(readFileSync(indexPath, "utf8"));
index.widgets = sortWidgets(entries);
writeFileSync(indexPath, JSON.stringify(index, null, 4) + "\n");

console.log(`index.json: ${entries.length} widget(s)`);
for (const w of entries) {
    console.log(`  ${w.id} ${w.version} ${w.size} bytes ${w.sha256}`);
}
