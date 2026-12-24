// What hangs loose on a dwarf (his beard, the skirts of his coat, the Netter's net) swings along as he
// moves. Each hangs like a pendulum from a bone of his: its tip lags behind when he sets off, swings
// on when he stops, and hangs straight down when he leans. It only ever swings away from him, never
// into him, and comes to rest soon after he does.

import * as THREE from "three";
import { smooth } from "./geometry.js";

/** Where the net hangs from his back, in the frame of the chest bone: his shoulders. */
export const NET_TOP = new THREE.Vector3(0, 0.225, -0.325);

/**
 * How each thing swings. The bone `from` carries it, and it is `long` in the units of the model.
 * `forward` and `aside` are how far it swings from where it hangs at rest, in radians: forward from the
 * least to the most, and to either side. `pull` is how quickly it swings back (radians a second),
 * `damping` how soon that dies away (1: without swinging past), `air` how much of his speed holds it
 * back, and `droops` how far it follows the plumb line when he leans.
 */
export const HANGING = {
    beard: { from: "chest", long: 0.5, forward: [0, 0.42], aside: 0.2, pull: 10, damping: 0.36, air: 0.25, droops: 0.8 },
    skirt: { from: "hips", long: 0.32, forward: [-0.36, 0.26], aside: 0.28, pull: 12, damping: 0.38, air: 0.3, droops: 0.4 },
    net: { from: "chest", long: 0.88, forward: [-0.75, 0], aside: 0.3, pull: 8, damping: 0.34, air: 1.2, droops: 0.5 },
};

/** By how much of the way it swings the skirt also widens: its hem hangs as far below his belt as it stands out from him. */
const SKIRT_WIDENS = 0.85;

/** The net's morph targets: the way each of its points goes when it swings by a right angle to his left or back, and, to keep its length, up. */
export const NET_SWINGS = { aside: 0, back: 1, up: 2 };

/** The longest step it is worked out in, in seconds. */
const STEP = 1 / 120;
/** Whoever is this far from where he was in the last frame was put there, and nothing swings. */
const PUT_ELSEWHERE = 0.6;
/** Slower than this (in lengths a second) it only stirs with his breath; for QUIET seconds, and it hangs still. */
const STIRS = 0.12;
const QUIET = 0.2;
/** Lying down, he lies on it: it swings freely only while his back is this upright (the height of a unit of it). */
const LIES = 0.15;
const STANDS = 0.6;
/** No knot of the net hangs lower than this in the world: the top of his base, and half a stone. */
const LOWEST = 0.13;
/** How far behind his shoulders its hem hangs at rest, in the units of the model (see addWornNet in models.js). */
const HEM_BEHIND = 0.24;
/** The most of its length by which it is gathered up for that. */
const MOST_GATHERED = 0.4;
/**
 * The beard stays behind his arms and what they hold before his chest: how far its front reaches out from
 * the line it hangs along, together with an arm or a weapon, how far down it reaches, and how far to
 * the side of it something is still, and no more, in its way. In the units of the model.
 */
const BEARD_FRONT = { arm: 0.25, weapon: 0.35 };
const BEARD_LONG = 0.65;
const BEARD_CLEAR = [0.16, 0.32];

const DOWN = new THREE.Vector3(0, -1, 0);
const pivot = new THREE.Vector3();
const goal = new THREE.Vector3();
const way = new THREE.Vector3();
const pull = new THREE.Vector3();
const free = new THREE.Vector3();
const turned = new THREE.Quaternion();
const turning = new THREE.Quaternion();
const back = new THREE.Quaternion();
const size = new THREE.Vector3();
const inChest = new THREE.Matrix4();

/** How freely it all swings (0..1) with his back so `upright` (see LIES). */
const freedom = (upright) => smooth((upright - LIES) / (STANDS - LIES));

/** One thing that hangs from `bone`, as an entry of HANGING says. `forward` and `aside` are how far it has swung now, in radians. */
export class Pendulum {
    constructor(bone, at, { long, forward, aside, pull, damping, air, droops }) {
        Object.assign(this, { bone, at, long, most: { forward, aside }, pull, damping, air, droops });
        this.tip = new THREE.Vector3();
        this.speed = new THREE.Vector3();
        // where it hung from, and where its tip would come to rest, in the last frame
        this.pivot = new THREE.Vector3();
        this.goal = new THREE.Vector3();
        this.turned = new THREE.Quaternion();
        // how far forward it can swing before it meets something
        this.room = forward[1];
        this.clear();
    }

    /** Hangs it still; it starts from there wherever he is next. */
    clear() {
        this.forward = this.aside = 0;
        this.room = this.most.forward[1];
        this.quiet = QUIET;
        this.isPlaced = false;
    }

    /** Whether it still swings. */
    get isSwinging() {
        return this.quiet < QUIET;
    }

