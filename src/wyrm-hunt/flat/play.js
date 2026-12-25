// What the flat board plays when a move is made: attacks, blocks, wounds and the closing scene.
// The methods are copied onto the board (see board2d.js).
import { AREAS, DIRS } from "../rules.js";
import { DRAGON_SIDE, DWARVES_SIDE, hexCentre } from "../board/geometry.js";
import { FLIGHT_TIME, HURT_TIME } from "./figures.js";

// all in seconds
export const FIRE_TIME = 1.0;
const BOLT_TIME = 0.28;
const NET_TIME = 0.5;
const POP_TIME = 1.4;

// The actions, as poses of the figures' sheets and how long each shows. FOREVER holds a pose
// until the next action.
const FOREVER = Infinity;
const BITE = [["rear", 0.18], ["bite", 0.4]];
const BITE_LANDS = 0.3;
const BREATHE = [["inhale", 0.35], ["breathe", FIRE_TIME]];
const FIRE_STARTS = 0.35;
const FIRE_LANDS = 0.7;
const ROAR = [["inhale", 0.2], ["roar", 0.9]];
const STRIKE = [["raise", 0.18], ["strike", 0.4]];
const STRIKE_LANDS = 0.28;
const GUARD = [["guard", 0.9]];
const HURT = [["hurt", HURT_TIME]];

