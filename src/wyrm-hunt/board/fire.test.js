import { describe, expect, it } from "vitest";
import { CARDS, applyAct, initialState, legalActions, sha256 } from "../rules.js";
import * as THREE from "three";
import { COUNT, FLAT_CLEAR, FireJet, POUR_TIME, fireReactions, jetSpeed } from "./fire.js";

const FIRE = CARDS.findIndex((c) => c.opts.length === 1 && c.opts[0].k === "fire");
const SHIELD = CARDS.findIndex((c) => c.opts.length === 1 && c.opts[0].k === "shield");

/** The dragon at the west edge about to breathe fire east, with `lined` dwarves in the line and `shields` Shield cards in the dwarves' hand. */
function fireAt(lined, shields) {
    let st = applyAct(applyAct(initialState(sha256("fire")), { t: "keep" }), { t: "place", pos: [[2, 0], [0, 2], [-2, 2]] });
    st = JSON.parse(JSON.stringify(st));
    st.dragon.pos = [-2, 0];
    // the dwarves not in the line stand off it, south of the board's centre row
    st.dwarves.forEach((d, i) => (d.pos = i < lined ? [i - 1, 0] : [i - 2, 2]));
    st.hands[0] = [FIRE];
    st.hands[1] = Array.from({ length: shields }, (_, k) => SHIELD + k);
    return applyAct(st, { t: "play", card: FIRE, opt: 0, dir: 0 });
}

describe("fire through a line of dwarves", () => {
    it("ducks every blocking dwarf with someone behind him, and the last blocker turns the fire aside", () => {
        // every combination of one to three dwarves in a row and which of them block
        const cases = {
            "-": ["hit"],
            B: ["deflect"],
            "--": ["hit", "hit"],
            "B-": ["duck", "hit"],
            "-B": ["hit", "deflect"],
            BB: ["duck", "deflect"],
            "---": ["hit", "hit", "hit"],
            "B--": ["duck", "hit", "hit"],
            "-B-": ["hit", "duck", "hit"],
            "--B": ["hit", "hit", "deflect"],
            "BB-": ["duck", "duck", "hit"],
            "B-B": ["duck", "hit", "deflect"],
            "-BB": ["hit", "duck", "deflect"],
            BBB: ["duck", "duck", "deflect"],
        };
        for (const [line, want] of Object.entries(cases)) expect(fireReactions([...line].map((c) => c === "B")), line).toEqual(want);
    });

    it("lets the dwarves block any of the hits, as many as they hold Shields, nearest dwarf first", () => {
        for (let lined = 1; lined <= 3; lined++) {
            for (let shields = 0; shields <= 3; shields++) {
                const st = fireAt(lined, shields);
                if (shields === 0) {
                    // nothing to block with: every dwarf in the line is hit at once
                    expect(st.pending).toBe(null);
                    expect(st.fx.filter((f) => f.t === "hit").map((f) => f.target)).toEqual([0, 1, 2].slice(0, lined));
                    continue;
                }
                expect(st.pending.hits.map((h) => h.target)).toEqual([0, 1, 2].slice(0, lined));
                const answers = legalActions(st).map((a) => a.block.join(""));
                const masks = [];
                for (let mask = 0; mask < 1 << lined; mask++) {
                    const block = [0, 1, 2].filter((i) => mask & (1 << i));
                    if (block.length <= shields) masks.push(block.join(""));
                }
                expect(answers.sort()).toEqual(masks.sort());
                for (const a of legalActions(st)) {
                    const next = applyAct(st, a);
                    const outcome = next.fx.filter((f) => f.t === "hit" || f.t === "block");
                    expect(outcome.map((f) => f.target)).toEqual([0, 1, 2].slice(0, lined));
                    expect(outcome.map((f) => f.t === "block")).toEqual([0, 1, 2].slice(0, lined).map((i) => a.block.includes(i)));
                }
            }
        }
    });
});

