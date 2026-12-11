// The dragon's rig as an animator sees it: named bone chains and the moves that act on them.
//
// A clip's pose function (see dragon-clips.js) calls these moves once per frame, starting
// from the rest pose. Angles are radians. Axes are in the dragon model's frame: +X is the
// dragon's left, +Y up, +Z forward. The model must stand at the world origin, unrotated,
// while it is posed (bake.js does this), so world space and model space are the same.
import * as THREE from "three";

export const X = new THREE.Vector3(1, 0, 0);
export const Y = new THREE.Vector3(0, 1, 0);
export const Z = new THREE.Vector3(0, 0, 1);

const parentWorld = new THREE.Quaternion();
const world = new THREE.Quaternion();
const spin = new THREE.Quaternion();
const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const d = new THREE.Vector3();

/** Turns `bone` by `angle` about `axis` (model frame), carrying its children along. */
export function turn(bone, axis, angle) {
    if (!angle) return;
    spin.setFromAxisAngle(axis, angle);
    turnBy(bone, spin);
}
/** Applies world-space rotation `q` to `bone`. */
function turnBy(bone, q) {
    bone.parent.getWorldQuaternion(parentWorld);
    bone.getWorldQuaternion(world);
    bone.quaternion.copy(parentWorld.invert().multiply(q).multiply(world));
    bone.updateMatrixWorld(true);
}
/** Turns `bone` so the direction from it to point `from` now points at `to` (shortest arc), scaled by `weight`. */
function aim(bone, from, to, weight = 1) {
    bone.getWorldPosition(a);
    b.subVectors(from, a).normalize();
    c.subVectors(to, a).normalize();
    spin.setFromUnitVectors(b, c);
    if (weight !== 1) spin.slerp(new THREE.Quaternion(), 1 - weight);
    turnBy(bone, spin);
}
/** Sets a bone's world rotation. */
function setWorldQuaternion(bone, q) {
    bone.parent.getWorldQuaternion(parentWorld);
    bone.quaternion.copy(parentWorld.invert().multiply(q));
    bone.updateMatrixWorld(true);
}
const pos = (bone, out = new THREE.Vector3()) => bone.getWorldPosition(out);

/**
 * A damped spring towards a moving goal, for follow-through: a tail or wing tip that lags
 * behind the body and overshoots a little when it stops. `stiffness` is its natural
 * frequency (per second); `damping` 1 settles without overshoot, less overshoots.
 */
export class Spring {
    constructor(stiffness = 8, damping = 0.5) {
        this.k = stiffness;
        this.z = damping;
        this.x = null;
        this.v = 0;
    }
    step(goal, dt) {
        if (this.x === null) this.x = goal;
        const w = this.k;
        this.v += (w * w * (goal - this.x) - 2 * this.z * w * this.v) * dt;
        this.x += this.v * dt;
        return this.x;
    }
}

const TAIL = ["Tail001", "Tail002", "Tail003", "Tail004", "Tail005", "Tail006", "Tail007"];
const NECK = ["Spine005", "Spine006", "Spine007", "Spine008", "Spine009", "SkullControl"];
const BACK = ["Spine002", "Spine003", "Spine004"];
const FINGERS = ["Finger1", "Finger2", "Finger3", "Finger4"];

/**
 * Posing controls for one dragon model. `reset` returns it to the rest pose; the moves pose
 * it from there; `settle` plants the feet and runs the springs at the end of each frame.
 */
export class DragonRig {
    constructor(dragon) {
        this.root = dragon.root;
        this.B = dragon.bones;
        this.bones = Object.values(dragon.bones);
        this.rest = this.bones.map((bone) => ({ bone, q: bone.quaternion.clone(), p: bone.position.clone() }));
        this.root.updateMatrixWorld(true);
        this.feet = ["L", "R"].map((s) => ({
            side: s,
            thigh: this.B["Thigh" + s],
            shin: this.B["Shin" + s],
            foot: this.B["Foot" + s],
            at: pos(this.B["Foot" + s]),
            q: this.B["Foot" + s].getWorldQuaternion(new THREE.Quaternion()),
            // set by a pose for the frame: where the foot is, relative to its planted spot
            offset: new THREE.Vector3(),
        }));
        // the body's centre line (x); the model is not centred on the origin
        this.mid = pos(this.B.Spine001).x;
        this.springs = new Map();
        this.dt = 1 / 30;
        // set by a pose for the frame: 1 keeps the hind feet on their planted spots, 0 lets
        // them hang free (in the air), and values between blend while taking off or landing
        this.plant = 1;
    }

