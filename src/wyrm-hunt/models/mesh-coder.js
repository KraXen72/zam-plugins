// Writes and reads the meshes of the models (see pack-model.mjs and packed-model.js).
//
// A mesh takes about 20 bytes a triangle in the usual formats, compressed. Here every number is guessed
// from the part of the mesh that is known already, and only how far off the guess was is written
// (see number-coder.js): a triangle is nearly always the neighbour of one just before it, a new corner
// lies where the triangle beside it would lead, its normal follows from the triangles around it, and
// its colour and bones are much like its neighbours'. That takes a third less.
//
// The same code writes and reads (see NumberCoder). A mesh is
//   corners   the triangles' corners: three vertices each. The triangles keep their order, which suits the graphics card
//   place     the place of each vertex: vertices with the same position but another normal or colour share one
//   position  the positions, by place, three whole numbers each
//   normal, colour, joints, weights, uv   by vertex; a mesh may lack them
// Vertices and places are numbered in the order in which the corners first name them. Points have no corners.

import { PLACES } from "../number-coder.js";

/** The kinds of numbers there are, each a row of contexts: a number is written by what is known about the guess. */
let kinds = 0;
const kindsFor = (count) => (kinds += count) - count;
const FRESH = kindsFor(1);
const EDGE = kindsFor(12);
const THIRD = kindsFor(12);
const REFERENCE = kindsFor(1);
const SAME_VERTEX = kindsFor(4);
const VERTEX = kindsFor(1);
const POSITION = kindsFor(33);
const NORMAL = kindsFor(12);
const COLOUR = kindsFor(64);
const WEIGHT = kindsFor(24);
const OTHER_BONE = kindsFor(1);
const OTHER_WEIGHT = kindsFor(1);
const UV = kindsFor(2);
/** How many kinds a NumberCoder for meshes tells apart. */
export const MESH_KINDS = kinds;

/** How far back an edge may lie that a triangle joins, in open edges. */
const WINDOW = 32;

/** What the third corner of a triangle is: a new place, the end of the open edge on one side or the other, or any place. */
export const NEW = 0;
export const LEFT = 1;
export const RIGHT = 2;
export const ANY = 3;

/** A number's size in few steps, to tell apart what kind of guess it was. */
const sizeOf = (x, most) => Math.min(most, 32 - Math.clz32(x < 0 ? -x : x));

/**
 * The edges with a triangle on one side only, the newest last. The next triangle joins one of them. Edge i goes from place
 * from[i] to place to[i], as that triangle will have it, between the vertices fromVertex[i] and toVertex[i] of the one it has.
 */
export class OpenEdges {
    constructor() {
        this.from = [];
        this.to = [];
        this.fromVertex = [];
        this.toVertex = [];
    }

    get count() {
        return this.from.length;
    }

    get oldest() {
        return Math.max(0, this.count - WINDOW);
    }

    /** The newest open edge from place `from` to place `to`, where -1 is any place, or -1. `closed` is one that does not count any more. */
    find(from, to, closed = -1) {
        // once that one is gone, one more is near enough
        const oldest = this.oldest - (closed >= 0 && this.oldest > 0 ? 1 : 0);
        for (let i = this.count - 1; i >= oldest; i--) if (i !== closed && (from < 0 || this.from[i] === from) && (to < 0 || this.to[i] === to)) return i;
        return -1;
    }

    take(i) {
        for (const list of [this.from, this.to, this.fromVertex, this.toVertex]) {
            for (let k = i + 1; k < list.length; k++) list[k - 1] = list[k];
            list.pop();
        }
    }

    /** Adds the way back along the edge from place `a` to place `b` of a new triangle, or closes the edge if it was open. */
    join(a, b, vertexA, vertexB) {
        const other = this.find(a, b);
        if (other >= 0) return this.take(other);
        this.from.push(b);
        this.to.push(a);
        this.fromVertex.push(vertexB);
        this.toVertex.push(vertexA);
    }
}

/**
 * The triangles. A reader leaves out `next(t, open)`, which tells a writer how triangle t joins the others (see joinsOf in pack-model.mjs):
 *   edge      which open edge it joins, or -1
 *   third     what its corner across from that edge is: NEW, LEFT, RIGHT or ANY
 *   places    the places of its corners, starting with that edge, or -1 for one that is new
 *   vertices  its corners, -1 for a new vertex
 *
 * @returns {{ corners: Uint16Array, place: Uint16Array, placeCount: number }}
 */