    /** Swings it on by `dt` seconds, with `room` to swing forward (radians), as far as it is `loose` (0..1). The world matrix of its bone is that of this frame. */
    swing(dt, loose = 1, room = this.most.forward[1]) {
        const { bone, tip, speed } = this;
        bone.matrixWorld.decompose(pivot, turned, size);
        const long = this.long * size.y;
        pivot.copy(this.at).applyMatrix4(bone.matrixWorld);
        const reach = loose * freedom(1 - 2 * (turned.x * turned.x + turned.z * turned.z));
        goal.copy(DOWN).applyQuaternion(turned).lerp(DOWN, this.droops * reach).normalize().multiplyScalar(long).add(pivot);

        if (!this.isPlaced || pivot.distanceTo(this.pivot) > PUT_ELSEWHERE) {
            this.isPlaced = true;
            this.pivot.copy(pivot);
            this.turned.copy(turned);
            tip.copy(goal);
            this.room = room;
            this.hold(pivot, turned, long, reach);
            this.goal.copy(goal);
            speed.set(0, 0, 0);
            this.quiet = QUIET;
            return;
        }
        const steps = Math.ceil(dt / STEP - 1e-6);
        const h = dt / steps;
        const [stiffness, drag] = [this.pull * this.pull, 2 * this.damping * this.pull];
        // his own speed there, of which the air takes a share
        const carried = goal.sub(this.goal).multiplyScalar(1 / dt);
        const from = this.pivot;
        pivot.sub(from).multiplyScalar(1 / steps);
        const closer = (room - this.room) / steps;
        for (let k = 0; k < steps; k++) {
            this.goal.addScaledVector(carried, h);
            from.add(pivot);
            pull.subVectors(this.goal, tip).multiplyScalar(stiffness).addScaledVector(speed, -drag).addScaledVector(carried, drag * (1 - this.air));
            speed.addScaledVector(pull, h);
            tip.addScaledVector(speed, h);
            free.copy(tip);
            this.room += closer;
            this.hold(from, turning.slerpQuaternions(this.turned, turned, (k + 1) / steps), long, reach);
            // what held it back took that much of its speed
            speed.addScaledVector(free.sub(tip), -1 / h);
        }
        this.turned.copy(turned);
        this.quiet = way.subVectors(speed, carried).length() > STIRS * long ? 0 : this.quiet + dt;
    }

    /** Keeps the tip `long` from `from` and away from his body, turned by `turned`, and notes how far it has swung: at most as far as it goes, times `reach` (0..1). */
    hold(from, turned, long, reach) {
        const { tip, most } = this;
        way.copy(tip).sub(from).applyQuaternion(back.copy(turned).invert());
        const down = Math.max(-way.y, 0.2 * long);
        this.forward = THREE.MathUtils.clamp(Math.atan2(way.z, down), most.forward[0] * reach, Math.min(this.room, most.forward[1] * reach));
        this.aside = THREE.MathUtils.clamp(Math.atan2(way.x, down), -most.aside * reach, most.aside * reach);
        this.direction(tip).multiplyScalar(long).applyQuaternion(turned).add(from);
    }

    /** Which way it hangs, in the frame of its bone. */
    direction(out) {
        return out.set(Math.tan(this.aside), -1, Math.tan(this.forward)).normalize();
    }
}

/** The two ends of a long thing, in its own frame. */
function lengthOf(geometry) {
    geometry.computeBoundingBox();
    const [a, b] = [geometry.boundingBox.getCenter(new THREE.Vector3()), geometry.boundingBox.getSize(new THREE.Vector3())];
    const axis = b.x > b.y && b.x > b.z ? "x" : b.y > b.z ? "y" : "z";
    const half = b[axis] / 2;
    b.copy(a);
    a[axis] -= half;
    b[axis] += half;
    return { a, b };
}

/** All that hangs loose on one dwarf. */
export class Sway {
    /** `bones` are his; `net` is the net on his back, if he wears one (see addWornNet in models.js). */
    constructor(bones, net) {
        const hang = (name, at) => new Pendulum(bones[HANGING[name].from], at, HANGING[name]);
        this.bones = bones;
        this.net = net;
        this.beard = hang("beard", bones.beard.position);
        this.skirt = hang("skirt", bones.skirt.position);
        this.cloak = net && hang("net", NET_TOP);
        this.all = [this.beard, this.skirt, this.cloak].filter(Boolean);
        // his forearms, and the hafts of what he holds, each from `a` to `b` in the frame of its `part`; his shield never comes near the beard
        this.arms = ["l", "r"].flatMap((side) => {
            const [arm, hand] = [bones["lowerarm" + side], bones["handslot" + side]];
            arm.updateWorldMatrix(true, true);
            const hafts = hand.children.filter((held) => held.isMesh && !/Shield/.test(held.name)).map((held) => ({ part: held, front: BEARD_FRONT.weapon, ...lengthOf(held.geometry) }));
            return [{ part: arm, front: BEARD_FRONT.arm, a: new THREE.Vector3(), b: arm.worldToLocal(hand.getWorldPosition(new THREE.Vector3())) }, ...hafts];
        });
        this.gathered = 0;
        // its hem is drawn aside, which a bone's turn cannot say
        bones.skirt.matrixAutoUpdate = false;
        this.show();
    }