    reset() {
        for (const r of this.rest) {
            r.bone.quaternion.copy(r.q);
            r.bone.position.copy(r.p);
        }
        this.root.updateMatrixWorld(true);
        this.plant = 1;
        for (const f of this.feet) f.offset.set(0, 0, 0);
    }

    /** A spring kept from frame to frame under `key`, stepped towards `goal`. */
    spring(key, goal, stiffness, damping) {
        if (!this.springs.has(key)) this.springs.set(key, new Spring(stiffness, damping));
        return this.springs.get(key).step(goal, this.dt);
    }

    /**
     * Moves the whole body over its planted feet: `forward`, `lift` and `side` shift it (model
     * units), `pitch` rears it up (positive) about the hips, `yaw` turns it left, `roll` leans it
     * to its left. The feet stay where they are (see settle).
     */
    body({ forward = 0, lift = 0, side = 0, pitch = 0, yaw = 0, roll = 0 } = {}) {
        const R = this.B.Root;
        const hips = pos(this.B.Spine001);
        turn(R, X, -pitch);
        turn(R, Y, yaw);
        turn(R, Z, -roll);
        // turn about the hips: put them back where they were, then shift
        const moved = pos(this.B.Spine001);
        const shift = hips.sub(moved).add(d.set(side, lift, forward));
        const local = R.parent.worldToLocal(pos(R).add(shift));
        R.position.copy(local);
        R.updateMatrixWorld(true);
    }

    /** Bends `names` by `angle` about `axis` in total, shared out by `weights` (equal by default). */
    bend(names, axis, angle, weights) {
        if (!angle) return;
        const w = weights || names.map(() => 1);
        const sum = w.reduce((s, x) => s + x, 0);
        names.forEach((n, i) => turn(this.B[n], axis, (angle * w[i]) / sum));
    }

    /** Bends the back: `pitch` arches it up at the shoulders, `yaw` turns the chest left, `roll` twists it. */
    back({ pitch = 0, yaw = 0, roll = 0 } = {}) {
        this.bend(BACK, X, -pitch);
        this.bend(BACK, Y, yaw);
        this.bend(BACK, Z, -roll);
    }

    /**
     * Bends the neck, more towards the head: `pitch` raises the head, `yaw` turns it left,
     * `roll` tilts it. `curve` makes an S like a goose's: the lower neck rises by that much and
     * the upper neck bends forward again by as much, so the head juts forward at the same
     * angle.
     */
    neck({ pitch = 0, yaw = 0, roll = 0, curve = 0 } = {}) {
        const w = [1, 1.3, 1.6, 1.8, 1.6, 1.2];
        this.bend(NECK, X, -pitch, w);
        if (curve) {
            this.bend(NECK.slice(0, 3), X, -curve);
            this.bend(NECK.slice(3), X, curve);
        }
        this.bend(NECK, Y, yaw, w);
        this.bend(NECK, Z, -roll, w);
    }

    /**
     * Reaches the mouth (the tip of the lower jaw) towards `target` by bending the whole neck
     * and the head. Each joint takes a share, so the neck curves instead of kinking. `weight`
     * blends from the current pose (0) to the full reach (1).
     */
    reach(target, weight = 1) {
        if (weight <= 0) return;
        const goal = this.mouth().lerp(target, weight);
        const share = [0.25, 0.3, 0.35, 0.4, 0.45, 0.5];
        for (let it = 0; it < 12; it++) {
            for (let i = NECK.length - 1; i >= 0; i--) aim(this.B[NECK[i]], this.mouth(), goal, share[i]);
            if (this.mouth().distanceTo(goal) < 0.005) break;
        }
    }

    /** Where the mouth is now. */
    mouth(out = new THREE.Vector3()) {
        return pos(this.B.Jaw002, out);
    }

    /** Opens the jaw by `angle`. */
    jaw(angle) {
        turn(this.B.Jaw001, this.side(this.B.Jaw001, this.B.Jaw002), angle);
    }

    /** The horizontal axis across a bone's direction, so turning about it pitches that bone down. */
    side(bone, child) {
        const along = pos(child, new THREE.Vector3()).sub(pos(bone, new THREE.Vector3()));
        return new THREE.Vector3().crossVectors(along, Y).normalize();
    }

