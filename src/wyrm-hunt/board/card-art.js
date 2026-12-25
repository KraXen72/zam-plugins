// Board methods that render the 3D card art (mixed into Board.prototype by board3d.js).

import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { DWARF_IDLE, boundsOf, buildDwarf, mouthTip } from "./models.js";
import { fireTexture } from "./fire.js";
import { CARD_SKIES, FIRE, MOODS, SKYLIGHT, SUN } from "./palette.js";
import { markStart } from "./start-marks.js";
import { noWounds } from "./wounds.js";

/** How bright the light on the figures is: dark steel and deep red have to stand out on a card the size of a thumb. */
const DWARF_LIGHT = 1.4;
const DRAGON_LIGHT = 1.65;
/** How bright the light on the place behind them is. */
const BACKDROP_LIGHT = 0.28;

/** How much ground a side's picture shows below its figures, next to their height. */
const SIDE_FOOT = 0.3;

/** Draws the scene with its lights `strength` times as bright, except the glow of fire. */
function renderLit(r, scene, cam, strength) {
    const lights = scene.children.filter((o) => o.isLight && !o.isPointLight);
    for (const light of lights) light.intensity *= strength;
    r.render(scene, cam);
    for (const light of lights) light.intensity /= strength;
}

export const cardArtMethods = {
    /** Bakes the remaining pictures one at a time between frames, then tells the game. */
    bakeCardArt(shots) {
        const step = () => {
            const next = shots.next();
            if (next.done) {
                this.artDone = true;
                markStart("card pictures");
                if (this.options.onArt) this.options.onArt();
                return;
            }
            this.art[next.value[0]] = next.value[1];
            setTimeout(step, 20);
        };
        setTimeout(step, 50);
    },

    /** The baked picture for a card option or a side ("side0", "side1"), as a data URL. */
    cardArt(kind) {
        return this.art[kind] || null;
    },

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
        scene.add(new THREE.HemisphereLight(MOODS.light.sky, MOODS.light.ground, 1.5));
        const key = new THREE.DirectionalLight(SUN, 2.8);
        key.position.set(-3, 5, 5);
        const rim = new THREE.DirectionalLight(SKYLIGHT, 2.4);
        rim.position.set(4, 3, -5);
        // the glow of the dragon's fire: dark in every picture without flames
        const glow = new THREE.PointLight(FIRE, 0, 4);
        scene.add(key, rim, glow);
        const cam = new THREE.PerspectiveCamera(28, 1, 0.05, 100);
        const clips = {};
        for (const c of m.clips) clips[c.name] = c;

        const dwarf = (i, clip, t, x = 0, yaw = 0) => {
            const { root } = buildDwarf(m, i);
            const mixer = new THREE.AnimationMixer(root);
            mixer.clipAction(clips[clip]).play();
            mixer.setTime(t * clips[clip].duration);
            root.position.x = x;
            root.rotation.y = yaw;
            return root;
        };
        /** The dragon at `t` seconds into its baked clip `clip`, so the cards show the stance and poses of the game. */
        const dragon = (clip, t) => {
            const o = cloneSkinned(this.dragon.model);
            o.position.set(0, 0, 0);
            o.rotation.set(0, 0, 0);
            const mixer = new THREE.AnimationMixer(o);
            mixer.clipAction(this.dragon.actions[clip].getClip()).play();
            mixer.setTime(t);
            return o;
        };
        /** A cone of flame from the mouth at `from`, forward (+Z) and down towards the ground: white-hot at the mouth, redder and wider further out. */
        const flames = (from) => {
            const points = [];
            const colours = [];
            const colour = new THREE.Color();
            for (let i = 0; i < 260; i++) {
                const t = Math.sqrt(Math.random());
                points.push(from.x + (Math.random() - 0.5) * t * 0.8, from.y - t * from.y * 0.8 + (Math.random() - 0.5) * t * 0.35, from.z + 0.05 + t * 1.8);
                colour.setRGB(1, 1 - 0.55 * t, 0.75 - 0.7 * Math.min(1, t * 1.6));
                colours.push(colour.r, colour.g, colour.b);
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
            geo.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
            const material = new THREE.PointsMaterial({ map: fireTexture(), size: 0.75, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
            // the flames light the ground under them and the dragon behind them
            glow.position.set(from.x, from.y * 0.5 + 0.35, from.z + 1.1);
            glow.intensity = 14;
            return new THREE.Points(geo, material);
        };
        const breathing = () => {
            const d = dragon("breathe", 1.0);
            d.updateMatrixWorld(true);
            const bones = { Head001: d.getObjectByName("Head001"), Jaw002: d.getObjectByName("Jaw002") };
            return [d, flames(mouthTip(bones))];
        };
        const net = () => {
            const n = this.makeNet();
            n.visible = true;
            // flying open beside the Netter, its mesh turned towards the viewer
            n.scale.setScalar(0.21);
            n.position.set(0.55, 0.42, 0.08);
            n.rotation.set(1.15, 0, -0.35);
            return n;
        };

        // each shot: what to show, where the camera looks from, and { air: true } for a figure
        // high above the ground or { close: true } for a close-up of the jaws. A card shows the
        // picture of its first option, so each picture must also suit the options it shares
        // cards with. The dwarves' poses follow the original cards: an axe raised overhead, a
        // crossbow aimed, a dwarf crouched behind his shield.
        const shots = {
            side0: [() => [dragon("roar", 1.5)], [0.55, 0.25, 1]],
            side1: [() => [dwarf(0, DWARF_IDLE[0], 0.2, -0.57, 0.25), dwarf(1, "Idle", 0.5, 0, 0), dwarf(2, "Idle", 0.7, 0.57, -0.25)], [0.15, 0.15, 1]],
            move: [() => [dragon("land", 0.3)], [1, 0.3, 0.6]],
            flight: [() => [dragon("fly", 0.1)], [0.45, -0.05, 1], { air: true }],
            // seen from above the head, so its eye shows open
            bite: [() => [dragon("bite", 0.55)], [1, 0.45, 0.6], { close: true }],
            fire: [breathing, [1, 0.25, 0.7]],
            guard: [() => [dragon("guard", 0.6)], [0.35, 0.2, 1]],
            // Step shares its cards with Shield and Strike: the Warden, with shield and axe, steps forward
            step: [() => [dwarf(1, "Walking_A", 0.3)], [0.6, 0.25, 1]],
            march: [() => [dwarf(1, "Walking_A", 0.1, -0.6), dwarf(0, "Walking_A", 0.5, 0), dwarf(2, "Walking_A", 0.8, 0.6)], [0.5, 0.2, 1]],
            strike: [() => [dwarf(1, "1H_Melee_Attack_Chop", 0.28)], [0.6, -0.05, 1]],
            rally: [() => [dwarf(1, "1H_Melee_Attack_Chop", 0.4, -0.4, 0.3), dwarf(2, "Dualwield_Melee_Attack_Slice", 0.38, 0.4, -0.3)], [0.3, 0.2, 1]],
            crossbow: [() => [dwarf(0, "2H_Ranged_Aiming", 0.5)], [0.45, 0.1, 1]],
            net: [() => [dwarf(2, "Throw", 0.45), net()], [0.6, 0.25, 1]],
            shield: [() => [dwarf(1, "Block", 0.5)], [0.2, 0.05, 1]],
        };
        // a side fills half the lobby (all of its width on a phone); cards show at up to ~280 device pixels wide
        const dpr = window.devicePixelRatio || 1;
        const portrait = window.innerWidth < window.innerHeight;
        const sideW = Math.min(1200, Math.max(480, Math.ceil(window.innerWidth * dpr * (portrait ? 1 : 0.5))));
        try {
            for (const [kind, [build, dir, extra]] of Object.entries(shots)) {
                glow.intensity = 0;
                yield [kind, this.bakeShot(r, scene, cam, m, kind, { build, dir, ...extra }, sideW)];
            }
        } finally {
            r.dispose();
            r.forceContextLoss();
        }
    },

    /**
     * Renders one picture: the figures alone for their outline, then over a backdrop.
     * Card pictures are framed on that outline, so wings, heads and weapons stay in the
     * picture; `air` keeps the ground far below.
     */
    bakeShot(r, scene, cam, m, kind, { build, dir, air = false, close = false }, sideW) {
        this.calmWorld();
        // a game may be open already while the pictures bake: they show the dragon without its wounds all the same
        const { wounds } = this.dragon;
        const shown = wounds.value;
        wounds.value = noWounds().value;
        const side = kind.startsWith("side");
        // cards show the picture a little wider than tall (from about 1.1:1 in the hand to 1.35:1 enlarged)
        const w = side ? sideW : 480;
        const h = side ? Math.round(sideW * 1.25) : 384;
        const px = side ? w / 480 : w / 320; // outline width, scaled from the old bake sizes
        r.setSize(w, h, false);
        cam.aspect = w / h;
        const group = new THREE.Group();
        group.add(...build());
        scene.add(group);
        group.updateMatrixWorld(true);
        const dragonSide = kind === "side0" || ["move", "flight", "bite", "fire", "guard"].includes(kind);
        // the dragon's bones reach all through it, a dwarf's stop at his neck and know nothing of his helmet
        const box = dragonSide ? boundsOf(group) : new THREE.Box3().setFromObject(group, true);
        // in the lobby the text covers the foot of a side's picture: its figures stand higher in it
        const ground = box.min.y;
        if (side) box.min.y -= (box.max.y - box.min.y) * SIDE_FOOT;
        else if (dragonSide) box.max.y += (box.max.y - box.min.y) * 0.06;
        const centre = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const span = Math.max(size.y, size.x / cam.aspect, size.z * 0.6);
        // a card starts well back so nothing is cut off, then closes in on the outline
        const dist = (span / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) * (side ? 1.12 : 1.8);
        cam.position.copy(centre).addScaledVector(new THREE.Vector3(...dir).normalize(), dist);
        cam.lookAt(centre);
        cam.updateProjectionMatrix();
        if (close) closeOnMouth(group, cam);
        else if (!side) fitToOutline(r, scene, cam, centre, w, h);
        // first the figures alone, to outline them; then the backdrop behind them
        renderLit(r, scene, cam, dragonSide ? DRAGON_LIGHT : DWARF_LIGHT);
        const figures = document.createElement("canvas");
        figures.width = w;
        figures.height = h;
        figures.getContext("2d").drawImage(r.domElement, 0, 0);
        scene.remove(group);
        const backdrop = this.artBackdrop(box, ground, cam, dragonSide, air);
        scene.add(backdrop);
        // the camera may stand behind the cliffs or a rock on its own side of the valley: look past them
        const { near } = cam;
        cam.near = cam.position.distanceTo(centre) * 0.45;
        cam.updateProjectionMatrix();
        scene.background = backdrop.userData.sky;
        // the figures already have their picture: only what stands behind them gets darker
        renderLit(r, scene, cam, BACKDROP_LIGHT);
        cam.near = near;
        wounds.value = shown;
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
    },

    /** The board's own valley, with its floor at the height `ground`, and a coloured sky behind a card's figures, which fill `box`. */
    artBackdrop(box, ground, cam, dragonSide, air) {
        const group = this.copyValley();
        const size = box.getSize(new THREE.Vector3());
        // a flying figure soars well above the valley floor
        group.position.y = air ? ground - Math.max(size.x, size.z) * 1.4 : ground;
        // whichever way the camera looks, the highest cliffs stand behind the figures, and it stands in the
        // valley itself: for a wide picture the figures step back towards the cliffs
        const away = box.getCenter(new THREE.Vector3()).sub(cam.position).setY(0);
        const back = air ? 0 : THREE.MathUtils.clamp(away.length() - 5, 0, 2.2);
        group.position.addScaledVector(away.normalize(), -back);
        group.rotation.y = Math.atan2(-away.x, -away.z);
        const c = document.createElement("canvas");
        c.width = 4;
        c.height = 128;
        const g = c.getContext("2d");
        const grad = g.createLinearGradient(0, 0, 0, 128);
        CARD_SKIES[dragonSide ? "dragon" : "dwarves"].forEach((colour, i) => grad.addColorStop([0, 0.55, 1][i], colour));
        g.fillStyle = grad;
        g.fillRect(0, 0, 4, 128);
        const sky = new THREE.CanvasTexture(c);
        sky.colorSpace = THREE.SRGBColorSpace;
        group.userData.sky = sky;
        return group;
    },
};

/** Frames the head and jaws of the dragon in `group` from the camera's current side, for a close-up. */
function closeOnMouth(group, cam) {
    const head = group.getObjectByName("Head001");
    const jaw = group.getObjectByName("Jaw002");
    const mouth = mouthTip({ Head001: head, Jaw002: jaw });
    const neck = group.getObjectByName("Spine009").getWorldPosition(new THREE.Vector3());
    // centred a little behind the mouth, so the whole head and the top of the neck show
    const centre = mouth.clone().lerp(neck, 0.2);
    const back = cam.position.clone().sub(centre).normalize();
    const span = mouth.distanceTo(neck) * 2.5;
    cam.position.copy(centre).addScaledVector(back, span / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)));
    cam.lookAt(centre);
    cam.updateMatrixWorld(true);
}

