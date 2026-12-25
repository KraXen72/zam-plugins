// Writes numbers in as few bits as their neighbours let them take, for the models and the recorded
// clips (see models/pack-model.js and anim/pack-recording.js): better than LZMA, which knows only bytes.
//
// It is an adaptive binary range coder. Every number becomes a row of yes-or-no questions, and each
// question has a place in `chances` that learns how often the answer was yes. A likely answer takes
// a small part of a bit.
//
// Packing and unpacking run the same code: `coder.signed(place, x)` writes x and returns it when
// `coder` is a NumberWriter (number-writer.mjs), and when it is a NumberReader it ignores x and returns
// the number that was written there. So a file's format is one function that both sides call.

/** The places that number() and signed() need for the numbers of one kind. */
export const PLACES = 128;
/** Within them: how many bits a number has, then its first bits after the leading one, by that count; the last place is its sign's. */
const LEADING = 24;
const SIGN = PLACES - 1;
/** A number has fewer bits than this. */
const MOST_BITS = 24;

/** What packing and unpacking share: how numbers become questions. */
export class NumberCoder {
    /** @param {number} kinds how many kinds of numbers are told apart; kind k has the places from k * PLACES */
    constructor(kinds) {
        // each chance is the mean of one that learns fast and one that learns slowly, of 65536
        this.fast = new Uint16Array(kinds * PLACES).fill(32768);
        this.slow = new Uint16Array(kinds * PLACES).fill(32768);
    }

    /** A whole number from 0 on, of fewer than MOST_BITS bits. */
    number(kind, value) {
        const start = kind * PLACES;
        // 0 has 0 bits, 1 has 1, 2 and 3 have 2
        const length = 32 - Math.clz32(value);
        let bits = 0;
        while (bits < MOST_BITS - 1 && this.bit(start + bits, bits < length ? 1 : 0)) bits++;
        if (bits < 2) return bits;
        let read = 1;
        for (let left = bits - 2; left >= 0; left--) {
            const bit = (value >> left) & 1;
            // only the first two after the leading one are worth learning
            read = (read << 1) | (read < 4 ? this.bit(start + LEADING + 4 * bits + read, bit) : this.evenBit(bit));
        }
        return read;
    }

    /** A whole number that may be negative. */
    signed(kind, value) {
        const size = this.number(kind, value < 0 ? -value : value);
        return size && this.bit(kind * PLACES + SIGN, value < 0 ? 1 : 0) ? -size : size;
    }
}

/** Reads what a NumberWriter wrote. */
export class NumberReader extends NumberCoder {
    /**
     * @param {Uint8Array} bytes
     * @param {number} kinds as the writer had
     */
    constructor(bytes, kinds) {
        super(kinds);
        this.bytes = bytes;
        // [the next byte, the range, where in the range the data points]: a typed array holds 32-bit numbers without allocating
        this.state = new Int32Array([5, -1, (bytes[1] << 24) | (bytes[2] << 16) | (bytes[3] << 8) | bytes[4]]);
    }

    bit(place) {
        const { fast, slow, state } = this;
        const quick = fast[place];
        const steady = slow[place];
        const range = state[1];
        // the chance of a 1, of 4096
        const bound = Math.imul(range >>> 12, ((quick + steady) >>> 5) | 1);
        if (state[2] >>> 0 < bound >>> 0) {
            fast[place] = quick + ((65535 - quick) >> 4);
            slow[place] = steady + ((65535 - steady) >> 7);
            this.narrow(bound);
            return 1;
        }
        fast[place] = quick - (quick >> 4);
        slow[place] = steady - (steady >> 7);
        state[2] -= bound;
        this.narrow(range - bound);
        return 0;
    }

    /** A bit that is 0 or 1 equally often. */
    evenBit() {
        const { state } = this;
        const half = state[1] >>> 1;
        const bit = state[2] >>> 0 < half ? 1 : 0;
        if (!bit) state[2] -= half;
        this.narrow(bit ? half : state[1] - half);
        return bit;
    }

    narrow(range) {
        const { state, bytes } = this;
        state[1] = range;
        while (state[1] >>> 24 === 0) {
            state[1] <<= 8;
            state[2] = (state[2] << 8) | bytes[state[0]++];
        }
    }
}
