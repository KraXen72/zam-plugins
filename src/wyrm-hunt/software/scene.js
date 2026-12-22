// Reads a three.js scene for the software renderer: each mesh becomes plain arrays of world
// positions and normals, and each material and texture a plain object of linear colours.
import * as THREE from "three";

/** 8-bit sRGB to linear light. */
export const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
    const c = i / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** How a material is lit. */
export const BASIC = 0;
export const LAMBERT = 1;
export const STANDARD = 2;

/* ---- textures and materials ------------------------------------------------------------------ */

const textures = new WeakMap();

/** A texture's pixels (RGBA bytes, first row at v = 0), read once. */
export function readTexture(texture) {
    let read = textures.get(texture);
    if (read) return read;
    const { image } = texture;
    let { data } = image;
    if (!data) {
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        data = context.getImageData(0, 0, image.width, image.height).data;
    }
    read = { width: image.width, height: image.height, data, flip: texture.flipY, isLinear: texture.colorSpace !== THREE.SRGBColorSpace };
    textures.set(texture, read);
    return read;
}

const WHITE = new THREE.Color(1, 1, 1);
const BLACK = new THREE.Color(0, 0, 0);

/** What the shading needs of a material. Read again each frame: the game animates opacity, colour and glow. */
function readMaterial(material) {
    const color = material.color || WHITE;
    const emissive = material.emissive || BLACK;
    const glow = material.emissiveIntensity ?? 1;
    let map = null;
    if (material.map && material.map.image) {
        material.map.updateMatrix();
        map = { ...readTexture(material.map), matrix: material.map.matrix.elements };
    }
    return {
        kind: material.isMeshStandardMaterial ? STANDARD : material.isMeshLambertMaterial ? LAMBERT : BASIC,
        r: color.r,
        g: color.g,
        b: color.b,
        emissiveR: emissive.r * glow,
        emissiveG: emissive.g * glow,
        emissiveB: emissive.b * glow,
        roughness: material.roughness ?? 1,
        metalness: material.metalness ?? 0,
        map,
        alphaTest: material.alphaTest || 0,
        opacity: material.transparent ? material.opacity : 1,
        transparent: material.transparent,
        additive: material.blending === THREE.AdditiveBlending,
        depthWrite: material.depthWrite,
        side: material.side,
        fog: material.fog !== false,
        weather: material.weather ? { ...readTexture(material.weather), tile: material.weatherTile } : null,
    };
}

/* ---- geometry ---------------------------------------------------------------------------------- */

/** An attribute's values as floats; quantized and interleaved ones are unpacked. */
function readAttribute(attribute, size) {
    if (!attribute) return null;
    if (attribute.array instanceof Float32Array && !attribute.isInterleavedBufferAttribute && attribute.itemSize === size) return attribute.array;
    const out = new Float32Array(attribute.count * size);
    for (let i = 0; i < attribute.count; i++) for (let k = 0; k < Math.min(size, attribute.itemSize); k++) out[i * size + k] = attribute.getComponent(i, k);
    return out;
}

const geometries = new WeakMap();

function readGeometry(geometry) {
    let read = geometries.get(geometry);
    if (read) return read;
    const a = geometry.attributes;
    const { count } = a.position;
    const indices = geometry.index ? Uint32Array.from({ length: geometry.index.count }, (_, i) => geometry.index.getX(i)) : Uint32Array.from({ length: count }, (_, i) => i);
    read = {
        count,
        indices,
        position: readAttribute(a.position, 3),
        normal: readAttribute(a.normal, 3) || new Float32Array(count * 3),
        uv: readAttribute(a.uv, 2),
        color: readAttribute(a.color, 3),
        skinIndex: readAttribute(a.skinIndex, 4),
        skinWeight: readAttribute(a.skinWeight, 4),
        base: readAttribute(a.aBase, 1),
    };
    geometries.set(geometry, read);
    return read;
}

/** The same triangles for `copies` instances, one after another. */
function repeatGeometry(geometry, copies) {
    const { count, indices } = geometry;
    const repeated = { indices: new Uint32Array(indices.length * copies), uv: null, color: null };
    for (let k = 0; k < copies; k++) for (let i = 0; i < indices.length; i++) repeated.indices[k * indices.length + i] = indices[i] + k * count;
    return repeated;
}

