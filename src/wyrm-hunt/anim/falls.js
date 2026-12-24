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
 * Archer crumples on his side, the Warden is spun round onto his face, his shield beside his head,
 * and the Netter ends on his back, sprawled askew over his net: lying straight, he would look like
 * a living dwarf from his feet.
 */
const FALLS = [
    {
        velocity: vec(0.34, 1.2, -0.23),
        spin: vec(-3.73, 2.82, -0.68),
        kicks: { head: vec(-0.14, 0.89, 1.05), lowerlegl: vec(-0.32, 0.02, 0.79), lowerlegr: vec(-1, 0.87, 0.54) },
        slack: 0.14,
        drops: {
            handslotr: { at: 0.16, velocity: vec(-0.94, 0.9, 0.45), spin: vec(0.2, -2.91, 1.39) },
        },
    },
    {
        velocity: vec(-0.36, 1.84, -0.31),
        spin: vec(-1.2, 2.89, -2.88),
        kicks: { head: vec(0.82, -0.1, 0.85), lowerlegl: vec(0.29, 0.26, -0.67), lowerlegr: vec(0.36, 0.1, -0.81) },
        slack: 0.16,
        drops: {
            handslotr: { at: 0.22, velocity: vec(0.77, 0.21, 0.44), spin: vec(-3.4, 1.81, -1.29) },
            handslotl: { at: 0.15, velocity: vec(0.17, -0.49, 0.44), spin: vec(-3.55, 0.63, 0.61) },
        },
    },
    {
        velocity: vec(-0.02, 1.64, -0.31),
        spin: vec(-1.06, -2.98, -1.64),
        kicks: { head: vec(-0.59, 0.02, -0.46), lowerlegl: vec(0.25, 0.22, 0.14), lowerlegr: vec(0.11, 0.31, 0.27) },
        slack: 0.34,
        drops: {
            handslotr: { at: 0.12, velocity: vec(0.63, 0.15, 0.59), spin: vec(1, 3.15, -2.9) },
            handslotl: { at: 0.16, velocity: vec(-0.35, -0.18, 0.86), spin: vec(1.67, -0.69, -1.64) },
        },
    },
].map(({ slack, ...fall }) => ({ ...fall, clip: "Hit_B", clipFrom: 0.1, length: 2.4, muscle: (t) => 16 * Math.exp(-t / slack) + 0.1, ground: fallGround }));

/** Lets dwarf i ({ root, bones, mixer }) fall and returns the recording (see dropRagdoll). */
export function makeFall(dwarf, clips, i) {
    return dropRagdoll(dwarf, clips, FALLS[i]);
}
