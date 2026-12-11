// The dragon's animation clips, as pose functions over time (see rig.js for the moves and
// bake.js for how they become AnimationClips).
//
// On the ground the dragon stands like a wyvern: its folded wings are its front legs, the
// wrist claws planted ahead of the shoulders, and the hands fold back along the flanks so
// the membranes lie against the body. It spreads them only to fly or to shield itself.
import * as THREE from "three";
import { keys } from "./bake.js";

/** How far ahead a dwarf on the next hex stands, and where on him a bite lands (model frame, before the x offset). */
const NEXT_HEX = Math.sqrt(3);
const BITE_AT = new THREE.Vector3(0, 0.72, NEXT_HEX - 0.3);
/**
 * The path the tail lies along in the stance (model frame, before the body moves): up from
 * the hips in an arch, down to the ground behind the right hind foot, and forward along the
 * right side, outside the folded wing.
 */
const TAIL_PATH = [
    [0.0, 0.8, -0.98],
    [-0.12, 0.35, -0.98],
    [-0.45, 0.14, -0.66],
    [-0.62, 0.14, -0.3],
    [-0.66, 0.14, 0.1],
];
/** How far forward of the model's own pose the hind feet stand in the stance. */
const HIND_FORWARD = new THREE.Vector3(0, 0, 0.3);
/** Where a wrist claw stands in the stance, for the body's centre line `mid` and side `s` (1 left, -1 right). */
const STANCE_WRIST = (mid, s) => [mid + s * 0.32, 0.185, 0.62];
const SIDES = [
    ["L", 1],
    ["R", -1],
];

/**
 * The ground stance, with offsets for the moves built on it:
 *   forward, lift, pitch  shift and rear the body over its feet (pitch > 0 rears up)
 *   neck {pitch, yaw, roll}  bends the neck on top of the stance's raised head
 *   jaw  0 closed .. 1 wide open
 *   wrists  1 planted as front legs .. 0 lifted into the open-wing pose
 *   step  0..1 moves the wrist claws forward one stride, lifting them on the way
 *   paws {L, R}  moves each wrist claw by [x, y, z] from its stance spot (walking)
 *   wings {raise, sweep, twist, fold, spread}  poses the wings before the wrists are planted
 *   breath, sway  the idle's breathing and weight shift
 *   roll, yaw  lean the body to its left and turn it left over its feet
 */
function stand(rig, o = {}) {
    const { forward = 0, lift = 0, pitch = 0, neck = {}, jaw = 0, wrists = 1, wings = null, breath = 0, sway = 0, step = 0, paws = null, roll = 0, yaw = 0 } = o;
    const mid = rig.mid;
    rig.body({ forward, pitch: 0.18 + pitch + breath * 0.02, lift: -0.06 + lift + breath * 0.012, side: sway * 0.03, roll: roll - sway * 0.03, yaw });
    rig.back({ pitch: breath * 0.03 });
    // the tail lies low on the ground in a loose S behind and beside the body, outside the
    // folded right wing and inside the dragon's own hex; the idle's sway shifts its middle
    // the hind feet stand a little forward, under the hips, leaving room behind them for the tail
    rig.step("L", HIND_FORWARD);
    rig.step("R", HIND_FORWARD);
    rig.tailAlong(TAIL_PATH.map(([x, y, z], i) => new THREE.Vector3(x + (i > 0 && i < 3 ? sway * 0.05 : 0), y, z)));
    // a goose-like S: the neck rises from the shoulders and the head juts forward, low and level
    rig.neck({ pitch: -0.2 + (neck.pitch || 0), curve: 1.0, yaw: sway * 0.05 + (neck.yaw || 0), roll: neck.roll || 0 });
    // a slight snarl even at rest
    rig.jaw(0.3 - (0.12 + jaw * 0.88) * 0.9);
    for (const [side, s] of SIDES) {
        if (wings) rig.wing(side, wings);
        const [x, y, z] = STANCE_WRIST(mid, s);
        const [px, py, pz] = paws ? paws[side] : [0, 0, 0];
        rig.wingFoot(side, new THREE.Vector3(x + px, y + py + 0.4 * step * (1 - step) + 0.03 * step, z + pz + 0.2 * step), wrists);
    }
}

