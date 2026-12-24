// Board methods for the valley around the board: the tiles, rocks and trees
// (mixed into Board.prototype by board3d.js).

import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BOARD_RADIUS, hexCentre, hexDistance, hexNoise, SQRT3, VALLEY_RADIUS } from "./geometry.js";
import { floatGeometry } from "./models.js";
import { EARTH } from "./palette.js";

export const valleyMethods = {
    /** The grassy valley floor with rocks, trees and a ring of mountains around the board. */
    addValley(m) {
        this.pieces = [];
        // the pond sits well outside the 19 playable hexes, so it never reads as part of the board
        const pond = new Set(["5,-2", "5,-3", "4,-3", "6,-3"]);
        const rocks = [
            "rock_single_A",
            "rock_single_B",
            "rock_single_C",
            "rock_single_D",
            "rock_single_E",
        ];
        const trees = [
            "tree_single_A",
            "tree_single_B",
            "trees_B_small",
            "trees_A_medium",
        ];
        const hills = [
            "hills_A",
            "hills_A_trees",
            "hills_B_trees",
            "hills_C",
            "hills_C_trees",
        ];
        const mountains = [
            "mountain_A",
            "mountain_A_grass",
            "mountain_A_grass_trees",
            "mountain_B",
            "mountain_B_grass_trees",
            "mountain_C",
            "mountain_C_grass",
        ];
        const pick = (list, n) =>
            list[Math.floor(n * list.length) % list.length];
        for (let q = -VALLEY_RADIUS; q <= VALLEY_RADIUS; q++) {
            for (let r = -VALLEY_RADIUS; r <= VALLEY_RADIUS; r++) {
                const d = hexDistance(q, r);
                if (d > VALLEY_RADIUS) continue;
                const at = hexCentre(q, r);
                const n1 = hexNoise(q, r, 1);
                const n2 = hexNoise(q, r, 2);
                const turn = Math.floor(hexNoise(q, r, 3) * 6) * (Math.PI / 3);
                if (d <= BOARD_RADIUS) {
                    this.place(m, "hex_grass", at, { scale: 0.985 });
                    continue;
                }
                // the valley floor rises towards the mountains
                // the valley floor steps down just outside the board, then rises towards the mountains
                at.y = d === 3 ? -0.08 : (d - 3) * 0.12 + n1 * 0.05;
                if (pond.has(q + "," + r)) {
                    this.place(m, "hex_water", at, { turn });
                    continue;
                }
                this.place(m, "hex_grass", at, { turn });
                if (d === 3) {
                    if (n1 < 0.3)
                        this.place(m, pick(rocks, n2), at, {
                            scale: 1.6 + n2,
                            turn,
                        });
                    else if (n1 < 0.45)
                        this.place(m, pick(trees, n2), at, { turn });
                } else if (d === 4) {
                    if (n1 < 0.6)
                        this.place(m, pick(hills, n2), at, {
                            scale: 1.0 + n1 * 0.4,
                            turn,
                        });
                    else this.place(m, pick(trees, n2), at, { turn });
                } else {
                    this.place(m, pick(mountains, n2), at, {
                        scale: 1.1 + (d - 5) * 0.35 + n1 * 0.4,
                        turn,
                    });
                }
            }
        }
        this.mergeValley();
        this.addUnderground();
    },

    /**
     * Queues one hexagon pack piece for the valley; tiles are pointy-topped, so they turn
     * 30 degrees. mergeValley() later bakes every queued piece into a few large meshes.
     */
    place(m, name, pos, { scale = 1, turn = 0 } = {}) {
        const piece = m.pieces[name];
        if (!piece) return;
        const obj = piece.clone();
        obj.position.copy(pos);
        obj.rotation.y = Math.PI / 6 + turn;
        obj.scale.setScalar(scale / 1.1547);
        const kind = name.startsWith("tree") ? "sway" : name.startsWith("hex_") ? "ground" : "rock";
        this.pieces.push({ obj, kind });
    },

    /**
     * Bakes the valley into one mesh per kind (ground, rocks and hills, swaying trees), so
     * the hundreds of pieces cost a handful of draw calls. Rocks and trees also get a
     * bounding-volume tree, which keeps the camera's obstacle checks cheap.
     */
    mergeValley() {
        const groups = { ground: [], rock: [], sway: [] };
        let material = null;
        for (const { obj, kind } of this.pieces) {
            obj.updateMatrixWorld(true);
            obj.traverse((o) => {
                if (!o.isMesh) return;
                material = material || o.material;
                const geo = floatGeometry(o.geometry).applyMatrix4(o.matrixWorld);
                // trees sway by their height above the tile they stand on
                if (kind === "sway") geo.setAttribute("aBase", new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count).fill(obj.position.y), 1));
                groups[kind].push(geo);
            });
        }
        this.pieces = [];
        for (const [kind, geos] of Object.entries(groups)) {
            if (!geos.length) continue;
            const geo = mergeGeometries(geos);
            const mesh = new THREE.Mesh(geo, kind === "sway" ? this.swayMaterial(material) : material);
            mesh.castShadow = kind !== "ground";
            mesh.receiveShadow = true;
            this.scene.add(mesh);
            if (kind === "ground") continue;
            geo.boundsTree = new MeshBVH(geo);
            this.obstacles.push(mesh);
        }
    },

    /**
     * The same material with wind: vertices sway more the higher they sit above the tile,
     * so trunks stay put and crowns move. One shared copy per source material.
     */
    swayMaterial(material) {
        this.sways = this.sways || new Map();
        this.windTime = this.windTime || { value: 0 };
        let swaying = this.sways.get(material);
        if (swaying) return swaying;
        swaying = material.clone();
        const weathered = material.onBeforeCompile;
        const time = this.windTime;
        swaying.onBeforeCompile = (shader, renderer) => {
            weathered.call(material, shader, renderer);
            shader.uniforms.uWindTime = time;
            shader.vertexShader = shader.vertexShader
                .replace("#include <common>", "#include <common>\nuniform float uWindTime;\nattribute float aBase;")
                .replace(
                    "#include <begin_vertex>",
                    `#include <begin_vertex>
// the merged trees are in world units; aBase is the height of the tile under each tree
float wHeight = max(0.0, transformed.y - aBase - 0.12);
float wPhase = uWindTime * 1.6 + transformed.x * 0.9 + transformed.z * 0.7;
transformed.x += (sin(wPhase) + 0.4 * sin(wPhase * 2.3)) * 0.06 * wHeight * wHeight;
transformed.z += cos(wPhase * 0.8) * 0.04 * wHeight * wHeight;`,
                );
        };
        swaying.customProgramCacheKey = () => "sway";
        this.sways.set(material, swaying);
        return swaying;
    },

    /**
     * Dark earth under the tiles, so the gaps between them show soil, not the sky. It reaches
     * just past the outermost ring, whose mountains hide its edge from the camera.
     */
    addUnderground() {
        const ground = new THREE.Mesh(
            new THREE.CircleGeometry((VALLEY_RADIUS + 1) * SQRT3, 48),
            new THREE.MeshBasicMaterial({ color: EARTH }),
        );
        ground.rotation.x = -Math.PI / 2;
        ground.position.y = -0.15;
        // drawn after the valley, which hides nearly all of it
        ground.renderOrder = 1;
        this.scene.add(ground);
    },
};
