// How each dwarf dies: the settings of the ragdoll (ragdoll.js) that `run.mjs falls` records
// into dwarf-falls.json. The game loads only the recording (see dwarf-clips.js).
import * as THREE from "three";
import { fallGround } from "./dwarf-clips.js";
import { dropRagdoll } from "./ragdoll.js";

const vec = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * The killing blow, from the dragon in front of him (+Z): it lifts him off his feet and throws
 * him back, away from it. He goes limp in the air (his muscles' pull falls away over `slack`
 * seconds) and what he holds flies out of his hands. The numbers come from trying thousands of
 * throws and keeping, for each dwarf, one that ends beside the middle of his hex, where another
 * dwarf can step, with his limbs lying as they would. By dwarf, so that they end differently: the
 * Archer crumples on his side, the Warden is spun round onto his face, one arm on his shield, and
 * the Netter ends on his back, his net spread out under him.
 */
const FALLS = [
    {
        velocity: vec(0.56, 1.47, -0.31),
        spin: vec(-3.54, 2.16, -0.55),
        kicks: { head: vec(0.26, 0.66, 0.88), lowerlegl: vec(-0.12, 0.34, 0.46), lowerlegr: vec(-0.64, 0.82, 0.49) },
        slack: 0.13,
        drops: {
            handslotr: { at: 0.17, velocity: vec(-0.73, 0.83, 0.38), spin: vec(0.06, -3.32, 1.68) },
        },
    },
    {
        velocity: vec(0.11, 1.74, -0.27),
        spin: vec(-1.37, 3.04, -2.62),
        kicks: { head: vec(0.57, -0.08, 0.49), lowerlegl: vec(0.08, 0.17, -0.54), lowerlegr: vec(0.24, 0.23, -0.39) },
        slack: 0.16,
        drops: {
            handslotr: { at: 0.24, velocity: vec(0.68, 0.6, 0.49), spin: vec(-3.13, 1.8, -1.36) },
            handslotl: { at: 0.18, velocity: vec(0.39, -0.13, 0.09), spin: vec(-3.76, 0.57, 0.65) },
        },
    },
    {
        velocity: vec(-0.44, 0.48, -0.51),
        spin: vec(-0.83, -2.67, -1.88),
        kicks: { head: vec(-0.58, 0.1, 0.19), lowerlegl: vec(0.72, 0.34, 0.47), lowerlegr: vec(-0.61, 0.33, 0.86) },
        slack: 0.29,
        drops: {
            handslotr: { at: 0.13, velocity: vec(0.46, 0.25, 0.79), spin: vec(1.1, 3.4, -2.81) },
            handslotl: { at: 0.18, velocity: vec(-0.33, -0.19, 0.6), spin: vec(2.02, -0.2, -1.61) },
        },
    },
].map(({ slack, ...fall }) => ({ ...fall, clip: "Hit_B", clipFrom: 0.1, length: 2.4, muscle: (t) => 16 * Math.exp(-t / slack) + 0.4, ground: fallGround }));

/** Lets dwarf i ({ root, bones, mixer }) fall and returns the recording (see dropRagdoll). */
export function makeFall(dwarf, clips, i) {
    return dropRagdoll(dwarf, clips, FALLS[i]);
}
