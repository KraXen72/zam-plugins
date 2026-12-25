// The packing side of number-coder.js, which only the build needs.
import { NumberCoder } from "./number-coder.js";

/** Writes numbers for a NumberReader. Call its bit(), evenBit(), number() and signed() in the order in which the reader will. */
export class NumberWriter extends NumberCoder {
    constructor(kinds) {
        super(kinds);
        this.low = 0;
        this.range = 0xffffffff;
        // a byte that a later carry may still raise waits here, with the 0xff bytes after it
        this.waiting = 0;
        this.full = 0;
        this.bytes = [];
    }

    bit(place, bit) {
        const { fast, slow } = this;
        const quick = fast[place];
        const steady = slow[place];
        const bound = Math.imul(this.range >>> 12, ((quick + steady) >>> 5) | 1) >>> 0;
        fast[place] = bit ? quick + ((65535 - quick) >> 4) : quick - (quick >> 4);
        slow[place] = bit ? steady + ((65535 - steady) >> 7) : steady - (steady >> 7);
        this.narrow(bit ? 0 : bound, bit ? bound : this.range - bound);
        return bit;
    }

    evenBit(bit) {
        const half = this.range >>> 1;
        this.narrow(bit ? 0 : half, bit ? half : this.range - half);
        return bit;
    }

    narrow(from, range) {
        this.low += from;
        this.range = range;
        while (this.range < 2 ** 24) {
            this.range = (this.range * 256) % 2 ** 32;
            this.shift();
        }
    }

    shift() {
        if (this.low < 0xff000000 || this.low >= 2 ** 32) {
            const carry = this.low >= 2 ** 32 ? 1 : 0;
            this.bytes.push((this.waiting + carry) & 0xff);
            for (; this.full > 0; this.full--) this.bytes.push((0xff + carry) & 0xff);
            this.waiting = Math.floor(this.low / 2 ** 24) & 0xff;
        } else this.full++;
        this.low = (this.low % 2 ** 24) * 256;
    }

    /** The bytes for the reader. Nothing can be written after this. */
    finish() {
        for (let i = 0; i < 5; i++) this.shift();
        return Uint8Array.from(this.bytes);
    }
}