/** Where a bite lands on a dwarf on the next hex, in model space. */
function biteTarget(rig) {
    return BITE_AT.clone().setX(rig.mid);
}

export const idle = {
    name: "idle",
    duration: 4,
    loop: true,
    pose(t, rig) {
        const breath = 0.5 - 0.5 * Math.cos((t / 2) * Math.PI * 2);
        const sway = Math.sin((t / 4) * Math.PI * 2);
        stand(rig, { breath, sway, jaw: 0.05 * breath });
        rig.tail({ wave: (t / 4) * Math.PI * 2, waveSize: 0.06 });
    },
};

/** Drawn back to bite, swaying, until the defender answers. Loops; bite and biteBlocked take over from it. */
export const rear = {
    name: "rear",
    duration: 2,
    loop: true,
    pose(t, rig) {
        const s = Math.sin((t / 2) * Math.PI * 2);
        stand(rig, { forward: -0.08, pitch: 0.1, neck: { pitch: 0.25, yaw: s * 0.12, roll: s * 0.06 }, jaw: 0.55 + 0.1 * s, breath: 0.6 });
        rig.tail({ sway: -s * 0.08 });
    },
};

/**
 * The bite: draw back with the jaws open (to 0.35 s), lunge over the planted front legs until
 * the jaws close on the dwarf's shoulder (0.6 s, the contact), worry it with a shake, then
 * settle back into the stance.
 */
function bitePose(t, rig, blocked) {
    const windup = keys(t, [[0, 0], [0.3, 1], [0.42, 0]]);
    const lunge = blocked ? keys(t, [[0.32, 0], [0.55, 0.75], [0.72, 0]]) : keys(t, [[0.32, 0], [0.58, 1], [0.78, 0.9], [1.25, 0]]);
    const recoil = blocked ? keys(t, [[0.55, 0], [0.68, 1], [1.2, 0]]) : 0;
    const shake = blocked ? 0 : keys(t, [[0.6, 0], [0.66, 1], [0.85, 0]]) * Math.sin((t - 0.6) * 40);
    stand(rig, {
        forward: -0.08 * windup + 0.2 * lunge - 0.1 * recoil,
        step: lunge,
        pitch: 0.1 * windup - 0.12 * lunge + 0.12 * recoil,
        neck: { pitch: 0.25 * windup + 0.35 * recoil, roll: 0.1 * shake, yaw: 0.06 * shake },
        jaw: blocked ? keys(t, [[0, 0], [0.3, 0.9], [0.55, 0.9], [0.62, 0.1], [1.2, 0]]) : keys(t, [[0, 0], [0.3, 0.9], [0.52, 1], [0.6, 0], [0.85, 0], [1.2, 0]]),
        breath: 0.6 * windup,
    });
    // the mouth reaches for the dwarf during the lunge (a blocked one stops at the shield)
    rig.reach(biteTarget(rig), lunge * (blocked ? 0.75 : 1));
    rig.tail({ sway: 0.08 * lunge });
}

export const bite = { name: "bite", duration: 1.3, loop: false, pose: (t, rig) => bitePose(t, rig, false) };
export const biteBlocked = { name: "biteBlocked", duration: 1.3, loop: false, pose: (t, rig) => bitePose(t, rig, true) };

/** Drawing breath for fire, until the dwarves answer: reared back, chest heaving, jaws parted. Loops; breathe takes over. */
export const inhale = {
    name: "inhale",
    duration: 1.6,
    loop: true,
    pose(t, rig) {
        const s = Math.sin((t / 1.6) * Math.PI * 2);
        stand(rig, { forward: -0.06, pitch: 0.12, neck: { pitch: 0.35 + 0.04 * s, yaw: 0.05 * s }, jaw: 0.25 + 0.05 * s, breath: 0.5 + 0.5 * s });
        rig.back({ pitch: 0.06 * s });
    },
};

/** A breath of fire after an inhale skips the clip's own quick draw (its first BREATHE_FROM_INHALE seconds). */
export const BREATHE_FROM_INHALE = 0.2;

