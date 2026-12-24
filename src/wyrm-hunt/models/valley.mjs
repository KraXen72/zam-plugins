// The valley around the board: trampled ground with a small dark pool, broken cliffs, fallen rock,
// and the places where dry grass grows. The build makes it with valleyModel() and stores it with the
// other models; board/valley.js draws it.
//
// Its units are the board's: a hex has a radius of 1, the middle hex lies at the origin, and y is up.
// The player's camera stands at +z, so -z is the back of the valley.
//
// Its vertices carry no colours but what lies at each place, for the material to paint
// (see board/valley-material.js):
//
//   red    how open it lies to the sky: baked shadows, and lighter worn edges on rock
//   green  how much dry grass grows there
//   blue   how thickly small stones lie there
//   alpha  on the ground water: 1 in the pool, less in the mud around it; on rock loose earth and rubble

import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { dedup, meshopt, prune, quantize, weld } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import * as THREE from "three";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { MeshBVH } from "three-mesh-bvh";
import { blend, clamp, lerp, polygonize, smoothstep } from "./field.mjs";

const SQRT3 = Math.sqrt(3);

// ---- repeatable chance -----------------------------------------------------------------------

/** A number in [0, 1) for whole numbers a, b, c: always the same one. */
function chance(a, b = 0, c = 0) {
    let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1440662683);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = Math.imul(h ^ (h >>> 15), 1911520717);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth noise over the ground, from -1 to 1, with bumps about 1 / `frequency` apart. */
function noise(x, z, frequency, seed) {
    x = x * frequency + 100;
    z = z * frequency + 100;
    const [i, k] = [Math.floor(x), Math.floor(z)];
    const [u, w] = [smoothstep(0, 1, x - i), smoothstep(0, 1, z - k)];
    const near = lerp(chance(i, k, seed), chance(i + 1, k, seed), u);
    const far = lerp(chance(i, k + 1, seed), chance(i + 1, k + 1, seed), u);
    return lerp(near, far, w) * 2 - 1;
}

/** Noise with finer noise on it. */
const rough = (x, z, frequency, seed) => 0.6 * noise(x, z, frequency, seed) + 0.27 * noise(x, z, frequency * 2.3, seed + 1) + 0.13 * noise(x, z, frequency * 5.1, seed + 2);

// ---- the shape of the land -------------------------------------------------------------------

/** The middles of the 19 playable hexes. */
const HEXES = [];
for (let q = -2; q <= 2; q++) for (let r = -2; r <= 2; r++) if (Math.abs(q + r) <= 2) HEXES.push([1.5 * q, SQRT3 * (r + q / 2)]);

/** How far (x, z) lies outside the playable hexes; negative on them. */
function offBoard(x, z) {
    let least = Infinity;
    for (const [cx, cz] of HEXES) {
        const [dx, dz] = [Math.abs(x - cx), Math.abs(z - cz)];
        least = Math.min(least, Math.max(dz, (SQRT3 * dx + dz) / 2) - SQRT3 / 2);
    }
    return least;
}

/** The pool: its middle, its radii, and how high its water stands. */
const POOL = { x: 6.7, z: -0.45, rx: 1.15, rz: 1.65, level: -0.16 };

/** How far (x, z) lies from the middle of the pool, as a share of the way to its shore. */
const poolward = (x, z) => Math.hypot((x - POOL.x) / POOL.rx, (z - POOL.z) / POOL.rz) + 0.28 * noise(x, z, 0.9, 71) + 0.1 * noise(x, z, 2.7, 72);

/** The height of the ground, without the cliffs and the rocks on it. The playable part lies just below 0. */
function groundHeight(x, z) {
    const off = offBoard(x, z);
    const level = -0.009 + 0.006 * noise(x, z, 1.4, 1);
    if (off < 0.3) return level;
    // it climbs from the trampled ground over humps and broken steps
    const wild = smoothstep(0.3, 2.4, off);
    const step = 0.16;
    const humps = 0.12 + 0.3 * rough(x, z, 0.55, 5);
    const steps = Math.round(humps / step + 0.35 * noise(x, z, 3.1, 8)) * step;
    let y = level + wild * (Math.max(-0.03, lerp(humps, steps, 0.45)) + 0.13 * Math.max(0, off - 0.8));
    const shore = poolward(x, z);
    if (shore < 1.8) y = lerp(Math.min(y, POOL.level + 0.35 * (shore - 1)), y, smoothstep(1.05, 1.8, shore));
    return y;
}

