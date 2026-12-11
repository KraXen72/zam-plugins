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
/** Where a wrist claw stands in the stance, for the body's centre line `mid` and side `s` (1 left, -1 right). */
const STANCE_WRIST = (mid, s) => [mid + s * 0.36, 0.185, 0.55];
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
 *   wings {raise, sweep, twist, fold, spread}  poses the wings before the wrists are planted
 *   breath, sway  the idle's breathing and weight shift
 */
function stand(rig, o = {}) {
    const { forward = 0, lift = 0, pitch = 0, neck = {}, jaw = 0, wrists = 1, wings = null, breath = 0, sway = 0, step = 0 } = o;
    const mid = rig.mid;
    rig.body({ forward, pitch: -0.16 + pitch + breath * 0.02, lift: -0.03 + lift + breath * 0.012, side: sway * 0.03, roll: -sway * 0.03 });
    rig.back({ pitch: breath * 0.03 });
    rig.neck({ pitch: 0.3 + (neck.pitch || 0), yaw: sway * 0.05 + (neck.yaw || 0), roll: neck.roll || 0 });
    rig.jaw(0.3 - jaw * 0.9);
    for (const [side, s] of SIDES) {
        if (wings) rig.wing(side, wings);
        const [x, y, z] = STANCE_WRIST(mid, s);
        rig.wingFoot(side, new THREE.Vector3(x, y + 0.4 * step * (1 - step) + 0.03 * step, z + 0.2 * step), wrists);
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
        rig.tail({ sway: sway * 0.15, wave: (t / 4) * Math.PI * 2, waveSize: 0.12 });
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
        rig.tail({ lift: 0.15, sway: -s * 0.2 });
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
    rig.tail({ lift: 0.15 * windup - 0.1 * lunge, sway: 0.15 * lunge });
}

export const bite = { name: "bite", duration: 1.3, loop: false, pose: (t, rig) => bitePose(t, rig, false) };
export const biteBlocked = { name: "biteBlocked", duration: 1.3, loop: false, pose: (t, rig) => bitePose(t, rig, true) };

/**
 * Guarding: the dragon lurches back, tucks its head down and folds its wings across its
 * front like a cloak, the right wing over the left, so the blow meets membrane instead of
 * face (covered by 0.2 s). It opens up again from 0.75 s. Each wrist crosses to the other
 * side; the fingers hang down from it, so the membranes overlap without passing through
 * each other.
 */
export const guard = {
    name: "guard",
    duration: 1.2,
    loop: false,
    pose(t, rig) {
        const cover = keys(t, [[0, 0], [0.2, 1], [0.8, 1], [1.2, 0]]);
        // the fingers drop once the wrists are up, and fold back once the wrists have swung out again
        const drape = keys(t, [[0.08, 0], [0.24, 1], [0.82, 1], [1.0, 0]]);
        const lurch = keys(t, [[0, 0], [0.12, 1], [0.8, 0]]);
        // the head stays tucked until the wings have opened again
        const tuck = keys(t, [[0, 0], [0.15, 1], [0.95, 1], [1.2, 0]]);
        stand(rig, { forward: -0.15 * lurch, pitch: 0.12 * cover, neck: { pitch: -0.3 * tuck } });
        const m = rig.mid;
        // the head draws back and down behind the wings, its snout against the chest
        rig.reach(new THREE.Vector3(m, 0.95, 0.58), tuck);
        // the wrists swing out and up around the head, meet in front of it (the right one over
        // the left, which lies closer to the chest), and swing out again on the way down
        const wrists = {
            L: [STANCE_WRIST(m, 1), [m + 0.55, 1.45, 0.8], [m + 0.04, 1.3, 0.66]],
            R: [STANCE_WRIST(m, -1), [m - 0.55, 1.45, 0.95], [m + 0.1, 1.36, 0.98]],
        };
        for (const [side, s] of SIDES) {
            const [down, out, closed] = wrists[side];
            const at = new THREE.Vector3(...keys(t, [[0, down], [0.1, out], [0.2, closed], [0.8, closed], [0.95, out], [1.02, out], [1.2, down]]));
            // the fingers swing from their folded stance to hanging down, and back
            const hang = (i) => new THREE.Vector3(s * (0.05 + i * 0.13), -0.6, 0.35 - i * 0.1).normalize();
            const fingers = (i) => rig.foldedFinger(side, i).lerp(hang(i), drape);
            const edge = rig.foldedEdge(side).lerp(new THREE.Vector3(m + s * 0.3, 0.7, 0.1), cover);
            rig.placeWing(side, at, fingers, edge);
        }
        rig.tail({ sway: 0.25 * cover, lift: -0.1 * cover });
    },
};

/** Flying: wings spread and beating, legs hanging. Loops once per wing beat. */
export const fly = {
    name: "fly",
    duration: 0.5,
    loop: true,
    airborne: true,
    pose(t, rig) {
        const beat = Math.sin((t / 0.5) * Math.PI * 2);
        rig.airborne = true;
        rig.body({ pitch: -0.05 + beat * 0.04, lift: beat * 0.03 });
        rig.neck({ pitch: 0.15 - beat * 0.05 });
        rig.jaw(0.3);
        for (const [side] of SIDES) rig.wing(side, { raise: 0.45 * beat - 0.65, twist: 0.25 * Math.cos((t / 0.5) * Math.PI * 2), spread: 0.3 });
        rig.tail({ lift: -0.05 * beat, wave: (t / 0.5) * Math.PI * 2, waveSize: 0.08 });
    },
};

export const DRAGON_CLIPS = [idle, rear, bite, biteBlocked, guard, fly];