/**
 * Frames the figures on their rendered outline: pans so the outline sits in the middle and
 * moves the camera in or out so it fills the picture inside the margins. Bone-based bounds
 * miss wings, heads and weapons; the outline does not. Two passes correct for perspective.
 * The margins leave room for the window crop on cards (about 6% at the sides in the hand,
 * 4% at top and bottom on the enlarged card).
 */
function fitToOutline(r, scene, cam, centre, w, h) {
    const margin = { side: 0.15, top: 0.09, bottom: 0.1 };
    const halfTan = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    const forward = new THREE.Vector3();
    for (let pass = 0; pass < 2; pass++) {
        r.render(scene, cam);
        const box = outlineBounds(r.domElement, w, h);
        if (!box) return;

        // the outline in normalised device coordinates (-1 to 1, y up)
        const left = box.x0 * 2 - 1;
        const rightEdge = box.x1 * 2 - 1;
        const bottom = 1 - box.y1 * 2;
        const top = 1 - box.y0 * 2;
        const roomX = 2 - 2 * margin.side;
        const roomY = 2 - 2 * (margin.top + margin.bottom);
        const zoom = Math.max((rightEdge - left) / roomX, (top - bottom) / roomY);

        // pan so the outline's centre lands on the middle of the room left by the margins
        const dist = cam.position.distanceTo(centre);
        const halfH = dist * halfTan;
        const halfW = halfH * cam.aspect;
        const shiftX = ((left + rightEdge) / 2) * halfW;
        const shiftY = ((bottom + top) / 2 - (margin.bottom - margin.top)) * halfH;
        cam.matrixWorld.extractBasis(right, up, forward);
        const pan = right.multiplyScalar(shiftX).addScaledVector(up, shiftY);
        centre.add(pan);

        // then move along the view so the outline fills the room
        const back = cam.position.clone().add(pan).sub(centre).normalize();
        cam.position.copy(centre).addScaledVector(back, dist * zoom);
        cam.lookAt(centre);
        cam.updateMatrixWorld(true);
    }
}

/** The box around the opaque pixels of a render, as fractions of its size; null if empty. */
function outlineBounds(canvas, w, h) {
    // a small copy is enough to find the edges
    const sw = 120;
    const sh = Math.round((sw * h) / w);
    const probe = document.createElement("canvas");
    probe.width = sw;
    probe.height = sh;
    const g = probe.getContext("2d", { willReadFrequently: true });
    g.drawImage(canvas, 0, 0, sw, sh);
    const alpha = g.getImageData(0, 0, sw, sh).data;

    let x0 = sw;
    let y0 = sh;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
            if (alpha[(y * sw + x) * 4 + 3] < 16) continue;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
        }
    }
    if (x1 < 0) return null;
    return { x0: x0 / sw, y0: y0 / sh, x1: (x1 + 1) / sw, y1: (y1 + 1) / sh };
}
