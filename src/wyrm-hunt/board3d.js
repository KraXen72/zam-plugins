// The 3D board of the Wyrm Hunt widget: a hex valley with a dragon and three
// dwarf miniatures. build.mjs bundles this file with three.js and the models
// into the widget as the global WyrmBoard3D.
//
// The widget owns the game. It calls update() with what to show, play() with
// the effects of each move, and hexAt() to turn a click into a hex.

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Lensflare, LensflareElement } from "three/examples/jsm/objects/Lensflare.js";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { MeshBVH, acceleratedRaycast } from "three-mesh-bvh";
import { BloomEffect, EffectComposer, EffectPass, RenderPass, FXAAEffect, ToneMappingEffect, ToneMappingMode, VignetteEffect } from "postprocessing";
import * as models from "wyrm-assets";
import { AREAS } from "./rules.js";

const SQRT3 = Math.sqrt(3);
/** Radius of the hexes the game is played on; the valley around them reaches this far. */
const BOARD_RADIUS = 2;
const VALLEY_RADIUS = 7;
const DWARF_HEIGHT = 1.0;
const DRAGON_LENGTH = 1.95;
const DRAGON_SIDE = 0;
const DWARVES_SIDE = 1;

/** World position of a hex centre. Hexes are flat-topped with radius 1, on the XZ plane. */
function hexCentre(q, r) {
    return new THREE.Vector3(1.5 * q, 0, SQRT3 * (r + q / 2));
}
function hexDistance(q, r) {
    return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
}
function hexRound(qf, rf) {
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
function hexNoise(q, r, salt) {
    let h = (q * 374761393 + r * 668265263 + salt * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function base64Bytes(text) {
    const bin = atob(text);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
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
function hexGeometry(outer, inner) {
    const shape = hexShape(outer);
    if (inner) shape.holes.push(hexShape(inner));
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    return geo;
}
function smooth(t) {
    const x = Math.min(1, Math.max(0, t));
    return x * x * (3 - 2 * x);
}
/** Turns `obj` about Y so its +Z axis points from `from` towards `to`. */
function yawTowards(from, to) {
    return Math.atan2(to.x - from.x, to.z - from.z);
}
function turnAngle(current, target, step) {
    let d = target - current;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    return current + d * Math.min(1, step);
}

// ---- Models ------------------------------------------------------------------------------

async function loadModels() {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const parse = (name) => loader.parseAsync(base64Bytes(models[name]), "");
    const [dragon, barbarian, knight, rogue, scenery] = await Promise.all(
        ["dragon", "barbarian", "knight", "rogue", "scenery"].map(parse),
    );
    const pieces = {};
    for (const node of scenery.scene.children) pieces[node.name] = node;
    mossify(scenery.scene);
    simplifyMaterials(scenery.scene);
    weather(scenery.scene);
    return { dragon, barbarian, knight, rogue, pieces };
}

/**
 * Breaks up the flat colours of the hexagon pack: noise darkens and lightens every surface
 * in patches, and upward-facing ground gets blotches of dry earth and stone. The noise is
 * baked once into a small tiling texture; computing it per pixel cost several ms a frame
 * on integrated graphics.
 */
function weather(scene) {
    const noise = weatherTexture();
    const done = new Set();
    scene.traverse((o) => {
        if (!o.isMesh || done.has(o.material)) return;
        done.add(o.material);
        o.material.onBeforeCompile = (shader) => {
            shader.uniforms.wTex = { value: noise };
            shader.vertexShader = shader.vertexShader
                .replace("#include <common>", "#include <common>\nvarying vec3 vWeatherPos;\nvarying vec3 vWeatherNormal;")
                .replace(
                    "#include <worldpos_vertex>",
                    "#include <worldpos_vertex>\nvWeatherPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWeatherNormal = normalize(mat3(modelMatrix) * objectNormal);",
                );
            shader.fragmentShader = shader.fragmentShader
                .replace(
                    "#include <common>",
                    `#include <common>
uniform sampler2D wTex;
varying vec3 vWeatherPos;
varying vec3 vWeatherNormal;`,
                )
                .replace(
                    "#include <map_fragment>",
                    `#include <map_fragment>
// height shifts the lookup, so cliff faces do not repeat the ground above them
vec3 wN = texture2D(wTex, (vWeatherPos.xz + vWeatherPos.y * vec2(0.31, 0.17)) / ${WEATHER_TILE}.0).rgb;
float wGrain = wN.r;
diffuseColor.rgb *= mix(0.72, 1.12, wGrain);
float wUp = smoothstep(0.75, 0.95, vWeatherNormal.y) * step(-0.1, vWeatherPos.y); // the pond surface sits lower and stays clear
float wPatch = smoothstep(0.58, 0.72, wN.g);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.3, 0.22) * mix(0.8, 1.1, wGrain), wUp * wPatch * 0.75);
float wSpeck = step(0.86, wN.b);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.41, 0.38), wUp * wSpeck * 0.3);`,
                );
        };
    });
}

/**
 * Gives the scenery Lambert materials. The pack's materials are fully rough and not
 * metallic, so they look the same, and the cheaper lighting matters: the valley covers
 * most of the screen.
 */
function simplifyMaterials(scene) {
    const swapped = new Map();
    scene.traverse((o) => {
        if (!o.isMesh) return;
        let lambert = swapped.get(o.material);
        if (!lambert) {
            const m = o.material;
            lambert = new THREE.MeshLambertMaterial({ map: m.map, color: m.color, transparent: m.transparent, opacity: m.opacity, side: m.side, name: m.name });
            swapped.set(m, lambert);
        }
        o.material = lambert;
    });
}

/** World units covered by one repeat of the weathering texture. */
const WEATHER_TILE = 8;

/**
 * Tiling value noise for weather(): red is fine grain, green large patches of earth,
 * blue small specks of stone. Each octave's lattice period divides the texture evenly,
 * so the texture repeats without seams.
 */
function weatherTexture() {
    const size = 256;
    const lattice = (period, seed) => {
        const values = new Float32Array(period * period);
        let s = seed;
        for (let i = 0; i < values.length; i++) {
            s = (s * 16807) % 2147483647;
            values[i] = s / 2147483647;
        }
        return (x, y) => {
            const fx = (x / size) * period;
            const fy = (y / size) * period;
            const ix = Math.floor(fx);
            const iy = Math.floor(fy);
            let tx = fx - ix;
            let ty = fy - iy;
            tx = tx * tx * (3 - 2 * tx);
            ty = ty * ty * (3 - 2 * ty);
            const at = (a, b) => values[(b % period) * period + (a % period)];
            const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx;
            const bottom = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx;
            return top + (bottom - top) * ty;
        };
    };
    // periods: about 2.2, 0.9 and 9 cycles per world unit, as the per-pixel noise had
    const grain = [lattice(18, 11), lattice(48, 12), lattice(130, 13)];
    const patch = [lattice(7, 21), lattice(19, 22), lattice(52, 23)];
    const speck = lattice(72, 31);
    const fbm = (octaves, x, y) => 0.55 * octaves[0](x, y) + 0.3 * octaves[1](x, y) + 0.15 * octaves[2](x, y);
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const i = (y * size + x) * 4;
            data[i] = fbm(grain, x, y) * 255;
            data[i + 1] = fbm(patch, x, y) * 255;
            data[i + 2] = speck(x, y) * 255;
            data[i + 3] = 255;
        }
    }
    const texture = new THREE.DataTexture(data, size, size);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
}

/**
 * Darkens the hexagon pack's bright lime grass towards the mossy green of the original
 * game's board. The pack colours everything from one atlas of colour swatches, so this
 * repaints the two grass swatches in place.
 */
function mossify(scene) {
    let texture = null;
    scene.traverse((o) =>
        o.isMesh && o.material.map ? (texture = o.material.map) : null,
    );
    if (!texture) return;
    const img = texture.image;
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    // swatches are 1/8 of the width and 1/4 of the height: [column, row]
    const grass = [
        [4, 1],
        [0, 2],
    ];
    const sw = img.width / 8;
    const sh = img.height / 4;
    for (const [col, row] of grass) {
        const data = g.getImageData(col * sw, row * sh, sw, sh);
        const px = data.data;
        for (let i = 0; i < px.length; i += 4) {
            const lum = 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
            px[i] = lum * 0.56;
            px[i + 1] = lum * 0.7;
            px[i + 2] = lum * 0.4;
        }
        g.putImageData(data, col * sw, row * sh);
    }
    texture.image = canvas;
    texture.needsUpdate = true;
}

/**
 * Builds a dwarf on the Barbarian's skeleton from parts of the three KayKit characters.
 * Skinned parts are bound to the Barbarian's bones; rigid parts hang off the bone they came from.
 */
function assembleDwarf(m, parts) {
    const root = cloneSkinned(m.barbarian.scene);
    const bones = {};
    root.traverse((o) => {
        if (o.isBone) bones[o.name] = o;
    });
    const strip = [];
    root.traverse((o) => {
        if (o.isMesh) strip.push(o);
    });
    strip.forEach((o) => o.removeFromParent());
    const sources = [m.barbarian, m.knight, m.rogue];
    let skinParent = null;
    m.barbarian.scene.traverse((o) => {
        if (o.isSkinnedMesh && !skinParent) skinParent = o.parent.name;
    });
    for (const name of parts) {
        let src = null;
        for (const s of sources)
            s.scene.traverse((o) =>
                o.name === name && o.isMesh ? (src = o) : null,
            );
        if (!src) throw new Error("missing model part " + name);
        if (src.isSkinnedMesh) {
            const mesh = new THREE.SkinnedMesh(src.geometry, src.material);
            const skeleton = new THREE.Skeleton(
                src.skeleton.bones.map((b) => bones[b.name]),
                src.skeleton.boneInverses,
            );
            mesh.bind(skeleton, src.bindMatrix);
            let parent = root;
            root.traverse((o) => (o.name === skinParent ? (parent = o) : null));
            parent.add(mesh);
        } else {
            const mesh = src.clone();
            bones[src.parent.name].add(mesh);
        }
    }
    return { root, bones };
}

/** Horns for the Warden's helmet, like the horned helmets of the original game's dwarves. */
function addHorns(bones) {
    const head = bones.head;
    if (!head) return;
    const mat = new THREE.MeshStandardMaterial({
        color: "#efe3c8",
        roughness: 0.6,
    });
    for (const side of [-1, 1]) {
        const horn = new THREE.Mesh(
            new THREE.ConeGeometry(0.12, 0.62, 10),
            mat,
        );
        horn.position.set(side * 0.62, 0.95, 0);
        horn.rotation.z = -side * 1.05;
        head.add(horn);
    }
}

/** Every dwarf's parts, by dwarf index (Archer, Warden, Netter). */
const DWARF_PARTS = [
    [
        "Knight_ArmLeft",
        "Knight_ArmRight",
        "Knight_Body",
        "Knight_LegLeft",
        "Knight_LegRight",
        "Barbarian_Head",
        "2H_Crossbow",
    ],
    [
        "Barbarian_ArmLeft",
        "Barbarian_ArmRight",
        "Barbarian_Body",
        "Barbarian_LegLeft",
        "Barbarian_LegRight",
        "Barbarian_Head",
        "Barbarian_Cape",
        "Knight_Helmet",
        "Barbarian_Round_Shield",
        "1H_Axe",
    ],
    [
        "Barbarian_ArmLeft",
        "Barbarian_ArmRight",
        "Barbarian_Body",
        "Barbarian_LegLeft",
        "Barbarian_LegRight",
        "Barbarian_Head",
        "1H_Axe",
        "1H_Axe_Offhand",
        // the bear-skin hood sets the Netter apart from the bald Archer
        "Barbarian_Hat",
    ],
];
const DWARF_ATTACK = [
    "2H_Ranged_Shoot",
    "1H_Melee_Attack_Chop",
    "Dualwield_Melee_Attack_Chop",
];
/** The idle stance per dwarf: the Archer holds his crossbow in both hands, like a rifle. */
const DWARF_IDLE = ["2H_Melee_Idle", "Idle", "Idle"];
/** Only the Warden carries a shield; the others block with their weapon. */
const DWARF_SHIELD = [false, true, false];
/** How long the dragon's death takes, in seconds (see dragonFall). */
const FALL_END = 2.8;

let puffTexture = null;
/** A soft white disc, tinted per use: a puff of dust. */
function puffTextureOf() {
    if (puffTexture) return puffTexture;
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    const grad = g.createRadialGradient(32, 32, 4, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,0.8)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    puffTexture = new THREE.CanvasTexture(c);
    return puffTexture;
}

let blobTexture = null;
/** A soft dark disc that grounds a figure; it stands in for a cast shadow. */
function contactShadow(radius) {
    if (!blobTexture) {
        const c = document.createElement("canvas");
        c.width = c.height = 64;
        const g = c.getContext("2d");
        const grad = g.createRadialGradient(32, 32, 8, 32, 32, 32);
        grad.addColorStop(0, "rgba(0,0,0,0.6)");
        grad.addColorStop(1, "rgba(0,0,0,0)");
        g.fillStyle = grad;
        g.fillRect(0, 0, 64, 64);
        blobTexture = new THREE.CanvasTexture(c);
    }
    const blob = new THREE.Mesh(
        new THREE.PlaneGeometry(radius * 2, radius * 2),
        new THREE.MeshBasicMaterial({ map: blobTexture, transparent: true, depthWrite: false }),
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.006;
    blob.renderOrder = 1;
    return blob;
}

/** A round miniature base with a coloured rim. */
function miniBase(radius, rim) {
    const group = new THREE.Group();
    const stone = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius * 1.06, 0.09, 40),
        new THREE.MeshStandardMaterial({
            color: "#26221f",
            roughness: 0.5,
            metalness: 0.2,
        }),
    );
    stone.position.y = 0.045;
    stone.receiveShadow = true;
    group.add(contactShadow(radius * 1.7));
    const band = new THREE.Mesh(
        new THREE.CylinderGeometry(
            radius * 1.065,
            radius * 1.075,
            0.035,
            40,
            1,
            true,
        ),
        new THREE.MeshStandardMaterial({
            color: rim,
            roughness: 0.4,
            emissive: rim,
            emissiveIntensity: 0.25,
        }),
    );
    band.position.y = 0.06;
    group.add(stone, band);
    return group;
}

// ---- Dragon pose -------------------------------------------------------------------------

/** Rotates a bone about a world axis. */
function rotateWorld(bone, axis, angle) {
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
function aimBone(bone, child, dirWorld, weight) {
    const from = child.getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(new THREE.Vector3())).normalize();
    const turn = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(from, dirWorld), weight);
    const parentWorld = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    const world = bone.getWorldQuaternion(new THREE.Quaternion());
    bone.quaternion.copy(parentWorld.invert().multiply(turn).multiply(world));
    bone.updateWorldMatrix(false, true);
}
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

