// The Warden, who can take the most wounds: a broad dwarf in blackened, battered plate, with a
// closed and horned helmet, a dark beard, a plated skirt, and a round shield. See README.md.
import { DwarfBody, GRIP, add, allRound, beardWeights, bodyWeights, clamp, cross, joint, lerp, mix, normalize, rgb, rigid, scale, seededRandom, skirtWeights, smoothstep, spline, spread, sub, surfaceFrom, wrap } from "./dwarf-body.mjs";

/* ---- what he is made of ------------------------------------------------------------------------- */

const RUST = rgb("#5a3522");
const MUD = rgb("#3a3026");
const SOOT = rgb("#15161a");
const BARE_STEEL = rgb("#d3d8de");

/** Soft patches between 0 and 1, about `size` apart. */
const patches = ([x, y, z], size) => 0.5 + 0.5 * Math.sin(x / size + 1.7 * Math.sin((y - z) / size)) * Math.sin((y + 0.6 * z) / size + 1.1 * Math.sin((x + z) / size));
/** Old, neglected gear: `colour` with soot in some places and `rust` in others, or another `stain`. */
const battered = (colour, rust = 0.5, stain = RUST) => (p) => {
    const sooty = mix(colour, SOOT, 0.7 * smoothstep(0.35, 0.9, patches(p, 0.07)));
    return mix(sooty, stain, rust * smoothstep(0.6, 0.95, patches([p[1], p[2], p[0]], 0.045)));
};
/** The bare metal of an edge that has been struck and rubbed, more in some places than in others. */
const chipped = (colour) => (p) => scale(mix(colour, RUST, 0.35 * patches(p, 0.03)), 0.45 + 0.65 * patches([p[2], p[0], p[1]], 0.021));

const STEEL = { kind: "steel", colour: battered(rgb("#788089")) };
const DARK_STEEL = { kind: "steel", colour: battered(rgb("#5f6670")) };
const EDGE = chipped(BARE_STEEL);
const BRASS = { kind: "steel", colour: battered(rgb("#94723a"), 0.35) };
const MAIL = { kind: "mail", colour: battered(rgb("#868b91"), 0.6) };
const CLOTH = { kind: "cloth", colour: battered(rgb("#48515f"), 0.7, MUD) };
const LEATHER = { kind: "leather", colour: battered(rgb("#5c412f"), 0) };
const SOLE = { kind: "leather", colour: rgb("#1f1813") };
/** His gloves. */
const BLACK_LEATHER = { kind: "leather", colour: battered(rgb("#3f4146"), 0) };
const HAIR = { kind: "hair", colour: rgb("#2c211d") };
const HAIR_LIGHT = { kind: "hair", colour: rgb("#4b3a32") };
/** Grown dark, and worn pale at the tip. */
const HORN = { kind: "wood", colour: (p) => mix(rgb("#5b5046"), rgb("#aea28f"), smoothstep(1.64, 1.82, p[1])) };
const WOOD = { kind: "wood", colour: rgb("#4a3627") };
const DARKNESS = { kind: "leather", colour: rgb("#050505") };

/* ---- armour ------------------------------------------------------------------------------------- */

/** The point at `angle` (0 is his front, growing to his left) of a body part `wide` to each side, `front` deep in front and `back` behind. */
function around(angle, y, wide, front, back) {
    const [s, c] = [Math.sin(angle), Math.cos(angle)];
    const r = (Math.abs(s / wide) ** 2.3 + Math.abs(c / (c > 0 ? front : back)) ** 2.3) ** (-1 / 2.3);
    return [s * r, y, c * r];
}

/**
 * Bands of plate all round him that overlap like roof tiles, much cheaper than a plate each: from
 * the top down, each with the points of its `top` and `low` edge. The lower edge is worn bare
 * (or `rim`), and the next band starts in its shadow.
 */