/**
 * The cliffs, by direction from the back over the right: where their foot stands from the middle of
 * the board, and how high they are. They are low towards the player, so that they hide nothing.
 */
const CLIFFS = [
    { foot: 5.3, top: 3.4 },
    { foot: 5.9, top: 4.2 },
    { foot: 7.2, top: 3.4 },
    { foot: 9.1, top: 2.5 },
    { foot: 7.7, top: 2.3 },
    { foot: 7.3, top: 1.8 },
    { foot: 7.1, top: 1.2 },
    { foot: 7.2, top: 1.5 },
    { foot: 6.7, top: 2.3 },
    { foot: 6.0, top: 3.3 },
    { foot: 6.4, top: 4.2 },
    { foot: 5.7, top: 4.4 },
];

/** How far (x, z) lies behind the foot of the cliffs, and how high they stand there. */
function cliffAt(x, z) {
    const part = ((Math.atan2(x, -z) / (2 * Math.PI) + 1) % 1) * CLIFFS.length;
    const i = Math.floor(part);
    const [a, b] = [CLIFFS[i], CLIFFS[(i + 1) % CLIFFS.length]];
    const t = smoothstep(0, 1, part - i);
    const behind = Math.hypot(x, z) - lerp(a.foot, b.foot, t) + 0.75 * noise(x, z, 0.42, 21) + 0.35 * noise(x, z, 1.1, 22);
    // wherever they bend, they leave the board and the pool some room
    return { behind: Math.min(behind, offBoard(x, z) - 0.95, 1.6 * (poolward(x, z) - 1.3) - 1.3), top: lerp(a.top, b.top, t) };
}

/** The rock breaks into blocks about this wide. */
const BLOCK_WIDTH = 1.9;
/** The thickness of its layers, more or less. */
const LAYER = 0.42;
/** The layers dip a little, all the same way. */
const dip = (x, z) => 0.06 * x + 0.04 * z + 0.2 * noise(x, z, 0.16, 31);

/** The blocks near (x, z): how deep the point lies in each (negative outside it), and the number that decides its shape. */
function blocksAt(x, z) {
    const bx = x + 0.35 * noise(x, z, 0.8, 41);
    const bz = z + 0.35 * noise(x, z, 0.8, 42);
    const [i, k] = [Math.floor(bx / BLOCK_WIDTH), Math.floor(bz / BLOCK_WIDTH)];
    const middles = [];
    for (let di = -2; di <= 2; di++)
        for (let dk = -2; dk <= 2; dk++) {
            const [a, b] = [i + di, k + dk];
            const [mx, mz] = [(a + 0.2 + 0.6 * chance(a, b, 43)) * BLOCK_WIDTH, (b + 0.2 + 0.6 * chance(a, b, 44)) * BLOCK_WIDTH];
            middles.push({ mx, mz, distance: Math.hypot(bx - mx, bz - mz), a, b });
        }
    middles.sort((p, q) => p.distance - q.distance);
    return middles.slice(0, 4).map((m) => {
        const depths = middles.slice(0, 7).map((other) => (other === m ? Infinity : (other.distance ** 2 - m.distance ** 2) / (2 * Math.hypot(other.mx - m.mx, other.mz - m.mz))));
        return { depth: Math.min(...depths), a: m.a, b: m.b };
    });
}

