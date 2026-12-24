// Model loading and preparation: glTF parsing, material weathering, dwarf assembly,
// dragon posing and the small mesh helpers (shadows, miniature bases, textures).

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { dwarfClips, modelBytes, modelNames } from "wyrm-assets";
import { readClip } from "../anim/recording.js";
import { CROWN, DWARF_MODELS, dressDwarf } from "./dwarf-model.js";
import { rotateWorld, AXIS_Y, AXIS_Z, AXIS_X } from "./geometry.js";
import { SUN_AT } from "./palette.js";

/**
 * Loads every model. `onModel(loaded, total)` is called after each one. `sculpted` holds the
 * dwarves' own models by dwarf index, and nothing for one who is still put together from parts.
 */
export async function loadModels(onModel) {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    let loaded = 0;
    const load = async (name) => {
        const model = await loader.parseAsync(await modelBytes(name), "");
        loaded++;
        onModel?.(loaded, modelNames.length);
        return [name, model];
    };
    const { dragon, barbarian, knight, rogue, scenery, ...others } = Object.fromEntries(await Promise.all(modelNames.map(load)));
    const sculpted = DWARF_MODELS.map((name) => others[name] && dressDwarf(others[name]));
    // the build keeps the clips apart from the model they came in, because they take less room that way
    barbarian.animations = Object.entries(await dwarfClips()).map(([name, recording]) => readClip(name, recording));
    const pieces = {};
    for (const node of scenery.scene.children) pieces[node.name] = node;
    mossify(scenery.scene);
    simplifyMaterials(scenery.scene);
    weather(scenery.scene);
    return { dragon, barbarian, knight, rogue, sculpted, pieces };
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
 * Builds dwarf `i` on the Barbarian's skeleton: his own model if he has one, or else parts of the
 * three KayKit characters. Skinned parts are bound to the Barbarian's bones; rigid parts hang off
 * the bone they came from.
 */
function assembleDwarf(m, i) {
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
    let parts = DWARF_PARTS[i];
    if (m.sculpted[i]) {
        // his body, and the weapons he carries: from his model, or the old one while it lacks them
        const body = m.sculpted[i].scene.getObjectsByProperty("isSkinnedMesh", true).map((mesh) => mesh.name);
        parts = [...body, ...parts.filter((name) => DWARF_WEAPONS.includes(name))];
        sources.unshift(m.sculpted[i]);
    }
    let skinParent = null;
    m.barbarian.scene.traverse((o) => {
        if (o.isSkinnedMesh && !skinParent) skinParent = o.parent.name;
    });
    for (const name of parts) {
        let src = null;
        for (const s of sources) src ||= s.scene.getObjectsByProperty("isMesh", true).find((o) => o.name === name);
        if (!src) throw new Error("missing model part " + name);
        if (src.isSkinnedMesh) {
            const mesh = new THREE.SkinnedMesh(src.geometry, src.material);
            mesh.name = name;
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

/**
 * Draws a dwarf's parts in as few meshes as it can: the skinned parts that share a material,
 * and the rigid parts riding a bone (horns, helmet, cape), become one skinned mesh, on one
 * skeleton. Twenty-odd draws and bone textures a frame become a handful. What the game moves
 * or hides by itself stays apart: the weapons in the hand slots and the Netter's net.
 */
function mergeParts(root) {
    const skinned = [];
    const rigid = [];
    root.traverse((o) => {
        if (o.isSkinnedMesh) skinned.push(o);
        else if (o.isMesh && o.parent.isBone && !o.parent.name.startsWith("handslot") && o.name !== WORN_NET) rigid.push(o);
    });
    mergeSkinned(root, skinned, rigid, (material) => {
        // a material of their own: one shared with the loose weapons would make three.js
        // look its shader up again on every draw
        if (!skinnedMaterials.has(material)) skinnedMaterials.set(material, material.clone());
        return skinnedMaterials.get(material);
    });
}

const skinnedMaterials = new Map();

/**
 * Replaces the meshes `skinned` and `rigid` (each a child of a bone) under `root` with one
 * skinned mesh per material that `materialFor(material, geometry)` returns.
 */
function mergeSkinned(root, skinned, rigid, materialFor) {
    // the bones stand in their rest pose now, which is the pose the skeletons are bound in
    root.updateMatrixWorld(true);
    // the skeletons of the merged meshes; a part joins one whose bones and bind pose match its own
    const skeletons = [];
    const groups = new Map();
    const add = (mesh, skeleton, geometry) => {
        const material = materialFor(mesh.material, geometry);
        const key = material.uuid + " " + skeleton.uuid;
        if (!groups.has(key)) groups.set(key, { material, skeleton, geometries: [], receiveShadow: mesh.receiveShadow });
        groups.get(key).geometries.push(geometry);
        mesh.removeFromParent();
    };
    for (const mesh of skinned) {
        let skeleton = null;
        let transform = null;
        for (const candidate of skeletons) if ((transform = bindTransform(mesh, (skeleton = candidate)))) break;
        if (!transform) {
            // bound in the units of the dwarf himself: those of a compressed mesh are its own
            skeleton = new THREE.Skeleton(mesh.skeleton.bones);
            transform = bindTransform(mesh, skeleton);
            if (!transform) throw new Error(mesh.name + " was not modelled in the skeleton's rest pose");
            skeletons.push(skeleton);
        }
        const geometry = floatGeometry(mesh.geometry).applyMatrix4(transform);
        const { skinIndex, skinWeight } = mesh.geometry.attributes;
        const indices = new Uint16Array(skinIndex.count * 4);
        const weights = new Float32Array(skinIndex.count * 4);
        for (let i = 0; i < skinIndex.count; i++)
            for (let c = 0; c < 4; c++) {
                weights[i * 4 + c] = skinWeight.getComponent(i, c);
                indices[i * 4 + c] = Math.max(0, skeleton.bones.indexOf(mesh.skeleton.bones[skinIndex.getComponent(i, c)]));
            }
        geometry.setAttribute("skinIndex", new THREE.BufferAttribute(indices, 4));
        geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
        add(mesh, skeleton, geometry);
    }
    for (const mesh of rigid) {
        const skeleton = skeletons.find((s) => s.bones.includes(mesh.parent));
        if (!skeleton) continue;
        const bone = skeleton.bones.indexOf(mesh.parent);
        mesh.updateMatrix();
        const geometry = floatGeometry(mesh.geometry).applyMatrix4(skeleton.boneInverses[bone].clone().invert().multiply(mesh.matrix));
        const count = geometry.attributes.position.count;
        const indices = new Uint16Array(count * 4);
        const weights = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) {
            indices[i * 4] = bone;
            weights[i * 4] = 1;
        }
        geometry.setAttribute("skinIndex", new THREE.BufferAttribute(indices, 4));
        geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
        add(mesh, skeleton, geometry);
    }
    for (const { material, skeleton, geometries, receiveShadow } of groups.values()) {
        const mesh = new THREE.SkinnedMesh(mergeGeometries(geometries), material);
        mesh.receiveShadow = receiveShadow;
        root.add(mesh);
        mesh.bind(skeleton, new THREE.Matrix4());
    }
}

/**
 * The matrix that takes `mesh`'s vertices into the bind space of `skeleton`, or null when no
 * one matrix does for all of its bones.
 */
function bindTransform(mesh, skeleton) {
    let transform = null;
    const expected = new THREE.Matrix4();
    const actual = new THREE.Matrix4();
    for (let j = 0; j < mesh.skeleton.bones.length; j++) {
        const k = skeleton.bones.indexOf(mesh.skeleton.bones[j]);
        if (k === -1) return null;
        actual.multiplyMatrices(mesh.skeleton.boneInverses[j], mesh.bindMatrix);
        if (!transform) {
            transform = skeleton.boneInverses[k].clone().invert().multiply(actual);
            continue;
        }
        expected.multiplyMatrices(skeleton.boneInverses[k], transform);
        if (expected.elements.some((value, n) => Math.abs(value - actual.elements[n]) > 1e-3)) return null;
    }
    return transform;
}

/**
 * Builds dwarf `i` for the board and for the card pictures: the assembled parts, the net on the
 * Netter's back, the string of the Archer's crossbow, scaled to DWARF_HEIGHT. His soles are at
 * the origin of `root` and he faces +Z.
 */
export function buildDwarf(m, i) {
    const { root, bones } = assembleDwarf(m, i);
    const isSculpted = Boolean(m.sculpted[i]);
    if (i === 1 && !isSculpted) {
        addHorns(bones);
        tuckBeard(root.getObjectByName("Barbarian_Head"));
    }
    if (i === 2) addWornNet(bones);
    if (i === 0) addBowstring(root.getObjectByName("2H_Crossbow"));
    // the sculpted dwarves share one scale: their helmets rise above DWARF_HEIGHT and do not shrink them
    const height = isSculpted ? CROWN : new THREE.Box3().setFromObject(root, true).getSize(new THREE.Vector3()).y;
    mergeParts(root);
    root.scale.setScalar(DWARF_HEIGHT / height);
    return { root, bones };
}

/** Dwarf `i` as the board shows him, standing on his miniature base. */
export function buildDwarfFigure(m, i, colour) {
    const { root, bones } = buildDwarf(m, i);
    // a tip forward or back (rotation.x) is about the dwarf's own sideways axis
    root.rotation.order = "YXZ";
    root.position.y = 0.09;
    const figure = new THREE.Group();
    const base = miniBase(0.4, colour);
    figure.add(base);
    figure.add(root);
    return { figure, root, bones, base };
}

/** The names of the crossbow's string and of the bolt that lies on it, which the Archer's clips move (see anim/reload.js). */
export const BOWSTRING = "bowstring";
export const LOADED_BOLT = "loaded-bolt";
/**
 * The string in the crossbow's own frame (it points along +Z, its deck faces +Y): where it is
 * tied to the tips of the bow, where its middle crosses the deck, and how far back the catch
 * holds it when it is drawn. They are STRING in models/dwarf-archer.mjs, in the units of the
 * finished model.
 */
export const STRING_TIP = new THREE.Vector3(0.743, 0.236, 0.229);
export const STRING_MIDDLE = new THREE.Vector3(0, 0.289, 0.229);
export const STRING_DRAW = 0.44;

/** A string for the crossbow, whose model has none, and a bolt on its deck. The string's one morph target draws it (0 at rest, 1 on the catch). */
function addBowstring(crossbow) {
    const thickness = 0.012;
    const positions = [];
    const drawn = [];
    const index = [];
    for (const side of [-1, 1]) {
        const first = positions.length / 3;
        for (const [end, back] of [
            [STRING_TIP.clone().setX(side * STRING_TIP.x), 0],
            [STRING_MIDDLE, -STRING_DRAW],
        ])
            for (const [y, z] of [
                [-1, -1],
                [1, -1],
                [1, 1],
                [-1, 1],
            ]) {
                positions.push(end.x, end.y + y * thickness, end.z + z * thickness);
                drawn.push(0, 0, back);
            }
        for (let k = 0; k < 4; k++) {
            const [a, b] = [first + k, first + ((k + 1) % 4)];
            index.push(a, b, b + 4, a, b + 4, a + 4);
        }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    geometry.morphAttributes.position = [new THREE.Float32BufferAttribute(drawn, 3)];
    geometry.morphTargetsRelative = true;
    const string = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: "#a08e6c", roughness: 0.8, side: THREE.DoubleSide }));
    string.name = BOWSTRING;
    string.morphTargetInfluences[0] = 1;

    const bolt = boltMesh();
    const holder = new THREE.Group();
    holder.name = LOADED_BOLT;
    holder.add(bolt);
    // a unit of the crossbow's is a third of a metre, so the bolt is as long here as in flight.
    // It lies on the deck with its end against the drawn string
    holder.scale.setScalar(3);
    holder.position.set(0, STRING_MIDDLE.y + 0.006, STRING_MIDDLE.z - STRING_DRAW + thickness + (BOLT_LENGTH / 2) * 3);
    crossbow.add(string, holder);
}

const BOLT_LENGTH = 0.36;
let boltParts = null;

/** A crossbow bolt with its head and feathers, lying along its holder's forward axis. */
export function boltMesh() {
    boltParts ||= { geometry: boltGeometry(), material: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }) };
    return new THREE.Mesh(boltParts.geometry, boltParts.material);
}

