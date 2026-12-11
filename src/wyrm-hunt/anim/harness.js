// The animation harness page: builds the dragon exactly as the game does, bakes its clips,
// and exposes window.harness for run.mjs, which drives it in headless Chromium.
//
// Opened with ?view, it is a viewer instead: the clips play live, the camera orbits with the
// mouse, and the buttons send the dragon's state machine the same events the board sends
// (dragon-states.js), so clips change and crossfade as they do in the game.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { loadModels, buildDragon } from "../board/models.js";
import { bakeClip } from "./bake.js";
import { checkClip } from "./check.js";
import { DRAGON_CLIPS } from "./dragon-clips.js";
import { dragonStates } from "./dragon-states.js";

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color("#2a2622");
scene.add(new THREE.HemisphereLight("#fff3e0", "#3a3020", 1.4));
const sun = new THREE.DirectionalLight("#ffffff", 2.2);
sun.position.set(3, 6, 4);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.CircleGeometry(4, 48), new THREE.MeshStandardMaterial({ color: "#4f6b35" }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
// the dragon's hex and its miniature base, for scale
const hexRing = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 6), new THREE.MeshBasicMaterial({ color: "#d9c59b" }));
hexRing.rotation.x = -Math.PI / 2;
hexRing.position.y = 0.005;
scene.add(hexRing);
// a dwarf-sized post on the next hex, where a bite lands
const post = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 1, 16), new THREE.MeshStandardMaterial({ color: "#3e6e8c", transparent: true, opacity: 0.6 }));
post.position.set(0, 0.5, Math.sqrt(3));
scene.add(post);

const models = await loadModels();
const dragon = buildDragon(models);
scene.add(dragon.model);
const clips = Object.fromEntries(DRAGON_CLIPS.map((def) => [def.name, bakeClip(dragon, def)]));
const loops = new Set(DRAGON_CLIPS.filter((def) => def.loop).map((def) => def.name));
const mixer = new THREE.AnimationMixer(dragon.root);

/** Shows clip `name` at time `t` (no clip: the rest pose). */
function pose(name, t = 0) {
    mixer.stopAllAction();
    if (name) {
        const action = mixer.clipAction(clips[name]);
        action.play();
        mixer.setTime(t);
    }
    dragon.model.updateMatrixWorld(true);
}

/** Every bone: its parent and position in model space, in the current pose. */
function rig() {
    dragon.model.updateWorldMatrix(true, true);
    return Object.entries(dragon.bones).map(([name, bone]) => ({
        name,
        parent: bone.parent && bone.parent.isBone ? bone.parent.name : null,
        pos: bone.getWorldPosition(new THREE.Vector3()).toArray().map((x) => +x.toFixed(3)),
    }));
}

// camera views of the dragon: side (from its left), three-quarter front, front, top
const VIEWS = {
    side: { eye: [4.2, 1.2, 0.4], at: [0, 0.6, 0.4] },
    front: { eye: [1.6, 1.5, 4.0], at: [0, 0.6, 0.3] },
    head: { eye: [0, 1.0, 4.2], at: [0, 0.6, 0.4] },
    back: { eye: [0.6, 1.2, -3.6], at: [0, 0.4, -0.3] },
    top: { eye: [0.01, 5.0, 0.4], at: [0, 0, 0.4] },
};

function render(view, width, height) {
    renderer.setSize(width, height);
    // the post stands between the camera and the dragon in the head-on view
    post.visible = view !== "head";
    const v = VIEWS[view];
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.05, 50);
    camera.position.fromArray(v.eye);
    camera.lookAt(new THREE.Vector3().fromArray(v.at));
    renderer.render(scene, camera);
    return renderer.domElement;
}

/**
 * A contact sheet of clip `name`: one row per view, one column per sampled time, each cell
 * labelled with its time. Returns a PNG data URL.
 */