function bandsOf(dwarf, bands, paint, options) {
    const rows = bands.flatMap(({ top, low, rim = EDGE }) => [
        { row: top, colour: (p) => scale(paint.colour(p), 0.55) },
        // the wear is narrow: most of the band keeps its colour
        { row: top.map((p, i) => mix(p, low[i], 0.8)), colour: paint.colour },
        { row: low, colour: rim },
    ]);
    const width = rows[0].row.length;
    const points = rows.flatMap(({ row, colour }) => row.map((p) => ({ p, colour: colour(p), kind: paint.kind })));
    const faces = [];
    for (let r = 0; r < rows.length - 1; r++)
        for (let c = 0; c < width; c++) {
            const [a, b] = [r * width + c, r * width + ((c + 1) % width)];
            faces.push([a, a + width, b], [b, a + width, b + width]);
        }
    dwarf.add(points, faces, { both: false, crease: 0.55, ...options });
}

/** The bones that move the armour of his trunk: stiff at the arms, which the skin under it is not. */
const trunkWeights = (p) => bodyWeights([0, Math.max(0.57, p[1]), p[2]]);

/** His armour from the neck to the belt: height, half width, depth in front and behind. */
const GIRTH = [[1.215, 0.165, 0.145, 0.17], [1.1, 0.29, 0.23, 0.24], [0.97, 0.325, 0.282, 0.268], [0.83, 0.33, 0.29, 0.258], [0.745, 0.342, 0.304, 0.25], [0.655, 0.342, 0.302, 0.245], [0.56, 0.342, 0.3, 0.244]];
/** The point at `angle` and height `y` of that armour, `lift` above it. */
function onTrunk(angle, y, lift = 0) {
    const i = clamp(GIRTH.findIndex(([low]) => low <= y), 1, GIRTH.length - 1);
    const [a, b] = [GIRTH[i - 1], GIRTH[i]];
    const t = clamp((a[0] - y) / (a[0] - b[0]));
    const [wide, front, back] = [1, 2, 3].map((k) => lerp(a[k], b[k], t) + lift);
    return around(angle, y, wide, front, back);
}

/**
 * A claw's mark in steel or wood: a dark groove with bright lips through `path`, points on a
 * surface that faces `out`. It lies on the surface; at this size nobody sees that it is not cut.
 */
function addGash(sculpture, path, half, out, options) {
    const last = path.length - 1;
    const rows = [-1, 0, 1].map((side) =>
        path.map((p, i) => {
            const along = normalize(sub(path[Math.min(last, i + 1)], path[Math.max(0, i - 1)]));
            const width = side * half * Math.sin((Math.PI * (i + 0.15)) / (last + 0.3));
            return { p: add(p, scale(cross(out, along), width)), colour: side ? EDGE(p) : rgb("#0b0a0a"), kind: "leather" };
        }),
    );
    const count = path.length;
    const faces = [0, 1].flatMap((r) => path.slice(1).flatMap((_, c) => [[r * count + c, r * count + c + 1, (r + 1) * count + c], [r * count + c + 1, (r + 1) * count + c + 1, (r + 1) * count + c]]));
    sculpture.add(rows.flat(), faces, { both: false, shadows: false, ...options });
}

