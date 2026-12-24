// How a body gives way to a blow: a short push away from it that runs through hips, back, neck
// and head and springs back, posed on top of whatever clip plays. What the body is made of comes
// in a table (DRAGON_BODY), so every figure can have one.
import * as THREE from "three";
import { setWorldQuaternion, turn } from "./rig.js";

/** How strongly the spring is damped: at 0.5 it swings back past rest by a sixth of the push, once. */
const DAMPING = 0.5;
const DECAY = (Math.PI * 2 * DAMPING) / Math.sqrt(1 - DAMPING * DAMPING);
/** When the push is at its height, as a share of the spring's time, and how high the bare formula gets then. */
const PEAK_AT = Math.acos(DAMPING) / (Math.PI * 2);
const PEAK = Math.exp(-DECAY * PEAK_AT) * Math.sin(Math.PI * 2 * PEAK_AT);
/** How long the lightest and the heaviest blow (size 0 and 1) take to spring back, in seconds. */
const SPRING_TIME = [0.32, 0.54];
/** At most this many blows show at once; another takes the place of the oldest. */
const MOST_BLOWS = 4;

/**
 * How far a body is pushed `t` seconds after a blow that takes `length` seconds to spring back:
 * 0 before the blow, 1 at the height of the push, once a little below 0, and 0 again from
 * `length` on.
 */
export function recoil(t, length) {
    const u = t / length;
    if (u <= 0 || u >= 1) return 0;
    return (Math.exp(-DECAY * u) * Math.sin(Math.PI * 2 * u)) / PEAK;
}

/** How long a blow of `size` (0..1) takes to spring back, in seconds. */
export const recoilTime = (size) => SPRING_TIME[0] + (SPRING_TIME[1] - SPRING_TIME[0]) * size;

/** The dragon's neck from the shoulders up, and its head. */
export const DRAGON_NECK = ["Spine005", "Spine006", "Spine007", "Spine008", "Spine009", "SkullControl"];

/**
 * The dragon's body, for Reaction:
 *
 *   shift   the bone that carries the whole body, and how far a blow slides it over the feet
 *   chain   the parts from the hips to the head. Together the bones of a part lean `lean` radians
 *           away from a blow and twist `twist` radians to the side it drives them to; `lag` is how
 *           many seconds a part trails the blow. A part turns by at most √(lean² + twist²), and
 *           the head by what its parts add up to: 34 degrees, within the limit of 35
 *   limbs   what stands on the ground: the end of each limb stays where the clip puts it. One
 *           with a `ground` stands only while it is that close to the ground; lifted above it, it
 *           goes with the body. `skin` is the bone that spreads a wing's skin from its elbow
 *           to the flank: it keeps its direction too, so the skin does not fold through itself
 *
 * `low` and `high` say how much of a blow to the hips and of one to the head a part takes.
 */
export const DRAGON_BODY = {
    shift: { bone: "Root", reach: 0.1, low: 1, high: 0.7 },
    chain: [
        { bones: ["Spine002", "Spine003", "Spine004"], lean: 0.18, twist: 0.06, lag: 0, low: 0.5, high: 0.95 },
        { bones: DRAGON_NECK.slice(0, -1), lean: 0.18, twist: 0.14, lag: 0.02, low: 0.35, high: 1 },
        { bones: DRAGON_NECK.slice(-1), lean: 0.08, twist: 0.16, lag: 0.045, low: 0.3, high: 1 },
    ],
    limbs: [
        { bones: ["ThighL", "ShinL", "FootL"] },
        { bones: ["ThighR", "ShinR", "FootR"] },
        // the wings' wrists are its front feet
        ...["L", "R"].map((side) => ({
            bones: ["Arm" + side, "Forearm" + side, "Claw" + side],
            ground: 0.2,
            skin: "Elbow" + side + "001",
        })),
    ],
};
/** How much of its length a standing limb stretches to at most: a leg pulled straight would snap. */
const STRETCH = 0.995;
/** Over how much height a lifted limb is let go. */
const LETS_GO = 0.25;

