// Checks a baked clip for the faults that make an animation look wrong, frame by frame:
//
//   clipping   a part of the body passing into another (a wing through the chest)
//   ground     the body sinking below the ground it started on
//   sliding    a planted foot or wrist claw drifting
//   jerks      a joint changing speed abruptly
//
// Clipping uses a capsule around each bone, fitted to the vertices that bone moves most in
// the rest pose, and tests every vertex against the capsules of bones far from its own in
// the skeleton. Contacts that already exist in the rest pose (the model's own folds) are
// subtracted, so only what the animation adds is reported.
import * as THREE from "three";
import { FPS } from "./bake.js";

/** The body part a bone belongs to, for grouping the report. */
function regionOf(name) {
    if (/^(Arm|Forearm|Finger|Claw|Elbow|Shoulder|Bone002)/.test(name)) return "wing" + (/R(\d|$)/.test(name) ? "R" : "L");
    if (/^(Thigh|Shin|Foot)/.test(name)) return "leg" + name.slice(-1);
    if (name.startsWith("Tail")) return "tail";
    if (/^(Spine00[5-9]|SkullControl)$/.test(name)) return "neck";
    if (/^(Head|Horn|Cheek|Jaw)/.test(name)) return "head";
    return "body";
}

/** The skeleton's bones with their depth and parent, for distances in the hierarchy. */
function hierarchy(bones) {
    const depth = new Map();
    const up = (b) => (b.parent && b.parent.isBone ? b.parent : null);
    for (const b of bones) {
        let d = 0;
        for (let p = up(b); p; p = up(p)) d++;
        depth.set(b, d);
    }
    return (x, y) => {
        let a = x;
        let b = y;
        let n = 0;
        while (a !== b) {
            if (depth.get(a) >= depth.get(b)) a = up(a);
            else b = up(b);
            n++;
            if (!a || !b) return 99;
        }
        return n;
    };
}

const segPoint = new THREE.Vector3();
function segmentDistance(p, a, b) {
    const ab = segPoint.subVectors(b, a);
    const len = ab.lengthSq();
    const t = len ? THREE.MathUtils.clamp(new THREE.Vector3().subVectors(p, a).dot(ab) / len, 0, 1) : 0;
    return p.distanceTo(new THREE.Vector3().copy(a).addScaledVector(ab, t));
}

/** Every skinned vertex of the dragon, with the bone that moves it most. */
function vertices(dragon) {
    const out = [];
    dragon.root.traverse((mesh) => {
        if (!mesh.isSkinnedMesh) return;
        const si = mesh.geometry.attributes.skinIndex;
        const sw = mesh.geometry.attributes.skinWeight;
        for (let i = 0; i < si.count; i++) {
            let best = 0;
            for (let k = 1; k < 4; k++) if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
            out.push({ mesh, i, bone: mesh.skeleton.bones[si.getComponent(i, best)] });
        }
    });
    return out;
}

function vertexWorld(v, out) {
    v.mesh.getVertexPosition(v.i, out);
    return out.applyMatrix4(v.mesh.matrixWorld);
}

/** The first child bone, which a bone's capsule reaches to. */
const childOf = (bone) => bone.children.find((c) => c.isBone);

/**
 * Checks `clip` played on `dragon` through `mixer`. Returns the faults found, each with the
 * time it is worst at, sorted worst first.
 */
export function checkClip(dragon, mixer, clip) {
    const bones = Object.values(dragon.bones);
    const hops = hierarchy(bones);
    const verts = vertices(dragon);
    const p = new THREE.Vector3();
    const q = new THREE.Vector3();

    // the rest pose: capsules, the lowest point and the contacts the model has anyway
    mixer.stopAllAction();
    dragon.model.updateMatrixWorld(true);
    const capsules = [];
    for (const bone of bones) {
        const child = childOf(bone);
        const mine = verts.filter((v) => v.bone === bone);
        if (!child || mine.length < 6) continue;
        const a = bone.getWorldPosition(new THREE.Vector3());
        const b = child.getWorldPosition(new THREE.Vector3());
        const dists = mine.map((v) => segmentDistance(vertexWorld(v, p), a, b)).sort((x, y) => x - y);
        // an inner core: half the typical distance to the surface, so touching skin is not a fault
        capsules.push({ bone, child, r: dists[Math.floor(dists.length / 2)] * 0.5 });
    }
    const pairs = [];
    for (const c of capsules)
        for (const v of verts) if (hops(v.bone, c.bone) > 3 && regionOf(v.bone.name) !== regionOf(c.bone.name)) pairs.push({ v, c });
    const frame = () => {
        const a = new Map();
        const ends = new Map(capsules.map((c) => [c, [c.bone.getWorldPosition(new THREE.Vector3()), c.child.getWorldPosition(new THREE.Vector3())]]));
        for (const { v, c } of pairs) {
            const [x, y] = ends.get(c);
            const depth = c.r - segmentDistance(vertexWorld(v, q), x, y);
            if (depth <= 0) continue;
            const key = regionOf(v.bone.name) + " into " + c.bone.name;
            if (!a.has(key) || a.get(key) < depth) a.set(key, depth);
        }
        return a;
    };
    const restContacts = frame();
    let restLow = Infinity;
    for (const v of verts) restLow = Math.min(restLow, vertexWorld(v, p).y);

    const action = mixer.clipAction(clip);
    action.play();
    const frames = Math.round(clip.duration * FPS);
    const planted = ["FootL", "FootR", "ClawL", "ClawR"].map((n) => dragon.bones[n]);
    const start = [];
    const worst = new Map(); // fault -> { value, t }
    const note = (key, value, t) => {
        if (!worst.has(key) || worst.get(key).value < value) worst.set(key, { value, t });
    };
    const prevQ = new Map();
    const prevW = new Map();
    for (let f = 0; f <= frames; f++) {
        const t = f / FPS;
        mixer.setTime(t);
        dragon.model.updateMatrixWorld(true);
        for (const [key, depth] of frame()) {
            const extra = depth - (restContacts.get(key) || 0);
            if (extra > 0.01) note("clipping: " + key, extra, t);
        }
        for (const v of verts) {
            const sink = restLow - vertexWorld(v, p).y;
            if (sink > 0.01) note("ground: " + regionOf(v.bone.name) + " below the base", sink, t);
        }
        planted.forEach((bone, i) => {
            const at = bone.getWorldPosition(new THREE.Vector3());
            if (f === 0) start[i] = at;
            else if (at.distanceTo(start[i]) > 0.01) note("sliding: " + bone.name, at.distanceTo(start[i]), t);
        });
        for (const bone of bones) {
            const wq = bone.getWorldQuaternion(new THREE.Quaternion());
            if (prevQ.has(bone)) {
                const w = prevQ.get(bone).angleTo(wq) * FPS;
                if (prevW.has(bone)) {
                    const accel = Math.abs(w - prevW.get(bone)) * FPS;
                    if (accel > 80) note("jerk: " + bone.name, accel, t);
                }
                prevW.set(bone, w);
            }
            prevQ.set(bone, wq);
        }
    }
    mixer.stopAllAction();
    return [...worst.entries()]
        .map(([fault, { value, t }]) => ({ fault, value: +value.toFixed(3), t: +t.toFixed(2) }))
        .sort((x, y) => y.value - x.value);
}
