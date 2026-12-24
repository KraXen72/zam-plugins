// The Warden, who can take the most wounds: a broad dwarf in blackened, battered plate, with a
// closed and horned helmet, a dark beard, a plated skirt, and a round shield. See README.md.
import { DwarfBody, GRIP, add, allRound, beardWeights, bodyWeights, clamp, cone, cross, joint, lerp, mix, normalize, rgb, rigid, scale, seededRandom, skirtWeights, smoothstep, spline, spread, sub, surfaceFrom, wrap } from "./dwarf-body.mjs";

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
/** An edge that has been struck and rubbed: bare metal in short chips, and between them as dark as `worn`. */
const chipped = (colour, worn = rgb("#4a4f57")) => (p) => mix(mix(worn, RUST, 0.5 * patches(p, 0.03)), colour, smoothstep(0.34, 0.66, patches([p[2], p[0], p[1]], 0.021)));
/** Dull light on what faces up, where hands and weather have rubbed the soot off. */
const rubbed = (paint) => ({ ...paint, colour: (p, n) => scale(paint.colour(p), n ? 0.85 + 0.6 * Math.max(0, n[1]) : 1) });

const STEEL = rubbed({ kind: "steel", colour: battered(rgb("#808892")) });
const DARK_STEEL = { kind: "steel", colour: battered(rgb("#5b616a")) };
const EDGE = chipped(BARE_STEEL);
const BRASS_EDGE = chipped(rgb("#b08a49"), rgb("#4a3a20"));
const BRASS = { kind: "steel", colour: battered(rgb("#7d6236"), 0.35) };
const MAIL = { kind: "mail", colour: battered(rgb("#5f6368"), 0.6) };
/** Muddy towards its hem. */
const CLOTH = { kind: "cloth", colour: (p) => mix(battered(rgb("#3b4654"), 0.7, MUD)(p), MUD, 0.8 * smoothstep(0.36, 0.25, p[1] - 0.05 * patches(p, 0.05))) };
const LEATHER = { kind: "leather", colour: battered(rgb("#5c412f"), 0) };
const SOLE = { kind: "leather", colour: rgb("#1f1813") };
/** His gloves and boots. */
const BLACK_LEATHER = { kind: "leather", colour: battered(rgb("#3c332e"), 0) };
const HAIR = { kind: "hair", colour: rgb("#2c211d") };
const HAIR_LIGHT = { kind: "hair", colour: rgb("#4b3a32") };
/** Grown dark, and worn pale at the tip. */
const HORN = { kind: "wood", colour: (p) => mix(mix(rgb("#4a4038"), MUD, patches(p, 0.03)), rgb("#968a78"), smoothstep(1.7, 1.82, p[1])) };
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
 * A surface through `rows` of points like `sheet`, each row in a colour of its own: { row, colour },
 * where `colour` is a function of the point. `closed` joins the ends of the rows.
 */
function tonedSheet(sculpture, rows, kind, { closed = false, ...options }) {
    const width = rows[0].row.length;
    const points = rows.flatMap(({ row, colour }) => row.map((p) => ({ p, colour: colour(p), kind })));
    const faces = [];
    for (let r = 0; r < rows.length - 1; r++)
        for (let c = 0; c < (closed ? width : width - 1); c++) {
            const [a, b] = [r * width + c, r * width + ((c + 1) % width)];
            faces.push([a, a + width, b], [b, a + width, b + width]);
        }
    sculpture.add(points, faces, options);
}

/** `colour`, a function of a point, `tone` times as light. */
const toned = (colour, tone) => (p) => scale(colour(p), tone);

/**
 * Bands of plate all round him that overlap like roof tiles, much cheaper than a plate each: from
 * the top down, each with the points of its `top` and `low` edge. The lower edge is worn bare, and
 * the next band starts in its shadow.
 */
