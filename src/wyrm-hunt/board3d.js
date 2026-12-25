// The 3D board of the Wyrm Hunt widget: a hex valley with a dragon and three
// dwarf miniatures. build.mjs bundles this file with three.js and the models
// into the widget as the global WyrmBoard3D.
//
// The widget owns the game. It calls play() with the effects of each move, update() with what
// to show after it, and hexAt() to turn a click into a hex. When the figures play what is up to
// the scene director (ui/scenes.js), which the flat board shares.
//
// The parts live in board/: geometry.js (hex maths, bone rotations), layout.js (fitting the board
// to the screen), models.js (model loading, materials, dwarf and dragon assembly), crew.js and
// bases.js (which draw the figures in few draws), fire.js (the jet of fire), palette.js (the
// shared colours), and the Board methods by topic in camera.js,
// light.js, valley.js (painted by valley-material.js), weather.js, hexes.js, play.js, card-art.js, dragon.js, dwarves.js (with
// wounds.js, how the hurt ones look) and effects.js.

import * as THREE from "three";
import { acceleratedRaycast } from "three-mesh-bvh";
import { Resolution } from "./board/resolution.js";
import { Pacer, figureStep } from "./board/pacing.js";
import { BlendFunction, BloomEffect, EffectComposer, EffectPass, RenderPass, FXAAEffect, ToneMappingEffect, ToneMappingMode, VignetteEffect } from "postprocessing";
import { Bases } from "./board/bases.js";
import { hexCentre } from "./board/geometry.js";
import { loadModels, DWARF_HEIGHT } from "./board/models.js";
import { FireJet } from "./board/fire.js";
import { cameraMethods } from "./board/camera.js";
import { cardArtMethods } from "./board/card-art.js";
import { dragonMethods } from "./board/dragon.js";
import { dwarfMethods } from "./board/dwarves.js";
import { effectMethods } from "./board/effects.js";
import { AIMED_AT, hexMethods, targetRing } from "./board/hexes.js";
import { fillLabel, makeLabel, noteNeighbours, setHidden, tagHeightOn, tagTransform } from "./board/labels.js";
import { lightMethods } from "./board/light.js";
import { playMethods } from "./board/play.js";
import { markStart } from "./board/start-marks.js";
import { OVER_HEX, TapAnswer } from "./board/tap-answer.js";
import { valleyMethods } from "./board/valley.js";
import { weatherMethods } from "./board/weather.js";
import { DRAGON, createScenes } from "./ui/scenes.js";

// raycasts use a mesh's bounding-volume tree when it has one (the cliffs, the trees and the remains do)
THREE.Mesh.prototype.raycast = acceleratedRaycast;

/**
 * Three's soft shadows take five filtered samples per pixel from a disk that noise turns at
 * each pixel, with a square root, a sine and a cosine per sample. On a laptop's graphics chip
 * that was a third of the time the scene took to draw. Four filtered samples on a fixed square
 * give the valley's shadows equally soft edges, a few texels wide, without that arithmetic.
 */
function fourSampleShadows(chunk) {
    const disk = /vec2 texelSize = vec2\( 1\.0 \) \/ shadowMapSize;[\s\S]*?\) \* 0\.2;/;
    if (!disk.test(chunk)) throw new Error("three's shadow shader has changed: update fourSampleShadows");
    return chunk.replace(
        disk,
        `vec2 offset = 0.5 * shadowRadius / shadowMapSize;
				shadow = (
					texture( shadowMap, vec3( shadowCoord.xy - offset, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vec2( offset.x, - offset.y ), shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vec2( - offset.x, offset.y ), shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + offset, shadowCoord.z ) )
				) * 0.25;`,
    );
}
THREE.ShaderChunk.shadowmap_pars_fragment = fourSampleShadows(THREE.ShaderChunk.shadowmap_pars_fragment);

// ---- Board -------------------------------------------------------------------------------

// scratch points for placing labels, which happens every frame
const LABEL_BASE = new THREE.Vector3();
const LABEL_AT = new THREE.Vector3();
/** How high over their hexes the tags of the figures are held, in units. */
const DRAGON_TAG_HEIGHT = 2.3;
const DWARF_TAG_HEIGHT = DWARF_HEIGHT + 0.25;
/** The way over the ground that goes right on the screen. */
const TO_THE_RIGHT = { x: 1, z: 0 };

/** WebGL implementations that run on the processor: Chrome's, Mesa's and Windows'. They draw this board at a few frames a second. */
const EMULATED_GPU = /swiftshader|llvmpipe|softpipe|basic render/i;

