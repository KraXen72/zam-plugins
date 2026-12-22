// Draws the 3D board without WebGL: a renderer for three.js scenes that runs on the processor
// and paints a plain 2D canvas. It covers what this game's scenes use: Lambert, standard and
// basic materials, skinned and instanced meshes, sprites, one shadow-casting sun, fog.
//
// Speed comes from drawing little. While the camera stands still, the valley (the meshes
// marked `userData.still`) is drawn once and kept; each frame then redraws only the tiles that
// the figures and effects touch. While the camera moves, everything is drawn at a lower
// resolution that keeps the turn smooth, and once more in full when it stops.
//
//   scene.js    three.js objects to plain arrays
//   raster.js   which triangle each pixel shows
//   shade.js    the light of each pixel
//   resolve.js  light to screen colours
import * as THREE from "three";
import { listVisible, readLights, readMesh, readTexture } from "./scene.js";
import { project, rasterize, TILE } from "./raster.js";
import { drawPoints, shade } from "./shade.js";
import { addGlow, smoothEdges, toneMap, vignette } from "./resolve.js";

const SHADOW_SIZE = 2048;
/** How long the camera must rest before the picture is drawn in full, in ms. */
const SETTLE_MS = 140;
/** The longest a frame should take while the camera moves, in ms. */
const MOVING_FRAME_MS = 30;
/** Moving trees are left still when the frames with them take longer than this, in ms. */
const WIND_FRAME_MS = 24;
/** The lowest resolution of a moving picture, as a share of the full one. */
const LOWEST_SCALE = 0.3;
/** More pixels than this are not worth their time: a finer screen gets a slightly softer picture. */
const MOST_PIXELS = 2_600_000;

/** The buffers of one resolution: the picture being drawn, and the kept valley under it. */
class Target {
    constructor(width, height, withVignette) {
        this.width = width;
        this.height = height;
        this.columns = Math.ceil(width / TILE);
        this.rows = Math.ceil(height / TILE);
        const count = width * height;
        this.ids = new Int32Array(count).fill(-1);
        this.depths = new Float32Array(count);
        this.light = new Float32Array(count * 3);
        this.pixels = new Int32Array(count);
        this.touched = new Uint8Array(count);
        // a see-through mesh finds its own nearest triangles before it blends
        this.ownIds = new Int32Array(count).fill(-1);
        this.ownDepths = new Float32Array(count);
        this.still = { depths: new Float32Array(count), light: new Float32Array(count * 3), pixels: new Int32Array(count), shown: new Int32Array(count) };
        this.image = new ImageData(width, height);
        this.shown = new Int32Array(this.image.data.buffer);
        this.tiles = new Uint8Array(this.columns * this.rows);
        this.lastTiles = new Uint8Array(this.columns * this.rows);
        this.falloff = withVignette ? vignette(width, height, withVignette.offset, withVignette.darkness) : null;
        this.whole = [0, 0, width, height];
    }

    /** The pixels of a tile: [left, top, right, bottom]. */
    tileRegion(column, row) {
        return [column * TILE, row * TILE, Math.min(this.width, (column + 1) * TILE), Math.min(this.height, (row + 1) * TILE)];
    }

    markTiles(left, top, right, bottom) {
        for (let r = (top / TILE) | 0; r <= ((bottom - 1) / TILE) | 0; r++) for (let c = (left / TILE) | 0; c <= ((right - 1) / TILE) | 0; c++) this.tiles[r * this.columns + c] = 1;
    }

    /** Calls `visit(region)` for each run of neighbouring marked tiles in a row. */
    eachRun(tiles, visit) {
        for (let r = 0; r < this.rows; r++)
            for (let c = 0; c < this.columns; c++) {
                if (!tiles[r * this.columns + c]) continue;
                const [left, top, , bottom] = this.tileRegion(c, r);
                while (c + 1 < this.columns && tiles[r * this.columns + c + 1]) c++;
                visit([left, top, this.tileRegion(c, r)[2], bottom]);
            }
    }
}