function codeTriangles(coder, triangleCount, vertexCount, next) {
    const corners = new Uint16Array(triangleCount * 3);
    const place = new Uint16Array(vertexCount);
    const open = new OpenEdges();
    // the vertices of each place, as a chain from the newest on
    const newest = [];
    const older = new Int32Array(vertexCount);
    let placeCount = 0;
    let vertices = 0;
    let lastEdge = 0;
    let lastThird = 0;

    const flag = (kind, bit) => coder.bit(kind * PLACES, bit);
    const addVertex = (at) => {
        place[vertices] = at;
        older[vertices] = at < newest.length ? newest[at] : -1;
        newest[at] = vertices;
        return vertices++;
    };
    /** Which vertex of place `at` a corner is: `likely`, another of them or a new one. */
    const codeVertex = (at, likely, vertex, context) => {
        if (likely >= 0 && flag(SAME_VERTEX + context, vertex === likely ? 1 : 0)) return likely;
        // how many vertices of the place come before it, and 0 for a new one
        let steps = 0;
        if (vertex >= 0) for (let v = newest[at]; ; v = older[v]) if (v !== likely && ++steps && v === vertex) break;
        steps = coder.number(VERTEX, steps);
        if (!steps) return addVertex(at);
        for (let v = newest[at]; ; v = older[v]) if (v !== likely && --steps === 0) return v;
    };
    const codePlace = (at) => {
        const back = coder.number(REFERENCE, at >= 0 ? placeCount - at : 0);
        return back ? placeCount - back : placeCount++;
    };

    const at = [0, 0, 0];
    const vertex = [0, 0, 0];
    for (let t = 0; t < triangleCount; t++) {
        const known = next?.(t, open);
        const wanted = known?.vertices ?? [];
        if (flag(FRESH, known?.edge < 0 ? 1 : 0)) {
            for (let k = 0; k < 3; k++) {
                at[k] = codePlace(known?.places[k]);
                vertex[k] = at[k] < newest.length ? codeVertex(at[k], -1, wanted[k], 0) : addVertex(at[k]);
            }
            lastThird = 0;
        } else {
            const back = coder.number(EDGE + 4 * Math.min(2, lastEdge) + lastThird, known ? open.count - 1 - known.edge : 0);
            const edge = open.count - 1 - back;
            at[0] = open.from[edge];
            at[1] = open.to[edge];
            const likely0 = open.fromVertex[edge];
            const likely1 = open.toVertex[edge];
            open.take(edge);
            const left = open.find(at[1], -1);
            const right = open.find(-1, at[0]);
            const third = coder.number(THIRD + 4 * Math.min(2, back) + (left >= 0 ? 1 : 0) + (right >= 0 ? 2 : 0), known?.third);
            let likely2 = -1;
            if (third === LEFT) {
                at[2] = open.to[left];
                likely2 = open.toVertex[left];
            } else if (third === RIGHT) {
                at[2] = open.from[right];
                likely2 = open.fromVertex[right];
            } else at[2] = third === NEW ? placeCount++ : codePlace(known?.places[2]);
            vertex[0] = codeVertex(at[0], likely0, wanted[0], 0);
            vertex[1] = codeVertex(at[1], likely1, wanted[1], vertex[0] === likely0 ? 1 : 2);
            vertex[2] = at[2] < newest.length ? codeVertex(at[2], likely2, wanted[2], 3) : addVertex(at[2]);
            lastEdge = back;
            lastThird = third;
        }
        for (let k = 0; k < 3; k++) open.join(at[k], at[(k + 1) % 3], vertex[k], vertex[(k + 1) % 3]);
        corners.set(vertex, t * 3);
    }
    return { corners, place, placeCount };
}

/** For each of `count` things, the triangle corners that name it: those of thing i are at list[start[i]] to list[start[i + 1] - 1]. */
function cornersOf(names, count) {
    const start = new Uint32Array(count + 1);
    for (const name of names) start[name + 1]++;
    for (let i = 0; i < count; i++) start[i + 1] += start[i];
    const at = start.slice();
    const list = new Uint32Array(names.length);
    for (let corner = 0; corner < names.length; corner++) list[at[names[corner]]++] = corner;
    return { start, list };
}

