// What the hexes of the real 3D board show (see headless-board.js).
import { describe, expect, it } from "vitest";
import { openBoard } from "./headless-board.js";

describe("the hexes", () => {
    it("pulse at their own pace while the figures hurry", async () => {
        const game = await openBoard();
        // a flight takes longer than the next move may wait
        game.make([{ t: "dragon", to: [-1, 1], fly: true }]);
        game.make([{ t: "dragon", to: [1, 1], fly: true }]);
        const { board } = game;
        const before = [board.time, board.pulseTime];
        game.step(1);
        expect(board.time - before[0], "the figures' clock").toBeGreaterThan(1.2);
        expect(board.pulseTime - before[1]).toBeCloseTo(1, 5);
    });

    it("turn red where a tap does nothing, one at a time, and only for a moment", async () => {
        const game = await openBoard();
        const { board } = game;
        const reds = () => {
            game.step(0.1);
            return [...board.tiles].filter(([, { number }]) => board.hexes.material.uniforms.wrongs.value[number] > 0).map(([key]) => key);
        };
        board.answer([1, -1], "Taken", true);
        expect(reds()).toEqual(["1,-1"]);
        board.answer([-1, 0], "Too far", true);
        expect(reds()).toEqual(["-1,0"]);
        game.step(3);
        expect(reds()).toEqual([]);
        // a question is no mistake
        board.answer([0, 0], "Who strikes?", false);
        expect(reds()).toEqual([]);
    });
});