function bandsOf(dwarf, bands, paint, options) {
    const rows = bands.flatMap(({ top, low }) => [
        { row: top, colour: toned(paint.colour, 0.4) },
        // the wear is narrow: most of the band keeps its colour
        { row: top.map((p, i) => mix(p, low[i], 0.8)), colour: paint.colour },
        { row: low, colour: EDGE },
    ]);
    tonedSheet(dwarf, rows, paint.kind, { closed: true, both: false, crease: 0.55, ...options });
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
    const rows = [1, 0, -1].map((side) => ({
        row: path.map((p, i) => {
            const along = normalize(sub(path[Math.min(last, i + 1)], path[Math.max(0, i - 1)]));
            return add(p, scale(cross(out, along), side * half * Math.sin((Math.PI * (i + 0.15)) / (last + 0.3))));
        }),
        colour: side ? toned(EDGE, 0.35) : () => rgb("#0b0a0a"),
    }));
    tonedSheet(sculpture, rows, "leather", { both: false, shadows: false, ...options });
}

function addCuirass(dwarf) {
    const angles = allRound(20);
    const row = (y, lift = 0) => angles.map((a) => onTrunk(a, y, lift));
    // the neck in its mail
    dwarf.sheet([angles.map((a) => around(a, 1.34, 0.115, 0.11, 0.12)), row(1.2)], MAIL, { closed: true, both: false, weights: (p) => bodyWeights([0, p[1], p[2]]) });
    bandsOf(dwarf, [{ top: row(1.215), low: row(1.09, 0.006) }], DARK_STEEL, { weights: trunkWeights });
    // one breastplate that stands well off the bands over his belly
    const breast = [
        [row(1.11, -0.008), toned(STEEL.colour, 0.6)],
        [row(0.97, 0.004), STEEL.colour],
        [row(0.86, 0.012), STEEL.colour],
        [row(0.83, 0.016), BRASS_EDGE],
        [row(0.815, 0.004), toned(BRASS_EDGE, 0.5)],
    ];
    tonedSheet(dwarf, breast.map(([row, colour]) => ({ row, colour })), "steel", { closed: true, both: false, crease: 0.7, weights: trunkWeights });
    bandsOf(dwarf, [{ top: row(0.835, -0.012), low: row(0.74) }, { top: row(0.755, -0.012), low: row(0.65) }], DARK_STEEL, { weights: trunkWeights });

    /** A strap of leather through `path`, pairs of an angle and a height on his trunk. It lies flat where it goes behind the belt. */
    const strap = (path, half, lift) => {
        const edges = [[-half, 0], [-half * 0.9, lift], [half * 0.9, lift], [half, 0]];
        dwarf.sheet(edges.map(([aside, out]) => path.map(([angle, y]) => onTrunk(angle, y + aside, out * smoothstep(0.64, 0.74, y + aside) + 0.004))).reverse(), LEATHER, { both: false, weights: trunkWeights });
    };
    // from his right shoulder to his left hip
    strap(spread(0, 1, 7).map((t) => [lerp(-0.62, 1.05, t), lerp(1.12, 0.63, t)]), 0.034, 0.026);
    strap(spread(0, 1, 7).map((t) => [lerp(Math.PI - 1.05, Math.PI + 0.72, t), lerp(0.63, 1.17, t)]), 0.034, 0.028);
    const buckle = onTrunk(Math.PI - 0.12, 0.915, 0.036);
    dwarf.block(buckle, [0.05, 0.045, 0.01], BRASS, { both: false, right: [-Math.cos(0.12), 0, -Math.sin(0.12)], bevel: 0.012, weights: trunkWeights });

    // where the dragon caught him, on the breast beside his beard
    for (const [from, to, y, half] of [[-1.0, -0.6, 1.005, 0.009], [-1.06, -0.5, 0.95, 0.013], [-0.94, -0.66, 0.905, 0.007]])
        addGash(dwarf, spread(0, 1, 4).map((t) => onTrunk(lerp(from, to, t), y - 0.06 * t, 0.012)), half, [-0.7, 0, 0.7], { weights: trunkWeights });

    // the belt
    dwarf.sheet([row(0.665), row(0.655, 0.022), row(0.575, 0.03), row(0.565)], LEATHER, { closed: true, both: false, weights: trunkWeights });
    dwarf.block([0, 0.615, 0.333], [0.062, 0.05, 0.014], BRASS, { both: false, bevel: 0.012, rim: BRASS_EDGE, weights: trunkWeights });
    dwarf.rivets([0.45, 0.85, 1.25, 1.8, 2.3, 2.8].map((a) => ({ p: onTrunk(a, 0.615, 0.027), n: [Math.sin(a), 0, Math.cos(a)] })), 0.013, BRASS, { weights: trunkWeights });
}