    /** Hangs everything still. */
    clear() {
        for (const part of this.all) part.clear();
        this.gathered = 0;
        this.show();
    }

    /** Whether anything still swings. */
    get isSwinging() {
        return this.all.some((part) => part.isSwinging);
    }

    /** Swings everything on by `dt` seconds, after his bones have been posed, as far as it is `loose` (0..1). */
    swing(dt, loose = 1) {
        // and that of his hips, on the way
        this.bones.chest.updateWorldMatrix(true, false);
        this.skirt.swing(dt, loose);
        this.beard.swing(dt, loose, this.roomForBeard());
        // while it lies on the dragon he does not wear it
        if (this.net?.visible) this.cloak.swing(dt, loose, this.roomForNet());
        else this.cloak?.clear();
        this.show(loose);
    }

    /** How far the beard can swing forward before it meets one of his arms or what it holds, in radians. */
    roomForBeard() {
        const { chest, beard } = this.bones;
        let room = HANGING.beard.forward[1];
        inChest.copy(chest.matrixWorld).invert();
        for (const { part, front, a, b } of this.arms) {
            part.updateWorldMatrix(true, false);
            way.copy(a).applyMatrix4(part.matrixWorld).applyMatrix4(inChest).sub(beard.position);
            free.copy(b).applyMatrix4(part.matrixWorld).applyMatrix4(inChest).sub(beard.position);
            for (let k = 0; k <= 6; k++) {
                goal.lerpVectors(way, free, k / 6);
                if (goal.y > 0 || goal.y < -BEARD_LONG) continue;
                // close under his chin it hardly swings
                const near = (1 - smooth((Math.abs(goal.x) - BEARD_CLEAR[0]) / (BEARD_CLEAR[1] - BEARD_CLEAR[0]))) * smooth(-goal.y / 0.1);
                const angle = Math.max(0, Math.atan2(goal.z - front, -goal.y));
                room = Math.min(room, THREE.MathUtils.lerp(HANGING.beard.forward[1], angle, near));
            }
        }
        return room;
    }

    /**
     * How far forward the net can swing (radians) while its hem stays clear of his base as he leans back or crouches. Where
     * that still leaves it too low, it is gathered up, by `gathered` of its length.
     */
    roomForNet() {
        const { chest } = this.bones;
        const [least, most] = HANGING.net.forward;
        const m = chest.matrixWorld.elements;
        const long = HANGING.net.long;
        way.copy(NET_TOP).applyMatrix4(chest.matrixWorld);
        // his up and his forward in the world, by their height: swung by an angle, the hem hangs `deep` * cos(angle + lean) below his shoulders
        const deep = long * Math.hypot(m[5], m[9]);
        const lean = Math.atan2(m[9], m[5]);
        const clear = way.y - LOWEST - HEM_BEHIND * Math.max(0, m[9]);
        // from where it would hang lowest it has to swing on by this much to be clear, which begins softly
        const more = Math.acos(THREE.MathUtils.clamp(clear / deep, -1, 1));
        const room = THREE.MathUtils.clamp(-(lean + more) * smooth(more / 0.6), least, most);
        const low = deep * Math.cos(room + lean) - clear;
        this.gathered = low > 0 && m[5] > 0 ? Math.min(MOST_GATHERED, low / (long * m[5])) : 0;
        return room;
    }

    /** Poses it all as it has swung. */
    show(loose = 1) {
        const { beard, skirt } = this.bones;
        beard.quaternion.setFromUnitVectors(DOWN, this.beard.direction(way));

        // the skirt's hem moves over, and it widens by as much, so that on the side it moves to it does not press into his legs
        const [aside, forward] = [Math.tan(this.skirt.aside), Math.tan(this.skirt.forward)];
        const wider = 1 + SKIRT_WIDENS * Math.hypot(aside, forward);
        const { x, y, z } = skirt.position;
        skirt.matrix.set(wider, -aside, 0, x, 0, 1, 0, y, 0, -forward, wider, z, 0, 0, 0, 1);

        if (!this.net) return;
        this.cloak.direction(way);
        const { morphTargetInfluences: shares } = this.net;
        shares[NET_SWINGS.aside] = way.x;
        shares[NET_SWINGS.back] = -way.z;
        shares[NET_SWINGS.up] = 1 + way.y + this.gathered * loose;
    }
}