const columns = new Map();
/** What the cliffs' field needs to know about all points above (x, z). */
function columnAt(x, z) {
    const key = Math.round(x * 500) * 100003 + Math.round(z * 500);
    let column = columns.get(key);
    if (column) return column;
    const { behind, top } = cliffAt(x, z);
    const blocks = blocksAt(x, z).map(({ depth, a, b }) => {
        // each block stands a little farther out or back than its neighbours, and is broken off at its own height
        const back = 0.7 * chance(a, b, 51);
        // (not much higher than they are, or a narrow one would stand like a tooth)
        const height = top + 0.75 * (chance(a, b, 52) - 0.55);
        const layers = [];
        let set = back;
        for (let j = 0; j * LAYER < height; j++) {
            // every other layer is soft and has crumbled away, which leaves a ledge right along the cliff: seen
            // from above, the ledges and the slope of the faces are what shows that the rock lies in layers
            set += 0.04 + 0.12 * chance(a, b, 60 + j) + (j % 2 === 1 ? 0.3 + 0.4 * chance(a, b, 100 + j) : 0);
            layers.push({ out: set - behind, top: (j + 1 + 0.7 * (chance(j, 0, 70) - 0.5)) * LAYER });
        }
        // the blocks run into each other a little: a slit narrower than the grid of the mesher would come out as a row of holes
        return { crack: -0.1 - depth, layers };
    });
    const ground = groundHeight(x, z);
    // broken rock lies against the foot
    const heap = 0.5 + 0.35 * noise(x, z, 0.5, 91);
    const scree = ground - 0.07 + (heap * smoothstep(-1.3, 0.9, behind) + 0.09 * rough(x, z, 2.2, 92) * smoothstep(-1.1, 0, behind)) * smoothstep(0.35, 1.7, offBoard(x, z));
    column = { blocks, dip: dip(x, z), scree, behind };
    columns.set(key, column);
    return column;
}

/** The solid rock of the cliffs as a field (see field.mjs). */
function solidRock([x, y, z]) {
    const { blocks, dip: sunk } = columnAt(x, z);
    const level = y - sunk;
    let field = Infinity;
    for (const { crack, layers } of blocks) {
        let block = Infinity;
        // where a ledge leaves only a sharp corner of a block standing, that has broken off
        for (const { out, top } of layers) block = Math.min(block, Math.max(-blend(-out, -crack, 0.9), level - top));
        field = Math.min(field, block);
    }
    return field;
}

/** The broken rock and earth that lie in heaps against the foot of the cliffs. */
function rubble([x, y, z]) {
    const { scree, behind } = columnAt(x, z);
    return behind > -1.3 ? 0.8 * (y - scree) : Infinity;
}

const rock = (p) => Math.min(solidRock(p), rubble(p), 1);

// ---- meshes ----------------------------------------------------------------------------------

/** How far the sculpted land reaches to each side; a plain slope goes on behind it into the mist. */
const REACH = 12.2;
const HORIZON = 26;

function geometryOf(positions, indices) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
    geometry.setIndex(Array.from(indices));
    return geometry;
}

/** The same surface with about `triangles` triangles. */
function simplify(positions, indices, triangles) {
    const [kept] = MeshoptSimplifier.simplify(new Uint32Array(indices), new Float32Array(positions), 3, triangles * 3, 1, ["LockBorder"]);
    return mergeVertices(geometryOf(positions, kept).toNonIndexed(), 1e-4);
}

/** A grid of quads: `at(i, k)` gives its corners. */
function sheet(nx, nz, at) {
    const positions = [];
    const indices = [];
    for (let k = 0; k <= nz; k++) for (let i = 0; i <= nx; i++) positions.push(...at(i, k));
    for (let k = 0; k < nz; k++)
        for (let i = 0; i < nx; i++) {
            const a = i + k * (nx + 1);
            const [b, c, d] = [a + 1, a + nx + 1, a + nx + 2];
            indices.push(a, c, b, b, c, d);
        }
    return { positions, indices };
}

/** The ground inside the ring of cliffs. */
function makeGround() {
    const step = 0.17;
    const n = Math.ceil((2 * 10.6) / step);
    const { positions, indices } = sheet(n, n, (i, k) => {
        const [x, z] = [(i - n / 2) * step, (k - n / 2) * step];
        return [x, groundHeight(x, z), z];
    });
    // what lies deep inside the cliffs is never seen
    const buried = (v) => cliffAt(positions[v * 3], positions[v * 3 + 2]).behind > 1.1;
    const seen = [];
    for (let t = 0; t < indices.length; t += 3) if (!(buried(indices[t]) && buried(indices[t + 1]) && buried(indices[t + 2]))) seen.push(indices[t], indices[t + 1], indices[t + 2]);

    // the painter needs corners everywhere, the shape only where it bends: what lies at a corner counts as shape
    const paint = new Float32Array((positions.length / 3) * 3);
    for (let v = 0; v < positions.length / 3; v++) paint.set(groundPaint(positions[v * 3], positions[v * 3 + 2]), v * 3);
    const [kept] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(seen), new Float32Array(positions), 3, paint, 3, [0.35, 0.25, 0.6], null, 7000 * 3, 1, ["LockBorder"]);
    // water is flat and level
    for (let v = 0; v < positions.length; v += 3) if (poolward(positions[v], positions[v + 2]) < 1.3) positions[v + 1] = Math.max(positions[v + 1], POOL.level);
    const geometry = mergeVertices(geometryOf(positions, kept).toNonIndexed(), 1e-4);
    geometry.computeVertexNormals();
    return geometry;
}

