// The fixed camera of the flat board, and how its pictures are laid out: bake.mjs takes them
// with these numbers, and board2d.js uses the same ones to put them on the screen.
//
// Lengths are in world units (a hex is 2 wide), as they show at the middle hex. The camera
// stands about where the 3D board's does, so near things show a little larger than far ones.

/** How steeply the camera looks down, in radians, like the 3D board's: lower squashes the hexes, higher shows only the tops of heads. */
export const TILT = (60 * Math.PI) / 180;

/** How far the camera is from the middle hex. */
export const DISTANCE = 22;

/** Pixels per unit in the pictures: about what a phone's screen shows. */
export const DETAIL = 100;

/** The valley's picture reaches this far from the middle hex to each side. */
export const VALLEY = { halfWidth: 17, halfHeight: 12 };

/** The directions a figure looks in, as angles from straight towards the viewer. Pictures turned the other way are mirrored. */
export const FACINGS = [0, Math.PI / 3, (2 * Math.PI) / 3, Math.PI];

/**
 * The figures' sheets: a row of square cells per pose, one cell for each of FACINGS. A figure's
 * base stands `lift` below the middle of its cell.
 *
 * A pose is a moment of an animation clip: `[clip, seconds]`, or a clip per dwarf. The poses of
 * a movement that repeats (fly0 to fly3) are played round and round.
 */
export const DRAGON_SHEET = {
    halfSize: 1.7,
    lift: 0.75,
    poses: {
        idle: ["idle", 0],
        rear: ["rear", 0.6],
        bite: ["bite", 0.55],
        inhale: ["inhale", 0.8],
        breathe: ["breathe", 1.0],
        guard: ["guard", 0.6],
        hurt: ["hurt", 0.2],
        roar: ["roar", 1.5],
        netted: ["idle", 0],
        fall0: ["fall", 1.2],
        fall1: ["fall", 1.6],
        fallen: ["fall", 9],
    },
};

/** The dragon in the air, over a wing beat, with room for its open wings. Its base stays behind on the ground. */
export const FLIGHT_SHEET = {
    halfSize: 2.4,
    lift: 0.75,
    poses: { fly0: ["fly", 0], fly1: ["fly", 0.25], fly2: ["fly", 0.5], fly3: ["fly", 0.75] },
};

const ATTACKS = ["2H_Ranged_Shoot", "1H_Melee_Attack_Chop", "Dualwield_Melee_Attack_Chop"];
const IDLES = ["2H_Melee_Idle", "Idle", "Idle"];
export const DWARF_SHEET = {
    halfSize: 0.95,
    lift: 0.35,
    poses: {
        idle: [IDLES, 0.2],
        walk0: ["Walking_A", 0],
        walk1: ["Walking_A", 0.27],
        walk2: ["Walking_A", 0.53],
        walk3: ["Walking_A", 0.8],
        raise: [["2H_Ranged_Aiming", ATTACKS[1], ATTACKS[2]], 0.25],
        strike: [ATTACKS, 0.5],
        guard: ["Block", 0.5],
        hurt: ["Hit_A", 0.2],
        fall0: ["Death_A", 0.35],
        fallen: ["Death_A_Pose", 0],
    },
};

const SIN = Math.sin(TILT);
const COS = Math.cos(TILT);

/** Where the point (x, y, z) shows, in units from the middle hex (x to the right, y down), and how large things look there: `scale`, 1 at the middle hex. */
export function project(x, y, z) {
    const scale = DISTANCE / (DISTANCE - y * SIN - z * COS);
    return { x: x * scale, y: (z * SIN - y * COS) * scale, scale };
}

/** The point of the ground (x, z) that shows at (x, y). */
export function unproject(x, y) {
    const z = (y * DISTANCE) / (DISTANCE * SIN + y * COS);
    return { x: (x * (DISTANCE - z * COS)) / DISTANCE, z };
}