function addArms(dwarf) {
    // only what comes out of the cuirass, in mail down to the gauntlets
    const sleeve = cone([0.1, 1.1, 0], [0.8, 1.1, 0], 0.135, 0.135);
    dwarf.skin((p) => Math.max(dwarf.torso(p), sleeve(p), 0.2 - p[0]), { min: [0.18, 0.9, -0.2], max: [0.76, 1.3, 0.2], cell: 0.013, triangles: 170, paint: () => MAIL, both: true });
    dwarf.addPauldrons({ paint: STEEL, rim: EDGE, size: [0.15, 0.205, 0.22], centre: [0.252, 1.108, 0], spreadOut: 1.65, thickness: 0.026, columns: 9, crease: 0.75 });
    const [elbow, wrist] = [joint["lowerarm.l"], joint["wrist.l"]];
    const cuff = { angles: allRound(10), zero: [0, 1, 0] };
    dwarf.plate(wrap(dwarf.torso, elbow, wrist, { ...cuff, rows: [0.05, 0.35, 0.62], lift: (r) => lerp(0.034, 0.016, r) }), STEEL, { closed: true, rim: EDGE, crease: 0.8 });
    dwarf.plate(wrap(dwarf.torso, elbow, wrist, { ...cuff, rows: [0.58, 0.97], lift: (r) => lerp(0.012, 0.024, r) }), DARK_STEEL, { closed: true, rim: EDGE, crease: 0.8 });
    dwarf.addHands({ paint: BLACK_LEATHER, triangles: 190 });
    // the flared cuff of each gauntlet, and a plate over the back of the hand
    const [x, y] = GRIP;
    const cuffAt = (ahead, r) => allRound(9).map((a) => [x + ahead, wrist[1] + Math.cos(a) * r * 0.9, Math.sin(a) * r]);
    tonedSheet(dwarf, [{ row: cuffAt(-0.115, 0.076), colour: toned(DARK_STEEL.colour, 0.7) }, { row: cuffAt(-0.19, 0.098), colour: STEEL.colour }, { row: cuffAt(-0.205, 0.103), colour: EDGE }], "steel", { closed: true, weights: rigid("wrist.l") });
    dwarf.plate([-0.082, 0, 0.082].map((z) => [[-0.13, 0.115], [-0.06, 0.126], [0.012, 0.106], [0.055, 0.07]].map(([ahead, up]) => [x + ahead, y + up - 4.9 * z * z, z])), DARK_STEEL, { rim: EDGE, thickness: 0.02, facingFrom: [x - 0.05, y, 0], crease: 0.7, weights: rigid("hand.l") });
}