const normalMatrix = new THREE.Matrix3();
const matrix = new THREE.Matrix4();
const instance = new THREE.Matrix4();

/** Puts `geometry` through a matrix into the arrays at vertex `at`. */
function transform(geometry, m, positions, normals, at) {
    const e = m.elements;
    const n = normalMatrix.getNormalMatrix(m).elements;
    const { position, normal, count } = geometry;
    for (let i = 0, o = at * 3; i < count * 3; i += 3, o += 3) {
        const x = position[i];
        const y = position[i + 1];
        const z = position[i + 2];
        positions[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
        positions[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        positions[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        const nx = normal[i];
        const ny = normal[i + 1];
        const nz = normal[i + 2];
        const wx = n[0] * nx + n[3] * ny + n[6] * nz;
        const wy = n[1] * nx + n[4] * ny + n[7] * nz;
        const wz = n[2] * nx + n[5] * ny + n[8] * nz;
        const length = Math.sqrt(wx * wx + wy * wy + wz * wz) || 1;
        normals[o] = wx / length;
        normals[o + 1] = wy / length;
        normals[o + 2] = wz / length;
    }
}

let bones = new Float32Array(0);

/** Poses a skinned mesh: each vertex follows up to four bones. */
function skin(mesh, geometry, positions, normals) {
    const { skeleton } = mesh;
    skeleton.update();
    // one matrix per bone, from the bind pose straight to the world
    const total = skeleton.bones.length;
    if (bones.length < total * 16) bones = new Float32Array(total * 16);
    const toWorld = matrix.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse);
    for (let b = 0; b < total; b++) {
        instance.fromArray(skeleton.boneMatrices, b * 16).premultiply(toWorld).multiply(mesh.bindMatrix);
        instance.toArray(bones, b * 16);
    }

    const { position, normal, skinIndex, skinWeight, count } = geometry;
    for (let i = 0; i < count; i++) {
        const x = position[i * 3];
        const y = position[i * 3 + 1];
        const z = position[i * 3 + 2];
        const nx = normal[i * 3];
        const ny = normal[i * 3 + 1];
        const nz = normal[i * 3 + 2];
        let px = 0;
        let py = 0;
        let pz = 0;
        let wx = 0;
        let wy = 0;
        let wz = 0;
        for (let k = 0; k < 4; k++) {
            const weight = skinWeight[i * 4 + k];
            if (weight === 0) continue;
            const b = skinIndex[i * 4 + k] * 16;
            px += weight * (bones[b] * x + bones[b + 4] * y + bones[b + 8] * z + bones[b + 12]);
            py += weight * (bones[b + 1] * x + bones[b + 5] * y + bones[b + 9] * z + bones[b + 13]);
            pz += weight * (bones[b + 2] * x + bones[b + 6] * y + bones[b + 10] * z + bones[b + 14]);
            wx += weight * (bones[b] * nx + bones[b + 4] * ny + bones[b + 8] * nz);
            wy += weight * (bones[b + 1] * nx + bones[b + 5] * ny + bones[b + 9] * nz);
            wz += weight * (bones[b + 2] * nx + bones[b + 6] * ny + bones[b + 10] * nz);
        }
        const length = Math.sqrt(wx * wx + wy * wy + wz * wz) || 1;
        positions[i * 3] = px;
        positions[i * 3 + 1] = py;
        positions[i * 3 + 2] = pz;
        normals[i * 3] = wx / length;
        normals[i * 3 + 1] = wy / length;
        normals[i * 3 + 2] = wz / length;
    }
}

/** Bends the trees in the wind, as the vertex shader of board3d.js's swayMaterial does. */
function sway(geometry, time, positions) {
    const { position, base, count } = geometry;
    for (let i = 0; i < count; i++) {
        const x = position[i * 3];
        const y = position[i * 3 + 1];
        const z = position[i * 3 + 2];
        const height = Math.max(0, y - base[i] - 0.12);
        const phase = time * 1.6 + x * 0.9 + z * 0.7;
        positions[i * 3] = x + (Math.sin(phase) + 0.4 * Math.sin(phase * 2.3)) * 0.06 * height * height;
        positions[i * 3 + 2] = z + Math.cos(phase * 0.8) * 0.04 * height * height;
    }
}

const meshes = new WeakMap();

/**
 * A mesh as the rasterizer takes it: world `positions` and `normals`, `uv`, `color` and
 * `indices`, and its `material`. A mesh marked `userData.still` is placed only once.
 */
export function readMesh(mesh, windTime) {
    const geometry = readGeometry(mesh.geometry);
    const copies = mesh.isInstancedMesh ? mesh.count : 1;
    let read = meshes.get(mesh);
    if (!read || read.geometry !== geometry || read.copies !== copies) {
        const vertices = geometry.count * copies;
        read = {
            geometry,
            copies,
            placed: false,
            vertices,
            positions: new Float32Array(vertices * 3),
            normals: new Float32Array(vertices * 3),
            screen: new Float32Array(vertices * 3),
            ...(copies === 1 ? { indices: geometry.indices, uv: geometry.uv, color: geometry.color } : repeatGeometry(geometry, copies)),
        };
        meshes.set(mesh, read);
    }
    read.material = readMaterial(mesh.material);
    read.receiveShadow = mesh.receiveShadow;
    if (!mesh.material.vertexColors) read.color = null;

    if (!read.placed) {
        if (mesh.isSkinnedMesh) skin(mesh, geometry, read.positions, read.normals);
        else if (mesh.isInstancedMesh)
            for (let k = 0; k < copies; k++) {
                mesh.getMatrixAt(k, instance);
                transform(geometry, matrix.multiplyMatrices(mesh.matrixWorld, instance), read.positions, read.normals, k * geometry.count);
            }
        else transform(geometry, mesh.matrixWorld, read.positions, read.normals, 0);
        read.placed = !!mesh.userData.still || !!geometry.base;
    }
    if (geometry.base) sway(geometry, windTime, read.positions);
    return read;
}

/** Everything the scene shows, split the way three.js draws it: solid meshes, then see-through things from back to front. */
export function listVisible(scene, camera) {
    const solid = [];
    const seeThrough = [];
    const eye = camera.matrixWorldInverse.elements;
    const visit = (o) => {
        if (!o.visible) return;
        const isDrawn = (o.isMesh || o.isPoints) && !o.isLensflare && o.material.visible && !o.material.isShaderMaterial;
        if (isDrawn && !(o.material.transparent && o.material.opacity <= 0)) {
            if (!o.material.transparent) solid.push(o);
            else {
                const m = o.matrixWorld.elements;
                const depth = -(eye[2] * m[12] + eye[6] * m[13] + eye[10] * m[14] + eye[14]);
                seeThrough.push({ object: o, order: o.renderOrder, depth });
            }
        }
        for (const child of o.children) visit(child);
    };
    visit(scene);
    seeThrough.sort((a, b) => a.order - b.order || b.depth - a.depth);
    return { solid, seeThrough: seeThrough.map((s) => s.object) };
}

/** The scene's lights: the sky's light, and the suns with the one that casts shadows first. */
export function readLights(scene) {
    const lights = { sky: [0, 0, 0], ground: [0, 0, 0], suns: [], shadowed: null };
    scene.traverse((o) => {
        if (!o.isLight) return;
        const colour = [o.color.r * o.intensity, o.color.g * o.intensity, o.color.b * o.intensity];
        if (o.isHemisphereLight) {
            lights.sky = colour;
            lights.ground = [o.groundColor.r * o.intensity, o.groundColor.g * o.intensity, o.groundColor.b * o.intensity];
            return;
        }
        const direction = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(o.target.matrixWorld)).normalize();
        const sun = { colour, x: direction.x, y: direction.y, z: direction.z };
        if (o.castShadow) {
            lights.shadowed = o;
            lights.suns.unshift(sun);
        } else lights.suns.push(sun);
    });
    return lights;
}