    /**
     * Poses one wing (`side` "L" or "R"): `raise` lifts it, `sweep` swings it forward, `twist`
     * turns its leading edge down, `fold` closes the hand towards the arm, and `spread` fans the
     * fingers apart (negative closes them).
     */
    wing(side, { raise = 0, sweep = 0, twist = 0, fold = 0, spread = 0 } = {}) {
        const s = side === "L" ? 1 : -1;
        const arm = this.B["Arm" + side];
        const forearm = this.B["Forearm" + side];
        turn(arm, Z, s * raise);
        turn(arm, Y, -s * sweep);
        if (twist) turn(arm, pos(forearm, new THREE.Vector3()).sub(pos(arm, new THREE.Vector3())).normalize(), s * twist);
        // fold and spread turn in the wing's own plane, about its normal
        const normal = this.wingNormal(side);
        turn(forearm, normal, s * fold);
        FINGERS.forEach((f, i) => turn(this.B[f + side + "001"], normal, s * spread * (i - 1.5) * 0.5));
    }

    /**
     * The wyvern stance: the folded wing becomes a front leg. The wrist claw is planted at
     * `at` (model frame) with the elbow bent high like a bat's, and the fingers fold back over
     * the flank, so the membrane lies along the body like a cloak. `weight` blends from the
     * current wing pose (0, e.g. spread for flight) to the full stance (1).
     */
    wingFoot(side, at, weight = 1) {
        this.placeWing(side, at, (i) => this.foldedFinger(side, i), this.foldedEdge(side), weight);
    }

    /** Where finger i of a folded wing points in the stance: back and up along the flank. */
    foldedFinger(side, i) {
        const s = side === "L" ? 1 : -1;
        return new THREE.Vector3(s * (0.08 - i * 0.03), 0.62 - i * 0.07, -1).normalize();
    }

    /** Where a folded wing's inner edge runs to in the stance: the flank behind the shoulder. */
    foldedEdge(side) {
        const s = side === "L" ? 1 : -1;
        return new THREE.Vector3(this.mid + s * 0.26, 0.8, -0.3);
    }

    /**
     * Places a wing by its wrist: the arm bends (two-joint IK) so the wrist claw reaches `at`,
     * finger i points along `fingerDir(i)`, and the membrane's inner edge runs from the elbow
     * towards `edgeTo`, which keeps it on its own side of the body. `weight` blends from the
     * current pose (0) to the placed one (1); on the way the wrist swings out to its own side,
     * so the arms never cross over the back. `fingerWeight` does the same for the fingers, so
     * they can fold or unfold before the arm moves.
     */
    placeWing(side, at, fingerDir, edgeTo, weight = 1, fingerWeight = weight) {
        if (weight <= 0 && fingerWeight <= 0) return;
        const s = side === "L" ? 1 : -1;
        const arm = this.B["Arm" + side];
        const forearm = this.B["Forearm" + side];
        const wrist = this.B["Claw" + side];
        if (weight > 0) {
            const goal = pos(wrist).lerp(at, weight);
            goal.x += s * 0.4 * 4 * weight * (1 - weight);
            twoBoneIK(arm, forearm, wrist, goal);
        }
        const base = pos(wrist);
        FINGERS.forEach((f, i) => {
            const root = this.B[f + side + "001"];
            const mid = this.B[f + side + "002"];
            const tip = this.B[f + side + "003"];
            const dir = fingerDir(i).normalize();
            aim(root, pos(mid), base.clone().add(dir), fingerWeight);
            aim(mid, pos(tip), pos(mid).add(dir), fingerWeight);
        });
        const edge = this.B["Elbow" + side + "001"];
        aim(edge, pos(this.B["Elbow" + side + "002"]), edgeTo, weight);
    }

    /** The wing's plane normal: across the arm and the hand, pointing the same way for both wings after mirroring. */
    wingNormal(side) {
        const s = side === "L" ? 1 : -1;
        const armDir = pos(this.B["Forearm" + side], new THREE.Vector3()).sub(pos(this.B["Arm" + side], new THREE.Vector3()));
        const handDir = pos(this.B["Finger1" + side + "002"], new THREE.Vector3()).sub(pos(this.B["Forearm" + side], new THREE.Vector3()));
        return new THREE.Vector3().crossVectors(armDir, handDir).normalize().multiplyScalar(s);
    }

