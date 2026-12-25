// Picking a play: taps on cards, options, dwarves and hexes go to the turn machine (turn.js);
// this module adds the messages and the sounds that are not the cards' own (those come with
// their movement, see view/handMotion.js), and sends a play once it is complete.
import { blockCards, defenceKind, hasDefence, KIND_NAME, wireAct } from "../rules.js";
import { sound } from "../audio.js";
import { worldHex } from "./board-view.js";
import { picksOfDrop } from "./drag.js";
import { flash } from "../view/store.js";
import { sendAct } from "./moves.js";
import { opened } from "./open-game.js";
import { curGame, refresh } from "./screens.js";
import { seatOf } from "./room.js";
import { me, ui } from "./state.js";
import { PICKING, picks, turnSend, turnState } from "./turn.js";

/** Sends `event` to the turn machine, then shows its message and sends a finished play. */
function pick(event) {
    if (!turnSend(event)) return false;
    const ctx = picks();
    if (ctx.note) flash(ctx.note);
    if (ctx.pulse && ui.board3d) ui.board3d.pulseDwarves(ctx.pulse);
    if (turnState() === "submit") sendAct(wireAct(ctx.chosen, ctx.alloc));
    else refresh();
    return true;
}

/** Puts back the picked card and its targets, or the picked blocks. */
export function cancelPick() {
    if (turnState() === "blocking") {
        if (picks().blocks.length) dropBlocks();
        return;
    }
    if (turnSend("cancel")) refresh();
}

export function cardClick(id) {
    const g = curGame();
    if (!g || !g.state || g.state.winner !== -1) return;
    const state = turnState();
    if (state === "hands") return flash("First decide whether to keep your hand.");
    if (state === "placing") return flash("First place your dwarves on the board.");
    if (state === "blocking") return blockWith(id);
    if (state === "watching" && g.state.phase === "hands") return flash("The dragon is still choosing its starting hand.");
    if (state === "watching" && g.state.phase === "setup") return flash("The dwarves are still being placed.");
    if (state === "watching") return flash(seatOf(g, me) === -1 ? "You are only watching this game." : "It's not your turn.");
    pick({ type: "card", id });
}
/** Picks card `id` up to drag it to its target. Returns whether it can be played; if not, the player is told why, as after a tap. */
export function takeCard(id) {
    if (!PICKING.has(turnState())) return false;
    // a card that is picked already starts over
    if (picks().card === id) turnSend("cancel");
    opened().dragged = id;
    pick({ type: "card", id });
    return opened().dragged === id;
}
/**
 * Lets the dragged card go on board hex `hex` ([q, r]), or beside the board (null), where it is
 * put back. The game asks for what the drop leaves open, as it does after taps.
 */
export function dropCard(hex) {
    const { card } = picks();
    const events = picksOfDrop(picks(), hex);
    opened().dragged = -1;
    opened().hover = -1;
    if (!events) return cancelPick();
    if (!events.length) return refresh();
    // the option may complete the play already: then the card is gone
    for (const event of events) if (picks().card === card) pick(event);
}
export function setOpt(oi) {
    // when the option completes the play, its card has just left with a sound of its own
    if (pick({ type: "option", oi }) && picks().card !== -1) sound("lock", { v: 0.7, rate: 1.15 });
}
/** The options of the picked card the player still has to choose between, as indices into its options; empty when there is no choice to make. */
export function cardOptions() {
    // a dragged card asks once it is let go
    if (turnState() !== "option" || opened().dragged !== -1) return [];
    const options = [];
    for (const o of picks().all) if (!options.includes(o.opt)) options.push(o.opt);
    return options.length > 1 ? options : [];
}
/** A tap on hit i of the attack: blocks it, or answers the attack when it is blocked already. */
export function tapHit(i) {
    if (turnState() !== "blocking") return;
    if (picks().blocks.includes(i)) return answerAttack();
    if (pick({ type: "block", i })) sound("lock", { v: 0.7 });
}
/** Answers the attack with the blocks picked so far (none: take every hit). */
export function answerAttack() {
    if (turnState() !== "blocking") return;
    sendAct({ t: "respond", block: picks().blocks.slice() });
}
/** Drops every block picked so far. */
export function dropBlocks() {
    pick({ type: "cancel" });
}
/**
 * A tap on a card while answering an attack: a Guard or Shield blocks the next open hit, and
 * a card already set to be spent on a block answers the attack.
 */
function blockWith(id) {
    const ctx = picks();
    if (!hasDefence(id, ctx.slot)) return flash("This card can't block. Only a " + KIND_NAME[defenceKind(ctx.slot)] + " can.");
    if (blockCards(ctx.st.hands[ctx.slot], ctx.slot, ctx.blocks.length).includes(id)) return answerAttack();
    const open = ctx.st.pending.hits.findIndex((_, i) => !ctx.blocks.includes(i));
    if (open !== -1) tapHit(open);
}
/** Puts the next wound of the chosen play into dragon area `a`. */
export function pickArea(a) {
    if (pick({ type: "area", a })) sound("stamp", { v: 0.6 });
}
export function boardPick(clientX, clientY) {
    const state = turnState();
    if (state !== "placing" && state !== "target" && state !== "confirm") return;
    const h = worldHex(clientX, clientY);
    if (h) tapHex(h[0], h[1]);
}
/** A tap on board hex (q, r): places a dwarf, or picks a target of the play. */
export function tapHex(q, r) {
    const placedBefore = placedCount();
    if (!pick({ type: "tap", q, r }) || turnState() !== "placing") return;
    const placed = placedCount();
    // a figure set down on the table, or picked up again
    if (placed > placedBefore) sound("stamp", { v: 0.8 });
    else if (placed < placedBefore) sound("stamp", { v: 0.4, rate: 1.2 });
}
function placedCount() {
    return picks().place.filter(Boolean).length;
}
export function sendChosen() {
    const ctx = picks();
    if (turnState() !== "confirm" || !ctx.chosen) return;
    if (ctx.rallyOpen) return pick({ type: "finishRally" });
    sendAct(wireAct(ctx.chosen, ctx.alloc));
}