/** Grass, stones and water at a place on the ground, from 0 to 1. */
function groundPaint(x, z) {
    const off = offBoard(x, z);
    const { behind } = cliffAt(x, z);
    const shore = poolward(x, z);
    const trampled = 1 - smoothstep(-0.6, 1.4, off);
    let grass = 0.5 + 0.75 * rough(x, z, 0.5, 101) + 0.35 * noise(x, z, 1.7, 104) - 0.16 * trampled - 0.7 * smoothstep(-1.6, 0, behind);
    grass = Math.min(grass, smoothstep(1, 1.45, shore));
    const stones = 0.16 + 0.3 * noise(x, z, 0.7, 111) + 0.2 * noise(x, z, 2.1, 112) + 0.75 * smoothstep(-1.9, -0.2, behind);
    // the height of the bed under the water's level finds the shore
    const water = 1 - smoothstep(0.96, 1.5, shore);
    return [clamp(grass), clamp(Math.max(stones, 0.55 * smoothstep(1.6, 1.2, shore))), clamp(water)];
}

/** The cliffs with the rubble at their foot, and the high ground behind them. */
function makeCliffs() {
    const { positions, indices } = polygonize(rock, [-REACH, -0.75, -REACH], [REACH, 6.2, REACH], 0.13);
    return mergeGeometries([plain(simplify(positions, indices, 10500)), plain(makeOutland())]);
}

/** Without an index and with nothing but positions, so that different meshes can be joined. */
function plain(geometry) {
    const out = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    for (const name of Object.keys(out.attributes)) if (name !== "position") out.deleteAttribute(name);
    return out;
}

/** The high ground behind the cliffs, coarse: the mist hides most of it. */
function makeOutland() {
    const around = 56;
    const outwards = 6;
    const { positions, indices } = sheet(around, outwards, (i, k) => {
        const turn = ((i % around) / around) * 2 * Math.PI;
        const [dx, dz] = [Math.sin(turn), -Math.cos(turn)];
        // from inside the square of the sculpted land to the horizon
        const start = (REACH - 0.5) / Math.max(Math.abs(dx), Math.abs(dz));
        const r = lerp(start, HORIZON, (k / outwards) ** 1.5);
        const [x, z] = [dx * r, dz * r];
        const { top } = cliffAt(x, z);
        return [x, top - 0.9 + dip(x, z) + 0.16 * (r - start) + 1.5 * rough(x, z, 0.28, 121) * smoothstep(0, 4, r - start), z];
    });
    // the sheet's rows run round the valley, so its faces look down: turn them over
    for (let t = 0; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2], indices[t + 1]];
    return geometryOf(positions, indices);
}

/** Rocks that came down from the cliffs, as one mesh. None stands on the board or hides it. */
function makeBoulders() {
    const rocks = [];
    for (let n = 0; rocks.length < 74 && n < 4000; n++) {
        const turn = chance(n, 1, 131) * 2 * Math.PI;
        const r = 4.6 + 5 * chance(n, 2, 131);
        const [x, z] = [Math.sin(turn) * r, -Math.cos(turn) * r];
        const { behind } = cliffAt(x, z);
        const off = offBoard(x, z);
        if (off < 0.42 || behind > 0.3 || poolward(x, z) < 1.15) continue;
        // most lie near the foot of the cliffs, and only small ones near the board
        if (chance(n, 3, 131) > smoothstep(-2.6, -0.3, behind) + 0.13) continue;
        const size = Math.min(0.1 + 0.55 * chance(n, 4, 131) ** 3, 0.12 + 0.24 * off);
        const points = Array.from({ length: 15 }, (_, k) => {
            const up = 1 - (2 * (k + 0.5)) / 15;
            const around = k * 2.39996 + chance(n, k, 132);
            const flat = Math.sqrt(1 - up * up);
            const reach = size * (0.75 + 0.45 * chance(n, k, 133));
            return new THREE.Vector3(Math.cos(around) * flat * reach * 1.2, up * reach * 0.8, Math.sin(around) * flat * reach);
        });
        const rock = new ConvexGeometry(points);
        rock.rotateX(0.5 * (chance(n, 5, 131) - 0.5)).rotateZ(0.5 * (chance(n, 6, 131) - 0.5));
        rock.translate(x, groundHeight(x, z) + size * 0.02, z);
        rocks.push(plain(rock));
    }
    return mergeGeometries(rocks);
}