function boltGeometry() {
    const HEAD = 0.075;
    const FEATHERS = 0.11;
    const end = -BOLT_LENGTH / 2;
    const coloured = (geometry, colour) => {
        const { r, g, b } = new THREE.Color(colour);
        geometry.deleteAttribute("uv");
        return geometry.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: geometry.attributes.position.count }, () => [r, g, b]).flat(), 3));
    };
    const shaft = new THREE.CylinderGeometry(0.012, 0.012, BOLT_LENGTH - HEAD, 6).rotateX(Math.PI / 2).translate(0, 0, -HEAD / 2);
    const head = new THREE.ConeGeometry(0.022, HEAD, 4).rotateX(Math.PI / 2).translate(0, 0, BOLT_LENGTH / 2 - HEAD / 2);
    // the third feather is left out: it would lie in the groove
    const feathers = [-1, 1].map((side) => {
        const feather = new THREE.PlaneGeometry(0.024, FEATHERS);
        // narrow in front
        feather.attributes.position.setX(1, -0.006);
        return feather.rotateX(Math.PI / 2).translate(0.024, 0, end + FEATHERS / 2 + 0.015).rotateZ(Math.PI / 2 - side * 1.15);
    });
    return mergeGeometries([coloured(shaft, "#6f5a42"), coloured(head, "#9a9ca0"), ...feathers.map((feather) => coloured(feather, "#857865"))]);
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

