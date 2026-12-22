// The last steps from light to the screen, as the GPU board's post-processing does them:
// vignette, ACES tone mapping, sRGB, and smoothing of jagged edges (FXAA).

const STEPS = 4096;
/** Linear light (0 to 1, in STEPS steps of its square root, which is finer in the dark) to 8-bit sRGB. */
const SRGB = Uint8Array.from({ length: STEPS + 1 }, (_, i) => {
    const c = (i / STEPS) ** 2;
    return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
});
const toSrgb = (c) => SRGB[(Math.sqrt(c <= 0 ? 0 : c >= 1 ? 1 : c) * STEPS + 0.5) | 0];

/** How much the vignette leaves of each pixel; `offset` and `darkness` as in postprocessing's VignetteEffect. */
export function vignette(width, height, offset, darkness) {
    const out = new Float32Array(width * height);
    const edge = offset * 0.799;
    for (let y = 0, p = 0; y < height; y++) {
        const dy = (y + 0.5) / height - 0.5;
        for (let x = 0; x < width; x++, p++) {
            const dx = (x + 0.5) / width - 0.5;
            const t = Math.min(1, Math.max(0, (Math.sqrt(dx * dx + dy * dy) * (darkness + offset) - 0.8) / (edge - 0.8)));
            out[p] = t * t * (3 - 2 * t);
        }
    }
    return out;
}

/** Linear light to a screen colour, as three.js's ACESFilmicToneMapping (packed as in an ImageData's 32-bit view). */
export function toScreenColour(r, g, b) {
    r /= 0.6;
    g /= 0.6;
    b /= 0.6;
    let x = 0.59719 * r + 0.35458 * g + 0.04823 * b;
    let y = 0.076 * r + 0.90834 * g + 0.01566 * b;
    let z = 0.0284 * r + 0.13383 * g + 0.83777 * b;
    x = (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081);
    y = (y * (y + 0.0245786) - 0.000090537) / (y * (0.983729 * y + 0.432951) + 0.238081);
    z = (z * (z + 0.0245786) - 0.000090537) / (z * (0.983729 * z + 0.432951) + 0.238081);
    return (
        0xff000000 |
        (toSrgb(-0.00327 * x - 0.07276 * y + 1.07602 * z) << 16) |
        (toSrgb(-0.10208 * x + 1.10813 * y - 0.00605 * z) << 8) |
        toSrgb(1.60475 * x - 0.53108 * y - 0.07367 * z)
    );
}

/** Turns the light of a region into the screen's colours in `pixels`; where `touched` is given, only the pixels it marks. */
export function toneMap({ width, light, falloff }, pixels, touched, [left, top, right, bottom]) {
    for (let y = top; y < bottom; y++) {
        for (let p = y * width + left, end = y * width + right; p < end; p++) {
            if (touched && !touched[p]) continue;
            const o = p * 3;
            const scale = falloff ? falloff[p] : 1;
            pixels[p] = toScreenColour(light[o] * scale, light[o + 1] * scale, light[o + 2] * scale);
        }
    }
}

/** Glow cells down the picture's height, however fine the picture. */
const GLOW_ROWS = 112;
/** How far the glow spreads, in cells: tight around the flame, and wide and faint. */
const GLOW_RADII = [1, 5];
/** Passes of the blur: three box blurs come close to a round one. */
const BLUR_PASSES = 3;
const GLOW_STRENGTH = 0.8;

/** Blurs `cells` (three values each) along one axis: `count` lines of `length` cells, `step` apart. */
function blurLines(cells, out, radius, count, length, lineStep, step) {
    const share = 1 / (2 * radius + 1);
    for (let line = 0; line < count; line++)
        for (let k = 0; k < 3; k++) {
            const start = line * lineStep * 3 + k;
            const at = (i) => (i < 0 || i >= length ? 0 : cells[start + i * step * 3]);
            let sum = 0;
            for (let i = -radius; i <= radius; i++) sum += at(i);
            for (let i = 0; i < length; i++) {
                out[start + i * step * 3] = sum * share;
                sum += at(i + radius + 1) - at(i - radius);
            }
        }
}

/**
 * Lets the brightest pixels of a region (the fire, sparks) shine over their surroundings, like
 * the bloom of the GPU board. Works on coarse cells. Returns the region the glow reaches.
 */
