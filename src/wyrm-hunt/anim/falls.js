// How each dwarf dies: the settings of the ragdoll (ragdoll.js) that `run.mjs falls` records
// into dwarf-falls.json. The game loads only the recording (see dwarf-clips.js).
import * as THREE from "three";
import { fallGround } from "./dwarf-clips.js";
import { dropRagdoll } from "./ragdoll.js";

const vec = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * The killing blow, from the dragon in front of him (+Z): it lifts him off his feet and throws
 * him back, away from it. He goes limp in the air (his muscles' pull falls away over `slack`
 * seconds) and what he holds flies out of his hands. The numbers come from trying many throws
 * and keeping, for each dwarf, one that ends beside the middle of his hex, where another dwarf
 * can step. By dwarf: the Archer lands flat on his back, the Warden is spun round onto
 * his face, over his shield, and the Netter sprawls across his net roll.
 */
const FALLS = [
    {
        velocity: vec(0.48, 1.6, -0.7),
        spin: vec(-3.35, 1.47, 1.07),
        kicks: { head: vec(0, 0, 0.5), lowerlegl: vec(0.25, 0.23, 0.03), lowerlegr: vec(0.03, 0.41, 0.1) },
        slack: 0.32,
        drops: { handslotr: { at: 0.22, velocity: vec(0.15, 0.4, 0.39), spin: vec(-0.32, 0.66, 2.1) } },
    },
    {
        velocity: vec(0.31, 0.97, -0.58),
        spin: vec(-2.64, -1.52, -0.99),
        kicks: { head: vec(0, 0, 0.5), lowerlegl: vec(0.09, 0.08, 0.75), lowerlegr: vec(-0.3, 0.2, 1.03) },
        slack: 0.24,
        drops: { handslotr: { at: 0.29, velocity: vec(-0.06, 0.53, 0.4), spin: vec(-1.67, 0.5, 1.01) }, handslotl: { at: 0.22, velocity: vec(0.5, 0.23, -0.05), spin: vec(0.42, -2.32, -2.41) } },
    },
    {
        velocity: vec(-0.06, 0.97, -0.45),
        spin: vec(-2.4, 1.64, 1.48),
        kicks: { head: vec(0, 0, 0.5), lowerlegl: vec(0.16, 0.37, 0.33), lowerlegr: vec(0.19, 0.09, 0.36) },
        slack: 0.24,
        drops: { handslotr: { at: 0.09, velocity: vec(-0.64, 0.07, 0.42), spin: vec(3.95, -1.05, 1.68) }, handslotl: { at: 0.13, velocity: vec(0.52, 0.28, 0.25), spin: vec(2.41, 1.79, -1.73) } },
    },
].map(({ slack, ...fall }) => ({ ...fall, clip: "Hit_B", clipFrom: 0.1, length: 2.4, muscle: (t) => 16 * Math.exp(-t / slack) + 0.4, ground: fallGround }));

/** Lets dwarf i ({ root, bones, mixer }) fall and returns the recording (see dropRagdoll). */
export function makeFall(dwarf, clips, i) {
    return dropRagdoll(dwarf, clips, FALLS[i]);
}