const nextCorner = (corner) => (corner % 3 === 2 ? corner - 2 : corner + 1);

/** For each corner, the place across the edge from it in a triangle on the other side, or -1. */
function placesAcross(names, { start, list }) {
    const across = new Int32Array(names.length).fill(-1);
    for (let corner = 0; corner < names.length; corner++) {
        const a = names[nextCorner(corner)];
        const b = names[nextCorner(nextCorner(corner))];
        // the other triangle has the edge the other way round, from b to a
        for (let k = start[a]; k < start[a + 1]; k++) {
            const other = nextCorner(list[k]);
            if (names[nextCorner(other)] !== b) continue;
            across[corner] = names[other];
            break;
        }
    }
    return across;
}

/**
 * The positions, by place, each guessed from the triangles beside it: the middle of the edge they share, and on from
 * there `reach` times as far as the triangle beyond that edge reaches to the other side.
 */
function codePositions(coder, names, count, reach, position) {
    const out = new Int32Array(count * 3);
    const byPlace = cornersOf(names, count);
    const { start, list } = byPlace;
    const across = placesAcross(names, byPlace);
    const guess = [0, 0, 0];
    // how far apart lies what it is guessed from: the guess is about that good
    const spread = [0, 0, 0];
    for (let i = 0; i < count; i++) {
        guess.fill(0);
        spread.fill(0);
        let whole = 0;
        let near = 0;
        for (let k = start[i]; k < start[i + 1]; k++) {
            const a = names[nextCorner(list[k])];
            const b = names[nextCorner(nextCorner(list[k]))];
            const beyond = across[list[k]];
            if (a >= i || b >= i || beyond < 0 || beyond >= i) continue;
            whole++;
            for (let c = 0; c < 3; c++) {
                const middle = (out[a * 3 + c] + out[b * 3 + c]) / 2;
                const reached = middle - out[beyond * 3 + c];
                guess[c] += middle + reach * reached;
                spread[c] += Math.abs(out[a * 3 + c] - out[b * 3 + c]) + Math.abs(reached);
            }
        }
        // no such triangle: the middle of its neighbours, or else the place before it
        for (let k = start[i]; !whole && k < start[i + 1]; k++) {
            for (let other = nextCorner(list[k]); other !== list[k]; other = nextCorner(other)) {
                if (names[other] >= i) continue;
                near++;
                for (let c = 0; c < 3; c++) {
                    guess[c] += out[names[other] * 3 + c];
                    spread[c] = Math.max(spread[c], Math.abs(out[names[other] * 3 + c] - guess[c] / near));
                }
            }
        }
        const from = whole || near;
        for (let c = 0; c < 3; c++) {
            const middle = from ? Math.round(guess[c] / from) : i ? out[i * 3 - 3 + c] : 0;
            const context = from ? 1 + (whole ? 16 : 0) + sizeOf(whole ? spread[c] / whole : 2 * spread[c], 15) : 0;
            out[i * 3 + c] = middle + coder.signed(POSITION + context, position ? position[i * 3 + c] - middle : 0);
        }
    }
    return out;
}

/** A normal as two whole numbers from -127 to 127: where it lies on an octahedron, opened out flat. */
export function flatten(x, y, z) {
    const scale = 127 / (Math.abs(x) + Math.abs(y) + Math.abs(z) || 1);
    const u = x * scale;
    const v = y * scale;
    if (z >= 0) return [Math.round(u), Math.round(v)];
    return [Math.round((127 - Math.abs(v)) * (u < 0 ? -1 : 1)), Math.round((127 - Math.abs(u)) * (v < 0 ? -1 : 1))];
}

