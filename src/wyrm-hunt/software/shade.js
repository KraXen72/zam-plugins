// Lights the pixels the rasterizer found, with the sums three.js's Lambert and standard
// materials do on the GPU, in linear light. Also the soft sprites of fire, sparks and dust.
//
// shade() runs for every pixel, so it is one long loop of plain sums: no calls, arrays or
// objects are made per pixel.
import { toScreenColour } from "./resolve.js";
import { BASIC, LINEAR, readTexture, STANDARD } from "./scene.js";

const smoothstep = (from, to, x) => {
    const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
    return t * t * (3 - 2 * t);
};

/** How much of the shadowed sun reaches a point: 0 in shadow to 1, softened over nearby texels. */
function sunlight(shadow, x, y, z) {
    const m = shadow.matrix;
    const u = m[0] * x + m[4] * y + m[8] * z + m[12];
    const v = m[1] * x + m[5] * y + m[9] * z + m[13];
    const depth = m[2] * x + m[6] * y + m[10] * z + m[14];
    const { size, depths } = shadow;
    if (u < 2 || v < 2 || u >= size - 3 || v >= size - 3) return 1;
    // a 3 x 3 block of comparisons, weighted so the edge glides from texel to texel
    const left = Math.floor(u - 1);
    const top = Math.floor(v - 1);
    const fx = u - 1 - left;
    const fy = v - 1 - top;
    let lit = 0;
    for (let j = 0; j < 3; j++) {
        const row = (top + j) * size + left;
        const weight = j === 0 ? 1 - fy : j === 2 ? fy : 1;
        if (depth >= depths[row]) lit += weight * (1 - fx);
        if (depth >= depths[row + 1]) lit += weight;
        if (depth >= depths[row + 2]) lit += weight * fx;
    }
    return lit / 4;
}

/**
 * Lights every pixel of a region whose id lies in [first, first + the meshes' triangles) and
 * puts it into `light`: over what is there by its opacity, or added to it.
 *
 * @param {object} frame { width, ids, light, touched, eye, lights, shadow, fog }
 * @param {{mesh: object, first: number}[]} parts the meshes, by the first id of each, ascending
 * @param {number[]} region [left, top, right, bottom]
 */
