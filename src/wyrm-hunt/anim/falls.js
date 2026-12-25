// How each dwarf dies: the settings of the ragdoll (ragdoll.js) that `run.mjs falls` records
// into dwarf-falls.json. The game loads only the recording (see dwarf-clips.js).
import * as THREE from "three";
import { fallGround } from "./dwarf-clips.js";
import { dropRagdoll } from "./ragdoll.js";

const vec = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * The killing blow, from the dragon in front of him (+Z): it lifts him off his feet and throws
 * him back, away from it. He goes limp in the air (his muscles' pull falls away over `slack`
 * seconds) and what he holds flies out of his hands. The Archer's crossbow and the Warden's axe were
 * beside the jaws that held him: they leave his hand at once and to his right, or they would fly
 * through the snout (look.mjs contacts, KINDS=death). The numbers come from trying thousands of
 * throws and keeping, for each dwarf, one that ends beside the middle of his hex, where another
 * dwarf can step, with his limbs lying as they would. By dwarf, so that they end differently: the
 * Archer crumples on his side, the Warden is spun round onto his face, his shield beside his head,
 * and the Netter ends on his back, sprawled askew over his net: lying straight, he would look like
 * a living dwarf from his feet. The least change to the clips, even to how their numbers are rounded, tips him over
 * another way: then try throws near these again.
 */
const FALLS = [
    {
        velocity: vec(0.767, 0.875, -0.041),
        spin: vec(-4.735, 3.423, -1.147),
        kicks: { head: vec(-0.14, 0.908, 1.081), lowerlegl: vec(-0.286, 0.004, 0.645), lowerlegr: vec(-1.115, 0.915, 0.666), upperarmr: vec(-2.024, 1.43, -1.303), lowerarmr: vec(-1.737, -0.568, -0.053) },
        slack: 0.14,
        drops: {
            handslotr: { at: 0.02, velocity: vec(-1.41, -0.647, 0.243), spin: vec(3.23, 1.324, 0.027) },
        },
    },
    {
        velocity: vec(-0.362, 1.844, -0.31),
        spin: vec(-1.213, 2.906, -2.82),
        kicks: { head: vec(0.825, -0.101, 0.846), lowerlegl: vec(0.308, 0.267, -0.696), lowerlegr: vec(0.39, 0.107, -0.77) },
        slack: 0.16,
        drops: {
            handslotr: { at: 0.02, velocity: vec(-1.712, -0.687, -0.481), spin: vec(1.454, -3.191, 3.254) },
            handslotl: { at: 0.15, velocity: vec(0.179, -0.466, 0.435), spin: vec(-3.596, 0.63, 0.608) },
        },
    },
    {
        velocity: vec(-0.016, 1.639, -0.328),
        spin: vec(-1.061, -3.006, -1.633),
        kicks: { head: vec(-0.64, 0.062, -0.388), lowerlegl: vec(0.255, 0.217, 0.175), lowerlegr: vec(0.148, 0.323, 0.269) },
        slack: 0.34,
        drops: {
            handslotr: { at: 0.12, velocity: vec(0.664, 0.144, 0.576), spin: vec(1.009, 2.884, -2.599) },
            handslotl: { at: 0.16, velocity: vec(-0.319, -0.203, 0.823), spin: vec(1.701, -0.683, -1.466) },
        },
    },
].map(({ slack, ...fall }) => ({ ...fall, clip: "Hit_B", clipFrom: 0.1, length: 2.4, muscle: (t) => 16 * Math.exp(-t / slack) + 0.1, ground: fallGround }));

/** Lets dwarf i ({ root, bones, mixer }) fall and returns the recording (see dropRagdoll). */
export function makeFall(dwarf, clips, i) {
    return dropRagdoll(dwarf, clips, FALLS[i]);
}