/** The normals, by vertex and flattened, each guessed from the triangles that meet there. */
function codeNormals(coder, corners, place, position, normal) {
    const count = place.length;
    const sums = new Float64Array(count * 3);
    for (let t = 0; t < corners.length; t += 3) {
        const a = place[corners[t]] * 3;
        const b = place[corners[t + 1]] * 3;
        const c = place[corners[t + 2]] * 3;
        const ux = position[b] - position[a];
        const uy = position[b + 1] - position[a + 1];
        const uz = position[b + 2] - position[a + 2];
        const vx = position[c] - position[a];
        const vy = position[c + 1] - position[a + 1];
        const vz = position[c + 2] - position[a + 2];
        // as long as the triangle is large
        const x = uy * vz - uz * vy;
        const y = uz * vx - ux * vz;
        const z = ux * vy - uy * vx;
        for (let k = 0; k < 3; k++) {
            const at = corners[t + k] * 3;
            sums[at] += x;
            sums[at + 1] += y;
            sums[at + 2] += z;
        }
    }
    const out = new Int8Array(count * 2);
    let last = 0;
    for (let v = 0; v < count; v++) {
        const guess = flatten(sums[v * 3], sums[v * 3 + 1], sums[v * 3 + 2]);
        let off = 0;
        for (let c = 0; c < 2; c++) {
            const context = Math.min(5, c ? sizeOf(off, 3) + (last > 2 ? 2 : 0) : last);
            const by = coder.signed(NORMAL + 2 * context + c, normal ? normal[v * 2 + c] - guess[c] : 0);
            out[v * 2 + c] = guess[c] + by;
            off = c ? off + Math.abs(by) : by;
        }
        last = sizeOf(Math.abs(off), 5);
    }
    return out;
}

/** The most neighbours that a vertex is guessed from. */
const MOST_NEAR = 6;

/** Calls `use(v, near, count, isTwin)` for each vertex: `near` holds `count` known ones to guess it from, another one at the same place or else its neighbours. */
function withNeighbours(corners, place, use) {
    const count = place.length;
    const { start, list } = cornersOf(corners, count);
    const first = new Int32Array(count).fill(-1);
    const near = new Int32Array(MOST_NEAR);
    for (let v = 0; v < count; v++) {
        const twin = first[place[v]];
        if (twin >= 0) {
            near[0] = twin;
            use(v, near, 1, true);
            continue;
        }
        first[place[v]] = v;
        let found = 0;
        for (let k = start[v]; k < start[v + 1]; k++) {
            for (let other = nextCorner(list[k]); other !== list[k] && found < MOST_NEAR; other = nextCorner(other)) {
                const u = corners[other];
                let isNew = u < v;
                for (let i = 0; i < found; i++) if (near[i] === u) isNew = false;
                if (isNew) near[found++] = u;
            }
        }
        // the next best thing: the vertex before
        if (!found && v) near[found++] = v - 1;
        use(v, near, found, false);
    }
}

/** The channels of a colour in the order in which they are written: in a painted one the alpha first, which says what kind of thing is there. */
const PAINTED = [3, 0, 1, 2];
const PLAIN = [0, 1, 2, 3];

/**
 * The colours. In a `painted` mesh red, green and blue are one colour in more or less shade: green is as much
 * lighter or darker than the neighbours' as red is, and blue as green is. Otherwise the four channels say things of their own.
 */
function codeColours(coder, corners, place, painted, colour) {
    const out = new Uint8Array(place.length * 4);
    const order = painted ? PAINTED : PLAIN;
    withNeighbours(corners, place, (v, near, found, isTwin) => {
        let off = 0;
        for (let step = 0; step < 4; step++) {
            const c = order[step];
            let sum = 0;
            let before = 0;
            let alike = 0;
            let least = 255;
            let most = 0;
            for (let k = 0; k < found; k++) {
                const at = near[k] * 4;
                // only what is of the same kind has a like colour; what kind it is follows from the nearest
                if (painted && (step ? out[at + 3] !== out[v * 4 + 3] : k > 0)) continue;
                const x = out[at + c];
                sum += x;
                before += step ? out[at + order[step - 1]] : 0;
                alike++;
                least = Math.min(least, x);
                most = Math.max(most, x);
            }
            let guess = alike ? sum / alike : 0;
            if (painted && step > 1 && before) guess = (sum * out[v * 4 + c - 1]) / before;
            guess = Math.min(255, Math.round(guess));
            const spread = alike > 1 ? sizeOf(most - least, 4) : 5;
            const isFirst = step === 0 || (painted && step === 1);
            const context = painted && !step ? 0 : (isTwin ? 8 : 0) + (isFirst ? spread : 1 + sizeOf(off, 3) + (spread > 2 ? 3 : 0));
            const by = coder.signed(COLOUR + 4 * context + c, colour ? colour[v * 4 + c] - guess : 0);
            out[v * 4 + c] = guess + by;
            if (!painted || step) off = by;
        }
    });
    return out;
}