// ---- what lies where -------------------------------------------------------------------------

/** How far a shadow reaches, and how dark the deepest one is. */
const SHADE_REACH = 1.6;
const SHADE_DEPTH = 0.75;
const DIRECTIONS = Array.from({ length: 48 }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / 48;
    const turn = i * Math.PI * (3 - Math.sqrt(5));
    return new THREE.Vector3(Math.cos(turn) * Math.sqrt(1 - y * y), y, Math.sin(turn) * Math.sqrt(1 - y * y));
});

/** How open the point `at` with the normal `n` lies: 1 with nothing around it, less in corners and under rock. */
function openness(bvh, at, n) {
    const ray = new THREE.Ray(at.clone().addScaledVector(n, 0.05));
    let shade = 0;
    let sum = 0;
    for (const direction of DIRECTIONS) {
        const facing = direction.dot(n);
        // light comes from above: what stands below a point takes little from it
        const weight = facing * (0.35 + 0.65 * Math.max(0, direction.y));
        if (facing <= 0.05) continue;
        sum += weight;
        ray.direction.copy(direction);
        const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, SHADE_REACH);
        if (hit) shade += weight * (1 - hit.distance / SHADE_REACH);
    }
    return 1 - SHADE_DEPTH * clamp((shade / sum) * 1.35);
}

/** Paints every corner of `geometry`: `paint(position, normal)` gives green, blue and alpha as `values`, and how much `lighter` the corner is than its baked shadow. */
function addPaint(geometry, bvh, paint) {
    const { position, normal } = geometry.attributes;
    const colour = new Float32Array(position.count * 4);
    const [p, n] = [new THREE.Vector3(), new THREE.Vector3()];
    for (let v = 0; v < position.count; v++) {
        p.fromBufferAttribute(position, v);
        n.fromBufferAttribute(normal, v);
        const { values, lighter = 0 } = paint(p, n);
        // 0.8 means flat open ground, so that a worn edge can be lighter; coarse steps pack better
        colour.set([clamp(0.8 * openness(bvh, p, n) + lighter), ...values].map((value) => Math.round(value * 51) / 51), v * 4);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colour, 4));
}

/** Dry grass, small stones, loose earth and worn edges on rock. */
function rockPaint({ x, y, z }, n) {
    const { behind } = cliffAt(x, z);
    const flat = smoothstep(0.72, 0.95, n.y);
    const grass = flat * clamp(0.3 + 0.9 * rough(x, z, 0.6, 141) + 0.1 * clamp(behind - 2.5, 0, 2));
    // an edge that sticks out has less rock behind it than a face
    const sculpted = Math.max(Math.abs(x), Math.abs(z)) < REACH - 0.6 && behind > 0.2;
    const thin = sculpted ? clamp(1 + rock([x - n.x * 0.16, y - n.y * 0.16, z - n.z * 0.16]) / 0.16) : 0.4;
    const loose = sculpted || behind <= 0.2 ? smoothstep(-0.02, 0.1, solidRock([x, y, z]) - rubble([x, y, z])) : clamp(0.5 + rough(x, z, 0.9, 143));
    const stones = Math.max(flat, loose) * clamp(0.62 - 0.14 * Math.max(0, behind) + 0.5 * noise(x, z, 1.3, 142));
    return { values: [grass, stones, loose], lighter: 0.14 * thin - 0.04 };
}

/** Dry grass on top of a boulder, and worn edges all over it. */
function boulderPaint({ x, z }, n) {
    return { values: [0.55 * smoothstep(0.8, 0.98, n.y) * (0.5 + 0.5 * noise(x, z, 1.1, 144)), 0, 0], lighter: 0.05 };
}