function addCuirass(dwarf) {
    const angles = allRound(20);
    const row = (y, lift = 0) => angles.map((a) => onTrunk(a, y, lift));
    // the neck in its mail
    dwarf.sheet([angles.map((a) => around(a, 1.34, 0.115, 0.11, 0.12)), row(1.2)], MAIL, { closed: true, both: false, weights: (p) => bodyWeights([0, p[1], p[2]]) });
    bandsOf(dwarf, [{ top: row(1.215), low: row(1.09, 0.006) }], DARK_STEEL, { weights: trunkWeights });
    // one breastplate that stands well off the bands over his belly
    const breast = [row(1.11, -0.008), row(0.97, 0.004), row(0.86, 0.012), row(0.83, 0.016), row(0.815, 0.004)];
    const tones = [(p) => scale(STEEL.colour(p), 0.6), STEEL.colour, STEEL.colour, chipped(rgb("#c39a52")), chipped(rgb("#8a6a34"))];
    const points = breast.flatMap((points, r) => points.map((p) => ({ p, colour: tones[r](p), kind: "steel" })));
    const width = angles.length;
    const faces = breast.slice(1).flatMap((_, r) => angles.flatMap((_, c) => [[r * width + c, (r + 1) * width + c, r * width + ((c + 1) % width)], [r * width + ((c + 1) % width), (r + 1) * width + c, (r + 1) * width + ((c + 1) % width)]]));
    dwarf.add(points, faces, { both: false, crease: 0.7, weights: trunkWeights });
    bandsOf(dwarf, [{ top: row(0.835, -0.012), low: row(0.74) }, { top: row(0.755, -0.012), low: row(0.65) }], DARK_STEEL, { weights: trunkWeights });

    /** A strap of leather through `path`, pairs of an angle and a height on his trunk. */
    const strap = (path, half, lift) => {
        const edges = [[-half, 0], [-half * 0.9, lift], [half * 0.9, lift], [half, 0]];
        dwarf.sheet(edges.map(([aside, out]) => path.map(([angle, y]) => onTrunk(angle, y + aside, out + 0.004))).reverse(), LEATHER, { both: false, weights: trunkWeights });
    };
    // from his right shoulder to his left hip
    strap(spread(0, 1, 7).map((t) => [lerp(-0.62, 0.95, t), lerp(1.12, 0.68, t)]), 0.034, 0.026);
    strap(spread(0, 1, 7).map((t) => [lerp(Math.PI - 0.95, Math.PI + 0.62, t), lerp(0.68, 1.12, t)]), 0.034, 0.028);
    const buckle = onTrunk(Math.PI - 0.12, 0.915, 0.036);
    dwarf.block(buckle, [0.05, 0.045, 0.01], BRASS, { both: false, right: [-Math.cos(0.12), 0, -Math.sin(0.12)], bevel: 0.012, weights: trunkWeights });

    // where the dragon caught him: on the breast beside his beard, and across his back
    for (const k of [0, 1, 2]) {
        const across = (from, to, high, low) => spread(0, 1, 4).map((t) => onTrunk(lerp(from, to, t), lerp(high, low, t) - 0.045 * k, 0.012));
        addGash(dwarf, across(-0.98, -0.56, 1.0, 0.95), 0.008, [-0.7, 0, 0.7], { weights: trunkWeights });
        addGash(dwarf, across(Math.PI + 0.75, Math.PI + 0.25, 1.02, 0.93), 0.009, [-0.4, 0, -0.9], { weights: trunkWeights });
    }
    const belt = (y, lift) => row(y, lift);
    dwarf.sheet([belt(0.665, 0), belt(0.655, 0.022), belt(0.575, 0.03), belt(0.565, 0)], LEATHER, { closed: true, both: false, weights: trunkWeights });
    dwarf.block([0, 0.615, 0.333], [0.062, 0.05, 0.014], BRASS, { both: false, bevel: 0.012, rim: chipped(rgb("#d2ab62")), weights: trunkWeights });
    dwarf.rivets([0.45, 0.85, 1.25, 1.8, 2.3, 2.8].map((a) => ({ p: onTrunk(a, 0.615, 0.027), n: [Math.sin(a), 0, Math.cos(a)] })), 0.013, BRASS, { weights: trunkWeights });
}

