// How each dwarf dies: the settings of the ragdoll (ragdoll.js) that `run.mjs falls` records
// into dwarf-falls.json. The game loads only the recording (see dwarf-clips.js).
import * as THREE from "three";
import { fallGround } from "./dwarf-clips.js";
import { dropRagdoll } from "./ragdoll.js";

const vec = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * The killing blow, from the dragon in front of him (+Z): it lifts him off his feet and throws
 * him over backwards, away from it. He goes limp in the air (his muscles' pull falls away over `slack`
 * seconds) and what he holds flies out of his hands. The numbers come from trying thousands of
 * throws and keeping, for each dwarf, one that ends beside the middle of his hex, where another
 * dwarf can step, with his limbs lying as they would. By dwarf, so that they end differently: the
 * Archer is flung onto his side and crumples there, the Warden comes down on his feet once more,
 * then topples onto his face beside his shield, and the Netter ends on his back, spread out on his net.
 */
const FALLS = [
    {
        velocity: vec(0.36, 1.31, -0.11),
        spin: vec(-2.94, 1.19, -2.01),
        kicks: { head: vec(0.29, 0.49, 0.78), lowerlegl: vec(0.43, 0.68, 0.6), lowerlegr: vec(-0.2, 0.21, 0.94) },
        slack: 0.11,
        drops: {
            handslotr: { at: 0.09, velocity: vec(-1.04, 1.24, 0.45), spin: vec(0, -3.06, 1.75) },
        },
    },
    {
        velocity: vec(-0.23, 1.26, 0.52),
        spin: vec(-1.06, 3.56, -1.97),
        kicks: { head: vec(0.17, -0.3, 1.2), lowerlegl: vec(0.64, -0.75, 0.38), lowerlegr: vec(0.45, 0.26, 0.85) },
        slack: 0.33,
        drops: {
            handslotr: { at: 0.17, velocity: vec(0.51, 0.4, -0.31), spin: vec(0.9, -0.9, -0.55) },
            handslotl: { at: 0.21, velocity: vec(-0.76, -0.38, -0.77), spin: vec(2.96, 0.25, 0.4) },
        },
    },
    {
        velocity: vec(0.24, 1.02, -0.11),
        spin: vec(-1.41, 2.11, 3.17),
        kicks: { head: vec(0.28, -0.97, 0.21), lowerlegl: vec(1, -0.08, 0.52), lowerlegr: vec(0.39, 0.39, -0.05) },
        slack: 0.17,
        drops: {
            handslotr: { at: 0.23, velocity: vec(0.59, -0.01, 0.43), spin: vec(3.55, 1.13, -2.11) },
            handslotl: { at: 0.2, velocity: vec(-0.53, 0.02, 0.98), spin: vec(2.8, -3.45, 3.2) },
        },
    },
].map(({ slack, ...fall }) => ({ ...fall, clip: "Hit_B", clipFrom: 0.1, length: 2.4, muscle: (t) => 16 * Math.exp(-t / slack) + 0.4, ground: fallGround }));

/** Lets dwarf i ({ root, bones, mixer }) fall and returns the recording (see dropRagdoll). */
export function makeFall(dwarf, clips, i) {
    return dropRagdoll(dwarf, clips, FALLS[i]);
}