const push = new THREE.Vector3();
const axis = new THREE.Vector3();
const facing = new THREE.Quaternion();
const root = new THREE.Vector3();
const joint = new THREE.Vector3();
const tip = new THREE.Vector3();
const goal = new THREE.Vector3();
const toRoot = new THREE.Vector3();
const toTip = new THREE.Vector3();
const hand = new THREE.Quaternion();

/** The blows a figure is reeling from, and the pose they give its body on top of its clip. */
export class Reaction {
    /** `model` stands on the ground, facing +Z; `bones` maps names to its bones; `body` is a table like DRAGON_BODY. */
    constructor(model, bones, body) {
        this.model = model;
        this.shift = { ...body.shift, bone: bones[body.shift.bone] };
        this.chain = body.chain.map((part) => ({ ...part, bones: part.bones.map((name) => bones[name]) }));
        this.limbs = body.limbs.map((limb) => {
            const [upper, lower, end] = limb.bones.map((name) => bones[name]);
            const keeps = [end, bones[limb.skin]].filter(Boolean).map((bone) => ({ bone, q: new THREE.Quaternion() }));
            return { upper, lower, end, keeps, ground: limb.ground ?? Infinity, at: new THREE.Vector3(), bent: new THREE.Vector3(), holds: 1 };
        });
        this.lag = Math.max(...body.chain.map((part) => part.lag));
        this.blows = [];
        // the bones it turns, with how the clip left them
        this.turned = [...this.chain.flatMap((part) => part.bones), ...this.limbs.flatMap((limb) => [limb.upper, limb.lower, ...limb.keeps.map(({ bone }) => bone)])].map((bone) => ({ bone, was: new THREE.Quaternion() }));
        this.stood = new THREE.Vector3();
        this.isPosed = false;
    }

    /**
     * A blow from the point `from` (in the world) lands at `time`: `size` (0..1) is how heavy it
     * is, `height` where it lands, from 0 at the hips to 1 at the head.
     */
    hit(time, from, size, height) {
        this.model.updateWorldMatrix(true, false);
        const away = this.model.getWorldPosition(new THREE.Vector3()).sub(from).setY(0);
        away.applyQuaternion(this.model.getWorldQuaternion(facing).invert()).normalize();
        this.blows.push({ time, length: recoilTime(size), x: away.x * size, z: away.z * size, height });
        if (this.blows.length > MOST_BLOWS) this.blows.shift();
    }

    /** Whether the body is still springing back at `time`. */
    isActive(time) {
        return this.blows.some((blow) => time - blow.time < blow.length + this.lag);
    }

    /** Forgets every blow. */
    clear() {
        this.release();
        this.blows.length = 0;
    }

    /** How far the blows push a part of the body (a shift or a part of the chain) at `time`, in the model's frame: at most 1 long. */
    pushOn({ low, high, lag = 0 }, time) {
        push.set(0, 0, 0);
        for (const blow of this.blows) {
            const share = (low + (high - low) * blow.height) * recoil(time - lag - blow.time, blow.length);
            push.x += share * blow.x;
            push.z += share * blow.z;
        }
        return push.clampLength(0, 1);
    }

    /** Puts the bones back as the clip left them. Call it before the clip poses them again: a mixer writes only what has changed in the clip. */
    release() {
        if (!this.isPosed) return;
        this.isPosed = false;
        for (const { bone, was } of this.turned) bone.quaternion.copy(was);
        this.shift.bone.position.copy(this.stood);
    }

