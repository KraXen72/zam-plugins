import { describe, expect, it } from "vitest";
import { ALL_HEXES, hexDist, hk } from "../rules.js";
import { hexCentre } from "../board/geometry.js";
import { glidePath } from "./path.js";

const pointOf = ([q, r]) => {
    const { x, z } = hexCentre(q, r);
    return { x, z };
};

/** The least distance between the hex and the line through the points. */
function distanceToWay(points, hex) {
    const { x, z } = pointOf(hex);
    const distances = points.slice(1).flatMap((to, i) => {
        const from = points[i];
        return Array.from({ length: 21 }, (_, k) => Math.hypot(from.x + ((to.x - from.x) * k) / 20 - x, from.z + ((to.z - from.z) * k) / 20 - z));
    });
    return Math.min(...distances);
}

describe("glidePath", () => {
    it("goes straight when nobody stands in the way", () => {
        expect(glidePath([0, 0], [1, 1], [[-2, 0]])).toEqual([pointOf([1, 1])]);
    });

    it("goes around a figure that stands on the way", () => {
        const way = glidePath([-1, 0], [1, 0], [[0, 0]]);

        expect(way.length).toBeGreaterThan(1);
        expect(way.at(-1)).toEqual(pointOf([1, 0]));
    });

    it("never passes through a figure, whatever single hex it stands on", () => {
        for (const from of ALL_HEXES)
            for (const to of ALL_HEXES)
                for (const taken of ALL_HEXES) {
                    if (hexDist(from, to) > 3 || hk(...taken) === hk(...from) || hk(...taken) === hk(...to)) continue;
                    const way = [pointOf(from), ...glidePath(from, to, [taken])];
                    expect(distanceToWay(way, taken)).toBeGreaterThan(1.29);
                }
    });
});
