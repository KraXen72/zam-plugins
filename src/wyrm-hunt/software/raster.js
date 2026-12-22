// Finds which triangle each pixel shows. Shading comes afterwards and once per pixel
// (shade.js), so triangles hidden behind others cost next to nothing.
//
// Triangles are set up in homogeneous coordinates (Olano and Greer, "Triangle Scan Conversion
// using 2D Homogeneous Coordinates"): the edge functions divided by the determinant give each
// corner's weight over the depth, so nothing needs clipping, even behind the camera.
import { BackSide, DoubleSide } from "three";

/** Pixels per side of a tile, the unit in which the renderer redraws and shows changes. */
export const TILE = 32;

/** Moves a mesh's corners to the screen: x and y in pixels times the depth, and the depth. */
export function project(mesh, viewProjection, width, height) {
    const m = viewProjection;
    const { positions, screen } = mesh;
    const halfWidth = width / 2;
    const halfHeight = height / 2;
    for (let i = 0; i < mesh.vertices * 3; i += 3) {
        const x = positions[i];
        const y = positions[i + 1];
        const z = positions[i + 2];
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        screen[i] = (m[0] * x + m[4] * y + m[8] * z + m[12] + w) * halfWidth;
        screen[i + 1] = (w - (m[1] * x + m[5] * y + m[9] * z + m[13])) * halfHeight;
        screen[i + 2] = w;
    }
}

/**
 * Draws a mesh's triangles into `ids` (first + the triangle's number) and `depths` (1 / depth,
 * so larger is nearer), where they are nearer than both `depths` and `behind`.
 *
 * @param {object} mesh from readMesh, after project
 * @param {{width: number, height: number, columns: number}} size of the buffers, in pixels and in tiles
 * @param {Float32Array} behind the depths of what is already drawn; the same array as `depths` for solid meshes
 * @param {Uint8Array | null} tiles each tile a triangle may touch is set to 1
 * @param {Float32Array | null} nearness each corner's own depth value, for a view without perspective (the sun's)
 * @param {number} side which faces to draw; three.js's FrontSide, BackSide or DoubleSide
 * @returns {number[] | null} the pixels drawn to: [left, top, right, bottom], the last two excluded
 */
export function rasterize(mesh, size, ids, first, depths, behind, tiles, nearness = null, side = mesh.material.side) {
    const { indices, screen } = mesh;
    const { width, height, columns } = size;
    let left = width;
    let top = height;
    let right = 0;
    let bottom = 0;

    for (let t = 0; t < indices.length; t += 3) {
        const i0 = indices[t] * 3;
        const i1 = indices[t + 1] * 3;
        const i2 = indices[t + 2] * 3;
        const w0 = screen[i0 + 2];
        const w1 = screen[i1 + 2];
        const w2 = screen[i2 + 2];
        if (w0 <= 0.1 && w1 <= 0.1 && w2 <= 0.1) continue;
        const x0 = screen[i0];
        const y0 = screen[i0 + 1];
        const x1 = screen[i1];
        const y1 = screen[i1 + 1];
        const x2 = screen[i2];
        const y2 = screen[i2 + 1];

        let a0 = y1 * w2 - y2 * w1;
        let b0 = w1 * x2 - w2 * x1;
        let c0 = x1 * y2 - x2 * y1;
        const det = x0 * a0 + y0 * b0 + w0 * c0;
        // y points down on screen, so a triangle that faces the camera has a negative determinant
        if (det === 0 || (side !== DoubleSide && det > 0 !== (side === BackSide))) continue;

        let minX = 0;
        let maxX = width - 1;
        let minY = 0;
        let maxY = height - 1;
        if (w0 > 0.1 && w1 > 0.1 && w2 > 0.1) {
            const sx0 = x0 / w0;
            const sx1 = x1 / w1;
            const sx2 = x2 / w2;
            const sy0 = y0 / w0;
            const sy1 = y1 / w1;
            const sy2 = y2 / w2;
            minX = Math.max(minX, Math.ceil(Math.min(sx0, sx1, sx2) - 0.5));
            maxX = Math.min(maxX, Math.floor(Math.max(sx0, sx1, sx2) - 0.5));
            minY = Math.max(minY, Math.ceil(Math.min(sy0, sy1, sy2) - 0.5));
            maxY = Math.min(maxY, Math.floor(Math.max(sy0, sy1, sy2) - 0.5));
        }
        if (minX > maxX || minY > maxY) continue;

        const inverse = 1 / det;
        a0 *= inverse;
        b0 *= inverse;
        c0 *= inverse;
        const a1 = (y2 * w0 - y0 * w2) * inverse;
        const b1 = (w2 * x0 - w0 * x2) * inverse;
        const c1 = (x2 * y0 - x0 * y2) * inverse;
        const a2 = (y0 * w1 - y1 * w0) * inverse;
        const b2 = (w0 * x1 - w1 * x0) * inverse;
        const c2 = (x0 * y1 - x1 * y0) * inverse;
        const n0 = nearness ? nearness[i0 / 3] : 1;
        const n1 = nearness ? nearness[i1 / 3] : 1;
        const n2 = nearness ? nearness[i2 / 3] : 1;
        const aDepth = a0 * n0 + a1 * n1 + a2 * n2;
        const id = first + t / 3;

        for (let y = minY; y <= maxY; y++) {
            const cy = y + 0.5;
            const e0 = b0 * cy + c0;
            const e1 = b1 * cy + c1;
            const e2 = b2 * cy + c2;
            // each edge cuts the row at one x: what is left is the span inside the triangle
            let from = minX + 0.5;
            let to = maxX + 0.5;
            if (a0 > 0) from = Math.max(from, -e0 / a0);
            else if (a0 < 0) to = Math.min(to, -e0 / a0);
            else if (e0 < 0) continue;
            if (a1 > 0) from = Math.max(from, -e1 / a1);
            else if (a1 < 0) to = Math.min(to, -e1 / a1);
            else if (e1 < 0) continue;
            if (a2 > 0) from = Math.max(from, -e2 / a2);
            else if (a2 < 0) to = Math.min(to, -e2 / a2);
            else if (e2 < 0) continue;
            const start = Math.ceil(from - 0.5);
            const end = Math.floor(to - 0.5);
            const row = y * width;
            let depth = aDepth * (start + 0.5) + e0 * n0 + e1 * n1 + e2 * n2;
            for (let p = row + start; p <= row + end; p++, depth += aDepth) {
                if (depth > depths[p] && depth > behind[p]) {
                    depths[p] = depth;
                    ids[p] = id;
                }
            }
        }

        if (minX < left) left = minX;
        if (minY < top) top = minY;
        if (maxX >= right) right = maxX + 1;
        if (maxY >= bottom) bottom = maxY + 1;
        if (tiles) {
            const lastColumn = (maxX / TILE) | 0;
            const lastRow = (maxY / TILE) | 0;
            for (let r = (minY / TILE) | 0; r <= lastRow; r++) for (let c = (minX / TILE) | 0; c <= lastColumn; c++) tiles[r * columns + c] = 1;
        }
    }
    return right > left ? [left, top, right, bottom] : null;
}