    /** Poses the blows at `time` on top of the clip. Call it after the clip has posed the bones, with the last pose released. */
    pose(time) {
        if (!this.blows.length) return;
        if (!this.isActive(time)) {
            this.blows.length = 0;
            return;
        }
        this.isPosed = true;
        for (const { bone, was } of this.turned) was.copy(bone.quaternion);
        this.stood.copy(this.shift.bone.position);
        this.model.getWorldQuaternion(facing);
        const groundLevel = this.model.getWorldPosition(root).y;
        for (const limb of this.limbs) {
            limb.end.getWorldPosition(limb.at);
            limb.holds = 1 - THREE.MathUtils.smoothstep(limb.at.y - groundLevel, limb.ground, limb.ground + LETS_GO);
            limb.upper.getWorldPosition(root);
            limb.bent.subVectors(limb.lower.getWorldPosition(joint), root).projectOnPlane(axis.subVectors(limb.at, root).normalize());
            for (const { bone, q } of limb.keeps) bone.getWorldQuaternion(q);
        }

        const { bone: carrier, reach } = this.shift;
        moveBone(carrier, this.pushOn(this.shift, time).multiplyScalar(reach).applyQuaternion(facing));
        // the legs hold the body back, and down, where it would pull them off their feet
        for (const { upper, lower, end, at, ground } of this.limbs) {
            if (ground < Infinity) continue;
            upper.getWorldPosition(root);
            lower.getWorldPosition(joint);
            const length = STRETCH * (root.distanceTo(joint) + joint.distanceTo(end.getWorldPosition(tip)));
            const over = push.subVectors(at, root).length() - length;
            if (over > 0) moveBone(carrier, push.setLength(over));
        }
        for (const part of this.chain) {
            this.pushOn(part, time);
            // it leans over the way it is pushed, and turns its front to that side
            axis.set(part.lean * push.z, part.twist * push.x, -part.lean * push.x).applyQuaternion(facing);
            const angle = axis.length() / part.bones.length;
            if (!angle) continue;
            axis.normalize();
            for (const bone of part.bones) turn(bone, axis, angle);
        }
        for (const limb of this.limbs) holdLimb(limb);
    }
}

/** Moves `bone` and all it carries by `offset` (in the world). */
function moveBone(bone, offset) {
    bone.getWorldPosition(goal).add(offset);
    bone.position.copy(bone.parent.worldToLocal(goal));
}

/**
 * Brings the end of a limb back to where the clip had it (`at`, and what it `keeps` turned as it
 * was), as far as it `holds` (0..1), by bending its middle joint and swinging the whole limb, the
 * joint still pointing the way it was `bent`. A limb whose end is there already does not move.
 */
function holdLimb({ upper, lower, end, keeps, at, bent, holds }) {
    if (!holds) return;
    upper.getWorldPosition(root);
    lower.getWorldPosition(joint);
    goal.copy(end.getWorldPosition(tip)).lerp(at, holds);

    toRoot.subVectors(root, joint);
    toTip.subVectors(tip, joint);
    const [a, b] = [toRoot.length(), toTip.length()];
    const reach = THREE.MathUtils.clamp(goal.distanceTo(root), Math.abs(a - b), a + b);
    const bend = Math.acos(THREE.MathUtils.clamp((a * a + b * b - reach * reach) / (2 * a * b), -1, 1));
    turn(lower, axis.crossVectors(toRoot, toTip).normalize(), bend - toRoot.angleTo(toTip));

    toTip.subVectors(end.getWorldPosition(tip), root).normalize();
    goal.sub(root).normalize();
    turn(upper, axis.crossVectors(toTip, goal).normalize(), toTip.angleTo(goal));
    // the way to the end is now the hinge about which the joint swings back
    toRoot.subVectors(lower.getWorldPosition(joint), root).projectOnPlane(goal);
    toTip.copy(bent).projectOnPlane(goal);
    const side = Math.sign(axis.crossVectors(toRoot, toTip).dot(goal));
    turn(upper, goal, side * toRoot.angleTo(toTip) * holds);
    for (const { bone, q } of keeps) setWorldQuaternion(bone, bone.getWorldQuaternion(hand).slerp(q, holds));
}
