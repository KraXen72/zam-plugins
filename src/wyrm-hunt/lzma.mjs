// LZMA, for the widget's script, models and animations: its stream is about a sixth smaller than
// gzip's. Browsers cannot unpack it by themselves, so the widget's loader carries decodeLzma,
// which takes less room than it saves many times over.

import { compressSync } from "@napi-rs/lzma/lzma";

/** A .lzma file starts with its settings, the dictionary's size and the data's length. */
const HEADER_LENGTH = 13;
/** The settings byte for lc = 3, lp = 0, pb = 2, the ones decodeLzma is written for. */
const SETTINGS = 0x5d;

/**
 * Compresses bytes to a raw LZMA stream for decodeLzma.
 *
 * @param {Uint8Array} bytes
 * @returns {Uint8Array}
 */
export function encodeLzma(bytes) {
    const file = compressSync(bytes, { preset: 9 });
    if (file[0] !== SETTINGS) throw new Error(`the LZMA encoder used other settings (${file[0]}) than decodeLzma reads`);
    return file.subarray(HEADER_LENGTH);
}

/**
 * Decodes a stream from encodeLzma back into `length` bytes. `input` may go on after the stream.
 *
 * The widget's loader embeds this function's source, so it uses nothing from outside its body.
 *
 * @param {Uint8Array} input
 * @param {number} length
 * @returns {Uint8Array}
 */
export function decodeLzma(input, length) {
    const output = new Uint8Array(length);
    let written = 0;

    // the range decoder: each bit is read with an 11-bit chance of being 0, which then adapts
    let position = 5;
    let range = 0xffffffff;
    let code = ((input[1] << 24) | (input[2] << 16) | (input[3] << 8) | input[4]) >>> 0;
    const chances = (count) => new Uint16Array(count).fill(1024);
    const readBit = (table, index) => {
        const chance = table[index];
        const bound = (range >>> 11) * chance;
        let bit;
        if (code < bound) {
            range = bound;
            table[index] = chance + ((2048 - chance) >> 5);
            bit = 0;
        } else {
            range -= bound;
            code -= bound;
            table[index] = chance - (chance >> 5);
            bit = 1;
        }
        if (range < 0x1000000) {
            range = (range << 8) >>> 0;
            code = ((code << 8) | input[position++]) >>> 0;
        }
        return bit;
    };
    /** A number of `bits` bits, highest first; each bit's chance depends on those before it. */
    const readTree = (table, offset, bits) => {
        let node = 1;
        for (let i = 0; i < bits; i++) node = (node << 1) | readBit(table, offset + node);
        return node - (1 << bits);
    };
    /** The same, lowest bit first. */
    const readReverseTree = (table, offset, bits) => {
        let node = 1;
        let value = 0;
        for (let i = 0; i < bits; i++) {
            const bit = readBit(table, offset + node);
            node = (node << 1) | bit;
            value |= bit << i;
        }
        return value;
    };
    /** `count` bits that are 0 or 1 equally often. */
    const readPlainBits = (count) => {
        let value = 0;
        for (let i = 0; i < count; i++) {
            range >>>= 1;
            const bit = code >= range ? 1 : 0;
            if (bit) code -= range;
            value = (value << 1) | bit;
            if (range < 0x1000000) {
                range = (range << 8) >>> 0;
                code = ((code << 8) | input[position++]) >>> 0;
            }
        }
        return value;
    };

    // the chances of a match, and of lengths, also depend on the position modulo 4
    const isMatch = chances(12 * 4);
    const isRepeat = chances(12);
    const isRepeat0 = chances(12);
    const isRepeat0Long = chances(12 * 4);
    const isRepeat1 = chances(12);
    const isRepeat2 = chances(12);
    const literals = chances(8 * 0x300);
    const slots = chances(4 * 64);
    const nearDistances = chances(128);
    const farDistances = chances(16);
    // a length's table: [0] and [1] choose the range, then come the ranges' trees of 3, 3 and 8 bits
    const matchLengths = chances(2 + 4 * 8 + 4 * 8 + 256);
    const repeatLengths = chances(2 + 4 * 8 + 4 * 8 + 256);
    const readLength = (table, place) => {
        if (!readBit(table, 0)) return 2 + readTree(table, 2 + 8 * place, 3);
        if (!readBit(table, 1)) return 10 + readTree(table, 34 + 8 * place, 3);
        return 18 + readTree(table, 66, 8);
    };
    const readDistance = (matchLength) => {
        const slot = readTree(slots, 64 * Math.min(matchLength - 2, 3), 6);
        if (slot < 4) return slot;
        const bits = (slot >> 1) - 1;
        const base = (2 | (slot & 1)) << bits;
        if (slot < 14) return base + readReverseTree(nearDistances, base - slot, bits);
        return base + (readPlainBits(bits - 4) << 4) + readReverseTree(farDistances, 0, 4);
    };

    // `state` sums up the last few steps (literal, match, repeat); `distances` holds the last four
    let state = 0;
    let [d0, d1, d2, d3] = [0, 0, 0, 0];
    while (written < length) {
        const place = written & 3;
        if (!readBit(isMatch, 4 * state + place)) {
            const table = 0x300 * ((written ? output[written - 1] : 0) >> 5);
            let node = 1;
            // after a match, the byte that would have continued it predicts this one
            if (state >= 7) {
                let expected = output[written - d0 - 1];
                while (node < 0x100) {
                    const expectedBit = (expected >> 7) & 1;
                    expected <<= 1;
                    const bit = readBit(literals, table + ((1 + expectedBit) << 8) + node);
                    node = (node << 1) | bit;
                    if (bit !== expectedBit) break;
                }
            }
            while (node < 0x100) node = (node << 1) | readBit(literals, table + node);
            output[written++] = node;
            state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
            continue;
        }

        let count;
        if (!readBit(isRepeat, state)) {
            [d3, d2, d1] = [d2, d1, d0];
            count = readLength(matchLengths, place);
            d0 = readDistance(count);
            state = state < 7 ? 7 : 10;
        } else {
            let isSingle = false;
            if (!readBit(isRepeat0, state)) isSingle = !readBit(isRepeat0Long, 4 * state + place);
            else if (!readBit(isRepeat1, state)) [d0, d1] = [d1, d0];
            else if (!readBit(isRepeat2, state)) [d0, d1, d2] = [d2, d0, d1];
            else [d0, d1, d2, d3] = [d3, d0, d1, d2];
            count = isSingle ? 1 : readLength(repeatLengths, place);
            state = isSingle ? (state < 7 ? 9 : 11) : state < 7 ? 8 : 11;
        }

        if (d0 >= written || count > length - written) throw new Error("the packed data is damaged");
        for (let i = 0; i < count; i++, written++) output[written] = output[written - d0 - 1];
    }
    return output;
}
