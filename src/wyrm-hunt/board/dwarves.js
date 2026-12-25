// Board methods for the dwarf miniatures: building, poses, animation, bolts and the
// victory celebration (mixed into Board.prototype by board3d.js).

import * as THREE from "three";
import { DWARF_IDLE, BOLT_LENGTH, DWARF_SHIELD, LOADED_BOLT, WORN_NET, boltMesh, buildDwarfFigure } from "./models.js";
import { AXIS_Y, SQRT3, angleBetween, yawTowards, smooth, steer, strideAt, strongestBone, hexCentre, aimBone, rotateWorld, turnAbout } from "./geometry.js";
import { lessMotion } from "../motion.js";
import { GROUND } from "./effects.js";
import { Crew, CrewShape, undraw } from "./crew.js";
import { figureStep, makePlaceable, makeRestable } from "./pacing.js";
import { Sway } from "./sway.js";
import { hurtOf } from "./wounds.js";
import { Blender } from "../anim/blend.js";
import { BITE_LIFT } from "../anim/dragon-clips.js";
import recorded from "../anim/clips.json";
import { fallClip, fallLands, fallSink, shootClip } from "../anim/dwarf-clips.js";
import { DWARF_BLOWS, DWARF_BODY, Reaction } from "../anim/reaction.js";
import { readClip } from "../anim/recording.js";
import { AT_EASE, DRAWS_BACK, Stance, guardStance, runStance, shovedStance, strikeStance } from "../anim/stance.js";
import { DWARF_STRIKES, boltStop, stepDown } from "../anim/strikes.js";

// how high his base stands: his feet rest on it; and how far from its middle its edge is
const BASE_TOP = 0.09;
const BASE_EDGE = 0.42;
// a dwarf runs from hex to hex in RUN_TIME seconds, gathering speed and slowing down over RUN_EASE
// of the way's time at either end; RUN_PACE is how fast his feet pass over the ground at the clip's own speed
const RUN_TIME = 0.8;
const RUN_EASE = 0.2;
const RUN_PACE = 2.35;
// he breathes more slowly than the idle clips do, and each dwarf a little differently
const IDLE_PACE = [0.62, 0.7, 0.66];
// he turns to face something in about TURN_TIME seconds; past TURN_STEPS radians he steps round
const TURN_TIME = 0.17;
const TURN_STEPS = 0.6;
// how far his head follows the dragon's (radians)
const GAZE_YAW = 0.8;
const GAZE_UP = 0.6;
const GAZE_DOWN = -0.25;
// scratch points for that, which happens in every frame, and where the dragon's head is in this one
const GAZE = new THREE.Vector3();
const HEAD = new THREE.Vector3();
const DRAGON_HEAD = new THREE.Vector3();
// striking, he leaps in LEAP_HEIGHT high, starting LEAP_START seconds in and landing just before the
// blow does; he hops back in HOP_TIME seconds, sooner off the dragon's guard than after a wound
const LEAP_START = 0.14;
const LEAP_HEIGHT = 0.2;
const HOP_TIME = 0.4;
const HOP_HEIGHT = 0.1;
// the pace his strike goes on at once it has landed: the weapon hardly moves until he hops back
const LANDED_PACE = 0.05;
// thrown back by a wound: THROWN_AIR seconds off his feet, landing in a crouch he holds for
// THROWN_CROUCH seconds before he steps back to his place in THROWN_BACK
const THROWN = 0.32;
const THROWN_AIR = 0.32;
const THROWN_CROUCH = 0.38;
const THROWN_BACK = 0.45;
export const THROWN_TIME = THROWN_AIR + THROWN_CROUCH + THROWN_BACK;
// shoved back behind his guard: he skids SHOVED on his heels, leaning into it, and steps up again
const SHOVED = 0.2;
const SHOVED_HOLD = 0.45;
const SHOVED_BACK = 0.4;
export const SHOVED_TIME = SHOVED_HOLD + SHOVED_BACK;
// a guard is up and down again within PARRY_TIME, besides the time it is held against fire
export const PARRY_TIME = 1;
// held in the dragon's jaws he swings this far to either side
const BITTEN_SWING = 0.12;
// celebrating, the dwarves stand this far from the point where they meet, which is at least
// CLEAR_OF_DRAGON from the middle of the fallen dragon and CLEAR_OF_DEAD from a dead dwarf's hex, so
// that nobody stands on them
const MEETING_RADIUS = 0.485;
const CLEAR_OF_DRAGON = 2.25;
const CLEAR_OF_DEAD = 1.3;
// their hands meet MEETING_HEIGHT up, each PALM short of the point itself; for that they lean in, by
// MEETING_LEAN[0] on their feet and MEETING_LEAN[1] in the back (radians), and stretch the arm
const MEETING_HEIGHT = 0.98;
const PALM = 0.045;
const MEETING_LEAN = [0.12, 0.3];
// a dwarf diving under fire is flat after DIVE_DOWN seconds, and takes DIVE_UP to stand again
export const DIVE_DOWN = 0.28;
export const DIVE_UP = 0.85;
// lying flat: a little short of a right angle, so the head stays off the ground, and his feet so far
// behind the middle of his base that he lies on it
const DIVE_ANGLE = 1.5;
const DIVE_BACK = 0.5;
/** How high each dwarf is lying flat, his helmet and the net on his back included (metres, measured). */
export const FLAT_TOP = [0.58, 0.65, 0.74];
// against a bite the Warden's Block starts this far into its clip, past the slow start of its
// swing, so the shield is up and still within the 0.2 s crossfade; he turns his shield shoulder
// in by BITE_GUARD_TURN (radians, to his right), so the shield sits square in front of the jaws,
// and turns back once the Block lowers, BITE_GUARD_LEN seconds after it starts
const BITE_GUARD_FROM = 0.2;
const BITE_GUARD_TURN = -0.3;
const BITE_GUARD_LEN = 0.75;
// against a bite, a dwarf without a shield thrusts his weapons out in front of his face: the
// upper arms reach forward and out, the forearms rise, and each hand turns its weapon so the
// weapon's `axis` (in its own frame, from the grip to its head) runs through BITE_PARRY_CROSS.
// An axe turns its blade outwards, away from the cross; the crossbow turns its broad side (`flat`) to
// the dragon. For side s (1 left, -1 right) and the cross point, the dwarf faces +Z with his
// left on +X, in metres above his base. The Netter's axes cross there in an X, heads up and
// out; the Archer's crossbow runs across his face through it. It is where biteParried's jaws
// stop (dragon-clips.js). The guard comes up with the cross BITE_PARRY_SHOVE nearer his face,
// then he shoves it out to meet the jaws, which swings the weapon heads forward, arriving
// BITE_PARRY_MEET seconds into the parry, just before the jaws (blockDwarf starts it at
// BITE_FROM_REAR, they hit at BITE_CONTACT)
const BITE_PARRY_UPPER = (s) => new THREE.Vector3(s * 0.5, -0.1, 0.86);
const BITE_PARRY_FORE = (s) => new THREE.Vector3(-s * 0.05, 0.6, 0.8);
const BITE_PARRY_CROSS = new THREE.Vector3(0, 0.62, 0.28);
const BITE_PARRY_SHOVE = 0.035;
const BITE_PARRY_MEET = 0.25;
const BITE_PARRY_WEAPONS = {
    "1H_Axe": { axis: new THREE.Vector3(0, 1, 0), blade: true },
    "1H_Axe_Offhand": { axis: new THREE.Vector3(0, 1, 0), blade: true },
    "2H_Crossbow": { axis: new THREE.Vector3(0, 0, 1), flat: new THREE.Vector3(0, 1, 0) },
};
// against fire the Warden swings his whole shield arm up about the shoulder by FIRE_SHIELD_LIFT
// (radians) from his Block, the hand turned back by as much so the shield stays upright, and
// holds it before his face and chest, square to the flame (turned in as against a bite)
const FIRE_SHIELD_LIFT = 0.9;
// where the flame strikes each dwarf when he is breathed at from close: his guard (the crossbow, the
// shield's face, the crossed axes), or his chest when he takes it full on. Metres in front of his
// centre and above the ground, on the line from the jaws
const FIRE_GUARD = [[0.39, 0.71], [0.55, 0.86], [0.27, 0.69]];
const FIRE_BODY = [[0.16, 0.65], [0.2, 0.66], [0.19, 0.66]];