function addArms(dwarf) {
    // only what comes out of the cuirass, in mail down to the gauntlets
    const inside = 0.2;
    dwarf.skin((p) => Math.max(dwarf.torso(p), inside - p[0]), { min: [0.18, 0.9, -0.2], max: [0.76, 1.3, 0.2], cell: 0.013, triangles: 170, paint: () => MAIL, both: true });
    dwarf.addPauldrons({ paint: STEEL, rim: EDGE, size: [0.157, 0.205, 0.22], centre: [0.258, 1.095, 0], spreadOut: 1.65, thickness: 0.026, columns: 9, crease: 0.75 });
    const [elbow, wrist] = [joint["lowerarm.l"], joint["wrist.l"]];
    const cuff = { angles: allRound(10), zero: [0, 1, 0] };
    dwarf.plate(wrap(dwarf.torso, elbow, wrist, { ...cuff, rows: [0.05, 0.35, 0.62], lift: (r) => lerp(0.034, 0.016, r) }), STEEL, { closed: true, rim: EDGE });
    dwarf.plate(wrap(dwarf.torso, elbow, wrist, { ...cuff, rows: [0.58, 0.97], lift: (r) => lerp(0.012, 0.024, r) }), DARK_STEEL, { closed: true, rim: EDGE });
    dwarf.addHands({ paint: BLACK_LEATHER, triangles: 190 });
    // a plate over the back of each hand
    const [x, y] = GRIP;
    dwarf.plate([-0.082, 0, 0.082].map((z) => [[-0.13, 0.115], [-0.06, 0.126], [0.012, 0.106], [0.055, 0.07]].map(([ahead, up]) => [x + ahead, y + up - 14 * z * z * 0.35, z])), DARK_STEEL, { rim: EDGE, thickness: 0.02, facingFrom: [x - 0.05, y, 0], crease: 0.7, weights: rigid("hand.l") });
}

function addSkirts(dwarf) {
    const [top, hem] = [0.6, 0.285];
    const columns = 24;
    const mail = dwarf.addSkirt({ top, hem, columns, paint: MAIL, folds: 0.006, torn: 0.03, flare: 0.1, lift: 0.02 });
    /** The point on the skirt at `column`, which may lie between two, and height `y`, `lift` above it. */
    const on = (column, y, lift) => {
        const at = clamp((top - y) / (top - hem)) * (mail.length - 1);
        const r = Math.min(mail.length - 2, Math.floor(at));
        const c = Math.floor(column);
        const [a, b] = [c, c + 1].map((c) => mix(mail[r][(c + columns) % columns], mail[r + 1][(c + columns) % columns], at - r));
        const p = mix(a, b, column - c);
        return add([p[0], y, p[2]], scale(normalize([p[0], 0, p[2]]), lift));
    };
    const weights = skirtWeights(top, hem);
    // two rows of loose plates with a ridge down the middle, each hanging over the gap between two of the next
    for (const [i, [from, to, lift]] of [[0.492, 0.375, 0.013], [0.6, 0.472, 0.03]].entries())
        for (let first = i; first < columns; first += 2) {
            // none in front and behind, where the tabard hangs
            if (Math.min(first % 12, 12 - (first % 12)) < 2) continue;
            const [left, middle, right] = [-0.94, 0, 0.94];
            const rows = [[from, 0, (p) => scale(STEEL.colour(p), 0.45)], [lerp(from, to, 0.84), lift * 0.9, STEEL.colour], [to, lift, EDGE]].map(([y, out, colour], r) =>
                [left, middle, right].map((aside) => {
                    const p = on(first + aside, y - (r && !aside ? 0.018 : 0), out + (aside ? 0.002 : 0.012));
                    return { p, colour: colour(p), kind: "steel" };
                }),
            );
            dwarf.add(rows.flat(), [0, 1, 3, 4].flatMap((k) => [[k, k + 3, k + 1], [k + 1, k + 3, k + 4]]), { both: false, crease: 0.2, weights });
        }
    // a long tabard under the belt, in front and behind
    for (const [middle, half] of [[0, 0.42], [Math.PI, 0.42]]) dwarf.addSkirt({ top, hem: 0.235, from: middle - half, to: middle + half, columns: 6, rows: 4, paint: CLOTH, folds: 0.008, torn: 0.07, flare: 0.135, lift: 0.026, seed: 4 + middle });
}

