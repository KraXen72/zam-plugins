// Hex-grid maths and the vector/bone rotation helpers shared by the board modules.

import * as THREE from "three";

export const SQRT3 = Math.sqrt(3);

/** Radius of the hexes the game is played on; the valley around them reaches this far. */
export const BOARD_RADIUS = 2;

export const VALLEY_RADIUS = 7;

export const DRAGON_SIDE = 0;

export const DWARVES_SIDE = 1;

/** World position of a hex centre. Hexes are flat-topped with radius 1, on the XZ plane. */
export function hexCentre(q, r) {
    return new THREE.Vector3(1.5 * q, 0, SQRT3 * (r + q / 2));
}

export function hexDistance(q, r) {
    return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
}

export function hexRound(qf, rf) {
    const sf = -qf - rf;
    let q = Math.round(qf);
    let r = Math.round(rf);
    const s = Math.round(sf);
    const dq = Math.abs(q - qf);
    const dr = Math.abs(r - rf);
    const ds = Math.abs(s - sf);
    if (dq > dr && dq > ds) q = -r - s;
    else if (dr > ds) r = -q - s;
    return [q, r];
}

/** A repeatable random number in [0, 1) for a hex, so the valley looks the same every time. */
export function hexNoise(q, r, salt) {
    let h = (q * 374761393 + r * 668265263 + salt * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hexShape(radius) {
    const shape = new THREE.Shape();
    for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 3) * k;
        if (k) shape.lineTo(radius * Math.cos(a), radius * Math.sin(a));
        else shape.moveTo(radius, 0);
    }
    shape.closePath();
    return shape;
}

/** A flat hex (or hex ring when inner is set) lying on the ground. */
export function hexGeometry(outer, inner) {
    const shape = hexShape(outer);
    if (inner) shape.holes.push(hexShape(inner));
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    return geo;
}

export function smooth(t) {
    const x = Math.min(1, Math.max(0, t));
    return x * x * (3 - 2 * x);
}

/**
 * How something on its feet covers its way: it gathers speed over the first `ease` (0..0.5) of
 * the time and slows down over the last. At `u` (0..1) of the time, returns the share of the way
 * behind it and its speed, as a multiple of the average.
 */
export function strideAt(u, ease) {
    const top = 1 / (1 - ease);
    const left = 1 - u;
    const speed = top * Math.min(1, u / ease, left / ease);
    if (u < ease) return { travelled: (top * u * u) / (2 * ease), speed };
    if (left < ease) return { travelled: 1 - (top * left * left) / (2 * ease), speed };
    return { travelled: top * (u - ease / 2), speed };
}

/** How many seconds the dragon takes to glide `distance` on its base, like a miniature pushed across the board: as long as a dwarf. */
export function glideTime(distance) {
    return 0.55 * Math.max(1, distance / 1.7);
}

/** Turns `obj` about Y so its +Z axis points from `from` towards `to`. */
export function yawTowards(from, to) {
    return Math.atan2(to.x - from.x, to.z - from.z);
}

/** The shortest turn from one angle to another: between -PI and PI, whole turns left out. */
export function angleBetween(from, to) {
    return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/**
 * Turns an angle smoothly towards `target`, the short way round, and returns it: it gathers
 * speed, and slows down to arrive without swinging past, in about `time` seconds. `turning`
 * keeps the speed from frame to frame, as its `turnSpeed`.
 */
export function steer(turning, current, target, time, dt) {
    // a critically damped spring, stable at any frame length
    const stiffness = 2 / time;
    const x = stiffness * dt;
    const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const off = angleBetween(target, current);
    const pull = (turning.turnSpeed + stiffness * off) * dt;
    turning.turnSpeed = (turning.turnSpeed - stiffness * pull) * decay;
    return current + (off + pull) * decay - off;
}

/** Rotates a bone about a world axis. */
export function rotateWorld(bone, axis, angle) {
    bone.updateWorldMatrix(true, false);
    const parentWorld = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    const world = bone.getWorldQuaternion(new THREE.Quaternion());
    const turn = new THREE.Quaternion().setFromAxisAngle(axis, angle);
    bone.quaternion.copy(parentWorld.invert().multiply(turn).multiply(world));
    bone.updateWorldMatrix(false, true);
}

/**
 * Turns `bone` so the direction from it to `child` points along `dirWorld` (a unit vector
 * in world space). `weight` blends between the current pose (0) and the aimed one (1).
 */
export function aimBone(bone, child, dirWorld, weight) {
    const from = child.getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(new THREE.Vector3())).normalize();
    const turn = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(from, dirWorld), weight);
    const parentWorld = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    const world = bone.getWorldQuaternion(new THREE.Quaternion());
    bone.quaternion.copy(parentWorld.invert().multiply(turn).multiply(world));
    bone.updateWorldMatrix(false, true);
}

export function rotateLocal(bone, axis, angle) {
    if (!bone || !angle) return;
    bone.quaternion.multiply(
        new THREE.Quaternion().setFromAxisAngle(axis, angle),
    );
}

export const AXIS_X = new THREE.Vector3(1, 0, 0);

export const AXIS_Y = new THREE.Vector3(0, 1, 0);

export const AXIS_Z = new THREE.Vector3(0, 0, 1);