const HEX = Math.sqrt(3);
/** Metres a second at which a blow of fire runs down its line (see resolveFire). */
const FRONT = 8.73;
/** The size of a dwarf lying flat, about the middle of his hex: half his length, half his width, his height. */
const FLAT = { long: 0.6, wide: 0.35, top: 0.74 };
/** Where a guard's face is before the dwarf, and the chest of one who has none, with their heights. */
const FACE = { deflect: [0.4, 0.75], hit: [0.18, 0.66] };

/** Every way that one to three dwarves can stand in the line and block: how each meets the fire, and how many hexes away he is. */
function lineUps() {
    const found = [{ name: "nobody", how: [], hexes: [] }];
    for (let mask = 1; mask < 16; mask++) {
        const hexes = [1, 2, 3, 4].filter((n) => mask & (1 << (n - 1)));
        if (hexes.length > 3) continue;
        for (let blocks = 0; blocks < 1 << hexes.length; blocks++) {
            const how = fireReactions(hexes.map((_, k) => !!(blocks & (1 << k))));
            found.push({ name: hexes.map((n, k) => how[k] + " at " + n).join(", "), how, hexes });
        }
    }
    return found;
}

const played = new Map();
/** The jet down that line, played once for all tests. */
function burst(lineUp, turns = false) {
    const key = lineUp.name + turns;
    if (!played.has(key)) played.set(key, play(lineUp, turns));
    return played.get(key);
}

/** Plays the jet down the line of +Z at 60 frames a second. Returns the line and, for every frame, the flames by a number of their own. With `turns` the head swings about as it breathes. */
function play({ how, hexes }, turns) {
    // it breathes from close at one on the next hex who stands
    const close = hexes[0] === 1 && how[0] !== "duck";
    const [out, high] = close ? [0.8, 0.98] : [1.46, 1.0];
    let now = 0;
    const mouth = (at) => at.set(turns ? 0.25 * Math.sin(now * 5) : 0, high + (turns ? 0.05 * Math.sin(now * 7) : 0), out + (turns ? 0.05 * Math.sin(now * 9) : 0));
    const line = hexes.map((n, k) => ({ pos: new THREE.Vector3(0, 0, n * HEX), how: how[k], top: FLAT.top, strike: how[k] === "duck" ? null : new THREE.Vector3(0, FACE[how[k]][1], n * HEX - FACE[how[k]][0]) }));
    const at = hexes.length ? hexes.at(-1) * HEX : 3 * HEX;
    const jet = new FireJet();
    jet.start({ mouth, end: new THREE.Vector3(0, 0, 3 * HEX), line, speed: jetSpeed((line.at(-1)?.strike.z ?? at) - out, close && hexes.length === 1 ? 0.06 : at / FRONT) });
    const frames = [];
    while (jet.t >= 0 && now < 5) {
        now += 1 / 60;
        jet.tick(1 / 60);
        const flames = new Map();
        for (let i = 0; i < (jet.t < 0 ? 0 : jet.mesh.geometry.instanceCount); i++) {
            const o = i * 12;
            flames.set(jet.data[o + 11], { tail: new THREE.Vector3().fromArray(jet.data, o), head: new THREE.Vector3().fromArray(jet.data, o + 4), form: jet.data[o + 7] });
        }
        frames.push({ t: now, flames, mouth: mouth(new THREE.Vector3()) });
    }
    return { line, frames, jet };
}

const middleOf = ({ tail, head }) => tail.clone().add(head).multiplyScalar(0.5);
/** Whether a flame has come to the ground, or to the guard of the last in the line, or will before the next frame. */
const hasStruck = ({ head }, line) => {
    const last = line.at(-1);
    return head.y < 0.16 || (last?.how === "deflect" && Math.abs(head.x) < 0.5 && head.z > last.strike.z - 0.12 && head.y < 1.3);
};
const degrees = (a, b) => (a.angleTo(b) * 180) / Math.PI;

