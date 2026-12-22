import { describe, expect, it } from "vitest";
import {
    AREAS,
    CARDS,
    DWARVES,
    HAND_MAX,
    WOUNDS,
    applyAct,
    blockCards,
    cardIds,
    dealSeed,
    fitAlloc,
    initialState,
    legalActions,
    playOptions,
    rng,
    sha256,
    totalWounds,
    wireAct,
    woundPlan,
} from "./rules.js";

const DRAGON = 0;
const DWARF = 1;

/** The id of the `copy`th card with exactly these options, e.g. card("bite2", "move2"). */
function card(...options) {
    const ids = CARDS.flatMap((c, id) => (c.opts.map((o) => o.k + (o.n || "")).join() === options.join() ? [id] : []));
    return ids[0];
}
const cards = (option, count) => cardIds(CARDS[card(option)].side).filter((id) => CARDS[id].opts.length === 1 && CARDS[id].opts[0].k + (CARDS[id].opts[0].n || "") === option).slice(0, count);

/** A game in play with the dragon in the middle: the dwarves' turn unless `side` says otherwise. */
function playing({ side = DWARF, dragonHand = [], dwarfHand = [], positions = [[0, 1], [1, -1], [-2, 0]] } = {}) {
    const state = applyAct(applyAct(initialState("rules"), { t: "keep" }), { t: "place", pos: [[0, 2], [2, -2], [-2, 0]] });
    state.dwarves.forEach((dwarf, i) => (dwarf.pos = positions[i]));
    state.hands = [dragonHand, dwarfHand];
    state.turn = side;
    state.actionsUsed = 0;
    state.actionsMax = 2;
    state.dragonFirstDone = true;
    return state;
}
/** Plays card `id`, taking the first of its options that matches. */
function play(state, id, match = () => true) {
    const option = playOptions(state, state.turn, id).find(match);
    const plan = woundPlan(state, option);
    return applyAct(state, wireAct(option, plan ? fitAlloc(state, plan) : undefined));
}
const options = (state, kind) => legalActions(state).filter((a) => a.t === "play" && a.k === kind);

describe("initialState", () => {
    it("deals the same cards when the seed is the same", () => {
        expect(initialState("seed")).toEqual(initialState("seed"));
    });

    it("deals other cards when the players' seeds swap seats", () => {
        const dealt = initialState(dealSeed("one", "two"));

        expect(initialState(dealSeed("two", "one")).decks).not.toEqual(dealt.decks);
    });
});

describe("winning", () => {
    it("gives the dwarves the game when the dragon takes its last wound", () => {
        const state = playing({ dwarfHand: [card("strike1")] });
        state.dragon.w = [4, 2, 2, 2];

        const next = play(state, card("strike1"));

        expect(totalWounds(next)).toBe(WOUNDS);
        expect(next.winner).toBe(DWARF);
    });

    it("gives the dragon the game when the last dwarf is slain", () => {
        const state = playing({ side: DRAGON, dragonHand: [card("bite3")] });
        state.dwarves[1].alive = state.dwarves[2].alive = false;
        state.dwarves[0].hp = 3;

        const next = play(state, card("bite3"));

        expect(next.winner).toBe(DRAGON);
    });

    /** The dwarves' very last card is a strike, and the dragon can block it. */
    function lastStrike(wounds) {
        const state = playing({ dragonHand: [card("guard")], dwarfHand: [card("strike1")] });
        state.decks[DWARF] = [];
        state.dragon.w = wounds;
        return play(state, card("strike1"));
    }

    it("lets the dwarves' last attack wait for its block when their cards run out", () => {
        const waiting = lastStrike([4, 2, 2, 2]);

        expect(waiting.winner).toBe(-1);
        expect(applyAct(waiting, { t: "respond", block: [] }).winner).toBe(DWARF);
    });

    it("gives the dragon the game on time when the dwarves' last attack does not kill it", () => {
        const waiting = lastStrike([0, 0, 0, 0]);

        const next = applyAct(waiting, { t: "respond", block: [] });

        expect(next).toMatchObject({ winner: DRAGON, reason: "time" });
        expect(totalWounds(next)).toBe(1);
    });
});

