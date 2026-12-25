// Random games by the rules on the two real boards, with moves at any pace, taken back and missed: whatever comes,
// everyone ends where the game has them, and nobody slides over the board lying down or jumps on the way.
import { LoopRepeat, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { openBoard } from "./headless-board.js";
import { applyAct, initialState, legalActions, rng, sha256, wireAct } from "../rules.js";
import { DRAGON, LONGEST_WAIT, figuresOf } from "../ui/scenes.js";
import { clipOf } from "../anim/dragon-states.js";
import { DWARF_STRIKES } from "../anim/strikes.js";
import { hexCentre } from "./geometry.js";
import { DWARF_IDLE } from "./models.js";
import { hurtOf } from "./wounds.js";

const FRAME = 1 / 60;
const EVERYONE = [DRAGON, 0, 1, 2];

/** The flat board without its pictures. A stage without a size has nothing drawn on it. */
async function openFlat() {
    globalThis.Image ??= class {
        async decode() {}
    };
    globalThis.cancelAnimationFrame ??= () => {};
    const { create } = await import("../board2d.js");
    const stage = { ...document.createElement("div"), clientWidth: 0, clientHeight: 0 };
    return create(stage, { dwarves: ["Archer", "Warden", "Netter"].map((name) => ({ name, letter: name[0], colour: "#fff" })) });
}

const lean = ({ hips, head }) => head.getWorldPosition(new Vector3()).sub(hips.getWorldPosition(new Vector3())).angleTo(new Vector3(0, 1, 0));
const at = (figure) => figure.root.getWorldPosition(new Vector3());

/** The clips a dwarf may show in each state (see anim/dwarf-states.js); "" stands for the one in which he stands and breathes. */
const CLIPS = {
    idle: [""],
    turn: ["Walking_A"],
    // he comes to a stand as he arrives
    run: ["Running_A", ""],
    ready: DWARF_STRIKES.map(({ clip }) => clip),
    strike: [...DWARF_STRIKES.map(({ clip }) => clip), "Dodge_Backward"],
    aim: ["2H_Ranged_Aiming"],
    shoot: ["2H_Ranged_Shoot", "Reload"],
    cast: ["Throw"],
    guard: ["", "Block"],
    shoved: ["", "Block_Hit"],
    duck: [""],
    bitten: ["Hit_B"],
    thrown: ["Hit_B", "Jump_Land", "Walking_A"],
    meet: ["Running_A", "", "Cheer"],
    cheer: ["Jump_Full_Short", "Cheer"],
    fall: ["Fall"],
};

const BOARDS = {
    "the 3D board": {
        open: async () => (await openBoard()).board,
        /** What a frame may not show. `passed` is how long it lasted on the board. */
        watch(board) {
            let before = null;
            const D = board.dragon;
            let dragonAt = null;
            let clip = null;
            // whatever the board asks of a dwarf fits what he does: a run that he ignored would leave him behind
            let ignored = null;
            board.dwarves.forEach(({ states }, i) => {
                const { send } = states;
                states.send = (type, act) => {
                    const from = states.current;
                    const isTaken = send(type, act);
                    if (!isTaken && type !== "finished") ignored = `dwarf ${i} ignores "${type}" in the state "${from}"`;
                    return isTaken;
                };
            });
            return (say, passed, hasJumped, isOver) => {
                if (ignored) say(ignored);
                board.dwarves.forEach((d, i) => {
                    const { current } = d.states;
                    if (!CLIPS[current].includes(d.clip === DWARF_IDLE[i] ? "" : d.clip)) say(`dwarf ${i} plays "${d.clip}" in the state "${current}"`);
                });
                const went = dragonAt && !hasJumped ? D.figure.position.distanceTo(dragonAt) : 0;
                // a frame that hurries can have the end of a walk and the start of what waited for it
                if (went > 0.002 && D.clip === clip && !["walk", "turn", "takeoff", "fly", "land"].includes(D.clip)) say(`the dragon slides over the board in its clip "${D.clip}"`);
                dragonAt = D.figure.position.clone();
                clip = D.clip;
                // what it does and what it looks like are one: its clip is as far as its act
                const { act, current } = D.states;
                if (clip !== clipOf(current)) say(`the dragon plays "${clip}" in the state "${current}"`);
                if (act) {
                    const { time, loop } = D.actions[clip];
                    const { duration } = D.actions[clip].getClip();
                    const off = Math.abs(time - (loop === LoopRepeat ? act.t % duration : Math.min(act.t, duration)));
                    // a loop may be a rounding error short of its start
                    if (off > 1e-6 && (loop !== LoopRepeat || duration - off > 1e-6)) say(`the dragon's "${clip}" is at ${time} and its act at ${act.t}`);
                }

                const now = board.dwarves.map((d) => ({ base: d.figure.position.clone(), body: at(d) }));
                board.dwarves.forEach((d, i) => {
                    if (!before || hasJumped || isOver || d.states.current === "fall") return;
                    const slid = now[i].base.distanceTo(before[i].base);
                    if (slid > 0.002 && lean(d.bones) > 0.6) say(`dwarf ${i} slides over the board, leaning ${lean(d.bones).toFixed(2)}`);
                    const far = now[i].body.distanceTo(before[i].body);
                    // 9 units a second: the fastest is the last bit of a leap
                    if (far > 0.03 + 9 * passed) say(`dwarf ${i} jumps ${far.toFixed(2)}`);
                });
                before = now;
            };
        },
        /** How the board stands once nothing plays. */
        standing({ dragon: D, dwarves }) {
            return {
                dragon: { at: D.figure.position.toArray(), wounds: D.wounds.value.toArray(), netted: D.net.visible, act: D.states.act && D.clip !== "fall" ? D.states.current : null, isDead: D.clip === "fall" },
                dwarves: dwarves.map((d) => ({ at: d.figure.position.toArray(), hurt: d.hurt.value, lies: lean(d.bones) > 0.7, isDead: d.states.current === "fall" })),
            };
        },
        /** How it should stand in state `st`. */
        expected: ({ dragon, dwarves, winner, pending, reason }) => ({
            dragon: { at: hexCentre(...dragon.pos).toArray(), wounds: dragon.w, netted: dragon.netted, act: winner === -1 ? ({ bite: "rear", fire: "inhale" }[pending?.k] ?? null) : null, isDead: winner === 1 && reason === null },
            dwarves: dwarves.map(({ pos, hp, alive }) => ({ at: hexCentre(...pos).toArray(), hurt: hurtOf(hp), lies: !alive, isDead: !alive })),
        }),
    },
    "the flat board": {
        open: openFlat,
        watch: () => () => {},
        standing: ({ dragon: D, dwarves, netted }) => ({
            dragon: { at: [D.at.x, D.at.y, D.at.z], netted, pose: D.act?.poses[0][0] ?? null, isDead: D.down },
            dwarves: dwarves.map((d) => ({ at: [d.at.x, d.at.y, d.at.z], isDead: d.down })),
        }),
        expected: ({ dragon, dwarves, winner, pending, reason }) => ({
            dragon: { at: hexCentre(...dragon.pos).toArray(), netted: dragon.netted, pose: winner === -1 ? ({ bite: "rear", fire: "inhale" }[pending?.k] ?? null) : null, isDead: winner === 1 && reason === null },
            dwarves: dwarves.map(({ pos, alive }) => ({ at: hexCentre(...pos).toArray(), isDead: !alive })),
        }),
    },
};

describe.each(Object.entries(BOARDS))("random games on %s", (_, { open, watch, standing, expected }) => {
    async function play(seed, steps, seen) {
        const random = rng(sha256(seed).slice(0, 32));
        const pick = (list) => list[random() % list.length];
        const board = await open();
        const look = watch(board);
        let clock = board.lastTick;
        let name = "";
        const say = (what) => {
            throw new Error(`${seed}, after ${name}: ${what}`);
        };

        // since the last frame
        let hasJumped = false;
        const { reset, perform } = board;
        board.reset = () => {
            hasJumped = true;
            seen.dropped += made.length;
            made = [];
            reset.call(board);
        };
        board.perform = (scene) => {
            for (const who of scene.figures) if (board.isMoving(who)) say(`figure ${who} is still on its way`);
            const [move] = made.splice(made.findIndex(({ fx }) => fx === scene.fx), 1);
            seen.deaths += scene.fx.filter(({ t }) => t === "dead").length;
            if (move.waited > LONGEST_WAIT + 1.5 * FRAME) say(`a move waited ${move.waited} s`);
            seen.scenes++;
            return perform.call(board, scene);
        };

        let game;
        let past = [];
        let made = [];
        const show = (snap) => {
            board.update({ ...figuresOf(game), snap, over: game.winner !== -1, targetHexes: [], targetDwarves: [], hover: null });
        };
        const advance = () => {
            const acts = legalActions(game);
            const blows = acts.filter(({ t }) => ["play", "respond", "fury", "breakfree"].includes(t));
            const act = pick(blows.length && random() % 6 ? blows : acts);
            past.push(game);
            game = applyAct(game, act.t === "play" ? wireAct(act) : act);
        };
        const open_ = () => {
            game = applyAct(initialState(sha256(seed + random())), { t: "keep" });
            game = applyAct(game, pick(legalActions(game).filter(({ t }) => t === "place")));
            // so weak that some of them die
            for (const d of game.dwarves) d.hp = 1 + (random() % 3);
            past = [];
            show(true);
        };
        const steppers = {
            move() {
                if (game.winner !== -1) return open_();
                advance();
                const { dropped } = seen;
                made.push({ fx: game.fx, waited: 0 });
                board.play(game.fx, game.winner === -1 ? undefined : game.winner, game.reason, () => {});
                show();
                if (seen.dropped !== dropped) say(`the board jumps at a move that follows: ${JSON.stringify(game.fx)}`);
            },
            takeBack() {
                if (!past.length) return;
                game = past.pop();
                show();
                seen.back++;
            },
            corrected() {
                if (!past.length) return;
                game = past.pop();
                advance();
                made.push({ fx: game.fx, waited: 0 });
                board.play(game.fx, game.winner === -1 ? undefined : game.winner, game.reason, () => {});
                show();
            },
            missed() {
                if (game.winner !== -1) return;
                advance();
                show();
            },
            reopened() {
                board.resetEnding();
                show(true);
            },
        };
        const wait = (seconds) => {
            for (let t = 0; t < seconds; t += FRAME) {
                const before = board.time;
                clock += 1000 * FRAME;
                for (const move of made) move.waited += FRAME;
                board.loop(clock);
                look(say, board.time - before, hasJumped, game.winner !== -1);
                hasJumped = false;
            }
        };
        const settle = () => {
            wait(9);
            // the dwarves cheer elsewhere, or the dragon has left the valley
            if (game.winner !== -1 && !board.hasPlayedOut()) say("the end never comes");
            if (game.winner !== -1) return;
            if (!board.hasPlayedOut()) say("the board never comes to rest");
            const [is, should] = [standing(board), expected(game)];
            const near = (a, b) => a.every((x, k) => Math.abs(x - b[k]) < 1e-6);
            for (const [figure, goal] of [[is.dragon, should.dragon], ...is.dwarves.map((d, i) => [d, should.dwarves[i]])]) {
                if (!near(figure.at, goal.at)) say(`someone stands at ${figure.at} and not at ${goal.at}`);
                figure.at = goal.at;
            }
            expect(is, `${seed}, after ${name}`).toEqual(should);
            for (const who of EVERYONE) if (board.isMoving(who)) say(`figure ${who} never stops`);
            seen.settled++;
        };

        open_();
        for (let i = 0; i < steps; i++) {
            name = random() % 10 < 8 ? "move" : pick(Object.keys(steppers));
            steppers[name]();
            wait(pick([0, 0.1, 0.4, 1, 2]));
            if (random() % 6 === 0) settle();
        }
        settle();
    }

    it("ends as the game stands, and nobody slides or jumps there", { timeout: 60_000 }, async () => {
        const seen = { scenes: 0, back: 0, dropped: 0, deaths: 0, settled: 0 };
        for (let i = 0; i < 6; i++) await play("board" + i, 40, seen);
        expect(seen.scenes).toBeGreaterThan(80);
        expect(seen.back + seen.dropped).toBeGreaterThan(5);
        expect(seen.deaths).toBeGreaterThan(5);
        expect(seen.settled).toBeGreaterThan(15);
    });
});