    /**
     * Swings the tail: `sway` curls it left, `lift` raises it, `wave` sends a travelling S down
     * it (phase in radians, amplitude `waveSize`). The tip bends most.
     */
    tail({ sway = 0, lift = 0, wave = 0, waveSize = 0 } = {}) {
        const w = [0.6, 0.8, 1, 1.1, 1.2, 1.3, 1.4];
        // lift first and mostly at the root, so a lowered tail droops from the hips
        this.bend(TAIL, X, lift, [3, 2, 1, 0.5, 0.3, 0.2, 0.1]);
        this.bend(TAIL, Y, sway, w);
        if (waveSize) TAIL.forEach((n, i) => turn(this.B[n], Y, Math.sin(wave - i * 0.7) * waveSize * w[i] * 0.25));
    }

    /**
     * Lays the tail along a path: it starts at the tail's root and runs through `points`
     * (model frame), and each tail joint turns so the next one lands on the path, like a rope
     * laid down along a line. The tail ends where its length runs out. `weight` blends from the
     * current pose (0) to the laid tail (1).
     */
    tailAlong(points, weight = 1) {
        if (weight <= 0) return;
        points = [pos(this.B[TAIL[0]]), ...points];
        const lengths = [];
        for (let i = 1; i < points.length; i++) lengths.push(points[i].distanceTo(points[i - 1]));
        // the point `d` along the path from its start
        const along = (d) => {
            for (let i = 0; i < lengths.length; i++) {
                if (d <= lengths[i]) return points[i].clone().lerp(points[i + 1], d / lengths[i]);
                d -= lengths[i];
            }
            const last = points.length - 1;
            return points[last].clone().add(points[last].clone().sub(points[last - 1]).normalize().multiplyScalar(d));
        };
        let travelled = 0;
        for (let i = 0; i < TAIL.length; i++) {
            const bone = this.B[TAIL[i]];
            const here = pos(bone);
            // the last joint has no child: its tip lies one segment further along its own direction
            const next = i + 1 < TAIL.length ? pos(this.B[TAIL[i + 1]]) : here.clone().add(here.clone().sub(pos(this.B[TAIL[i - 1]])));
            travelled += here.distanceTo(next);
            aim(bone, next, along(travelled), weight);
        }
    }

    /** Moves hind foot `side` ("L" or "R") this frame by `offset` (model frame) from its planted spot, e.g. to step. */
    step(side, offset) {
        this.feet.find((f) => f.side === side).offset.copy(offset);
    }

    /** Ends a frame: puts both hind feet on their planted spots (two-joint leg IK, feet kept flat), as far as `plant` says. */
    settle() {
        if (this.plant <= 0) return;
        for (const f of this.feet) {
            twoBoneIK(f.thigh, f.shin, f.foot, pos(f.foot).lerp(f.at.clone().add(f.offset), this.plant));
            setWorldQuaternion(f.foot, f.q);
        }
    }
}

/**
 * Two-joint IK: bends `upper` and `lower` so `end` reaches `target`, keeping the knee in the
 * plane it already bends in. A target out of reach is approached as far as the leg goes.
 */
export function twoBoneIK(upper, lower, end, target) {
    const A = pos(upper, new THREE.Vector3());
    const Bp = pos(lower, new THREE.Vector3());
    const C = pos(end, new THREE.Vector3());
    const la = A.distanceTo(Bp);
    const lb = Bp.distanceTo(C);
    const toT = new THREE.Vector3().subVectors(target, A);
    const dist = THREE.MathUtils.clamp(toT.length(), Math.abs(la - lb) + 1e-4, la + lb - 1e-4);
    const dir = toT.normalize();
    // the knee's current bend direction, square to the hip-target line
    const pole = new THREE.Vector3().subVectors(Bp, A);
    pole.addScaledVector(dir, -pole.dot(dir));
    if (pole.lengthSq() < 1e-10) pole.set(0, 0, 1).addScaledVector(dir, -dir.z);
    pole.normalize();
    const cosA = THREE.MathUtils.clamp((la * la + dist * dist - lb * lb) / (2 * la * dist), -1, 1);
    const knee = A.clone().addScaledVector(dir, la * cosA).addScaledVector(pole, la * Math.sqrt(1 - cosA * cosA));
    aim(upper, Bp, knee);
    aim(lower, pos(end, new THREE.Vector3()), A.clone().addScaledVector(dir, dist));
}
