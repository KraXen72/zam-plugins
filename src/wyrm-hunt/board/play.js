// Board methods that play a move: attacks and their answers, wounds, the net and the closing scene
// (mixed into Board.prototype by board3d.js).

import * as THREE from "three";
import { AREAS } from "../rules.js";
import { GUARD_COVERED } from "../anim/dragon-clips.js";
import { FLIGHT_TIME } from "./dragon.js";
import { DWARF_ATTACK, DWARF_HEIGHT, DWARF_IDLE } from "./models.js";
import { DRAGON_SIDE, DWARVES_SIDE, glideTime } from "./geometry.js";

// seconds from the start of the Netter's throw until the net settles on the dragon
const NET_FLIGHT = 0.5;
// the dwarves' attacks on the dragon, which wait for its answer before they play out
const DWARF_ATTACKS = new Set(["strike", "crossbow", "rally"]);

export const playMethods = {
    /**
     * Animates the effects of a move. `winner` is the side that just won, if any. The
     * dragon's own move starts at once (see update); while the dragon is in the air, the
     * rest waits until it has landed, so it never bites, guards or takes a blow in flight.
     * `onStart` runs when the rest starts, so the move's sounds play with it.
     */
    play(fx, winner, reason, onStart) {
        const list = fx || [];
        const move = list.find((f) => f.t === "dragon");
        if (move) this.dragon.nextFly = !!move.fly;
        const start = () => {
            onStart();
            this.playEffects(list, winner, reason);
        };
        if (!this.dragonAfterLanding(start)) start();
    },

    /** Animates the effects of a move with the dragon on the ground (see play). */
    playEffects(list, winner, reason) {
        // A bite or fire plays out once its outcome is known. When the defender may still
        // block, the outcome arrives with their answer, so the dragon rears up (or draws its
        // breath) and waits.
        const attack = list.find((f) => f.t === "attack");
        const fire = list.find((f) => f.t === "fire");
        if (attack) this.pendingAttack = fire ? { ...attack, dir: fire.dir } : attack;
        const handled = new Set(fire ? [fire] : []);
        const pa = this.pendingAttack;
        const outcomes = pa ? list.filter((f) => (f.t === "hit" || f.t === "block") && pa.targets.includes(f.target)) : [];
        let delay = 0;
        if (pa && pa.k === "bite") {
            const target = pa.targets[0];
            const outcome = outcomes[0];
            if (outcome) {
                delay = this.resolveBite(target, outcome.t === "block", outcome.dmg);
                handled.add(outcome);
                this.pendingAttack = null;
            } else if (attack) this.dragonRear(target);
        } else if (pa && pa.k === "fire") {
            // fire with nobody in its line has nothing to wait for
            if (outcomes.length || !pa.targets.length) {
                delay = this.resolveFire(pa.dir, outcomes);
                for (const f of outcomes) handled.add(f);
                this.pendingAttack = null;
            } else if (attack) this.dragonInhale(pa.dir);
        } else if (pa && DWARF_ATTACKS.has(pa.k)) {
            // the dwarves strike or shoot once the dragon has answered: it guards, or takes wounds
            const guarded = list.some((f) => f.t === "block" && f.target === -1);
            if (guarded || list.some((f) => f.t === "wound")) {
                delay = this.dwarvesStrike(pa, !attack, guarded);
                this.pendingAttack = null;
            } else if (attack) this.dwarvesReady(pa);
        } else if (pa && list.some((f) => f.t === "hit" || f.t === "block" || f.t === "wound")) this.pendingAttack = null;
        let wounds = 0;
        for (const f of list) {
            if (handled.has(f)) continue;
            if (f.t === "dragon" || f.t === "attack") continue;
            else if (f.t === "net") {
                // the Netter throws once the dragon has landed, and the net settles on it
                // NET_FLIGHT seconds into the throw (see animateDragon)
                const wait = this.dragonLandsIn();
                this.dragon.netAt = this.time + wait + NET_FLIGHT;
                this.later(wait, () => {
                    this.faceDragon(2, true);
                    this.playDwarf(2, "Throw", { then: DWARF_IDLE[2] });
                });
            } else if (f.t === "hit")
                this.later(delay, () => {
                    this.knockBack(f.target);
                    this.playDwarf(f.target, "Hit_A", { then: DWARF_IDLE[f.target] });
                    this.popText(this.dwarves[f.target].figure, DWARF_HEIGHT + 0.3, "-" + f.dmg, "hurt");
                });
            else if (f.t === "dead")
                this.later(delay + 0.3, () => {
                    this.playDwarf(f.target, "Death_A", { hold: true });
                    this.lieDown(f.target);
                });
            else if (f.t === "block" && f.target >= 0)
                this.later(delay, () => {
                    this.blockDwarf(f.target);
                    this.popText(this.dwarves[f.target].figure, DWARF_HEIGHT + 0.3, "Blocked", "blocked");
                });
            else if (f.t === "block") {
                // the dragon's wings are closed (GUARD_COVERED into its guard) when the blow lands
                this.later(Math.max(0, delay - GUARD_COVERED), () => this.dragonGuard(this.attackerPosition(pa)));
                this.later(delay, () => this.popText(this.dragon.figure, 1.7, "Guarded", "blocked"));
            }
            else if (f.t === "wound") {
                // several wounds from one hit rise one after another
                const n = wounds++;
                this.later(delay + n * 0.18, () => {
                    this.dragonFlinch(1);
                    this.popText(this.dragon.figure, 1.7, "-1 " + AREAS[f.area].name, "hurt");
                });
            }
            else if (f.t === "free" || f.t === "fury") this.dragonRoar();
        }
        if (winner === DWARVES_SIDE) this.later(1.6, () => this.celebrate());
        if (winner === DRAGON_SIDE)
            // the dragon roars once its last attack has played out (a bite's throw, the fire's last flame)
            this.later(Math.max(1.0, delay + 0.5), () => {
                const roar = this.dragonRoar();
                // with every card spent, the hunt is over: the dragon leaves the valley once its roar dies away
                if (reason === "time") this.later(roar, () => this.dragonLeave());
            });
    },

    /** The dwarves of `attack` turn to the dragon and get ready while it decides whether to guard; the Archer takes aim. */
    dwarvesReady(attack) {
        for (const i of attack.by) {
            this.faceDragon(i, true);
            if (attack.k === "crossbow") this.playDwarf(i, "2H_Ranged_Aiming", { hold: true });
            else this.playDwarf(i, "2H_Melee_Idle", { loop: true });
        }
    },

    /**
     * The dwarves of `attack` strike, or the Archer shoots. `aimed` says they got ready while
     * the dragon decided, so the Archer shoots at once; `guarded` says the dragon guards. Returns
     * the seconds until the blow lands.
     */
    dwarvesStrike(attack, aimed, guarded) {
        for (const i of attack.by) {
            this.faceDragon(i, true);
            if (attack.k !== "crossbow") {
                this.playDwarf(i, DWARF_ATTACK[i], { then: DWARF_IDLE[i] });
                // he steps in to the dragon as he swings, so the blow reaches it
                this.lungeDwarf(i, 0.5, 0.45);
            } else if (aimed) {
                this.playDwarf(i, "2H_Ranged_Shoot", { then: DWARF_IDLE[i] });
                this.shootBolt(i, 0.1, guarded);
            } else {
                // the Archer raises the crossbow to aim before the shot
                this.playDwarf(i, "2H_Ranged_Aiming", { then: "2H_Ranged_Shoot" });
                this.shootBolt(i, 0.55, guarded);
            }
        }
        // a bolt flies for 0.3 s after it leaves the crossbow
        return attack.k === "crossbow" && !aimed ? 0.85 : 0.45;
    },

    /** Seconds until the dragon finishes the glide or flight it is on, 0 when it stands still. */
    dragonLandsIn() {
        const mv = this.dragon.move;
        if (!mv) return 0;
        const length = mv.fly ? FLIGHT_TIME : glideTime(mv.from.distanceTo(mv.to));
        return Math.max(0, 1 - mv.t) * length;
    },

    /** Where an attack on the dragon came from: the middle of the attacking dwarves. */
    attackerPosition(attack) {
        const by = attack && attack.by.length ? attack.by : this.dwarves.map((d, i) => i).filter((i) => !this.dwarves[i].dead);
        const at = new THREE.Vector3();
        for (const i of by) at.add(this.dwarves[i].figure.position);
        return at.divideScalar(Math.max(1, by.length));
    },
};
