import "./room-stubs.js";
import { beforeEach, describe, expect, it } from "vitest";
import { legalActions, sha256 } from "../rules.js";
import { lastRecorded, takeBack } from "./early.js";
import { ingest, playOwnMove, takeDirectMove } from "./room.js";
import { EVENT_TYPE, games, me, seenEvents } from "./state.js";

const OPPONENT = "@ben:x";
const GID = "0123456789abcdef";
const [MY_SEED, THEIR_SEED] = ["a".repeat(32), "b".repeat(32)];

let eventCount = 0;
/** Takes a room event of the game in. */
function receive(sender, content) {
    eventCount++;
    const event = { type: EVENT_TYPE, sender, event_id: "$" + eventCount, origin_server_ts: eventCount, content: { v: 1, game: GID, ...content } };
    return ingest(event, true);
}
const receiveMove = (sender, n, act) => receive(sender, { kind: "move", n, act });

/** A dealt game in which this player is the dragon, who moves first. */
function dealtGame() {
    receive(me, { kind: "new", side: 0, seed_hash: sha256(MY_SEED) });
    receive(OPPONENT, { kind: "join", seed: THEIR_SEED });
    receive(me, { kind: "start", seed: MY_SEED });
    return games.get(GID);
}
// The dragon keeps or swaps its hand. Then the dwarves may swap theirs, and are placed.
const KEEP = { t: "keep" };
const REDRAW = { t: "redraw" };
const placing = (g) => legalActions(g.state).find((act) => act.t === "place");

beforeEach(() => {
    games.clear();
    seenEvents.clear();
});

describe("moves the room does not have yet", () => {
    it("shows the player's move at once and counts it as recorded when the room has it", () => {
        const g = dealtGame();

        expect(playOwnMove(g, KEEP)).toBe(true);
        expect([g.n, lastRecorded(g)]).toEqual([1, 0]);

        receiveMove(me, 1, KEEP);
        expect([g.n, lastRecorded(g), g.log.length]).toEqual([1, 1, 1]);
    });

    it("shows a move from the other player's device, and keeps it when the room event follows", () => {
        const g = dealtGame();
        playOwnMove(g, KEEP);
        const act = placing(g);

        expect(takeDirectMove(g, OPPONENT, { n: 2, act })).toBe(true);
        const { state } = g;
        receiveMove(me, 1, KEEP);
        // a server may send the same act with its keys in another order
        receiveMove(OPPONENT, 2, Object.fromEntries(Object.entries(act).reverse()));

        expect(g.state).toBe(state);
        expect([g.n, lastRecorded(g), g.log.length]).toEqual([2, 2, 2]);
    });

    it("holds a move from the other player's device until the one before it is there", () => {
        const g = dealtGame();
        playOwnMove(g, KEEP);
        const act = placing(g);

        expect(takeDirectMove(g, OPPONENT, { n: 3, act })).toBe(false);
        expect(g.n).toBe(1);

        expect(takeDirectMove(g, OPPONENT, { n: 2, act: REDRAW })).toBe(true);
        expect([g.n, g.last.act]).toEqual([3, act]);
    });

    it("follows the room when it has another move than the one shown", () => {
        const g = dealtGame();
        playOwnMove(g, KEEP);
        receiveMove(me, 1, KEEP);
        takeDirectMove(g, OPPONENT, { n: 2, act: placing(g) });
        expect(g.state.phase).toBe("play");

        receiveMove(OPPONENT, 2, REDRAW);

        expect(g.state.phase).toBe("setup");
        expect(g.last.act).toEqual(REDRAW);
        expect(g.wasCorrected).toBe(true);
        expect([g.n, lastRecorded(g), g.log.length]).toEqual([2, 2, 2]);
    });

    it("ignores moves that come from anyone but the other player", () => {
        const g = dealtGame();
        playOwnMove(g, KEEP);

        expect(takeDirectMove(g, "@eve:x", { n: 2, act: placing(g) })).toBe(false);
        expect(g.n).toBe(1);
    });

    it("ignores a move the rules forbid", () => {
        const g = dealtGame();
        playOwnMove(g, KEEP);

        expect(takeDirectMove(g, OPPONENT, { n: 2, act: { t: "draw" } })).toBe(false);
        expect(g.n).toBe(1);
    });

    it("takes a move back together with what came after it", () => {
        const g = dealtGame();
        const { state } = g;
        playOwnMove(g, KEEP);
        takeDirectMove(g, OPPONENT, { n: 2, act: placing(g) });

        takeBack(g, 1);

        expect(g.state).toBe(state);
        expect([g.n, g.early.length, g.log.length]).toEqual([0, 0, 0]);
    });
});
