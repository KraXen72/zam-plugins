import { describe, expect, it } from "vitest";
import { ALL_HEXES } from "../rules.js";
import { hexCentre } from "./geometry.js";
import { fitBoard } from "./layout.js";

/** A camera straight above the board. */
const fromAbove = (x, z, unit) => ({ x: x * unit, y: z * unit });

/** The middle of every board hex on a screen of w by h pixels. */
function hexCentres(w, h) {
    const { unit, y } = fitBoard(w, h, fromAbove);
    return ALL_HEXES.map(([q, r]) => {
        const { x, z } = hexCentre(q, r);
        return { x: w / 2 + x * unit, y: y + z * unit, radius: unit * 0.85 };
    });
}

const PHONES = [[360, 640], [360, 740], [393, 740], [412, 915], [540, 900]];
const WIDE_SCREENS = [[667, 375], [844, 390], [768, 1024], [1024, 768], [1440, 900], [2560, 1080]];

describe("fitBoard", () => {
    it.each([...PHONES, ...WIDE_SCREENS])("keeps the board on a %i by %i screen", (w, h) => {
        for (const hex of hexCentres(w, h)) {
            expect(hex.x - hex.radius).toBeGreaterThan(0);
            expect(hex.x + hex.radius).toBeLessThan(w);
            expect(hex.y - hex.radius).toBeGreaterThan(0);
            expect(hex.y + hex.radius).toBeLessThan(h);
        }
    });

    it.each(PHONES)("keeps every hex clear of the deck on a %i by %i phone", (w, h) => {
        const cardWidth = Math.min(112, Math.max(84, 0.26 * w));
        const deckTop = h - (cardWidth * 1.4 + 18) - 76;
        const deckLeft = w - 10 - 54;

        const touchesDeck = (hex) => hex.x + hex.radius > deckLeft && hex.y > deckTop;
        expect(hexCentres(w, h).some(touchesDeck)).toBe(false);
    });

    it("makes the board larger on a larger screen", () => {
        expect(fitBoard(1920, 1080, fromAbove).unit).toBeGreaterThan(fitBoard(1280, 720, fromAbove).unit);
    });
});