function addLegs(dwarf) {
    dwarf.addLegs({ paint: () => CLOTH, top: 0.35, triangles: 180 });
    dwarf.addBoots({ paint: BLACK_LEATHER, sole: SOLE, triangles: 170 });
    // greaves over the shins, and two plates over each foot
    const shin = joint["lowerleg.l"];
    const greave = [[0.275, 0.12], [0.2, 0.108], [0.135, 0.113]].map(([y, r]) => spread(-1.05, 1.05, 5).map((a) => [shin[0] + Math.sin(a + 0.16) * r, y, Math.cos(a + 0.16) * r - 0.005]));
    dwarf.plate(greave, STEEL, { rim: EDGE, crease: 0.7, weights: rigid("lowerleg.l") });
    const ahead = [Math.sin(0.16), 0, Math.cos(0.16)];
    const aside = [ahead[2], 0, -ahead[0]];
    const across = spread(-0.95, 0.95, 5);
    /** A point on his boot `forward` of the ankle, round the foot by `turn` from its upper side. */
    const onFoot = (forward, turn, lift) => surfaceFrom(dwarf.boot, add([shin[0], 0.055, -0.02], scale(ahead, forward)), add(scale(aside, Math.sin(turn)), [0, Math.cos(turn), 0]), lift);
    const plates = [[0.115, 0.014], [0.185, 0.014], [0.18, 0.024], [0.255, 0.012]].map(([forward, lift]) => across.map((turn) => onFoot(forward, turn, lift)));
    const toned = plates.flatMap((row, r) => row.map((p) => ({ p, colour: r % 2 ? EDGE(p) : scale(STEEL.colour(p), 0.7), kind: "steel" })));
    const quads = plates.slice(1).flatMap((_, r) => across.slice(1).flatMap((_, c) => [[r * 5 + c, (r + 1) * 5 + c, r * 5 + c + 1], [r * 5 + c + 1, (r + 1) * 5 + c, (r + 1) * 5 + c + 1]]));
    dwarf.add(toned, quads, { crease: 0.6 , weights: (p) => (p[2] > 0.1 ? rigid("toes.l") : rigid("foot.l")) });
}

/* ---- the helmet --------------------------------------------------------------------------------- */

const onHead = { weights: rigid("head") };

function addHelmet(dwarf) {
    // twelve sides, so its facets catch the light one by one; one of them faces ahead
    const angles = allRound(12).map((a) => a + Math.PI / 12);
    const row = (y, wide, front, back, dip = 0) =>
        angles.map((a) => {
            const p = around(a, y, wide, front, back);
            return [p[0], p[1] - dip * Math.max(0, Math.cos(a)) ** 3, p[2]];
        });
    // what the slits look into
    dwarf.sheet([row(1.54, 0.165, 0.17, 0.17), row(1.27, 0.165, 0.18, 0.17)], DARKNESS, { closed: true, both: false, shadows: false, ...onHead });
    dwarf.plate([row(1.735, 0.05, 0.05, 0.06), row(1.7, 0.125, 0.125, 0.135), row(1.62, 0.178, 0.185, 0.19), row(1.5, 0.198, 0.21, 0.21)], STEEL, { closed: true, both: false, rim: EDGE, crease: 0.4, ...onHead });
    // the brow: a heavy band that comes down to the nose, so he glowers
    dwarf.plate([row(1.555, 0.206, 0.218, 0.218, 0.012), row(1.485, 0.216, 0.234, 0.226, 0.03)], DARK_STEEL, { closed: true, both: false, rim: chipped(rgb("#c39a52")), thickness: 0.02, crease: 0.4, ...onHead });
    // neck and ears
    const behind = spread(1.02, 2 * Math.PI - 1.02, 9);
    const guard = (y, wide, front, back) => behind.map((a) => around(a, y, wide, front, back));
    dwarf.plate([guard(1.5, 0.2, 0.21, 0.212), guard(1.36, 0.208, 0.215, 0.222), guard(1.25, 0.25, 0.25, 0.27)], STEEL, { both: false, rim: EDGE, crease: 0.4, ...onHead });
    // cheeks: their upper edge is the lower one of the slits
    const cheek = [0.05, 0.42, 0.8, 1.15];
    const rows = [[1.412, 0.208, 0.226], [1.35, 0.214, 0.244], [1.262, 0.208, 0.25]].map(([y, wide, front], r) =>
        cheek.map((a, c) => around(a, y + (r === 0 ? 0.012 * c : r === 2 ? -0.012 + 0.018 * Math.abs(c - 1) : 0), wide, front + (c === 0 ? 0.012 : 0), 0.2)),
    );
    dwarf.plate(rows, STEEL, { rim: EDGE, thickness: 0.03, crease: 0.4, facingFrom: [0, 1.35, 0], ...onHead });
    // nose guard and the ridge over the crown
    const ridge = [[1.33, 0.268], [1.36, 0.285], [1.5, 0.255], [1.63, 0.215], [1.72, 0.14], [1.765, 0.03], [1.755, -0.07], [1.69, -0.17], [1.56, -0.228], [1.5, -0.232]];
    dwarf.slab([...ridge.map(([y, z]) => [1.33 + (y - 1.33) * 0.9, z * 0.84]), ...ridge.reverse()].map(([y, z]) => [-z, y]), 0.02, DARK_STEEL, { right: [0, 0, -1], both: false, rim: (p) => scale(EDGE(p), 0.45), bevel: 0.012, ...onHead });
    // two short thick horns
    const horn = spline([[0.16, 1.55, 0.02], [0.25, 1.565, 0.025], [0.322, 1.63, 0.035], [0.342, 1.72, 0.045], [0.318, 1.815, 0.06]], 2);
    dwarf.tube(horn, (t) => 0.07 * (1 - t ** 1.6) + 0.004, HORN, { sides: 8, crease: 1.2, up: [0, 0, 1], ...onHead });
    dwarf.tube([[0.18, 1.553, 0.02], [0.23, 1.562, 0.022]], () => 0.08, BRASS, { sides: 8, blunt: true, ...onHead });
}