/**
 * The first power preference this browser gives a WebGL 2 context on a graphics card for, or
 * null for none. Some devices refuse the fast GPU but still offer another one. With
 * `allowEmulated`, WebGL that runs on the processor counts too.
 */
function usablePowerPreference(allowEmulated) {
    for (const powerPreference of ["high-performance", "default"]) {
        const gl = document.createElement("canvas").getContext("webgl2", { powerPreference });
        if (!gl) continue;
        const info = gl.getExtension("WEBGL_debug_renderer_info");
        const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
        // browsers allow few contexts at a time: give this one back
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        return allowEmulated || !EMULATED_GPU.test(name) ? powerPreference : null;
    }
    return null;
}

/**
 * Creates the board inside `stage` and resolves once the models are loaded. Rejects before it
 * loads anything when the browser has no WebGL 2 on a graphics card; the flat board
 * (board2d.js) takes over then.
 *
 * @param {HTMLElement} stage element to fill; the board adds a canvas and a label layer to it
 * @param {object} options
 * @param {{name: string, letter: string, colour: string}[]} options.dwarves
 * @param {() => void} [options.onArt] called once every card picture is baked
 * @param {(name: string, volume: number) => void} [options.onCue] called when a sound should play: a blow landing, a roar, a stomp
 * @param {() => void} [options.onResult] called when the last scene of a game is over, or the board shows a game that is over already
 * @param {(panned: boolean) => void} [options.onPan] called when the player slides the view off the board's centre, and when it is back
 * @param {(loaded: number, total: number) => void} [options.onModel] called after each loaded model
 * @param {() => Promise<void>} [options.beforeBuild] awaited between loading the models and building the board
 * @param {boolean} [options.allowEmulated] whether WebGL that runs on the processor will do
 */
export async function create(stage, options) {
    markStart("lobby built");
    const powerPreference = usablePowerPreference(options.allowEmulated);
    if (!powerPreference) throw new Error("no WebGL 2 on a graphics card");
    markStart("graphics card checked");
    const m = await loadModels(options.onModel);
    markStart("models loaded");
    await options.beforeBuild?.();
    markStart("last step painted");
    return new Board(stage, { ...options, powerPreference }, m);
}

/**
 * Bloom at half the board's resolution. The library's own resolutionScale does nothing with
 * mipmapBlur: its first pass, which picks out the bright pixels, covered the whole screen.
 */
class HalfBloom extends BloomEffect {
    setSize(width, height) {
        super.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    }
}