describe("blocking", () => {
    it("spends plain defence cards first and then those whose other option is worth least", () => {
        const hand = [card("net", "shield"), card("march1", "shield"), card("strike1"), card("step1", "shield"), card("shield")];

        expect(blockCards(hand, DWARF, 3)).toEqual([card("shield"), card("step1", "shield"), card("march1", "shield")]);
    });

    it("stops only the chosen hits when the block is partial", () => {
        const state = playing({ side: DRAGON, dragonHand: [card("fire2")], dwarfHand: [card("shield")], positions: [[0, 1], [0, 2], [-2, 1]] });
        const waiting = play(state, card("fire2"));

        const next = applyAct(waiting, { t: "respond", block: [1] });

        expect(next.dwarves.map((d) => d.hp)).toEqual([DWARVES[0].hp - 2, DWARVES[1].hp, DWARVES[2].hp]);
        expect(next.hands[DWARF]).toEqual([]);
    });

    it("refuses a block when it needs more defence cards than the hand has", () => {
        const state = playing({ side: DRAGON, dragonHand: [card("fire2")], dwarfHand: [card("shield")], positions: [[0, 1], [0, 2], [-2, 1]] });
        const waiting = play(state, card("fire2"));

        expect(applyAct(waiting, { t: "respond", block: [0, 1] })).toBeNull();
    });
});

describe("dragon wounds", () => {
    it("fills the armour before the area the attacker named", () => {
        const state = playing({ dwarfHand: [card("strike2")] });
        state.dragon.w = [3, 0, 0, 0];

        const next = applyAct(state, { t: "play", card: card("strike2"), opt: 0, dwarves: [0], alloc: [3, 3] });

        expect(next.dragon.w).toEqual([AREAS[0].cap, 0, 0, 1]);
    });

    it("moves a wound on when the wanted area has filled up", () => {
        const state = playing();
        state.dragon.w = [4, 1, 0, 0];

        const alloc = fitAlloc(state, { total: 3, armorLeft: 0 }, [1, 1, 1]);

        expect(alloc).toEqual([1, 2, 2]);
    });

    for (const [area, kind, option] of [
        [1, "flight", "flight"],
        [2, "fire", "fire2"],
        [3, "move", "move2"],
    ])
        it(`disables ${AREAS[area].name} cards when that row is full`, () => {
            const state = playing({ side: DRAGON, dragonHand: [card(option)] });
            expect(options(state, kind)).not.toEqual([]);

            state.dragon.w[area] = AREAS[area].cap;

            expect(options(state, kind)).toEqual([]);
        });
});

describe("special actions", () => {
    it("grounds a netted dragon until it spends a whole turn breaking free", () => {
        const netted = play(playing({ dragonHand: [card("flight"), card("move2")], dwarfHand: [card("net")] }), card("net"));
        netted.turn = DRAGON;
        netted.actionsUsed = 0;
        expect([...options(netted, "flight"), ...options(netted, "move")]).toEqual([]);

        const free = applyAct(netted, { t: "breakfree" });

        expect(free.dragon.netted).toBe(false);
        expect(free.turn).toBe(DWARF);
    });

    it("trades a Warden hit point for a third action once when Fury is called", () => {
        const state = playing();

        const furious = applyAct(state, { t: "fury" });

        expect(furious.dwarves[1].hp).toBe(DWARVES[1].hp - 1);
        expect(furious.actionsMax).toBe(3);
        expect(applyAct(furious, { t: "fury" })).toBeNull();
    });

    it("refuses Fury when the Warden has one hit point left", () => {
        const state = playing();
        state.dwarves[1].hp = 1;

        expect(applyAct(state, { t: "fury" })).toBeNull();
    });

    it("demands a discard when drawing takes the hand over the limit", () => {
        const state = playing({ dwarfHand: cards("shield", 4).concat(cards("rally1", 1)) });

        const over = applyAct(state, { t: "draw" });

        expect(over.needDiscard).toBe(over.hands[DWARF].length - HAND_MAX);
        expect(applyAct(over, { t: "draw" })).toBeNull();
        const kept = applyAct(over, { t: "discard", cards: over.hands[DWARF].slice(0, over.needDiscard) });
        expect(kept.hands[DWARF]).toHaveLength(HAND_MAX);
    });
});

