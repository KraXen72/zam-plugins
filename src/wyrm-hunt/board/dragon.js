// Board methods for the dragon: building it, animating it and its bites, fire and fall
// (mixed into Board.prototype by board3d.js).

import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { turnAngle, AXIS_Y, AXIS_Z, rotateLocal, AXIS_X, yawTowards, smooth, hexCentre } from "./geometry.js";
import { fireReactions } from "./fire.js";
import { DWARF_IDLE, poseDragon, miniBase, DRAGON_LENGTH, recolourDragon, FALL_END, DWARF_HEIGHT } from "./models.js";

// the guard pose (see guardMotion): how far the dragon lurches back, how far it rears and
// tucks its head, how far each wing swings forward, drops and folds its tip in, and how far
// each joint of the wing's fingers bends to close the membrane around the body (radians)
const GUARD = { lurch: 0.22, rear: -0.3, duck: 0.35, sweep: 1.9, lower: 1.0, fold: 1.5, fingers: 0.5 };

export const dragonMethods = {
    addDragon(m) {
        const root = cloneSkinned(m.dragon.scene);
        const bones = {};
        root.traverse((o) => {
            if (o.isBone) bones[o.name] = o;
        });
        recolourDragon(root);
        // smooth shading: weld the faceted low-poly surface and recompute its normals
        root.traverse((o) => {
            if (!o.isSkinnedMesh) return;
            const geo = o.geometry.clone();
            geo.deleteAttribute("normal");
            o.geometry = mergeVertices(geo, 1e-4);
            o.geometry.computeVertexNormals();
        });
        poseDragon(root, bones);

        // scale so the body is DRAGON_LENGTH long, and stand it on its base; the bones give
        // the posed size (bounding boxes of skinned, quantized meshes do not)
        root.updateWorldMatrix(true, true);
        const box = new THREE.Box3();
        for (const bone of Object.values(bones))
            box.expandByPoint(bone.getWorldPosition(new THREE.Vector3()));
        const size = box.getSize(new THREE.Vector3());
        const model = new THREE.Group();
        model.add(root);
        const k = DRAGON_LENGTH / size.z;
        root.scale.setScalar(k);
        root.position.set(
            -((box.min.x + box.max.x) / 2) * k,
            -box.min.y * k + 0.09,
            -((box.min.z + box.max.z) / 2) * k - 0.15,
        );

        const figure = new THREE.Group();
        // the base can sink into the ground and fade while the dragon flies
        const base = miniBase(0.8, "#7a1d14");
        const baseMaterials = [];
        base.traverse((o) => {
            if (!o.isMesh) return;
            o.material.transparent = true;
            baseMaterials.push(o.material);
        });
        figure.add(base);
        figure.add(model);
        figure.add(this.makeNet());
        figure.add(this.pickProxy(0.85, 2.2));
        this.scene.add(figure);

        const rest = {};
        for (const [name, bone] of Object.entries(bones))
            rest[name] = bone.quaternion.clone();
        // the netted pose: wings swept back, lowered and folded along the body, under the net
        for (const [side, s] of [
            ["L", 1],
            ["R", -1],
        ]) {
            rotateLocal(bones["Arm" + side], AXIS_Y, s * 1.8);
            rotateLocal(bones["Arm" + side], AXIS_Z, -s * 1.2);
            rotateLocal(bones["Forearm" + side], AXIS_Y, s * 2.6);
        }
        const netted = {};
        for (const [name, bone] of Object.entries(bones)) {
            netted[name] = bone.quaternion.clone();
            bone.quaternion.copy(rest[name]);
        }
        this.dragon = {
            base,
            baseMaterials,
            netted,
            netBlend: 0,
            figure,
            model,
            bones,
            rest,
            materials: [],
            pos: null,
            yaw: 0,
            targetYaw: 0,
            move: null,
            act: null,
            hurt: 0,
            hurtRed: false,
            netAt: 0, // board time from which a net may show on the dragon
            fall: 0,
            label: this.makeLabel("dragon"),
        };
        root.traverse((o) =>
            o.isMesh ? this.dragon.materials.push(o.material) : null,
        );
        figure.visible = false;
    },

    /** A rope net draped over a figure: an uneven dome with sagging, jittered knots. */
    makeNet() {
        const geo = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
        const pos = geo.attributes.position;
        const v = new THREE.Vector3();
        for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i);
            // sag between the high points, and shift every knot a little
            const sag = 0.82 + 0.18 * Math.sin(Math.atan2(v.z, v.x) * 3 + 0.7);
            const jitter = () => (Math.random() - 0.5) * 0.09;
            pos.setXYZ(i, v.x * (1 + jitter()) + jitter(), v.y * sag + jitter(), v.z * (1 + jitter()) + jitter());
        }
        const net = new THREE.LineSegments(
            new THREE.WireframeGeometry(geo),
            new THREE.LineBasicMaterial({ color: "#cdb27a" }),
        );
        // longer from head to tail, and further back, so it covers the folded wings
        net.geometry.translate(0, 0, -0.5);
        net.scale.set(1.25, 1.15, 1.6);
        net.rotation.z = 0.08;
        net.position.y = 0.06;
        net.visible = false;
        net.name = "net";
        return net;
    },

    animateDragon(dt) {
        const D = this.dragon;
        if (!D.figure.visible) return;
        const t = this.time;
        const B = D.bones;
        // ease the wings between their raised rest pose and the netted pose; a fallen dragon's
        // wings sag the same way
        // the net shows once the dragon has landed and the Netter's throw has reached it (see play)
        const netted = !!(this.view && this.view.dragon && this.view.dragon.netted) && !D.move && this.time >= D.netAt;
        D.figure.getObjectByName("net").visible = netted;
        // the Netter's net is on the dragon now, no longer on his back
        const roll = this.dwarves[2].root.getObjectByName("net-roll");
        if (roll) roll.visible = !netted;
        const wantNet = netted ? 1 : 0;
        D.netBlend += (wantNet - D.netBlend) * Math.min(1, dt * 3);
        const limp = D.fall > 0 ? smooth((D.fall - 1.2) / 0.6) : 0;
        const wingsDown = Math.max(D.netBlend, limp * 0.85);
        for (const [name, q] of Object.entries(D.rest))
            B[name].quaternion.copy(q).slerp(D.netted[name], wingsDown);

        // walking or flying between hexes
        let flap = 0;
        let sink = 0;
        if (D.move) {
            const mv = D.move;
            mv.t += dt / (mv.fly ? 1.3 : 0.8);
            const k = smooth(mv.t);
            D.figure.position.lerpVectors(mv.from, mv.to, k);
            if (mv.fly) {
                D.figure.position.y = Math.sin(Math.PI * Math.min(1, mv.t)) * 1.6;
                flap = 1;
                // the base sinks into the ground on take-off and rises again on landing
                sink = smooth(Math.min(1, Math.min(mv.t, 1 - mv.t) * 5));
            } else D.figure.position.y = Math.abs(Math.sin(mv.t * Math.PI * 3)) * 0.08;
            D.targetYaw = yawTowards(mv.from, mv.to);
            if (mv.t >= 1) {
                D.figure.position.copy(mv.to);
                D.move = null;
                this.faceAct();
                sink = 0;
            }
        } else if (D.exit) {
            // leaving the valley: climb and speed up along the way out
            const ex = D.exit;
            ex.t += dt;
            const k = Math.max(0, ex.t - 0.3);
            D.figure.position.copy(ex.from).addScaledVector(ex.away, k * k * 2.2);
            D.figure.position.y = Math.min(1, ex.t * 1.5) * 0.6 + k * k * 1.2;
            flap = 1;
            sink = Math.min(1, ex.t * 3);
        } else if (!D.act && this.view) {
            // otherwise watch the nearest dwarf
            let best = null;
            for (const d of this.dwarves) {
                if (!d.figure.visible || d.dead) continue;
                const dist = d.figure.position.distanceTo(D.figure.position);
                if (!best || dist < best.dist) best = { dist, d };
            }
            if (best)
                D.targetYaw = yawTowards(
                    D.figure.position,
                    best.d.figure.position,
                );
        }
        D.yaw = turnAngle(D.yaw, D.targetYaw, dt * 4);
        D.model.rotation.y = D.yaw;
        D.figure.getObjectByName("net").rotation.y = D.yaw;
        D.base.position.y = -D.figure.position.y - sink * 0.12;
        for (const mat of D.baseMaterials) mat.opacity = 1 - sink;

        // breathing, wing and tail motion on top of the pose; a dead dragon lies still
        const alive = 1 - limp;
        const breathe = Math.sin(t * 1.6) * alive;
        const wing = (flap ? Math.sin(t * 14) * 0.5 : Math.sin(t * 1.1) * 0.06) * alive;
        rotateLocal(B.Spine003, AXIS_X, breathe * 0.025);
        rotateLocal(B.ArmL, AXIS_Z, wing);
        rotateLocal(B.ArmR, AXIS_Z, -wing);
        for (let k = 1; k <= 7; k++)
            if (B["Tail00" + k])
                rotateLocal(
                    B["Tail00" + k],
                    AXIS_Y,
                    Math.sin(t * 1.3 - k * 0.5) * 0.06 * alive,
                );
        if (B.Spine008)
            rotateLocal(B.Spine008, AXIS_X, Math.sin(t * 0.9) * 0.04 * alive);

        // bite, fire, roar; their events (a bite's contact) run on the same clock
        if (D.act) {
            const a = D.act;
            a.t += dt;
            for (const e of a.events || [])
                if (!e.done && a.t >= e.at) {
                    e.done = true;
                    e.run();
                }
            // a rearing or inhaling dragon holds its pose until the defender answers (or gives up after 30 s)
            const len = a.kind === "fire" ? 1.6 : a.kind === "roar" ? 1.4 : a.kind === "rear" || a.kind === "inhale" ? 30 : a.kind === "guard" ? 1.2 : 1.3;
            const k = Math.sin(Math.PI * Math.min(1, a.t / len));
            if (a.kind === "bite" || a.kind === "rear") this.biteMotion(a, B);
            else if (a.kind === "inhale") this.inhaleMotion(a, B);
            else if (a.kind === "guard") this.guardMotion(a, B);
            else if (B.Jaw001) rotateLocal(B.Jaw001, AXIS_X, 0.5 * k);
            if (a.kind === "roar") rotateLocal(B.Spine005, AXIS_X, -0.3 * k);
            if (a.t >= len) {
                D.act = null;
                D.model.position.set(0, 0, 0);
            }
        }

        // a shake, with a red flash when wounded
        if (D.hurt > 0) {
            D.hurt = Math.max(0, D.hurt - dt);
            const glow = D.hurtRed ? D.hurt * 1.5 : 0;
            for (const mat of D.materials)
                if (mat.name !== "Yellow")
                    mat.emissive.setRGB(glow, glow * 0.1, 0);
            D.model.position.x = Math.sin(t * 60) * 0.04 * D.hurt;
        }

        if (D.fall > 0) this.dragonFall(dt);
        else if (D.model.rotation.z !== 0) {
            // a new game after a fallen dragon: stand it up and light its eyes again
            D.model.rotation.set(0, D.yaw, 0);
            D.model.position.y = 0;
            for (const mat of D.materials) if (mat.name === "Yellow") mat.emissiveIntensity = 1.4;
        }
    },

    /**
     * Turns the dragon to the target of the attack it is making (and, for a bite, measures
     * the lunge again). An attack can start while the dragon is still walking or flying,
     * which turns it along its way; it faces the target once it has landed.
     */
    faceAct() {
        const D = this.dragon;
        const a = D.act;
        if (!a) return;
        if (a.target !== undefined) a.reach = this.biteReach(a.target);
        else if (a.dir !== undefined) D.targetYaw = yawTowards(D.figure.position, this.fireTarget(a.dir));
        else if (a.from) D.targetYaw = yawTowards(D.figure.position, a.from);
    },

    /** Drawing breath before fire: neck pulled back and swaying, chest swelling, embers rising from parted jaws. */
    inhaleMotion(a, B) {
        const ready = smooth(Math.min(1, a.t / 0.5));
        rotateLocal(B.Spine005, AXIS_X, (-0.28 + Math.sin(a.t * 2.4) * 0.05) * ready);
        rotateLocal(B.Spine003, AXIS_X, -0.06 * ready);
        if (B.Jaw001) rotateLocal(B.Jaw001, AXIS_X, (0.22 + Math.sin(a.t * 9) * 0.04) * ready);
        if (a.t < a.embers) return;
        a.embers = a.t + 0.18;
        const mouth = (B.Jaw001 || B.Head001).getWorldPosition(new THREE.Vector3());
        this.sparkBurst(mouth, null, { color: "#ff9a40", count: 3, speed: 0.6, size: 0.14, life: 0.6 });
    },

    /**
     * Guards against a blow from `from`: the dragon turns to face it, lurches back and wraps
     * its wings around its face and body (see guardMotion).
     */
    dragonGuard(from) {
        const D = this.dragon;
        D.targetYaw = yawTowards(D.figure.position, from);
        D.act = { kind: "guard", t: 0, from: from.clone() };
    },

    /**
     * One frame of a guard: a quick lurch backwards that eases off, while both wings swing
     * forward and their tips curl in around the body, and the head ducks behind them. The wings open again
     * from 0.75 s.
     */
    guardMotion(a, B) {
        const D = this.dragon;
        const cover = smooth(a.t / 0.2) * (1 - smooth((a.t - 0.75) / 0.45));
        const lurch = smooth(a.t / 0.12) * (1 - smooth((a.t - 0.2) / 0.6));
        // the wing tips and fingers curl in after the wings have come forward, closing the wings
        // around the dragon like a cloak
        const curl = smooth((a.t - 0.08) / 0.25) * (1 - smooth((a.t - 0.7) / 0.45));
        // back, away from the way the dragon faces
        D.model.position.x = -Math.sin(D.yaw) * GUARD.lurch * lurch;
        D.model.position.z = -Math.cos(D.yaw) * GUARD.lurch * lurch;
        rotateLocal(B.Spine005, AXIS_X, GUARD.rear * lurch);
        if (B.Spine008) rotateLocal(B.Spine008, AXIS_X, GUARD.duck * cover);
        for (const [side, s] of [
            ["L", 1],
            ["R", -1],
        ]) {
            // the left wing turns the other way round each axis
            rotateLocal(B["Arm" + side], AXIS_Y, -s * GUARD.sweep * cover);
            rotateLocal(B["Arm" + side], AXIS_Z, -s * GUARD.lower * cover);
            if (B["Forearm" + side]) rotateLocal(B["Forearm" + side], AXIS_Y, -s * GUARD.fold * curl);
            for (let f = 1; f <= 4; f++)
                for (const joint of ["001", "002"]) {
                    const bone = B["Finger" + f + side + joint];
                    if (bone) rotateLocal(bone, AXIS_Z, -s * GUARD.fingers * curl);
                }
        }
    },

    /**
     * The dragon's death, on its own clock D.fall (seconds): it rears in agony with wings
     * thrashing and jaws wide (to 0.7 s), its legs buckle (0.6 to 1.0 s), it topples onto
     * its side and bounces once in a cloud of dust (impact at 1.5 s), then its wings, neck
     * and jaw go slack and the glow fades from its eyes.
     */
    dragonFall(dt) {
        const D = this.dragon;
        const B = D.bones;
        const before = D.fall;
        D.fall = Math.min(FALL_END, D.fall + dt);
        const s = D.fall;

        const agony = smooth(s / 0.25) * (1 - smooth((s - 0.55) / 0.25));
        const thrash = Math.sin(s * 19) * agony;
        rotateLocal(B.Spine005, AXIS_X, -0.5 * agony);
        if (B.Spine008) rotateLocal(B.Spine008, AXIS_Z, 0.35 * thrash);
        rotateLocal(B.ArmL, AXIS_Z, 0.45 * agony + 0.3 * thrash);
        rotateLocal(B.ArmR, AXIS_Z, -0.45 * agony - 0.3 * thrash);

        // falls with growing speed, like under gravity, then bounces once
        const drop = Math.min(1, Math.max(0, (s - 0.8) / 0.7));
        const bounce = s > 1.5 ? Math.sin(Math.PI * Math.min(1, (s - 1.5) / 0.35)) * 0.1 : 0;
        const roll = 1.42 * drop * drop - bounce;
        const buckle = smooth((s - 0.6) / 0.4);
        D.model.rotation.set(0.12 * buckle * (1 - drop), D.yaw, roll);
        D.model.position.y = 0.1 * agony - 0.12 * buckle;

        const limp = smooth((s - 1.2) / 0.6);
        rotateLocal(B.Spine005, AXIS_X, 0.45 * limp);
        if (B.Spine008) rotateLocal(B.Spine008, AXIS_X, 0.3 * limp);
        if (B.Jaw001) rotateLocal(B.Jaw001, AXIS_X, 0.9 * agony + 0.3 * limp);
        for (const mat of D.materials)
            if (mat.name === "Yellow") mat.emissiveIntensity = 1.4 * (1 - smooth((s - 1.5) / 1.1)) + 0.05;

        if (before < 1.5 && s >= 1.5) {
            // dust where the body hits the ground, on the side it falls to
            const side = new THREE.Vector3(Math.cos(D.yaw), 0, -Math.sin(D.yaw));
            const at = D.figure.position.clone().addScaledVector(side, -0.55).setY(0.15);
            this.sparkBurst(at, null, { color: "#9a8466", count: 40, speed: 2.2, size: 0.55, life: 1.6, dust: true });
        }
    },

    /**
     * The bite in three beats: rear up with wings lifted and jaws open (0 to 0.35 s),
     * lunge with a twist of the head until the jaws reach the dwarf and snap (to 0.6 s),
     * then settle back.
     */
    biteMotion(a, B) {
        const D = this.dragon;
        const t = a.kind === "rear" ? Math.min(a.t, 0.33) : a.t;
        // waiting for the defender: neck drawn back, swaying, ready to strike
        if (a.kind === "rear") {
            const ready = smooth(Math.min(1, a.t / 0.4));
            rotateLocal(B.Spine005, AXIS_X, (-0.2 + Math.sin(a.t * 3.1) * 0.07) * ready);
            if (B.Spine008) rotateLocal(B.Spine008, AXIS_Z, Math.sin(a.t * 2.3) * 0.18 * ready);
        }
        const rear = smooth(t / 0.35) * (1 - smooth((t - 0.35) / 0.2));
        // a blocked lunge stops at the shield and snaps back; a bite follows through
        const lunge = a.blocked
            ? smooth((t - 0.3) / 0.25) * (1 - smooth((t - 0.55) / 0.25)) * 0.65
            : smooth((t - 0.3) / 0.25) * (1 - smooth((t - 0.75) / 0.5));
        const recoil = a.blocked ? smooth((t - 0.55) / 0.12) * (1 - smooth((t - 0.7) / 0.45)) : 0;
        const open = smooth(t / 0.3) * (1 - smooth((t - 0.5) / 0.1));
        rotateLocal(B.ArmL, AXIS_Z, 0.35 * (rear + lunge + recoil));
        rotateLocal(B.ArmR, AXIS_Z, -0.35 * (rear + lunge + recoil));
        rotateLocal(B.Spine005, AXIS_X, -0.35 * rear + 0.55 * lunge - 0.45 * recoil);
        if (B.Spine008) rotateLocal(B.Spine008, AXIS_Z, 0.45 * lunge - 0.3 * recoil);
        if (B.Jaw001) rotateLocal(B.Jaw001, AXIS_X, 0.8 * open + 0.3 * recoil);
        const fwd = new THREE.Vector3(Math.sin(D.yaw), 0, Math.cos(D.yaw));
        D.model.position.copy(fwd.multiplyScalar(a.reach * lunge - 0.12 * rear - 0.15 * recoil));
    },

    /** How far the dragon must lunge for its jaws to reach dwarf i. */
    biteReach(target) {
        const D = this.dragon;
        const d = this.dwarves[target];
        if (!d) return 0.5;
        D.targetYaw = yawTowards(D.figure.position, d.figure.position);
        // the jaws sit about 0.85 in front of the body's centre; stopping 0.3 short of the
        // dwarf's centre puts them on its shoulder instead of through it
        return Math.min(1.1, Math.max(0.2, D.figure.position.distanceTo(d.figure.position) - 1.15));
    },

    /** Rears up with wings raised and jaws open, holding until the bite is resolved. */
    dragonRear(target) {
        // biteReach turns it to the dwarf it means to bite while the dwarves decide whether to block
        this.dragon.act = { kind: "rear", t: 0, reach: this.biteReach(target), target };
    },

    /**
     * Lunges at dwarf `target`. A blocked bite meets the dwarf's shield or weapon: the dwarf
     * raises it as the jaws arrive and the dragon recoils. Otherwise the jaws close on the
     * dwarf, which rocks back and recovers. Both happen on the bite's own clock (see
     * animateDragon), so the dwarf reacts only when the teeth arrive. Returns the seconds
     * until they do.
     */
    resolveBite(target, blocked, dmg) {
        const D = this.dragon;
        // an already rearing dragon goes straight into the lunge
        const t = D.act && D.act.kind === "rear" ? 0.3 : 0;
        const events = [];
        if (blocked) {
            // the lunge stops at the shield at 0.55 s
            events.push({ at: 0.3, run: () => this.blockDwarf(target) });
            events.push({
                at: 0.55,
                run: () => {
                    const d = this.dwarves[target];
                    this.dragonFlinch(0.4, false);
                    // the dwarf is shoved back behind the shield but holds; sparks fly off it
                    this.knockBack(target, 0.55);
                    const toDragon = this.dragon.figure.position.clone().sub(d.figure.position).setY(0).normalize();
                    this.sparkBurst(d.figure.position.clone().addScaledVector(toDragon, 0.35).setY(0.6), toDragon);
                    this.popText(d.figure, DWARF_HEIGHT + 0.3, "Blocked", "blocked");
                },
            });
        } else
            // the jaws close on the dwarf at 0.6 s
            events.push({
                at: 0.6,
                run: () => {
                    this.knockBack(target);
                    this.playDwarf(target, "Hit_A", { then: DWARF_IDLE[target] });
                    this.popText(this.dwarves[target].figure, DWARF_HEIGHT + 0.3, "-" + dmg, "hurt");
                },
            });
        D.act = { kind: "bite", t, reach: this.biteReach(target), blocked, events, target };
        return (blocked ? 0.55 : 0.6) - t;
    },

    /** The far end of a fire burst in direction `dir` (an index into the six hex directions), on the ground. */
    fireTarget(dir) {
        const DIRS = [
            [1, 0],
            [1, -1],
            [0, -1],
            [-1, 0],
            [-1, 1],
            [0, 1],
        ];
        const D = this.dragon;
        const [dq, dr] = DIRS[dir] || DIRS[0];
        return hexCentre(D.hex[0] + dq * 3, D.hex[1] + dr * 3);
    },

    /**
     * Turns towards the line of fire and draws a breath, with embers at the jaws, holding
     * until the dwarves have decided whether to block (see resolveFire).
     */
    dragonInhale(dir) {
        const D = this.dragon;
        D.targetYaw = yawTowards(D.figure.position, this.fireTarget(dir));
        D.act = { kind: "inhale", t: 0, embers: 0, dir };
    },

    /**
     * Breathes fire in direction `dir`. `outcomes` are the hit and block effects for the
     * dwarves in the line: each reacts when the flames reach him (see fireReactions). A dwarf
     * with others behind him dives flat under the fire; the last one in the line raises his guard
     * and the fire parts around him. Returns the seconds until the fire has reached the last
     * of them.
     */
    resolveFire(dir, outcomes) {
        const D = this.dragon;
        const far = this.fireTarget(dir);
        D.targetYaw = yawTowards(D.figure.position, far);
        // a dragon that has drawn its breath already breathes out sooner
        const start = D.act && D.act.kind === "inhale" ? 0.15 : 0.35;
        D.act = { kind: "fire", t: 0, dir };
        // where along the burst each dwarf stands, 0 at the dragon and 1 at the burst's end
        const reach = far.clone().sub(D.figure.position).setY(0);
        const length = reach.length();
        reach.normalize();
        const line = outcomes
            .map((f) => ({ f, d: this.dwarves[f.target], along: this.dwarves[f.target].figure.position.clone().sub(D.figure.position).setY(0).dot(reach) / length }))
            .sort((a, b) => a.along - b.along);
        const reactions = fireReactions(line.map((x) => x.f.t === "block"));
        const blockers = [];
        line.forEach((x, k) => {
            if (reactions[k] !== "hit") blockers.push({ pos: x.d.figure.position, duck: reactions[k] === "duck" });
        });
        this.later(start, () => {
            const mouth = D.bones.Jaw001 || D.bones.Head001;
            const from = mouth.getWorldPosition(new THREE.Vector3());
            const to = far.clone();
            to.y = 0.4;
            this.fire.start(from, to, blockers);
        });
        // the flame front travels the burst's length in about 0.6 s (see FireBurst.tick)
        let last = start;
        line.forEach(({ f, d, along }, k) => {
            const at = start + Math.max(0, along) / 1.68;
            last = Math.max(last, at);
            if (reactions[k] === "duck") {
                this.later(Math.max(0, at - 0.35), () => this.duckDwarf(f.target, 0.9));
                this.later(at, () => this.popText(d.figure, DWARF_HEIGHT + 0.3, "Dodged", "blocked"));
            } else if (reactions[k] === "deflect") {
                this.later(Math.max(0, at - 0.3), () => this.blockDwarf(f.target, 0.9));
                this.later(at, () => {
                    const toDragon = D.figure.position.clone().sub(d.figure.position).setY(0).normalize();
                    this.sparkBurst(d.figure.position.clone().addScaledVector(toDragon, 0.35).setY(0.6), toDragon, { color: "#ffb060" });
                    this.popText(d.figure, DWARF_HEIGHT + 0.3, "Blocked", "blocked");
                });
            } else
                this.later(at, () => {
                    this.knockBack(f.target);
                    this.playDwarf(f.target, "Hit_A", { then: DWARF_IDLE[f.target] });
                    this.popText(d.figure, DWARF_HEIGHT + 0.3, "-" + f.dmg, "hurt");
                });
        });
        return last;
    },

    /** The dragon shakes; `wounded` adds a red flash, kept for blows that wound it. */
    dragonFlinch(strength, wounded = true) {
        this.dragon.hurt = 0.6 * strength;
        this.dragon.hurtRed = wounded;
    },

    dragonRoar() {
        this.dragon.act = { kind: "roar", t: 0 };
    },

    /** The dragon turns from the dwarves, beats its wings and flies up and out of the valley. */
    dragonLeave() {
        const D = this.dragon;
        const from = D.figure.position.clone();
        const away = from.lengthSq() > 0.01 ? from.clone().setY(0).normalize() : new THREE.Vector3(0, 0, -1);
        D.exit = { t: 0, from, away };
        D.targetYaw = Math.atan2(away.x, away.z);
    },
};