/**
 * Breathing fire: a quick draw back (skipped after an inhale), then the neck thrusts forward
 * and level with the jaws wide (from 0.35 s, when the flames start), held while the fire
 * pours out, and a settle back.
 */
export const breathe = {
    name: "breathe",
    duration: 1.6,
    loop: false,
    pose(t, rig) {
        const draw = keys(t, [[0, 0], [0.18, 1], [0.3, 0]]);
        const thrust = keys(t, [[0.18, 0], [0.35, 1], [1.2, 1], [1.6, 0]]);
        stand(rig, {
            forward: -0.06 * draw + 0.12 * thrust,
            pitch: 0.12 * draw - 0.06 * thrust,
            neck: { pitch: 0.35 * draw - 0.15 * thrust },
            jaw: keys(t, [[0, 0.2], [0.3, 1], [1.2, 1], [1.45, 0]]),
            breath: draw,
        });
    },
};

/** A roar: rearing up, neck high and jaws wide, shaking its head. */
export const roar = {
    name: "roar",
    duration: 1.4,
    loop: false,
    pose(t, rig) {
        const up = keys(t, [[0, 0], [0.3, 1], [1.0, 1], [1.4, 0]]);
        const shake = Math.sin(t * 22) * keys(t, [[0.3, 0], [0.45, 1], [0.9, 1], [1.1, 0]]);
        stand(rig, { forward: -0.1 * up, pitch: 0.25 * up, neck: { pitch: 0.55 * up, roll: 0.08 * shake, yaw: 0.06 * shake }, jaw: up });
    },
};

/** Recoiling from a wound: a jolt back with the head thrown up and a shudder, then settling. */
export const hurt = {
    name: "hurt",
    duration: 0.6,
    loop: false,
    pose(t, rig) {
        const hit = keys(t, [[0, 0], [0.08, 1], [0.6, 0]]);
        stand(rig, { forward: -0.08 * hit, pitch: 0.08 * hit, neck: { pitch: 0.3 * hit, roll: 0.15 * hit * Math.sin(t * 30) }, jaw: 0.6 * hit });
    },
};

/** How long the dragon's death takes, in seconds; the board topples the whole figure on the same clock (see dragonFall). */
export const FALL_TIME = 2.8;

/**
 * The death: it rears in agony with its head thrashing and jaws wide (to 0.7 s), its legs
 * buckle (0.6 to 1.0 s) while the board tips it over onto its side (impact at 1.5 s), then
 * its neck and jaw go slack.
 */
export const fall = {
    name: "fall",
    duration: FALL_TIME,
    loop: false,
    pose(t, rig) {
        const agony = keys(t, [[0, 0], [0.25, 1], [0.55, 1], [0.8, 0]]);
        const thrash = Math.sin(t * 19) * agony;
        const buckle = keys(t, [[0.6, 0], [1.0, 1]]);
        const limp = keys(t, [[1.2, 0], [1.8, 1]]);
        stand(rig, {
            pitch: 0.25 * agony,
            lift: 0.1 * agony - 0.12 * buckle,
            neck: { pitch: 0.5 * agony - 0.8 * limp, roll: 0.35 * thrash },
            jaw: agony + 0.4 * limp,
        });
    },
};
/**
 * Guarding: the dragon lurches back first, rearing, then tucks its head down and folds its
 * wings across its front like a cloak, the right wing over the left, so the blow meets
 * membrane instead of face (covered by 0.32 s). It opens up again from 0.92 s. The wrists
 * meet in front of the chest, the right one just over the left, and the fingers hang down
 * and out, so the membranes overlap without passing through each other.
 */
/** How long after the guard starts its wings are closed. */
export const GUARD_COVERED = 0.32;

