import { describe, expect, it } from "vitest";
import { pace, refreshInterval, resolutions } from "./speed-stats.js";

const HZ_120 = 1000 / 120;
/** The times of refreshes that come `gaps` refreshes of a 120 Hz screen apart. */
const refreshesAt = (...gaps) => gaps.reduce((times, gap) => [...times, times.at(-1) + gap * HZ_120], [500]);

describe("the pace of a recording", () => {
    it("counts a board that draws at every other refresh of a fast screen as late", () => {
        // what the fastest frames alone would call a smooth 60 Hz
        const { within, mean } = pace({ frames: refreshesAt(2, 2, 2, 2), drawn: [0, 1, 2, 3] }, HZ_120);
        expect(within).toBe(0);
        expect(mean).toBeCloseTo(2 * HZ_120);
    });

    it("does not count idle motion as late that skips refreshes on purpose", () => {
        expect(pace({ frames: refreshesAt(1, 1, 1, 1), drawn: [0, 2] }, HZ_120).within).toBe(1);
    });

    it("tells frames that miss one refresh from those that miss more", () => {
        const { within, heldUp } = pace({ frames: refreshesAt(1, 2, 3, 1), drawn: [0, 1, 2, 3] }, HZ_120);
        expect(within).toBe(0.5);
        expect(heldUp).toBe(1);
    });
});

describe("the screen's refresh interval", () => {
    it("is not taken from the stalls of a page that is still busy", () => {
        const gaps = [...Array(20).fill(HZ_120), ...Array(40).fill(3 * HZ_120)];
        expect(refreshInterval(gaps)).toBeCloseTo(HZ_120);
    });
});

describe("the resolution over time", () => {
    it("says how long each lasted, the last one until the end", () => {
        const steps = resolutions({ frames: [1000, 9000], ratios: [[1000, 2], [3000, 1.7], [4000, 2]] });
        expect(steps).toEqual([{ ratio: 2, seconds: 2 }, { ratio: 1.7, seconds: 1 }, { ratio: 2, seconds: 5 }]);
    });
});