/**
 * Keeps the tip of a head's beard inside a closed helmet's chin guard. The beard keeps its
 * shape; only its lower front is drawn back a little, the more the lower and further forward
 * it is, so the goatee does not poke through the guard. The head's geometry is copied first,
 * since the other dwarves share it.
 */
function tuckBeard(head) {
    if (!head) return;
    const geo = head.geometry.clone();
    const pos = geo.attributes.position;
    geo.computeBoundingBox();
    const { min, max } = geo.boundingBox;
    const height = max.y - min.y;
    const depth = max.z - min.z;
    const chin = min.y + BEARD_TUCK.below * height;
    const front = min.z + BEARD_TUCK.behind * depth;
    for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        const z = pos.getZ(i);
        if (y >= chin || z <= front) continue;
        const low = (chin - y) / (chin - min.y);
        const forward = (z - front) / (max.z - front);
        const pull = BEARD_TUCK.pull * low * forward;
        pos.setZ(i, z - (z - front) * pull);
        pos.setY(i, y + (chin - y) * pull * 0.5);
    }
    head.geometry = geo;
}
// the beard's part below `below` of the head's height and in front of `behind` of its depth
// is drawn back by up to `pull` of its distance to that line
const BEARD_TUCK = { below: 0.3, behind: 0.6, pull: 0.6 };