/** Where `weapon` (one of BITE_PARRY_WEAPONS) strikes: an axe with its blade, which lies towards -X at the end of the haft, the crossbow with its bow. */
function weaponHead(weapon) {
    if (!weapon.geometry.boundingBox) weapon.geometry.computeBoundingBox();
    const { min, max } = weapon.geometry.boundingBox;
    const head = BITE_PARRY_WEAPONS[weapon.name].blade ? new THREE.Vector3(min.x, 0.85 * max.y, 0) : new THREE.Vector3(0, (min.y + max.y) / 2, max.z);
    return weapon.localToWorld(head);
}

/** The rotation that turns direction `a` to `b` and, about it, direction `c` (across `a`) as near to `d` as it goes. */
function alignTurn(a, c, b, d) {
    const frame = (x, y) => {
        const z = new THREE.Vector3().crossVectors(x, y).normalize();
        return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z));
    };
    return frame(b, d).multiply(frame(a, c).invert());
}

/**
 * Where the dwarves at `spots` meet: the point nearest to the one who has the longest way that is clear
 * of all that lies on the ground (`fallen`, [{ at, clear }]).
 */
function meetingPlace(spots, fallen) {
    const middle = new THREE.Vector3();
    for (const spot of spots) middle.addScaledVector(spot, 1 / spots.length);
    let best = null;
    for (let out = 0; out < 4; out += 0.25)
        for (let side = 0; side < 2 * Math.PI; side += Math.PI / 12) {
            const at = new THREE.Vector3(middle.x + out * Math.sin(side), 0, middle.z + out * Math.cos(side));
            if (fallen.some(({ at: other, clear }) => Math.hypot(at.x - other.x, at.z - other.z) < clear)) continue;
            const way = Math.max(...spots.map((spot) => at.distanceTo(spot)));
            if (!best || way < best.way - 1e-6) best = { way, at };
        }
    return best.at;
}

/** How long a bolt flies, in seconds, and how far its head goes into what it hits. */
export const BOLT_FLIGHT = 0.3;
const BOLT_SINKS = 0.02;

/** The directions in which a part of a body can be the lowest: along the axes and between them. */
const WAYS = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => new THREE.Vector3(x, y, z)))).filter((way) => way.lengthSq() > 0);

/**
 * The points of a dwarf's body that can touch the ground, whatever he does: for each bone, the
 * outermost ones of what it moves, in its own frame ([{ bone, points }]). His weapons and his net do not
 * count.
 */
function outermostPoints(root) {
    const found = new Map();
    const p = new THREE.Vector3();
    for (const mesh of root.getObjectsByProperty("isSkinnedMesh", true)) {
        const { position } = mesh.geometry.attributes;
        const inverses = new Map(mesh.skeleton.bones.map((bone, b) => [bone, mesh.skeleton.boneInverses[b]]));
        for (let v = 0; v < position.count; v++) {
            const bone = strongestBone(mesh, v);
            if (!found.has(bone)) found.set(bone, WAYS.map(() => ({ far: -Infinity, point: new THREE.Vector3() })));
            p.fromBufferAttribute(position, v).applyMatrix4(mesh.bindMatrix).applyMatrix4(inverses.get(bone));
            found.get(bone).forEach((most, w) => {
                const far = p.dot(WAYS[w]);
                if (far > most.far) {
                    most.far = far;
                    most.point.copy(p);
                }
            });
        }
    }
    return [...found].map(([bone, points]) => ({ bone, points: points.map(({ point }) => point) }));
}

/** How high the lowest of a body's `outermost` points is, with its bones in place. */
function lowestOf(outermost) {
    let lowest = Infinity;
    for (const { bone, points } of outermost) {
        const m = bone.matrixWorld.elements;
        for (const { x, y, z } of points) lowest = Math.min(lowest, m[1] * x + m[5] * y + m[9] * z + m[13]);
    }
    return lowest;
}

/** Puts a bone that the board has turned back as the clip left it (see layer). */
function restoreLayer(layer, bone) {
    if (layer.turned) bone.quaternion.copy(layer.was);
    layer.turned = false;
}

