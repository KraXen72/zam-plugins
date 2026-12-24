// Board methods that play a move: attacks and their answers, wounds, the net and the closing scene
// (mixed into Board.prototype by board3d.js).

import * as THREE from "three";
import { AREAS } from "../rules.js";
import { FALL_IMPACT } from "../anim/dragon-clips.js";
import { GUARD_COVERED, strikeReach } from "../anim/strikes.js";
import { DRAGON_BLOWS, DWARF_BLOWS } from "../anim/reaction.js";
import { FLIGHT_TIME, walkTime } from "./dragon.js";
import { BOLT_FLIGHT } from "./dwarves.js";
import { DWARF_HEIGHT } from "./models.js";
import { DRAGON_SIDE, DWARVES_SIDE, angleBetween, yawTowards } from "./geometry.js";

// seconds from the start of the Netter's throw until the net leaves his hand
const NET_RELEASE = 0.7;
// seconds from the start of a dwarf's strike until his weapon lands
const STRIKE_LANDS = 0.5;
// seconds until the Archer looses his bolt, sooner when he has taken aim already
const CROSSBOW_LOOSE = 0.55;
const CROSSBOW_LOOSE_AIMED = 0.1;
// seconds between the pushes of dwarves who strike together: at the same moment, pushes from opposite sides would cancel out
const RALLY_PUSHES = 0.07;
// the dwarves' attacks on the dragon, which wait for its answer before they play out
const DWARF_ATTACKS = new Set(["strike", "crossbow", "rally"]);

