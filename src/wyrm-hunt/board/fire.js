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

/** A short burst of fire particles from `from` towards `to`. */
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
    start(from, to) {
        this.from = from.clone();
        this.dir = to.clone().sub(from);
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
            const p = this.from.clone().addScaledVector(this.dir, age * 1.05);
            p.addScaledVector(side, sx * spread);
            p.y += sy * spread * 0.6 - age * 0.25;
            if (!alive) p.set(0, -50, 0);
            this.pos[i * 3] = p.x;
            this.pos[i * 3 + 1] = p.y;
            this.pos[i * 3 + 2] = p.z;
        }
        this.geo.attributes.position.needsUpdate = true;
        this.points.material.opacity = Math.min(1, (life - this.t) * 3);
    }
}
