// The flat board: what the game shows when the browser has no working WebGL for the 3D board.
// It draws pictures of the 3D board's own valley and figures (baked by flat/bake.mjs) on plain
// 2D canvases, from one fixed camera, so it needs no graphics card.
//
// It answers the same calls as the 3D board (board3d.js), so the rest of the game does not
// know which of the two it has.

import { ALL_HEXES, AREAS, DIRS } from "./rules.js";
import { BOARD_RADIUS, DRAGON_SIDE, DWARVES_SIDE, hexCentre, hexDistance, hexRound, smooth, SQRT3 } from "./board/geometry.js";
import { fillLabel, makeLabel, setHidden } from "./board/labels.js";
import { FIT_GAP, freeArea } from "./board/layout.js";
import { DETAIL, DRAGON_SHEET, DWARF_SHEET, FACINGS, FLIGHT_SHEET, project, unproject, VALLEY } from "./flat/camera.js";
import { PICTURES } from "./flat/pictures.js";

const DRAGON = -1; // the dragon's number among the figures; the dwarves are 0 to 2
const DRAGON_TAG_HEIGHT = 1.9;
const DWARF_TAG_HEIGHT = 1.35;

/** The ground just inside each corner of each board hex, as [x, z]: what must stay free to tap. */
const HEX_CORNERS = ALL_HEXES.flatMap(([q, r]) => {
    const { x, z } = hexCentre(q, r);
    return [0, 1, 2, 3, 4, 5].map((k) => [x + 0.85 * Math.cos((Math.PI / 3) * k), z + 0.85 * Math.sin((Math.PI / 3) * k)]);
});

// all in seconds
const STEP_TIME = 0.6; // per hex walked
const FLIGHT_TIME = 1.2;
const WING_BEAT = 0.5;
const WALK_CYCLE = 0.6;
const LUNGE_TIME = 0.45;
const FIRE_TIME = 1.0;
const BOLT_TIME = 0.28;
const NET_TIME = 0.5;
const HURT_TIME = 0.45;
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
const DRAGON_FALLS = [["fall0", 0.22], ["fall1", 0.22]];
const DWARF_FALLS = [["fall0", 0.2]];

/** The pixels of the two canvases together cost the processor time, so very fine screens get at most this many each. */
const MOST_PIXELS = 3_500_000;
/** ms between frames while nothing moves but breathing figures and pulsing hexes. */
const IDLE_FRAME = 50;

/**
 * Creates the board inside `stage` and resolves once its pictures are loaded.
 *
 * @param {HTMLElement} stage element to fill; the board adds its canvases and a label layer to it
 * @param {{dwarves: {name: string, letter: string, colour: string}[], onModel?: (loaded: number, total: number) => void}} options
 */
export async function create(stage, options) {
    const names = Object.keys(PICTURES).filter((name) => !name.startsWith("card-"));
    let loaded = 0;
    const load = async (name) => {
        const image = new Image();
        image.src = PICTURES[name];
        await image.decode();
        loaded++;
        options.onModel?.(loaded, names.length);
        return [name, image];
    };
    const images = Object.fromEntries(await Promise.all(names.map(load)));
    return new FlatBoard(stage, options, images);
}

class FlatBoard {
    constructor(stage, options, images) {
        this.stage = stage;
        this.options = options;
        this.images = images;
        this.view = null;
        this.time = 0;
        this.lastTick = performance.now();
        this.lastDrawn = 0;
        this.active = false;
        this.changed = true;
        // the card pictures come ready-made
        this.artDone = true;
        // effects still to come, and the ones showing now
        this.timers = [];
        this.effects = [];
        this.pops = [];
        this.pendingAttack = null;
        this.landsAt = 0;
        this.nettedAt = 0;
        this.nextFly = false;

        // the valley never changes, so it has a canvas of its own under the figures'
        this.valley = this.addCanvas();
        this.canvas = this.addCanvas();
        this.labels = document.createElement("div");
        this.labels.className = "board3d-labels";
        stage.appendChild(this.labels);

        const figure = (number, label) => ({ number, label, visible: false, ...newState() });
        this.dragon = figure(DRAGON, makeLabel(this.labels, "dragon"));
        this.dwarves = options.dwarves.map((info, i) => figure(i, makeLabel(this.labels, "dwarf", info)));
        this.hint = { el: document.createElement("div"), at: null };
        this.hint.el.className = "board-hint";
        this.hint.el.hidden = true;
        this.labels.appendChild(this.hint.el);

        this.loop = this.loop.bind(this);
        this.resize();
        this.setActive(true);
    }

    addCanvas() {
        const canvas = document.createElement("canvas");
        canvas.className = "board3d";
        this.stage.appendChild(canvas);
        return canvas;
    }