/** Where tufts of dry grass stand: position, and in the colour the height (red), the turn (green) and the shade (blue). */
function placeTufts(bvh) {
    const positions = [];
    const colours = [];
    const up = new THREE.Vector3(0, 1, 0);
    for (let n = 0; positions.length < 620 * 3 && n < 30000; n++) {
        const [x, z] = [(chance(n, 1, 151) * 2 - 1) * 9.5, (chance(n, 2, 151) * 2 - 1) * 9.5];
        const off = offBoard(x, z);
        const { behind } = cliffAt(x, z);
        const shore = poolward(x, z);
        if (off < 0.28 || behind > 0.1 || shore < 1.02) continue;
        const [grass] = groundPaint(x, z);
        // fewer on the far bank, where they would stand pale in the mist before the dark water
        const reeds = shore < 1.4 ? (x < POOL.x + 0.2 ? 0.55 : 0.08) : 0;
        if (chance(n, 3, 151) > (reeds || smoothstep(0.4, 0.95, grass))) continue;
        // on top of whatever lies there; not on boulders
        const hit = bvh.raycastFirst(new THREE.Ray(new THREE.Vector3(x, 3, z), up.clone().negate()), THREE.DoubleSide);
        if (!hit || hit.point.y > groundHeight(x, z) + 0.05) continue;
        const height = (0.35 + 0.65 * chance(n, 4, 151)) * lerp(0.55, 1, smoothstep(0.3, 1.6, off));
        positions.push(x, hit.point.y, z);
        colours.push(clamp(height + (reeds ? 0.25 : 0)), chance(n, 5, 151), openness(bvh, hit.point, up), 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(colours), 4));
    return geometry;
}

/** Bases stand on y 0 and the lines of the hexes lie just above it: fails when the playable `ground` rises past it or sinks away. */
function checkPlayable(ground) {
    const bvh = new MeshBVH(ground);
    const down = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    for (let x = -4; x <= 4; x += 0.04)
        for (let z = -4.36; z <= 4.36; z += 0.04) {
            if (offBoard(x, z) > 0) continue;
            down.origin.set(x, 1, z);
            const { y } = bvh.raycastFirst(down, THREE.DoubleSide).point;
            if (y < -0.018 || y > -0.002) throw new Error(`the playable ground lies at y ${y.toFixed(4)} at (${x.toFixed(2)}, ${z.toFixed(2)}); it must stay just below 0`);
        }
}

/** The valley's meshes: `ground`, `cliffs`, and the places of the grass as the points of `tufts`. */
async function sculptValley() {
    await MeshoptSimplifier.ready;
    const ground = makeGround();
    checkPlayable(ground);
    const [cliffs, boulders] = [makeCliffs(), makeBoulders()].map((geometry) => {
        const joined = mergeVertices(geometry, 1e-3);
        joined.computeVertexNormals();
        return joined;
    });
    const all = mergeGeometries([ground, cliffs, boulders].map(plain));
    all.setIndex(Array.from({ length: all.attributes.position.count }, (_, i) => i));
    const bvh = new MeshBVH(all);
    addPaint(ground, bvh, ({ x, z }) => ({ values: groundPaint(x, z) }));
    addPaint(cliffs, bvh, rockPaint);
    addPaint(boulders, bvh, boulderPaint);
    return { ground, cliffs: mergeGeometries([cliffs, boulders]), tufts: placeTufts(bvh) };
}

// ---- writing the file ------------------------------------------------------------------------

/** The valley as the bytes of a compressed .glb file. The board works out the normals. */
export async function valleyModel() {
    const meshes = await sculptValley();
    await MeshoptEncoder.ready;
    const doc = new Document();
    const buffer = doc.createBuffer();
    const scene = doc.createScene("Valley");
    const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
    for (const [name, { attributes, index }] of Object.entries(meshes)) {
        const primitive = doc.createPrimitive().setAttribute("POSITION", accessor("VEC3", attributes.position.array)).setAttribute("COLOR_0", accessor("VEC4", attributes.color.array));
        if (index) primitive.setIndices(accessor("SCALAR", new Uint32Array(index.array)));
        else primitive.setMode(0); // points
        scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(primitive)));
    }
    for (const [name, { attributes, index }] of Object.entries(meshes)) console.log(`${name}: ${attributes.position.count} vertices${index ? `, ${index.count / 3} triangles` : ""}`);
    await doc.transform(prune({ keepAttributes: true }), dedup(), weld(), quantize({ quantizeColor: 8, quantizePosition: 13 }), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
    const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
    return io.writeBinary(doc);
}

