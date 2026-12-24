import { describe, expect, it } from "vitest";
import { pull } from "./handMotion.js";

/** Where a part that starts at 0 is after each of `count` frames of `dt` seconds on its way to 100. */
function way(spring, dt, count) {
    const now = { x: 0 };
    const speed = { x: 0 };
    return Array.from({ length: count }, () => {
        pull(now, speed, "x", 100, spring, dt);
        return now.x;
    });
}

describe("pull", () => {
    it("moves a card the same way on a slow and on a fast screen", () => {
        for (const damping of [0.72, 1]) {
            const slow = way({ rate: 17, damping }, 1 / 30, 15);
            const fast = way({ rate: 17, damping }, 1 / 120, 60);
            slow.forEach((x, i) => expect(fast[i * 4 + 3]).toBeCloseTo(x, 6));
        }
    });

    it("goes past the goal once and a little, or not at all without overshoot", () => {
        const settled = way({ rate: 17, damping: 0.72 }, 1 / 60, 60);
        expect(Math.max(...settled)).toBeGreaterThan(101);
        expect(Math.max(...settled)).toBeLessThan(106);
        const peak = settled.indexOf(Math.max(...settled));
        expect(Math.min(...settled.slice(peak))).toBeGreaterThan(99.5);
        expect(Math.max(...way({ rate: 17, damping: 1 }, 1 / 60, 120))).toBeLessThanOrEqual(100);
    });
});