export function shade(frame, parts, [left, top, right, bottom], ids = frame.ids) {
    const { width, light, touched, eye, lights, shadow, fog } = frame;
    const { sky, ground, suns } = lights;
    const firstId = parts[0].first;
    let lastId = -1;
    let part = null;
    let partEnd = -1;
    // the current triangle: its edge functions and its corners
    let mesh, material, map, weather;
    let a0, b0, c0, a1, b1, c1, a2, b2, c2;
    let i0, i1, i2;
    let isFlat, facing;
    const fogNear = fog ? fog.near : Infinity;
    const fogFar = fog ? fog.far : Infinity;

    for (let y = top; y < bottom; y++) {
        const cy = y + 0.5;
        for (let x = left, p = y * width + left; x < right; x++, p++) {
            const id = ids[p];
            if (id < firstId) continue;
            if (id !== lastId) {
                lastId = id;
                if (!part || id < part.first || id >= partEnd) {
                    let k = 0;
                    while (k + 1 < parts.length && parts[k + 1].first <= id) k++;
                    part = parts[k];
                    partEnd = part.first + part.mesh.indices.length / 3;
                    ({ mesh } = part);
                    ({ material } = mesh);
                    ({ map, weather } = material);
                }
                const t = (id - part.first) * 3;
                i0 = mesh.indices[t] * 3;
                i1 = mesh.indices[t + 1] * 3;
                i2 = mesh.indices[t + 2] * 3;
                const s = mesh.screen;
                const x0 = s[i0];
                const y0 = s[i0 + 1];
                const w0 = s[i0 + 2];
                const x1 = s[i1];
                const y1 = s[i1 + 1];
                const w1 = s[i1 + 2];
                const x2 = s[i2];
                const y2 = s[i2 + 1];
                const w2 = s[i2 + 2];
                a0 = y1 * w2 - y2 * w1;
                b0 = w1 * x2 - w2 * x1;
                c0 = x1 * y2 - x2 * y1;
                const det = x0 * a0 + y0 * b0 + w0 * c0;
                facing = det < 0 ? 1 : -1;
                const inverse = 1 / det;
                a0 *= inverse;
                b0 *= inverse;
                c0 *= inverse;
                a1 = (y2 * w0 - y0 * w2) * inverse;
                b1 = (w2 * x0 - w0 * x2) * inverse;
                c1 = (x2 * y0 - x0 * y2) * inverse;
                a2 = (y0 * w1 - y1 * w0) * inverse;
                b2 = (w0 * x1 - w1 * x0) * inverse;
                c2 = (x0 * y1 - x1 * y0) * inverse;
                const n = mesh.normals;
                isFlat = n[i0] === n[i1] && n[i0] === n[i2] && n[i0 + 1] === n[i1 + 1] && n[i0 + 1] === n[i2 + 1] && n[i0 + 2] === n[i1 + 2];
            }

            // each corner's share of this pixel
            const cx = x + 0.5;
            let k0 = a0 * cx + b0 * cy + c0;
            let k1 = a1 * cx + b1 * cy + c1;
            let k2 = a2 * cx + b2 * cy + c2;
            const depth = 1 / (k0 + k1 + k2);
            k0 *= depth;
            k1 *= depth;
            k2 *= depth;

            // the surface's own colour
            let { r, g, b, opacity } = material;
            if (mesh.color) {
                const c = mesh.color;
                r *= k0 * c[i0] + k1 * c[i1] + k2 * c[i2];
                g *= k0 * c[i0 + 1] + k1 * c[i1 + 1] + k2 * c[i2 + 1];
                b *= k0 * c[i0 + 2] + k1 * c[i1 + 2] + k2 * c[i2 + 2];
            }
            if (map) {
                const { uv } = mesh;
                const j0 = (i0 / 3) * 2;
                const j1 = (i1 / 3) * 2;
                const j2 = (i2 / 3) * 2;
                const u0 = k0 * uv[j0] + k1 * uv[j1] + k2 * uv[j2];
                const v0 = k0 * uv[j0 + 1] + k1 * uv[j1 + 1] + k2 * uv[j2 + 1];
                const m = map.matrix;
                let u = m[0] * u0 + m[3] * v0 + m[6];
                let v = m[1] * u0 + m[4] * v0 + m[7];
                u -= Math.floor(u);
                v -= Math.floor(v);
                if (map.flip) v = 1 - v;
                const column = Math.min(map.width - 1, (u * map.width) | 0);
                const row = Math.min(map.height - 1, (v * map.height) | 0);
                const texel = (row * map.width + column) * 4;
                r *= LINEAR[map.data[texel]];
                g *= LINEAR[map.data[texel + 1]];
                b *= LINEAR[map.data[texel + 2]];
                opacity *= map.data[texel + 3] / 255;
                if (opacity < material.alphaTest) continue;
            }

            if (material.kind !== BASIC) {
                const n = mesh.normals;
                let nx = n[i0];
                let ny = n[i0 + 1];
                let nz = n[i0 + 2];
                if (!isFlat) {
                    nx = k0 * nx + k1 * n[i1] + k2 * n[i2];
                    ny = k0 * ny + k1 * n[i1 + 1] + k2 * n[i2 + 1];
                    nz = k0 * nz + k1 * n[i1 + 2] + k2 * n[i2 + 2];
                    const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
                    nx /= length;
                    ny /= length;
                    nz /= length;
                }
                const q = mesh.positions;
                const px = k0 * q[i0] + k1 * q[i1] + k2 * q[i2];
                const py = k0 * q[i0 + 1] + k1 * q[i1 + 1] + k2 * q[i2 + 1];
                const pz = k0 * q[i0 + 2] + k1 * q[i1 + 2] + k2 * q[i2 + 2];

                if (weather) {
                    // the same sums as weather() in board/models.js
                    const { data, width: size, tile } = weather;
                    let tx = ((px + py * 0.31) / tile) * size - 0.5;
                    let ty = ((pz + py * 0.17) / tile) * size - 0.5;
                    const x0 = Math.floor(tx);
                    const y0 = Math.floor(ty);
                    tx -= x0;
                    ty -= y0;
                    const wrap = size - 1;
                    const rowA = (y0 & wrap) * size;
                    const rowB = ((y0 + 1) & wrap) * size;
                    const tA = (rowA + (x0 & wrap)) * 4;
                    const tB = (rowA + ((x0 + 1) & wrap)) * 4;
                    const tC = (rowB + (x0 & wrap)) * 4;
                    const tD = (rowB + ((x0 + 1) & wrap)) * 4;
                    const wA = ((1 - tx) * (1 - ty)) / 255;
                    const wB = (tx * (1 - ty)) / 255;
                    const wC = ((1 - tx) * ty) / 255;
                    const wD = (tx * ty) / 255;
                    const grain = data[tA] * wA + data[tB] * wB + data[tC] * wC + data[tD] * wD;
                    const dim = 0.72 + 0.4 * grain;
                    r *= dim;
                    g *= dim;
                    b *= dim;
                    if (ny > 0.75 && py >= -0.1) {
                        const up = smoothstep(0.75, 0.95, ny);
                        const patch = data[tA + 1] * wA + data[tB + 1] * wB + data[tC + 1] * wC + data[tD + 1] * wD;
                        const earth = up * smoothstep(0.58, 0.72, patch) * 0.75;
                        const shadeOfEarth = 0.8 + 0.3 * grain;
                        r += (0.36 * shadeOfEarth - r) * earth;
                        g += (0.3 * shadeOfEarth - g) * earth;
                        b += (0.22 * shadeOfEarth - b) * earth;
                        const speck = data[tA + 2] * wA + data[tB + 2] * wB + data[tC + 2] * wC + data[tD + 2] * wD;
                        if (speck >= 0.86) {
                            r += (0.42 - r) * up * 0.3;
                            g += (0.41 - g) * up * 0.3;
                            b += (0.38 - b) * up * 0.3;
                        }
                    }
                }

                nx *= facing;
                ny *= facing;
                nz *= facing;
                const isStandard = material.kind === STANDARD;
                const { metalness } = material;
                const dull = isStandard ? 1 - metalness : 1;
                const up = 0.5 + 0.5 * ny;
                // light that reaches the surface, and what it reflects as a highlight
                let lightR = ground[0] + (sky[0] - ground[0]) * up;
                let lightG = ground[1] + (sky[1] - ground[1]) * up;
                let lightB = ground[2] + (sky[2] - ground[2]) * up;
                let shineR = 0;
                let shineG = 0;
                let shineB = 0;
                let vx = 0;
                let vy = 0;
                let vz = 0;
                if (isStandard) {
                    vx = eye.x - px;
                    vy = eye.y - py;
                    vz = eye.z - pz;
                    const length = Math.sqrt(vx * vx + vy * vy + vz * vz);
                    vx /= length;
                    vy /= length;
                    vz /= length;
                }
                for (let s = 0; s < suns.length; s++) {
                    const sun = suns[s];
                    const facingSun = nx * sun.x + ny * sun.y + nz * sun.z;
                    if (facingSun <= 0) continue;
                    let amount = facingSun;
                    if (s === 0 && shadow && mesh.receiveShadow) amount *= sunlight(shadow, px + nx * 0.02, py + ny * 0.02, pz + nz * 0.02);
                    if (amount === 0) continue;
                    if (!isStandard) {
                        lightR += amount * sun.colour[0];
                        lightG += amount * sun.colour[1];
                        lightB += amount * sun.colour[2];
                        continue;
                    }
                    // the GGX highlight
                    let hx = sun.x + vx;
                    let hy = sun.y + vy;
                    let hz = sun.z + vz;
                    const length = Math.sqrt(hx * hx + hy * hy + hz * hz);
                    hx /= length;
                    hy /= length;
                    hz /= length;
                    const nh = Math.max(0, nx * hx + ny * hy + nz * hz);
                    const vh = Math.max(0, vx * hx + vy * hy + vz * hz);
                    const nv = Math.max(0, nx * vx + ny * vy + nz * vz);
                    const alpha = material.roughness * material.roughness;
                    const alpha2 = alpha * alpha;
                    const spread = nh * nh * (alpha2 - 1) + 1;
                    const visible = 0.5 / Math.max(1e-6, facingSun * Math.sqrt(alpha2 + (1 - alpha2) * nv * nv) + nv * Math.sqrt(alpha2 + (1 - alpha2) * facingSun * facingSun));
                    const highlight = (amount * visible * alpha2) / (Math.PI * spread * spread);
                    const fresnel = (1 - vh) ** 5;
                    const base = 0.04 * (1 - metalness);
                    shineR += highlight * sun.colour[0] * (base + r * metalness + (1 - base - r * metalness) * fresnel);
                    shineG += highlight * sun.colour[1] * (base + g * metalness + (1 - base - g * metalness) * fresnel);
                    shineB += highlight * sun.colour[2] * (base + b * metalness + (1 - base - b * metalness) * fresnel);
                    const kept = amount * (0.96 - 0.96 * fresnel);
                    lightR += kept * sun.colour[0];
                    lightG += kept * sun.colour[1];
                    lightB += kept * sun.colour[2];
                }
                r = (r * dull * lightR) / Math.PI + shineR + material.emissiveR;
                g = (g * dull * lightG) / Math.PI + shineG + material.emissiveG;
                b = (b * dull * lightB) / Math.PI + shineB + material.emissiveB;
            }

            if (depth > fogNear && material.fog) {
                const amount = smoothstep(fogNear, fogFar, depth);
                r += (fog.color.r - r) * amount;
                g += (fog.color.g - g) * amount;
                b += (fog.color.b - b) * amount;
            }

            const o = p * 3;
            touched[p] = 1;
            if (opacity >= 1) {
                light[o] = r;
                light[o + 1] = g;
                light[o + 2] = b;
                continue;
            }
            light[o] += (r - light[o]) * opacity;
            light[o + 1] += (g - light[o + 1]) * opacity;
            light[o + 2] += (b - light[o + 2]) * opacity;
        }
    }
}