/** The name of the net on the Netter's back, which the board hides while the net lies on the dragon. */
export const WORN_NET = "worn-net";

/**
 * The Netter's throwing net, worn like a cloak so it is clear who throws it: it spreads behind him
 * from his shoulders down to stone weights at his knees, in larger meshes than the net that lands
 * on the dragon (see buildNet), which still show at the board's distance. One mesh, in units of the
 * chest bone.
 */
function addWornNet(bones) {
    const ROWS = 5; // rows of half meshes from the shoulders down to the hem
    const MESHES = 5; // meshes across
    const ROPE = 0.019;
    const random = seededRandom(11);
    const smooth = (t) => t * t * (3 - 2 * t);

    // a knot `across` (-1 his right .. 1 his left) and `down` (0 the shoulders .. 1 the hem), round his back
    const knotAt = (across, down) => {
        const angle = across * (1.2 + 0.18 * down);
        // it hangs in folds, and sags between his shoulders
        const fold = 0.06 * down * Math.cos(across * 10 + 0.6);
        const wide = 0.37 + 0.33 * down ** 0.85 + fold;
        const deep = 0.335 + 0.2 * down ** 0.7 + fold;
        const y = 0.27 - 0.9 * down - 0.05 * Math.cos((across * Math.PI) / 2) * (1 - down) - 0.05 * down * Math.abs(across);
        const loose = () => (random() - 0.5) * 0.035 * smooth(Math.min(1, down * 2));
        return new THREE.Vector3(Math.sin(angle) * wide + loose(), y + loose(), -Math.cos(angle) * deep);
    };
    // odd rows sit half a mesh over, and reach the edges with a knot more
    const rows = Array.from({ length: ROWS + 1 }, (_, row) => {
        const count = MESHES + 1 - (row % 2);
        return Array.from({ length: count }, (_, k) => knotAt(((k + (row % 2) * 0.5) / MESHES) * 2 - 1, row / ROWS));
    });

    // no rope of it is tight
    const sagging = (a, b) => a.clone().lerp(b, 0.5).add(new THREE.Vector3((random() - 0.5) * 0.02, -0.022, 0));

    const net = netGeometry();
    for (let row = 0; row < ROWS; row++) {
        const shift = row % 2 ? 0 : -1;
        rows[row].forEach((knot, k) => {
            for (const next of [rows[row + 1][k + shift], rows[row + 1][k + shift + 1]]) if (next) net.rope([knot, sagging(knot, next), next], ROPE);
        });
    }
    // the edges: a cord along the shoulders, down both sides and round the hem
    const sides = [0, -1].map((at) => rows.filter((_, row) => row % 2 === 0 || row === ROWS).map((knots) => knots.at(at)));
    // between two knots a cord also draws in, towards his back
    const slack = (knots) => knots.flatMap((knot, k) => (k ? [sagging(knots[k - 1], knot).multiply(new THREE.Vector3(0.95, 1, 0.97)), knot] : [knot]));
    for (const knots of [rows[0], rows[ROWS], ...sides]) net.rope(slack(knots), ROPE * 1.15);
    // two strips of it hang forward over his shoulders and hold it there, so it shows from the front too
    for (const side of [-1, 1]) {
        // from the top down the knots of its inner edge, beside his beard; the outer edge lies lower, on his arm
        const strip = [[0.15, 0.312, 0.02], [0.15, 0.225, 0.2], [0.155, 0.07, 0.295], [0.165, -0.09, 0.305]].map(([x, y, z], row) =>
            [0, 1].map((outer) => new THREE.Vector3(side * (x + outer * 0.17), y - outer * (0.03 + 0.015 * row), z - outer * 0.075)),
        );
        const behind = side < 0 ? rows[0] : [...rows[0]].reverse();
        for (const outer of [0, 1]) net.rope([behind[1 - outer], ...strip.map((knots) => knots[outer])], ROPE);
        for (let row = 0; row < strip.length - 1; row++) {
            const corners = [...strip[row], ...strip[row + 1]];
            const middle = corners.reduce((sum, p) => sum.add(p), new THREE.Vector3()).multiplyScalar(0.25);
            middle.z += 0.015;
            for (const corner of corners) net.rope([corner, middle], ROPE * 0.85);
        }
        for (const knot of strip.at(-1)) net.stone(knot, 0.04, STONE);
    }
    rows[ROWS].forEach((knot) => net.stone(knot, 0.055 + 0.015 * random(), STONE));

    const worn = new THREE.Mesh(net.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    worn.name = WORN_NET;
    bones.chest.add(worn);
}

/** Tarred and muddy, darker than the ropes of the net in the air. */
const WORN_ROPE = new THREE.Color("#756850");
/** Its weights. */
const STONE = new THREE.Color("#66625b");

/** Collects ropes and stones, each in a colour of its own, for one geometry. */
function netGeometry() {
    const [positions, normals, colours, index] = [[], [], [], []];
    const random = seededRandom(5);
    const up = new THREE.Vector3(0, 1, 0);
    const vertex = (p, n, { r, g, b }) => {
        positions.push(p.x, p.y, p.z);
        normals.push(n.x, n.y, n.z);
        colours.push(r, g, b);
    };
    return {
        /** A twisted rope with three sides through `points`, thicker and darker at its ends, where it is knotted. */
        rope(points, radius) {
            const sides = 3;
            const tone = 0.75 + 0.5 * random();
            const first = positions.length / 3;
            const last = points.length - 1;
            points.forEach((p, i) => {
                const ahead = points[Math.min(last, i + 1)].clone().sub(points[Math.max(0, i - 1)]).normalize();
                const turn = new THREE.Quaternion().setFromUnitVectors(up, ahead);
                const isKnot = i === 0 || i === last;
                const colour = WORN_ROPE.clone().multiplyScalar(isKnot ? 0.5 * tone : tone);
                for (let k = 0; k < sides; k++) {
                    const angle = ((k + i * 0.5) / sides) * Math.PI * 2;
                    const n = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle)).applyQuaternion(turn);
                    vertex(p.clone().addScaledVector(n, isKnot ? radius * 1.6 : radius), n, colour);
                }
            });
            for (let i = 0; i < last; i++)
                for (let k = 0; k < sides; k++) {
                    const [a, b] = [first + i * sides + k, first + i * sides + ((k + 1) % sides)];
                    index.push(a, b + sides, a + sides, a, b, b + sides);
                }
        },
        /** A rough stone about `radius` large at `centre`. */
        stone(centre, radius, colour) {
            const tone = colour.clone().multiplyScalar(0.8 + 0.4 * random());
            const { position, normal } = new THREE.IcosahedronGeometry(radius).attributes;
            const squash = new THREE.Vector3(1, 0.8 + 0.4 * random(), 0.75 + 0.2 * random());
            for (let i = 0; i < position.count; i++) {
                index.push(positions.length / 3);
                vertex(new THREE.Vector3().fromBufferAttribute(position, i).multiply(squash).add(centre), new THREE.Vector3().fromBufferAttribute(normal, i), tone);
            }
        },
        build() {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
            geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
            geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
            return geometry.setIndex(index);
        },
    };
}