export const guard = {
    name: "guard",
    duration: 1.4,
    loop: false,
    pose(t, rig) {
        const cover = keys(t, [[0.12, 0], [GUARD_COVERED, 1], [0.92, 1], [1.32, 0]]);
        // the fingers drop once the wrists are up, and fold back once the wrists have swung out again
        const drape = keys(t, [[0.2, 0], [0.36, 1], [0.94, 1], [1.12, 0]]);
        // first a startled lurch back, rearing, before the wings come up
        const lurch = keys(t, [[0, 0], [0.14, 1], [0.5, 0.6], [1.0, 0]]);
        // the head stays tucked until the wings have opened again
        const tuck = keys(t, [[0.1, 0], [0.27, 1], [1.07, 1], [1.32, 0]]);
        stand(rig, { forward: -0.25 * lurch, pitch: 0.2 * lurch + 0.12 * cover, neck: { pitch: 0.25 * lurch * (1 - tuck) - 0.3 * tuck } });
        const m = rig.mid;
        // the head draws back and down behind the wings, its snout against the chest
        rig.reach(new THREE.Vector3(m, 0.95, 0.58), tuck);
        // the wrists swing out and up around the head, meet in front of it (the right one over
        // the left, which lies closer to the chest), and swing out again on the way down
        const wrists = {
            L: [STANCE_WRIST(m, 1), [m + 0.55, 1.45, 0.8], [m + 0.04, 1.38, 0.66]],
            R: [STANCE_WRIST(m, -1), [m - 0.55, 1.45, 0.95], [m + 0.1, 1.44, 0.98]],
        };
        for (const [side, s] of SIDES) {
            const [down, out, closed] = wrists[side];
            const at = new THREE.Vector3(...keys(t, [[0.12, down], [0.22, out], [GUARD_COVERED, closed], [0.92, closed], [1.07, out], [1.14, out], [1.32, down]]));
            // the fingers swing from their folded stance to hanging down, and back
            const hang = (i) => new THREE.Vector3(s * (0.05 + i * 0.13), -0.6, 0.35 - i * 0.1).normalize();
            const fingers = (i) => rig.foldedFinger(side, i).lerp(hang(i), drape);
            const edge = rig.foldedEdge(side).lerp(new THREE.Vector3(m + s * 0.3, 0.7, 0.1), cover);
            rig.placeWing(side, at, fingers, edge);
        }
        rig.tail({ sway: 0.1 * cover });
    },
};

/** The walk's pace: one stride (both pairs of feet once) takes WALK_CYCLE seconds and covers WALK_STRIDE. */
const WALK_CYCLE = 0.5;
const WALK_STRIDE = 0.7;
/** How fast the walking dragon moves across the board, in board units per second; the board moves it at this speed so its feet do not slide. */
export const WALK_SPEED = WALK_STRIDE / WALK_CYCLE;

/**
 * Walking on all fours in diagonal pairs: the left hind foot with the right wrist, then the
 * right hind foot with the left wrist. A foot on the ground slides back under the body at
 * the walking speed, so on the moving board it stays still; a foot in the air swings forward
 * in an arc. The body bobs twice per stride and rolls towards the foot it stands on, and the
 * head and tail sway against it.
 */
export const walk = {
    name: "walk",
    duration: WALK_CYCLE,
    loop: true,
    speed: WALK_SPEED,
    pose(t, rig) {
        const p = t / WALK_CYCLE;
        // where a foot is at phase u: on the ground for the first half, swinging the second
        const foot = (u, lift = 0) => {
            const k = ((u % 1) + 1) % 1;
            // on the ground half the time: back by half a stride while the body moves a whole one per cycle
            if (k < 0.5) return [0, lift, WALK_STRIDE * (0.25 - k)];
            const swing = (k - 0.5) / 0.5;
            const ease = swing * swing * (3 - 2 * swing);
            return [0, lift + 0.12 * Math.sin(Math.PI * swing), WALK_STRIDE * (ease * 0.5 - 0.25)];
        };
        const side = Math.sin(p * Math.PI * 2);
        stand(rig, {
            // crouched a little: the hind legs are nearly straight when standing
            lift: -0.03 + 0.015 * Math.cos(p * Math.PI * 4),
            neck: { yaw: -0.08 * side, pitch: 0.03 * Math.cos(p * Math.PI * 4) },
            // the wrist claws stand a little higher, so their claws clear the ground
            paws: { L: foot(p + 0.5, 0.07), R: foot(p, 0.07) },
            roll: 0.04 * side,
            yaw: 0.03 * side,
        });
        // the hind feet stride about where they stand in the stance
        const hind = (u) => new THREE.Vector3(...foot(u)).add(HIND_FORWARD);
        rig.step("L", hind(p));
        rig.step("R", hind(p + 0.5));
        // walking, the tail trails behind, held just off the ground, and swings with the stride
        rig.tailAlong([new THREE.Vector3(rig.mid, 0.42, -1.05), new THREE.Vector3(rig.mid - 0.1 * side, 0.3, -1.9)]);
        rig.tail({ wave: p * Math.PI * 2, waveSize: 0.15 });
    },
};

