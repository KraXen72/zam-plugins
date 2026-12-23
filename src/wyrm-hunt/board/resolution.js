// How sharp the board renders. Its cost grows with the number of pixels drawn, and a phone
// screen has two to three device pixels per CSS pixel: the board starts as sharp as the
// screen (up to 2 device pixels per CSS pixel) and steps down while frames miss the screen's
// refreshes.
//
// The refresh interval is measured: a 120 Hz screen leaves a frame 8.3 ms, a 60 Hz one 16.7 ms.
// A frame that misses a refresh shows on the next one, so it takes about two intervals.

/** Frames per measurement. */
const BATCH = 40;
/** A frame longer than this many refresh intervals missed a refresh. */
const MISSED = 1.5;
/** A frame longer than this many refresh intervals waited for something besides the board, such as the page's scripts. */
const STALLED = 2.5;
/** A batch with this many frames that missed a refresh is slow. */
const SLOW_FRAMES = 4;
/** Slow batches in a row that lower the resolution: a short burst of work, such as the start of a camera turn, does not. */
const SLOW_BATCHES = 2;
/** Batches after a lower resolution that show whether it helped. */
const TRIAL_BATCHES = 2;
/** A batch with at most this many counts towards raising it again. */
const SMOOTH_FRAMES = 1;
/** Smooth batches in a row before the resolution rises. */
const SMOOTH_BATCHES = 6;
/** The refresh interval is the fastest pace of this many recent batches, so a move to another screen shows within a few seconds. */
const INTERVAL_BATCHES = 8;
/** The longest refresh interval assumed: slower frames always missed one. */
const MAX_INTERVAL = 1000 / 60;
/** Frames longer than this are pauses (a hidden tab, card pictures baking), not the board's own cost. */
const PAUSE_MS = 120;

export class Resolution {
    constructor(devicePixelRatio) {
        this.max = Math.min(devicePixelRatio || 1, 2);
        this.min = Math.min(1, this.max);
        this.ratio = this.max;
        // a resolution that once ran too slowly is not tried again
        this.ceiling = this.max;
        this.frames = [];
        // the pace of the fastest frames in each recent batch, in ms
        this.paces = [];
        this.slow = 0;
        this.smooth = 0;
    }

    /**
     * Records one frame's length; returns the new pixel ratio when it should change, otherwise
     * null. A `capped` frame (idle motion on a fast screen, drawn every other refresh) says
     * nothing about what the board can hold at the screen's full rate, so it is not judged.
     */
    sample(ms, capped = false) {
        if (capped || ms > PAUSE_MS) return null;
        this.frames.push(ms);
        if (this.frames.length < BATCH) return null;

        const sorted = this.frames.sort((a, b) => a - b);
        this.frames = [];
        const interval = this.refreshInterval(sorted[Math.floor(BATCH / 10)]);
        const median = sorted[BATCH >> 1];
        // a frame or two over a stall are the page's own work, which a lower resolution would not speed up
        const missed = sorted.filter((f) => f > interval * MISSED && f <= interval * STALLED).length;
        const overloaded = median > interval * MISSED;
        const slow = missed >= SLOW_FRAMES || overloaded;
        this.slow = slow ? this.slow + 1 : 0;
        if (this.trial) return this.judgeTrial(missed);
        if (this.slow >= SLOW_BATCHES && this.ratio > this.min) {
            const from = this.ratio;
            this.ceiling = from - 0.05;
            this.slow = 0;
            this.smooth = 0;
            const next = this.set(from * 0.85);
            // most frames keep up, but too many miss: a lower resolution may not be the cure
            if (next && !overloaded) this.trial = { from, missedBefore: missed, missedAfter: 0, batches: 0 };
            return next;
        }
        if (missed > SMOOTH_FRAMES) {
            this.smooth = 0;
            return null;
        }
        this.smooth++;
        if (this.smooth < SMOOTH_BATCHES || this.ratio >= this.ceiling) return null;
        this.smooth = 0;
        return this.set(this.ratio * 1.1);
    }

    /**
     * Judges a lower resolution by the batches after it. When it has hardly reduced the missed
     * frames, they come from other work, such as the page's own or the browser's: the
     * resolution goes back up and never again below that.
     */
    judgeTrial(missed) {
        const trial = this.trial;
        trial.missedAfter += missed;
        trial.batches++;
        if (trial.batches < TRIAL_BATCHES) return null;
        this.trial = null;
        if (trial.missedAfter / trial.batches < trial.missedBefore * 0.75) return null;
        this.min = trial.from;
        this.ceiling = trial.from;
        return this.set(trial.from);
    }

    /** The screen's refresh interval in ms, from the pace of a batch's fastest frames. */
    refreshInterval(pace) {
        this.paces.push(pace);
        if (this.paces.length > INTERVAL_BATCHES) this.paces.shift();
        return Math.min(MAX_INTERVAL, ...this.paces);
    }

    set(ratio) {
        const next = Math.round(Math.max(this.min, Math.min(this.ceiling, this.max, ratio)) * 20) / 20;
        if (next === this.ratio) return null;
        this.ratio = next;
        return next;
    }
}