/** The parts in the hand slots; a sculpted dwarf takes those his model lacks from the old ones. */
const DWARF_WEAPONS = ["2H_Crossbow", "Barbarian_Round_Shield", "1H_Axe", "1H_Axe_Offhand"];

/** The parts of every dwarf without a model of his own, by dwarf index (Archer, Warden, Netter). */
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

/**
 * How each dwarf strikes: the Archer swings his crossbow like a club, the Warden chops, and the
 * Netter brings both axes down. `raise` is when in the clip the weapon is drawn back, and
 * `lands` when it strikes.
 */
export const DWARF_STRIKES = [
    { clip: "2H_Melee_Attack_Slice", raise: 0.3, lands: 0.45 },
    { clip: "1H_Melee_Attack_Chop", raise: 0.42, lands: 0.62 },
    { clip: "Dualwield_Melee_Attack_Slice", raise: 0.42, lands: 0.6 },
];

/** The idle stance per dwarf: the Archer holds his crossbow in both hands, like a rifle. */
export const DWARF_IDLE = ["2H_Melee_Idle", "Idle", "Idle"];

/** Only the Warden carries a shield; the others block with their weapon. */
export const DWARF_SHIELD = [false, true, false];

export const DWARF_HEIGHT = 1.0;

/**
 * Poses the dragon like the boxed miniature: wings raised in a V behind its back, neck up
 * and tail curled, so it fits on about one hex. The model faces +Z; its left wing is on +X.
 */
