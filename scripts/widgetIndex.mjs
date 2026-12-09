// Pure helpers for bundle widgets under widgets/<id>/widget.html.
// build-widgets.mjs wires these to the filesystem and index.json; the logic
// lives here so it can be tested without touching disk.

import { createHash } from "node:crypto";

export const MAX_WIDGET_BYTES = 10 * 1024 * 1024;

const MANIFEST_ID = "zam-widget";
const SEMVER = /^\d+\.\d+\.\d+$/;

export class WidgetError extends Error {
    constructor(message) {
        super(message);
        this.name = "WidgetError";
    }
}

// Finds the <script type="application/json" id="zam-widget"> tag in the
// document and returns its parsed JSON body. Attribute order does not matter.
export function parseManifest(html) {
    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
    for (const match of html.matchAll(scriptRe)) {
        const attrs = match[1];
        const id = /\bid\s*=\s*["']([^"']*)["']/i.exec(attrs);
        if (!id || id[1] !== MANIFEST_ID) continue;
        const type = /\btype\s*=\s*["']([^"']*)["']/i.exec(attrs);
        if (!type || type[1].toLowerCase() !== "application/json") {
            throw new WidgetError(
                `the zam-widget tag must have type="application/json"`,
            );
        }
        try {
            return JSON.parse(match[2]);
        } catch (err) {
            throw new WidgetError(
                `the zam-widget manifest is not valid JSON: ${err.message}`,
            );
        }
    }
    throw new WidgetError(
        `no <script type="application/json" id="zam-widget"> manifest in <head>`,
    );
}

// Checks the manifest fields that go into index.json. folderName is the
// widgets/<folder> directory name, which must equal the manifest id.
export function validateManifest(manifest, folderName) {
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
        throw new WidgetError("the zam-widget manifest must be a JSON object");
    }
    const { id, name, version, description, author } = manifest;
    if (typeof id !== "string" || id === "") {
        throw new WidgetError(`manifest "id" is missing`);
    }
    if (id !== folderName) {
        throw new WidgetError(
            `manifest id "${id}" must equal its folder name "${folderName}"`,
        );
    }
    if (typeof name !== "string" || name.trim() === "") {
        throw new WidgetError(`manifest "name" must be a non-empty string`);
    }
    if (typeof version !== "string" || !SEMVER.test(version)) {
        throw new WidgetError(
            `manifest "version" must be x.y.z (got ${JSON.stringify(version)})`,
        );
    }
    if (typeof description !== "string" || description.trim() === "") {
        throw new WidgetError(
            `manifest "description" must be a non-empty string`,
        );
    }
    if (typeof author !== "string" || author.trim() === "") {
        throw new WidgetError(`manifest "author" must be a non-empty string`);
    }
    return { id, name, version, description, author };
}

// Bundles must be self-contained: no script, stylesheet, image, frame or
// CSS url() that points at an http(s) or protocol-relative address.
const EXTERNAL_PATTERNS = [
    {
        re: /<script\b[^>]*\bsrc\s*=\s*["']?\s*(?:https?:)?\/\//i,
        what: "<script src> to an external address",
    },
    {
        re: /<link\b[^>]*\bhref\s*=\s*["']?\s*(?:https?:)?\/\//i,
        what: "<link href> to an external address",
    },
    {
        re: /<(?:img|iframe|source|video|audio|embed|object)\b[^>]*\b(?:src|data)\s*=\s*["']?\s*(?:https?:)?\/\//i,
        what: "media or frame src to an external address",
    },
    {
        re: /@import\s+(?:url\(\s*)?["']?\s*(?:https?:)?\/\//i,
        what: "CSS @import of an external address",
    },
    {
        re: /url\(\s*["']?\s*(?:https?:)?\/\//i,
        what: "CSS url() to an external address",
    },
];

export function findExternalReferences(html) {
    return EXTERNAL_PATTERNS.filter(({ re }) => re.test(html)).map(
        ({ what }) => what,
    );
}

export function sha256Hex(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

// Validates one widget file and returns its index.json entry.
// folderName: the widgets/<folder> name. bytes: the exact file contents.
export function describeWidget(folderName, bytes) {
    if (bytes.length > MAX_WIDGET_BYTES) {
        throw new WidgetError(
            `widget file is ${bytes.length} bytes, over the ${MAX_WIDGET_BYTES} byte (10 MB) limit`,
        );
    }
    if (Buffer.from(bytes).includes(0x0d)) {
        throw new WidgetError("widget files must use LF line endings");
    }
    const html = Buffer.from(bytes).toString("utf8");
    const manifest = validateManifest(parseManifest(html), folderName);
    const external = findExternalReferences(html);
    if (external.length > 0) {
        throw new WidgetError(
            `widget must be self-contained, found: ${external.join("; ")}`,
        );
    }
    return {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        description: manifest.description,
        author: manifest.author,
        path: `widgets/${folderName}/widget.html`,
        sha256: sha256Hex(bytes),
        size: bytes.length,
    };
}

export const MAX_ICON_BYTES = 256 * 1024;
const PNG_SIGNATURE = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

// Validates an optional widgets/<folder>/icon.png and returns its index.json
// "icon" entry. Only PNG is accepted, at most 256 KB.
export function describeIcon(folderName, bytes) {
    if (bytes.length > MAX_ICON_BYTES) {
        throw new WidgetError(
            `icon.png is ${bytes.length} bytes, over the ${MAX_ICON_BYTES} byte (256 KB) limit`,
        );
    }
    const head = Buffer.from(bytes.subarray(0, PNG_SIGNATURE.length));
    if (!head.equals(PNG_SIGNATURE)) {
        throw new WidgetError("icon.png is not a PNG file (bad signature)");
    }
    return {
        path: `widgets/${folderName}/icon.png`,
        sha256: sha256Hex(bytes),
        size: bytes.length,
    };
}

// Sorts entries by id, the order index.json uses.
export function sortWidgets(entries) {
    return [...entries].sort((a, b) =>
        a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
}