export function addGlow({ width, height, light, touched }, [left, top, right, bottom]) {
    const cell = Math.max(1, Math.round(height / GLOW_ROWS));
    const reach = GLOW_RADII[GLOW_RADII.length - 1] * BLUR_PASSES + 1;
    const x0 = Math.floor(left / cell) - reach;
    const y0 = Math.floor(top / cell) - reach;
    const columns = Math.ceil(right / cell) + reach - x0;
    const rows = Math.ceil(bottom / cell) + reach - y0;

    const bright = new Float32Array(columns * rows * 3);
    for (let y = top; y < bottom; y++)
        for (let x = left, p = y * width + left; x < right; x++, p++) {
            if (!touched[p]) continue;
            const o = p * 3;
            const luminance = 0.2126 * light[o] + 0.7152 * light[o + 1] + 0.0722 * light[o + 2];
            if (luminance <= 0.75) continue;
            const t = Math.min(1, (luminance - 0.75) / 0.25);
            const share = (t * t * (3 - 2 * t)) / (cell * cell);
            const c = ((((y / cell) | 0) - y0) * columns + ((x / cell) | 0) - x0) * 3;
            for (let k = 0; k < 3; k++) bright[c + k] += light[o + k] * share;
        }

    const glow = new Float32Array(bright.length);
    for (const radius of GLOW_RADII) {
        let from = bright.slice();
        let to = new Float32Array(bright.length);
        for (let pass = 0; pass < BLUR_PASSES; pass++) {
            blurLines(from, to, radius, rows, columns, columns, 1);
            blurLines(to, from, radius, columns, rows, 1, columns);
        }
        for (let i = 0; i < glow.length; i++) glow[i] += (from[i] * GLOW_STRENGTH) / GLOW_RADII.length;
    }

    const region = [Math.max(0, (x0 + 1) * cell), Math.max(0, (y0 + 1) * cell), Math.min(width, (x0 + columns - 1) * cell), Math.min(height, (y0 + rows - 1) * cell)];
    for (let y = region[1]; y < region[3]; y++) {
        const cy = (y + 0.5) / cell - 0.5 - y0;
        const row = cy | 0;
        const fy = cy - row;
        for (let x = region[0], p = y * width + region[0]; x < region[2]; x++, p++) {
            const cx = (x + 0.5) / cell - 0.5 - x0;
            const c = (row * columns + (cx | 0)) * 3;
            const fx = cx - (cx | 0);
            const below = c + columns * 3;
            for (let k = 0; k < 3; k++) {
                const shine = (glow[c + k] * (1 - fx) + glow[c + 3 + k] * fx) * (1 - fy) + (glow[below + k] * (1 - fx) + glow[below + 3 + k] * fx) * fy;
                if (shine < 0.002) continue;
                // the "screen" blend: bright pixels gain less
                const o = p * 3 + k;
                light[o] += shine - Math.min(1, light[o] * shine);
                touched[p] = 1;
            }
        }
    }
    return region;
}

const luma = (c) => (c & 255) * 77 + ((c >> 8) & 255) * 150 + ((c >> 16) & 255) * 29;

/** The colour of `pixels` at a point between pixels. */
function sample(pixels, width, height, x, y) {
    x = Math.min(width - 1.001, Math.max(0, x));
    y = Math.min(height - 1.001, Math.max(0, y));
    const column = x | 0;
    const row = y | 0;
    const fx = ((x - column) * 256) | 0;
    const fy = ((y - row) * 256) | 0;
    const p = row * width + column;
    const wD = (fx * fy) >> 8;
    const wB = fx - wD;
    const wC = fy - wD;
    const wA = 256 - fx - fy + wD;
    const a = pixels[p];
    const b = pixels[p + 1];
    const c = pixels[p + width];
    const d = pixels[p + width + 1];
    // red and blue share one sum, green has its own
    const redBlue = (((a & 0xff00ff) >>> 0) * wA + ((b & 0xff00ff) >>> 0) * wB + ((c & 0xff00ff) >>> 0) * wC + ((d & 0xff00ff) >>> 0) * wD) / 256;
    const green = (((a >> 8) & 255) * wA + ((b >> 8) & 255) * wB + ((c >> 8) & 255) * wC + ((d >> 8) & 255) * wD) >> 8;
    return (redBlue & 0xff00ff) | (green << 8);
}

const average = (a, b) => (((a ^ b) & 0xfefefe) >>> 1) + (a & b);

/** Copies a region of `pixels` to `shown` with its jagged edges blended along their direction (FXAA). */
export function smoothEdges(pixels, shown, width, height, [left, top, right, bottom]) {
    for (let y = top; y < bottom; y++) {
        const isEdgeRow = y === 0 || y === height - 1;
        for (let x = left, p = y * width + left; x < right; x++, p++) {
            const here = pixels[p];
            if (isEdgeRow || x === 0 || x === width - 1) {
                shown[p] = here;
                continue;
            }
            const m = luma(here);
            const nw = luma(pixels[p - width - 1]);
            const ne = luma(pixels[p - width + 1]);
            const sw = luma(pixels[p + width - 1]);
            const se = luma(pixels[p + width + 1]);
            const low = Math.min(m, nw, ne, sw, se);
            const high = Math.max(m, nw, ne, sw, se);
            if (high - low < Math.max(2040, high * 0.125)) {
                shown[p] = here;
                continue;
            }
            let dx = sw + se - nw - ne;
            let dy = nw + sw - ne - se;
            const least = Math.max((nw + ne + sw + se) * 0.03125, 510);
            const scale = 1 / (Math.min(Math.abs(dx), Math.abs(dy)) + least);
            dx = Math.min(8, Math.max(-8, dx * scale));
            dy = Math.min(8, Math.max(-8, dy * scale));
            const near = average(sample(pixels, width, height, x - dx / 6, y - dy / 6), sample(pixels, width, height, x + dx / 6, y + dy / 6));
            const far = average(near, average(sample(pixels, width, height, x - dx / 2, y - dy / 2), sample(pixels, width, height, x + dx / 2, y + dy / 2)));
            const farLuma = luma(far);
            shown[p] = 0xff000000 | (farLuma < low || farLuma > high ? near : far);
        }
    }
}