export const dwarfMethods = {
    addDwarves(m) {
        const clips = {};
        for (const clip of m.clips) clips[clip.name] = clip;
        const build = (i, info) => {
            const { figure, root, bones, base, hurt } = buildDwarfFigure(m, i, info.colour, this.bases);
            figure.visible = false;
            makeRestable(figure);
            makePlaceable(root);
            this.scene.add(figure);
            const mixer = new THREE.AnimationMixer(root);
            const actions = {};
            for (const [name, clip] of Object.entries(clips))
                actions[name] = mixer.clipAction(clip);
            actions.Fall = mixer.clipAction(fallClip(i));
            if (i === 0) {
                actions.Reload = mixer.clipAction(readClip("Reload", recorded.reload));
                actions["2H_Ranged_Shoot"] = mixer.clipAction(shootClip(clips["2H_Ranged_Shoot"]));
            }
            const idle = actions[DWARF_IDLE[i]];
            idle.play();
            idle.timeScale = IDLE_PACE[i];
            idle.time = Math.random() * idle.getClip().duration;
            return { figure, root, base, bones, hurt, opacity: 1, mixer, actions, blender: new Blender(idle), current: idle };
        };
        // the bolts that fly are made as they are shot; this one never shows, but has their shader made at the start
        const bolt = boltMesh();
        bolt.visible = bolt.matrixAutoUpdate = false;
        this.scene.add(bolt);
        this.dwarves = this.options.dwarves.map((info, i) => {
            const d = build(i, info);
            const ring = new THREE.Mesh(
                new THREE.RingGeometry(0.5, 0.62, 48),
                // a flat ring needs no pass for each of its sides
                new THREE.MeshBasicMaterial({
                    color: "#ffd36e",
                    transparent: true,
                    opacity: 0.9,
                    depthWrite: false,
                    side: THREE.DoubleSide,
                    forceSinglePass: true,
                }),
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.y = 0.03;
            ring.visible = false;
            d.figure.add(ring);
            // an expanding blue circle, for "pick one of these dwarves" (see pulseDwarves)
            const pulse = new THREE.Mesh(
                new THREE.RingGeometry(0.42, 0.5, 48),
                new THREE.MeshBasicMaterial({
                    color: "#7fe0ff",
                    transparent: true,
                    opacity: 0,
                    depthWrite: false,
                    side: THREE.DoubleSide,
                    forceSinglePass: true,
                }),
            );
            pulse.rotation.x = -Math.PI / 2;
            pulse.position.y = 0.04;
            pulse.visible = false;
            d.figure.add(pulse);
            d.figure.add(this.pickProxy(0.45, 1.3));
            // a see-through copy that shows where a move would take this dwarf; fainter than
            // the placing ghost, so it reads as a plan and not as a second dwarf
            const preview = build(i, info);
            this.setGhost(preview, true, 0.55);
            const wornNet = d.root.getObjectByName(WORN_NET);
            return Object.assign(d, {
                ring,
                pulse,
                pulseT: -1,
                // the net on the Netter's back
                wornNet,
                // board time until which a crossfade between two clips runs
                fadeUntil: 0,
                preview,
                // each bone the board turns on top of his clip: how the clip left it, and whether it is `turned` now (see layer)
                layers: new Map(),
                // how his body gives way to blows, and how he carries his weight (see stanceOf)
                reaction: new Reaction(d.root, d.bones, DWARF_BODY),
                stance: new Stance(),
                // his beard, his coat and the net, which swing as he moves
                sway: new Sway(d.bones, wornNet),
                blow: null,
                brace: null,
                // what of him can touch the ground (see duckPose)
                outermost: outermostPoints(d.root),
                pos: null,
                yaw: 0,
                turnSpeed: 0,
                // stepping round to face something (see turnDwarf)
                stepping: false,
                // how far his head has turned to the dragon's, and how much his chest turns along
                gaze: { yaw: 0, up: 0, chest: 1 },
                dead: false,
                move: null,
                label: this.makeLabel("dwarf", info),
            });
        });
        const shape = new CrewShape(this.dwarves.map(({ root }) => root));
        for (const { root, preview } of this.dwarves) [root, preview.root].forEach(undraw);
        this.crew = new Crew(shape, (i) => {
            const d = this.dwarves[i];
            return d.figure.visible && !d.ghost ? d : null;
        });
        // a dwarf who is still being placed has no preview
        this.ghosts = new Crew(
            shape,
            (i) => {
                const d = this.dwarves[i];
                if (d.ghost && d.figure.visible) return d;
                return d.preview.figure.visible ? d.preview : null;
            },
            true,
        );
        // drawn after the hexes' glow, which would otherwise wash them out
        this.ghosts.renderOrder = 3;
        this.scene.add(this.crew, this.ghosts);
    },

    /**
     * Crossfades dwarf i to clip `name` over `fade` seconds, from `at` seconds into it, at `speed`
     * times its pace. A clip played once goes on to the clips in `then`, one after another, and
     * then back to idle; with `hold` it stays on its last frame instead.
     */
    playDwarf(i, name, { loop = false, then = [], hold = false, at = 0, speed = 1, fade = 0.2 } = {}) {
        const d = this.dwarves[i];
        const next = d.actions[name];
        // nothing moves a dwarf who has fallen
        if (d.lie && name !== "Fall") return;
        d.stepping = false;
        // a loop still fading out goes on from where it is
        if (!loop || !d.blender.weightOf(next)) next.reset();
        next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
        next.clampWhenFinished = true;
        next.timeScale = speed;
        if (at) next.time = at;
        next.play();
        d.blender.fadeTo(next, fade);
        d.fadeUntil = this.time + fade;
        d.current = next;
        d.mixer.removeEventListener("finished", d.onFinished);
        d.onFinished = (e) => {
            if (e.action !== next || hold) return;
            const [following, ...rest] = then;
            if (following) this.playDwarf(i, following, { then: rest });
            else this.idleDwarf(i);
        };
        d.mixer.addEventListener("finished", d.onFinished);
    },

    /** Dwarf i stands and breathes. */
    idleDwarf(i, fade = 0.25) {
        this.playDwarf(i, DWARF_IDLE[i], { loop: true, speed: IDLE_PACE[i], fade });
    },

    /** Whether any dwarf does more than stand and breathe. */
    areDwarvesAnimating() {
        return this.dwarves.some((d) => this.isDwarfAnimating(d));
    },

    isDwarfAnimating(d) {
        if (!d.figure.visible) return false;
        if (d.move || d.stepping || d.knock || d.shake || d.lunge || d.duck || d.parry || d.guardTurn || d.meet || d.highFive) return true;
        if (d.pulseT >= 0 || (d.lie && d.lie.t < d.lie.length) || this.time < d.fadeUntil) return true;
        // one who waits with his weapon drawn back stands still
        const waits = d.blow?.lands === Infinity && this.time > d.blow.drawn + DRAWS_BACK;
        if (d.reaction.isActive(this.time) || (!waits && d.stance.isActive(this.time)) || d.sway.isSwinging) return true;
        // a one-shot clip that is still playing
        if (d.current.loop === THREE.LoopOnce && d.current.isRunning()) return true;
        return Math.abs(angleBetween(d.root.rotation.y, d.yaw)) > 0.01;
    },

    /** Stands every dwarf up, idle on his base with nothing playing, before another game is shown. */
    resetDwarves() {
        this.dwarves.forEach((d, i) => {
            d.move = d.knock = d.shake = d.lunge = d.swing = d.blow = d.duck = d.parry = d.guardTurn = d.brace = d.meet = d.highFive = null;
            d.dead = d.stepping = false;
            d.turnSpeed = 0;
            d.pulseT = -1;
            d.pulse.visible = false;
            d.fadeUntil = 0;
            this.standUp(d);
            d.reaction.clear();
            d.stance.clear();
            d.layers.clear();
            const idle = d.actions[DWARF_IDLE[i]];
            // keeps the dwarf's own phase of breathing
            const at = idle.time;
            d.mixer.stopAllAction();
            idle.reset().setLoop(THREE.LoopRepeat, Infinity).play();
            idle.timeScale = IDLE_PACE[i];
            idle.time = at;
            d.blender.start(idle);
            d.current = idle;
        });
    },

    /** Shows dwarf i as he is in a cast (see ui/scenes.js), at once. */
    standDwarf(i, { pos, hp, alive }) {
        const d = this.dwarves[i];
        d.figure.visible = !!pos;
        d.pos = pos && hexCentre(...pos);
        if (!pos) return;
        d.figure.position.copy(d.pos);
        d.root.isPlaced = false;
        this.showHurt(i, hp);
        if (!alive) this.fellDwarf(i, true);
    },

    /** Shows on dwarf i that he has `hp` health left. */
    showHurt(i, hp) {
        const d = this.dwarves[i];
        d.hurt.value = d.preview.hurt.value = hurtOf(hp);
    },

    faceDragon(i, now) {
        const d = this.dwarves[i];
        if (!this.dragon.pos) return;
        d.yaw = yawTowards(d.figure.position, this.dragon.figure.position);
        // the body turns towards d.yaw every frame (turnDwarf); its parent must stay unrotated
        if (now) d.root.rotation.y = d.yaw;
    },

    /**
     * Dwarf i blocks: the Warden raises his shield, the others sweep their weapon up in both
     * hands. What he blocks arrives in `meets` seconds. With `hold` (seconds) he guards against
     * fire, which washes past for that long: the Warden holds his shield up before his face and
     * chest, turned square to the flame, and the others cross their weapons before their face, as
     * against a bite. Against a `bite` the guard is up 0.25 s after this call, before the jaws arrive: the Warden turns
     * his shield shoulder in to meet them square, the others cross their weapons before their
     * face and shove them out to meet the jaws (see parryPose).
     */
    blockDwarf(i, meets = 0, { hold = 0, bite = false } = {}) {
        const d = this.dwarves[i];
        d.brace = { raised: this.time, meets: this.time + meets, holds: hold };
        if (!DWARF_SHIELD[i]) {
            d.parry = { t: 0, len: PARRY_TIME + hold, cross: bite || hold > 0 };
            return;
        }
        if (bite) {
            this.playDwarf(i, "Block", { at: BITE_GUARD_FROM });
            d.guardTurn = { t: 0, angle: BITE_GUARD_TURN, len: BITE_GUARD_LEN };
            return;
        }
        if (!hold) {
            this.playDwarf(i, "Block");
            return;
        }
        // the shield comes up quickly, high before his face and square to the flame, and stays
        // up until the fire has passed
        this.playDwarf(i, "Block", { hold: true, speed: 1.6 });
        d.parry = { t: 0, len: hold + 0.4, shield: true };
        d.guardTurn = { t: 0, angle: BITE_GUARD_TURN, len: hold + 0.4 };
        this.later(hold + 0.4, () => {
            if (d.current === d.actions.Block) this.idleDwarf(i);
        });
    },

    /**
     * Where fire breathed at dwarf i from close range strikes him (world space): the face of
     * his guard if he turns it aside (`guarded`, see blockDwarf), else his chest.
     */
    fireStrikePoint(i, guarded) {
        const d = this.dwarves[i];
        const [reach, height] = (guarded ? FIRE_GUARD : FIRE_BODY)[i];
        const toward = this.dragon.figure.position.clone().sub(d.figure.position).setY(0).normalize();
        return d.figure.position.clone().addScaledVector(toward, reach).setY(d.figure.position.y + height);
    },

    /**
     * Dwarf i throws himself flat on his stomach, towards the dragon, while fire passes over
     * him; after `hold` seconds he pushes himself back up.
     */
    duckDwarf(i, hold) {
        this.dwarves[i].duck = { t: 0, len: DIVE_DOWN + hold + DIVE_UP };
    },

    /**
     * One frame of a dive (see duckDwarf): he kicks his feet out behind him and lies face down
     * with his arms stretched out past his head. To get up he draws his knees in under him,
     * pushes himself up with his hands and stands. The pose goes on top of the current clip, and
     * whatever part of him is lowest rests on the ground.
     */
    duckPose(d, dt) {
        const p = d.duck;
        const upright = p.t < DIVE_DOWN;
        p.t += dt;
        const { root, bones } = d;
        if (upright && p.t >= DIVE_DOWN) this.impact("drops", d.figure.position.clone().setY(GROUND));
        if (p.t >= p.len) {
            d.duck = null;
            root.rotation.x = 0;
            root.position.y = BASE_TOP;
            return;
        }
        const down = smooth(p.t / DIVE_DOWN);
        const rise = Math.max(0, (p.t - (p.len - DIVE_UP)) / DIVE_UP);
        // first the knees come in and the back comes up, then he stands
        const kneel = smooth(rise / 0.5);
        const stand = smooth((rise - 0.42) / 0.58);
        // he crouches a little before he springs
        const spring = Math.sin(Math.PI * Math.min(1, p.t / DIVE_DOWN)) * (rise > 0 ? 0 : 1);
        root.rotation.x = DIVE_ANGLE * down * (1 - 0.4 * kneel) * (1 - stand);
        const back = DIVE_BACK * Math.sin(root.rotation.x);
        root.position.set(-Math.sin(root.rotation.y) * back, BASE_TOP, -Math.cos(root.rotation.y) * back);

        const body = root.getWorldQuaternion(new THREE.Quaternion());
        const dir = (x, y, z) => new THREE.Vector3(x, y, z).normalize().applyQuaternion(body);
        // the character faces +Z with its left side on +X; its head is +Y
        const weight = Math.min(1, down) * (1 - stand);
        const tuck = Math.max(0.6 * spring, kneel * (1 - stand));
        for (const [side, s] of [
            ["l", 1],
            ["r", -1],
        ]) {
            this.layer(d, "upperarm" + side, "lowerarm" + side, "upperleg" + side, "lowerleg" + side, "foot" + side);
            // the arms reach past the head, then come down under the shoulders to push
            const reach = new THREE.Vector3(s * 0.35, 1, 0.15).normalize().lerp(new THREE.Vector3(s * 0.45, 0.15, 0.9), kneel);
            aimBone(bones["upperarm" + side], bones["lowerarm" + side], dir(reach.x, reach.y, reach.z), weight);
            aimBone(bones["lowerarm" + side], bones["wrist" + side], dir(reach.x * 0.5, reach.y, reach.z), weight);
            // the thigh comes forward and the shin folds back under it
            const thigh = 1.7 * tuck;
            const shin = thigh - 2.1 * tuck;
            aimBone(bones["upperleg" + side], bones["lowerleg" + side], dir(s * 0.12, -Math.cos(thigh), Math.sin(thigh)), Math.max(weight, spring));
            aimBone(bones["lowerleg" + side], bones["foot" + side], dir(s * 0.05, -Math.cos(shin), Math.sin(shin)), Math.max(weight, spring));
            // his toes point back, or they would hold him up off the ground
            aimBone(bones["foot" + side], bones["toes" + side], dir(0, -1, 0.2), weight * (1 - kneel));
        }

        root.updateWorldMatrix(true, true);
        const lowest = lowestOf(d.outermost);
        // ease onto the measured height, so the first and last frames stand as the clip does
        const resting = Math.max(weight, spring);
        root.position.y += (BASE_TOP - lowest) * resting + 0.1 * spring;
    },

    /** Two blue circles spread out under each of the given dwarves, one after the other; for less motion one circle fades. */
    pulseDwarves(list) {
        for (const i of list) this.dwarves[i].pulseT = 0;
    },

    /** One frame of a dwarf's pulse: each wave grows from the base outward and fades. */
    animatePulse(d, dt) {
        if (d.pulseT < 0) return;
        d.pulseT += dt;
        const WAVE = 0.55;
        const isCalm = lessMotion();
        const waves = isCalm ? 1 : 2;
        const t = d.pulseT;
        if (t >= WAVE * waves + 0.2) {
            d.pulseT = -1;
            d.pulse.visible = false;
            return;
        }
        // each eases out as it spreads
        const k = Math.min(1, (t % WAVE) / WAVE);
        const ease = isCalm ? 0.5 : 1 - (1 - k) ** 3;
        d.pulse.visible = t < WAVE * waves;
        d.pulse.scale.setScalar(0.9 + 1.4 * ease);
        d.pulse.material.opacity = 0.95 * (1 - k);
    },

    /** Shows dwarf i's see-through copy on hex `at` (a planned move), or hides it when `at` is null. */
    showPreview(i, at) {
        const p = this.dwarves[i].preview;
        p.figure.visible = !!at;
        if (!at) return;
        p.figure.position.copy(hexCentre(at[0], at[1]));
        if (this.dragon.pos) p.root.rotation.y = yawTowards(p.figure.position, this.dragon.figure.position);
    },

    /**
     * Shows a dwarf see-through at `opacity`, e.g. on the hovered hex while placing it.
     */
    setGhost(d, on, opacity = 0.8) {
        d.ghost = on;
        d.opacity = d.base.fade = on ? opacity : 1;
    },

    /**
     * Dwarf i is thrown back off his feet, away from the dragon, lands in a crouch and steps back
     * to his place.
     */
    throwDwarf(i, wounds = 1) {
        const d = this.dwarves[i];
        d.knock = { t: 0, away: this.awayFromDragon(d), thrown: true };
        this.dwarfReels(i, DWARF_BLOWS.thrown(wounds));
        // out of the dragon's jaws he is bent back already
        if (d.current === d.actions.Hit_B) d.current.timeScale = 1;
        else this.playDwarf(i, "Hit_B", { at: 0.08, fade: 0.1 });
    },

    /** A blow on his guard shoves dwarf i back on his heels; he holds, and steps up again. */
    shoveDwarf(i) {
        const d = this.dwarves[i];
        const away = this.awayFromDragon(d);
        d.knock = { t: 0, away, thrown: false };
        this.dwarfReels(i, DWARF_BLOWS.guarded);
        this.impact("skids", this.besideBase(d, away), away);
    },

    /** The place on the ground at the edge of the base of dwarf `d`, on its side `way`. */
    besideBase(d, way) {
        return d.figure.position.clone().addScaledVector(way, BASE_EDGE).setY(GROUND);
    },

    /** Sparks and splinters fly off dwarf i's guard towards the dragon, from the point `at` of it, or where he holds it. */
    guardSparks(i, at) {
        const toDragon = this.awayFromDragon(this.dwarves[i]).negate();
        this.impact(DWARF_SHIELD[i] ? "shield" : "weapon", at || this.fireStrikePoint(i, true), toDragon);
    },

    /** Dwarf i's weapons land on the dragon in this frame: IMPACTS[name] where the head of each of them is. */
    weaponLands(i, name) {
        const { bones } = this.dwarves[i];
        const held = [bones.handslotr, bones.handslotl].flatMap((slot) => slot.children.filter((o) => BITE_PARRY_WEAPONS[o.name]));
        this.whenPosed(() => {
            const back = this.awayFromDragon(this.dwarves[i]);
            for (const weapon of held) this.impact(name, weaponHead(weapon), back, 1 / held.length);
        });
    },

    /** A blow from the dragon lands on dwarf i, or he jars himself, and his body gives way to it and springs back (see DWARF_BLOWS). `from` is where it comes from. */
    dwarfReels(i, blow, from = this.dragon.figure.position) {
        this.dwarves[i].reaction.hit(this.time, from, blow);
    },

    /** The direction along the ground from the dragon to the hex of dwarf `d`, who may still be running there. */
    awayFromDragon(d) {
        return d.pos.clone().sub(this.dragon.figure.position).setY(0).normalize();
    },

    /**
     * Dwarf i is held in the dragon's jaws for `len` seconds, lifted off his feet, and swung from
     * side to side with its thrash: `swing(s)` is how far the jaws have swung him `s` seconds
     * into the hold, towards the dragon's left (+1) or right (-1) (see biteThrash). The bite deals him `wounds`.
     */
    shakeDwarf(i, len, swing, wounds = 1) {
        this.dwarfReels(i, DWARF_BLOWS.bitten(wounds));
        this.dwarves[i].shake = { t: 0, len, swing };
        this.playDwarf(i, "Hit_B", { at: 0.05, speed: 0.3, fade: 0.1 });
    },

    /**
     * Dwarf i draws back his weapon and brings it down so that it lands `lands` seconds from now;
     * with Infinity he holds it drawn back until he is told to swing again.
     */
    swingDwarf(i, lands) {
        const d = this.dwarves[i];
        const strike = DWARF_STRIKES[i];
        if (!d.swing) this.playDwarf(i, strike.clip);
        // the swing itself runs at the clip's own pace
        const release = this.time + lands - (strike.lands - strike.raise);
        // one who holds his weapon drawn back already strikes from there
        d.blow = { twist: strike.twist, drawn: d.swing && d.blow ? d.blow.drawn : this.time, lands: this.time + lands, blocked: false };
        d.swing = { ...strike, release, pace: Math.min(2.2, Math.max(1, strike.raise / Math.max(0.1, release - this.time))) };
    },

    /** Paces the clip of a swing (see swingDwarf): up to the drawn-back weapon, a hold there, and the blow, which stops where it lands. */
    paceSwing(d, dt) {
        const { clip, raise, lands, release, pace } = d.swing;
        const action = d.actions[clip];
        if (d.current !== action) {
            d.swing = null;
            // something else has come between, and he no longer waits to strike
            if (d.blow?.lands === Infinity) d.blow = null;
            return;
        }
        const swung = this.time - release;
        if (swung < 0 && action.time < raise) {
            // not past it, or he would jerk back to it in the next frame
            action.timeScale = Math.min(pace, (raise - action.time) / dt);
            return;
        }
        // set to the moment, not stepped: in a sixtieth of a second a blow goes a hand's breadth too far
        const past = swung - (lands - raise);
        action.time = swung < 0 ? raise : past < 0 ? raise + swung : lands + LANDED_PACE * past;
        action.timeScale = 0;
    },

    /**
     * Dwarf i leaps in at the dragon, `reach` far and turning by `turn` (see strikeReach), and lands
     * as his blow does, at `hit` seconds;
     * then he hops back to the middle of his hex, at once if the dragon guarded (`guarded`). Returns
     * the seconds until he stands there.
     */
    lungeDwarf(i, { reach, turn }, hit, guarded) {
        const d = this.dwarves[i];
        d.lunge = { t: 0, reach, turn, hit, toward: this.awayFromDragon(d).negate(), leave: hit + (guarded ? 0.12 : 0.3), hopping: false };
        if (d.blow) d.blow.blocked = guarded;
        return d.lunge.leave + HOP_TIME;
    },

    animateDwarves(dt, idleDue) {
        let hasLooked = false;
        this.dwarves.forEach((d, i) => {
            if (!d.figure.visible) return;
            const step = figureStep(d, this.isDwarfAnimating(d), idleDue, dt);
            if (!step) return;
            // where they all look (see followDragon)
            if (!hasLooked) this.dragon.bones.SkullControl.getWorldPosition(DRAGON_HEAD);
            hasLooked = true;
            this.animateDwarf(d, i, step);
        });
    },

    animateDwarf(d, i, dt) {
        if (d.move) this.runDwarf(d, i, dt);
        this.turnDwarf(d, i, dt);
        // celebrating: walk in towards the other survivors
        if (d.meet) {
            d.meet.t += dt;
            d.figure.position.lerpVectors(d.meet.from, d.meet.to, smooth(d.meet.t / d.meet.walk));
        }
        if (d.lie) this.animateLying(d, dt);
        else this.placeBody(d, i, dt);

        // the clip first, on bones as it left them, and then what the board adds to it
        d.reaction.release();
        d.layers.forEach(restoreLayer);
        if (d.swing) this.paceSwing(d, dt);
        d.blender.update(dt);
        d.mixer.update(dt);
        if (d.shake) this.dangleLegs(d);
        if (d.parry) this.parryPose(d, dt);
        if (d.duck) this.duckPose(d, dt);
        if (d.highFive) this.highFivePose(d, dt);
        this.followDragon(d, dt);
        d.reaction.pose(this.time, d.stance.at(this.time, ...this.stanceOf(d)));
        // where all of him is now, worked out once for what hangs on him and for the picture
        d.figure.updateWorldMatrix(true, false);
        d.root.isPlaced = false;
        d.root.updateMatrixWorld(true);
        // his death has everything lie as it fell
        d.sway.swing(dt, d.lie ? 1 - smooth(d.lie.t / 0.6) : 1);
        d.bones.beard.updateMatrixWorld(true);
        d.bones.skirt.updateMatrixWorld(true);
        d.root.isPlaced = true;
        if (d.preview.figure.visible) d.preview.mixer.update(dt);
        this.animatePulse(d, dt);
    },

    /** What dwarf `d` does that shows in how he carries his weight, if anything, and his stance for it (see Stance). */
    stanceOf(d) {
        const now = this.time;
        if (d.brace && now > d.brace.meets + d.brace.holds + 0.2) d.brace = null;
        if (d.blow && now > d.blow.lands + 0.4) d.blow = null;
        if (d.lie || d.duck || d.shake) return [null, AT_EASE];
        const { knock, brace, blow, move } = d;
        if (knock) return knock.thrown ? [null, AT_EASE] : [knock, shovedStance(knock.out)];
        if (brace) return [brace, guardStance({ raised: now - brace.raised, left: brace.meets - now, holds: brace.holds })];
        if (blow) return [blow, strikeStance({ ...blow, drawn: now - blow.drawn, left: blow.lands - now })];
        if (move) return [move, runStance(move.t, move.length)];
        return [null, AT_EASE];
    },

    /**
     * Notes how the clip has posed these bones before the board turns them, so that the next
     * frame can start from there: the mixer writes a bone only when its clip moves it, and on a
     * clip that holds still the turns would add up.
     */
    layer(d, ...names) {
        for (const name of names) {
            const bone = d.bones[name];
            let layer = d.layers.get(bone);
            if (!layer) d.layers.set(bone, (layer = { was: new THREE.Quaternion(), turned: false }));
            if (layer.turned) continue;
            layer.was.copy(bone.quaternion);
            layer.turned = true;
        }
    },

    /** Sends dwarf i running to hex `hex` ([q, r]). Returns the seconds until he is there. */
    moveDwarf(i, hex) {
        const d = this.dwarves[i];
        const to = hexCentre(...hex);
        d.pos = to;
        const from = d.figure.position.clone();
        const distance = from.distanceTo(to);
        d.move = { from, to, distance, back: from.clone().sub(to).normalize(), t: 0, length: RUN_TIME * Math.max(1, distance / SQRT3) };
        d.yaw = yawTowards(from, to);
        this.playDwarf(i, "Running_A", { loop: true, fade: 0.15 });
        return d.move.length;
    },

    /** One frame of a run: he gathers speed, runs and slows down, his feet keeping pace with the ground. */
    runDwarf(d, i, dt) {
        const mv = d.move;
        mv.t += dt;
        const u = Math.min(1, mv.t / mv.length);
        const { travelled, speed } = strideAt(u, RUN_EASE);
        d.figure.position.lerpVectors(mv.from, mv.to, travelled);
        // two steps in each turn of the clip
        const step = Math.floor((2 * d.actions.Running_A.time) / d.actions.Running_A.getClip().duration);
        if (step !== mv.step && u < 1) this.impact("runs", this.besideBase(d, mv.back), mv.back);
        mv.step = step;
        d.actions.Running_A.timeScale = Math.max(0.6, (speed * mv.distance) / mv.length / RUN_PACE);
        // he comes to a stand as he arrives, unless he goes on to step round to the dragon
        if (d.current === d.actions.Running_A && (1 - u) * mv.length < 0.12 && !this.stepsRound(d, mv.to)) this.idleDwarf(i);
        if (u < 1) return;
        d.figure.position.copy(mv.to);
        d.move = null;
        this.dwarfReels(i, DWARF_BLOWS.stops, mv.from);
        const ahead = mv.back.negate();
        this.impact("stops", this.besideBase(d, ahead), ahead);
    },

    /** Turns dwarf i towards where he runs, or to the dragon; far round, he steps. */
    turnDwarf(d, i, dt) {
        if (!d.move && !d.lie && !d.meet && this.dragon.pos) d.yaw = yawTowards(d.figure.position, this.dragon.figure.position) + (d.guardTurn ? d.guardTurn.angle : 0) + (d.lunge && !d.lunge.hopping ? d.lunge.turn : 0);
        // turning into a guard is quick: it is square before the jaws arrive
        d.root.rotation.y = steer(d, d.root.rotation.y, d.yaw, d.guardTurn ? 0.05 : TURN_TIME, dt);
        if (d.guardTurn && (d.guardTurn.t += dt) >= d.guardTurn.len) d.guardTurn = null;

        const off = Math.abs(angleBetween(d.root.rotation.y, d.yaw));
        const hasArrived = d.current === d.actions.Running_A && !d.move && !d.meet;
        if (!d.stepping && off > TURN_STEPS && (hasArrived || d.current === d.actions[DWARF_IDLE[i]])) {
            this.playDwarf(i, "Walking_A", { loop: true, speed: 1.7 });
            d.stepping = true;
        } else if (hasArrived || (d.stepping && off < 0.12)) this.idleDwarf(i);
    },

    /** Whether dwarf `d` is so far turned away that he has to step round to face the dragon from `at`. */
    stepsRound(d, at) {
        return this.dragon.pos && Math.abs(angleBetween(d.root.rotation.y, yawTowards(at, this.dragon.figure.position))) > TURN_STEPS;
    },

    /** Where his body is on his base in this frame: in the middle, or leaping, thrown, shoved or in the dragon's jaws. */
    placeBody(d, i, dt) {
        const at = d.root.position.set(0, BASE_TOP, 0);
        const turn = d.root.rotation;
        turn.x = turn.z = 0;
        const arc = (u) => 4 * u * (1 - u);
        const part = (t, from, length) => THREE.MathUtils.clamp((t - from) / length, 0, 1);

        if (d.lunge && !d.knock) {
            const l = d.lunge;
            const inAir = l.t < l.hit - 0.04;
            l.t += dt;
            const leap = part(l.t, LEAP_START, l.hit - 0.04 - LEAP_START);
            const hop = part(l.t, l.leave, HOP_TIME);
            const out = l.reach * (leap - smooth(hop));
            at.addScaledVector(l.toward, out);
            at.y += LEAP_HEIGHT * arc(leap) + HOP_HEIGHT * arc(hop) - stepDown(out);
            if (inAir && leap === 1) this.impact("hops", d.figure.position.clone().add(at).setY(GROUND), null, 0.4);
            if (hop > 0 && !l.hopping) {
                l.hopping = true;
                this.playDwarf(i, "Dodge_Backward", { fade: 0.18 });
            }
            if (hop >= 1) {
                d.lunge = null;
                this.dwarfReels(i, DWARF_BLOWS.hops, d.figure.position.clone().sub(l.toward));
                this.impact("hops", d.figure.position.clone().setY(GROUND));
            }
        } else d.lunge = null;

        if (d.knock) {
            const k = d.knock;
            const [air, still, back, far] = k.thrown ? [THROWN_AIR, THROWN_CROUCH, THROWN_BACK, THROWN] : [0, SHOVED_HOLD, SHOVED_BACK, SHOVED];
            const before = k.t;
            k.t += dt;
            const passed = (t) => before < t && k.t >= t;
            const home = smooth(part(k.t, air + still, back));
            const out = k.thrown ? part(k.t, 0, air) : 1 - Math.exp(-k.t / 0.07);
            k.out = out * (1 - home);
            at.addScaledVector(k.away, far * k.out);
            if (k.thrown) {
                at.y += 0.17 * arc(out);
                if (passed(air)) {
                    this.dwarfReels(i, DWARF_BLOWS.lands, d.figure.position.clone().add(k.away));
                    this.impact("lands", d.figure.position.clone().add(at).setY(GROUND));
                }
                if (passed(air - 0.1)) this.playDwarf(i, "Jump_Land", { fade: 0.1 });
                if (passed(air + still)) this.playDwarf(i, "Walking_A", { loop: true, speed: 1.7, fade: 0.12 });
            }
            // behind his guard he leans into the blow, his weight over his front foot
            else turn.x = 0.16 * k.out;
            if (k.t >= air + still + back) {
                d.knock = null;
                if (d.current === d.actions.Walking_A) this.idleDwarf(i);
            }
        }

        if (d.shake) {
            const sh = d.shake;
            sh.t = Math.min(sh.len, sh.t + dt);
            const held = smooth(sh.t / 0.1);
            const swing = sh.swing(sh.t);
            // he faces the dragon: its left is his right
            const across = new THREE.Vector3(-Math.cos(turn.y), 0, Math.sin(turn.y));
            at.addScaledVector(across, BITTEN_SWING * swing);
            at.y += BITE_LIFT * held;
            turn.z = 0.3 * swing;
            if (sh.t >= sh.len) d.shake = null;
        }
    },

    /** Held in the dragon's jaws, his legs hang and trail behind each swing. His right arm is flung out, or its weapon would be in the snout. */
    dangleLegs(d) {
        const { t, swing } = d.shake;
        const late = swing(t - 0.07);
        const forward = new THREE.Vector3(Math.sin(d.root.rotation.y), 0, Math.cos(d.root.rotation.y));
        const across = new THREE.Vector3(forward.z, 0, -forward.x);
        this.layer(d, "upperlegl", "upperlegr", "lowerlegl", "lowerlegr", "upperarmr");
        rotateWorld(d.bones.upperarmr, AXIS_Y, -0.35 * smooth(t / 0.15) * (1 - smooth((t - d.shake.len + 0.15) / 0.15)));
        for (const [side, s] of [
            ["l", 1],
            ["r", -1],
        ]) {
            const kick = 0.5 * Math.sin(t * 19 + s);
            rotateWorld(d.bones["upperleg" + side], forward, -0.7 * late + 0.15 * s);
            rotateWorld(d.bones["upperleg" + side], across, -0.25 - kick);
            rotateWorld(d.bones["lowerleg" + side], across, 0.45 + 0.6 * Math.max(0, kick));
        }
    },

    /** His head follows the dragon's, up to where it is held, as far as a neck goes; the chest turns along a little, but not while he strikes or guards, which it would turn aside. */
    followDragon(d, dt) {
        const gaze = d.gaze;
        const free = this.dragon.pos && this.dragon.figure.visible && !(d.dead || d.duck || d.meet || d.shake || d.move || (d.knock && d.knock.thrown));
        const { chest, head } = d.bones;
        head.updateWorldMatrix(true, false);
        let yaw = 0;
        let up = 0;
        if (free) {
            const to = GAZE.copy(DRAGON_HEAD).sub(HEAD.setFromMatrixPosition(head.matrixWorld));
            yaw = THREE.MathUtils.clamp(angleBetween(d.root.rotation.y, Math.atan2(to.x, to.z)), -GAZE_YAW, GAZE_YAW);
            up = THREE.MathUtils.clamp(Math.atan2(to.y, Math.hypot(to.x, to.z)), GAZE_DOWN, GAZE_UP);
        }
        const share = 1 - Math.exp(-dt * 8);
        gaze.yaw += (yaw - gaze.yaw) * share;
        gaze.up += (up - gaze.up) * share;
        gaze.chest += ((d.lunge || d.parry || d.guardTurn ? 0 : 1) - gaze.chest) * share;
        if (Math.abs(gaze.yaw) + Math.abs(gaze.up) < 0.005) return;

        this.layer(d, "chest", "head");
        const across = GAZE.set(Math.cos(d.root.rotation.y), 0, -Math.sin(d.root.rotation.y));
        const chestYaw = 0.25 * gaze.yaw * gaze.chest;
        const chestUp = -0.2 * gaze.up * gaze.chest;
        turnAbout(chest, AXIS_Y, chestYaw);
        turnAbout(chest, across, chestUp);
        // the matrices are still those from before the chest turned: seen from there, the axes are turned back by as much
        const upright = HEAD.copy(AXIS_Y).applyAxisAngle(across, -chestUp).applyAxisAngle(AXIS_Y, -chestYaw);
        across.applyAxisAngle(AXIS_Y, -chestYaw);
        turnAbout(head, upright, 0.6 * gaze.yaw);
        turnAbout(head, across, -0.6 * gaze.up);
    },

    /**
     * The killing blow lands on dwarf i: it throws him back, away from the dragon, limp (the
     * recorded ragdoll, see anim/falls.js), and his base sinks into the ground under him. He comes
     * to lie to the side of his hex, so a dwarf stepping onto it stands beside him. `now` lays
     * him there at once (a game opened with the dwarf already dead).
     */
    fellDwarf(i, now = false) {
        const d = this.dwarves[i];
        if (d.lie) return;
        d.dead = true;
        const duration = d.actions.Fall.getClip().duration;
        if (this.dragon.pos) d.yaw = yawTowards(d.figure.position, this.dragon.figure.position);
        d.move = d.knock = d.shake = d.lunge = d.swing = d.blow = d.duck = d.parry = d.guardTurn = d.brace = null;
        d.lie = { t: now ? duration : 0, length: duration, from: d.root.position.clone(), roll: d.root.rotation.z };
        if (now) {
            d.root.rotation.y = d.yaw;
            this.playDwarf(i, "Fall", { hold: true, at: duration, fade: 0 });
            return;
        }
        this.playDwarf(i, "Fall", { hold: true, fade: 0.12 });
        this.later(fallLands(i), () => {
            this.cue("thud", 0.45);
            this.impact("drops", d.bones.chest.getWorldPosition(new THREE.Vector3()).setY(GROUND));
        });
    },

    /** One frame of a fallen dwarf (see fellDwarf): the clip carries his body; his base sinks away. */
    animateLying(d, dt) {
        const L = d.lie;
        L.t = Math.min(L.length, L.t + dt);
        // wherever he stood or hung when the blow landed, the fall takes over from there
        const settled = smooth(L.t / 0.2);
        d.root.position.set(L.from.x * (1 - settled), BASE_TOP + (L.from.y - BASE_TOP) * (1 - settled), L.from.z * (1 - settled));
        d.root.rotation.x = 0;
        d.root.rotation.z = L.roll * (1 - settled);
        const sink = fallSink(L.t);
        d.base.position.y = -0.12 * sink;
        d.base.visible = sink < 1;
    },

    /** Stands a dead dwarf back up on its base, for a new game. */
    standUp(d) {
        d.lie = null;
        d.root.isPlaced = false;
        d.base.visible = true;
        d.base.position.y = 0;
        d.root.position.set(0, BASE_TOP, 0);
        d.root.rotation.x = d.root.rotation.z = 0;
        d.sway.clear();
    },

    /**
     * A dwarf without a shield blocks with its weapon: both hands sweep it up from low in
     * front to above the face, hold it there against the jaws, then let it down again.
     * Against a bite or fire (`cross`) he thrusts it out in front of his face instead, the
     * axes crossed in an X (see BITE_PARRY_WEAPONS). The pose goes on top of the idle clip.
     * The Warden guarding against fire (`shield`) lifts his shield before his face and chest
     * instead (see FIRE_SHIELD_LIFT), on top of his Block.
     */
    parryPose(d, dt) {
        const p = d.parry;
        p.t += dt;
        if (p.t >= p.len) {
            d.parry = null;
            return;
        }
        const weight = smooth(p.t / 0.12) * (1 - smooth((p.t - p.len + 0.3) / 0.3));
        // against a bite the guard is up within 0.17 s, then shoved out to meet the jaws (BITE_PARRY_MEET)
        const up = p.cross ? smooth((p.t - 0.02) / 0.15) : smooth((p.t - 0.05) / 0.2);
        const facing = d.root.getWorldQuaternion(new THREE.Quaternion());
        this.layer(d, "upperarml", "lowerarml", "handl", "upperarmr", "lowerarmr", "handr");
        if (p.shield) {
            // the whole arm swings up about the shoulder, lifting the shield's hand, and the hand
            // turns back by as much, so the shield rises upright
            const reach = d.bones.handslotl.getWorldPosition(new THREE.Vector3()).sub(d.bones.upperarml.getWorldPosition(new THREE.Vector3()));
            const axis = new THREE.Vector3().crossVectors(reach, new THREE.Vector3(0, 1, 0)).normalize();
            rotateWorld(d.bones.upperarml, axis, FIRE_SHIELD_LIFT * weight * up);
            rotateWorld(d.bones.handl, axis, -FIRE_SHIELD_LIFT * weight * up);
            return;
        }
        for (const [side, s] of [
            ["l", 1],
            ["r", -1],
        ]) {
            // the character faces +Z with its left hand on +X; the forearms meet in front
            const upper = new THREE.Vector3(s * 0.3, -0.3 + 0.8 * up, 0.85);
            const fore = new THREE.Vector3(-s * (0.4 + 0.15 * up), -0.2 + 1.05 * up, 0.9 - 0.65 * up);
            // against a bite or fire the arms sweep from low in front out to the X instead
            if (p.cross) {
                upper.set(s * 0.3, -0.3, 0.85).normalize().lerp(BITE_PARRY_UPPER(s).normalize(), up);
                fore.set(-s * 0.4, -0.2, 0.9).normalize().lerp(BITE_PARRY_FORE(s).normalize(), up);
            }
            aimBone(d.bones["upperarm" + side], d.bones["lowerarm" + side], upper.normalize().applyQuaternion(facing), weight);
            aimBone(d.bones["lowerarm" + side], d.bones["wrist" + side], fore.normalize().applyQuaternion(facing), weight);
            const weapon = p.cross && d.bones["handslot" + side].children.find((o) => BITE_PARRY_WEAPONS[o.name]);
            if (!weapon) continue;
            // the hand turns the weapon into the guard as it rises, from the grip through the cross
            // point; turning the hand moves the grip a little, so it aims twice
            const grip = BITE_PARRY_WEAPONS[weapon.name];
            const hand = d.bones["hand" + side];
            const slot = d.bones["handslot" + side];
            const before = hand.quaternion.clone();
            const shove = smooth((p.t - BITE_PARRY_MEET + 0.12) / 0.12);
            const cross = d.root.localToWorld(BITE_PARRY_CROSS.clone().setZ(BITE_PARRY_CROSS.z - BITE_PARRY_SHOVE * (1 - shove)).divideScalar(d.root.scale.x));
            for (let pass = 0; pass < 2; pass++) {
                const held = weapon.getWorldQuaternion(new THREE.Quaternion());
                const at = slot.getWorldPosition(new THREE.Vector3());
                const axis = grip.axis.clone().applyQuaternion(held);
                const toward = cross.clone().sub(at).normalize();
                // an axe's blade lies off its handle, towards the middle of the mesh
                const [across, goal] = grip.blade
                    ? [weapon.getWorldPosition(new THREE.Vector3()).sub(at), new THREE.Vector3(-s, 0.3, 0).applyQuaternion(facing)]
                    : [grip.flat.clone().applyQuaternion(held), new THREE.Vector3(0, 0, 1).applyQuaternion(facing)];
                const turn = alignTurn(axis, across.addScaledVector(axis, -across.dot(axis)).normalize(), toward, goal);
                const handWorld = hand.getWorldQuaternion(new THREE.Quaternion());
                hand.quaternion.copy(hand.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(turn).multiply(handWorld));
                hand.updateWorldMatrix(false, true);
            }
            hand.quaternion.copy(before.slerp(hand.quaternion, weight * up));
            hand.updateWorldMatrix(false, true);
        }
    },

    /** Raises the right arm towards the meeting point above the survivors, for the high five. */
    highFivePose(d, dt) {
        const h = d.highFive;
        h.t += dt;
        if (h.t >= 1.7) {
            d.highFive = null;
            return;
        }
        const weight = smooth((h.t - 0.5) / 0.3) * (1 - smooth((h.t - 1.3) / 0.4));
        if (weight <= 0) return;
        this.layer(d, "spine", "upperarmr", "lowerarmr");
        d.root.rotation.x = MEETING_LEAN[0] * weight;
        const across = new THREE.Vector3(Math.cos(d.root.rotation.y), 0, -Math.sin(d.root.rotation.y));
        rotateWorld(d.bones.spine, across, MEETING_LEAN[1] * weight);
        const shoulder = d.bones.upperarmr.getWorldPosition(new THREE.Vector3());
        const back = d.figure.position.clone().sub(h.point).setY(0).normalize();
        const reach = h.point.clone().addScaledVector(back, PALM).sub(shoulder).normalize();
        aimBone(d.bones.upperarmr, d.bones.lowerarmr, reach, weight);
        aimBone(d.bones.lowerarmr, d.bones.wristr, reach, weight);
    },

    /**
     * The surviving dwarves celebrate. Two or three walk in to meet each other and slap
     * their raised hands together above the middle, then cheer; a lone survivor jumps with
     * a fist in the air.
     */
    celebrate() {
        const alive = this.dwarves.filter((d) => !d.dead);
        if (alive.length === 1) {
            const d = alive[0];
            const i = this.dwarves.indexOf(d);
            this.playDwarf(i, "Jump_Full_Short", { then: ["Cheer", "Cheer"] });
            return;
        }
        const fallen = this.dwarves.filter((d) => d.dead).map((d) => ({ at: d.pos, clear: CLEAR_OF_DEAD }));
        if (this.dragon.pos) fallen.push({ at: this.dragon.figure.position, clear: CLEAR_OF_DRAGON });
        const centre = meetingPlace(alive.map((d) => d.figure.position), fallen);
        const meetingPoint = centre.clone().setY(MEETING_HEIGHT);
        // whole figures walk in, base and all, and stand evenly round the point, each as near as that
        // allows to the side he comes from; the farthest walker sets when the hands go up
        const ring = alive.map((d) => ({ d, bearing: yawTowards(centre, d.figure.position) })).sort((a, b) => a.bearing - b.bearing);
        const apart = (2 * Math.PI) / ring.length;
        const first = ring.reduce((sum, { bearing }, k) => sum + bearing - k * apart, 0) / ring.length;
        const places = ring.map(({ d }, k) => {
            const side = first + k * apart;
            return { d, side, to: centre.clone().add(new THREE.Vector3(Math.sin(side), 0, Math.cos(side)).multiplyScalar(MEETING_RADIUS)) };
        });
        const walk = Math.max(0.6, ...places.map(({ d, to }) => to.distanceTo(d.figure.position) / 1.6));
        for (const { d, side, to } of places) {
            const i = this.dwarves.indexOf(d);
            const from = d.figure.position.clone();
            const facing = side + Math.PI;
            d.meet = { t: 0, walk, from, to };
            d.yaw = facing;
            // the arm goes up as the walk ends (see highFivePose)
            d.highFive = { t: 0.6 - walk, point: meetingPoint };
            const far = to.distanceTo(from);
            if (far > 0.05) {
                // one who stands too close already steps back
                const backwards = Math.abs(angleBetween(facing, yawTowards(from, to))) > Math.PI / 2;
                d.yaw = yawTowards(from, to) + (backwards ? Math.PI : 0);
                this.playDwarf(i, "Running_A", { loop: true, speed: (backwards ? -1 : 1) * Math.max(0.6, far / walk / RUN_PACE) });
            }
            this.later(walk - 0.4, () => (d.yaw = facing));
            this.later(walk, () => this.idleDwarf(i));
            this.later(walk + 0.75, () => this.playDwarf(i, "Cheer", { then: ["Cheer", "Cheer"] }));
        }
        // the hands meet at the top of the swing
        this.later(walk + 0.22, () => this.impact("clap", meetingPoint));
    },

    /** The Archer's bolt flies at the dragon, loosed after `delay` seconds; it wounds it, or (`guarded`) glances off its guard. It ends where its head meets the hide, or the wings. */
    shootBolt(i, delay = 0.35, guarded = false) {
        const d = this.dwarves[i];
        const holder = new THREE.Group();
        holder.add(boltMesh());
        const { out, up } = boltStop(...this.dragonStruckAs(i, guarded, d.pos, delay + BOLT_FLIGHT));
        const to = this.dragon.figure.position.clone().addScaledVector(this.awayFromDragon(d), out).setY(up);
        holder.visible = false;
        this.scene.add(holder);
        this.bolts.push({ holder, loaded: d.root.getObjectByName(LOADED_BOLT), from: null, to, t: -delay / BOLT_FLIGHT, guarded });
    },

    animateBolts(dt) {
        this.bolts = this.bolts.filter((b) => {
            b.t += dt / BOLT_FLIGHT;
            if (b.t < 0) return true;
            if (!b.from) {
                // it leaves from where it lay on the crossbow, and flies straight
                b.from = b.loaded.getWorldPosition(new THREE.Vector3());
                // its middle stops that far short of what its head hits
                b.to.addScaledVector(b.from.clone().sub(b.to).normalize(), BOLT_LENGTH / 2 - BOLT_SINKS);
                b.holder.position.copy(b.from);
                b.holder.lookAt(b.to);
                b.holder.visible = true;
            }
            b.holder.position.lerpVectors(b.from, b.to, Math.min(1, b.t));
            if (b.t < 1) return true;
            this.scene.remove(b.holder);
            // where its head struck
            this.impact(b.guarded ? "wings" : "bolt", b.holder.localToWorld(new THREE.Vector3(0, 0, BOLT_LENGTH / 2)), b.from.clone().sub(b.to).setY(0).normalize(), b.guarded ? 0.5 : 1);
            return false;
        });
    },
};
