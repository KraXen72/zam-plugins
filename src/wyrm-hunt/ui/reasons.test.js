import { describe, expect, it } from "vitest";
import { CARDS, initialState } from "../rules.js";
import { unplayableReason } from "./reasons.js";

/** The id of the first card with exactly these options. */
const cardWith = (...kinds) => CARDS.findIndex(({ opts }) => opts.map((o) => o.k).join() === kinds.join());

/** A position with the dragon in the middle and the dwarves on these hexes. */
function position(...hexes) {
    const state = initialState("reasons");
    state.dwarves.forEach((dwarf, i) => (dwarf.pos = hexes[i]));
    return state;
}

const FAR_AWAY = [[1, 1], [-1, 2], [-2, 1]];

describe("unplayableReason for the dragon's cards", () => {
    it("says which part of the dragon is wounded, and what it can't do", () => {
        const state = position(...FAR_AWAY);
        state.dragon.w = [4, 2, 2, 3];

        expect(unplayableReason(state, cardWith("fire")).text).toBe("Your dragon's throat is fully wounded, so it can't breathe fire.");
        expect(unplayableReason(state, cardWith("flight")).text).toBe("Your dragon's wings are fully wounded, so it can't fly.");
        expect(unplayableReason(state, cardWith("move")).text).toBe("Your dragon's legs are fully wounded, so it can't move.");
    });

    it("says that the net holds the dragon", () => {
        const state = position(...FAR_AWAY);
        state.dragon.netted = true;

        expect(unplayableReason(state, cardWith("flight")).text).toBe("Your dragon is caught in a net, so it can't fly.");
    });

    it("gives a reason for each option of a card", () => {
        const state = position(...FAR_AWAY);
        state.dragon.netted = true;

        expect(unplayableReason(state, cardWith("bite", "move")).text).toBe("No dwarf is next to your dragon, so it can't bite anyone. Your dragon is caught in a net, so it can't move.");
    });
});

describe("unplayableReason for the dwarves' cards", () => {
    it("says when a dwarf the card needs is dead", () => {
        const state = position(...FAR_AWAY);
        state.dwarves[0].alive = false;
        state.dwarves[2].alive = false;

        expect(unplayableReason(state, cardWith("crossbow")).text).toBe("Your Archer is dead, so nobody can shoot the crossbow.");
        expect(unplayableReason(state, cardWith("net")).text).toBe("Your Netter is dead, so nobody can throw the net.");
    });

    it("says when a dwarf stands between the Archer and the dragon", () => {
        const state = position([0, 2], [0, 1], [-2, 0]);

        expect(unplayableReason(state, cardWith("crossbow")).text).toBe("Another dwarf stands between your Archer and the dragon, so your Archer can't shoot.");
    });

    it("says when the Archer is not in line with the dragon", () => {
        const state = position([1, 1], [0, 1], [-2, 0]);

        expect(unplayableReason(state, cardWith("crossbow")).text).toBe("Your Archer isn't in a straight line with the dragon, so your Archer can't shoot.");
    });

    it("says that a Shield only answers an attack", () => {
        expect(unplayableReason(position(...FAR_AWAY), cardWith("shield")).text).toBe("You can only use a Shield to block an attack.");
    });
});