    /** Runs or stops the frames. The lobby covers the board, so it stops there. */
    setActive(active) {
        if (active === this.active) return;
        this.active = active;
        if (!active) {
            cancelAnimationFrame(this.frame);
            this.resetEnding();
            return;
        }
        this.lastTick = performance.now();
        this.changed = true;
        this.frame = requestAnimationFrame(this.loop);
    }

    /** The pictures show one light, so the theme changes nothing. */
    setTheme() {}

    /** The picture for a card option or a side ("side0", "side1"). */
    cardArt(kind) {
        return PICTURES["card-" + kind] || null;
    }

    /* ---- where things are on screen ------------------------------------------------------------ */

    /** Fits the board between what covers the screen, and draws the valley for the new size. */
    resize() {
        const w = this.stage.clientWidth;
        const h = this.stage.clientHeight;
        this.width = w;
        this.height = h;
        this.rect = this.stage.getBoundingClientRect();
        if (!w || !h) return;

        this.fitBoard(freeArea(w, h));

        this.ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(MOST_PIXELS / (w * h)));
        for (const canvas of [this.valley, this.canvas]) {
            canvas.width = Math.round(w * this.ratio);
            canvas.height = Math.round(h * this.ratio);
            canvas.style.width = w + "px";
            canvas.style.height = h + "px";
        }
        this.drawValley();
        this.changed = true;
    }

    /** Makes the board as large as fits the free area with every hex clear of the covered corners. */
    fitBoard({ top, bottom, covered }) {
        const edge = (BOARD_RADIUS + 0.5) * SQRT3;
        const far = project(0, 0, -edge).y;
        const near = project(0, 0, edge).y;
        // the board is widest at the near corner of its side hexes
        const halfWidth = project(1.5 * BOARD_RADIUS + 1, 0, SQRT3).x;
        const middle = this.width / 2;
        const largest = Math.min((bottom - top) / (near - far), (this.width * 0.97) / 2 / halfWidth);

        // in the middle if it can be, else higher or further left
        for (let unit = largest; unit > largest / 2; unit *= 0.98) {
            const highest = top - far * unit;
            const lowest = bottom - near * unit;
            const leftmost = FIT_GAP + halfWidth * unit;
            for (const y of [(highest + lowest) / 2, highest]) {
                for (const x of [middle, (middle + leftmost) / 2, leftmost]) {
                    Object.assign(this, { unit, originX: Math.min(x, middle), originY: y });
                    if (!covered.some((box) => this.boardReaches(box))) return;
                }
            }
        }
    }

    /** Whether a corner of a hex lies in the box, which goes down from `top`. */
    boardReaches({ left, right, top }) {
        return HEX_CORNERS.some(([cornerX, cornerZ]) => {
            const { x, y } = this.toScreen(cornerX, 0, cornerZ);
            return x > left && x < right && y > top;
        });
    }

    drawValley() {
        const { width, height, ratio, unit } = this;
        const c = this.valley.getContext("2d", { alpha: false });
        c.setTransform(ratio, 0, 0, ratio, 0, 0);
        c.imageSmoothingQuality = "high";
        c.fillStyle = "#000";
        c.fillRect(0, 0, width, height);
        const halfWidth = VALLEY.halfWidth * unit;
        const halfHeight = VALLEY.halfHeight * unit;
        c.drawImage(this.images.valley, this.originX - halfWidth, this.originY - halfHeight, 2 * halfWidth, 2 * halfHeight);

        // darker towards the screen's corners, like the 3D board
        c.setTransform(ratio * width, 0, 0, ratio * height, 0, 0);
        const shade = c.createRadialGradient(0.5, 0.5, 0.3, 0.5, 0.5, 0.75);
        shade.addColorStop(0, "rgba(0, 0, 0, 0)");
        shade.addColorStop(0.5, "rgba(0, 0, 0, 0.22)");
        shade.addColorStop(1, "rgba(0, 0, 0, 0.62)");
        c.fillStyle = shade;
        c.fillRect(0, 0, 1, 1);
    }

    /** The point of the board (x, height, z) in the stage's pixels, and the pixels of one unit there. */
    toScreen(x, height, z) {
        const at = project(x, height, z);
        return { x: this.originX + at.x * this.unit, y: this.originY + at.y * this.unit, unit: at.scale * this.unit };
    }

    /** Where the centre of hex (q, r) shows on screen, in client coordinates. */
    screenOf(q, r) {
        const { x, z } = hexCentre(q, r);
        const at = this.toScreen(x, 0, z);
        return [this.rect.left + at.x, this.rect.top + at.y];
    }

    /**
     * The board hex under a pointer, or null. A figure stands in front of the hexes behind it,
     * but the ground wins when it shows a target hex, unless the figure is a target itself.
     */
    hexAt(clientX, clientY) {
        const x = clientX - this.rect.left;
        const y = clientY - this.rect.top;
        const ground = unproject((x - this.originX) / this.unit, (y - this.originY) / this.unit);
        const q = ground.x / 1.5;
        const groundHex = hexRound(q, ground.z / SQRT3 - q / 2);
        const onGround = hexDistance(groundHex[0], groundHex[1]) <= BOARD_RADIUS ? groundHex : null;

        const front = this.figures()
            .filter((figure) => {
                const isDragon = figure === this.dragon;
                const foot = this.toScreen(figure.at.x, 0, figure.at.z);
                const halfWidth = (isDragon ? 0.85 : 0.45) * foot.unit;
                const head = this.toScreen(figure.at.x, isDragon ? 1.5 : 1.15, figure.at.z);
                return Math.abs(x - foot.x) <= halfWidth && y <= foot.y + halfWidth * 0.7 && y >= head.y;
            })
            .pop();
        if (!front || !this.view) return onGround;
        const isTarget = this.view.targetDwarves.includes(front.number);
        const groundIsTarget = onGround && this.view.targetHexes.some((h) => h[0] === onGround[0] && h[1] === onGround[1]);
        return groundIsTarget && !isTarget ? onGround : front.hex;
    }

    /** The figures on the board, the farthest first. */
    figures() {
        return [this.dragon, ...this.dwarves].filter((figure) => figure.visible && figure.at).sort((a, b) => a.at.z - b.at.z);
    }

    /* ---- what the game shows --------------------------------------------------------------------- */

    /** Shows a game state; takes what the 3D board's update() takes. */
    update(view) {
        const first = !this.view || view.snap;
        const threats = view.threats || [];
        this.view = view;
        this.changed = true;

        const D = this.dragon;
        D.visible = !!view.dragon;
        if (view.dragon) {
            const { left } = view.dragon;
            this.placeFigure(D, view.dragon.pos, first, this.nextFly);
            this.nextFly = false;
            this.setDown(D, left <= 0, first, 0.9);
            fillLabel(D.label, { text: String(left), title: left + " wounds until the dragon falls", threats: threats.filter((t) => t.target === DRAGON) });
        }
        setHidden(D.label, !view.dragon);

        view.dwarves.forEach((v, i) => {
            const d = this.dwarves[i];
            d.visible = !!v.pos;
            setHidden(d.label, !v.pos || !v.alive);
            if (!v.pos) {
                d.at = d.hex = null;
                return;
            }
            this.placeFigure(d, v.pos, first || v.ghost, false);
            this.setDown(d, !v.alive, first, 0.6);
            const info = this.options.dwarves[i];
            fillLabel(d.label, { letter: info.letter, text: String(v.hp), title: info.name + ": " + v.hp + " health", threats: threats.filter((t) => t.target === i) });
        });
    }

    /** Stands a figure on hex `pos`: at once, or on its way there from where it is. */
    placeFigure(figure, pos, atOnce, fly) {
        const isThere = figure.hex && figure.hex[0] === pos[0] && figure.hex[1] === pos[1];
        if (isThere && !atOnce) return;
        const to = hexCentre(pos[0], pos[1]);
        figure.hex = pos.slice();
        if (!figure.at || atOnce) {
            figure.at = { x: to.x, y: 0, z: to.z };
            figure.move = null;
            return;
        }
        const hexes = Math.hypot(to.x - figure.at.x, to.z - figure.at.z) / SQRT3;
        // the dragon also flaps to a hex nearby, only lower and quicker
        const isDragon = figure === this.dragon;
        const length = fly ? FLIGHT_TIME : STEP_TIME * Math.max(1, hexes) * (isDragon ? 0.9 : 1);
        figure.move = { from: { ...figure.at }, to: { x: to.x, z: to.z }, start: this.time, length, height: fly ? 1.7 : isDragon ? 0.45 : 0 };
        figure.act = null;
        if (isDragon) this.landsAt = this.time + length;
    }

    /** Lays a figure down, `delay` seconds after the blow, or stands it up again. */
    setDown(figure, down, atOnce, delay) {
        if (!down || atOnce) {
            figure.down = figure.falling = down;
            return;
        }
        if (figure.falling) return;
        figure.falling = true;
        const fall = figure === this.dragon ? DRAGON_FALLS : DWARF_FALLS;
        this.later(delay, () => this.act(figure, fall));
        this.later(delay + lengthOf(fall), () => {
            figure.down = true;
            this.addEffect("dust", 0.7, { at: { ...figure.at } });
        });
    }

    /** Shows a bobbing arrow with a word over hex `at`, or hides it when `at` is null. */
    showHint(at, text) {
        this.hint.at = at ? hexCentre(at[0], at[1]) : null;
        setHidden(this.hint.el, !at);
        if (at && this.hint.el.textContent !== text) this.hint.el.textContent = text;
        this.changed = true;
    }

    /** Rings the dwarves of `list` for a moment, for "pick one of these". */
    pulseDwarves(list) {
        for (const i of list) this.addEffect("ring", 0.7, { figure: this.dwarves[i] });
    }

    /* ---- the effects of a move ------------------------------------------------------------------- */

    /** Animates the effects of a move; `onStart` runs once the dragon has landed (see the 3D board's play). */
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
    }

    /** Whether the dragon is still in the air. */
    dragonWaiting() {
        return this.time < this.landsAt;
    }

    playEffects(list, winner, reason) {
        const attack = list.find((f) => f.t === "attack");
        const fire = list.find((f) => f.t === "fire");
        if (attack) this.pendingAttack = { ...attack, dir: fire && fire.dir };
        const outcomes = list.filter((f) => f.t === "hit" || f.t === "block" || f.t === "wound");
        const pending = this.pendingAttack;
        let delay = 0;
        if (pending && (outcomes.length || !pending.targets.length)) {
            delay = this.strike(pending);
            this.pendingAttack = null;
        } else if (pending && attack) this.getReady(pending);

        let wounds = 0;
        for (const f of list) {
            const figure = f.target >= 0 ? this.dwarves[f.target] : this.dragon;
            const isDwarf = figure !== this.dragon;
            if (f.t === "hit") this.later(delay, () => this.hurt(figure, "-" + f.dmg));
            else if (f.t === "block") {
                // the guard is up just before the blow lands
                this.later(Math.max(0, delay - 0.15), () => this.act(figure, GUARD));
                this.later(delay, () => this.popText(figure, isDwarf ? "Blocked" : "Guarded", "blocked"));
            }
            // several wounds from one hit rise one after another
            else if (f.t === "wound") this.later(delay + wounds++ * 0.18, () => this.hurt(this.dragon, "-1 " + AREAS[f.area].name));
            else if (f.t === "net") {
                const netter = this.dwarves[2];
                this.nettedAt = this.time + NET_TIME;
                this.act(netter, STRIKE, this.dragon.at);
                this.addEffect("net", NET_TIME, { from: { ...netter.at } });
            } else if (f.t === "free" || f.t === "fury") this.act(this.dragon, ROAR);
        }
        if (winner === DWARVES_SIDE) this.later(1.6, () => this.dwarves.forEach((d) => (d.cheerAt = this.time + d.number * 0.12)));
        if (winner === DRAGON_SIDE)
            this.later(delay + 1, () => {
                this.act(this.dragon, ROAR);
                // with every card spent the hunt is over: the dragon flies out of the valley
                if (reason === "time") this.later(1.1, () => this.leave());
            });
    }

    /** The attackers get ready and hold it, while the defender decides whether to block. */
    getReady(attack) {
        if (attack.k === "bite") this.act(this.dragon, [["rear", FOREVER]], this.dwarves[attack.targets[0]].at);
        else if (attack.k === "fire") this.act(this.dragon, [["inhale", FOREVER]], this.alongFire(attack.dir, 1));
        else for (const i of attack.by) this.act(this.dwarves[i], [["raise", FOREVER]], this.dragon.at);
    }

    /** Plays the blow of an attack; returns the seconds until it lands. */
    strike(attack) {
        if (attack.k === "fire") {
            this.act(this.dragon, BREATHE, this.alongFire(attack.dir, 1));
            this.later(FIRE_STARTS, () => this.addEffect("fire", FIRE_TIME, { dir: attack.dir }));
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
    }

    /** The point `steps` hexes from the dragon in fire direction `dir`. */
    alongFire(dir, steps) {
        const step = hexCentre(...DIRS[dir]);
        const { x, z } = this.dragon.at;
        return { x: x + step.x * steps, z: z + step.z * steps };
    }

    /** Plays `poses` on a figure, turned `towards` a point, or else the way it already looks. */
    act(figure, poses, towards = null) {
        if (!figure.at || figure.down) return;
        const angle = towards ? angleTo(figure.at, towards) : this.angleOf(figure);
        figure.act = { poses, start: this.time, angle };
    }

    /** Throws a figure towards `to` and back; it is nearest `lands` seconds from now. */
    lunge(figure, to, lands) {
        if (figure.at && to) figure.lunge = { x: to.x - figure.at.x, z: to.z - figure.at.z, start: this.time + lands - LUNGE_TIME / 2 };
    }

    hurt(figure, text) {
        figure.hurtAt = this.time;
        this.act(figure, HURT);
        this.popText(figure, text, "hurt");
    }

    /** The dragon flies away over the far edge. */
    leave() {
        const { x, z } = this.dragon.at;
        this.dragon.act = null;
        this.dragon.move = { from: { ...this.dragon.at }, to: { x: x * 2 + 3, z: z - 16 }, start: this.time, length: 2.6, height: 5, isLeaving: true };
        setHidden(this.dragon.label, true);
    }

    /** A word or number that rises from a figure and fades, e.g. "-2" or "Blocked". */
    popText(figure, text, kind) {
        const el = document.createElement("div");
        el.className = "pop-text " + kind;
        el.textContent = text;
        this.labels.appendChild(el);
        const pop = { el, figure };
        this.pops.push(pop);
        this.later(POP_TIME, () => {
            el.remove();
            this.pops.splice(this.pops.indexOf(pop), 1);
        });
    }

    addEffect(kind, length, details) {
        this.effects.push({ kind, length, start: this.time, ...details });
        this.changed = true;
    }

    /** Drops whatever the last game left on the board, so the next update() shows its game as it stands. */
    resetEnding() {
        this.view = null;
        this.timers = [];
        this.effects = [];
        this.pendingAttack = null;
        this.landsAt = 0;
        this.nettedAt = 0;
        this.nextFly = false;
        for (const p of this.pops) p.el.remove();
        this.pops = [];
        for (const figure of [this.dragon, ...this.dwarves]) Object.assign(figure, newState());
    }

    /** Runs `fn` after `seconds` of the board's clock, which stops while the board does. */
    later(seconds, fn) {
        this.timers.push({ at: this.time + seconds, fn });
        this.timers.sort((a, b) => a.at - b.at);
    }

    /* ---- frames ---------------------------------------------------------------------------------- */

    loop(now) {
        this.frame = requestAnimationFrame(this.loop);
        // a page that was hidden goes on from where it stopped
        this.time += Math.min((now - this.lastTick) / 1000, 0.1);
        this.lastTick = now;
        while (this.timers.length && this.timers[0].at <= this.time) this.timers.shift().fn();
        if (!this.view || !this.width) return;

        this.effects = this.effects.filter((e) => this.time < e.start + e.length);
        const isBusy = (f) => f.move || f.lunge || f.act || this.time < f.hurtAt + HURT_TIME || f.cheerAt;
        const moving = this.effects.length > 0 || this.timers.length > 0 || this.figures().some(isBusy);
        if (!this.changed && !moving && now - this.lastDrawn < IDLE_FRAME) return;
        this.changed = false;
        this.lastDrawn = now;
        for (const figure of this.figures()) this.moveFigure(figure);
        this.draw();
        this.placeLabels();
    }

    /** Takes a figure one frame further along its way. */
    moveFigure(figure) {
        const { move, lunge, act } = figure;
        if (lunge && this.time > lunge.start + LUNGE_TIME) figure.lunge = null;
        if (act && this.time > act.start + lengthOf(act.poses)) figure.act = null;
        if (!move) return;
        const t = Math.min(1, (this.time - move.start) / move.length);
        const s = move.height ? smooth(t) : t;
        figure.at.x = move.from.x + (move.to.x - move.from.x) * s;
        figure.at.z = move.from.z + (move.to.z - move.from.z) * s;
        figure.at.y = move.isLeaving ? move.height * s : move.height * Math.sin(Math.PI * t);
        if (t < 1) return;
        figure.move = null;
        if (move.isLeaving) figure.visible = false;
        else if (move.height > 1) this.addEffect("dust", 0.6, { at: { ...figure.at } });
    }

    /** The pose a figure shows now: the name of a row in its sheet. */
    poseOf(figure) {
        if (figure.down) return "fallen";
        if (figure.move) {
            const cycle = figure === this.dragon ? ["fly", WING_BEAT] : ["walk", WALK_CYCLE];
            return cycle[0] + (Math.floor(((this.time - figure.move.start) / cycle[1]) * 4) % 4);
        }
        if (figure.act) {
            let t = this.time - figure.act.start;
            for (const [pose, length] of figure.act.poses) {
                if (t < length) return pose;
                t -= length;
            }
        }
        const isNetted = figure === this.dragon && this.view.dragon && this.view.dragon.netted && this.time >= this.nettedAt;
        return isNetted ? "netted" : "idle";
    }

    /** Where a figure looks, as an angle from straight towards the viewer: where it goes, what it does something to, or its nearest enemy. */
    angleOf(figure) {
        if (figure.move) return angleTo(figure.move.from, figure.move.to);
        if (figure.act) return figure.act.angle;
        const enemies = (figure === this.dragon ? this.dwarves.filter((d) => d.visible && !d.down) : [this.dragon]).filter((e) => e.at);
        if (!enemies.length) return figure === this.dragon ? 0 : Math.PI;
        const distance = (e) => Math.hypot(e.at.x - figure.at.x, e.at.z - figure.at.z);
        return angleTo(figure.at, enemies.reduce((a, b) => (distance(b) < distance(a) ? b : a)).at);
    }

    /* ---- drawing --------------------------------------------------------------------------------- */

    draw() {
        const c = this.canvas.getContext("2d");
        c.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        c.clearRect(0, 0, this.width, this.height);
        c.imageSmoothingQuality = "high";
        this.drawHexes(c);
        const progress = (e) => (this.time - e.start) / e.length;
        for (const e of this.effects) if (e.kind === "ring") this.drawGroundRing(c, e.figure, 0.5 + 0.9 * progress(e), `rgba(127, 224, 255, ${0.9 * (1 - progress(e))})`);

        // the plan of a move: a fainter copy of the dwarf where it would take him
        this.view.dwarves.forEach((v, i) => {
            if (!v.pos || !v.preview) return;
            const { x, z } = hexCentre(v.preview[0], v.preview[1]);
            this.drawFigure(c, { ...this.dwarves[i], ...newState(), at: { x, y: 0, z }, visible: true }, 0.55);
        });
        for (const figure of this.figures()) this.drawFigure(c, figure, figure !== this.dragon && this.view.dwarves[figure.number].ghost ? 0.75 : 1);

        for (const e of this.effects) {
            if (e.kind === "fire") this.drawFire(c, e, progress(e));
            else if (e.kind === "bolt") this.drawBolt(c, e, progress(e));
            else if (e.kind === "net") this.drawNet(c, e, progress(e));
            else if (e.kind === "dust") this.drawDust(c, e, progress(e));
        }
    }

    /** Lights the hexes the player can pick, points at, or could reach. */
    drawHexes(c) {
        const { view } = this;
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 4);
        const picked = view.pickedDwarves || [];
        const isHover = (h) => view.hover && h[0] === view.hover[0] && h[1] === view.hover[1];
        const isTarget = (h) => view.targetHexes.some((t) => t[0] === h[0] && t[1] === h[1]);

        for (const h of view.reachHexes || []) if (!isTarget(h) && !isHover(h)) this.fillHex(c, h, "rgba(127, 224, 255, 0.24)");
        for (const h of view.targetHexes) this.fillHex(c, h, `rgba(127, 224, 255, ${0.36 + 0.2 * pulse + (isHover(h) ? 0.2 : 0)})`);
        if (view.hover && !isTarget(view.hover)) this.fillHex(c, view.hover, "rgba(255, 255, 255, 0.25)");
        for (const i of picked) if (view.dwarves[i].pos) this.fillHex(c, view.dwarves[i].pos, "rgba(255, 201, 74, 0.6)");

        for (const i of view.reachDwarves || []) this.drawGroundRing(c, this.dwarves[i], 0.6, "rgba(255, 211, 110, 0.45)");
        for (const i of view.targetDwarves) if (!picked.includes(i)) this.drawGroundRing(c, this.dwarves[i], 0.6 + 0.04 * pulse, `rgba(255, 211, 110, ${0.55 + 0.45 * pulse})`);
    }

    fillHex(c, [q, r], colour) {
        const centre = hexCentre(q, r);
        c.beginPath();
        for (let k = 0; k < 6; k++) {
            const angle = (Math.PI / 3) * k;
            const at = this.toScreen(centre.x + 0.9 * Math.cos(angle), 0, centre.z + 0.9 * Math.sin(angle));
            c.lineTo(at.x, at.y);
        }
        c.closePath();
        c.fillStyle = colour;
        c.fill();
    }

    /** A ring lying on the ground around a figure. */
    drawGroundRing(c, figure, radius, colour) {
        if (!figure.at) return;
        const at = this.toScreen(figure.at.x, 0, figure.at.z);
        const flatness = project(0, 0, 1).y;
        c.beginPath();
        c.ellipse(at.x, at.y, radius * at.unit, radius * flatness * at.unit, 0, 0, 2 * Math.PI);
        c.lineWidth = 0.09 * at.unit;
        c.strokeStyle = colour;
        c.stroke();
    }

    /** Draws a figure in its pose, from its sheet. */
    drawFigure(c, figure, opacity) {
        const isDragon = figure === this.dragon;
        const pose = this.poseOf(figure);
        const isFlying = pose.startsWith("fly");
        const sheet = isFlying ? FLIGHT_SHEET : isDragon ? DRAGON_SHEET : DWARF_SHEET;
        const image = this.images[isFlying ? "flight" : isDragon ? "dragon" : "dwarf" + figure.number];
        const angle = this.angleOf(figure);
        const column = nearestFacing(angle);
        const row = Object.keys(sheet.poses).indexOf(pose);
        const cell = Math.round(2 * sheet.halfSize * DETAIL);

        let { x, z } = figure.at;
        const { y } = figure.at;
        const lungeTime = figure.lunge ? (this.time - figure.lunge.start) / LUNGE_TIME : -1;
        if (lungeTime > 0) {
            const reach = 0.35 * Math.sin(Math.PI * Math.min(1, lungeTime));
            x += figure.lunge.x * reach;
            z += figure.lunge.z * reach;
        }
        const sinceHurt = (this.time - figure.hurtAt) / HURT_TIME;
        const isHurt = sinceHurt < 1;
        if (isHurt) x += 0.12 * Math.sin(sinceHurt * 6 * Math.PI) * (1 - sinceHurt);
        const sinceCheer = figure.cheerAt ? this.time - figure.cheerAt : -1;
        const hop = sinceCheer > 0 && !figure.down ? 0.35 * Math.abs(Math.sin(sinceCheer * 6)) * Math.max(0, 1 - sinceCheer / 3) : 0;

        if (isFlying) this.drawFlightShadow(c, figure.at);
        const foot = this.toScreen(x, y + hop, z);
        const half = sheet.halfSize * foot.unit;
        const lift = sheet.lift * foot.unit;
        // a slow breath: the figure stretches a little from its base up
        const breath = pose === "idle" ? 1 + 0.012 * Math.sin(this.time * 2.2 + figure.number * 1.7) : 1;
        const paint = () => c.drawImage(image, column * cell, row * cell, cell, cell, -half, -lift - half, 2 * half, 2 * half);
        c.save();
        c.translate(foot.x, foot.y);
        c.scale(angle < 0 ? -1 : 1, breath);
        c.globalAlpha = opacity;
        paint();
        if (isHurt) {
            // a flash of light over the picture's own shape
            c.globalCompositeOperation = "lighter";
            c.globalAlpha = 0.6 * (1 - sinceHurt);
            paint();
        }
        c.restore();
    }

    /** The shadow on the ground under the flying dragon: smaller and fainter the higher it is. */
    drawFlightShadow(c, { x, y, z }) {
        const at = this.toScreen(x, 0, z);
        const radius = (1.1 - 0.12 * Math.min(y, 4)) * at.unit;
        this.drawGlow(c, at, radius, project(0, 0, 1).y, `rgba(10, 12, 4, ${0.55 - 0.08 * Math.min(y, 4)})`, "rgba(10, 12, 4, 0)");
    }

    /** A soft round spot, pressed flat by `flatness`. */
    drawGlow(c, at, radius, flatness, inner, outer) {
        c.save();
        c.translate(at.x, at.y);
        c.scale(1, flatness);
        const glow = c.createRadialGradient(0, 0, 0, 0, 0, radius);
        glow.addColorStop(0, inner);
        glow.addColorStop(1, outer);
        c.fillStyle = glow;
        c.fillRect(-radius, -radius, 2 * radius, 2 * radius);
        c.restore();
    }

    /** The dragon's fire: flames that shoot along its line of hexes, white-hot at first and red as they burn out. */
    drawFire(c, { dir }, t) {
        const from = this.dragon.at;
        const step = hexCentre(...DIRS[dir]);
        const along = this.alongFire(dir, 1.6);
        c.save();
        c.globalCompositeOperation = "lighter";
        // the light it throws on the ground
        const strength = Math.min(1, t * 5, (1 - t) * 3);
        const lit = this.toScreen(along.x, 0, along.z);
        this.drawGlow(c, lit, 2.6 * lit.unit, 0.75, `rgba(255, 120, 30, ${0.4 * strength})`, "rgba(255, 80, 0, 0)");
        const flames = 70;
        for (let i = 0; i < flames; i++) {
            // each flame leaves the mouth at its own moment and lives for a third of the burst
            const age = (t - (i / flames) * 0.64) / 0.36;
            if (age <= 0 || age >= 1) continue;
            const spread = scatter(i) * 0.95 * age;
            const reach = 0.55 + (2.1 + 0.5 * scatter(i + 500)) * age;
            const at = this.toScreen(from.x + step.x * reach - step.z * spread, 0.85 - 0.45 * age, from.z + step.z * reach + step.x * spread);
            const radius = (0.13 + 0.4 * age) * at.unit;
            const fade = 0.85 * (1 - age * age);
            this.drawGlow(c, at, radius, 1, `rgba(255, ${Math.round(225 - 135 * age)}, ${Math.round(140 - 120 * age)}, ${fade})`, "rgba(210, 40, 0, 0)");
        }
        c.restore();
    }

    /** The Archer's bolt on its way to the dragon. */
    drawBolt(c, { from }, t) {
        const to = this.dragon.at;
        const point = (s) => this.toScreen(from.x + (to.x - from.x) * s, 0.6 + 0.2 * s, from.z + (to.z - from.z) * s);
        const tail = point(Math.max(0, t - 0.18));
        const head = point(t);
        c.lineCap = "round";
        for (const [width, colour] of [
            [0.1, "rgba(30, 18, 8, 0.8)"],
            [0.05, "#f0d9a8"],
        ]) {
            c.lineWidth = width * head.unit;
            c.strokeStyle = colour;
            c.beginPath();
            c.moveTo(tail.x, tail.y);
            c.lineTo(head.x, head.y);
            c.stroke();
        }
    }

    /** The Netter's net, spinning open on its way to the dragon. */
    drawNet(c, { from }, t) {
        const to = this.dragon.at;
        const at = this.toScreen(from.x + (to.x - from.x) * t, 0.8 + 1.4 * Math.sin(Math.PI * t * 0.7), from.z + (to.z - from.z) * t);
        const radius = (0.25 + 0.75 * t) * at.unit;
        c.save();
        c.translate(at.x, at.y);
        c.scale(1, 0.7);
        c.rotate(t * 3);
        c.strokeStyle = "#d2b67c";
        c.lineWidth = 0.035 * at.unit;
        c.beginPath();
        for (let k = 0; k < 8; k++) {
            const angle = (Math.PI / 4) * k;
            c.moveTo(0, 0);
            c.lineTo(radius * Math.cos(angle), radius * Math.sin(angle));
        }
        for (const ring of [0.35, 0.68, 1]) {
            c.moveTo(radius * ring, 0);
            for (let k = 1; k <= 8; k++) c.lineTo(radius * ring * Math.cos((Math.PI / 4) * k), radius * ring * Math.sin((Math.PI / 4) * k));
        }
        c.stroke();
        c.restore();
    }

    /** Dust that rolls outward from where something heavy came down. */
    drawDust(c, { at }, t) {
        for (let k = 0; k < 12; k++) {
            const angle = (Math.PI / 6) * k + 0.3 * Math.sin(k * 7);
            const reach = 0.5 + 0.6 * smooth(t);
            const puff = this.toScreen(at.x + reach * Math.cos(angle), 0.1 + 0.15 * t, at.z + reach * Math.sin(angle));
            this.drawGlow(c, puff, (0.2 + 0.25 * t) * puff.unit, 0.8, `rgba(170, 148, 112, ${0.5 * (1 - t)})`, "rgba(170, 148, 112, 0)");
        }
    }

    placeLabels() {
        const place = (el, at, height) => {
            if (el.hidden || !at) return;
            const spot = this.toScreen(at.x, height + (at.y || 0), at.z);
            const transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px) translate(-50%, -100%)`;
            // compared with what was set: the browser rewrites the style's text
            if (el.placedAt === transform) return;
            el.placedAt = transform;
            el.style.transform = transform;
        };
        const tagHeight = (figure) => (figure === this.dragon ? DRAGON_TAG_HEIGHT : DWARF_TAG_HEIGHT);
        for (const figure of [this.dragon, ...this.dwarves]) place(figure.label, figure.at, tagHeight(figure));
        for (const p of this.pops) place(p.el, p.figure.at, tagHeight(p.figure));
        place(this.hint.el, this.hint.at, DWARF_TAG_HEIGHT + 0.5);
    }
}

/** A figure's state at the start of a game: nowhere, doing nothing. */
function newState() {
    return { at: null, hex: null, move: null, act: null, lunge: null, hurtAt: -Infinity, cheerAt: 0, down: false, falling: false };
}

/** The seconds a list of poses takes. */
function lengthOf(poses) {
    return poses.reduce((sum, [, length]) => sum + length, 0);
}

/** A repeatable random number from -0.5 to 0.5 for each whole number. */
function scatter(i) {
    const x = Math.sin(i * 127.1 + 11.7) * 43758.5453;
    return x - Math.floor(x) - 0.5;
}

/** The direction from one point of the ground to another, as an angle from straight towards the viewer. */
function angleTo(from, to) {
    return Math.atan2(to.x - from.x, to.z - from.z);
}

/** The column of the figures' sheets that shows an angle best. */
function nearestFacing(angle) {
    const turn = Math.abs(angle);
    return FACINGS.reduce((best, facing, i) => (Math.abs(facing - turn) < Math.abs(FACINGS[best] - turn) ? i : best), 0);
}
