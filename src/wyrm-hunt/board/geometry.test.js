import { describe, expect, it } from "vitest";
import { angleBetween, steer } from "./geometry.js";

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

describe("steer", () => {
    /** Steers from 3 radians to `target` for `seconds` and returns every angle on the way. */
    const turnFrom3 = (target, seconds, dt) => {
        const turning = { turnSpeed: 0 };
        const angles = [3];
        for (let t = 0; t < seconds; t += dt) angles.push(steer(turning, angles.at(-1), target, 0.3, dt));
        return angles;
    };

    it("turns the short way round and arrives", () => {
        const angles = turnFrom3(-3, 2, 1 / 60);

        expect(angles[1]).toBeGreaterThan(3);
        expect(angleBetween(angles.at(-1), -3)).toBeCloseTo(0, 3);
    });

    it.each([1 / 120, 1 / 20, 0.1])("never swings past the target, at %f s a frame", (dt) => {
        for (const angle of turnFrom3(1, 3, dt)) expect(angle).toBeGreaterThan(1 - 1e-3);
    });
});