class Board {
    constructor(stage, options, m) {
        this.stage = stage;
        this.options = options;
        this.lastFrame = this.lastTick = performance.now();
        this.time = 0;
        this.view = null;
        this.scenes = createScenes(this, options.onResult);
        this.pacer = new Pacer();
        this.lastIdle = 0;
        // where the last fit put the camera; a camera found elsewhere is the player's
        this.fittedAt = null;
        // whether the view is sliding back to the board's centre, and whether it is away from it
        this.recentring = false;
        this.panned = false;

        // antialiasing and tone mapping happen in the post-processing passes
        this.renderer = new THREE.WebGLRenderer({
            antialias: false,
            alpha: false,
            stencil: false,
            powerPreference: options.powerPreference,
        });
        this.resolution = new Resolution(window.devicePixelRatio);
        this.renderer.setPixelRatio(this.resolution.ratio);
        this.renderer.toneMapping = THREE.NoToneMapping;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        this.canvas = this.renderer.domElement;
        this.canvas.className = "board3d";
        stage.appendChild(this.canvas);
        this.labels = document.createElement("div");
        this.labels.className = "board3d-labels";
        stage.appendChild(this.labels);
        this.tapAnswer = new TapAnswer(this.labels);

        this.scene = new THREE.Scene();
        // or three.js would work out the place of everything in it anew for each picture, moved or not
        this.scene.matrixAutoUpdate = false;
        this.camera = new THREE.PerspectiveCamera(32, 1, 0.5, 200);
        this.raycaster = new THREE.Raycaster();
        this.obstacles = [];
        markStart("renderer");
        this.addControls();
        this.addLights();
        this.addWind();
        this.addSky();
        markStart("light and sky");
        this.addValley(m);
        this.addBoardHexes();
        markStart("valley and hexes");
        this.bases = new Bases();
        this.addDragon(m);
        // just outside his base
        this.dragon.ring = targetRing(0.83, 0.93, AIMED_AT);
        this.dragon.figure.add(this.dragon.ring);
        this.addDwarves(m);
        this.scene.add(this.bases);
        markStart("figures");
        this.addWeather();
        this.fire = new FireJet();
        this.scene.add(this.fire.mesh);
        this.bolts = [];
        this.addEffects();
        this.setTheme(true);
        markStart("weather and effects");
        // the lobby pictures now; the card pictures one per frame afterwards (see bakeCardArt)
        this.art = {};
        const shots = this.artShots(m);
        for (let i = 0; i < 2; i++) {
            const [kind, url] = shots.next().value;
            this.art[kind] = url;
        }
        this.bakeCardArt(shots);
        markStart("lobby pictures");
        this.addPostprocessing();
        this.precompile();
        markStart("shaders requested");
        // only the valley casts sun shadows, and it never moves: draw the shadow map once.
        // The figures stand on their own contact shadows instead.
        this.renderer.shadowMap.autoUpdate = false;
        this.renderer.shadowMap.needsUpdate = true;

        this.resize();
        this.loop = this.loop.bind(this);
        this.setActive(true);
        // asked for after the loop's own, so it comes when that has drawn
        requestAnimationFrame(() => markStart("first frame"));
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
            // the last picture stays behind the lobby: not one in the middle of a flash
            if (this.weather.uniforms.lightning.value.z) {
                this.weather.lightning.hush();
                this.animateWeather(0);
                this.animateLight();
                this.composer.render(0);
            }
            // the game is closed: nothing of it plays out later
            this.resetEnding();
            return;
        }
        this.lastFrame = this.lastTick = performance.now();
        this.cameraChanged = true;
        this.renderer.setAnimationLoop(this.loop);
    }

    /** Bloom makes fire and eyes glow, and a vignette pulls the eye to the board. */
    addPostprocessing() {
        const composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType });
        composer.addPass(new RenderPass(this.scene, this.camera));
        // FXAA smooths edges at about a third of SMAA's cost on integrated graphics. It comes
        // first in the one pass that does all effects: a pass of its own would write and read
        // the whole screen once more, which cost a 120 Hz laptop screen a sixth of its frame.
        this.fxaa = new FXAAEffect();
        composer.addPass(
            new EffectPass(
                this.camera,
                this.fxaa,
                new HalfBloom({ intensity: 0.8, luminanceThreshold: 0.75, luminanceSmoothing: 0.25, mipmapBlur: true, levels: 4 }),
                new VignetteEffect({ offset: 0.32, darkness: 0.6 }),
                new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
            ),
        );
        this.composer = composer;
        this.useFxaa();
    }

    /**
     * Compiles the shaders of everything the board may show later, hidden things included (a
     * target ring, a see-through dwarf, the net, sparks and dust). Otherwise each would stall
     * the frame it first appears in while the GPU compiles its shader.
     */
    precompile() {
        // the scene renders into the composer's buffer, which picks the shader variants
        const target = this.renderer.getRenderTarget();
        this.renderer.setRenderTarget(this.composer.inputBuffer);
        const compiled = this.renderer.compileAsync(this.scene, this.camera);
        this.renderer.setRenderTarget(target);
        // A shader's first use asks the GPU for its inputs and waits for the answer, behind
        // everything the frame has drawn so far. Asked now, the wait delays no frame of play.
        compiled.then(() => {
            for (const program of this.renderer.info.programs) {
                program.getUniforms();
                program.getAttributes();
            }
            markStart("shaders compiled");
        });
    }

    /** FXAA costs about a fifth of a frame; at 1.75 device pixels per CSS pixel and above the edges are fine enough without it. */
    useFxaa() {
        const blend = this.renderer.getPixelRatio() < 1.75 ? BlendFunction.SRC : BlendFunction.SKIP;
        // each change rebuilds the effects' shader
        if (this.fxaa.blendMode.blendFunction !== blend) this.fxaa.blendMode.blendFunction = blend;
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

    makeLabel(kind, info) {
        return makeLabel(this.labels, kind, info);
    }

    /** Lowers or raises the board's resolution with the frame rate (see board/resolution.js). */
    adjustResolution(ms, capped) {
        // frames are judged at the resolution they were drawn at
        if (!this.nextRatio) this.nextRatio = this.resolution.sample(ms, capped);
        // a change remakes the post-processing buffers, which holds up a frame: it waits
        // until the player stops turning or zooming the camera
        if (!this.nextRatio || this.cameraMoving || this.zoomGoal !== null) return;
        this.renderer.setPixelRatio(this.nextRatio);
        this.nextRatio = null;
        this.resize();
        this.useFxaa();
    }

    resize() {
        const w = this.stage.clientWidth;
        const h = this.stage.clientHeight;
        // kept for every frame and pointer move: reading the sizes there would make the
        // browser lay out the page each time the interface has changed
        this.width = w;
        this.height = h;
        // the canvas fills the stage
        this.rect = this.stage.getBoundingClientRect();
        if (!w || !h) return;
        this.renderer.setSize(w, h, false);
        if (this.composer) this.composer.setSize(w, h, false);
        this.canvas.style.width = w + "px";
        this.canvas.style.height = h + "px";
        // a new size clears the canvas: the next refresh must draw
        this.cameraChanged = true;
        this.fitCamera();
    }

    /**
     * Shows a game state.
     *
     * @param {{dragon: {pos: number[], netted: boolean, left: number, wounds: number[]} | null,
     *          dwarves: {pos: number[] | null, hp: number, alive: boolean}[],
     *          targetHexes: number[][], targetDwarves: number[], pickedDwarves?: number[],
     *          reachHexes?: number[][], reachDwarves?: number[],
     *          aimedHexes?: number[][], dragonRing?: "target" | "still" | null,
     *          threats?: {target: number, dmg: number, blocked: boolean}[],
     *          hover: number[] | null, tide?: number, progress?: number,
     *          attack?: {k: string, by: number[], targets: number[], dir?: number} | null, over?: boolean, placing?: boolean, snap?: boolean}} view
     *   attack: the one that waits for its answer (as the rules' "attack" effect; `dir` for fire)
     *   over: whether the game is over
     *   placing: whether the dwarves are still being placed: they stand wherever the player tries them
     *   snap: whether this is another game than before
     *   dragon: `left` is how many more wounds it can take, `wounds` how many it has in each of the AREAS
     *   pickedDwarves: dwarves already picked for the play (Rally, or who is about to move); their hexes glow steadily
     *   instead of the pulsing ring that marks a dwarf you can pick
     *   reachHexes, reachDwarves: what a hovered card could reach, or a picked one with either of its options, lit faintly and steadily
     *   aimedHexes: the hexes that go with the one under the pointer: the line of a fire
     *   dragonRing: whether the play is aimed at the dragon: "target" if a tap on it does something, "still" if not.
     *   It has the blue of a target hex, since a golden ring marks a dwarf to tap
     *   threats: the hits of an attack waiting for an answer (target -1 is the dragon), shown
     *   over the figures they would land on
     *   tide, progress: who is winning and how far the game has come (see board/tide.js), which the
     *   world around the board shows
     */
    update(view) {
        this.scenes.show(view);
    }

    /**
     * Plays a move: its effects `fx`, and the side it wins the game for (`winner`), if any, and why. The
     * update() with the view after it comes next. `onStart(true)` runs when its scene starts; the true says
     * that the board plays the sounds of the blows itself, as they land (see cue).
     */
    play(fx, winner, reason, onStart) {
        this.scenes.play({ fx: fx || [], winner, reason, onStart });
    }

    /** Whether the moves so far have played out. A dragon that waits for the answer to its attack counts as done. */
    hasPlayedOut() {
        return this.scenes.hasPlayedOut;
    }

    /** Whether figure `who` is on its way, striking, reeling or down in the mud. */
    isMoving(who) {
        if (who === DRAGON) return !!this.dragon.move;
        const { move, knock, shake, lunge, duck } = this.dwarves[who];
        return !!(move || knock || shake || lunge || duck);
    }

    /** Shows figure `who` as it is in `cast` (see ui/scenes.js), at once. */
    stand(who, cast) {
        if (who === DRAGON) this.standDragon(cast);
        else this.standDwarf(who, cast.dwarves[who]);
    }

    /** What shows at once, whatever still plays: the hexes, the rings and tags, and how the game stands. */
    mark(view) {
        // a game can open before its moves are there: then the world has nothing to turn from
        this.followGame(view.tide, view.progress, view.snap || !this.view?.dragon || !view.dragon);
        const picked = view.pickedDwarves || [];
        const reachDwarves = view.reachDwarves || [];
        const threats = view.threats || [];
        const hover = new Set([view.hover, ...(view.aimedHexes || [])].map(String));
        this.view = view;
        const D = this.dragon;
        if (view.dragon) fillLabel(D.label, { text: String(view.dragon.left), title: view.dragon.left + " wounds until the dragon falls", threats: threats.filter((t) => t.target === DRAGON) });
        setHidden(D.label, !view.dragon);
        D.ring.visible = !!view.dragonRing;
        D.ringFaint = view.dragonRing === "still";
        this.hasLookedAround = false;

        view.dwarves.forEach((v, i) => {
            const d = this.dwarves[i];
            // a dead dwarf lies without his name and health over him
            setHidden(d.label, !v.pos || !v.alive);
            this.showPreview(i, v.pos && v.preview);
            if (!v.pos) return;
            this.setGhost(d, !!v.ghost);
            const info = this.options.dwarves[i];
            fillLabel(d.label, { letter: info.letter, text: String(v.hp), title: info.name + ": " + v.hp + " health", threats: threats.filter((t) => t.target === i) });
            const target = view.targetDwarves.includes(i) && !picked.includes(i);
            d.ring.visible = target || reachDwarves.includes(i);
            d.ringFaint = !target;
            // over the glow of a hex under the pointer
            d.ringFull = hover.has(String(v.pos));
        });

        const lit = new Set(view.targetHexes.map((h) => h[0] + "," + h[1]));
        const reach = new Set((view.reachHexes || []).map((h) => h[0] + "," + h[1]));
        const pickedHexes = new Set(picked.map((i) => view.dwarves[i].pos).filter(Boolean).map((p) => p[0] + "," + p[1]));
        for (const [key, tile] of this.tiles) {
            tile.target = lit.has(key);
            tile.reach = reach.has(key);
            tile.picked = pickedHexes.has(key);
            tile.hover = hover.has(key);
        }
    }

    /** Answers a tap on `hex` ([q, r]) that does nothing: `tag` over it says why, and if it `isWrong` the hex turns red. Null takes the last answer away. */
    answer(hex, tag, isWrong) {
        this.hexes.material.uniforms.wrongs.value.fill(0);
        if (!hex) return this.tapAnswer.clear();
        this.tapAnswer.show(hex, hexCentre(...hex), tag, isWrong, tagHeightOn(this.view, hex, DRAGON_TAG_HEIGHT, DWARF_TAG_HEIGHT));
        this.placeAnswer();
    }

    /** Forgets the game, so the next update() shows its game as it stands. */
    resetEnding() {
        this.answer(null);
        this.view = null;
        this.scenes.reset();
    }

    /** Drops everything that moves, flies or shows for a moment: poses, bursts, what the board was about to do. */
    reset() {
        this.clearEffects();
        this.shake = null;
        this.fire.stop();
        for (const b of this.bolts) this.scene.remove(b.holder);
        this.bolts = [];
        this.resetDragon();
        this.resetDwarves();
    }

    /** Runs `fn` after `seconds` of the board's clock, which stops while the board does. A jump to another position drops whatever is still due. */
    later(seconds, fn) {
        this.scenes.later(seconds, fn);
    }

    /**
     * Whether anything moves beyond idle motion (breathing, wind, pulsing hexes): those draw
     * at the screen's full rate (see board/pacing.js).
     */
    isAnimating() {
        return this.scenes.isBusy || this.tapAnswer.glow > 0 || !!this.shake || this.particles.count > 0 || this.bolts.length > 0 || this.fire.t >= 0 || this.isDragonAnimating() || this.areDwarvesAnimating();
    }

    /** One screen refresh: moves the camera, then draws a frame unless only idle motion shows and it can wait. */
    loop(now) {
        const gap = Math.max(0, now - this.lastTick);
        this.lastTick = now;
        this.pacer.sample(gap);
        if (!this.width) return;
        // the camera is stepped at every refresh, so input shows on the very next one
        const cameraStep = Math.min(gap / 1000, 0.1);
        const zoomed = this.stepZoom(cameraStep);
        const recentred = this.stepRecentre(cameraStep);
        this.controls.update();
        const moved = this.cameraChanged || zoomed || recentred;
        const full = moved || this.cameraMoving || this.isAnimating();
        if (!full && this.pacer.waits(now - this.lastFrame)) return;
        this.cameraChanged = false;
        // card pictures bake between the first frames: only the frames after them show the board's own cost
        if (this.artDone) this.adjustResolution(gap, !full && this.pacer.divisor > 1);
        if (moved) {
            this.limitPan();
            this.reportPan();
            this.keepCameraClear();
            this.fitFog();
        }
        const dt = THREE.MathUtils.clamp((now - this.lastFrame) / 1000, 0, 0.1);
        this.lastFrame = now;
        // idle figures keep to the idle rate even in frames drawn for the camera or another figure
        const idleDue = !this.pacer.waits(now - this.lastIdle);
        if (idleDue) this.lastIdle = now;
        // the figures hurry while a move waits for them; the hexes and the weather do not
        this.scenes.advance(dt, (seconds) => this.playOn(seconds, idleDue));
        this.animateHexes(dt);
        // the light follows how the weather shows the game
        this.animateWeather(dt);
        this.animateLight();
        this.animateParticles(dt);
        const shake = this.stepShake(dt);
        if (shake) this.camera.position.add(shake);
        this.composer.render(dt);
        this.placeLabels();
        if (shake) this.camera.position.sub(shake);
    }

    /** Moves the board's clock on by `dt` seconds, and with it all that the figures do. */
    playOn(dt, idleDue) {
        this.time += dt;
        this.scenes.run();
        const dragonStep = figureStep(this.dragon, this.isDragonAnimating(), idleDue, dt);
        if (dragonStep) this.animateDragon(dragonStep);
        this.animateDwarves(dt, idleDue);
        this.fire.tick(dt);
        this.animateBolts(dt);
    }

    /** Notes who stands beside whom, for the tags, once the figures have got there. */
    lookAround() {
        const { view, dragon, dwarves } = this;
        if (this.hasLookedAround || !view || !this.scenes.hasPlayedOut) return;
        this.hasLookedAround = true;
        noteNeighbours([{ label: dragon.label, hex: view.dragon?.pos }, ...view.dwarves.map((v, i) => ({ label: dwarves[i].label, hex: v.alive ? v.pos : null }))]);
    }

    placeLabels() {
        this.lookAround();
        this.placeLabel(this.dragon.label, this.dragon.figure.position, DRAGON_TAG_HEIGHT);
        for (const p of this.pops) this.placeLabel(p.el, p.figure.position, p.height, true);
        for (const d of this.dwarves) this.placeLabel(d.label, d.figure.position, DWARF_TAG_HEIGHT);
        if (this.hint && this.hint.at) this.placeLabel(this.hint.el, this.hint.at, DWARF_HEIGHT + 0.75, true);
        if (this.tapAnswer.el) this.placeAnswer();
    }

    /** Holds the answer to a tap at its hex. */
    placeAnswer() {
        const { tapAnswer, camera, width, height } = this;
        const downAt = (up) => {
            const at = LABEL_AT.copy(tapAnswer.at);
            at.y += up;
            return ((1 - at.project(camera).y) / 2) * height;
        };
        const foot = downAt(0);
        const x = ((LABEL_AT.x + 1) / 2) * width;
        tapAnswer.place({ x, foot, rise: foot - downAt(OVER_HEX), tagRise: foot - downAt(tapAnswer.tagHeight) }, this.areas);
    }

    /**
     * Puts a label straight above its figure on screen: across from the figure's base (at
     * `position`), up at `height`. Seen from above at an angle, the point `height` above the
     * base drifts outward from the screen's centre, the more the higher it is.
     */
    placeLabel(label, position, height, staysOver = false) {
        if (label.hidden) return;
        const base = LABEL_BASE.copy(position).project(this.camera);
        const at = LABEL_AT.copy(position);
        at.y += height;
        at.project(this.camera);
        const down = (y) => ((1 - y) / 2) * this.height;
        const x = ((base.x + 1) / 2) * this.width;
        // the camera never tips over to a side, so its own right is level
        const { elements } = this.camera.matrixWorld;
        TO_THE_RIGHT.x = elements[0];
        TO_THE_RIGHT.z = elements[2];
        const transform = tagTransform(label, { x, y: down(at.y), foot: down(base.y), top: this.areas.board.top, middle: this.width / 2, staysOver, right: TO_THE_RIGHT });
        // a still camera and figure leave the label where it is, and the page unstyled
        if (label.placedAt === transform) return;
        label.placedAt = transform;
        label.style.transform = transform;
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
        setHidden(this.hint.el, !at);
        if (at && this.hint.el.textContent !== text) this.hint.el.textContent = text;
    }
}

// The Board methods are split by topic into the board/ modules and copied onto the class.
Object.assign(Board.prototype, cameraMethods, lightMethods, weatherMethods, valleyMethods, hexMethods, playMethods, cardArtMethods, dragonMethods, dwarfMethods, effectMethods);
