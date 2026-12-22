// The computer player: it plays by the rules, it cannot see hidden cards, both ways of
// asking it agree, and the strengths stay in order. The full measurement is difficulty.mjs.
import { afterEach, describe, expect, it, vi } from "vitest";
import { botChoose, LEVELS, thinkMove } from "./ai.js";
import { playGame } from "./difficulty.mjs";
import { actorOf, applyAct, initialState, rng, sha256 } from "./rules.js";

/** Replaces Math.random with a repeatable sequence. */
function seedRandom(seed) {
    const next = rng(sha256(seed));
    vi.spyOn(Math, "random").mockImplementation(() => next() / 4294967296);
}

/** Every position of one game the computer plays against itself, with its choice in each. */
function playAgainstItself(seed, levels) {
    seedRandom(seed);
    const positions = [];
    let state = initialState(sha256(seed));
    while (state.winner === -1 && positions.length < 400) {
        const level = levels[actorOf(state)];
        const act = botChoose(state, level);
        const next = applyAct(state, act);
        positions.push({ state, level, act, next });
        if (!next) break;
        state = next;
    }
    return positions;
}

/** A spread of positions covering setup, turns, blocks and discards. */
function samplePositions() {
    const positions = LEVELS.flatMap((level) => playAgainstItself("sample " + level, [level, level]));
    const special = positions.filter((p) => p.state.phase !== "play" || p.state.pending || p.state.needDiscard);
    return positions.filter((p, i) => i % 9 === 0).concat(special.filter((p, i) => i % 3 === 0));
}

/** The same position with the other side's hand and both decks arranged differently. */
function rearrangeHidden(state) {
    const side = actorOf(state);
    const out = structuredClone(state);
    const unseen = out.hands[1 - side].concat(out.decks[1 - side]).reverse();
    out.hands[1 - side] = unseen.splice(0, out.hands[1 - side].length);
    out.decks[1 - side] = unseen;
    out.decks[side].reverse();
    return out;
}

afterEach(() => vi.restoreAllMocks());

describe("computer player", () => {
    it.each(LEVELS)("finishes games with only legal actions when %s plays both sides", (level) => {
        for (const seed of ["first", "second", "third"]) {
            const positions = playAgainstItself(seed, [level, level]);

            expect(positions.every((p) => p.next)).toBe(true);
            expect(positions.at(-1).next.winner).not.toBe(-1);
        }
    });

    it("chooses the same when the hidden cards are arranged differently", () => {
        const positions = samplePositions();

        const differing = positions.filter(({ state, level }, i) => {
            seedRandom("choice " + i);
            const seen = botChoose(state, level);
            seedRandom("choice " + i);
            const rearranged = botChoose(rearrangeHidden(state), level);
            return JSON.stringify(seen) !== JSON.stringify(rearranged);
        });

        expect(differing).toEqual([]);
    });

    it("gives the same action sliced as at once when the random numbers match", async () => {
        const positions = samplePositions().filter((p, i) => i % 3 === 0);

        for (const [i, { state, level }] of positions.entries()) {
            seedRandom("slice " + i);
            const atOnce = botChoose(state, level);
            seedRandom("slice " + i);
            const sliced = await thinkMove(state, level);

            expect(sliced).toEqual(atOnce);
        }
    });

    it("leaves the state it was asked about untouched when it thinks", () => {
        const positions = samplePositions();

        for (const { state, level } of positions) {
            const before = JSON.stringify(state);
            botChoose(state, level);

            expect(JSON.stringify(state)).toBe(before);
        }
    });

    it.each([
        ["dragon", 0],
        ["dwarves", 1],
    ])("is harder at hard than at easy when a skilled player takes the %s", (name, side) => {
        const wins = (level) => Array.from({ length: 10 }, (_, number) => playGame({ player: "skilled", level, side, seed: "smoke", number }).won).filter(Boolean).length;

        const easy = wins("easy");
        const hard = wins("hard");

        expect(easy).toBeGreaterThanOrEqual(8);
        expect(hard).toBeLessThanOrEqual(8);
    }, 30000);
});
