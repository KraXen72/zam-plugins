import { describe, expect, it } from "vitest";
import { movesSince } from "./log.js";

const move = (n, side, watched = false) => ({
    n,
    side,
    watched,
    sender: "@p" + side,
    text: "played.",
});

describe("movesSince", () => {
    it("returns only the other side's moves when both sides moved after the seen number", () => {
        const log = [move(1, 1), move(2, 0), move(3, 1), move(4, 1)];

        const missed = movesSince(log, 1, 0);

        expect(missed.map((m) => m.n)).toEqual([3, 4]);
    });

    it("leaves a move out when it arrived live in the open game", () => {
        const log = [move(1, 1), move(2, 1, true)];

        const missed = movesSince(log, 0, 0);

        expect(missed.map((m) => m.n)).toEqual([1]);
    });

    it("returns nothing when every move has been seen", () => {
        const log = [move(1, 1), move(2, 1)];

        const missed = movesSince(log, 2, 0);

        expect(missed).toEqual([]);
    });
});
