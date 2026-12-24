// Clips as recordings: every bone's keys, thinned out and packed small. The dragon's clips, the
// Archer's reload and his grip are posed with inverse kinematics, which would freeze a phone for
// seconds while the board loads, so `run.mjs record` poses them once and saves them in clips.json,
// with where the dwarves' blows land (strikes.js). The game only reads them back.
import * as THREE from "three";

/** The frames a second that a recording's keys lie on. */
export const FPS = 30;
const SMALLEST = 32767;

/** How far a thinned-out track may stray from the one it came from: a rotation in radians, anything else in its own unit. */
const ROTATION_SLACK = 0.004;
const VALUE_SLACK = 0.0004;

const TRACKS = { quaternion: THREE.QuaternionKeyframeTrack, vector: THREE.VectorKeyframeTrack, number: THREE.NumberKeyframeTrack };

const toBase64 = (array) => btoa(String.fromCharCode(...new Uint8Array(array.buffer)));
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;

/** Packs numbers between -`range` and `range` into 16 bits each, as base64. */
export function pack(numbers, range) {
    return toBase64(Int16Array.from(numbers, (x) => Math.round((x / range) * SMALLEST)));
}

export function unpack(text, range) {
    return Float32Array.from(new Int16Array(fromBase64(text)), (x) => (x / SMALLEST) * range);
}

/** How far value `b` is from the one `u` of the way from `a` to `c`. */
function strayed(a, b, c, u) {
    if (a.length !== 4) return Math.max(...b.map((x, k) => Math.abs(x - (a[k] + (c[k] - a[k]) * u))));
    const between = new THREE.Quaternion().fromArray(a).slerp(new THREE.Quaternion().fromArray(c), u);
    return between.angleTo(new THREE.Quaternion().fromArray(b));
}

/** Which of a track's keys to keep, so that the others lie on the way between them. */
function thin(times, values) {
    const slack = values[0].length === 4 ? ROTATION_SLACK : VALUE_SLACK;
    const kept = [0];
    for (let from = 0; from < values.length - 1; ) {
        const reaches = (to) => {
            for (let k = from + 1; k < to; k++) if (strayed(values[from], values[k], values[to], (times[k] - times[from]) / (times[to] - times[from])) > slack) return false;
            return true;
        };
        let to = from + 1;
        while (to + 1 < values.length && reaches(to + 1)) to++;
        kept.push(to);
        from = to;
    }
    const isStill = kept.length === 2 && strayed(values[0], values[kept[1]], values[0], 0) < slack;
    return isStill ? [0] : kept;
}

/** Records `clip`, whose keys lie on frames, as plain JSON (see readClip). */
export function recordClip(clip) {
    const tracks = clip.tracks.map((track) => {
        const size = track.getValueSize();
        const all = Array.from(track.times, (_, k) => Array.from(track.values.slice(k * size, (k + 1) * size)));
        const kept = thin(track.times, all);
        const values = kept.flatMap((k) => all[k]);
        const range = size === 4 ? 1 : Math.max(1e-6, ...values.map(Math.abs));
        const frames = Uint16Array.from(kept, (k) => Math.round(track.times[k] * FPS));
        return { name: track.name, type: track.ValueTypeName, ...(size !== 4 && { range }), ...(kept.length > 1 && { frames: toBase64(frames) }), values: pack(values, range) };
    });
    return { duration: clip.duration, loop: !!clip.userData.loop, tracks };
}

/** The clip that recordClip recorded, under `name`. */
export function readClip(name, { duration, tracks }) {
    return new THREE.AnimationClip(
        name,
        duration,
        tracks.map(({ name: target, type, range = 1, frames, values }) => {
            const times = frames ? Array.from(new Uint16Array(fromBase64(frames)), (f) => f / FPS) : [0];
            return new TRACKS[type](target, times, unpack(values, range));
        }),
    );
}
