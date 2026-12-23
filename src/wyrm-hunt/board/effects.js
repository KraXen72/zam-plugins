// Board methods for transient effects: floating text and spark bursts
// (mixed into Board.prototype by board3d.js).

import * as THREE from "three";
import { puffTextureOf } from "./models.js";
import { fireTexture } from "./fire.js";

/** How fast the camera's shake swings, in radians a second, across, up and along. */
const SHAKE = [47, 59, 41];
/** How long a shake takes to die away, in seconds. */
const SHAKE_FADE = 0.35;

const SHAKE_OFFSET = new THREE.Vector3();

export const effectMethods = {
    /** Tells the game to play sound `name` now, at `volume` (0..1): a blow is heard as it lands (see ui/sound.js). */
    cue(name, volume = 1) {
        this.options.onCue?.(name, volume);
    },

    /** Shakes the camera by up to `strength` units, for `length` seconds before it dies away, unless the player has turned that off. */
    shakeCamera(strength, length = 0) {
        if (this.options.canShake?.() === false) return;
        this.shake = { t: 0, strength, length };
    },

    /** How far the camera's shake has moved it in this frame, or null when it is still. */
    stepShake(dt) {
        const s = this.shake;
        if (!s) return null;
        s.t += dt;
        const left = 1 - Math.max(0, s.t - s.length) / SHAKE_FADE;
        if (left <= 0) {
            this.shake = null;
            return null;
        }
        return SHAKE_OFFSET.fromArray(SHAKE.map((speed) => Math.sin(s.t * speed) * s.strength * left * left));
    },

    /** A word or number that rises from a figure and fades, e.g. "-2" or "Blocked". */
    popText(figure, height, text, kind) {
        const el = document.createElement("div");
        el.className = "pop-text " + kind;
        el.textContent = text;
        this.labels.appendChild(el);
        const pop = { el, figure, height };
        this.pops.push(pop);
        this.later(1.4, () => {
            el.remove();
            this.pops.splice(this.pops.indexOf(pop), 1);
        });
    },

    /** Removes the floating words and particle bursts still showing. */
    clearEffects() {
        for (const p of this.pops) p.el.remove();
        this.pops = [];
        for (const s of this.sparks) this.removeSparks(s);
        this.sparks = [];
    },

    removeSparks(s) {
        this.scene.remove(s.points);
        s.points.geometry.dispose();
        s.points.material.dispose();
    },

    /**
     * A spray of particles, e.g. sparks where the dragon's teeth meet a shield. With `dust`
     * they are a slow, drifting cloud instead of glowing sparks.
     */
    sparkBurst(at, toward, { color = "#ffd890", count = 28, speed = 3.2, size = 0.22, life = 0.5, dust = false } = {}) {
        const points = sparkPoints(count, { color, size, dust });
        const pos = points.geometry.attributes.position.array;
        this.scene.add(points);
        const vel = [];
        for (let i = 0; i < count; i++) {
            const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * (dust ? 0.4 : 0.9), Math.random() - 0.5).multiplyScalar(speed);
            if (toward) v.addScaledVector(toward, 1.6);
            vel.push(v);
        }
        // dust hardly falls; sparks drop
        const gravity = dust ? 0.15 : 4.5;
        this.sparks.push({ points, pos, vel, at: at.clone(), t: 0, life, gravity, dust });
    },

    animateSparks(dt) {
        for (let k = this.sparks.length - 1; k >= 0; k--) {
            const s = this.sparks[k];
            s.t += dt;
            // dust drifts out ever more slowly
            const travel = s.dust ? s.life * 0.4 * (1 - Math.exp(-s.t / (s.life * 0.35))) : s.t;
            for (let i = 0; i < s.vel.length; i++) {
                const v = s.vel[i];
                s.pos[i * 3] = s.at.x + v.x * travel;
                s.pos[i * 3 + 1] = s.at.y + v.y * travel - s.gravity * s.t * s.t;
                s.pos[i * 3 + 2] = s.at.z + v.z * travel;
            }
            s.points.geometry.attributes.position.needsUpdate = true;
            s.points.material.opacity = Math.max(0, 1 - s.t / s.life) * (s.dust ? 0.7 : 1);
            if (s.t > s.life) {
                this.removeSparks(s);
                this.sparks.splice(k, 1);
            }
        }
    },
};

/** The particles of one spark burst or dust cloud, `count` of them, all at the origin. */
export function sparkPoints(count, { color = "#ffd890", size = 0.22, dust = false } = {}) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const material = new THREE.PointsMaterial({
        map: dust ? puffTextureOf() : fireTexture(),
        color,
        size,
        transparent: true,
        depthWrite: false,
        blending: dust ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geo, material);
    points.frustumCulled = false;
    return points;
}
