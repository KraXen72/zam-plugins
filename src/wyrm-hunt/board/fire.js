// The dragon's fire: the flame texture and the FireBurst particle effect.

import * as THREE from "three";

export function fireTexture() {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,220,1)");
    grad.addColorStop(0.3, "rgba(255,190,60,0.9)");
    grad.addColorStop(0.7, "rgba(230,70,20,0.35)");
    grad.addColorStop(1, "rgba(120,20,0,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/**
 * How each dwarf in a line of fire meets the flames, nearest the dragon first. `blocked[i]`
 * says whether the i-th dwarf in the line blocks. A dwarf who blocks with someone behind him
 * ducks, and the fire passes over his head on to them; the last dwarf in the line turns the
 * fire aside to both sides when he blocks. A dwarf who does not block is hit, and the fire
 * goes on through him.
 *
 * @param {boolean[]} blocked
 * @returns {("hit" | "duck" | "deflect")[]}
 */
export function fireReactions(blocked) {
    return blocked.map((b, i) => (!b ? "hit" : i < blocked.length - 1 ? "duck" : "deflect"));
}

/**
 * A short burst of fire particles from `from` towards `to`. Fire that reaches a ducking dwarf
 * rises over his head; at a dwarf who turns it aside it parts and flows on in two streams on
 * either side of him.
 */
export class FireBurst {
    constructor(scene, texture) {
        this.count = 160;
        this.geo = new THREE.BufferGeometry();
        this.pos = new Float32Array(this.count * 3);
        this.geo.setAttribute(
            "position",
            new THREE.BufferAttribute(this.pos, 3),
        );
        this.points = new THREE.Points(
            this.geo,
            new THREE.PointsMaterial({
                map: texture,
                size: 0.55,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
            }),
        );
        this.points.frustumCulled = false;
        this.points.visible = false;
        scene.add(this.points);
        this.seeds = Array.from({ length: this.count }, () => [
            Math.random(),
            Math.random() - 0.5,
            Math.random() - 0.5,
        ]);
        this.t = -1;
    }
    /** Starts a burst; `blockers` are the dwarves in its way, as { pos, duck }. */
    start(from, to, blockers = []) {
        this.from = from.clone();
        this.dir = to.clone().sub(from);
        const len = this.dir.length();
        const along = this.dir.clone().setY(0).normalize();
        const side = new THREE.Vector3(-along.z, 0, along.x);
        // where along the burst (0 at the mouth, 1 at its end) each blocker stands, and how far to its side
        this.blockers = blockers.map((b) => {
            const rel = b.pos.clone().sub(from).setY(0);
            return { at: rel.dot(along) / len, off: rel.dot(side), duck: b.duck };
        });
        this.len = len;
        this.t = 0;
        this.points.visible = true;
    }
    tick(dt) {
        if (this.t < 0) return;
        this.t += dt;
        const life = 1.3;
        if (this.t > life) {
            this.t = -1;
            this.points.visible = false;
            return;
        }
        const side = new THREE.Vector3(-this.dir.z, 0, this.dir.x).normalize();
        for (let i = 0; i < this.count; i++) {
            const [phase, sx, sy] = this.seeds[i];
            // particles leave the mouth one after another and spread as they travel
            const age = (this.t * 1.6 - phase * 0.9 + 1) % 1;
            const alive =
                this.t * 1.6 > phase * 0.9 && this.t < life - 0.15 * (1 - age);
            const spread = age * 0.9;
            const along = age * 1.05;
            let lateral = sx * spread;
            let rise = 0;
            for (const b of this.blockers) {
                if (b.duck) {
                    // the flame lifts over the ducking dwarf's head and settles again behind him
                    const near = 1 - Math.min(1, Math.abs(along - b.at) / 0.12);
                    rise += 0.45 * near * near * (3 - 2 * near);
                    continue;
                }
                // from just in front of the dwarf, the flame is pushed out to his sides
                const past = along - (b.at - 0.07);
                if (past <= 0) continue;
                const part = Math.min(1, past / 0.07);
                const clear = (0.42 + Math.max(0, along - b.at) * this.len * 0.35) * part;
                const rel = lateral - b.off;
                const dir = rel === 0 ? Math.sign(sx) || 1 : Math.sign(rel);
                if (Math.abs(rel) < clear) lateral = b.off + dir * clear;
                rise += 0.25 * part;
            }
            const p = this.from.clone().addScaledVector(this.dir, along);
            p.addScaledVector(side, lateral);
            p.y += sy * spread * 0.6 - age * 0.25 + rise;
            if (!alive) p.set(0, -50, 0);
            this.pos[i * 3] = p.x;
            this.pos[i * 3 + 1] = p.y;
            this.pos[i * 3 + 2] = p.z;
        }
        this.geo.attributes.position.needsUpdate = true;
        this.points.material.opacity = Math.min(1, (life - this.t) * 3);
    }
}
