// Board methods for the playable hexes: drawing and lighting them, and finding the one under a pointer
// (mixed into Board.prototype by board3d.js).

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { AXIS_Y, BOARD_RADIUS, hexCentre, hexDistance, hexGeometry, hexRound, SQRT3 } from "./geometry.js";

// the glows of the board's hexes
const PICKED_HEX = new THREE.Color("#ffc94a");
const TARGET_HEX_DARK = new THREE.Color("#7fe0ff");
const TARGET_HEX_LIGHT = new THREE.Color("#2a7fd0");
const HOVER_HEX = new THREE.Color("#ffffff");

export const hexMethods = {
    /** Dark edges around the playable hexes, and the highlight layer for targets and hover. */
    addBoardHexes() {
        const edge = new THREE.MeshBasicMaterial({
            color: "#1d2a12",
            transparent: true,
            opacity: 0.45,
            depthWrite: false,
        });
        const edgeGeo = hexGeometry(0.985, 0.93);
        const fillGeo = hexGeometry(0.9);
        const edges = [];
        this.tiles = new Map();
        for (let q = -BOARD_RADIUS; q <= BOARD_RADIUS; q++) {
            for (let r = -BOARD_RADIUS; r <= BOARD_RADIUS; r++) {
                if (hexDistance(q, r) > BOARD_RADIUS) continue;
                const at = hexCentre(q, r);
                edges.push(edgeGeo.clone().translate(at.x, 0.012, at.z));
                const fill = new THREE.Mesh(
                    fillGeo,
                    new THREE.MeshBasicMaterial({
                        color: "#7fe0ff",
                        transparent: true,
                        opacity: 0,
                        depthWrite: false,
                    }),
                );
                fill.position.set(at.x, 0.016, at.z);
                fill.renderOrder = 2;
                fill.visible = false;
                this.scene.add(fill);
                this.tiles.set(q + "," + r, { fill, q, r });
            }
        }
        const rings = new THREE.Mesh(mergeGeometries(edges), edge);
        rings.renderOrder = 1;
        this.scene.add(rings);
        this.addBoardBorder();
    },

    /** A raised stone rim around the playable hexes, so the board's edge is easy to see. */
    addBoardBorder() {
        const centres = [...this.tiles.values()].map((t) => hexCentre(t.q, t.r));
        const isBoard = (p) => centres.some((c) => c.distanceToSquared(p) < 0.01);
        const corner = (c, k) => new THREE.Vector3(c.x + Math.cos((k * Math.PI) / 3), 0, c.z + Math.sin((k * Math.PI) / 3));
        const pieces = [];
        for (const c of centres) {
            for (let k = 0; k < 6; k++) {
                const a = ((k + 0.5) * Math.PI) / 3;
                const across = new THREE.Vector3(c.x + SQRT3 * Math.cos(a), 0, c.z + SQRT3 * Math.sin(a));
                if (isBoard(across)) continue;
                const p0 = corner(c, k);
                const p1 = corner(c, k + 1);
                const len = p0.distanceTo(p1) + 0.07;
                const g = new THREE.BoxGeometry(len, 0.07, 0.07);
                g.rotateY(-Math.atan2(p1.z - p0.z, p1.x - p0.x));
                g.translate((p0.x + p1.x) / 2, 0.03, (p0.z + p1.z) / 2);
                pieces.push(g);
            }
        }
        const rim = new THREE.Mesh(mergeGeometries(pieces), new THREE.MeshStandardMaterial({ color: "#b59a6a", roughness: 0.85 }));
        rim.receiveShadow = true;
        this.scene.add(rim);
    },

    animateHexes() {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 4);
        for (const tile of this.tiles.values()) {
            if (!tile.fill.visible) continue;
            // a picked dwarf's hex: a steady gold glow
            if (tile.picked) {
                tile.fill.material.color.copy(PICKED_HEX);
                tile.fill.material.opacity = 0.55;
                continue;
            }
            const steady = !tile.target && !tile.hover && tile.reach;
            tile.fill.material.color.copy(tile.target || steady ? (this.dark ? TARGET_HEX_DARK : TARGET_HEX_LIGHT) : HOVER_HEX);
            if (steady) tile.fill.material.opacity = 0.16;
            else tile.fill.material.opacity = tile.target ? 0.28 + 0.22 * pulse + (tile.hover ? 0.2 : 0) : 0.22;
        }
        for (const d of this.dwarves) {
            if (!d.ring.visible) continue;
            // a dwarf a hovered card could reach: a faint, still ring
            d.ring.material.opacity = d.ringFaint ? 0.35 : 0.55 + 0.45 * pulse;
            d.ring.scale.setScalar(d.ringFaint ? 1 : 1 + 0.06 * pulse);
        }
    },

    /**
     * The board hex under a pointer, or null. A figure stands in front of the hexes behind
     * it, so the ground decides when it shows a target hex (a tall dragon would otherwise
     * hide the hexes behind it). A target dwarf still wins over the ground behind it.
     */
    hexAt(clientX, clientY) {
        const rect = this.rect;
        const ndc = new THREE.Vector2(
            ((clientX - rect.left) / rect.width) * 2 - 1,
            -((clientY - rect.top) / rect.height) * 2 + 1,
        );
        this.raycaster.setFromCamera(ndc, this.camera);
        const figures = [
            this.dragon.figure,
            ...this.dwarves.map((d) => d.figure),
        ].filter((f) => f.visible);
        const proxies = figures.map((f) => f.getObjectByName("pick"));
        const hit = this.raycaster.intersectObjects(proxies, false)[0];
        const figureHex = hit ? this.hexOf(hit.object.parent.position) : null;
        const ground = new THREE.Vector3();
        const groundHex = this.raycaster.ray.intersectPlane(new THREE.Plane(AXIS_Y, 0), ground) ? this.hexOf(ground) : null;
        if (!figureHex) return groundHex;
        const view = this.view;
        const targetDwarf = view && this.dwarves.some((d, i) => d.figure === hit.object.parent && view.targetDwarves.includes(i));
        const groundIsTarget = view && groundHex && view.targetHexes.some((h) => h[0] === groundHex[0] && h[1] === groundHex[1]);
        return groundIsTarget && !targetDwarf ? groundHex : figureHex;
    },

    /** Where the centre of hex (q, r) shows on screen, in client coordinates. */
    screenOf(q, r) {
        const at = hexCentre(q, r).project(this.camera);
        return [this.rect.left + ((at.x + 1) / 2) * this.rect.width, this.rect.top + ((1 - at.y) / 2) * this.rect.height];
    },

    /** The board hex at a point on the ground, or null off the board. */
    hexOf(point) {
        const q = point.x / 1.5;
        const r = point.z / SQRT3 - q / 2;
        const h = hexRound(q, r);
        return hexDistance(h[0], h[1]) <= BOARD_RADIUS ? h : null;
    },
};
