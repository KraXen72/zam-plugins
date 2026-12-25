// Picking a move: taps on cards, options, dwarves, hexes and the game's buttons go to the turn
// machine (turn.js). This module tells the player why one is refused, adds the sounds that are not
// the cards' own (those come with their movement, see view/handMotion.js), and sends a move once
// it is complete.
import { sound } from "../audio.js";
import { worldHex } from "./board-view.js";
import { picksOfDrop } from "./drag.js";
import { endAnswer, say } from "../view/store.js";
import { sendAct } from "./moves.js";
import { opened } from "./open-game.js";
import { curGame, refresh } from "./screens.js";
import { ui } from "./state.js";
import { ON_BOARD, PICKING, picks, turnSend, turnState, whyNot } from "./turn.js";

/** Sends `event` to the turn machine, and a move it completes to the game. Returns whether it was allowed. */
function pick(event) {
    if (!turnSend(event)) {
        explain(event);
        return false;
    }
    endAnswer();
    if (turnState() === "sent") sendAct(picks().act);
    else refresh();
    return true;
}
/** Tells the player why `event` is refused. A wrong hex for a card or a dwarf stays without an answer here. */
function explain(event) {
    const { text, ask } = whyNot(event);
    if (ask) ui.board3d?.pulseDwarves(ask);
    if (ask || event.type !== "tap" || turnState() === "blocking") say(text);
}

/** A press on one of the game's buttons; `type` is its name in the turn machine (see whyNot in turn.js). */
export function press(type) {
    return pick({ type });
}
/** Puts back the picked card and its targets, or the picked blocks. */
export function cancelPick() {
    if (!turnSend("cancel")) return;
    endAnswer();
    refresh();
}

const DOUBLE_CLICK_MS = 400;
let deckClickedAt = -Infinity;
/** A click on the deck draws two cards. The second one of a double click means nothing: it would spend the other action too. */
export function clickDeck() {
    const now = performance.now();
    const isDouble = now - deckClickedAt < DOUBLE_CLICK_MS;
    deckClickedAt = now;
    if (!isDouble) press("draw");
}

export function cardClick(id) {
    const g = curGame();
    if (!g || !g.state || g.state.winner !== -1) return;
    // while answering an attack, a Guard or Shield blocks the next open hit
    if (pick({ type: "card", id }) && turnState() === "blocking") sound("lock", { v: 0.7 });
}
/** Picks card `id` up to drag it to its target. Returns whether it can be played; if not, the player is told why, as after a tap. */
export function takeCard(id) {
    if (!PICKING.has(turnState())) return false;
    // a card that is picked already starts over
    if (picks().card === id) turnSend("cancel");
    // set first: the redraw after the pick shows where the card can go
    opened().dragged = id;
    if (!pick({ type: "card", id })) opened().dragged = -1;
    return opened().dragged === id;
}
/**
 * Lets the dragged card go on board hex `hex` ([q, r]), or beside the board (null), where it is
 * put back. The game asks for what the drop leaves open, as it does after taps.
 */
export function dropCard(hex) {
    const events = picksOfDrop(turnState(), picks(), hex);
    opened().dragged = -1;
    opened().hover = -1;
    if (!events) return cancelPick();
    // each pick redraws; a card that only waits for its option has to be redrawn too
    if (!events.map(pick).includes(true)) refresh();
}
export function setOpt(oi) {
    // when the option completes the play, its card has just left with a sound of its own
    if (pick({ type: "option", oi }) && picks().card !== -1) sound("lock", { v: 0.7, rate: 1.15 });
}
/** The options of the picked card the player still has to choose between, as indices into its options; empty when there is no choice to make. */
export function cardOptions() {
    // a dragged card asks once it is let go
    if (turnState() !== "option" || opened().dragged !== -1) return [];
    return [...new Set(picks().all.map((o) => o.opt))];
}
/** A tap on hit i of the attack: blocks it, or answers the attack when it is blocked already. */
export function tapHit(i) {
    if (turnState() === "blocking" && picks().blocks.includes(i)) return press("respond");
    if (pick({ type: "block", i })) sound("lock", { v: 0.7 });
}
/** Puts the next wound of the chosen play into dragon area `a`. */
export function pickArea(a) {
    if (pick({ type: "area", a })) sound("stamp", { v: 0.6 });
}
export function boardPick(clientX, clientY) {
    if (!ON_BOARD.has(turnState())) return;
    const h = worldHex(clientX, clientY);
    if (h) tapHex(h[0], h[1]);
}
/** A tap on board hex (q, r): places a dwarf, picks a target of the play, or blocks the hit on the figure there. */
export function tapHex(q, r) {
    if (turnState() === "blocking") {
        // a second tap answers the attack, which has a sound of its own
        if (pick({ type: "tap", q, r }) && turnState() === "blocking") sound("lock", { v: 0.7 });
        return;
    }
    const isPlacing = picks().st?.phase === "setup";
    const placedBefore = placedCount();
    if (!pick({ type: "tap", q, r }) || !isPlacing) return;
    // a figure set down on the table, or picked up again
    if (placedCount() > placedBefore) sound("stamp", { v: 0.8 });
    else sound("stamp", { v: 0.4, rate: 1.2 });
}
function placedCount() {
    return picks().place.filter(Boolean).length;
}
