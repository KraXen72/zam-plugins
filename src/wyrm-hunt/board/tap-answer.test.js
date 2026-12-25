import { describe, expect, it } from "vitest";
import { TapAnswer, redness } from "./tap-answer.js";

/** How red a hex is in every frame of a 60 Hz screen for two seconds after the tap. */
const overTime = (isCalm) => Array.from({ length: 120 }, (_, frame) => redness(frame / 60, isCalm));
/** How often the red rises again after it has sunk. */
const flashes = (list) => list.filter((x, k) => k > 1 && x > list[k - 1] + 1e-9 && list[k - 1] <= list[k - 2]).length;

describe("the red of a hex on which a tap does nothing", () => {
    it("flashes once and is gone", () => {
        const all = overTime(false);
        expect(Math.max(...all)).toBeGreaterThan(0.9);
        expect(flashes(all.slice(1))).toBe(0);
        expect(all.at(-1)).toBe(0);
    });

    it("comes and goes softly for less motion", () => {
        const all = overTime(true);
        expect(Math.max(...all)).toBeLessThan(0.7);
        const steps = all.slice(1).map((x, k) => Math.abs(x - all[k]));
        expect(Math.max(...steps), "the largest change from one frame to the next").toBeLessThan(0.05);
        expect(all.at(-1)).toBe(0);
    });
});

describe("the tag over it", () => {
    const place = (x, y, width, tagHeight) => {
        const answer = new TapAnswer(null);
        Object.assign(answer, { el: { style: {} }, width, tagHeight });
        answer.place(x, y, y + 60, { left: 100, top: 80, right: 500 });
        return answer.el.style.transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px/).slice(1).map(Number);
    };
    const placed = (x, width) => {
        const [left] = place(x, 300, width);
        return [left, left + width];
    };
    it("stands over the middle of the hex, and stays inside the board's area", () => {
        expect(placed(300, 120)).toEqual([240, 360]);
        expect(placed(110, 120)).toEqual([100, 220]);
        expect(placed(495, 120)).toEqual([380, 500]);
        // nor does it slide under what stands above the board
        expect(place(300, 85, 120)[1]).toBeGreaterThan(80 + 24);
    });

    it("leaves the tag of the figure on the hex free", () => {
        expect(place(300, 300, 120, 1.5)[1]).toBe(274);
    });
});