function addSkirts(dwarf) {
    const [top, hem] = [0.6, 0.285];
    const columns = 24;
    const mail = dwarf.addSkirt({ top, hem, columns, paint: MAIL, folds: 0.006, torn: 0.03, flare: 0.07, lift: 0.02 });
    /** The point on the skirt at `column`, which may lie between two, and height `y`, `lift` above it. */
    const on = (column, y, lift) => {
        const at = clamp((top - y) / (top - hem)) * (mail.length - 1);
        const r = Math.min(mail.length - 2, Math.floor(at));
        const c = Math.floor(column);
        const [a, b] = [c, c + 1].map((c) => mix(mail[r][c % columns], mail[r + 1][c % columns], at - r));
        const p = mix(a, b, column - c);
        return add([p[0], y, p[2]], scale(normalize([p[0], 0, p[2]]), lift));
    };
    const weights = skirtWeights(top, hem);
    const random = seededRandom(9);
    // two rows of loose plates with a ridge down the middle, each hanging over the gap between two of the next
    for (const [i, [from, to, lift]] of [[0.492, 0.37, 0.012], [0.615, 0.468, 0.026]].entries())
        for (let first = i; first < columns; first += 2) {
            // none behind the tabard, which they would come through; one is lost, and some hang lower than others
            if (Math.min(first % 12, 12 - (first % 12)) < 2 || first === 16) continue;
            const drop = 0.016 * (random() - 0.5);
            // those beside the tabard begin at its edge
            const middle = 12 * Math.round(first / 12);
            const column = (aside) => middle + Math.sign(first - middle) * Math.max(1.95, Math.abs(first + aside - middle));
            const rows = [[from, 0.006, toned(STEEL.colour, 0.45)], [lerp(from, to, 0.84), lift * 0.9, STEEL.colour], [to, lift, EDGE]].map(([y, out, colour], r) => ({
                row: [-0.94, 0, 0.94].map((aside) => on(column(aside), y - (r ? drop + (aside ? 0 : 0.008) : 0), out + (aside ? 0.002 : 0.012))),
                colour,
            }));
            // each swings in one piece: steel does not fold
            tonedSheet(dwarf, rows, "steel", { both: false, crease: 0.2, weights: weights(on(first, (from + to) / 2, 0)) });
        }
    // a long tabard under the belt, in front and behind. It hangs between his legs and follows both, so it swings but does not twist
    const between = (p) => weights([p[0] * 0.3, p[1], p[2]]);
    for (const middle of [0, Math.PI]) dwarf.addSkirt({ top, hem: 0.225, from: middle - 0.5, to: middle + 0.5, columns: 8, rows: 4, paint: CLOTH, folds: 0.008, torn: 0.1, flare: 0.13, lift: 0.065, seed: 4 + middle, weights: between });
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
    const plates = [[0.115, 0.01], [0.185, 0.01], [0.18, 0.016], [0.255, 0.006]].map(([forward, lift], r) => ({ row: across.map((turn) => onFoot(forward, turn, lift)), colour: r % 2 ? EDGE : toned(STEEL.colour, 0.7) }));
    tonedSheet(dwarf, plates, "steel", { crease: 0.6, weights: (p) => (p[2] > 0.1 ? rigid("toes.l") : rigid("foot.l")) });
}

/* ---- the helmet --------------------------------------------------------------------------------- */

const onHead = { weights: rigid("head") };