/** One frame of flight at time t of the wing beat: wings beating, legs hanging. */
function flyPose(t, rig) {
    const beat = Math.sin((t / 0.5) * Math.PI * 2);
    rig.plant = 0;
    rig.body({ pitch: -0.05 + beat * 0.04, lift: beat * 0.03 });
    rig.neck({ pitch: 0.15 - beat * 0.05 });
    rig.jaw(0.3);
    for (const [side] of SIDES) rig.wing(side, { raise: 0.45 * beat - 0.65, twist: 0.25 * Math.cos((t / 0.5) * Math.PI * 2), spread: 0.3 });
    stretchTail(rig);
    rig.tail({ lift: -0.05 * beat, wave: (t / 0.5) * Math.PI * 2, waveSize: 0.08 });
}

/** In the air the tail streams out straight behind (`weight` blends from the current pose). */
function stretchTail(rig, weight = 1) {
    rig.tailAlong([new THREE.Vector3(rig.mid, 0.6, -1.3), new THREE.Vector3(rig.mid, 0.58, -2.4)], weight);
}

/** Flying: wings spread and beating, legs hanging. Loops once per wing beat. */
export const fly = { name: "fly", duration: 0.5, loop: true, airborne: true, pose: flyPose };

/**
 * Taking off: a crouch, then the wrists push off the ground while the wings unfold, rise
 * and give one strong downstroke into the flight's wing beat (which it hands over to at
 * its start). The hind feet leave the ground last.
 */
export const takeoff = {
    name: "takeoff",
    duration: 0.4,
    loop: false,
    airborne: true,
    pose(t, rig) {
        const crouch = keys(t, [[0, 0], [0.12, 1], [0.22, 0]]);
        const open = keys(t, [[0.1, 0], [0.3, 1]]);
        stand(rig, {
            lift: -0.08 * crouch,
            pitch: 0.11 * open,
            neck: { pitch: -0.15 * open },
            wrists: 1 - open,
            wings: { raise: keys(t, [[0.1, -0.45], [0.25, -0.2], [0.4, -0.65]]), spread: 0.3 * open },
        });
        rig.plant = 1 - keys(t, [[0.18, 0], [0.34, 1]]);
        stretchTail(rig, open);
    },
};

/**
 * Landing: the wings flare up and forward to brake, the wrists reach down for the ground and
 * fold back into front legs, and the body sinks into a small crouch as the feet touch down.
 */
export const land = {
    name: "land",
    duration: 0.45,
    loop: false,
    airborne: true,
    pose(t, rig) {
        const down = keys(t, [[0.2, 0], [0.42, 1]]);
        stand(rig, {
            lift: -0.05 * keys(t, [[0.32, 0], [0.4, 1], [0.45, 0.6]]),
            pitch: 0.11 * (1 - down) + 0.08 * keys(t, [[0, 0], [0.15, 1], [0.32, 0]]),
            neck: { pitch: -0.15 * (1 - down) },
            wrists: down,
            wings: { raise: keys(t, [[0, -0.65], [0.15, -0.22], [0.3, -0.4]]), sweep: keys(t, [[0, 0], [0.15, 0.4], [0.3, 0]]), spread: 0.3 * (1 - down) },
        });
        rig.plant = keys(t, [[0.25, 0], [0.4, 1]]);
        stretchTail(rig, 1 - down);
    },
};

export const DRAGON_CLIPS = [idle, walk, rear, bite, biteBlocked, inhale, breathe, roar, hurt, fall, guard, takeoff, fly, land];