// raycasts use a mesh's bounding-volume tree when it has one (the merged valley does)
THREE.Mesh.prototype.raycast = acceleratedRaycast;

/**
 * A copy of a geometry with plain float position, normal and uv attributes. The
 * compressed models store them as quantized integers, which cannot be merged with others.
 */
function floatGeometry(src) {
    const geo = new THREE.BufferGeometry();
    for (const name of ["position", "normal", "uv"]) {
        const attr = src.attributes[name];
        if (!attr) continue;
        const out = new Float32Array(attr.count * attr.itemSize);
        for (let i = 0; i < attr.count; i++)
            for (let c = 0; c < attr.itemSize; c++) out[i * attr.itemSize + c] = attr.getComponent(i, c);
        geo.setAttribute(name, new THREE.BufferAttribute(out, attr.itemSize));
    }
    const count = src.attributes.position.count;
    geo.setIndex(src.index ? Array.from(src.index.array) : Array.from({ length: count }, (_, i) => i));
    return geo;
}

/**
 * The world bounds of a group of figures. Skinned meshes count by their bones, because
 * their own bounding boxes ignore the pose (and quantization scales them).
 */
function boundsOf(group) {
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    group.traverse((o) => {
        if (o.isBone) box.expandByPoint(o.getWorldPosition(p));
        else if ((o.isMesh && !o.isSkinnedMesh) || o.isPoints || o.isLineSegments) box.expandByObject(o);
    });
    return box;
}

/**
 * Poses the dragon like the boxed miniature: wings raised in a V behind its back, neck up
 * and tail curled, so it fits on about one hex. The model faces +Z; its left wing is on +X.
 */
function poseDragon(root, bones) {
    root.traverse((o) => {
        if (o.isSkinnedMesh) o.skeleton.pose();
    });
    root.updateWorldMatrix(true, true);
    for (const [side, s] of [
        ["L", 1],
        ["R", -1],
    ]) {
        rotateWorld(bones["Arm" + side], AXIS_Z, s * 1.1);
        rotateWorld(bones["Arm" + side], AXIS_Y, s * 0.6);
    }
    for (let k = 1; k <= 7; k++) {
        const tail = bones["Tail00" + k];
        if (tail) rotateWorld(tail, AXIS_Y, 0.4);
    }
    rotateWorld(bones.Spine005, AXIS_X, -0.3);
    rotateWorld(bones.Spine008, AXIS_X, 0.21);
}

function recolourDragon(root) {
    const colours = {
        DarkGreen: "#a3241a",
        Green: "#5c1711",
        Red: "#3b0d0a",
        Yellow: "#ffc94a",
    };
    root.traverse((o) => {
        if (!o.isMesh) return;
        o.material = o.material.clone();
        const c = colours[o.material.name];
        if (c) o.material.color.set(c);
        if (o.material.name === "Yellow") {
            o.material.emissive = new THREE.Color("#ff9a1f");
            o.material.emissiveIntensity = 1.4;
        }
        o.material.roughness = 0.55;
    });
}

// ---- Fire --------------------------------------------------------------------------------

