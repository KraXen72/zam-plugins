// Bakes the pictures of the flat board (board2d.js) from the 3D board: the empty valley, a
// sheet of poses for each figure, and the card pictures. Run it after a change to the models,
// the animations, the valley or the card art, then build the widget again.
//
//   pnpm build:wyrm-hunt && pnpm flat:wyrm-hunt && pnpm build:wyrm-hunt
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DESKTOP, DRAGON, DRAGON_HAND, launch, openScene, serveWidget } from "../jig.mjs";
import { DETAIL, DISTANCE, DRAGON_SHEET, DWARF_SHEET, FACINGS, FLIGHT_SHEET, TILT, VALLEY } from "./camera.js";

const here = dirname(fileURLToPath(import.meta.url));

/** Runs in the page: returns every picture as a WebP data URL, by name. */
async function bake({ TILT, DISTANCE, DETAIL, VALLEY, FACINGS, DRAGON_SHEET, FLIGHT_SHEET, DWARF_SHEET }) {
    const board = window.wyrmBoard;
    board.setActive(false);
    const { scene, dragon, dwarves, renderer, composer } = board;
    const Camera = board.camera.constructor; // THREE.PerspectiveCamera
    const pictures = {};

    /** The flat board's camera, showing this many units to each side of a point `lift` above the middle hex on the screen. */
    const camera = (halfWidth, halfHeight, lift = 0) => {
        const cam = new Camera((2 * Math.atan(halfHeight / DISTANCE) * 180) / Math.PI, halfWidth / halfHeight, 1, 120);
        cam.setViewOffset(halfWidth, halfHeight, 0, -lift / 2, halfWidth, halfHeight);
        cam.position.set(0, Math.sin(TILT) * DISTANCE, Math.cos(TILT) * DISTANCE);
        cam.lookAt(0, 0, 0);
        cam.updateMatrixWorld();
        return cam;
    };
    const newCanvas = (width, height) => Object.assign(document.createElement("canvas"), { width, height });
    /** Shrinks a picture drawn `scale` times too large, which smooths its edges. */
    const shrink = (source, width, height) => {
        const canvas = newCanvas(width, height);
        const c = canvas.getContext("2d");
        c.imageSmoothingQuality = "high";
        c.drawImage(source, 0, 0, width, height);
        return canvas;
    };
    const show = (netted) =>
        board.update({
            snap: true,
            dragon: { pos: [0, 0], netted, left: 11 },
            dwarves: dwarves.map((_, i) => ({ pos: [[-2, 0], [2, 0], [0, 2]][i], hp: 3, alive: true })),
            targetHexes: [],
            targetDwarves: [],
            hover: null,
        });

    // the valley, through the board's own post-processing; board2d.js adds the vignette for its screen
    show(false);
    for (const f of [dragon, ...dwarves]) f.figure.visible = false;
    const vignette = composer.passes.flatMap((pass) => pass.effects || []).find((effect) => "darkness" in effect);
    vignette.darkness = -vignette.offset;
    const [width, height] = [2 * VALLEY.halfWidth * DETAIL, 2 * VALLEY.halfHeight * DETAIL];
    composer.setMainCamera(camera(VALLEY.halfWidth, VALLEY.halfHeight));
    scene.fog.near = DISTANCE;
    scene.fog.far = DISTANCE + 18;
    renderer.setPixelRatio(1);
    composer.setSize(width * 1.5, height * 1.5, false);
    if (renderer.getContext().drawingBufferWidth !== width * 1.5) throw new Error("the browser cannot draw a valley this large");
    renderer.shadowMap.needsUpdate = true;
    composer.render(0.016);
    pictures.valley = shrink(renderer.domElement, width, height).toDataURL("image/webp", 0.72);

    // each figure alone, on a transparent ground
    const small = new renderer.constructor({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    small.toneMapping = 4; // THREE.ACESFilmicToneMapping, as the board's own pass
    small.setClearColor(0x000000, 0);
    const lights = scene.children.filter((o) => o.isLight);

    /** Draws a figure's sheet; `pose(clip, seconds)` puts it in a pose, `turn` is the part of it that turns. */
    const drawSheet = (figure, turn, { halfSize, lift, poses }, pose, prepare) => {
        const cell = Math.round(2 * halfSize * DETAIL);
        const cam = camera(halfSize, halfSize, lift);
        const names = Object.keys(poses);
        const sheet = newCanvas(cell * FACINGS.length, cell * names.length);
        const c = sheet.getContext("2d");
        small.setSize(cell * 2, cell * 2, false);
        names.forEach((name, row) => {
            prepare(name);
            pose(...poses[name]);
            for (const o of scene.children) o.visible = o === figure || lights.includes(o);
            FACINGS.forEach((angle, column) => {
                turn.rotation.y = angle;
                // a fallen dwarf lies behind where he stood: move his body's middle onto the hex
                const shift = name === "fallen" && figure !== dragon.figure ? 0.45 : 0;
                figure.position.set(Math.sin(angle) * shift, 0, Math.cos(angle) * shift);
                small.render(scene, cam);
                c.drawImage(shrink(small.domElement, cell, cell), column * cell, row * cell);
            });
        });
        return sheet.toDataURL("image/webp", 0.74);
    };

    const setMixer = (mixer, actions, clip, seconds) => {
        mixer.stopAllAction();
        const action = actions[clip];
        action.reset();
        action.enabled = true;
        action.setEffectiveWeight(1);
        action.play();
        mixer.setTime(Math.min(seconds, action.getClip().duration - 0.001));
    };
    const poseDragon = (clip, seconds) => setMixer(dragon.mixer, dragon.actions, clip, seconds);
    pictures.dragon = drawSheet(dragon.figure, dragon.model, DRAGON_SHEET, poseDragon, (name) => {
        show(name === "netted");
        dragon.net.visible = name === "netted";
    });
    // the soft shadow under the base stays with the base
    const ground = dragon.figure.children.filter((o) => o !== dragon.model);
    pictures.flight = drawSheet(dragon.figure, dragon.model, FLIGHT_SHEET, poseDragon, () => ground.forEach((o) => (o.visible = false)));
    dwarves.forEach((d, i) => {
        d.figure.visible = true;
        pictures["dwarf" + i] = drawSheet(
            d.figure,
            d.root,
            DWARF_SHEET,
            (clip, seconds) => setMixer(d.mixer, d.actions, Array.isArray(clip) ? clip[i] : clip, seconds),
            (name) => (d.base.visible = name !== "fallen"),
        );
    });

    // the card pictures, as the board baked them, scaled down
    for (const [kind, url] of Object.entries(board.art)) {
        const img = new Image();
        img.src = url;
        await img.decode();
        const scale = Math.min(1, (kind.startsWith("side") ? 720 : 360) / img.width);
        pictures["card-" + kind] = shrink(img, Math.round(img.width * scale), Math.round(img.height * scale)).toDataURL("image/webp", 0.75);
    }
    return pictures;
}

const { url, close } = await serveWidget();
const browser = await launch();
const { page } = await openScene(browser, url, { device: { ...DESKTOP, deviceScaleFactor: 1 }, side: DRAGON, hand: DRAGON_HAND }, "flat");
const pictures = await page.evaluate(bake, { TILT, DISTANCE, DETAIL, VALLEY, FACINGS, DRAGON_SHEET, FLIGHT_SHEET, DWARF_SHEET });
await browser.close();
close();

let total = 0;
for (const [name, picture] of Object.entries(pictures)) {
    const bytes = Buffer.from(picture.split(",")[1], "base64");
    writeFileSync(join(here, name + ".webp"), bytes);
    total += bytes.length;
    console.log(`${name}.webp: ${(bytes.length / 1024).toFixed(1)} KB`);
}
console.log(`${(total / 1024).toFixed(0)} KB in all`);
