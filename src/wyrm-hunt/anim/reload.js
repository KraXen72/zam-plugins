// The Archer's reload, posed frame by frame like the dragon's clips (see bake.js) on top of his
// idle stance. The game plays the recording of it (see recording.js).
//
// He stands the crossbow on its nose with his foot in its stirrup and the stock against his
// leg, takes the string in both hands and hauls it up to the catch with his legs and back, lays
// a new bolt on the deck and takes the crossbow up again.
//
// Positions are in metres in the dwarf's own frame: he stands at the origin on y 0 (the top of
// his base) and faces +Z, his left on +X. Offsets are keyed with `keys`, which eases in and
// out of every key.
import * as THREE from "three";
import { BOWSTRING, LOADED_BOLT, STRING_DRAW, STRING_MIDDLE } from "../board/models.js";
import { FPS, keys } from "./bake.js";
import { X, Y, limb, setWorldQuaternion, solveLimb, turn } from "./rig.js";

const RELOAD_TIME = 3.1;
/** When the string starts to move, and when it snaps onto the catch. */
const PULL = 0.95;
const CATCH = 1.75;
/** When the new bolt lies on the deck. */
const LAID = 2.4;

/** The planted crossbow: where its nose stands, beside his right foot, and which way its stock leans from there, against his leg. */
const NOSE = new THREE.Vector3(-0.13, 0.015, 0.25);
const STOCK_LEAN = new THREE.Vector3(-0.04, 0.8, -0.42).normalize();
/** How far ahead of its middle the crossbow's nose is, in its own units. */
const BOW_NOSE = 1;
/** How far to each side of the deck his hands take the string, in the crossbow's own units. */
const GRIP_APART = 0.24;
/** Where he carries his spare bolts: at his left hip. */
const QUIVER = new THREE.Vector3(0.17, 0.2, 0.02);

/** The transform of a crossbow standing on its nose at NOSE: its deck faces away from him, so its underside leans on his leg. */
function plantedBow(unit) {
    const z = STOCK_LEAN.clone().negate();
    const y = new THREE.Vector3(0, 0, 1);
    y.addScaledVector(z, -y.dot(z)).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    const turned = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    const at = NOSE.clone().addScaledVector(z, -BOW_NOSE * unit);
    return { at, turned };
}

/** How far the string is drawn, `t` seconds into the reload (0 at rest, 1 on the catch): a first tug that gives a little, then the heave. */
const drawAt = (t) =>
    keys(t, [
        [PULL, 0],
        [PULL + 0.2, 0.32],
        [PULL + 0.34, 0.24],
        [CATCH - 0.05, 1.06],
        [CATCH + 0.06, 1],
    ]);

/**
 * The reload as a clip for the Archer ({ root, bones }, with the crossbow in his right hand).
 * `idle` is the clip he stands in: he starts and ends in its first pose. Leaves his bones as
 * they were.
 */