/* ---- his things --------------------------------------------------------------------------------- */

function buildAxe(axe) {
    const single = { both: false };
    axe.tube([[0, -0.18, 0], [0, 0.1, 0], [0, 0.4, 0], [0, 0.64, 0]], () => 0.025, WOOD, { ...single, blunt: true, up: [0, 0, 1] });
    axe.tube([[0, -0.05, 0], [0, 0.1, 0]], () => 0.031, LEATHER, { ...single, blunt: true, up: [0, 0, 1] });
    axe.tube([[0, -0.15, 0], [0, -0.2, 0]], () => 0.036, STEEL, { ...single, blunt: true, up: [0, 0, 1] });
    const head = [[0.05, 0.44], [0.13, 0.485], [0.13, 0.555], [0.05, 0.59], [-0.06, 0.585], [-0.17, 0.655, 0.3], [-0.27, 0.7, 0], [-0.295, 0.53, 0], [-0.27, 0.36, 0], [-0.21, 0.265, 0], [-0.165, 0.39, 0.4], [-0.06, 0.44]];
    axe.slab(head, 0.036, DARK_STEEL, { ...single, rim: EDGE, bevel: 0.03 });
}

function buildShield(shield) {
    const single = { both: false };
    const [radius, inner] = [0.3, 0.262];
    const random = seededRandom(5);
    /** How far its front stands out at `x`. */
    const bulge = (x) => 0.05 * (1 - (x / inner) ** 2);
    // painted boards over a dark back
    const count = 5;
    const wide = (inner * 2) / count;
    for (let i = 0; i < count; i++) {
        const [left, right] = [-inner + i * wide + 0.004, -inner + (i + 1) * wide - 0.004];
        const tone = 0.7 + 0.5 * random();
        const colour = (p) => mix(scale(rgb("#4e6079"), tone), scale(rgb("#6b503a"), tone), smoothstep(0.5, 0.8, patches(p, 0.055)));
        const rows = [1, 0.4, -0.4, -1].map((k) => [left, (left + right) / 2, right].map((x) => [x, k * Math.sqrt(Math.max(0, inner ** 2 - x ** 2)), bulge(x)]));
        shield.sheet(rows, { kind: "wood", colour }, single);
    }
    const back = allRound(14).map((a) => [Math.sin(a) * inner, Math.cos(a) * inner, -0.012]);
    shield.add([[0, 0, 0.02], ...back].map((p) => ({ p, colour: rgb("#5a4533"), kind: "wood" })), back.map((_, k) => [0, 1 + ((k + 1) % 14), 1 + k]), single);
    // an iron rim
    const round = allRound(20);
    const ring = (r, z) => round.map((a) => [Math.sin(a) * r, Math.cos(a) * r, z]);
    const hoop = [[inner - 0.022, 0.028, 0.8], [inner - 0.012, 0.042, 1.2], [radius - 0.006, 0.03, 1.5], [radius, 0.005, 1], [inner - 0.02, -0.022, 0.4]];
    const points = hoop.flatMap(([r, z, tone], k) => ring(r, z).map((p) => ({ p, colour: scale(k === 2 ? EDGE(p) : STEEL.colour(p), tone), kind: "steel" })));
    const faces = [];
    for (let k = 0; k < hoop.length - 1; k++)
        for (let c = 0; c < round.length; c++) {
            const [a, b] = [k * round.length + c, k * round.length + ((c + 1) % round.length)];
            faces.push([a, b, a + round.length], [b, b + round.length, a + round.length]);
        }
    shield.add(points, faces, { ...single, crease: 0.5 });
    // straps, boss, nails
    for (const side of [1, -1]) {
        const half = 0.026;
        const upright = [inner, 0.06].map((y) => [-half, half].map((x) => [x, y * side, bulge(0) + 0.016]));
        const level = [half, -half].map((y) => [inner, 0.17, 0.06].map((x) => [x * side, y, bulge(x) + 0.016]));
        for (const rows of [upright, level]) shield.plate(rows, DARK_STEEL, { ...single, rim: EDGE, thickness: 0.02, facingFrom: [0, 0, -1] });
    }
    for (const [k, y] of [0.17, 0.115].entries()) addGash(shield, spread(-0.2, -0.045, 3).map((x) => [x + 0.03 * k, y + 0.35 * (x + 0.1), bulge(x + 0.03 * k) + 0.004]), 0.009, [0, 0, 1]);
    const dome = [[0.095, 0.066], [0.088, 0.082], [0.06, 0.112], [0.022, 0.128]].map(([r, z]) => allRound(10).map((a) => [Math.sin(a) * r, Math.cos(a) * r, z]));
    shield.plate(dome, STEEL, { ...single, closed: true, rim: EDGE, thickness: 0.01, facingFrom: [0, 0, 0] });
    shield.rivets(allRound(8).map((a) => ({ p: [Math.sin(a + 0.39) * (radius - 0.022), Math.cos(a + 0.39) * (radius - 0.022), 0.036], n: [0, 0, 1] })), 0.012, BRASS, single);
    // what he holds it by
    shield.tube([[0, 0, 0.06], [0, 0, -0.24]], () => 0.026, WOOD, { ...single, blunt: true });
}

export default function warden() {
    const dwarf = new DwarfBody({ bulk: 1.15 });
    addCuirass(dwarf);
    addArms(dwarf);
    addSkirts(dwarf);
    addLegs(dwarf);
    addHelmet(dwarf);
    dwarf.addBeard({ paint: HAIR, tones: [HAIR, HAIR, HAIR_LIGHT], end: 0.68, lift: 0.055, width: 1.12, triangles: 230, locks: 8, moustache: false, brows: false });
    // a braid on each side of it, held by brass
    const beside = [[0.125, 1.19], [0.135, 1.08], [0.115, 0.95]].map(([x, y]) => surfaceFrom(dwarf.beard, [x * 0.8, y, 0.15], [0.3, 0, 1], 0.016));
    dwarf.braid(beside, 0.03, HAIR_LIGHT, { tie: BRASS, weights: beardWeights });
    dwarf.addDirt({ strength: 0.7 });
    dwarf.addWeapon("1H_Axe", buildAxe);
    dwarf.addWeapon("Barbarian_Round_Shield", buildShield);
    return dwarf;
}