function addHelmet(dwarf) {
    // twelve sides, one of them facing ahead
    const angles = allRound(12).map((a) => a + Math.PI / 12);
    const row = (y, wide, front, back, dip = 0) =>
        angles.map((a) => {
            const p = around(a, y, wide, front, back);
            return [p[0], p[1] - dip * Math.max(0, Math.cos(a)) ** 3, p[2]];
        });
    // what the slits look into
    dwarf.sheet([row(1.54, 0.188, 0.2, 0.17), row(1.27, 0.19, 0.205, 0.17)], DARKNESS, { closed: true, both: false, shadows: false, ...onHead });
    dwarf.plate([row(1.745, 0.012, 0.012, 0.012), row(1.705, 0.125, 0.125, 0.135), row(1.62, 0.178, 0.185, 0.19), row(1.5, 0.198, 0.21, 0.21)], STEEL, { closed: true, both: false, rim: EDGE, crease: 0.75, ...onHead });
    // the brow: a heavy band that comes down to the nose, so he glowers
    dwarf.plate([row(1.555, 0.206, 0.218, 0.218, 0.012), row(1.492, 0.216, 0.234, 0.226, 0.042)], DARK_STEEL, { closed: true, both: false, rim: BRASS_EDGE, thickness: 0.02, crease: 0.4, ...onHead });
    // neck and ears
    const behind = spread(1.02, 2 * Math.PI - 1.02, 9);
    const guard = (y, wide, front, back) => behind.map((a) => around(a, y, wide, front, back));
    dwarf.plate([guard(1.5, 0.2, 0.21, 0.212), guard(1.36, 0.208, 0.215, 0.222), guard(1.25, 0.25, 0.25, 0.27)], STEEL, { both: false, rim: EDGE, crease: 0.4, ...onHead });
    // cheeks: their upper edge is the lower one of the slits
    const cheek = [0.05, 0.42, 0.8, 1.15];
    const rows = [[1.402, 0.208, 0.226], [1.35, 0.214, 0.244], [1.262, 0.208, 0.25]].map(([y, wide, front], r) =>
        cheek.map((a, c) => around(a, y + (r === 0 ? 0.012 * c : r === 2 ? -0.012 + 0.018 * Math.abs(c - 1) : 0), wide, front + (c === 0 ? 0.012 : 0), 0.2)),
    );
    dwarf.plate(rows, STEEL, { rim: toned(EDGE, 0.4), thickness: 0.03, crease: 0.4, facingFrom: [0, 1.35, 0], ...onHead });
    // nose guard and the ridge over the crown
    const ridge = [[1.33, 0.268], [1.36, 0.285], [1.5, 0.255], [1.63, 0.215], [1.72, 0.14], [1.765, 0.03], [1.755, -0.07], [1.69, -0.17], [1.56, -0.228], [1.5, -0.232]];
    dwarf.slab([...ridge.map(([y, z]) => [1.33 + (y - 1.33) * 0.9, z * 0.7]), ...ridge.reverse()].map(([y, z]) => [-z, y]), 0.02, DARK_STEEL, { right: [0, 0, -1], both: false, rim: STEEL.colour, bevel: 0.012, ...onHead });
    // two short thick horns
    const horn = spline([[0.16, 1.55, 0.02], [0.262, 1.56, 0.02], [0.348, 1.615, 0.01], [0.382, 1.71, -0.01], [0.368, 1.83, -0.02]], 2);
    // the tip of the right one is broken off
    for (const [side, count] of [[1, horn.length], [-1, horn.length - 1]])
        dwarf.tube(horn.slice(0, count).map(([x, y, z]) => [x * side, y, z]), (t) => 0.086 * (1 - ((t * (count - 1)) / (horn.length - 1)) ** 1.7) + 0.004, HORN, { sides: 8, crease: 1.2, up: [0, 0, 1], blunt: count < horn.length, both: false, ...onHead });
    dwarf.tube([[0.2, 1.553, 0.022], [0.226, 1.556, 0.025]], () => 0.094, BRASS, { sides: 8, blunt: true, ...onHead });
}

/* ---- his things --------------------------------------------------------------------------------- */

