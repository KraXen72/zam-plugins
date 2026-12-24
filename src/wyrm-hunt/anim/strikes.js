// How the dwarves strike, and how far each has to leap in for his weapon to land on the dragon's hide.
// The dragon is no post: from ahead there is its neck or the head that hangs before it, from the side
// a folded wing, and all of it sways as it watches. So `run.mjs record` tries the strikes against
// every side and moment of the clips below and records what lands (`strikes` in clips.json).
import { MathUtils } from "three";
import recorded from "./clips.json";
import { GUARD_COVERED } from "./dragon-clips.js";

/**
 * Each dwarf's strike: the Archer swings his crossbow like a club, the Warden chops, and the Netter
 * brings both axes down. `raise` is when in the clip the weapon is drawn back and `lands` when it
 * strikes, on its way down: past that it would be through the dragon, so the board holds the clip
 * there. As he swings he turns by one of `turns` (radians, to his left), the first of them that
 * brings the weapon to the dragon before the rest of him.
 */
export const DWARF_STRIKES = [
    { clip: "2H_Melee_Attack_Slice", raise: 0.3, lands: 0.35, turns: [-0.2, 0, -0.45, 0.25] },
    { clip: "1H_Melee_Attack_Chop", raise: 0.5, lands: 0.58, turns: [0.6, 0.45, 0.25, 0, -0.25] },
    { clip: "Dualwield_Melee_Attack_Slice", raise: 0.5, lands: 0.59, turns: [0, 0.25, -0.25, 0.5] },
];

/** How far a dwarf leaps in at most, his feet at the edge of the dragon's base then, and at least: a head that hangs over him already he strikes from a little further back. */
export const LONGEST_REACH = 0.78;
export const SHORTEST_REACH = -0.35;
/** How far a weapon goes into the hide. */
const BITES_IN = 0.012;

/** The numbers from 0, `step` apart. */
const every = (step, count) => Array.from({ length: count }, (_, k) => k * step);
/**
 * What a strike can meet: a clip of the dragon, how far to its left the dwarf stands (degrees), and
 * the moments of the clip. On watch and in the net the dragon faces a dwarf next to it, so another
 * stands a multiple of 60 degrees round it; its guard turns to the middle of those who strike.
 */
export const STRUCK = {
    idle: { sides: every(60, 6), times: every(0.25, 24), loop: 6 },
    netted: { sides: every(60, 6), times: every(0.25, 16), loop: 4 },
    guard: { sides: every(30, 12), times: [GUARD_COVERED] },
};

/** How much lower than his base's top a dwarf stands `reach` from its middle: over its edge he comes down to the ground. */
export const stepDown = (reach) => 0.09 * MathUtils.smoothstep(reach, 0.25, 0.4);

/** The entry of a loop of `count` closest to `at`. */
const closest = (at, count) => ((Math.round(at) % count) + count) % count;

/**
 * How far dwarf i leaps in (`reach`) and turns (`turn`) so that his weapon lands on the dragon, which
 * will then be `time` seconds into `clip` (a key of STRUCK) and has him `side` radians to its left.
 */
export function strikeReach(i, clip, time, side) {
    const { sides, times, loop } = STRUCK[clip];
    const row = recorded.strikes[clip][i][closest((MathUtils.radToDeg(side) / 360) * sides.length, sides.length)];
    const [reach, turn] = row[loop ? closest((time / loop) * times.length, times.length) : 0];
    return { reach: reach / 100 + BITES_IN, turn: DWARF_STRIKES[i].turns[turn] };
}
