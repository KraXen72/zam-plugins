// Board methods for the valley around the board: the tiles, rocks and trees, the lights and the sky
// (mixed into Board.prototype by board3d.js).

import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { Lensflare, LensflareElement } from "three/examples/jsm/objects/Lensflare.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BOARD_RADIUS, hexCentre, hexDistance, hexNoise, SQRT3, VALLEY_RADIUS } from "./geometry.js";
import { floatGeometry } from "./models.js";

export const valleyMethods = {
    addLights() {
        this.hemi = new THREE.HemisphereLight("#cfdcff", "#4a3b2a", 1.4);
        this.scene.add(this.hemi);
        // a low evening sun from behind the valley: long shadows, warm rims on the figures
        const sun = new THREE.DirectionalLight("#ffd29a", 3.0);
        sun.position.set(-7, 9, -9);
        sun.castShadow = true;
        sun.shadow.mapSize.set(2048, 2048);
        sun.shadow.camera.left = -10;
        sun.shadow.camera.right = 10;
        sun.shadow.camera.top = 10;
        sun.shadow.camera.bottom = -10;
        sun.shadow.camera.far = 40;
        sun.shadow.bias = -0.0006;
        sun.shadow.normalBias = 0.02;
        sun.shadow.radius = 3;
        this.sun = sun;
        this.scene.add(sun);
        const fill = new THREE.DirectionalLight("#9ec3ff", 0.9);
        fill.position.set(6, 7, 8);
        this.scene.add(fill);
        this.lightFigures();
        this.addLensflare(sun.position);
    },

    /**
     * A soft light on the figures alone, from the front and above, where the player looks from:
     * the sun stands behind them, and without it their faces are dark. Only their materials take
     * light from the scene's environment; the valley's Lambert ones do not.
     */
    lightFigures() {
        const sky = new THREE.Mesh(
            new THREE.SphereGeometry(10, 32, 16),
            new THREE.ShaderMaterial({
                side: THREE.BackSide,
                vertexShader: "varying vec3 vDirection; void main() { vDirection = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
                fragmentShader: `varying vec3 vDirection;
void main() {
    float facing = max(0.0, dot(normalize(vDirection), normalize(vec3(-0.35, 0.75, 1.0))));
    vec3 light = mix(vec3(0.16, 0.18, 0.24), vec3(2.6, 2.3, 1.95), facing * facing);
    gl_FragColor = vec4(light, 1.0);
}`,
            }),
        );
        const room = new THREE.Scene();
        room.add(sky);
        const generator = new THREE.PMREMGenerator(this.renderer);
        this.scene.environment = generator.fromScene(room).texture;
        this.scene.environmentIntensity = 0.38;
        generator.dispose();
        sky.geometry.dispose();
        sky.material.dispose();
    },

    /** A lens flare where the sun sits in the sky; it shows when the camera looks towards it. */
    addLensflare(sunDir) {
        const glow = (inner, outer, size) => {
            const c = document.createElement("canvas");
            c.width = c.height = size;
            const g = c.getContext("2d");
            const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
            grad.addColorStop(0, inner);
            grad.addColorStop(0.25, outer);
            grad.addColorStop(1, "rgba(0,0,0,0)");
            g.fillStyle = grad;
            g.fillRect(0, 0, size, size);
            const tex = new THREE.CanvasTexture(c);
            tex.colorSpace = THREE.SRGBColorSpace;
            return tex;
        };
        const flare = new Lensflare();
        flare.addElement(new LensflareElement(glow("rgba(255,250,230,1)", "rgba(255,190,110,0.6)", 256), 420, 0, new THREE.Color("#ffd9a0")));
        const ring = glow("rgba(255,220,160,0.35)", "rgba(255,170,90,0.12)", 64);
        flare.addElement(new LensflareElement(ring, 60, 0.6));
        flare.addElement(new LensflareElement(ring, 90, 0.75));
        flare.addElement(new LensflareElement(ring, 140, 0.95));
        const holder = new THREE.Object3D();
        holder.position.copy(sunDir).setY(sunDir.y * 0.35).normalize().multiplyScalar(80);
        holder.add(flare);
        this.scene.add(holder);
    },

    /**
     * A dome around the valley: blue overhead, paler at the horizon, fading to black below
     * it. It moves with the camera, so the camera never reaches its edge.
     */
    addSky() {
        const material = new THREE.ShaderMaterial({
            uniforms: { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() } },
            vertexShader: `
                varying vec3 vDirection;
                void main() {
                    vDirection = position;
                    // at the far plane, so it passes only where nothing stands before it
                    gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.0)).xyww;
                }`,
            fragmentShader: `
                uniform vec3 top;
                uniform vec3 horizon;
                varying vec3 vDirection;
                void main() {
                    float up = normalize(vDirection).y;
                    vec3 above = mix(horizon, top, pow(max(up, 0.0), 0.6));
                    gl_FragColor = vec4(mix(above, vec3(0.0), smoothstep(0.0, 0.3, -up)), 1.0);
                }`,
            side: THREE.BackSide,
            depthWrite: false,
        });
        this.sky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), material);
        this.sky.frustumCulled = false;
        // drawn after the valley, so only the pixels that show sky are shaded
        this.sky.renderOrder = 2;
        this.sky.onBeforeRender = (renderer, scene, camera) => {
            this.sky.position.copy(camera.position);
            this.sky.updateMatrixWorld();
        };
        this.scene.add(this.sky);
    },

    setTheme(dark) {
        this.dark = dark;
        const { top, horizon } = this.sky.material.uniforms;
        top.value.set(dark ? "#1b3152" : "#5b8fc9");
        horizon.value.set(dark ? "#4a6684" : "#c9d6dc");
        // the far valley fades into the sky at the horizon
        this.scene.fog = new THREE.Fog(horizon.value, 16, 34);
        this.fitFog();
        this.hemi.intensity = dark ? 1.3 : 1.8;
    },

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
            new THREE.MeshBasicMaterial({ color: "#1f2414" }),
        );
        ground.rotation.x = -Math.PI / 2;
        ground.position.y = -0.15;
        // drawn after the valley, which hides nearly all of it
        ground.renderOrder = 1;
        this.scene.add(ground);
    },
};