function buildAxe(axe) {
    const single = { both: false };
    axe.tube([[0, -0.18, 0], [0, 0.1, 0], [0, 0.4, 0], [0, 0.64, 0]], () => 0.028, WOOD, { ...single, blunt: true, up: [0, 0, 1] });
    axe.tube([[0, -0.05, 0], [0, 0.1, 0]], () => 0.033, LEATHER, { ...single, blunt: true, up: [0, 0, 1] });
    axe.tube([[0, -0.15, 0], [0, -0.2, 0]], () => 0.036, STEEL, { ...single, blunt: true, up: [0, 0, 1] });
    const head = [[0.05, 0.44], [0.13, 0.485], [0.13, 0.555], [0.05, 0.59], [-0.06, 0.585], [-0.17, 0.655, 0.3], [-0.27, 0.7, 0], [-0.288, 0.6, 0], [-0.262, 0.585, 0], [-0.292, 0.565, 0], [-0.294, 0.48, 0], [-0.27, 0.36, 0], [-0.21, 0.265, 0], [-0.165, 0.39, 0.4], [-0.06, 0.44]];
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
        const colour = (p) => mix(scale(rgb("#66503c"), tone), scale(rgb("#3c4a5e"), tone), smoothstep(0.35, 0.62, patches(p, 0.055)));
        const rows = [1, 0.4, -0.4, -1].map((k) => [left, (left + right) / 2, right].map((x) => [x, k * Math.sqrt(Math.max(0, inner ** 2 - x ** 2)), bulge(x)]));
        shield.sheet(rows, { kind: "wood", colour }, single);
    }
    const back = allRound(14).map((a) => [Math.sin(a) * inner, Math.cos(a) * inner, -0.012]);
    shield.add([[0, 0, 0.02], ...back].map((p) => ({ p, colour: rgb("#5a4533"), kind: "wood" })), back.map((_, k) => [0, 1 + ((k + 1) % 14), 1 + k]), single);
    // an iron rim
    const ring = (count, r, z) => allRound(count).map((a) => [Math.sin(a) * r, Math.cos(a) * r, z]);
    const hoop = [[inner - 0.02, -0.022, toned(STEEL.colour, 0.4)], [radius, 0.005, STEEL.colour], [radius - 0.006, 0.03, EDGE], [inner - 0.012, 0.042, toned(STEEL.colour, 1.2)], [inner - 0.022, 0.028, toned(STEEL.colour, 0.8)]];
    tonedSheet(shield, hoop.map(([r, z, colour]) => ({ row: ring(20, r, z), colour })), "steel", { closed: true, ...single, crease: 0.5 });
    // straps, boss, nails
    for (const side of [1, -1]) {
        const half = 0.026;
        const upright = [inner, 0.06].map((y) => [-half, half].map((x) => [x, y * side, bulge(0) + 0.01]));
        const level = [half, -half].map((y) => [inner, 0.17, 0.06].map((x) => [x * side, y, bulge(x) + 0.01]));
        for (const rows of [upright, level]) shield.plate(rows, DARK_STEEL, { ...single, rim: EDGE, thickness: 0.03, facingFrom: [0, 0, -1] });
    }
    // an axe or a claw went into its rim
    addGash(shield, spread(-0.245, -0.09, 3).map((x) => [x, 0.12 - 0.3 * (x + 0.17), Math.max(0.03, bulge(x)) + 0.008]), 0.013, [0, 0, 1]);
    const dome = [[0.095, 0.056], [0.088, 0.076], [0.06, 0.112], [0.022, 0.128]].map(([r, z]) => ring(10, r, z));
    shield.plate(dome, STEEL, { ...single, closed: true, rim: EDGE, thickness: 0.01, facingFrom: [0, 0, 0] });
    shield.rivets(allRound(8).map((a) => ({ p: [Math.sin(a + 0.39) * (radius - 0.022), Math.cos(a + 0.39) * (radius - 0.022), 0.036], n: [0, 0, 1] })), 0.012, BRASS, single);
    // what he holds it by
    shield.tube([[0, 0, 0.03], [0, 0, -0.21]], () => 0.03, LEATHER, { ...single, blunt: true });
    // close against his knuckles
    for (const v of shield.vertices) v.p[2] -= 0.03;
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
    dwarf.addDirt({ colour: rgb("#3b3126"), strength: 0.75, height: 0.28 });
    dwarf.addWeapon("1H_Axe", buildAxe);
    dwarf.addWeapon("Barbarian_Round_Shield", buildShield);
    return dwarf;
}