export function poseDragon(root, bones) {
    root.updateWorldMatrix(true, true);
    for (const [side, s] of [
        ["L", 1],
        ["R", -1],
    ]) {
        // off the ground the hand folds back along the wing's edge (the rig plants it)
        rotateWorld(bones["Claw" + side], AXIS_X, 0.35);
        rotateWorld(bones["Claw" + side], AXIS_Y, s * 1.0);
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

/** How many scales wide the tiling picture of the hide is, and how often it repeats along half the model's length. */
const HIDE_SCALES = 9;
const HIDE_REPEATS = 9;
/** How high the scales stand out, in the board's units. */
const HIDE_RELIEF = 0.004;

/**
 * Covers the dragon's hide in scales: a tiling picture, projected along the three axes of the
 * bind pose so the model needs no texture coordinates and the scales stay put when it moves.
 * The alpha of the vertex colours says how strongly the scales show (see models/sculpt.mjs).
 * The same picture, many times larger, spreads old grime over the hide; the scales stand out in
 * relief where they are large enough on the screen, and only their worn tops have a dull shine.
 */
function scaleHide(shader) {
    hideTexture ||= scalesTexture();
    shader.uniforms.hideTex = { value: hideTexture };
    shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vHidePos;\nvarying vec3 vHideNormal;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvHidePos = position;\nvHideNormal = normal;");
    shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform sampler2D hideTex;\nvarying vec3 vHidePos;\nvarying vec3 vHideNormal;")
        .replace(
            "#include <color_fragment>",
            `#include <color_fragment>
vec3 hAt = vHidePos * ${HIDE_REPEATS}.0;
vec3 hAxis = pow(abs(vHideNormal), vec3(4.0));
hAxis /= hAxis.x + hAxis.y + hAxis.z;
float hScale = dot(hAxis, vec3(texture2D(hideTex, hAt.zy).r, texture2D(hideTex, hAt.xz).r, texture2D(hideTex, hAt.xy).r));
float hGrime = smoothstep(0.35, 0.75, texture2D(hideTex, hAt.zy * 0.07 + hAt.x * 0.05).r);
diffuseColor.rgb *= mix(1.0, mix(0.5, 1.4, hScale), vColor.a);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15))) * vec3(0.8, 0.68, 0.55), 0.25 * (1.0 - hGrime));`,
        )
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(1.0, roughnessFactor, mix(1.0, hScale, vColor.a) * hGrime);")
        // the thin skin of the wings (alpha 0.18) hardly shines, or it turns grey where the sky grazes it
        .replace(
            "#include <lights_physical_fragment>",
            `#include <lights_physical_fragment>
float hShine = mix(1.0, 0.25, smoothstep(0.1, 0.15, vColor.a) * (1.0 - smoothstep(0.2, 0.3, vColor.a)));
material.specularColor *= hShine;
material.specularColorBlended *= hShine;
material.specularF90 *= hShine;`,
        )
        .replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>
vec3 hRight = dFdx(vViewPosition);
vec3 hUp = dFdy(vViewPosition);
vec3 hAcross = cross(hUp, normal);
vec3 hAlong = cross(normal, hRight);
float hSize = dot(hRight, hAcross);
vec3 hSlope = sign(hSize) * (dFdx(hScale) * hAcross + dFdy(hScale) * hAlong);
float hClear = (1.0 - smoothstep(0.03, 0.06, length(fwidth(hAt)))) * smoothstep(0.4, 0.8, vColor.a);
normal = normalize(max(abs(hSize), 1e-12) * normal + ${HIDE_RELIEF} * hClear * hSlope);`,
        );
}

let hideTexture = null;

/** A tiling picture of pebbly scales: bright bumps of uneven brightness with dark grooves between them. */
function scalesTexture() {
    const size = 256;
    const random = (x, y, n) => {
        const v = Math.sin(x * 127.1 + y * 311.7 + n * 74.7) * 43758.5453;
        return v - Math.floor(v);
    };
    const data = new Uint8Array(size * size * 4);
    for (let j = 0; j < size; j++)
        for (let i = 0; i < size; i++) {
            const x = (i / size) * HIDE_SCALES;
            const y = (j / size) * HIDE_SCALES;
            // the nearest scale and the next one: they meet where both are equally far
            let near = 9;
            let next = 9;
            let tone = 0;
            for (let b = Math.floor(y) - 1; b <= Math.floor(y) + 1; b++)
                for (let a = Math.floor(x) - 1; a <= Math.floor(x) + 1; a++) {
                    const [u, v] = [(a + HIDE_SCALES) % HIDE_SCALES, (b + HIDE_SCALES) % HIDE_SCALES];
                    const d = Math.hypot(x - a - 0.5 - 0.7 * (random(u, v, 1) - 0.5), y - b - 0.5 - 0.7 * (random(u, v, 2) - 0.5));
                    if (d < near) {
                        next = near;
                        near = d;
                        tone = random(u, v, 3);
                    } else if (d < next) next = d;
                }
            const bump = THREE.MathUtils.smoothstep(next - near, 0, 0.35);
            data.fill(255 * bump * (0.5 + 0.3 * tone + 0.2 * (1 - near)), (j * size + i) * 4, (j * size + i) * 4 + 3);
            data[(j * size + i) * 4 + 3] = 255;
        }
    const texture = new THREE.DataTexture(data, size, size);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    return texture;
}

/** How brightly the dragon's eyes glow while it lives: a little, so their colours still show. */
export const EYE_GLOW = 0.3;

/** Gives the dragon materials of its own: its scaly hide, and eyes that glow. */
function dressDragon(root) {
    root.traverse((o) => {
        if (!o.isMesh) return;
        o.material = o.material.clone();
        if (o.material.name === "Eyes") {
            o.material.emissive.set("#ff9a1f");
            o.material.emissiveIntensity = EYE_GLOW;
        } else o.material.onBeforeCompile = scaleHide;
    });
}

export const DRAGON_LENGTH = 1.95;
/** How high the dragon's miniature base stands; its feet rest on top of it. */
export const BASE_HEIGHT = 0.09;

// The tips of the upper and lower jaw, in the space of the bones that carry them (Head001 and
// Jaw002). The bones end well behind the snout, so these come from the sculpt (models/sculpt.mjs).
const UPPER_JAW_TIP = new THREE.Vector3(0, 18.83, 5.58);
const LOWER_JAW_TIP = new THREE.Vector3(0, 14.26, 0.49);

/** Where fire leaves the dragon: between the tips of its jaws, in world space, as the jaws are posed now. */
export function mouthTip(bones, out = new THREE.Vector3()) {
    const upper = bones.Head001.localToWorld(UPPER_JAW_TIP.clone());
    const lower = bones.Jaw002.localToWorld(LOWER_JAW_TIP.clone());
    return out.copy(upper).add(lower).multiplyScalar(0.5);
}

/**
 * The game's dragon: with its hide and eyes, posed like the miniature and scaled to
 * DRAGON_LENGTH, standing on the ground at the origin and facing +Z. `model` is the group
 * to move and turn; `root` is the skinned scene inside it; `bones` maps bone names to bones.
 */
export function buildDragon(m) {
    const root = cloneSkinned(m.dragon.scene);
    const bones = {};
    root.traverse((o) => {
        if (o.isBone) bones[o.name] = o;
    });
    dressDragon(root);
    // both meshes, the hide and the eyes, move with one skeleton
    const [hide, eyes] = root.getObjectsByProperty("isSkinnedMesh", true);
    eyes.bind(hide.skeleton, hide.bindMatrix);
    poseDragon(root, bones);

    // scale so the body is DRAGON_LENGTH long, and stand it on its base; the bones give
    // the posed size (bounding boxes of skinned, quantized meshes do not). Sideways it is
    // centred on its spine: the curled tail would pull a box centre off to one side.
    root.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    for (const bone of Object.values(bones)) box.expandByPoint(bone.getWorldPosition(new THREE.Vector3()));
    const size = box.getSize(new THREE.Vector3());
    const spine = bones.Spine001.getWorldPosition(new THREE.Vector3());
    const model = new THREE.Group();
    model.add(root);
    const k = DRAGON_LENGTH / size.z;
    root.scale.setScalar(k);
    root.position.set(-spine.x * k, -box.min.y * k + BASE_HEIGHT, -((box.min.z + box.max.z) / 2) * k - 0.15);
    return { model, root, bones };
}

/**
 * A copy of a geometry with plain float position, normal, uv and color attributes. The
 * compressed models store them as quantized integers, which cannot be merged with others.
 */
export function floatGeometry(src) {
    const geo = new THREE.BufferGeometry();
    for (const name of ["position", "normal", "uv", "color"]) {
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
export function boundsOf(group) {
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    group.traverse((o) => {
        if (o.isBone) box.expandByPoint(o.getWorldPosition(p));
        else if ((o.isMesh && !o.isSkinnedMesh) || o.isPoints || o.isLineSegments) box.expandByObject(o);
    });
    return box;
}

/** How much longer than wide a figure's shadow is, in the low sun. */
const SHADOW_STRETCH = 1.35;

/** A soft dark patch that grounds a figure, drawn out away from the sun; it stands in for a cast shadow. */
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
    // across the ground, away from the sun; the plane's own up points away from the camera, along -Z
    const away = new THREE.Vector2(-SUN_AT[0], SUN_AT[2]).normalize().multiplyScalar(radius * (SHADOW_STRETCH - 1));
    const blob = new THREE.Mesh(
        new THREE.PlaneGeometry(radius * 2 * SHADOW_STRETCH, radius * 2).rotateZ(away.angle()).translate(away.x, away.y, 0),
        new THREE.MeshBasicMaterial({ map: blobTexture, transparent: true, depthWrite: false }),
    );
    blob.name = "contact-shadow";
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.006;
    blob.renderOrder = 1;
    return blob;
}

let blobTexture = null;

/** A round miniature base with a coloured rim. */
export function miniBase(radius, rim) {
    const group = new THREE.Group();
    const stone = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius * 1.06, 0.09, 40),
        new THREE.MeshStandardMaterial({
            color: "#26221f",
            roughness: 0.85,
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

let puffTexture = null;

/** A soft white disc, tinted per use: a puff of dust. */
export function puffTextureOf() {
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

/**
 * A thrown rope net, draped over a figure: a dome of diamond meshes over the body that
 * spreads into a skirt on the ground, held down by stone weights round its rim. Units are
 * the dragon's (about 1.7 long and 1.9 high to its wing tips when crouched); the group's
 * origin is on the ground.
 */
export function buildNet() {
    const RINGS = 8; // knot rings from the crown out to the rim
    const KNOTS = 18; // knots per ring
    const CROWN = 0.1; // radius of the innermost ring
    const RIM = 1.3; // radius where the net meets the ground
    const HEIGHT = 1.45; // height of the crown above the ground, over the head and folded wings
    const ROPE = 0.011;

    // where a knot lies: on a dome over the body, longer from head to tail, with a little give
    const random = seededRandom(7);
    const knotAt = (ring, k) => {
        const r = CROWN + ((RIM - CROWN) * ring) / RINGS;
        const angle = ((k + (ring % 2) * 0.5) / KNOTS) * Math.PI * 2;
        const t = r / RIM;
        // the net hugs the back, then falls off the flanks to the ground
        const sag = 0.9 + 0.1 * Math.sin(angle * 3 + 0.7);
        const y = 0.02 + HEIGHT * Math.pow(Math.cos((t * Math.PI) / 2), 0.9) * sag;
        const jitter = () => (random() - 0.5) * 0.05;
        return new THREE.Vector3(Math.cos(angle) * r * 0.85 + jitter(), y + jitter() * 0.5, Math.sin(angle) * r * 1.1 + jitter());
    };
    const knots = [];
    for (let ring = 0; ring <= RINGS; ring++) {
        knots.push([]);
        for (let k = 0; k < KNOTS; k++) knots[ring].push(knotAt(ring, k));
    }

    // diamond meshes: each knot ties to the two nearest knots of the next ring
    const ropes = [];
    for (let ring = 0; ring < RINGS; ring++) {
        for (let k = 0; k < KNOTS; k++) {
            const shift = ring % 2; // odd rings sit half a mesh round
            ropes.push([knots[ring][k], knots[ring + 1][(k - 1 + shift + KNOTS) % KNOTS]]);
            ropes.push([knots[ring][k], knots[ring + 1][(k + shift) % KNOTS]]);
        }
    }
    // the crown: the inner knots tied round in a ring
    for (let k = 0; k < KNOTS; k++) ropes.push([knots[0][k], knots[0][(k + 1) % KNOTS]]);

    // each rope sags a little between its knots: drawn as two pieces meeting below the middle
    const pieces = [];
    for (const [a, b] of ropes) {
        const mid = a.clone().lerp(b, 0.5);
        mid.y -= a.distanceTo(b) * 0.08;
        pieces.push([a, mid], [mid, b]);
    }

    const rope = new THREE.MeshStandardMaterial({ color: "#c2a46c", roughness: 1 });
    const net = new THREE.Group();
    net.add(instancedRopes(pieces, ROPE, rope));
    net.add(instancedBalls(knots.flat(), ROPE * 1.7, rope));
    // the weights on the ground round the rim
    const stone = new THREE.MeshStandardMaterial({ color: "#5d5850", roughness: 0.9 });
    const rim = knots[RINGS].filter((_, k) => k % 2 === 0).map((p) => new THREE.Vector3(p.x, 0.035, p.z));
    net.add(instancedBalls(rim, 0.045, stone));
    return net;
}

/** One cylinder per [from, to] pair, as a single instanced mesh. */
function instancedRopes(pieces, radius, material) {
    const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(radius, radius, 1, 5, 1, true), material, pieces.length);
    const up = new THREE.Vector3(0, 1, 0);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    pieces.forEach(([a, b], i) => {
        const dir = b.clone().sub(a);
        q.setFromUnitVectors(up, dir.clone().normalize());
        s.set(1, dir.length(), 1);
        m.compose(a.clone().lerp(b, 0.5), q, s);
        mesh.setMatrixAt(i, m);
    });
    mesh.computeBoundingSphere();
    return mesh;
}

/** One small sphere per point, as a single instanced mesh. */
function instancedBalls(points, radius, material) {
    const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(radius, 1), material, points.length);
    const m = new THREE.Matrix4();
    points.forEach((p, i) => mesh.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z)));
    mesh.computeBoundingSphere();
    return mesh;
}

/** A small repeatable random generator, so the net looks the same every time. */
function seededRandom(seed) {
    let s = seed;
    return () => {
        s = (s * 16807) % 2147483647;
        return s / 2147483647;
    };
}