describe("the jet of fire", () => {
    it("flies straight from the jaws to what stops it, whoever stands in the line and however the head turns", () => {
        for (const lineUp of lineUps())
            for (const turns of [false, true]) {
                const { frames, line } = burst(lineUp, turns);
                const flights = new Map();
                let [perSample, inAll] = [0, 0];
                for (const { flames } of frames)
                    for (const [own, flame] of flames) {
                        const flight = flights.get(own) || { struck: false };
                        flights.set(own, flight);
                        flight.struck ||= hasStruck(flame, line);
                        if (flight.struck) continue;
                        const at = middleOf(flame);
                        if (flight.at) {
                            const way = at.clone().sub(flight.at);
                            if (flight.way) {
                                perSample = Math.max(perSample, degrees(way, flight.way));
                                inAll = Math.max(inAll, degrees(way, flight.first));
                            }
                            flight.first ??= way;
                            flight.way = way;
                        }
                        flight.at = at;
                    }
                expect(flights.size, lineUp.name).toBeGreaterThan(200);
                expect(perSample, lineUp.name).toBeLessThan(3);
                expect(inAll, lineUp.name).toBeLessThan(12);
            }
    });

    it("passes clear over everyone who lies flat", () => {
        for (const lineUp of lineUps())
            for (const turns of [false, true]) {
                const { frames, line } = burst(lineUp, turns);
                let lowest = Infinity;
                for (const { pos } of line.filter((x) => x.how === "duck"))
                    for (const { flames } of frames)
                        for (const flame of flames.values())
                            for (const at of [flame.tail, middleOf(flame), flame.head])
                                if (Math.abs(at.z - pos.z) < FLAT.long && Math.abs(at.x) < FLAT.wide) lowest = Math.min(lowest, at.y);
                expect(lowest, lineUp.name).toBeGreaterThan(FLAT.top + FLAT_CLEAR - 0.001);
            }
    });

    it("strikes everyone who stands, before it gets to the ground, and goes past none who guards", () => {
        for (const lineUp of lineUps()) {
            const { frames, line, jet } = burst(lineUp);
            const last = line.at(-1);
            // it is aimed at most this high at the last of them
            if (last) expect(jet.from.y + jet.slope * (last.pos.z - jet.from.z), lineUp.name).toBeLessThan(0.95);
            for (const { pos, how, strike } of line.filter((x) => x.how !== "duck")) {
                // the heights at which flames cross the place where they strike him
                const heights = new Map();
                let past = 0;
                for (const { flames } of frames)
                    for (const [own, { tail, head, form }] of flames) {
                        if (form !== 0) continue;
                        const beside = Math.abs(head.x) < 0.3;
                        if (beside && tail.z <= strike.z && head.z >= strike.z - 0.001) heights.set(own, head.y);
                        // the splash flies up and to the sides, not through him
                        if (how === "deflect" && Math.abs(middleOf({ tail, head }).x) < 0.2 && tail.z > pos.z && head.y < 1) past++;
                    }
                const middle = [...heights.values()].sort((a, b) => a - b)[heights.size >> 1];
                expect(heights.size, lineUp.name).toBeGreaterThan(60);
                expect(middle, lineUp.name).toBeGreaterThan(0.25);
                expect(middle, lineUp.name).toBeLessThan(1.05);
                expect(past, lineUp.name).toBe(0);
            }
        }
    });

    it("is one stream without a gap from the jaws to its front for as long as it pours", () => {
        for (const lineUp of lineUps()) {
            const { frames } = burst(lineUp);
            let widest = 0;
            for (const { flames, mouth } of frames.filter((f) => f.t > 0.05 && f.t < POUR_TIME)) {
                const spans = [...flames.values()].filter((f) => f.form === 0).map(({ tail, head }) => [tail.z, head.z]).sort((a, b) => a[0] - b[0]);
                // the tip of the jet may tear off
                const front = spans.map(([, to]) => to).sort((a, b) => b - a)[2];
                let reached = mouth.z;
                for (const [from, to] of spans) {
                    if (from >= front) break;
                    widest = Math.max(widest, from - reached);
                    reached = Math.max(reached, to);
                }
            }
            expect(widest, lineUp.name).toBeLessThan(0.12);
        }
    });

    it("needs no more than 300 particles, and ends", () => {
        expect(COUNT).toBeLessThanOrEqual(300);
        for (const lineUp of lineUps()) expect(burst(lineUp).frames.at(-1).t, lineUp.name).toBeLessThan(2.6);
    });
});