export const playMethods = {
    /** Animates the effects of a move; `onStart` runs once the dragon stands on its hex (see the 3D board's play). */
    play(fx, winner, reason, onStart) {
        const list = fx || [];
        const move = list.find((f) => f.t === "dragon");
        if (move) {
            this.nextFly = !!move.fly;
            // update() starts the flight a moment later; the rest of the move waits for its landing
            if (move.fly) this.landsAt = this.time + FLIGHT_TIME;
        }
        const start = () => {
            onStart();
            this.playEffects(list, winner, reason);
        };
        if (this.dragonWaiting()) this.later(this.landsAt - this.time, start);
        else start();
    },

    /** Whether the dragon is still on its way to its hex. */
    dragonWaiting() {
        return this.time < this.landsAt;
    },

    /** Whether the moves so far have played out (see the 3D board's hasPlayedOut). */
    hasPlayedOut() {
        return !this.dragonWaiting() && !this.timers.length && !this.figures().some((figure) => figure.move || figure.lunge);
    },

    playEffects(list, winner, reason) {
        const delay = this.playAttack(list);

        // several wounds from one hit rise one after another
        let wounds = 0;
        for (const effect of list) {
            const figure = effect.target >= 0 ? this.dwarves[effect.target] : this.dragon;
            switch (effect.t) {
                case "hit":
                    this.later(delay, () => this.hurt(figure, "-" + effect.dmg));
                    break;
                case "wound":
                    this.later(delay + wounds++ * 0.18, () => this.hurt(this.dragon, "-1 " + AREAS[effect.area].name));
                    break;
                case "block":
                    // the guard is up just before the blow lands
                    this.later(Math.max(0, delay - 0.15), () => this.act(figure, GUARD));
                    this.later(delay, () => this.popText(figure, figure === this.dragon ? "Guarded" : "Blocked", "blocked"));
                    break;
                case "net":
                    this.throwNet();
                    break;
                case "free":
                case "fury":
                    this.act(this.dragon, ROAR);
            }
        }
        this.playEnding(winner, reason, delay);
    },

    /**
     * Plays the attack of a move. The blow falls once its outcome is known: when the defender may
     * still block, that comes with their answer. Returns the seconds until the blow lands.
     */
    playAttack(list) {
        const attack = list.find((effect) => effect.t === "attack");
        const fire = list.find((effect) => effect.t === "fire");
        if (attack) this.pendingAttack = { ...attack, dir: fire && fire.dir };
        const pending = this.pendingAttack;
        if (!pending) return 0;

        const hasOutcome = list.some((effect) => effect.t === "hit" || effect.t === "block" || effect.t === "wound");
        if (hasOutcome || !pending.targets.length) {
            this.pendingAttack = null;
            return this.strike(pending, list);
        }
        if (attack) this.getReady(pending);
        return 0;
    },

    throwNet() {
        const netter = this.dwarves[2];
        this.nettedAt = this.time + NET_TIME;
        this.act(netter, STRIKE, this.dragon.at);
        this.addEffect("net", NET_TIME, { from: { ...netter.at } });
    },

    /** The closing scene: the dwarves cheer, or the dragon roars once its last attack has landed. */
    playEnding(winner, reason, delay) {
        if (winner === DWARVES_SIDE) this.later(1.6, () => this.dwarves.forEach((dwarf) => (dwarf.cheerAt = this.time + dwarf.number * 0.12)));
        if (winner !== DRAGON_SIDE) return;
        this.later(delay + 1, () => {
            this.act(this.dragon, ROAR);
            // with every card spent the hunt is over: the dragon flies out of the valley
            if (reason === "time") this.later(1.1, () => this.leave());
        });
    },

    /** The attackers get ready and hold it, while the defender decides whether to block. */
    getReady(attack) {
        if (attack.k === "bite") this.act(this.dragon, [["rear", FOREVER]], this.dwarves[attack.targets[0]].at);
        else if (attack.k === "fire") this.act(this.dragon, [["inhale", FOREVER]], this.alongFire(attack.dir, 1));
        else for (const i of attack.by) this.act(this.dwarves[i], [["raise", FOREVER]], this.dragon.at);
    },

    /** Plays the blow of an attack that has the outcomes in `list`; returns the seconds until it lands. */
    strike(attack, list) {
        if (attack.k === "fire") {
            // the last in the line turns the fire aside if he blocks: how many hexes away he stands, or none does
            const step = hexCentre(...DIRS[attack.dir]).length();
            const away = (i) => Math.hypot(this.dwarves[i].at.x - this.dragon.at.x, this.dwarves[i].at.z - this.dragon.at.z) / step;
            const last = attack.targets.reduce((a, b) => (away(b) > away(a) ? b : a), attack.targets[0]);
            const guard = list.some((effect) => effect.t === "block" && effect.target === last) ? away(last) : Infinity;
            this.act(this.dragon, BREATHE, this.alongFire(attack.dir, 1));
            this.later(FIRE_STARTS, () => this.addEffect("fire", FIRE_TIME, { dir: attack.dir, guard }));
            return FIRE_LANDS;
        }
        if (attack.k === "bite") {
            const { at } = this.dwarves[attack.targets[0]];
            this.act(this.dragon, BITE, at);
            this.lunge(this.dragon, at, BITE_LANDS);
            return BITE_LANDS;
        }
        for (const i of attack.by) {
            const dwarf = this.dwarves[i];
            this.act(dwarf, STRIKE, this.dragon.at);
            if (attack.k === "crossbow") this.later(STRIKE[0][1], () => this.addEffect("bolt", BOLT_TIME, { from: { ...dwarf.at } }));
            else this.lunge(dwarf, this.dragon.at, STRIKE_LANDS);
        }
        return attack.k === "crossbow" ? STRIKE[0][1] + BOLT_TIME : STRIKE_LANDS;
    },

    /** The point `steps` hexes from the dragon in fire direction `dir`. */
    alongFire(dir, steps) {
        const step = hexCentre(...DIRS[dir]);
        const { x, z } = this.dragon.at;
        return { x: x + step.x * steps, z: z + step.z * steps };
    },

    hurt(figure, text) {
        figure.hurtAt = this.time;
        this.act(figure, HURT);
        this.popText(figure, text, "hurt");
    },

    /** A word or number that rises from a figure and fades, e.g. "-2" or "Blocked". */
    popText(figure, text, kind) {
        const el = document.createElement("div");
        el.className = "pop-text " + kind;
        el.textContent = text;
        // for less motion they do not rise, but stand one above the other
        el.style.setProperty("--below", this.pops.filter((p) => p.figure === figure).length);
        this.labels.appendChild(el);
        const pop = { el, figure };
        this.pops.push(pop);
        this.later(POP_TIME, () => {
            el.remove();
            this.pops.splice(this.pops.indexOf(pop), 1);
        });
    },
};
