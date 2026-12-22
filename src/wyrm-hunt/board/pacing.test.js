import { describe, expect, it } from "vitest";
import { Pacer, frameDivisor } from "./pacing.js";

/** The refreshes of a screen at `hz` over one second at which idle motion draws. */
function drawnPerSecond(hz) {
    const pacer = new Pacer();
    for (let i = 0; i < 60; i++) pacer.sample(1000 / hz);
    let drawn = 0;
    let last = 0;
    for (let i = 1; i <= hz; i++) {
        const now = (i * 1000) / hz;
        if (pacer.waits(now - last)) continue;
        last = now;
        drawn++;
    }
    return drawn;
}

describe("frameDivisor", () => {
    it.each([
        [60, 1],
        [75, 1],
        [90, 1],
        [119.88, 2],
        [120, 2],
        [144, 2],
        [165, 2],
        [240, 4],
    ])("on a %d Hz screen draws every refresh number %d", (hz, divisor) => {
        expect(frameDivisor(1000 / hz)).toBe(divisor);
    });
});

describe("Pacer", () => {
    it.each([
        [60, 60],
        [90, 90],
        [120, 60],
        [144, 72],
    ])("draws idle motion evenly on a %d Hz screen, %d times a second", (hz, rate) => {
        expect(drawnPerSecond(hz)).toBe(rate);
    });

    it("draws every refresh until it has measured the screen", () => {
        const pacer = new Pacer();

        expect(pacer.waits(1000 / 120)).toBe(false);
    });

    it("keeps halving a 120 Hz screen's rate through a busy stretch of late refreshes", () => {
        const pacer = new Pacer();
        for (let i = 0; i < 30; i++) pacer.sample(1000 / 120);

        for (let i = 0; i < 90; i++) pacer.sample(1000 / 60);

        expect(pacer.divisor).toBe(2);
    });
});
