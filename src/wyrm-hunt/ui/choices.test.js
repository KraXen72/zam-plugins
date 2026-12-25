import "./room-stubs.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CARDS, applyAct, initialState, sha256 } from "../rules.js";
import { ZamWidget } from "../widget-api.js";
import { reportFailure, say } from "../view/store.js";
import { cardClick, clickDeck, press, tapHex } from "./choices.js";
import { closeGame, openGame } from "./screens.js";
import { games, me } from "./state.js";
import { picks, turnState } from "./turn.js";

vi.mock("./board-view.js", () => ({ draw() {}, resize() {}, worldHex: () => null }));
vi.mock("../sfx.js", () => ({ Sfx: { cancel() {}, play() {} } }));
vi.mock("../audio.js", () => ({ sound() {}, music() {} }));
vi.mock("./sound.js", () => ({ playFx() {} }));
vi.mock("../view/store.js", () => ({ say: vi.fn(), reportFailure: vi.fn(), sentence: () => null, endSentence() {}, endAnswer: vi.fn(), refreshView() {}, showLobbyNote() {}, wantInvite: () => false }));
vi.mock("./practice.js", async (original) => ({ ...(await original()), botSoon() {} }));

const cardWith = (side, ...kinds) => CARDS.findIndex((c) => c.side === side && c.opts.map((o) => o.k).join() === kinds.join());

/** Opens a game in which the player is the dwarves and has two actions, after `change` has set the scene. */
function openDwarves(change = () => {}, fields = { local: true }) {
    const kept = applyAct(initialState(sha256("choices")), { t: "keep" });
    const state = structuredClone(applyAct(kept, { t: "place", pos: [[2, 0], [0, 2], [-2, 0]] }));
    Object.assign(state, { turn: 1, actionsUsed: 0, actionsMax: 2 });
    change(state);
    const g = { gid: "practice-1", creator: me, players: ["@other:x", me], state, n: 0, log: [], joins: [], outbox: [], ts: 0, ...fields };
    games.set(g.gid, g);
    openGame(g.gid);
    return g;
}

vi.stubGlobal("requestAnimationFrame", () => 0);
beforeEach(() => {
    closeGame();
    vi.restoreAllMocks();
    say.mockClear();
    games.clear();
});

describe("clicks on the deck", () => {
    it("draw once for a double click, and again for a click later", () => {
        const now = vi.spyOn(performance, "now").mockReturnValue(10000);
        const g = openDwarves();

        clickDeck();
        now.mockReturnValue(10250);
        clickDeck();

        expect(g.state.actionsUsed).toBe(1);

        now.mockReturnValue(11000);
        clickDeck();
        expect(g.state.actionsUsed).toBe(2);
    });
});

describe("a card too many to discard", () => {
    it("is refused with a reason", () => {
        const g = openDwarves((st) => (st.needDiscard = 1));
        const [first, second] = g.state.hands[1];

        cardClick(first);
        expect(say).not.toHaveBeenCalled();
        cardClick(second);

        expect(picks().discard).toEqual([first]);
        expect(say).toHaveBeenCalledWith("You only have to discard 1 card. Tap a picked one to keep it instead.");
    });
});

describe("a move that the game may not send", () => {
    const openRoom = (change) => {
        vi.spyOn(ZamWidget, "hasCapability").mockReturnValue(false);
        return openDwarves(change, { local: false });
    };

    it("goes back to the hand, and the player can go on", () => {
        const step = cardWith(1, "step", "shield");
        const g = openRoom((st) => (st.hands[1] = [step]));
        cardClick(step);
        tapHex(2, 0);
        tapHex(1, 0);

        expect(reportFailure).toHaveBeenCalledWith(g.gid, "Zam hasn't given this game permission to send moves.");
        expect(g.n).toBe(0);
        expect(turnState()).toBe("ready");
        expect(picks().card).toBe(-1);
        cardClick(step);
        expect(turnState()).toBe("target");
    });

    it("leaves the buttons working", () => {
        openRoom();

        press("draw");

        expect(turnState()).toBe("ready");
    });
});

describe("a tap that is refused", () => {
    it("asks who strikes when the dragon is tapped and two dwarves can", () => {
        const strike = cardWith(1, "strike");
        openDwarves((st) => {
            st.dwarves[0].pos = [1, 0];
            st.dwarves[1].pos = [0, 1];
            st.hands[1] = [strike];
        });
        cardClick(strike);

        tapHex(0, 0);

        expect(say).toHaveBeenCalledWith("Tap the dwarf who should strike.");
        expect(turnState()).toBe("target");
    });

    it("tells why a greyed card is no use, and keeps the picked one", () => {
        const [march, shield] = [cardWith(1, "march"), cardWith(1, "shield")];
        openDwarves((st) => (st.hands[1] = [march, shield]));
        cardClick(march);

        cardClick(shield);

        expect(say).toHaveBeenCalledWith("You can only use a Shield to block an attack.");
        expect(picks().card).toBe(march);
    });
});
