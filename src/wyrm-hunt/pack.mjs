// Packs the widget's script and files into the page as compactly as plain HTML text allows:
// compressed (see lzma.mjs), then written as 7-bit text, with a small loader that unpacks the
// files and runs the script.

import { transformSync } from "esbuild";
import { gzipAsync } from "@gfx/zopfli";
import { decodeLzma, encodeLzma } from "./lzma.mjs";

/**
 * Gzips as small as the gzip format allows. Zopfli searches far longer than zlib's level 9
 * and saves about 3 per cent; the browser unpacks the result exactly as fast.
 *
 * @param {Uint8Array} bytes
 * @returns {Promise<Uint8Array>}
 */
export function gzipSmallest(bytes) {
    return gzipAsync(bytes, { numiterations: 5 });
}

/**
 * 7-bit values a plain-text script block cannot hold as single characters: the HTML parser
 * replaces NUL and turns CR into LF, and `<` could close the block. decodeText keeps its own
 * copy, since the loader embeds its source.
 */
const RESERVED = [0x00, 0x0d, 0x3c];

/** Two-byte characters start here; below it, each character is one 7-bit value. */
const PAIR_BASE = 128;
/** Characters from here mark a reserved value that ends the data, with no value after it. */
const END_BASE = PAIR_BASE + RESERVED.length * 128;

/**
 * Encodes bytes as UTF-8 text at 7 bits per byte, where base64 manages 6 (a variant of
 * base-122). The bytes are read as a stream of 7-bit values, and each value becomes the
 * ASCII character with that code. A reserved value (see RESERVED) instead becomes one
 * two-byte character, 128 + 128 * its index + the next 7-bit value; at the very end, with no
 * next value, it becomes 128 + 3 * 128 + its index. The last value is padded with zero bits.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function encodeText(bytes) {
    const values = [];
    let bits = 0;
    let count = 0;
    for (const byte of bytes) {
        bits = (bits << 8) | byte;
        count += 8;
        while (count >= 7) {
            count -= 7;
            values.push(bits >> count);
            bits &= (1 << count) - 1;
        }
    }
    if (count > 0) values.push(bits << (7 - count));

    const codes = [];
    for (let i = 0; i < values.length; i++) {
        const reserved = RESERVED.indexOf(values[i]);
        if (reserved < 0) codes.push(values[i]);
        else if (i + 1 < values.length) codes.push(PAIR_BASE + 128 * reserved + values[++i]);
        else codes.push(END_BASE + reserved);
    }

    let text = "";
    for (let i = 0; i < codes.length; i += 65536) text += String.fromCharCode(...codes.slice(i, i + 65536));
    return text;
}

/**
 * Decodes text from encodeText back into `length` bytes. Throws if the text is not exactly
 * what encodeText makes of `length` bytes.
 *
 * The widget's loader embeds this function's source, so it uses nothing from outside its body.
 *
 * @param {string} text
 * @param {number} length
 * @returns {Uint8Array}
 */
export function decodeText(text, length) {
    const reserved = [0x00, 0x0d, 0x3c];
    const bytes = new Uint8Array(length);
    let written = 0;
    let bits = 0;
    let count = 0;
    const put = (value) => {
        bits = (bits << 7) | value;
        count += 7;
        if (count < 8) return;
        count -= 8;
        if (written === length) throw new Error("packed text is longer than its data");
        bytes[written++] = bits >> count;
        bits &= (1 << count) - 1;
    };

    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code < 128) {
            if (reserved.includes(code)) throw new Error(`reserved character ${code} at ${i} in packed text`);
            put(code);
            continue;
        }
        const index = (code - 128) >> 7;
        if (index < 3) {
            put(reserved[index]);
            put((code - 128) & 127);
        } else if (index === 3 && code - 512 < 3 && i === text.length - 1) {
            put(reserved[code - 512]);
        } else throw new Error(`invalid character ${code} at ${i} in packed text`);
    }

    // encodeText pads only the last value, with fewer than 7 zero bits
    if (written !== length || count >= 7 || bits !== 0) throw new Error("packed text does not match its length");
    return bytes;
}

/**
 * The CRC-32 of some bytes, as gzip and PNG have it. LZMA itself does not notice damaged data.
 *
 * The widget's loader embeds this function's source, so it uses nothing from outside its body.
 *
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function checksum(bytes) {
    const table = Int32Array.from({ length: 256 }, (_, value) => {
        for (let i = 0; i < 8; i++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
        return value;
    });
    let sum = -1;
    for (const byte of bytes) sum = (sum >>> 8) ^ table[(sum ^ byte) & 0xff];
    return ~sum >>> 0;
}

/** The name the script goes by among the compressed files. */
const SCRIPT = "script";

/** The length of each file, by name. */
const lengthsOf = (files) => Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, bytes.length]));

/**
 * The script and the files it needs, inlined as text (see encodeText), with a small loader that
 * unpacks them. The script finds the files in window.packedFiles, by name (see packed-files.js).
 *
 * The text holds one LZMA stream with the script and `files.compressed` in a row, and then
 * `files.stored` as they are: pictures and sounds, which are compressed already.
 *
 * Unpacking finishes after the iframe's load event, and Zam sends its first widget API
 * request (`capabilities`) on that event. The loader keeps every message that arrives while
 * it unpacks and hands them to the script's own listeners once the script has run.
 * Without this, Zam's request times out and the widget gets no capabilities.
 *
 * @param {string} code
 * @param {{ compressed?: Record<string, Uint8Array>, stored?: Record<string, Uint8Array> }} [files]
 * @returns {string} HTML for the page's body
 */
export function packScript(code, { compressed = {}, stored = {} } = {}) {
    const inStream = { [SCRIPT]: Buffer.from(code), ...compressed };
    const contents = Buffer.concat(Object.values(inStream));
    const stream = encodeLzma(contents);
    const packed = Buffer.concat([stream, ...Object.values(stored)]);

    const loader = `(async () => {
        const queued = [];
        const keep = (e) => queued.push(e);
        addEventListener("message", keep);
        // unpacking blocks the page, so let it paint the loading screen first; a hidden page never paints
        await new Promise((done) => {
            requestAnimationFrame(() => setTimeout(done));
            setTimeout(done, 100);
        });
        const decodeText = ${decodeText};
        const checksum = ${checksum};
        const decodeLzma = ${decodeLzma};
        const text = document.getElementById("packed-script");
        const packed = decodeText(text.textContent, ${packed.length});
        text.remove();
        if (checksum(packed) !== ${checksum(packed)}) throw new Error("the widget's packed data is damaged");

        const files = {};
        const cut = (bytes, at, lengths) => {
            for (const name in lengths) files[name] = bytes.slice(at, (at += lengths[name]));
        };
        cut(decodeLzma(packed, ${contents.length}), 0, ${JSON.stringify(lengthsOf(inStream))});
        cut(packed, ${stream.length}, ${JSON.stringify(lengthsOf(stored))});
        window.packedFiles = files;

        const script = document.createElement("script");
        script.textContent = new TextDecoder().decode(files.${SCRIPT});
        delete files.${SCRIPT};
        document.body.appendChild(script);
        removeEventListener("message", keep);
        for (const e of queued) dispatchEvent(new MessageEvent("message", { data: e.data, origin: e.origin, source: e.source, ports: [...e.ports] }));
    })();`;
    const minified = transformSync(loader, { minify: true, target: "es2020" }).code.trim();
    return `<script type="text/plain" id="packed-script">${encodeText(packed)}</script><script>${minified}</script>`;
}
