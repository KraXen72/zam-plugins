import { describe, expect, it } from "vitest";
import { CARDS, initialState } from "../rules.js";
import { unplayableReason } from "./reasons.js";

const DWARVES = 1;
const CROSSBOW = CARDS.findIndex((card) => card.opts.length === 1 && card.opts[0].k === "crossbow");

/** A position with the dragon in the middle and the dwarves on these hexes. */
function position(...hexes) {
    const state = initialState("reasons");
    state.dwarves.forEach((dwarf, i) => (dwarf.pos = hexes[i]));
    return state;
}

describe("unplayableReason", () => {
    it("says a dwarf blocks the shot when one stands between the Archer and the dragon", () => {
        const state = position([0, 2], [0, 1], [-2, 0]);

        expect(unplayableReason(state, DWARVES, CROSSBOW)).toBe("A dwarf blocks the Archer's shot.");
    });

    it("says the Archer is not in line when it stands off every straight line", () => {
        const state = position([1, 1], [0, 1], [-2, 0]);

        expect(unplayableReason(state, DWARVES, CROSSBOW)).toBe("The Archer is not in a straight line with the dragon.");
    });
});