export const playMethods = {
    /**
     * Animates the effects of a move. `winner` is the side that just won, if any. The
     * dragon's own move starts at once (see update); while the dragon is on its way, the
     * rest waits until it has arrived, so it never bites, guards or takes a blow on the move.
     * `onStart(true)` runs when the rest starts; the true says that the board plays the sounds of
     * the blows itself, as they land (see cue).
     */
    play(fx, winner, reason, onStart) {
        const list = fx || [];
        // the figures show their wounds only as the blows land
        for (const f of list) {
            if (f.t === "wound") this.dragon.woundsDue++;
            if (f.t === "hit") this.dwarves[f.target].blowsDue++;
        }
        const move = list.find((f) => f.t === "dragon");
        if (move) this.dragon.nextFly = !!move.fly;
        const start = () => {
            onStart(true);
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
        // the dwarves this move kills: the blow that lands on them fells them
        const dying = new Set(list.filter((f) => f.t === "dead").map((f) => f.target));
        const pa = this.pendingAttack;
        const outcomes = pa ? list.filter((f) => (f.t === "hit" || f.t === "block") && pa.targets.includes(f.target)) : [];
        let delay = 0;
        if (pa && pa.k === "bite") {
            const target = pa.targets[0];
            const outcome = outcomes[0];
            if (outcome) {
                delay = this.resolveBite(target, outcome.t === "block", outcome.dmg, dying.has(target));
                handled.add(outcome);
                this.pendingAttack = null;
            } else if (attack) this.dragonRear(target);
        } else if (pa && pa.k === "fire") {
            // fire with nobody in its line has nothing to wait for
            if (outcomes.length || !pa.targets.length) {
                delay = this.resolveFire(pa.dir, outcomes, dying);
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
            if (f.t === "dragon" || f.t === "attack" || f.t === "dead") continue;
            else if (f.t === "net") {
                // the Netter throws once the dragon stands still, and the net flies when it leaves
                // his hand (see animateNet)
                const wait = this.dragonLandsIn();
                this.dragon.netAt = this.time + wait + NET_RELEASE;
                this.later(wait, () => {
                    this.faceDragon(2, true);
                    this.playDwarf(2, "Throw");
                    this.later(NET_RELEASE, () => this.cue("net"));
                });
            } else if (f.t === "hit")
                this.later(delay, () => {
                    this.strikeDwarf(f.target, dying.has(f.target), f.dmg);
                    this.popText(this.dwarves[f.target].figure, DWARF_HEIGHT + 0.3, "-" + f.dmg, "hurt");
                });
            else if (f.t === "block" && f.target >= 0)
                this.later(delay, () => {
                    this.blockDwarf(f.target);
                    this.dwarfReels(f.target, DWARF_BLOWS.guarded);
                    this.guardSparks(f.target);
                    this.cue("clang");
                    this.popText(this.dwarves[f.target].figure, DWARF_HEIGHT + 0.3, "Blocked", "blocked");
                });
            else if (f.t === "block") {
                // the dragon turns to the blow at once, and its wings are closed (GUARD_COVERED into its guard) when it lands
                const from = this.attackerPosition(pa);
                this.dragon.alert = from;
                this.later(Math.max(0, delay - GUARD_COVERED), () => this.dragonGuard(from));
                this.later(delay, () => {
                    this.dragonReels(from, DRAGON_BLOWS.guarded);
                    // and the weapons bounce off
                    if (pa?.k !== "crossbow")
                        for (const i of pa?.by || []) {
                            this.dwarfReels(i, DWARF_BLOWS.repelled);
                            this.weaponLands(i, "wings");
                        }
                    this.popText(this.dragon.figure, 1.7, "Guarded", "blocked");
                    this.cue("thud", 0.5);
                });
            }
            else if (f.t === "wound") {
                // several wounds from one hit rise one after another
                const n = wounds++;
                if (!n) {
                    this.dragonFallsWith(delay);
                    this.later(delay, () => this.dragonStruck(pa, list.filter((x) => x.t === "wound").length));
                }
                this.later(delay + n * 0.18, () => {
                    this.dragonWounded(f.area);
                    this.cue("strike");
                    this.popText(this.dragon.figure, 1.7, "-1 " + AREAS[f.area].name, "hurt");
                });
            }
            else if (f.t === "free" || f.t === "fury") this.dragonRoar();
        }
        // the dwarves cheer once the dragon lies still
        if (winner === DWARVES_SIDE) this.later(delay + FALL_IMPACT + 0.8, () => this.celebrate());
        if (winner === DRAGON_SIDE)
            // the dragon roars once its last attack has played out (a bite's throw, the fire's last flame)
            this.later(Math.max(1.0, delay + 0.5), () => {
                const roar = this.dragonRoar();
                // with every card spent, the hunt is over: the dragon leaves the valley once its roar dies away
                if (reason === "time") this.later(roar, () => this.dragonLeave());
            });
    },

    /** The blows of `attack` land on the dragon and deal it `wounds`: it reels from every dwarf who strikes, one after another. */
    dragonStruck(attack, wounds) {
        if (!attack?.by.length) return this.dragonReels(this.attackerPosition(attack), DRAGON_BLOWS.weapon(wounds));
        const blow = attack.k === "crossbow" ? DRAGON_BLOWS.bolt : DRAGON_BLOWS.weapon;
        attack.by.forEach((i, n) => {
            this.dragonReels(this.dwarves[i].figure.position, { ...blow(wounds / attack.by.length), late: n * RALLY_PUSHES });
            // where a bolt strikes, animateBolts knows
            if (attack.k !== "crossbow") this.weaponLands(i, "hide");
        });
    },

    /** A blow lands on dwarf `i`, deals him `wounds` and throws him back; the one that kills him (`dies`) fells him. */
    strikeDwarf(i, dies, wounds) {
        this.cue("strike");
        this.dwarves[i].blowsDue = Math.max(0, this.dwarves[i].blowsDue - 1);
        this.showHurt(i);
        if (dies) this.fellDwarf(i);
        else this.throwDwarf(i, wounds);
    },

    /** Whether the moves so far have played out: nobody is on his way, striking or reeling. A dragon that waits for the answer to its attack counts as done. */
    hasPlayedOut() {
        const D = this.dragon;
        const waiting = D.act && (D.act.kind === "rear" || D.act.kind === "inhale");
        if (this.timers.length || this.dragonWaiting() || (D.act && !waiting) || D.cast || D.states.current === "hurt") return false;
        return !this.dwarves.some((d) => d.move || d.knock || d.shake || d.lunge || d.duck);
    },

    /** The dwarves of `attack` turn to the dragon and get ready while it decides whether to guard: they draw back their weapons, and the Archer takes aim. */
    dwarvesReady(attack) {
        for (const i of attack.by) {
            if (attack.k === "crossbow") this.playDwarf(i, "2H_Ranged_Aiming", { hold: true });
            else this.swingDwarf(i, Infinity);
        }
    },

    /**
     * The dwarves of `attack` strike, or the Archer shoots. `aimed` says they got ready while
     * the dragon decided, so the Archer shoots at once; `guarded` says the dragon guards. Returns
     * the seconds until the blow lands.
     */
    dwarvesStrike(attack, aimed, guarded) {
        for (const i of attack.by) {
            if (attack.k !== "crossbow") {
                // he leaps in at the dragon as he swings, so the blow reaches it
                this.swingDwarf(i, STRIKE_LANDS);
                this.lungeDwarf(i, this.reachToDragon(i, attack, guarded, STRIKE_LANDS), STRIKE_LANDS, guarded);
            } else {
                // the Archer raises the crossbow to aim before the shot, and reloads after it
                const loose = aimed ? CROSSBOW_LOOSE_AIMED : CROSSBOW_LOOSE;
                if (!aimed) this.playDwarf(i, "2H_Ranged_Aiming", { hold: true });
                this.later(loose, () => {
                    this.playDwarf(i, "2H_Ranged_Shoot", { at: 0.25, fade: 0.06, then: ["Reload"] });
                    this.dwarfReels(i, DWARF_BLOWS.loosed);
                });
                this.shootBolt(i, loose, guarded);
            }
        }
        if (attack.k !== "crossbow") return STRIKE_LANDS;
        return (aimed ? CROSSBOW_LOOSE_AIMED : CROSSBOW_LOOSE) + BOLT_FLIGHT;
    },

    /** How far dwarf i leaps in and turns ({ reach, turn }) so that his strike lands on the dragon in `lands` seconds: on its hide, or on the wings it guards with. */
    reachToDragon(i, attack, guarded, lands) {
        return strikeReach(i, ...this.dragonStruckAs(i, guarded, this.attackerPosition(attack), lands));
    },

    /** How dwarf i's blow finds the dragon in `lands` seconds: [its clip, how far into it, how far to its left he stands (radians)]. `attackers` is where it turns its guard to. */
    dragonStruckAs(i, guarded, attackers, lands) {
        const D = this.dragon;
        const at = D.figure.position;
        const facing = guarded ? yawTowards(at, attackers) : D.targetYaw;
        const side = angleBetween(facing, yawTowards(at, this.dwarves[i].pos));
        if (guarded) return ["guard", GUARD_COVERED, side];
        const clip = this.isNetOn() ? "netted" : "idle";
        return [clip, D.actions[clip].time + lands, side];
    },

    /** Seconds until the dragon finishes the walk or flight it is on, 0 when it stands still. */
    dragonLandsIn() {
        const mv = this.dragon.move;
        if (!mv) return 0;
        const length = mv.fly ? FLIGHT_TIME : walkTime(mv.from.distanceTo(mv.to));
        return Math.max(0, 1 - mv.t) * length;
    },

    /** Where an attack on the dragon came from: the middle of the attacking dwarves, or, when they stand on opposite sides of it, the one it faces already. */
    attackerPosition(attack) {
        const by = attack && attack.by.length ? attack.by : this.dwarves.map((d, i) => i).filter((i) => !this.dwarves[i].dead);
        const at = new THREE.Vector3();
        for (const i of by) at.add(this.dwarves[i].pos);
        at.divideScalar(Math.max(1, by.length));
        const D = this.dragon;
        if (!by.length || at.distanceTo(D.figure.position) >= 0.1) return at;
        const off = by.map((i) => Math.abs(angleBetween(D.targetYaw, yawTowards(D.figure.position, this.dwarves[i].pos))));
        return this.dwarves[by[off.indexOf(Math.min(...off))]].pos.clone();
    },
};
