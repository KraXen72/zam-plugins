import { describe, expect, it } from "vitest";
import { angleBetween, turnAngle } from "./geometry.js";

describe("angleBetween", () => {
    it.each([
        ["the same angle", 1, 1, 0],
        // where the Warden ended up after a flight: the board took him for still turning
        ["the same direction a whole turn apart", 2 * Math.PI - 2.43, -2.43, 0],
        ["a quarter turn", 0, Math.PI / 2, Math.PI / 2],
        ["the short way across the back", 3, -3, 2 * Math.PI - 6],
    ])("gives the shortest turn for %s", (_, from, to, turn) => {
        expect(angleBetween(from, to)).toBeCloseTo(turn, 10);
    });
});

describe("turnAngle", () => {
    it("turns the short way and stops at the target's direction", () => {
        const turned = turnAngle(3, -3, 1);

        expect(angleBetween(turned, -3)).toBeCloseTo(0, 10);
        expect(turned).toBeGreaterThan(3);
    });
});