/** The bones that move each vertex, the strongest first, and how strongly, of 255 together. A vertex is guessed to follow its neighbours. */
function codeWeights(coder, corners, place, joints, weights) {
    const outJoints = new Uint8Array(place.length * 4);
    const outWeights = new Uint8Array(place.length * 4);
    const share = new Float64Array(256);
    /** Where bone `bone` stands among those of vertex v that is to be written, or -1. */
    const slotOf = (v, bone) => {
        for (let i = v * 4; i < v * 4 + 4; i++) if (weights[i] && joints[i] === bone) return i;
        return -1;
    };
    withNeighbours(corners, place, (v, near, found, isTwin) => {
        const likely = [];
        for (let k = 0; k < found; k++)
            for (let i = near[k] * 4; i < near[k] * 4 + 4 && outWeights[i]; i++) {
                if (!share[outJoints[i]]) likely.push(outJoints[i]);
                share[outJoints[i]] += outWeights[i] / found;
            }
        likely.sort((a, b) => share[b] - share[a] || a - b);

        const mine = [];
        let left = 255;
        for (let k = 0; k < likely.length && left; k++) {
            const guess = Math.min(left, Math.round(share[likely[k]]));
            const context = isTwin ? 0 : 1 + sizeOf(Math.min(guess, 255 - guess), 6);
            const slot = weights ? slotOf(v, likely[k]) : -1;
            const weight = guess + coder.signed(WEIGHT + 3 * context + Math.min(2, k), weights ? (slot < 0 ? 0 : weights[slot]) - guess : 0);
            if (weight) mine.push([likely[k], weight]);
            left -= weight;
        }
        // bones that move none of the neighbours
        for (let i = v * 4; left; i++) {
            if (weights) while (mine.some(([bone]) => bone === joints[i])) i++;
            const bone = coder.number(OTHER_BONE, weights ? joints[i] : 0);
            const weight = left - coder.number(OTHER_WEIGHT, weights ? left - weights[i] : 0);
            mine.push([bone, weight]);
            left -= weight;
        }
        for (const bone of likely) share[bone] = 0;
        mine.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
        mine.forEach(([bone, weight], i) => {
            outJoints[v * 4 + i] = bone;
            outWeights[v * 4 + i] = weight;
        });
    });
    return { joints: outJoints, weights: outWeights };
}

/** The places in a picture, two whole numbers each. */
function codeUv(coder, corners, place, uv) {
    const out = new Uint16Array(place.length * 2);
    withNeighbours(corners, place, (v, near, found) => {
        for (let c = 0; c < 2; c++) {
            let sum = 0;
            for (let k = 0; k < found; k++) sum += out[near[k] * 2 + c];
            const guess = found ? Math.round(sum / found) : 0;
            out[v * 2 + c] = guess + coder.signed(UV + c, uv ? uv[v * 2 + c] - guess : 0);
        }
    });
    return out;
}

/**
 * Writes or reads a mesh. `about` is what a reader has to know before:
 *   triangles, vertices   how many there are
 *   parts                 which of normal, colour, weights and uv it has
 *   reach                 see codePositions
 *   painted               see codeColours
 * A writer also gives the `mesh` and `next` (see codeTriangles); its vertices and places must have the numbers they get here.
 */
export function codeMesh(coder, about, mesh, next) {
    const { triangles, vertices, parts, reach, painted } = about;
    let corners = new Uint16Array(0);
    let place = Uint16Array.from({ length: vertices }, (_, v) => v);
    let placeCount = vertices;
    if (triangles) ({ corners, place, placeCount } = codeTriangles(coder, triangles, vertices, next));
    const position = codePositions(coder, corners.map((v) => place[v]), placeCount, reach, mesh?.position);
    const out = { corners, place, position };
    if (parts.includes("normal")) out.normal = codeNormals(coder, corners, place, position, mesh?.normal);
    if (parts.includes("colour")) out.colour = codeColours(coder, corners, place, painted, mesh?.colour);
    if (parts.includes("weights")) Object.assign(out, codeWeights(coder, corners, place, mesh?.joints, mesh?.weights));
    if (parts.includes("uv")) out.uv = codeUv(coder, corners, place, mesh?.uv);
    return out;
}
