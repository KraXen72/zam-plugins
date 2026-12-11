// Board methods that render the 3D card art (mixed into Board.prototype by board3d.js).

import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { DWARF_IDLE, DWARF_PARTS, addHorns, addNetRoll, tuckBeard, assembleDwarf, boundsOf } from "./models.js";
import { fireTexture } from "./fire.js";

export const cardArtMethods = {
    /** Bakes the remaining pictures one at a time between frames, then tells the game. */
    bakeCardArt(shots) {
        const step = () => {
            const next = shots.next();
            if (next.done) {
                this.artDone = true;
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
        scene.add(new THREE.HemisphereLight("#fff3dd", "#3a2a1a", 1.8));
        const key = new THREE.DirectionalLight("#ffd9a8", 3.2);
        key.position.set(-3, 5, 5);
        const rim = new THREE.DirectionalLight("#9fc4ff", 2);
        rim.position.set(4, 3, -5);
        scene.add(key, rim);
        const cam = new THREE.PerspectiveCamera(28, 1, 0.05, 100);
        const clips = {};
        for (const c of m.barbarian.animations) clips[c.name] = c;

        const dwarf = (i, clip, t, x = 0, yaw = 0) => {
            const { root, bones } = assembleDwarf(m, DWARF_PARTS[i]);
            if (i === 1) {
                addHorns(bones);
                tuckBeard(root.getObjectByName("Barbarian_Head"));
            }
            if (i === 2) addNetRoll(bones);
            const mixer = new THREE.AnimationMixer(root);
            mixer.clipAction(clips[clip]).play();
            mixer.setTime(t * clips[clip].duration);
            root.position.x = x;
            root.rotation.y = yaw;
            return root;
        };
        const dragon = (jaw, flap) => {
            const o = cloneSkinned(this.dragon.model);
            o.position.set(0, 0, 0);
            o.rotation.set(0, 0, 0);
            o.traverse((b) => {
                if (b.name === "Jaw001") b.rotateX(jaw);
                if (b.name === "ArmL") b.rotateZ(flap);
                if (b.name === "ArmR") b.rotateZ(-flap);
            });
            return o;
        };
        /** A cone of flame from the mouth at `from`, forward (+Z) and down towards the ground. */
        const flames = (from) => {
            const pts = [];
            for (let i = 0; i < 110; i++) {
                const t = Math.random();
                pts.push(from.x + (Math.random() - 0.5) * t * 0.9, from.y - t * from.y * 0.75 + (Math.random() - 0.5) * t * 0.4, from.z + 0.1 + t * 1.7);
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
            return new THREE.Points(geo, new THREE.PointsMaterial({ map: fireTexture(), size: 0.5, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        };
        const breathing = () => {
            const d = dragon(0.7, 0.15);
            d.updateMatrixWorld(true);
            const mouth = d.getObjectByName("Jaw001").getWorldPosition(new THREE.Vector3());
            return [d, flames(mouth)];
        };
        const net = () => {
            const n = this.makeNet();
            n.visible = true;
            n.scale.setScalar(0.45);
            n.position.set(0.55, 0.9, 0.6);
            n.rotation.set(0.6, 0, -0.5);
            return n;
        };

        // each shot: what to show, where the camera looks from, how tight the frame is, and
        // optionally a bone to centre on and { air: true } for a figure high above the ground.
        // The dwarves' poses follow the original cards: an axe raised overhead, a crossbow
        // aimed, a dwarf crouched behind his shield.
        const shots = {
            side0: [() => [dragon(0.45, 0.1)], [0.55, 0.25, 1], 0.95],
            side1: [() => [dwarf(0, DWARF_IDLE[0], 0.2, -1.5, 0.25), dwarf(1, "Idle", 0.5, 0, 0), dwarf(2, "Idle", 0.7, 1.5, -0.25)], [0.15, 0.15, 1], 1.0],
            move: [() => [dragon(0, 0)], [1, 0.35, 0.3], 1.05],
            flight: [() => [dragon(0.25, 0.45)], [0.45, -0.05, 1], 1.0, null, { air: true }],
            bite: [() => [dragon(0.85, 0.2)], [1, 0.25, 0.8], 0.6, "Jaw001"],
            fire: [breathing, [1, 0.3, 0.25], 1.0],
            guard: [() => [dragon(0, 0.5)], [0.35, 0.2, 1], 0.95],
            step: [() => [dwarf(0, "Walking_A", 0.3)], [0.6, 0.25, 1], 1.15],
            march: [() => [dwarf(1, "Walking_A", 0.1, -1.4), dwarf(0, "Walking_A", 0.5, 0), dwarf(2, "Walking_A", 0.8, 1.4)], [0.5, 0.2, 1], 1.0],
            strike: [() => [dwarf(1, "1H_Melee_Attack_Chop", 0.28)], [0.6, -0.05, 1], 0.9],
            rally: [() => [dwarf(1, "1H_Melee_Attack_Chop", 0.4, -0.9, 0.3), dwarf(2, "Dualwield_Melee_Attack_Chop", 0.45, 0.9, -0.3)], [0.3, 0.2, 1], 1.0],
            crossbow: [() => [dwarf(0, "2H_Ranged_Aiming", 0.5)], [0.45, 0.1, 1], 1.1],
            net: [() => [dwarf(2, "Throw", 0.45), net()], [0.6, 0.25, 1], 1.1],
            shield: [() => [dwarf(1, "Block", 0.5)], [0.2, 0.05, 1], 0.85],
        };
        // a side fills half the lobby (all of its width on a phone); cards show at up to ~280 device pixels wide
        const dpr = window.devicePixelRatio || 1;
        const portrait = window.innerWidth < window.innerHeight;
        const sideW = Math.min(1200, Math.max(480, Math.ceil(window.innerWidth * dpr * (portrait ? 1 : 0.5))));
        try {
            for (const [kind, [build, dir, tight, look, extra]] of Object.entries(shots)) {
                yield [kind, this.bakeShot(r, scene, cam, m, kind, { build, dir, tight, look, air: !!(extra && extra.air) }, sideW)];
            }
        } finally {
            r.dispose();
            r.forceContextLoss();
        }
    },

    /**
     * Renders one picture: the figures alone for their outline, then over a backdrop.
     * `look` names a bone to centre a close-up on; `air` keeps the ground far below.
     */
    bakeShot(r, scene, cam, m, kind, { build, dir, tight, look, air }, sideW) {
        const side = kind.startsWith("side");
        const w = side ? sideW : 384;
        const h = side ? Math.round(sideW * 1.25) : 384;
        const px = side ? w / 480 : w / 256; // outline width, scaled from the old bake sizes
        r.setSize(w, h, false);
        cam.aspect = w / h;
        const group = new THREE.Group();
        group.add(...build());
        scene.add(group);
        group.updateMatrixWorld(true);
        const dragonSide = kind === "side0" || ["move", "flight", "bite", "fire", "guard"].includes(kind);
        const box = boundsOf(group);
        // the bounds come from the bones, which stop at the neck: leave room for the heads
        box.max.y += (box.max.y - box.min.y) * (dragonSide ? 0.06 : 0.4);
        const centre = look ? group.getObjectByName(look).getWorldPosition(new THREE.Vector3()) : box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const span = look ? 1.2 : Math.max(size.y, size.x / cam.aspect, size.z * 0.6);
        const dist = ((span / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) * tight) / (side ? 0.8 : 1);
        cam.position.copy(centre).addScaledVector(new THREE.Vector3(...dir).normalize(), dist);
        cam.lookAt(centre);
        cam.updateProjectionMatrix();
        // first the figures alone, to outline them; then the backdrop behind them
        r.render(scene, cam);
        const figures = document.createElement("canvas");
        figures.width = w;
        figures.height = h;
        figures.getContext("2d").drawImage(r.domElement, 0, 0);
        scene.remove(group);
        const backdrop = this.artBackdrop(m, box, cam, dragonSide, air);
        scene.add(backdrop);
        scene.background = backdrop.userData.sky;
        r.render(scene, cam);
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

    /** A ground tile, a mountain and a coloured sky behind a card's figures. */
    artBackdrop(m, box, cam, dragonSide, air) {
        const group = new THREE.Group();
        const size = box.getSize(new THREE.Vector3());
        const span = Math.max(size.x, size.z, size.y * 0.8);
        const centre = box.getCenter(new THREE.Vector3());
        // a flying figure soars well above the valley floor
        const floor = air ? box.min.y - span * 1.4 : box.min.y;
        const ground = m.pieces.hex_grass.clone();
        ground.scale.setScalar(span * (air ? 5 : 1.6));
        ground.position.set(centre.x, floor, centre.z);
        group.add(ground);
        // the mountain sits behind the figures, seen from the camera
        const away = centre.clone().sub(cam.position).setY(0).normalize();
        const mountain = m.pieces[dragonSide ? "mountain_B" : "mountain_A_grass_trees"].clone();
        mountain.scale.setScalar(span * 1.3);
        mountain.position.copy(centre).addScaledVector(away, span * 4.5).setY(floor - span * 0.35);
        group.add(mountain);
        const c = document.createElement("canvas");
        c.width = 4;
        c.height = 128;
        const g = c.getContext("2d");
        const grad = g.createLinearGradient(0, 0, 0, 128);
        if (dragonSide) {
            grad.addColorStop(0, "#2a0b07");
            grad.addColorStop(0.55, "#8a2a10");
            grad.addColorStop(1, "#e08a3a");
        } else {
            grad.addColorStop(0, "#0c1622");
            grad.addColorStop(0.55, "#2c4c62");
            grad.addColorStop(1, "#a7b9a0");
        }
        g.fillStyle = grad;
        g.fillRect(0, 0, 4, 128);
        const sky = new THREE.CanvasTexture(c);
        sky.colorSpace = THREE.SRGBColorSpace;
        group.userData.sky = sky;
        return group;
    },
};