/** Blends screen colour `over` onto `under` by `opacity`, or adds it. The colours of `under` are premultiplied by its alpha. */
function blendScreen(under, over, opacity, additive) {
    const keep = additive ? 1 : 1 - opacity;
    const mix = (shift) => Math.min(255, (((under >>> shift) & 255) * keep + ((over >>> shift) & 255) * opacity + 0.5) | 0) << shift;
    return mix(24) | mix(16) | mix(8) | mix(0);
}

/**
 * Draws the round sprites of a three.js Points object. `mark(left, top, right, bottom)` is told
 * what they cover. With `pixels` they blend there, over the finished picture, as WebGL does
 * without post-processing; else they add to the light.
 */
export function drawPoints(frame, points, viewProjection, mark, pixels = null) {
    const { width, height, depths, light, touched } = frame;
    const { material, geometry } = points;
    const texture = readTexture(material.map);
    const m = viewProjection;
    const w2 = points.matrixWorld.elements;
    const position = geometry.attributes.position.array;
    const colour = material.vertexColors ? geometry.attributes.color.array : null;
    const sizes = geometry.attributes.particleSize ? geometry.attributes.particleSize.array : null;
    const additive = material.blending === 2; // THREE.AdditiveBlending

    for (let i = 0; i < position.length; i += 3) {
        const px = position[i];
        const py = position[i + 1];
        const pz = position[i + 2];
        const x = w2[0] * px + w2[4] * py + w2[8] * pz + w2[12];
        const y = w2[1] * px + w2[5] * py + w2[9] * pz + w2[13];
        const z = w2[2] * px + w2[6] * py + w2[10] * pz + w2[14];
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (w <= 0.1) continue;
        const size = (material.size * (sizes ? sizes[i / 3] : 1) * height * 0.5) / w;
        if (size < 0.5) continue;
        const r = material.color.r * (colour ? colour[i] : 1);
        const g = material.color.g * (colour ? colour[i + 1] : 1);
        const b = material.color.b * (colour ? colour[i + 2] : 1);
        if (additive && r + g + b < 0.004) continue;

        const startX = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) * 0.5 * width - size / 2;
        const startY = (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * 0.5 * height - size / 2;
        const left = Math.max(0, Math.ceil(startX - 0.5));
        const top = Math.max(0, Math.ceil(startY - 0.5));
        const right = Math.min(width, Math.floor(startX + size + 0.5));
        const bottom = Math.min(height, Math.floor(startY + size + 0.5));
        if (left >= right || top >= bottom) continue;
        mark(left, top, right, bottom);
        const nearness = 1 / w;
        const texelsPerPixel = texture.width / size;
        for (let row = top; row < bottom; row++) {
            const texelRow = Math.min(texture.height - 1, ((row + 0.5 - startY) * texelsPerPixel) | 0) * texture.width;
            for (let column = left, p = row * width + left; column < right; column++, p++) {
                if (nearness <= depths[p]) continue;
                const texel = (texelRow + Math.min(texture.width - 1, ((column + 0.5 - startX) * texelsPerPixel) | 0)) * 4;
                const opacity = (material.opacity * texture.data[texel + 3]) / 255;
                if (opacity === 0) continue;
                touched[p] = 1;
                if (pixels) {
                    const over = toScreenColour(r * LINEAR[texture.data[texel]], g * LINEAR[texture.data[texel + 1]], b * LINEAR[texture.data[texel + 2]]);
                    pixels[p] = blendScreen(pixels[p], over, opacity, additive);
                    continue;
                }
                const o = p * 3;
                const keep = additive ? 1 : 1 - opacity;
                light[o] = light[o] * keep + r * LINEAR[texture.data[texel]] * opacity;
                light[o + 1] = light[o + 1] * keep + g * LINEAR[texture.data[texel + 1]] * opacity;
                light[o + 2] = light[o + 2] * keep + b * LINEAR[texture.data[texel + 2]] * opacity;
            }
        }
    }
}