function sheet(name, { views = ["side", "front", "top"], frames = 8, size = 260, at = null } = {}) {
    const clip = name ? clips[name] : null;
    const duration = clip ? clip.duration : 0;
    const count = clip && at === null ? frames : 1;
    const out = document.createElement("canvas");
    out.width = size * count;
    out.height = size * views.length;
    const g = out.getContext("2d");
    g.font = "bold 15px sans-serif";
    for (let col = 0; col < count; col++) {
        // a loop's end is its start again, so its columns stop short of it
        const t = !clip ? 0 : at !== null ? at : (duration * col) / (loops.has(name) ? count : Math.max(1, count - 1));
        pose(name, t);
        views.forEach((view, row) => {
            g.drawImage(render(view, size, size), col * size, row * size);
            g.fillStyle = "#fff";
            g.fillText((name || "rest") + " " + view + " t=" + t.toFixed(2), col * size + 6, row * size + 18);
        });
    }
    return out.toDataURL("image/png");
}

/** The live viewer (see the top of this file). */
function startViewer() {
    document.body.style.cssText = "margin:0;overflow:hidden;background:#100f0f;font:15px system-ui,sans-serif;color:#cecdc3";
    const camera = new THREE.PerspectiveCamera(36, 1, 0.05, 50);
    camera.position.set(3.2, 1.8, 3.6);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.6, 0.4);
    controls.update();
    const resize = () => {
        renderer.setSize(innerWidth, innerHeight);
        camera.aspect = innerWidth / innerHeight;
        camera.updateProjectionMatrix();
    };
    addEventListener("resize", resize);
    resize();

    const actions = {};
    for (const def of DRAGON_CLIPS) {
        const action = mixer.clipAction(clips[def.name]);
        if (!def.loop) {
            action.setLoop(THREE.LoopOnce, 1);
            action.clampWhenFinished = true;
        }
        actions[def.name] = action;
    }
    let current = actions.idle;
    current.play();
    const states = dragonStates((to, from) => {
        const next = actions[to];
        next.reset();
        // a bite from the rear skips its wind-up, as on the board
        next.time = (to === "bite" || to === "biteBlocked") && from === "rear" ? 0.3 : 0;
        next.play();
        current.crossFadeTo(next, 0.2, false);
        current = next;
        label.textContent = to;
    });
    mixer.addEventListener("finished", (e) => {
        if (e.action === current) states.send("finished");
    });

    const bar = document.createElement("div");
    bar.style.cssText = "position:fixed;left:12px;top:12px;display:flex;gap:6px;flex-wrap:wrap;align-items:center";
    const button = (text, onClick) => {
        const b = document.createElement("button");
        b.textContent = text;
        b.style.cssText = "padding:7px 12px;border-radius:6px;border:1px solid #403e3c;background:#1c1b1a;color:#cecdc3;font:inherit;cursor:pointer";
        b.addEventListener("click", onClick);
        bar.appendChild(b);
        return b;
    };
    const EVENTS = [
        ["walk", "walk"],
        ["stop walking", "arrive"],
        ["take off", "takeoff"],
        ["land", "land"],
        ["rear", "rear"],
        ["bite", "bite"],
        ["blocked bite", "biteBlocked"],
        ["guard", "guard"],
    ];
    for (const [text, event] of EVENTS) button(text, () => states.send(event));
    let speed = 1;
    const speedButton = button("speed 1x", () => {
        speed = speed === 1 ? 0.5 : speed === 0.5 ? 0.25 : 1;
        speedButton.textContent = "speed " + speed + "x";
    });
    const label = document.createElement("span");
    label.style.cssText = "margin-left:8px;color:#3aa99f";
    label.textContent = "idle";
    bar.appendChild(label);
    document.body.appendChild(bar);

    const clock = new THREE.Clock();
    renderer.setAnimationLoop(() => {
        mixer.update(clock.getDelta() * speed);
        renderer.render(scene, camera);
    });
}

window.harness = { THREE, scene, dragon, models, clips, mixer, pose, rig, sheet, check: (name) => checkClip(dragon, mixer, clips[name]) };
if (new URLSearchParams(location.search).has("view")) startViewer();
window.harnessReady = true;
