// The dwarves' own clips, besides the ones that come with their models.
import * as THREE from "three";
import falls from "./dwarf-falls.json";

/** How high the dwarves' miniature bases stand. */
const BASE_TOP = 0.09;

/** How far a fallen dwarf's base has sunk into the ground (0..1), `t` seconds after the blow. */
export function fallSink(t) {
    const x = THREE.MathUtils.clamp((t - 0.12) / 0.38, 0, 1);
    return x * x * (3 - 2 * x);
}

/** How high the ground under a falling dwarf is: the top of his base until it has sunk away. */
export const fallGround = (t) => BASE_TOP * (1 - fallSink(t));

const SMALLEST = 32767;

/** Packs numbers between -`range` and `range` into 16 bits each, as base64. */
export function pack(numbers, range) {
    const ints = Int16Array.from(numbers, (x) => Math.round((x / range) * SMALLEST));
    return btoa(String.fromCharCode(...new Uint8Array(ints.buffer)));
}

function unpack(text, range) {
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    return Float32Array.from(new Int16Array(bytes.buffer), (x) => (x / SMALLEST) * range);
}

/** The furthest a recorded bone moves from its parent, in the model's units. */
export const FALL_RANGE = 8;

/** Dwarf i's death as a clip: the recorded ragdoll (see falls.js). It starts as the killing blow lands. */
export function fallClip(i) {
    const { times, bones } = falls[i];
    const tracks = [];
    for (const [name, { q, p }] of Object.entries(bones)) {
        const values = unpack(q, 1);
        // a bone that keeps its rotation is recorded once
        const at = values.length === 4 ? [0] : times;
        tracks.push(new THREE.QuaternionKeyframeTrack(name + ".quaternion", at, values));
        if (p) tracks.push(new THREE.VectorKeyframeTrack(name + ".position", times, unpack(p, FALL_RANGE)));
    }
    return new THREE.AnimationClip("Fall", times[times.length - 1], tracks);
}

/** When dwarf i's body hits the ground, in seconds into his fall. */
export const fallLands = (i) => falls[i].lands;