describe("setup and first turn", () => {
    const setup = () => applyAct(initialState("setup"), { t: "keep" });
    const place = (...pos) => applyAct(setup(), { t: "place", pos });

    it("refuses a dwarf next to the dragon, off the board or on a taken hex", () => {
        expect(place([0, 1], [2, -2], [-2, 0])).toBeNull();
        expect(place([3, 0], [2, -2], [-2, 0])).toBeNull();
        expect(place([0, 2], [0, 2], [-2, 0])).toBeNull();
    });

    it("gives the dragon one action on its first turn and two afterwards", () => {
        const first = place([0, 2], [2, -2], [-2, 0]);
        expect(first).toMatchObject({ turn: DRAGON, actionsMax: 1 });

        const dwarves = applyAct(first, { t: "draw" });
        const full = applyAct(applyAct(dwarves, { t: "draw" }), { t: "draw" });
        const second = applyAct(full, { t: "discard", cards: full.hands[DWARF].slice(0, full.needDiscard) });

        expect(dwarves).toMatchObject({ turn: DWARF, actionsMax: 2 });
        expect(second).toMatchObject({ turn: DRAGON, actionsMax: 2 });
    });
});

describe("illegal acts", () => {
    const hand = [card("strike1")];
    for (const [name, act] of [
        ["an unknown kind", { t: "teleport" }],
        ["a setup act in play", { t: "keep" }],
        ["a card not in the hand", { t: "play", card: card("strike2"), opt: 0, dwarves: [0], alloc: [1, 1] }],
        ["a target out of reach", { t: "play", card: card("strike1"), opt: 0, dwarves: [2], alloc: [1] }],
        ["a missing wound area", { t: "play", card: card("strike1"), opt: 0, dwarves: [0] }],
        ["a block with no attack", { t: "respond", block: [] }],
        ["breaking free as the dwarves", { t: "breakfree" }],
    ])
        it(`returns null and leaves the state alone when given ${name}`, () => {
            const state = playing({ dwarfHand: hand.slice() });
            const before = structuredClone(state);

            expect(applyAct(state, act)).toBeNull();
            expect(state).toEqual(before);
        });
});

describe("random games", () => {
    /** Checks what must hold after any move; `held` are the cards in decks and hands before it. */
    function check(state, held) {
        const now = [DRAGON, DWARF].flatMap((side) => {
            const own = [...state.decks[side], ...state.hands[side]];
            expect(own.every((id) => CARDS[id].side === side)).toBe(true);
            return own;
        });
        expect(new Set(now).size).toBe(now.length);
        expect(now.every((id) => held.has(id))).toBe(true);
        state.dwarves.forEach((d, i) => {
            expect(d.hp >= 0 && d.hp <= DWARVES[i].hp && d.alive === d.hp > 0).toBe(true);
        });
        state.dragon.w.forEach((w, a) => expect(w >= 0 && w <= AREAS[a].cap).toBe(true));
        expect(totalWounds(state)).toBeLessThanOrEqual(WOUNDS);
        return new Set(now);
    }

    it("end with sound cards and hit points when every action taken is a legal one", { timeout: 20000 }, () => {
        for (let game = 0; game < 25; game++) {
            const random = rng(sha256("playout" + game).slice(0, 32));
            let state = initialState(sha256("deal" + game));
            let held = new Set(CARDS.keys());

            for (let moves = 0; state.winner === -1; moves++) {
                expect(moves).toBeLessThan(400);
                const actions = legalActions(state);
                // every action of a few positions, one of the rest, to keep this quick
                const chosen = actions[random() % actions.length];
                const act = (a) => {
                    const plan = a.t === "play" && woundPlan(state, a);
                    return applyAct(state, a.t === "play" ? wireAct(a, plan ? fitAlloc(state, plan) : undefined) : a);
                };
                if (moves % 16 === 3) for (const a of actions) expect(act(a)).not.toBeNull();
                state = act(chosen);
                expect(state).not.toBeNull();
                held = check(state, held);
            }
        }
    });
});