function fireTexture() {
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
class FireBurst {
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

// ---- Board -------------------------------------------------------------------------------

/**
 * Creates the board inside `stage` and resolves once the models are loaded.
 *
 * @param {HTMLElement} stage element to fill; the board adds a canvas and a label layer to it
 * @param {{dwarves: {name: string, letter: string, colour: string}[]}} options
 */
export async function create(stage, options) {
    const m = await loadModels();
    return new Board(stage, options, m);
}

class Board {
    constructor(stage, options, m) {
        this.stage = stage;
        this.options = options;
        this.lastFrame = performance.now();
        this.time = 0;
        this.view = null;
        this.dark = true;

        // antialiasing and tone mapping happen in the post-processing passes
        this.renderer = new THREE.WebGLRenderer({
            antialias: false,
            alpha: false,
            stencil: false,
            powerPreference: "high-performance",
        });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        this.renderer.toneMapping = THREE.NoToneMapping;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        this.canvas = this.renderer.domElement;
        this.canvas.className = "board3d";
        stage.appendChild(this.canvas);
        this.labels = document.createElement("div");
        this.labels.className = "board3d-labels";
        stage.appendChild(this.labels);

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(32, 1, 0.5, 200);
        this.raycaster = new THREE.Raycaster();
        this.obstacles = [];
        this.addControls();
        this.addLights();
        this.addValley(m);
        this.addBoardHexes();
        this.addDragon(m);
        this.addDwarves(m);
        this.fire = new FireBurst(this.scene, fireTexture());
        this.bolts = [];
        this.pops = [];
        this.sparks = [];
        this.setTheme(true);
        // the lobby pictures now; the card pictures one per frame afterwards (see bakeCardArt)
        this.art = {};
        const shots = this.artShots(m);
        for (let i = 0; i < 2; i++) {
            const [kind, url] = shots.next().value;
            this.art[kind] = url;
        }
        this.bakeCardArt(shots);
        this.addPostprocessing();
        // only the valley casts sun shadows, and it never moves: draw the shadow map once.
        // The figures stand on their own contact shadows instead.
        this.renderer.shadowMap.autoUpdate = false;
        this.renderer.shadowMap.needsUpdate = true;

        this.resize();
        this.loop = this.loop.bind(this);
        this.setActive(true);
    }

    /**
     * Runs or stops the render loop. The lobby covers the board, so it stops there: the
     * post-processing would otherwise cost a full frame behind every lobby animation.
     */
    setActive(active) {
        if (active === this.active) return;
        this.active = active;
        if (!active) {
            this.renderer.setAnimationLoop(null);
            return;
        }
        this.lastFrame = performance.now();
        this.renderer.setAnimationLoop(this.loop);
    }

    /** Bloom makes fire and eyes glow, and a vignette pulls the eye to the board. */
    addPostprocessing() {
        const composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType });
        composer.addPass(new RenderPass(this.scene, this.camera));
        composer.addPass(
            new EffectPass(
                this.camera,
                new BloomEffect({ intensity: 0.8, luminanceThreshold: 0.75, luminanceSmoothing: 0.25, mipmapBlur: true, levels: 5, resolutionScale: 0.5 }),
                new VignetteEffect({ offset: 0.32, darkness: 0.6 }),
                new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
            ),
        );
        // FXAA smooths edges at about a third of SMAA's cost on integrated graphics
        composer.addPass(new EffectPass(this.camera, new FXAAEffect()));
        this.composer = composer;
    }

    /** Bakes the remaining pictures one at a time between frames, then tells the game. */
    bakeCardArt(shots) {
        const step = () => {
            const next = shots.next();
            if (next.done) {
                this.artDone = true;
                if (this.options.onArt) this.options.onArt();
                return;
            }
            this.art[next.value[0]] = next.value[1];
            setTimeout(step, 20);
        };
        setTimeout(step, 50);
    }

    /** The baked picture for a card option or a side ("side0", "side1"), as a data URL. */
    cardArt(kind) {
        return this.art[kind] || null;
    }

    /**
     * Renders a picture for both sides and every card option from the game's own models,
     * posed mid-action. A generator: each step bakes one picture and yields [kind, data URL],
     * so the caller can spread the work over several frames. The sides come first.
     */
    *artShots(m) {
        const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        r.toneMapping = THREE.ACESFilmicToneMapping;
        r.setClearColor(0x000000, 0);
        const scene = new THREE.Scene();
        scene.add(new THREE.HemisphereLight("#fff3dd", "#3a2a1a", 1.8));
        const key = new THREE.DirectionalLight("#ffd9a8", 3.2);
        key.position.set(-3, 5, 5);
        const rim = new THREE.DirectionalLight("#9fc4ff", 2);
        rim.position.set(4, 3, -5);
        scene.add(key, rim);
        const cam = new THREE.PerspectiveCamera(28, 1, 0.05, 100);
        const clips = {};
        for (const c of m.barbarian.animations) clips[c.name] = c;

        const dwarf = (i, clip, t, x = 0, yaw = 0) => {
            const { root, bones } = assembleDwarf(m, DWARF_PARTS[i]);
            if (i === 1) addHorns(bones);
            const mixer = new THREE.AnimationMixer(root);
            mixer.clipAction(clips[clip]).play();
            mixer.setTime(t * clips[clip].duration);
            root.position.x = x;
            root.rotation.y = yaw;
            return root;
        };
        const dragon = (jaw, flap) => {
            const o = cloneSkinned(this.dragon.model);
            o.position.set(0, 0, 0);
            o.rotation.set(0, 0, 0);
            o.traverse((b) => {
                if (b.name === "Jaw001") b.rotateX(jaw);
                if (b.name === "ArmL") b.rotateZ(flap);
                if (b.name === "ArmR") b.rotateZ(-flap);
            });
            return o;
        };
        /** A cone of flame from the mouth at `from`, forward (+Z) and down towards the ground. */
        const flames = (from) => {
            const pts = [];
            for (let i = 0; i < 110; i++) {
                const t = Math.random();
                pts.push(from.x + (Math.random() - 0.5) * t * 0.9, from.y - t * from.y * 0.75 + (Math.random() - 0.5) * t * 0.4, from.z + 0.1 + t * 1.7);
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
            return new THREE.Points(geo, new THREE.PointsMaterial({ map: fireTexture(), size: 0.5, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        };
        const breathing = () => {
            const d = dragon(0.7, 0.15);
            d.updateMatrixWorld(true);
            const mouth = d.getObjectByName("Jaw001").getWorldPosition(new THREE.Vector3());
            return [d, flames(mouth)];
        };
        const net = () => {
            const n = this.makeNet();
            n.visible = true;
            n.scale.setScalar(0.45);
            n.position.set(0.55, 0.9, 0.6);
            n.rotation.set(0.6, 0, -0.5);
            return n;
        };

        // each shot: what to show, where the camera looks from, how tight the frame is, and
        // optionally a bone to centre on and { air: true } for a figure high above the ground
        const shots = {
            side0: [() => [dragon(0.45, 0.1)], [0.55, 0.25, 1], 0.95],
            side1: [() => [dwarf(0, DWARF_IDLE[0], 0.2, -1.5, 0.25), dwarf(1, "Idle", 0.5, 0, 0), dwarf(2, "Idle", 0.7, 1.5, -0.25)], [0.15, 0.15, 1], 1.0],
            move: [() => [dragon(0, 0)], [1, 0.35, 0.3], 1.05],
            flight: [() => [dragon(0.25, 0.45)], [0.45, -0.05, 1], 1.0, null, { air: true }],
            bite: [() => [dragon(0.85, 0.2)], [1, 0.25, 0.8], 0.6, "Jaw001"],
            fire: [breathing, [1, 0.3, 0.25], 1.0],
            guard: [() => [dragon(0, 0.5)], [0.35, 0.2, 1], 0.95],
            step: [() => [dwarf(0, "Walking_A", 0.3)], [0.6, 0.25, 1], 1.15],
            march: [() => [dwarf(1, "Walking_A", 0.1, -1.4), dwarf(0, "Walking_A", 0.5, 0), dwarf(2, "Walking_A", 0.8, 1.4)], [0.5, 0.2, 1], 1.0],
            strike: [() => [dwarf(1, "1H_Melee_Attack_Chop", 0.42)], [0.7, 0.25, 1], 0.95],
            rally: [() => [dwarf(1, "1H_Melee_Attack_Chop", 0.4, -0.9, 0.3), dwarf(2, "Dualwield_Melee_Attack_Chop", 0.45, 0.9, -0.3)], [0.3, 0.2, 1], 1.0],
            crossbow: [() => [dwarf(0, "2H_Ranged_Shoot", 0.25)], [0.5, 0.2, 1], 1.3],
            net: [() => [dwarf(2, "Throw", 0.45), net()], [0.6, 0.25, 1], 1.1],
            shield: [() => [dwarf(1, "Block", 0.5)], [0.3, 0.15, 1], 0.95],
        };
        // a side fills half the lobby (all of its width on a phone); cards show at up to ~280 device pixels wide
        const dpr = window.devicePixelRatio || 1;
        const portrait = window.innerWidth < window.innerHeight;
        const sideW = Math.min(1200, Math.max(480, Math.ceil(window.innerWidth * dpr * (portrait ? 1 : 0.5))));
        try {
            for (const [kind, [build, dir, tight, look, extra]] of Object.entries(shots)) {
                yield [kind, this.bakeShot(r, scene, cam, m, kind, { build, dir, tight, look, air: !!(extra && extra.air) }, sideW)];
            }
        } finally {
            r.dispose();
            r.forceContextLoss();
        }
    }

    /**
     * Renders one picture: the figures alone for their outline, then over a backdrop.
     * `look` names a bone to centre a close-up on; `air` keeps the ground far below.
     */
    bakeShot(r, scene, cam, m, kind, { build, dir, tight, look, air }, sideW) {
        const side = kind.startsWith("side");
        const w = side ? sideW : 384;
        const h = side ? Math.round(sideW * 1.25) : 384;
        const px = side ? w / 480 : w / 256; // outline width, scaled from the old bake sizes
        r.setSize(w, h, false);
        cam.aspect = w / h;
        const group = new THREE.Group();
        group.add(...build());
        scene.add(group);
        group.updateMatrixWorld(true);
        const dragonSide = kind === "side0" || ["move", "flight", "bite", "fire", "guard"].includes(kind);
        const box = boundsOf(group);
        // the bounds come from the bones, which stop at the neck: leave room for the heads
        box.max.y += (box.max.y - box.min.y) * (dragonSide ? 0.06 : 0.4);
        const centre = look ? group.getObjectByName(look).getWorldPosition(new THREE.Vector3()) : box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const span = look ? 1.2 : Math.max(size.y, size.x / cam.aspect, size.z * 0.6);
        const dist = ((span / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) * tight) / (side ? 0.8 : 1);
        cam.position.copy(centre).addScaledVector(new THREE.Vector3(...dir).normalize(), dist);
        cam.lookAt(centre);
        cam.updateProjectionMatrix();
        // first the figures alone, to outline them; then the backdrop behind them
        r.render(scene, cam);
        const figures = document.createElement("canvas");
        figures.width = w;
        figures.height = h;
        figures.getContext("2d").drawImage(r.domElement, 0, 0);
        scene.remove(group);
        const backdrop = this.artBackdrop(m, box, cam, dragonSide, air);
        scene.add(backdrop);
        scene.background = backdrop.userData.sky;
        r.render(scene, cam);
        scene.remove(backdrop);
        scene.background = null;
        const out2d = document.createElement("canvas");
        out2d.width = w;
        out2d.height = h;
        const g = out2d.getContext("2d");
        g.drawImage(r.domElement, 0, 0);
        g.filter = `drop-shadow(0 0 ${1.5 * px}px #140b06) drop-shadow(0 0 ${px}px #140b06)`;
        g.drawImage(figures, 0, 0);
        return out2d.toDataURL("image/jpeg", 0.9);
    }

    /** A ground tile, a mountain and a coloured sky behind a card's figures. */
    artBackdrop(m, box, cam, dragonSide, air) {
        const group = new THREE.Group();
        const size = box.getSize(new THREE.Vector3());
        const span = Math.max(size.x, size.z, size.y * 0.8);
        const centre = box.getCenter(new THREE.Vector3());
        // a flying figure soars well above the valley floor
        const floor = air ? box.min.y - span * 1.4 : box.min.y;
        const ground = m.pieces.hex_grass.clone();
        ground.scale.setScalar(span * (air ? 5 : 1.6));
        ground.position.set(centre.x, floor, centre.z);
        group.add(ground);
        // the mountain sits behind the figures, seen from the camera
        const away = centre.clone().sub(cam.position).setY(0).normalize();
        const mountain = m.pieces[dragonSide ? "mountain_B" : "mountain_A_grass_trees"].clone();
        mountain.scale.setScalar(span * 1.3);
        mountain.position.copy(centre).addScaledVector(away, span * 4.5).setY(floor - span * 0.35);
        group.add(mountain);
        const c = document.createElement("canvas");
        c.width = 4;
        c.height = 128;
        const g = c.getContext("2d");
        const grad = g.createLinearGradient(0, 0, 0, 128);
        if (dragonSide) {
            grad.addColorStop(0, "#2a0b07");
            grad.addColorStop(0.55, "#8a2a10");
            grad.addColorStop(1, "#e08a3a");
        } else {
            grad.addColorStop(0, "#0c1622");
            grad.addColorStop(0.55, "#2c4c62");
            grad.addColorStop(1, "#a7b9a0");
        }
        g.fillStyle = grad;
        g.fillRect(0, 0, 4, 128);
        const sky = new THREE.CanvasTexture(c);
        sky.colorSpace = THREE.SRGBColorSpace;
        group.userData.sky = sky;
        return group;
    }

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
        this.addLensflare(sun.position);
    }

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
    }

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
    }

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
    }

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
    }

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
    }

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
        this.tiles = new Map();
        for (let q = -BOARD_RADIUS; q <= BOARD_RADIUS; q++) {
            for (let r = -BOARD_RADIUS; r <= BOARD_RADIUS; r++) {
                if (hexDistance(q, r) > BOARD_RADIUS) continue;
                const at = hexCentre(q, r);
                const ring = new THREE.Mesh(edgeGeo, edge);
                ring.position.set(at.x, 0.012, at.z);
                ring.renderOrder = 1;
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
                this.scene.add(ring, fill);
                this.tiles.set(q + "," + r, { fill, q, r });
            }
        }
        this.addBoardBorder();
    }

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
    }

    addDragon(m) {
        const root = cloneSkinned(m.dragon.scene);
        const bones = {};
        root.traverse((o) => {
            if (o.isBone) bones[o.name] = o;
        });
        recolourDragon(root);
        // smooth shading: weld the faceted low-poly surface and recompute its normals
        root.traverse((o) => {
            if (!o.isSkinnedMesh) return;
            const geo = o.geometry.clone();
            geo.deleteAttribute("normal");
            o.geometry = mergeVertices(geo, 1e-4);
            o.geometry.computeVertexNormals();
        });
        poseDragon(root, bones);

        // scale so the body is DRAGON_LENGTH long, and stand it on its base; the bones give
        // the posed size (bounding boxes of skinned, quantized meshes do not)
        root.updateWorldMatrix(true, true);
        const box = new THREE.Box3();
        for (const bone of Object.values(bones))
            box.expandByPoint(bone.getWorldPosition(new THREE.Vector3()));
        const size = box.getSize(new THREE.Vector3());
        const model = new THREE.Group();
        model.add(root);
        const k = DRAGON_LENGTH / size.z;
        root.scale.setScalar(k);
        root.position.set(
            -((box.min.x + box.max.x) / 2) * k,
            -box.min.y * k + 0.09,
            -((box.min.z + box.max.z) / 2) * k - 0.15,
        );

        const figure = new THREE.Group();
        // the base can sink into the ground and fade while the dragon flies
        const base = miniBase(0.8, "#7a1d14");
        const baseMaterials = [];
        base.traverse((o) => {
            if (!o.isMesh) return;
            o.material.transparent = true;
            baseMaterials.push(o.material);
        });
        figure.add(base);
        figure.add(model);
        figure.add(this.makeNet());
        figure.add(this.pickProxy(0.85, 2.2));
        this.scene.add(figure);

        const rest = {};
        for (const [name, bone] of Object.entries(bones))
            rest[name] = bone.quaternion.clone();
        // the netted pose: wings pulled down and in, under the net
        model.updateWorldMatrix(true, true);
        for (const [side, s] of [
            ["L", 1],
            ["R", -1],
        ]) {
            rotateWorld(bones["Arm" + side], AXIS_Z, -s * 2.0);
            rotateWorld(bones["Forearm" + side], AXIS_Z, s * 0.8);
        }
        const netted = {};
        for (const [name, bone] of Object.entries(bones)) {
            netted[name] = bone.quaternion.clone();
            bone.quaternion.copy(rest[name]);
        }
        this.dragon = {
            base,
            baseMaterials,
            netted,
            netBlend: 0,
            figure,
            model,
            bones,
            rest,
            materials: [],
            pos: null,
            yaw: 0,
            targetYaw: 0,
            move: null,
            act: null,
            hurt: 0,
            fall: 0,
            label: this.makeLabel("dragon"),
        };
        root.traverse((o) =>
            o.isMesh ? this.dragon.materials.push(o.material) : null,
        );
        figure.visible = false;
    }

    /** A rope net draped over a figure: an uneven dome with sagging, jittered knots. */
    makeNet() {
        const geo = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
        const pos = geo.attributes.position;
        const v = new THREE.Vector3();
        for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i);
            // sag between the high points, and shift every knot a little
            const sag = 0.82 + 0.18 * Math.sin(Math.atan2(v.z, v.x) * 3 + 0.7);
            const jitter = () => (Math.random() - 0.5) * 0.09;
            pos.setXYZ(i, v.x * (1 + jitter()) + jitter(), v.y * sag + jitter(), v.z * (1 + jitter()) + jitter());
        }
        const net = new THREE.LineSegments(
            new THREE.WireframeGeometry(geo),
            new THREE.LineBasicMaterial({ color: "#cdb27a" }),
        );
        net.scale.set(1.0, 1.15, 1.05);
        net.rotation.z = 0.08;
        net.position.y = 0.06;
        net.visible = false;
        net.name = "net";
        return net;
    }

    /** An invisible column that makes a figure easy to click. */
    pickProxy(radius, height) {
        const proxy = new THREE.Mesh(
            new THREE.CylinderGeometry(radius, radius, height, 12),
            new THREE.MeshBasicMaterial({ visible: false }),
        );
        proxy.position.y = height / 2;
        proxy.name = "pick";
        return proxy;
    }

    addDwarves(m) {
        const clips = {};
        for (const clip of m.barbarian.animations) clips[clip.name] = clip;
        const build = (i, info) => {
            const { root, bones } = assembleDwarf(m, DWARF_PARTS[i]);
            if (i === 1) addHorns(bones);
            const box = new THREE.Box3().setFromObject(root, true);
            const k = DWARF_HEIGHT / (box.max.y - box.min.y);
            root.scale.setScalar(k);
            root.position.y = 0.09;
            const figure = new THREE.Group();
            figure.add(miniBase(0.4, info.colour));
            figure.add(root);
            figure.visible = false;
            this.scene.add(figure);
            const mixer = new THREE.AnimationMixer(root);
            const actions = {};
            for (const [name, clip] of Object.entries(clips))
                actions[name] = mixer.clipAction(clip);
            const idle = actions[DWARF_IDLE[i]];
            idle.play();
            idle.time = Math.random() * idle.getClip().duration;
            return { figure, root, bones, mixer, actions, current: idle };
        };
        this.dwarves = this.options.dwarves.map((info, i) => {
            const d = build(i, info);
            const ring = new THREE.Mesh(
                new THREE.RingGeometry(0.5, 0.62, 48),
                new THREE.MeshBasicMaterial({
                    color: "#ffd36e",
                    transparent: true,
                    opacity: 0.9,
                    depthWrite: false,
                    side: THREE.DoubleSide,
                }),
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.y = 0.03;
            ring.visible = false;
            d.figure.add(ring);
            d.figure.add(this.pickProxy(0.45, 1.3));
            // a see-through copy that shows where a move would take this dwarf
            const preview = build(i, info);
            this.setGhost(preview, true);
            return Object.assign(d, {
                ring,
                preview,
                pos: null,
                yaw: 0,
                alive: true,
                dead: false,
                move: null,
                label: this.makeLabel("dwarf", info),
            });
        });
    }

    makeLabel(kind, info) {
        const el = document.createElement("div");
        el.className = "board3d-label " + kind;
        if (info) el.style.setProperty("--dwarf", info.colour);
        this.labels.appendChild(el);
        el.hidden = true;
        return el;
    }

    setTheme(dark) {
        this.dark = dark;
        const sky = new THREE.Color(dark ? "#141b22" : "#c9d6dc");
        this.scene.background = sky;
        this.scene.fog = new THREE.Fog(sky, 16, 34);
        this.fitFog();
        this.hemi.intensity = dark ? 1.3 : 1.8;
    }

    /**
     * Right-drag (or one finger) turns the camera around the board centre; the wheel (or a
     * pinch) zooms. Left clicks and taps stay free for picking hexes.
     */
    addControls() {
        const c = new OrbitControls(this.camera, this.canvas);
        c.enablePan = false;
        c.enableDamping = true;
        c.dampingFactor = 0.3;
        c.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
        c.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
        c.minPolarAngle = 0.12;
        c.maxPolarAngle = 1.2;
        c.target.set(0, 0, 0.3);
        this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
        this.controls = c;
        this.addSmoothZoom();
    }

    /**
     * The wheel sets a zoom goal and the camera glides to it over a few frames, like smooth
     * scrolling in a browser. A pinch still zooms directly through the orbit controls.
     */
    addSmoothZoom() {
        this.zoomGoal = null;
        // capture on the stage runs before the orbit controls' own wheel listener on the canvas
        this.stage.addEventListener(
            "wheel",
            (e) => {
                if (e.target !== this.canvas) return;
                e.preventDefault();
                e.stopPropagation();
                const pixels = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
                const c = this.controls;
                const current = this.zoomGoal ?? this.camera.position.distanceTo(c.target);
                this.zoomGoal = THREE.MathUtils.clamp(current * Math.exp(pixels * 0.0012), c.minDistance, c.maxDistance);
            },
            { capture: true, passive: false },
        );
    }

    /** Moves the camera a share of the way to the zoom goal. Returns whether it moved. */
    stepZoom(dt) {
        if (this.zoomGoal === null) return false;
        const c = this.controls;
        const offset = this.camera.position.clone().sub(c.target);
        const distance = offset.length();
        const next = distance + (this.zoomGoal - distance) * (1 - Math.exp(-dt * 14));
        if (Math.abs(this.zoomGoal - next) < 0.002) this.zoomGoal = null;
        this.camera.position.copy(c.target).addScaledVector(offset.normalize(), next);
        return true;
    }

    /** Lifts the camera over any rock, tree or mountain between it and the board centre. */
    keepCameraClear() {
        const target = this.controls.target;
        const sph = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(target));
        const dir = new THREE.Vector3();
        let moved = false;
        for (let step = 0; step < 12 && sph.phi > this.controls.minPolarAngle; step++) {
            dir.setFromSpherical(sph).normalize();
            this.raycaster.set(target, dir);
            this.raycaster.far = sph.radius + 0.3;
            if (!this.raycaster.intersectObjects(this.obstacles, true).length) break;
            sph.phi = Math.max(this.controls.minPolarAngle, sph.phi - 0.06);
            moved = true;
        }
        this.raycaster.far = Infinity;
        if (!moved) return;
        this.camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(sph));
        this.camera.lookAt(target);
    }

    resize() {
        const w = this.stage.clientWidth;
        const h = this.stage.clientHeight;
        if (!w || !h) return;
        this.renderer.setSize(w, h, false);
        if (this.composer) this.composer.setSize(w, h, false);
        this.canvas.style.width = w + "px";
        this.canvas.style.height = h + "px";
        const aspect = w / h;
        this.camera.aspect = aspect;
        this.camera.updateProjectionMatrix();
        // the first fit keeps the whole board in view; later the player's camera stays put
        const portrait = aspect < 0.8;
        const fitWidth = portrait ? 7.4 : 8.6;
        const fitHeight = 7.8;
        const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
        const dist = Math.max(fitHeight / 2 / tan, fitWidth / 2 / (tan * aspect)) * 1.2;
        this.controls.minDistance = dist * 0.4;
        this.controls.maxDistance = dist * 1.35;
        if (this.fitted) return;
        this.fitted = true;
        const tilt = THREE.MathUtils.degToRad(portrait ? 66 : 58);
        // on a tall screen the HUD covers the top, so the board sits a little lower
        if (portrait) this.controls.target.set(0, 0, -1);
        this.camera.position.set(0, Math.sin(tilt) * dist, Math.cos(tilt) * dist + 0.3 + this.controls.target.z);
        this.camera.lookAt(this.controls.target);
        this.controls.update();
        this.fitFog();
    }

    /** Fog starts just past the board, wherever the camera is; a tall phone screen sits much farther back. */
    fitFog() {
        // the first resize can come before setTheme creates the fog
        if (!this.scene.fog) return;
        const d = this.camera.position.distanceTo(this.controls.target);
        this.scene.fog.near = d;
        this.scene.fog.far = d + 18;
    }

    /**
     * Shows a game state.
     *
     * @param {{dragon: {pos: number[], netted: boolean, left: number} | null,
     *          dwarves: {pos: number[] | null, hp: number, alive: boolean}[],
     *          targetHexes: number[][], targetDwarves: number[], hover: number[] | null}} view
     */
    update(view) {
        const first = !this.view || view.snap;
        this.view = view;
        const D = this.dragon;
        D.figure.visible = !!view.dragon;
        if (view.dragon) {
            const to = hexCentre(view.dragon.pos[0], view.dragon.pos[1]);
            if (!D.pos || first) D.figure.position.copy(to);
            else if (!D.pos.equals(to))
                D.move = {
                    from: D.figure.position.clone(),
                    to,
                    t: 0,
                    fly: D.nextFly,
                };
            D.nextFly = false;
            D.pos = to;
            D.hex = view.dragon.pos.slice();
            D.figure.getObjectByName("net").visible = !!view.dragon.netted;
            D.label.hidden = false;
            D.label.textContent = String(view.dragon.left);
            D.label.title = view.dragon.left + " wounds until the dragon falls";
            if (view.dragon.left <= 0 && !D.fall) D.fall = first ? FALL_END : 0.001;
            if (view.dragon.left > 0) D.fall = 0;
        } else D.label.hidden = true;

        view.dwarves.forEach((v, i) => {
            const d = this.dwarves[i];
            d.figure.visible = !!v.pos;
            d.label.hidden = !v.pos;
            this.showPreview(i, v.pos && v.preview);
            if (!v.pos) {
                d.pos = null;
                return;
            }
            const to = hexCentre(v.pos[0], v.pos[1]);
            this.setGhost(d, !!v.ghost);
            if (!d.pos || first || v.ghost) d.figure.position.copy(to);
            else if (!d.pos.equals(to)) {
                d.move = { from: d.figure.position.clone(), to, t: 0 };
                this.playDwarf(i, "Walking_A", { loop: true });
            }
            d.pos = to;
            d.label.innerHTML = "";
            const name = document.createElement("b");
            name.textContent = this.options.dwarves[i].letter;
            const hp = document.createElement("span");
            hp.textContent = String(v.hp);
            d.label.append(name, hp);
            d.label.title =
                this.options.dwarves[i].name + ": " + v.hp + " health";
            d.label.classList.toggle("dead", !v.alive);
            if (!v.alive && !d.dead) {
                d.dead = true;
                if (first) this.holdDeath(i);
            }
            if (v.alive && d.dead) {
                d.dead = false;
                this.playDwarf(i, DWARF_IDLE[i], { loop: true });
            }
            d.ring.visible = view.targetDwarves.includes(i);
        });

        const lit = new Set(view.targetHexes.map((h) => h[0] + "," + h[1]));
        const hover = view.hover ? view.hover[0] + "," + view.hover[1] : null;
        for (const [key, tile] of this.tiles) {
            tile.target = lit.has(key);
            tile.hover = key === hover;
            tile.fill.visible = tile.target || tile.hover;
        }
    }

    /** Animates the effects of a move. `winner` is the side that just won, if any. */
    play(fx, winner, reason) {
        const list = fx || [];
        // A bite plays out once its outcome is known. When the defender may still block,
        // the outcome arrives with their answer, so the dragon rears up and waits.
        const attack = list.find((f) => f.t === "attack");
        if (attack) this.pendingAttack = attack;
        const handled = new Set();
        const pa = this.pendingAttack;
        if (pa && pa.k === "bite") {
            const target = pa.targets[0];
            const outcome = list.find((f) => (f.t === "hit" || f.t === "block") && f.target === target);
            if (outcome) {
                this.resolveBite(target, outcome.t === "block", outcome.dmg);
                handled.add(outcome);
                this.pendingAttack = null;
            } else if (attack) this.dragonRear(target);
        } else if (pa && list.some((f) => f.t === "hit" || f.t === "block" || f.t === "wound")) this.pendingAttack = null;
        let delay = 0;
        let wounds = 0;
        for (const f of list) {
            if (handled.has(f)) continue;
            if (f.t === "dragon") this.dragon.nextFly = !!f.fly;
            else if (f.t === "attack") {
                if (f.k === "bite") {
                    delay = 0.6;
                    continue;
                }
                for (const i of f.by || []) {
                    this.faceDragon(i, true);
                    // the Archer raises the crossbow to aim before the shot
                    if (f.k === "crossbow") {
                        this.playDwarf(i, "2H_Ranged_Aiming", { then: "2H_Ranged_Shoot" });
                        this.shootBolt(i, 0.55);
                    } else this.playDwarf(i, DWARF_ATTACK[i], { then: DWARF_IDLE[i] });
                }
                delay = 0.45;
            } else if (f.t === "fire") {
                this.dragonFire(f.dir);
                delay = 0.6;
            } else if (f.t === "net") {
                this.faceDragon(2, true);
                this.playDwarf(2, "Throw", { then: DWARF_IDLE[2] });
            } else if (f.t === "hit")
                this.later(delay, () => {
                    this.knockBack(f.target);
                    this.playDwarf(f.target, "Hit_A", { then: DWARF_IDLE[f.target] });
                    this.popText(this.dwarves[f.target].figure, DWARF_HEIGHT + 0.3, "-" + f.dmg, "hurt");
                });
            else if (f.t === "dead")
                this.later(delay + 0.3, () =>
                    this.playDwarf(f.target, "Death_A", { hold: true }),
                );
            else if (f.t === "block")
                this.later(delay, () => {
                    if (f.target >= 0) {
                        this.blockDwarf(f.target);
                        this.popText(this.dwarves[f.target].figure, DWARF_HEIGHT + 0.3, "Blocked", "blocked");
                    } else {
                        this.dragonFlinch(0.5);
                        this.popText(this.dragon.figure, 1.7, "Guarded", "blocked");
                    }
                });
            else if (f.t === "wound") {
                // several wounds from one hit rise one after another
                const n = wounds++;
                this.later(delay + n * 0.18, () => {
                    this.dragonFlinch(1);
                    this.popText(this.dragon.figure, 1.7, "-1 " + AREAS[f.area].name, "hurt");
                });
            }
            else if (f.t === "free" || f.t === "fury") this.dragonRoar();
        }
        if (winner === DWARVES_SIDE) this.later(1.6, () => this.celebrate());
        if (winner === DRAGON_SIDE) {
            this.later(1.0, () => this.dragonRoar());
            // with every card spent, the hunt is over: the dragon leaves the valley
            if (reason === "time") this.later(2.4, () => this.dragonLeave());
        }
    }

    /**
     * The surviving dwarves celebrate. Two or three walk in to meet each other and slap
     * their raised hands together above the middle, then cheer; a lone survivor jumps with
     * a fist in the air.
     */
    celebrate() {
        const alive = this.dwarves.filter((d) => !d.dead);
        if (alive.length === 1) {
            const d = alive[0];
            const i = this.dwarves.indexOf(d);
            this.playDwarf(i, "Jump_Full_Short", { then: "Cheer" });
            return;
        }
        const centre = new THREE.Vector3();
        for (const d of alive) centre.add(d.figure.position);
        centre.divideScalar(alive.length);
        // meet beside the fallen dragon, not on top of it
        if (this.dragon.pos) {
            const away = centre.clone().sub(this.dragon.figure.position).setY(0);
            if (away.length() < 1.3) {
                if (away.lengthSq() < 1e-4) away.set(0, 0, 1);
                centre.copy(this.dragon.figure.position).setY(0).addScaledVector(away.normalize(), 1.3);
            }
        }
        const meetingPoint = centre.clone().setY(DWARF_HEIGHT * 1.05);
        // whole figures walk in, base and all, until their bases nearly touch; the farthest
        // walker sets when the hands go up
        const reachOf = (d) => Math.max(0, centre.clone().sub(d.figure.position).setY(0).length() - 0.48);
        const walk = Math.max(0.6, ...alive.map((d) => reachOf(d) / 1.6));
        for (const d of alive) {
            const i = this.dwarves.indexOf(d);
            const toward = centre.clone().sub(d.figure.position).setY(0).normalize();
            const from = d.figure.position.clone();
            d.meet = { t: 0, walk, from, to: from.clone().addScaledVector(toward, reachOf(d)) };
            d.yaw = yawTowards(d.figure.position, centre);
            // the arm goes up as the walk ends (see highFivePose)
            d.highFive = { t: 0.6 - walk, point: meetingPoint };
            if (reachOf(d) > 0.05) this.playDwarf(i, "Walking_A", { loop: true });
            this.later(walk, () => this.playDwarf(i, DWARF_IDLE[i], { loop: true }));
            this.later(walk + 0.75, () => this.playDwarf(i, "Cheer", { then: "Cheer" }));
        }
        // the hands meet at the top of the swing
        this.later(walk + 0.22, () => this.sparkBurst(meetingPoint, null, { color: "#fff2c0", count: 18, speed: 1.6, life: 0.4 }));
    }

    /** The dragon turns from the dwarves, beats its wings and flies up and out of the valley. */
    dragonLeave() {
        const D = this.dragon;
        const from = D.figure.position.clone();
        const away = from.lengthSq() > 0.01 ? from.clone().setY(0).normalize() : new THREE.Vector3(0, 0, -1);
        D.exit = { t: 0, from, away };
        D.targetYaw = Math.atan2(away.x, away.z);
    }

    /** Puts the figures back after an ending scene, before another game is shown. */
    resetEnding() {
        const D = this.dragon;
        if (D && D.exit) {
            D.figure.position.copy(D.exit.from);
            D.exit = null;
        }
        for (const d of this.dwarves) {
            if (d.meet && d.pos) d.figure.position.copy(d.pos);
            d.meet = null;
            d.highFive = null;
            d.root.position.x = d.root.position.z = 0;
        }
    }

    later(seconds, fn) {
        setTimeout(fn, seconds * 1000);
    }

    playDwarf(i, name, { loop = false, then = null, hold = false } = {}) {
        const d = this.dwarves[i];
        const next = d.actions[name];
        if (!next || (d.dead && name !== "Death_A")) return;
        next.reset();
        next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
        next.clampWhenFinished = hold;
        if (d.current !== next) next.crossFadeFrom(d.current, 0.2, false);
        next.play();
        d.current = next;
        d.then = then;
        d.mixer.removeEventListener("finished", d.onFinished);
        d.onFinished = (e) => {
            if (e.action !== next || !d.then) return;
            // a follow-up move plays once and then returns to idle; idle loops
            const idle = DWARF_IDLE[i];
            this.playDwarf(i, d.then, d.then === idle ? { loop: true } : { then: idle });
        };
        d.mixer.addEventListener("finished", d.onFinished);
    }

    holdDeath(i) {
        const d = this.dwarves[i];
        const pose = d.actions.Death_A_Pose || d.actions.Death_A;
        d.current.stop();
        pose.reset();
        pose.setLoop(THREE.LoopOnce, 1);
        pose.clampWhenFinished = true;
        pose.time = pose.getClip().duration;
        pose.play();
        d.current = pose;
    }

    faceDragon(i, now) {
        const d = this.dwarves[i];
        if (!this.dragon.pos) return;
        d.yaw = yawTowards(d.figure.position, this.dragon.figure.position);
        // the body turns towards d.yaw every frame (animateDwarves); its parent must stay unrotated
        if (now) d.root.rotation.y = d.yaw;
    }

    /** How far the dragon must lunge for its jaws to reach dwarf i. */
    biteReach(target) {
        const D = this.dragon;
        const d = this.dwarves[target];
        if (!d) return 0.5;
        D.targetYaw = yawTowards(D.figure.position, d.figure.position);
        // the jaws sit about 0.85 in front of the body's centre; stopping 0.3 short of the
        // dwarf's centre puts them on its shoulder instead of through it
        return Math.min(1.1, Math.max(0.2, D.figure.position.distanceTo(d.figure.position) - 1.15));
    }

    /** Rears up with wings raised and jaws open, holding until the bite is resolved. */
    dragonRear(target) {
        this.dragon.act = { kind: "rear", t: 0, reach: this.biteReach(target) };
    }

    /**
     * Lunges at dwarf `target`. A blocked bite meets the dwarf's shield or weapon: the dwarf
     * raises it as the jaws arrive and the dragon recoils. Otherwise the jaws close on the
     * dwarf, which rocks back and recovers. Both happen on the bite's own clock (see
     * animateDragon), so the dwarf reacts only when the teeth arrive.
     */
    resolveBite(target, blocked, dmg) {
        const D = this.dragon;
        // an already rearing dragon goes straight into the lunge
        const t = D.act && D.act.kind === "rear" ? 0.3 : 0;
        const events = [];
        if (blocked) {
            // the lunge stops at the shield at 0.55 s
            events.push({ at: 0.3, run: () => this.blockDwarf(target) });
            events.push({
                at: 0.55,
                run: () => {
                    const d = this.dwarves[target];
                    this.dragonFlinch(0.4);
                    // the dwarf is shoved back behind the shield but holds; sparks fly off it
                    this.knockBack(target, 0.55);
                    const toDragon = this.dragon.figure.position.clone().sub(d.figure.position).setY(0).normalize();
                    this.sparkBurst(d.figure.position.clone().addScaledVector(toDragon, 0.35).setY(0.6), toDragon);
                    this.popText(d.figure, DWARF_HEIGHT + 0.3, "Blocked", "blocked");
                },
            });
        } else
            // the jaws close on the dwarf at 0.6 s
            events.push({
                at: 0.6,
                run: () => {
                    this.knockBack(target);
                    this.playDwarf(target, "Hit_A", { then: DWARF_IDLE[target] });
                    this.popText(this.dwarves[target].figure, DWARF_HEIGHT + 0.3, "-" + dmg, "hurt");
                },
            });
        D.act = { kind: "bite", t, reach: this.biteReach(target), blocked, events };
    }

    /** Dwarf i blocks: the Warden raises his shield, the others sweep their weapon up in both hands. */
    blockDwarf(i) {
        if (DWARF_SHIELD[i]) this.playDwarf(i, "Block", { then: DWARF_IDLE[i] });
        else this.dwarves[i].parry = { t: 0 };
    }

    /** Shows dwarf i's see-through copy on hex `at` (a planned move), or hides it when `at` is null. */
    showPreview(i, at) {
        const p = this.dwarves[i].preview;
        p.figure.visible = !!at;
        if (!at) return;
        p.figure.position.copy(hexCentre(at[0], at[1]));
        if (this.dragon.pos) p.root.rotation.y = yawTowards(p.figure.position, this.dragon.figure.position);
    }

    /**
     * Shows a dwarf as a see-through preview, e.g. on the hovered hex while placing it.
     * Each figure gets its own copies of its materials the first time, since the dwarves
     * are built from shared parts.
     */
    setGhost(d, on) {
        if (!!d.ghost === on) return;
        d.ghost = on;
        if (!d.ownMaterials) {
            d.ownMaterials = [];
            d.figure.traverse((o) => {
                if (!o.isMesh || o === d.ring) return;
                o.material = o.material.clone();
                // keep each material's own transparency and opacity (the contact shadow is a soft texture)
                o.material.userData.base = { transparent: o.material.transparent, opacity: o.material.opacity };
                d.ownMaterials.push(o.material);
            });
        }
        for (const m of d.ownMaterials) {
            const base = m.userData.base;
            m.transparent = on || base.transparent;
            m.opacity = base.opacity * (on ? 0.8 : 1);
        }
        // drawn after the glowing hex fill, which would otherwise wash the preview out
        d.figure.traverse((o) => (o.renderOrder = on ? 3 : 0));
    }

    /** A word or number that rises from a figure and fades, e.g. "-2" or "Blocked". */
    popText(figure, height, text, kind) {
        const el = document.createElement("div");
        el.className = "pop-text " + kind;
        el.textContent = text;
        this.labels.appendChild(el);
        const pop = { el, figure, height };
        this.pops.push(pop);
        setTimeout(() => {
            el.remove();
            this.pops.splice(this.pops.indexOf(pop), 1);
        }, 1400);
    }

    /** A bitten or burnt dwarf rocks back on its base and finds its footing again. */
    knockBack(i, strength = 1) {
        const d = this.dwarves[i];
        if (!d || !this.dragon.pos) return;
        const away = d.figure.position.clone().sub(this.dragon.figure.position).setY(0).normalize();
        d.knock = { t: 0, away, strength };
    }

    /**
     * A spray of particles, e.g. sparks where the dragon's teeth meet a shield. With `dust`
     * they are a slow, drifting cloud instead of glowing sparks.
     */
    sparkBurst(at, toward, { color = "#ffd890", count = 28, speed = 3.2, size = 0.22, life = 0.5, dust = false } = {}) {
        const pos = new Float32Array(count * 3);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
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
    }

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
                this.scene.remove(s.points);
                s.points.geometry.dispose();
                s.points.material.dispose();
                this.sparks.splice(k, 1);
            }
        }
    }

    dragonFire(dir) {
        const DIRS = [
            [1, 0],
            [1, -1],
            [0, -1],
            [-1, 0],
            [-1, 1],
            [0, 1],
        ];
        const D = this.dragon;
        const [dq, dr] = DIRS[dir] || DIRS[0];
        const far = hexCentre(D.hex[0] + dq * 3, D.hex[1] + dr * 3);
        D.targetYaw = yawTowards(D.figure.position, far);
        D.act = { kind: "fire", t: 0 };
        this.later(0.35, () => {
            const mouth = D.bones.Jaw001 || D.bones.Head001;
            const from = mouth.getWorldPosition(new THREE.Vector3());
            const to = far.clone();
            to.y = 0.4;
            this.fire.start(from, to);
        });
    }

    dragonFlinch(strength) {
        this.dragon.hurt = 0.6 * strength;
    }

    dragonRoar() {
        this.dragon.act = { kind: "roar", t: 0 };
    }

    /** A crossbow bolt from dwarf i to the dragon, loosed after `delay` seconds. */
    shootBolt(i, delay = 0.35) {
        const d = this.dwarves[i];
        const bolt = new THREE.Mesh(
            new THREE.CylinderGeometry(0.025, 0.025, 0.4, 6),
            new THREE.MeshStandardMaterial({ color: "#d8cdb8" }),
        );
        bolt.rotation.x = Math.PI / 2;
        const holder = new THREE.Group();
        holder.add(bolt);
        const from = d.figure.position.clone();
        from.y = 0.65;
        const to = this.dragon.figure.position.clone();
        to.y = 0.9;
        holder.position.copy(from);
        holder.lookAt(to);
        holder.visible = false;
        this.scene.add(holder);
        this.bolts.push({ holder, from, to, t: -delay / 0.3 });
    }

    /**
     * The board hex under a pointer, or null. A figure stands in front of the hexes behind
     * it, so the ground decides when it shows a target hex (a tall dragon would otherwise
     * hide the hexes behind it). A target dwarf still wins over the ground behind it.
     */
    hexAt(clientX, clientY) {
        const rect = this.canvas.getBoundingClientRect();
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
    }

    /** The board hex at a point on the ground, or null off the board. */
    hexOf(point) {
        const q = point.x / 1.5;
        const r = point.z / SQRT3 - q / 2;
        const h = hexRound(q, r);
        return hexDistance(h[0], h[1]) <= BOARD_RADIUS ? h : null;
    }

    loop() {
        const now = performance.now();
        const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
        this.lastFrame = now;
        this.time += dt;
        if (!this.stage.clientWidth) return;
        const zoomed = this.stepZoom(dt);
        if (this.controls.update(dt) || zoomed) {
            this.keepCameraClear();
            this.fitFog();
        }
        this.animateDragon(dt);
        this.animateDwarves(dt);
        this.animateHexes();
        this.fire.tick(dt);
        this.animateBolts(dt);
        this.animateSparks(dt);
        if (this.windTime) this.windTime.value = this.time;
        this.composer.render(dt);
        this.placeLabels();
    }

    animateHexes() {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 4);
        for (const tile of this.tiles.values()) {
            if (!tile.fill.visible) continue;
            tile.fill.material.color.set(
                tile.target ? (this.dark ? "#7fe0ff" : "#2a7fd0") : "#ffffff",
            );
            tile.fill.material.opacity = tile.target
                ? 0.28 + 0.22 * pulse + (tile.hover ? 0.2 : 0)
                : 0.22;
        }
        for (const d of this.dwarves) {
            if (!d.ring.visible) continue;
            d.ring.material.opacity = 0.55 + 0.45 * pulse;
            d.ring.scale.setScalar(1 + 0.06 * pulse);
        }
    }

    animateDragon(dt) {
        const D = this.dragon;
        if (!D.figure.visible) return;
        const t = this.time;
        const B = D.bones;
        // ease the wings between their raised rest pose and the netted pose; a fallen dragon's
        // wings sag the same way
        const wantNet = this.view && this.view.dragon && this.view.dragon.netted ? 1 : 0;
        D.netBlend += (wantNet - D.netBlend) * Math.min(1, dt * 3);
        const limp = D.fall > 0 ? smooth((D.fall - 1.2) / 0.6) : 0;
        const wingsDown = Math.max(D.netBlend, limp * 0.85);
        for (const [name, q] of Object.entries(D.rest))
            B[name].quaternion.copy(q).slerp(D.netted[name], wingsDown);

        // walking or flying between hexes
        let flap = 0;
        let sink = 0;
        if (D.move) {
            const mv = D.move;
            mv.t += dt / (mv.fly ? 1.3 : 0.8);
            const k = smooth(mv.t);
            D.figure.position.lerpVectors(mv.from, mv.to, k);
            if (mv.fly) {
                D.figure.position.y = Math.sin(Math.PI * Math.min(1, mv.t)) * 1.6;
                flap = 1;
                // the base sinks into the ground on take-off and rises again on landing
                sink = smooth(Math.min(1, Math.min(mv.t, 1 - mv.t) * 5));
            } else D.figure.position.y = Math.abs(Math.sin(mv.t * Math.PI * 3)) * 0.08;
            D.targetYaw = yawTowards(mv.from, mv.to);
            if (mv.t >= 1) {
                D.figure.position.copy(mv.to);
                D.move = null;
                sink = 0;
            }
        } else if (D.exit) {
            // leaving the valley: climb and speed up along the way out
            const ex = D.exit;
            ex.t += dt;
            const k = Math.max(0, ex.t - 0.3);
            D.figure.position.copy(ex.from).addScaledVector(ex.away, k * k * 2.2);
            D.figure.position.y = Math.min(1, ex.t * 1.5) * 0.6 + k * k * 1.2;
            flap = 1;
            sink = Math.min(1, ex.t * 3);
        } else if (!D.act && this.view) {
            // otherwise watch the nearest dwarf
            let best = null;
            for (const d of this.dwarves) {
                if (!d.figure.visible || d.dead) continue;
                const dist = d.figure.position.distanceTo(D.figure.position);
                if (!best || dist < best.dist) best = { dist, d };
            }
            if (best)
                D.targetYaw = yawTowards(
                    D.figure.position,
                    best.d.figure.position,
                );
        }
        D.yaw = turnAngle(D.yaw, D.targetYaw, dt * 4);
        D.model.rotation.y = D.yaw;
        D.figure.getObjectByName("net").rotation.y = D.yaw;
        D.base.position.y = -D.figure.position.y - sink * 0.12;
        for (const mat of D.baseMaterials) mat.opacity = 1 - sink;

        // breathing, wing and tail motion on top of the pose; a dead dragon lies still
        const alive = 1 - limp;
        const breathe = Math.sin(t * 1.6) * alive;
        const wing = (flap ? Math.sin(t * 14) * 0.5 : Math.sin(t * 1.1) * 0.06) * alive;
        rotateLocal(B.Spine003, AXIS_X, breathe * 0.025);
        rotateLocal(B.ArmL, AXIS_Z, wing);
        rotateLocal(B.ArmR, AXIS_Z, -wing);
        for (let k = 1; k <= 7; k++)
            if (B["Tail00" + k])
                rotateLocal(
                    B["Tail00" + k],
                    AXIS_Y,
                    Math.sin(t * 1.3 - k * 0.5) * 0.06 * alive,
                );
        if (B.Spine008)
            rotateLocal(B.Spine008, AXIS_X, Math.sin(t * 0.9) * 0.04 * alive);

        // bite, fire, roar; their events (a bite's contact) run on the same clock
        if (D.act) {
            const a = D.act;
            a.t += dt;
            for (const e of a.events || [])
                if (!e.done && a.t >= e.at) {
                    e.done = true;
                    e.run();
                }
            // a rearing dragon holds its pose until the bite resolves (or gives up after 30 s)
            const len = a.kind === "fire" ? 1.6 : a.kind === "roar" ? 1.4 : a.kind === "rear" ? 30 : 1.3;
            const k = Math.sin(Math.PI * Math.min(1, a.t / len));
            if (a.kind === "bite" || a.kind === "rear") this.biteMotion(a, B);
            else if (B.Jaw001) rotateLocal(B.Jaw001, AXIS_X, 0.5 * k);
            if (a.kind === "roar") rotateLocal(B.Spine005, AXIS_X, -0.3 * k);
            if (a.t >= len) {
                D.act = null;
                D.model.position.set(0, 0, 0);
            }
        }

        // a red flash and a shake when wounded
        if (D.hurt > 0) {
            D.hurt = Math.max(0, D.hurt - dt);
            const glow = D.hurt * 1.5;
            for (const mat of D.materials)
                if (mat.name !== "Yellow")
                    mat.emissive.setRGB(glow, glow * 0.1, 0);
            D.model.position.x = Math.sin(t * 60) * 0.04 * D.hurt;
        }

        if (D.fall > 0) this.dragonFall(dt);
        else if (D.model.rotation.z !== 0) {
            // a new game after a fallen dragon: stand it up and light its eyes again
            D.model.rotation.set(0, D.yaw, 0);
            D.model.position.y = 0;
            for (const mat of D.materials) if (mat.name === "Yellow") mat.emissiveIntensity = 1.4;
        }
    }

    /**
     * The dragon's death, on its own clock D.fall (seconds): it rears in agony with wings
     * thrashing and jaws wide (to 0.7 s), its legs buckle (0.6 to 1.0 s), it topples onto
     * its side and bounces once in a cloud of dust (impact at 1.5 s), then its wings, neck
     * and jaw go slack and the glow fades from its eyes.
     */
    dragonFall(dt) {
        const D = this.dragon;
        const B = D.bones;
        const before = D.fall;
        D.fall = Math.min(FALL_END, D.fall + dt);
        const s = D.fall;

        const agony = smooth(s / 0.25) * (1 - smooth((s - 0.55) / 0.25));
        const thrash = Math.sin(s * 19) * agony;
        rotateLocal(B.Spine005, AXIS_X, -0.5 * agony);
        if (B.Spine008) rotateLocal(B.Spine008, AXIS_Z, 0.35 * thrash);
        rotateLocal(B.ArmL, AXIS_Z, 0.45 * agony + 0.3 * thrash);
        rotateLocal(B.ArmR, AXIS_Z, -0.45 * agony - 0.3 * thrash);

        // falls with growing speed, like under gravity, then bounces once
        const drop = Math.min(1, Math.max(0, (s - 0.8) / 0.7));
        const bounce = s > 1.5 ? Math.sin(Math.PI * Math.min(1, (s - 1.5) / 0.35)) * 0.1 : 0;
        const roll = 1.42 * drop * drop - bounce;
        const buckle = smooth((s - 0.6) / 0.4);
        D.model.rotation.set(0.12 * buckle * (1 - drop), D.yaw, roll);
        D.model.position.y = 0.1 * agony - 0.12 * buckle;

        const limp = smooth((s - 1.2) / 0.6);
        rotateLocal(B.Spine005, AXIS_X, 0.45 * limp);
        if (B.Spine008) rotateLocal(B.Spine008, AXIS_X, 0.3 * limp);
        if (B.Jaw001) rotateLocal(B.Jaw001, AXIS_X, 0.9 * agony + 0.3 * limp);
        for (const mat of D.materials)
            if (mat.name === "Yellow") mat.emissiveIntensity = 1.4 * (1 - smooth((s - 1.5) / 1.1)) + 0.05;

        if (before < 1.5 && s >= 1.5) {
            // dust where the body hits the ground, on the side it falls to
            const side = new THREE.Vector3(Math.cos(D.yaw), 0, -Math.sin(D.yaw));
            const at = D.figure.position.clone().addScaledVector(side, -0.55).setY(0.15);
            this.sparkBurst(at, null, { color: "#9a8466", count: 40, speed: 2.2, size: 0.55, life: 1.6, dust: true });
        }
    }

    /**
     * The bite in three beats: rear up with wings lifted and jaws open (0 to 0.35 s),
     * lunge with a twist of the head until the jaws reach the dwarf and snap (to 0.6 s),
     * then settle back.
     */
    biteMotion(a, B) {
        const D = this.dragon;
        const t = a.kind === "rear" ? Math.min(a.t, 0.33) : a.t;
        // waiting for the defender: neck drawn back, swaying, ready to strike
        if (a.kind === "rear") {
            const ready = smooth(Math.min(1, a.t / 0.4));
            rotateLocal(B.Spine005, AXIS_X, (-0.2 + Math.sin(a.t * 3.1) * 0.07) * ready);
            if (B.Spine008) rotateLocal(B.Spine008, AXIS_Z, Math.sin(a.t * 2.3) * 0.18 * ready);
        }
        const rear = smooth(t / 0.35) * (1 - smooth((t - 0.35) / 0.2));
        // a blocked lunge stops at the shield and snaps back; a bite follows through
        const lunge = a.blocked
            ? smooth((t - 0.3) / 0.25) * (1 - smooth((t - 0.55) / 0.25)) * 0.65
            : smooth((t - 0.3) / 0.25) * (1 - smooth((t - 0.75) / 0.5));
        const recoil = a.blocked ? smooth((t - 0.55) / 0.12) * (1 - smooth((t - 0.7) / 0.45)) : 0;
        const open = smooth(t / 0.3) * (1 - smooth((t - 0.5) / 0.1));
        rotateLocal(B.ArmL, AXIS_Z, 0.35 * (rear + lunge + recoil));
        rotateLocal(B.ArmR, AXIS_Z, -0.35 * (rear + lunge + recoil));
        rotateLocal(B.Spine005, AXIS_X, -0.35 * rear + 0.55 * lunge - 0.45 * recoil);
        if (B.Spine008) rotateLocal(B.Spine008, AXIS_Z, 0.45 * lunge - 0.3 * recoil);
        if (B.Jaw001) rotateLocal(B.Jaw001, AXIS_X, 0.8 * open + 0.3 * recoil);
        const fwd = new THREE.Vector3(Math.sin(D.yaw), 0, Math.cos(D.yaw));
        D.model.position.copy(fwd.multiplyScalar(a.reach * lunge - 0.12 * rear - 0.15 * recoil));
    }

    animateDwarves(dt) {
        for (let i = 0; i < this.dwarves.length; i++) {
            const d = this.dwarves[i];
            if (!d.figure.visible) continue;
            if (d.move) {
                const mv = d.move;
                mv.t +=
                    dt / (0.55 * Math.max(1, mv.from.distanceTo(mv.to) / 1.7));
                d.figure.position.lerpVectors(
                    mv.from,
                    mv.to,
                    Math.min(1, mv.t),
                );
                d.yaw = yawTowards(mv.from, mv.to);
                if (mv.t >= 1) {
                    d.figure.position.copy(mv.to);
                    d.move = null;
                    if (!d.dead) this.playDwarf(i, DWARF_IDLE[i], { loop: true });
                }
            } else if (!d.dead && this.dragon.pos && !d.meet)
                d.yaw = yawTowards(
                    d.figure.position,
                    this.dragon.figure.position,
                );
            const body = d.root;
            body.rotation.y = turnAngle(body.rotation.y, d.yaw, dt * 6);
            // celebrating: walk in towards the other survivors
            if (d.meet) {
                d.meet.t += dt;
                d.figure.position.lerpVectors(d.meet.from, d.meet.to, smooth(d.meet.t / d.meet.walk));
            }
            // knocked back: slide away from the dragon and tip over a little, then recover
            if (d.knock) {
                d.knock.t += dt;
                const s = d.knock.strength;
                const k = Math.sin(Math.PI * Math.min(1, d.knock.t / 0.9)) * (1 - Math.min(1, d.knock.t / 0.9) * 0.3);
                // a weaker push (a blocked bite) braces and trembles instead of tipping over
                const tremble = s < 1 ? Math.sin(d.knock.t * 70) * 0.025 * k : 0;
                body.position.x = d.knock.away.x * (0.22 * s * k + tremble);
                body.position.z = d.knock.away.z * (0.22 * s * k + tremble);
                body.rotation.x = -0.35 * s * k;
                if (d.knock.t >= 0.9) {
                    d.knock = null;
                    body.position.x = body.position.z = 0;
                    body.rotation.x = 0;
                }
            }
            d.mixer.update(dt);
            if (d.parry) this.parryPose(d, dt);
            if (d.highFive) this.highFivePose(d, dt);
            if (d.preview.figure.visible) d.preview.mixer.update(dt);
        }
    }

    /**
     * A dwarf without a shield blocks with its weapon: both hands sweep it up from low in
     * front to above the face, hold it there against the jaws, then let it down again.
     * The pose goes on top of the idle clip.
     */
    parryPose(d, dt) {
        const p = d.parry;
        p.t += dt;
        if (p.t >= 1) {
            d.parry = null;
            return;
        }
        const weight = smooth(p.t / 0.12) * (1 - smooth((p.t - 0.7) / 0.3));
        const up = smooth((p.t - 0.05) / 0.2);
        const facing = d.root.getWorldQuaternion(new THREE.Quaternion());
        for (const [side, s] of [
            ["l", 1],
            ["r", -1],
        ]) {
            // the character faces +Z with its left hand on +X; the forearms meet in front
            const upper = new THREE.Vector3(s * 0.3, -0.3 + 0.8 * up, 0.85).normalize().applyQuaternion(facing);
            const fore = new THREE.Vector3(-s * (0.4 + 0.15 * up), -0.2 + 1.05 * up, 0.9 - 0.65 * up).normalize().applyQuaternion(facing);
            aimBone(d.bones["upperarm" + side], d.bones["lowerarm" + side], upper, weight);
            aimBone(d.bones["lowerarm" + side], d.bones["wrist" + side], fore, weight);
        }
    }

    /** Raises the right arm towards the meeting point above the survivors, for the high five. */
    highFivePose(d, dt) {
        const h = d.highFive;
        h.t += dt;
        if (h.t >= 1.7) {
            d.highFive = null;
            return;
        }
        const weight = smooth((h.t - 0.5) / 0.3) * (1 - smooth((h.t - 1.3) / 0.4));
        if (weight <= 0) return;
        const shoulder = d.bones.upperarmr.getWorldPosition(new THREE.Vector3());
        const reach = h.point.clone().sub(shoulder).normalize();
        aimBone(d.bones.upperarmr, d.bones.lowerarmr, reach, weight);
        aimBone(d.bones.lowerarmr, d.bones.wristr, reach, weight);
    }

    animateBolts(dt) {
        this.bolts = this.bolts.filter((b) => {
            b.t += dt / 0.3;
            if (b.t < 0) return true;
            b.holder.visible = true;
            b.holder.position.lerpVectors(b.from, b.to, Math.min(1, b.t));
            b.holder.position.y += Math.sin(Math.PI * Math.min(1, b.t)) * 0.3;
            if (b.t < 1) return true;
            this.scene.remove(b.holder);
            this.dragonFlinch(0.6);
            return false;
        });
    }

    placeLabels() {
        const w = this.stage.clientWidth;
        const h = this.stage.clientHeight;
        const at = new THREE.Vector3();
        const put = (label, figure, height) => {
            if (label.hidden) return;
            at.copy(figure.position);
            at.y += height;
            at.project(this.camera);
            label.style.transform = `translate(${((at.x + 1) / 2) * w}px, ${((1 - at.y) / 2) * h}px) translate(-50%, -100%)`;
        };
        put(this.dragon.label, this.dragon.figure, 2.3);
        for (const p of this.pops) put(p.el, p.figure, p.height);
        this.dwarves.forEach((d) =>
            put(d.label, d.figure, DWARF_HEIGHT + 0.25),
        );
        if (this.hint && this.hint.at) put(this.hint.el, { position: this.hint.at }, DWARF_HEIGHT + 0.75);
    }

    /**
     * Shows a bobbing arrow with a word over hex `at` (e.g. "Pick up" over a placed dwarf),
     * or hides it when `at` is null.
     */
    showHint(at, text) {
        if (!this.hint) {
            const el = document.createElement("div");
            el.className = "board-hint";
            el.hidden = true;
            this.labels.appendChild(el);
            this.hint = { el, at: null };
        }
        this.hint.at = at ? hexCentre(at[0], at[1]) : null;
        this.hint.el.hidden = !at;
        if (at) this.hint.el.textContent = text;
    }
}

function rotateLocal(bone, axis, angle) {
    if (!bone || !angle) return;
    bone.quaternion.multiply(
        new THREE.Quaternion().setFromAxisAngle(axis, angle),
    );
}
