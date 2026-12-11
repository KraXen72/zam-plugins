// Picking a play: taps on cards, options, dwarves and hexes go to the turn machine (turn.js);
// this module adds the sounds and messages, and sends a play once it is complete.
import { wireAct } from "../rules.js";
import { sound } from "../audio.js";
import { worldHex } from "./board-view.js";
import { flash } from "./hud.js";
import { sendAct } from "./moves.js";
import { curGame, refresh } from "./screens.js";
import { ui } from "./state.js";
import { picks, turnSend, turnState } from "./turn.js";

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

export function clearSel() {
    turnSend("cancel");
}

export function cardClick(id) {
    const g = curGame();
    if (!g || !g.state || g.state.winner !== -1) return;
    const state = turnState();
    if (state === "hands") return flash("Keep your hand or draw a new one first.");
    if (state === "placing") return flash("Place the dwarves first.");
    if (state === "watching" && g.state.phase === "hands") return flash("The dragon is looking at its hand.");
    if (state === "watching" && g.state.phase === "setup") return flash("The dwarves are taking position.");
    if (state === "discarding") {
        const had = picks().discard.length;
        pick({ type: "card", id });
        const now = picks().discard.length;
        if (now !== had) sound(now > had ? "pick" : "unpick", { v: now > had ? 0.7 : 0.6 });
        return;
    }
    const before = picks().card;
    if (!pick({ type: "card", id })) return;
    if (picks().card === id && before !== id) sound("pick", { v: 0.8 });
    else if (before === id) sound("unpick", { v: 0.6 });
}
export function setOpt(oi) {
    pick({ type: "option", oi });
}
export function toggleBlock(i) {
    pick({ type: "block", i });
}
export function pickArea(k, a) {
    pick({ type: "area", k, a });
}
export function boardPick(clientX, clientY) {
    const state = turnState();
    if (state !== "placing" && state !== "target" && state !== "confirm") return;
    const h = worldHex(clientX, clientY);
    if (h) tapHex(h[0], h[1]);
}
/** A tap on board hex (q, r): places a dwarf, or picks a target of the play. */
export function tapHex(q, r) {
    pick({ type: "tap", q, r });
}
export function sendChosen() {
    const ctx = picks();
    if (turnState() !== "confirm" || !ctx.chosen) return;
    sendAct(wireAct(ctx.chosen, ctx.alloc));
}