/** A colour premultiplied by its alpha, as an ImageData stores it. */
function divideByAlpha(colour) {
    const alpha = colour >>> 24;
    if (alpha === 255 || alpha === 0) return colour;
    const part = (shift) => Math.min(255, (((colour >> shift) & 255) * 255) / alpha) << shift;
    return (alpha << 24) | part(16) | part(8) | part(0);
}

/** Copies a region of rows between two buffers with `size` values per pixel. */
function copyRegion(from, to, width, [left, top, right, bottom], size = 1) {
    for (let y = top; y < bottom; y++) {
        const start = (y * width + left) * size;
        to.set(from.subarray(start, start + (right - left) * size), start);
    }
}

export class SoftwareRenderer {
    /** @param {{alpha?: boolean, vignette?: {offset: number, darkness: number}, sky?: {top: {value: THREE.Color}, horizon: {value: THREE.Color}}}} options */
    constructor({ alpha = false, vignette: withVignette = null, sky = null } = {}) {
        this.domElement = document.createElement("canvas");
        this.context = this.domElement.getContext("2d", { alpha });
        this.alpha = alpha;
        this.withVignette = withVignette;
        this.sky = sky;
        this.shadowMap = {};
        this.shadow = null;
        this.pixelRatio = 1;
        this.full = null;
        this.moving = null;
        this.movingScale = 0.5;
        this.movedAt = -Infinity;
        this.lastView = null;
        this.windTime = { value: 0 };
        this.windCost = 0;
        this.isWindy = true;
        this.viewProjection = new THREE.Matrix4();
    }

    /* ---- the parts of WebGLRenderer that the board uses ---------------------------------------- */

    setClearColor() {}

    setPixelRatio(ratio) {
        this.pixelRatio = ratio;
    }

    getPixelRatio() {
        return this.pixelRatio;
    }

    setSize(width, height) {
        const ratio = Math.min(this.pixelRatio, Math.sqrt(MOST_PIXELS / (width * height)));
        const w = Math.max(1, Math.round(width * ratio));
        const h = Math.max(1, Math.round(height * ratio));
        if (this.full && this.full.width === w && this.full.height === h) return;
        this.domElement.width = w;
        this.domElement.height = h;
        this.full = new Target(w, h, this.withVignette);
        this.moving = null;
        this.lastView = null;
    }

    setAnimationLoop(loop) {
        cancelAnimationFrame(this.frame);
        if (!loop) return;
        const step = (now) => {
            this.frame = requestAnimationFrame(step);
            loop(now);
        };
        this.frame = requestAnimationFrame(step);
    }

    dispose() {
        this.full = this.moving = null;
    }

    forceContextLoss() {}

    /* ---- drawing --------------------------------------------------------------------------------- */

    /** Draws one frame. A picture without kept parts (`alpha`: the card pictures) is always drawn whole and in full. */
    render(scene, camera) {
        const started = performance.now();
        scene.updateMatrixWorld();
        if (!camera.parent) camera.updateMatrixWorld();
        this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        const { solid, seeThrough } = listVisible(scene, camera);
        const lights = readLights(scene);
        if (lights.shadowed && !this.shadow) this.shadow = this.drawShadow(solid, lights.shadowed);

        const view = this.viewProjection.elements.join();
        const hasMoved = view !== this.lastView;
        // the first picture and those of cards have no earlier one to move from
        const isMoving = hasMoved && this.lastView !== null && !this.alpha;
        this.lastView = view;
        if (isMoving) this.movedAt = started;
        const isResting = started - this.movedAt > SETTLE_MS;
        const target = isResting ? this.full : this.movingTarget();
        const scenery = { scene, camera, lights, solid, seeThrough };
        const mustRedraw = this.alpha || hasMoved || target !== this.lastTarget;
        if (mustRedraw) this.drawStill(target, scenery);
        this.lastTarget = target;
        this.drawMoving(target, scenery, mustRedraw);
        this.show(target, mustRedraw);
        this.judge(performance.now() - started, isMoving, mustRedraw);
    }

