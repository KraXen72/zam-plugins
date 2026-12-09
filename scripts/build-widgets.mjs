// Rebuilds the "widgets" array in index.json from widgets/<id>/widget.html.
// Usage, from the repo root: npm run build:widgets
// Every other key in index.json is kept as it is. Exits 1 with one line per
// problem if any widget fails validation, and writes nothing in that case.

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
    describeIcon,
    describeWidget,
    sortWidgets,
    WidgetError,
} from "./widgetIndex.mjs";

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
        const entry = describeWidget(folder, readFileSync(file));
        // icon.png is optional. Only PNG, at most 256 KB, see WIDGETS.md.
        let iconBytes = null;
        try {
            iconBytes = readFileSync(join(dir, "icon.png"));
        } catch (err) {
            if (err.code !== "ENOENT") throw err;
        }
        if (iconBytes) {
            try {
                entry.icon = describeIcon(folder, iconBytes);
            } catch (err) {
                if (!(err instanceof WidgetError)) throw err;
                errors.push(`widgets/${folder}/icon.png: ${err.message}`);
            }
        }
        entries.push(entry);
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
    const icon = w.icon ? ` icon ${w.icon.size} bytes ${w.icon.sha256}` : "";
    console.log(`  ${w.id} ${w.version} ${w.size} bytes ${w.sha256}${icon}`);
}
