// How often the board draws while nothing but idle motion shows (breathing, wind, pulsing
// hexes): every nth screen refresh, with n as large as keeps 60 frames a second, so a 120 Hz
// screen draws 60 and a 144 Hz one 72. Screens below 120 Hz draw every refresh: 60 frames
// a second on a 90 Hz screen would be uneven.

/** Refreshes per measurement. */
const BATCH = 30;
/** The refresh interval is the fastest pace of this many recent batches, so a busy stretch does not look like a slower screen. */
const PACES = 16;
/** Gaps longer than this are pauses (a hidden tab, a stall), not the screen's pace. */
const PAUSE_MS = 100;

/** How many screen refreshes each frame of idle motion covers, for a screen that refreshes every `interval` ms. */
export function frameDivisor(interval) {
    // the tolerance keeps a 119.9 Hz screen at every second refresh
    return Math.max(1, Math.floor(1000 / interval / 60 + 0.05));
}

export class Pacer {
    constructor() {
        this.gaps = new Float64Array(BATCH);
        this.count = 0;
        this.paces = [];
        // unknown until the first batch: every refresh draws
        this.interval = 0;
        this.divisor = 1;
    }

    /** Records the time between two refreshes (every one, drawn or not). */
    sample(gap) {
        if (gap <= 0 || gap > PAUSE_MS) return;
        this.gaps[this.count++] = gap;
        if (this.count < BATCH) return;
        this.count = 0;
        // a tenth from the fastest, so one early callback does not count
        this.paces.push(this.gaps.sort()[BATCH / 10]);
        if (this.paces.length > PACES) this.paces.shift();
        this.interval = Math.min(...this.paces);
        this.divisor = frameDivisor(this.interval);
    }

    /** Whether idle motion waits at this refresh, `since` ms after the last frame drawn. */
    waits(since) {
        return since < (this.divisor - 0.5) * this.interval;
    }
}