export function reloadClip({ root, bones }, idle) {
    const all = Object.values(bones);
    const before = all.map((bone) => [bone, bone.position.clone(), bone.quaternion.clone()]);
    const parent = root.parent;
    const stood = root.position.clone();
    parent?.remove(root);
    root.position.set(0, 0, 0);

    const mixer = new THREE.AnimationMixer(root);
    mixer.clipAction(idle).play();
    mixer.setTime(0);
    root.updateMatrixWorld(true);
    const rest = all.map((bone) => [bone, bone.position.clone(), bone.quaternion.clone()]);

    const limbs = {
        l: limb(bones.upperarml, bones.lowerarml, bones.wristl),
        r: limb(bones.upperarmr, bones.lowerarmr, bones.wristr),
        legl: limb(bones.upperlegl, bones.lowerlegl, bones.footl),
        legr: limb(bones.upperlegr, bones.lowerlegr, bones.footr),
    };
    const at = (bone) => bone.getWorldPosition(new THREE.Vector3());
    const feet = ["l", "r"].map((side) => ({ side, foot: bones["foot" + side], at: at(bones["foot" + side]), q: bones["foot" + side].getWorldQuaternion(new THREE.Quaternion()) }));
    const slot = bones.handslotr;
    const slotRest = slot.position.clone();
    const palmRest = { l: bones.handslotl.position.clone(), r: slotRest };
    const crossbow = slot.children.find((o) => o.getObjectByName(BOWSTRING));
    const held = { at: at(crossbow), turned: crossbow.getWorldQuaternion(new THREE.Quaternion()) };
    const unit = crossbow.getWorldScale(new THREE.Vector3()).x;
    const planted = plantedBow(unit);
    crossbow.updateMatrix();
    const slotInBow = crossbow.matrix.clone().invert();

    const moved = ["hips", "spine", "chest", "head", "upperarml", "lowerarml", "upperarmr", "lowerarmr", "handslotr", "upperlegl", "lowerlegl", "footl", "upperlegr", "lowerlegr", "footr"].map((name) => bones[name]);
    const values = moved.map(() => []);
    const hipsAt = [];
    const slotAt = [];
    const times = [];

    /** Bends an arm so its palm reaches `target`, as far as `weight` says; the elbow points out and down. */
    const reach = (side, target, weight) => {
        const wrist = bones["wrist" + side];
        const hand = bones["hand" + side];
        const palm = () => hand.localToWorld(palmRest[side].clone());
        const goal = palm().lerp(target, weight);
        const elbow = new THREE.Vector3(side === "l" ? 0.8 : -0.8, -0.35, -0.5);
        const aimAt = goal.clone();
        // the palm lies beyond the wrist, so where the wrist goes is found in a few steps
        for (let pass = 0; pass < 4; pass++) {
            if (weight > 0) solveLimb(limbs[side], at(wrist).add(aimAt).sub(palm()), elbow);
        }
    };

    const frames = Math.round(RELOAD_TIME * FPS);
    for (let f = 0; f <= frames; f++) {
        const t = f / FPS;
        for (const [bone, p, q] of rest) {
            bone.position.copy(p);
            bone.quaternion.copy(q);
        }
        root.updateMatrixWorld(true);

        // the crossbow swings down onto its nose, and up again at the end
        const down = keys(t, [[0.05, 0], [0.55, 1], [LAID + 0.12, 1], [RELOAD_TIME - 0.08, 0]]);
        // he sinks down to the string, and stands up with it
        const crouch = keys(t, [[0.1, 0], [0.8, 1], [PULL, 1], [PULL + 0.2, 0.7], [PULL + 0.34, 0.85], [CATCH - 0.05, -0.1], [CATCH + 0.3, 0.15], [LAID, 0.3], [RELOAD_TIME - 0.2, 0]]);
        const lean = keys(t, [[0.1, 0], [0.8, 0.5], [PULL, 0.52], [PULL + 0.2, 0.34], [PULL + 0.34, 0.42], [CATCH - 0.05, -0.2], [CATCH + 0.3, 0.12], [LAID, 0.24], [RELOAD_TIME - 0.15, 0]]);
        const yaw = keys(t, [[0.1, 0], [0.6, -0.3], [LAID, -0.3], [RELOAD_TIME - 0.1, 0]]);
        const strain = keys(t, [[PULL + 0.3, 0], [PULL + 0.45, 1], [CATCH - 0.1, 1], [CATCH, 0]]) * Math.sin(t * 60) * 0.012;

        const drop = root.worldToLocal(new THREE.Vector3(0, -0.055 * crouch, -0.03 * Math.max(0, lean)));
        bones.hips.position.add(drop.applyQuaternion(bones.hips.parent.quaternion.clone().invert()));
        root.updateMatrixWorld(true);
        turn(bones.hips, Y, 0.4 * yaw);
        turn(bones.spine, Y, 0.6 * yaw);
        turn(bones.hips, X, 0.3 * lean);
        turn(bones.spine, X, 0.4 * lean + strain);
        turn(bones.chest, X, 0.3 * lean);
        // he looks down at his hands, and up again as he heaves
        turn(bones.head, X, -0.55 * lean);

        // his right foot steps into the stirrup
        const inStirrup = keys(t, [[0.4, 0], [0.7, 1], [LAID + 0.05, 1], [LAID + 0.4, 0]]);
        for (const { side, foot, at: spot, q } of feet) {
            const goal = spot.clone();
            if (side === "r") goal.add(new THREE.Vector3(-0.03 * inStirrup, 0.022 * inStirrup + 0.1 * inStirrup * (1 - inStirrup), 0.1 * inStirrup));
            solveLimb(limbs["leg" + side], goal, new THREE.Vector3(side === "l" ? 0.25 : -0.25, 0, 1));
            setWorldQuaternion(foot, q);
        }

        // where the crossbow is, and the points on it that his hands go to
        const bow = new THREE.Matrix4().compose(held.at.clone().lerp(planted.at, down), held.turned.clone().slerp(planted.turned, down), new THREE.Vector3().setScalar(unit));
        const draw = drawAt(t);
        const string = (side) => new THREE.Vector3(side * GRIP_APART, STRING_MIDDLE.y * 0.8, -STRING_DRAW * draw).applyMatrix4(bow);
        const slotWorld = bow.clone().multiply(slotInBow);
        const stock = new THREE.Vector3().setFromMatrixPosition(slotWorld);
        const deck = new THREE.Vector3(0, STRING_MIDDLE.y + 0.12, 0.1).applyMatrix4(bow);

        // the right hand lets the stock down, takes the string and goes back to the stock
        const rightOnString = keys(t, [[0.55, 0], [0.85, 1], [CATCH + 0.05, 1], [CATCH + 0.35, 0]]);
        reach("r", stock.lerp(string(1), rightOnString), keys(t, [[0, 0], [0.2, 1], [RELOAD_TIME - 0.25, 1], [RELOAD_TIME, 0]]));
        // the left takes the string, then a bolt from his hip, and lays it on the deck
        const toQuiver = keys(t, [[CATCH + 0.05, 0], [CATCH + 0.32, 1]]);
        const toDeck = keys(t, [[CATCH + 0.36, 0], [LAID, 1]]);
        const quiver = root.localToWorld(QUIVER.clone().divideScalar(root.scale.x));
        reach("l", string(-1).lerp(quiver, toQuiver).lerp(deck, toDeck), keys(t, [[0.45, 0], [0.85, 1], [LAID + 0.08, 1], [RELOAD_TIME - 0.1, 0]]));

        // the crossbow stays where it stands while the hand that holds it moves
        const inHand = bones.handr.matrixWorld.clone().invert().multiply(slotWorld);
        inHand.decompose(slot.position, slot.quaternion, new THREE.Vector3());

        times.push(t);
        moved.forEach((bone, i) => values[i].push(...bone.quaternion.toArray()));
        hipsAt.push(...bones.hips.position.toArray());
        slotAt.push(...slot.position.toArray());
    }

    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    for (const [bone, p, q] of before) {
        bone.position.copy(p);
        bone.quaternion.copy(q);
    }
    root.position.copy(stood);
    parent?.add(root);
    root.updateMatrixWorld(true);

    const tracks = moved.map((bone, i) => new THREE.QuaternionKeyframeTrack(bone.name + ".quaternion", times, values[i]));
    tracks.push(new THREE.VectorKeyframeTrack("hips.position", times, hipsAt), new THREE.VectorKeyframeTrack("handslotr.position", times, slotAt));
    tracks.push(new THREE.NumberKeyframeTrack(BOWSTRING + ".morphTargetInfluences", times, times.map(drawAt)));
    tracks.push(new THREE.VectorKeyframeTrack(LOADED_BOLT + ".scale", [0, LAID - 0.1, LAID], [0, 0, 0, 0, 0, 0, 3, 3, 3]));
    // the bones he does not move keep the idle's pose
    for (const track of idle.tracks) {
        if (tracks.some((mine) => mine.name === track.name)) continue;
        const still = track.clone();
        still.times = still.times.slice(0, 1);
        still.values = still.values.slice(0, track.getValueSize());
        tracks.push(still);
    }
    return new THREE.AnimationClip("Reload", RELOAD_TIME, tracks);
}