    /** The smaller buffers a moving picture is drawn into. */
    movingTarget() {
        const width = Math.max(1, Math.round(this.full.width * this.movingScale));
        const height = Math.max(1, Math.round(this.full.height * this.movingScale));
        if (!this.moving || this.moving.width !== width || this.moving.height !== height) this.moving = new Target(width, height, this.withVignette);
        return this.moving;
    }

    /** Adapts to the device: the resolution of a moving picture, and whether the trees move in the wind. */
    judge(ms, isMoving, wasRedrawn) {
        if (isMoving) {
            const wanted = this.movingScale * Math.sqrt(MOVING_FRAME_MS / ms);
            // buffers are remade only for a clear difference
            const next = Math.round(Math.min(1, Math.max(LOWEST_SCALE, wanted)) * 10) / 10;
            if (Math.abs(next - this.movingScale) > 0.05 && Math.abs(wanted - this.movingScale) > 0.08) this.movingScale = next;
        } else if (!wasRedrawn && this.isWindy) {
            this.windCost += (ms - this.windCost) * 0.1;
            if (this.windCost <= WIND_FRAME_MS) return;
            this.isWindy = false;
            this.lastTarget = null;
        }
    }

    /** What shade() needs to know about the picture. */
    frameOf(target, { scene, camera, lights }) {
        return {
            width: target.width,
            height: target.height,
            columns: target.columns,
            ids: target.ids,
            depths: target.depths,
            light: target.light,
            touched: target.touched,
            eye: new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld),
            lights,
            shadow: this.shadow,
            fog: scene.fog,
        };
    }

    /** Whether an object belongs to the kept part of the picture. */
    isStill(object) {
        return object.userData.still || (object.geometry.attributes.aBase && !this.isWindy);
    }

    /** Draws everything that stands still, over the sky, and keeps it. */
    drawStill(target, scenery) {
        target.ids.fill(-1);
        target.depths.fill(0);
        target.touched.fill(0);
        const frame = this.frameOf(target, scenery);
        this.drawSolid(frame, scenery.solid.filter((o) => this.isStill(o)), null, target.whole);
        this.drawBackground(target, scenery);
        for (const o of scenery.seeThrough) if (this.isStill(o)) this.drawSeeThrough(frame, target, o);
        if (this.alpha) return;

        const { still } = target;
        still.depths.set(target.depths);
        still.light.set(target.light);
        toneMap(target, still.pixels, null, target.whole);
        smoothEdges(still.pixels, still.shown, target.width, target.height, target.whole);
        target.pixels.set(still.pixels);
        target.shown.set(still.shown);
        target.ids.fill(-1);
        target.touched.fill(0);
        target.lastTiles.fill(0);
    }

    /** Draws the figures and effects over the kept picture, and only the tiles they touch or have left. */
    drawMoving(target, scenery, wasRedrawn) {
        const { still, tiles, lastTiles, width, height } = target;
        const restore = (region) => {
            copyRegion(still.depths, target.depths, width, region);
            copyRegion(still.light, target.light, width, region, 3);
            copyRegion(still.pixels, target.pixels, width, region);
            copyRegion(still.shown, target.shown, width, region);
            for (let y = region[1]; y < region[3]; y++) {
                target.ids.fill(-1, y * width + region[0], y * width + region[2]);
                target.touched.fill(0, y * width + region[0], y * width + region[2]);
            }
        };
        if (!this.alpha && !wasRedrawn) target.eachRun(lastTiles, restore);
        tiles.fill(0);

        const frame = this.frameOf(target, scenery);
        this.drawSolid(frame, scenery.solid.filter((o) => !this.isStill(o)), tiles, null, target);
        const seeThrough = scenery.seeThrough.filter((o) => !this.isStill(o));

        if (this.alpha) {
            for (const o of seeThrough) if (!o.isPoints) this.drawSeeThrough(frame, target, o);
            target.pixels.fill(0);
            toneMap(target, target.pixels, target.touched, target.whole);
            this.drawBackdrop(target, scenery.scene.background);
            for (const o of seeThrough) if (o.isPoints) drawPoints(frame, o, this.viewProjection.elements, () => {}, target.pixels);
            for (let p = 0; p < target.shown.length; p++) target.shown[p] = divideByAlpha(target.pixels[p]);
            return;
        }
        let glowing = null;
        const markGlow = (...region) => {
            target.markTiles(...region);
            glowing = glowing ? [Math.min(glowing[0], region[0]), Math.min(glowing[1], region[1]), Math.max(glowing[2], region[2]), Math.max(glowing[3], region[3])] : region;
        };
        for (const o of seeThrough) {
            if (o.isPoints && o.material.blending === THREE.AdditiveBlending) drawPoints(frame, o, this.viewProjection.elements, markGlow);
            else this.drawSeeThrough(frame, target, o);
        }
        if (glowing) target.markTiles(...addGlow(target, glowing));
        target.eachRun(tiles, (region) => toneMap(target, target.pixels, target.touched, region));
        target.eachRun(tiles, (region) => smoothEdges(target.pixels, target.shown, width, height, region));
    }

    /** Draws solid meshes and lights them: a whole `region`, or the `tiles` they touch. */
    drawSolid(frame, objects, tiles, region, target) {
        const parts = [];
        let first = 0;
        for (const object of objects) {
            const mesh = readMesh(object, this.windTime.value);
            project(mesh, this.viewProjection.elements, frame.width, frame.height);
            rasterize(mesh, frame, frame.ids, first, frame.depths, frame.depths, tiles);
            parts.push({ mesh, first });
            first += mesh.indices.length / 3;
        }
        if (!parts.length) return;
        if (region) shade(frame, parts, region);
        else target.eachRun(tiles, (run) => shade(frame, parts, run));
    }

    /** Blends one see-through object over the picture. */
    drawSeeThrough(frame, target, object) {
        const mark = (...region) => target.markTiles(...region);
        if (object.isPoints) {
            drawPoints(frame, object, this.viewProjection.elements, mark);
            return;
        }
        const mesh = readMesh(object, this.windTime.value);
        project(mesh, this.viewProjection.elements, frame.width, frame.height);
        const { ownIds, ownDepths, depths, width } = target;
        const region = rasterize(mesh, frame, ownIds, 0, ownDepths, depths, null);
        if (!region) return;
        mark(...region);
        shade(frame, [{ mesh, first: 0 }], region, ownIds);
        for (let y = region[1]; y < region[3]; y++) {
            for (let p = y * width + region[0]; p < y * width + region[2]; p++) {
                if (mesh.material.depthWrite && ownIds[p] >= 0) depths[p] = ownDepths[p];
                ownIds[p] = -1;
                ownDepths[p] = 0;
            }
        }
    }

    /** Puts a card's backdrop, a picture of one gradient from top to bottom, behind its meshes. */
    drawBackdrop({ width, height, pixels, touched }, background) {
        if (!background) return;
        const { data, width: columns, height: rows } = readTexture(background);
        for (let y = 0; y < height; y++) {
            const texel = Math.min(rows - 1, ((y / height) * rows) | 0) * columns * 4;
            const colour = 0xff000000 | (data[texel + 2] << 16) | (data[texel + 1] << 8) | data[texel];
            for (let p = y * width; p < (y + 1) * width; p++) if (!touched[p]) pixels[p] = colour;
        }
        touched.fill(1);
    }

    /** Fills what no mesh covers with the sky's gradient, or nothing. */
    drawBackground({ width, height, light, touched }, { camera }) {        if (!this.sky) {
            for (let p = 0; p < touched.length; p++) if (!touched[p]) light.fill(0, p * 3, p * 3 + 3);
            return;
        }

        const top = this.sky.top.value;
        const horizon = this.sky.horizon.value;
        // how the direction a pixel looks in rises, from the camera's own axes
        const axes = camera.matrixWorld.elements;
        const inverse = camera.projectionMatrixInverse.elements;
        for (let y = 0, o = 0; y < height; y++) {
            const viewY = (1 - (2 * (y + 0.5)) / height) * inverse[5] + inverse[13];
            for (let x = 0; x < width; x++, o += 3) {
                if (touched[y * width + x]) continue;
                const viewX = ((2 * (x + 0.5)) / width - 1) * inverse[0] + inverse[12];
                const up = (axes[1] * viewX + axes[5] * viewY - axes[9]) / Math.sqrt(viewX * viewX + viewY * viewY + 1);
                const blend = up > 0 ? up ** 0.6 : 0;
                const t = Math.min(1, Math.max(0, -up / 0.3));
                const visible = 1 - t * t * (3 - 2 * t);
                light[o] = (horizon.r + (top.r - horizon.r) * blend) * visible;
                light[o + 1] = (horizon.g + (top.g - horizon.g) * blend) * visible;
                light[o + 2] = (horizon.b + (top.b - horizon.b) * blend) * visible;
            }
        }
    }

    /** The sun's view of what casts shadows, drawn once: only the valley casts any. */
    drawShadow(solid, light) {
        const { camera } = light.shadow;
        camera.updateProjectionMatrix();
        light.shadow.updateMatrices(light);
        const view = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
        const size = { width: SHADOW_SIZE, height: SHADOW_SIZE, columns: 0 };
        const depths = new Float32Array(SHADOW_SIZE * SHADOW_SIZE);
        const ids = new Int32Array(SHADOW_SIZE * SHADOW_SIZE);
        for (const object of solid) {
            if (!object.castShadow) continue;
            const mesh = readMesh(object, 0);
            project(mesh, view, SHADOW_SIZE, SHADOW_SIZE);
            const nearness = new Float32Array(mesh.vertices);
            const p = mesh.positions;
            for (let i = 0; i < mesh.vertices; i++) nearness[i] = 0.5 - 0.5 * (view[2] * p[i * 3] + view[6] * p[i * 3 + 1] + view[10] * p[i * 3 + 2] + view[14]);
            // the faces turned away from the sun, as three.js does, so lit faces do not shade themselves
            rasterize(mesh, size, ids, 0, depths, depths, null, nearness, THREE.BackSide);
        }
        const half = SHADOW_SIZE / 2;
        const matrix = new Float64Array(16);
        for (let k = 0; k < 4; k++) {
            matrix[k * 4] = view[k * 4] * half;
            matrix[k * 4 + 1] = -view[k * 4 + 1] * half;
            matrix[k * 4 + 2] = -0.5 * view[k * 4 + 2];
        }
        matrix[12] += half;
        matrix[13] += half;
        matrix[14] += 0.5 - light.shadow.bias;
        return { size: SHADOW_SIZE, depths, matrix };
    }

    /** Puts the picture on the canvas: all of it, or the tiles that changed. */
    show(target, all) {
        const { image, tiles, lastTiles } = target;
        if (target !== this.full) {
            // a smaller picture is stretched over the canvas
            this.small = this.small || document.createElement("canvas");
            if (this.small.width !== target.width || this.small.height !== target.height) {
                this.small.width = target.width;
                this.small.height = target.height;
            }
            this.small.getContext("2d").putImageData(image, 0, 0);
            this.context.drawImage(this.small, 0, 0, this.full.width, this.full.height);
        } else if (all) this.context.putImageData(image, 0, 0);
        else {
            const changed = this.changed && this.changed.length === tiles.length ? this.changed : (this.changed = new Uint8Array(tiles.length));
            for (let i = 0; i < tiles.length; i++) changed[i] = tiles[i] | lastTiles[i];
            target.eachRun(changed, ([left, top, right, bottom]) => this.context.putImageData(image, 0, 0, left, top, right - left, bottom - top));
        }
        lastTiles.set(tiles);
    }
}
