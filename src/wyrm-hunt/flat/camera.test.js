import { describe, expect, it } from "vitest";
import { ALL_HEXES } from "../rules.js";
import { hexCentre } from "../board/geometry.js";
import { FACINGS, project, unproject } from "./camera.js";

describe("the flat board's camera", () => {
    it("finds the point of the ground a picture's point shows", () => {
        for (const [q, r] of ALL_HEXES) {
            const { x, z } = hexCentre(q, r);
            const shown = project(x, 0, z);
            const found = unproject(shown.x, shown.y);
            expect(found.x).toBeCloseTo(x, 9);
            expect(found.z).toBeCloseTo(z, 9);
        }
    });

    it("shows what is nearer to the viewer lower, and what is higher up higher", () => {
        expect(project(0, 0, 1).y).toBeGreaterThan(project(0, 0, 0).y);
        expect(project(0, 1, 0).y).toBeLessThan(project(0, 0, 0).y);
    });

    it("has a picture for each of the six directions to a neighbouring hex", () => {
        for (const [q, r] of ALL_HEXES.filter(([q, r]) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) === 1)) {
            const { x, z } = hexCentre(q, r);
            const turn = Math.abs(Math.atan2(x, z));
            expect(Math.min(...FACINGS.map((facing) => Math.abs(facing - turn)))).toBeLessThan(1e-9);
        }
    });
});
