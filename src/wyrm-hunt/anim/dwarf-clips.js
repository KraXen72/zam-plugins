// The dwarves' own clips, besides the ones that come with their models.
import * as THREE from "three";
import { BOWSTRING, LOADED_BOLT } from "../board/models.js";
import recorded from "./dwarf-falls.json";
import { unpack } from "./recording.js";

/** How high the dwarves' miniature bases stand. */
const BASE_TOP = 0.09;

/** How far a fallen dwarf's base has sunk into the ground (0..1), `t` seconds after the blow. */
export function fallSink(t) {
    const x = THREE.MathUtils.clamp((t - 0.12) / 0.38, 0, 1);
    return x * x * (3 - 2 * x);
}

/** How high the ground under a falling dwarf is: the top of his base until it has sunk away. */
export const fallGround = (t) => BASE_TOP * (1 - fallSink(t));

/** The furthest a recorded bone moves from its parent, in the model's units. */
export const FALL_RANGE = 8;

/** Dwarf i's death as a clip: the recorded ragdoll (see falls.js). It starts as the killing blow lands. */
export function fallClip(i) {
    const { times, bones } = recorded.falls[i];
    const tracks = [];
    for (const [name, { q, p, s }] of Object.entries(bones)) {
        const values = unpack(q, 1);
        // a bone that keeps its rotation is recorded once
        const at = values.length === 4 ? [0] : times;
        tracks.push(new THREE.QuaternionKeyframeTrack(name + ".quaternion", at, values));
        if (p) tracks.push(new THREE.VectorKeyframeTrack(name + ".position", times, unpack(p, FALL_RANGE)));
        if (s) tracks.push(new THREE.VectorKeyframeTrack(name + ".scale", times, unpack(s, 1)));
    }
    return new THREE.AnimationClip("Fall", times[times.length - 1], tracks);
}

/** When dwarf i's body hits the ground, in seconds into his fall. */
export const fallLands = (i) => recorded.falls[i].lands;

/** The Archer's shot: `clip` with the string gone forward and the bolt off the deck. */
export function shootClip(clip) {
    const shot = clip.clone();
    shot.tracks.push(new THREE.NumberKeyframeTrack(BOWSTRING + ".morphTargetInfluences", [0], [0]), new THREE.VectorKeyframeTrack(LOADED_BOLT + ".scale", [0], [0, 0, 0]));
    return shot;
}
