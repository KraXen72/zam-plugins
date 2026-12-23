// The page film.mjs records: the game's own 3D board, driven by a synthetic clock, playing the
// same moves the game sends it. Nothing here poses a figure, so a film shows what a player sees,
// crossfades and effects included.
import * as THREE from "three";
import { create } from "wyrm-board";
import { SCENES } from "./film-scenes.js";

const DWARVES = [
    { name: "Archer", letter: "A", colour: "#3f7fb0" },
    { name: "Warden", letter: "W", colour: "#b08a3f" },
    { name: "Netter", letter: "N", colour: "#5f9a4a" },
];

/** Replaces the page's random numbers with a fixed sequence, so every film of a scene is the same. */
function seedRandom() {
    let x = 0x2f6b1d;
    Math.random = () => {
        x = (Math.imul(x, 1103515245) + 12345) >>> 0;
        return x / 4294967296;
    };
}

seedRandom();
const stage = document.getElementById("stage");
const board = await create(stage, { dwarves: DWARVES, allowEmulated: true });
// the film steps the board itself (see record)
board.renderer.setAnimationLoop(null);
// the scene places the camera
board.controls.update = () => {};
board.limitPan = board.keepCameraClear = () => {};
// a slow software renderer must not lower the resolution
board.adjustResolution = () => {};

/** Shows only the figures and their effects, brightly lit on bare ground: quicker to draw, and faults are easier to see. */
function showPlain() {
    const { scene, dragon, dwarves, fire, camera, renderer, composer } = board;
    const kept = new Set([dragon.figure, fire.points, ...dwarves.map((d) => d.figure)]);
    for (const object of scene.children) if (!object.isLight && !kept.has(object)) object.visible = false;
    scene.background = new THREE.Color("#3a4048");
    scene.fog.near = 1e5;
    scene.fog.far = 1e6;
    const light = new THREE.DirectionalLight("#ffffff", 2);
    light.position.set(5, 6, 6);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(9, 48), new THREE.MeshLambertMaterial({ color: "#5d6b4a" }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.002;
    scene.add(light, ground);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    composer.render = () => {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
    };
}
if (new URLSearchParams(location.search).has("plain")) showPlain();

let now = 0;

/** What the board shows of a scene's game: its `game` with the fields the game always sends. */
function viewOf(game, snap) {
    return {
        snap,
        dragon: { netted: false, left: 11, ...game.dragon },
        dwarves: game.dwarves.map((d) => ({ hp: 3, alive: true, ...d })),
        targetHexes: [],
        targetDwarves: [],
        hover: null,
    };
}

function placeCamera({ eye, at, fov = 32 }) {
    board.camera.clearViewOffset();
    board.camera.fov = fov;
    board.camera.updateProjectionMatrix();
    board.controls.target.fromArray(at);
    board.camera.position.fromArray(eye);
    board.camera.lookAt(board.controls.target);
}

let running = null;

/** Stands scene `name` up, ready to record; returns how many seconds it lasts. */
window.openScene = (name, width, height, view) => {
    const scene = SCENES[name];
    stage.style.width = width + "px";
    stage.style.height = height + "px";
    seedRandom();
    board.resetEnding();
    board.resize();
    const game = structuredClone(scene.game);
    running = { scene, game, t: 0, next: 0 };
    board.update(viewOf(game, true));
    placeCamera(scene.views[view] || Object.values(scene.views)[0]);
    board.time = 0;
    now = board.lastFrame = board.lastTick = board.lastIdle = 1e6;
    // a second of standing still, so the figures have turned to each other when it starts
    for (let i = 0; i < 60; i++) step(1 / 60, false);
    return scene.length;
};

/** Steps the board by `dt` seconds and, if `draw`, renders it. */
function step(dt, draw) {
    const render = board.composer.render;
    if (!draw) board.composer.render = () => {};
    now += dt * 1000;
    board.cameraChanged = true;
    board.loop(now);
    board.composer.render = render;
}

/** Records `count` frames, one every 1/fps seconds, as JPEG data URLs. The board itself always steps at 60 a second. */
window.record = (count, fps) => {
    const { scene, game } = running;
    const frames = [];
    const steps = Math.round(60 / fps);
    for (let f = 0; f < count; f++) {
        for (let k = 0; k < steps; k++) {
            while (running.next < scene.moves.length && scene.moves[running.next].at <= running.t + 1e-6) {
                const move = scene.moves[running.next++];
                move.change?.(game);
                board.play(move.fx, move.winner, move.reason, () => {});
                board.update(viewOf(game, false));
            }
            step(1 / 60, k === steps - 1);
            running.t += 1 / 60;
        }
        frames.push(board.canvas.toDataURL("image/jpeg", 0.92));
    }
    return frames;
};

window.board = board;
window.scenes = Object.fromEntries(Object.entries(SCENES).map(([name, s]) => [name, { views: Object.keys(s.views), title: s.title, length: s.length }]));
window.filmReady = true;
