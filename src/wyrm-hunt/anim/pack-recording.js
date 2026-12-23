// Rearranges recorded clips (clips.json, dwarf-falls.json and the dwarves' own clips) so that they
// compress to about two thirds, without losing a digit. The build packs them, and the widget
// unpacks them as it starts.
//
// A recording is JSON whose long lists of 16-bit numbers are base64 strings (see recording.js). A
// compressor finds little to save in those. Here each list instead leaves the text, and its
// numbers are stored as their differences from the key before, which are small and alike. The
// same part of every list (all the rotations' x, say) then lies together.

/** Stands in the text for a list: "~4,120" is 120 numbers, 4 to a key. */
const MARK = "~";
const MARKS = /"~(\d),(\d+)"/g;

/** How many numbers a key can have, and the first of the columns that hold them. */
const FIRST_COLUMN = { 1: 0, 3: 1, 4: 4 };
const COLUMN_COUNT = 8;
/** Shorter strings are names or lists too short to gain from it. */
const SHORTEST = 8;

/** The 16-bit numbers a base64 string holds, or null for any other text. */
function readNumbers(text) {
    if (text.length < SHORTEST || text.length % 4 || !/^[A-Za-z0-9+/]+=*$/.test(text)) return null;
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    const isExact = bytes.length % 2 === 0 && writeNumbers(new Int16Array(bytes.buffer)) === text;
    return isExact ? new Int16Array(bytes.buffer) : null;
}

function writeNumbers(numbers) {
    let text = "";
    for (const byte of new Uint8Array(numbers.buffer)) text += String.fromCharCode(byte);
    return btoa(text);
}

/** The number at `i` less the one a key before it, in 16 bits. */
const difference = (numbers, i, perKey) => ((i < perKey ? numbers[i] : numbers[i] - numbers[i - perKey]) << 16) >> 16;

/** How many numbers of the list make a key: the count that leaves the smallest differences. */
function guessPerKey(numbers) {
    const cost = (perKey) => numbers.reduce((sum, _, i) => sum + Math.log2(1 + Math.abs(difference(numbers, i, perKey))), 0);
    const possible = Object.keys(FIRST_COLUMN).map(Number).filter((perKey) => numbers.length % perKey === 0);
    return possible.reduce((best, perKey) => (cost(perKey) < cost(best) ? perKey : best));
}

/**
 * Packs a recording: the length of its text, the text, then each column's low bytes and high bytes.
 *
 * @param {object} recording anything JSON can hold
 * @returns {Uint8Array}
 */
export function packRecording(recording) {
    const columns = Array.from({ length: COLUMN_COUNT }, () => []);
    const text = JSON.stringify(recording, (_, value) => {
        if (typeof value !== "string") return value;
        if (value.startsWith(MARK)) throw new Error(`a recording cannot hold the text "${value}"`);
        const numbers = readNumbers(value);
        if (!numbers) return value;

        const perKey = guessPerKey(numbers);
        numbers.forEach((_, i) => {
            const step = difference(numbers, i, perKey);
            // small steps up and down both become small numbers: 0, -1, 1, -2 are 0, 1, 2, 3
            columns[FIRST_COLUMN[perKey] + (i % perKey)].push(((step << 1) ^ (step >> 15)) & 0xffff);
        });
        return `${MARK}${perKey},${numbers.length}`;
    });

    const textBytes = new TextEncoder().encode(text);
    const halves = columns.flatMap((column) => [column.map((x) => x & 0xff), column.map((x) => x >> 8)]);
    const packed = new Uint8Array(4 + textBytes.length + halves.reduce((sum, half) => sum + half.length, 0));
    new DataView(packed.buffer).setUint32(0, textBytes.length);
    let at = 4;
    for (const part of [textBytes, ...halves]) {
        packed.set(part, at);
        at += part.length;
    }
    return packed;
}

/**
 * The recording that packRecording packed.
 *
 * @param {Uint8Array} packed
 * @returns {object}
 */
export function unpackRecording(packed) {
    const textEnd = 4 + new DataView(packed.buffer, packed.byteOffset).getUint32(0);
    const text = new TextDecoder().decode(packed.subarray(4, textEnd));

    const lengths = new Array(COLUMN_COUNT).fill(0);
    for (const [, perKey, count] of text.matchAll(MARKS)) for (let k = 0; k < perKey; k++) lengths[FIRST_COLUMN[perKey] + k] += count / perKey;
    // where each column's next low byte is; its high byte lies a column's length further on
    const next = [];
    let start = textEnd;
    for (const length of lengths) {
        next.push(start);
        start += 2 * length;
    }

    return JSON.parse(text, (_, value) => {
        if (typeof value !== "string" || !value.startsWith(MARK)) return value;
        const [perKey, count] = value.slice(MARK.length).split(",").map(Number);
        const numbers = new Int16Array(count);
        for (let i = 0; i < count; i++) {
            const column = FIRST_COLUMN[perKey] + (i % perKey);
            const at = next[column]++;
            const folded = packed[at] | (packed[at + lengths[column]] << 8);
            const step = (folded >> 1) ^ -(folded & 1);
            numbers[i] = i < perKey ? step : numbers[i - perKey] + step;
        }
        return writeNumbers(numbers);
    });
}
