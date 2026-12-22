import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { project, rasterize, TILE } from "./raster.js";
import { smoothEdges, toScreenColour } from "./resolve.js";

const SIZE = { width: 64, height: 64, columns: 64 / TILE };

/** Draws triangles, given by their corners in the world, seen from (0, 0, 5) towards the origin; returns the picture's buffers. */
function draw(corners, { side = THREE.DoubleSide, ids = new Int32Array(64 * 64).fill(-1), depths = new Float32Array(64 * 64), first = 0 } = {}) {
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    const view = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const vertices = corners.length;
    const mesh = { vertices, positions: Float32Array.from(corners.flat()), screen: new Float32Array(vertices * 3), indices: Uint32Array.from(corners.keys()), material: { side } };
    const tiles = new Uint8Array(SIZE.columns * SIZE.columns);
    project(mesh, view.elements, SIZE.width, SIZE.height);
    const region = rasterize(mesh, SIZE, ids, first, depths, depths, tiles);
    return { ids, depths, tiles, region };
}

const at = (x, y) => y * SIZE.width + x;
const square = (half, z) => [
    [-half, -half, z],
    [half, -half, z],
    [half, half, z],
    [-half, -half, z],
    [half, half, z],
    [-half, half, z],
];

describe("rasterize", () => {
    it("covers the square two triangles make, without a gap along their shared edge", () => {
        const { ids, region } = draw(square(1, 0));
        const [left, top, right, bottom] = region;
        let covered = 0;
        for (const id of ids) if (id >= 0) covered++;
        expect(covered).toBe((right - left) * (bottom - top));
        // 1 unit at distance 5 with a 60 degree view: 32 / tan(30°) / 5 = 11 pixels from the middle
        expect(region).toEqual([21, 21, 43, 43]);
    });

    it("keeps the nearer of two triangles, whichever is drawn first", () => {
        const near = square(1, 1);
        const far = square(3, -1);
        const nearFirst = draw(far, { first: 10, ...draw(near) });
        const farFirst = draw(near, draw(far, { first: 10 }));
        expect(nearFirst.ids[at(32, 32)]).toBeLessThan(10);
        expect(farFirst.ids).toEqual(nearFirst.ids);
        expect(nearFirst.ids[at(12, 32)]).toBeGreaterThanOrEqual(10);
    });

    it("draws the faces turned to the camera, the ones turned away, or both", () => {
        const front = square(1, 0);
        const count = (options) => draw(front, options).ids.filter((id) => id >= 0).length;
        expect(count({ side: THREE.BackSide })).toBe(0);
        expect(count({ side: THREE.FrontSide })).toBe(count({ side: THREE.DoubleSide }));
    });

    it("draws the part before the camera of a triangle that reaches behind it", () => {
        // a floor one unit down, from far away to behind the camera
        const { ids, depths } = draw([
            [-50, -1, -50],
            [50, -1, -50],
            [0, -1, 60],
        ]);
        expect(ids[at(32, 10)]).toBe(-1);
        expect(ids[at(32, 60)]).toBe(0);
        // the floor meets the ray through this row at 1 / tan(angle) from the camera
        const down = ((60.5 - 32) / 32) * Math.tan(Math.PI / 6);
        expect(1 / depths[at(32, 60)]).toBeCloseTo(1 / down, 3);
    });

    it("marks the tiles it touches", () => {
        const { tiles } = draw([
            [-2, 1, 0],
            [-1, 1, 0],
            [-1, 2, 0],
        ]);
        expect([...tiles]).toEqual([1, 0, 0, 0]);
    });
});

describe("toScreenColour", () => {
    it("keeps black black and turns strong light white", () => {
        expect(toScreenColour(0, 0, 0) >>> 0).toBe(0xff000000);
        expect(toScreenColour(50, 50, 50) >>> 0).toBe(0xffffffff);
    });
});

describe("smoothEdges", () => {
    it("blends a slanted edge and leaves flat colour alone", () => {
        const size = 16;
        const pixels = Int32Array.from({ length: size * size }, (_, p) => ((p % size) * 2 > Math.floor(p / size) + 8 ? 0xffffffff : 0xff000000));
        const shown = new Int32Array(size * size);
        smoothEdges(pixels, shown, size, size, [0, 0, size, size]);
        expect(shown[at16(1, 8)]).toBe(pixels[at16(1, 8)]);
        const blended = [...shown].filter((c) => (c & 255) > 0 && (c & 255) < 255);
        expect(blended.length).toBeGreaterThan(5);

        function at16(x, y) {
            return y * size + x;
        }
    });
});
