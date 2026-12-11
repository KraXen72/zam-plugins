// Sound and banners for what just happened in a game.
import { Sfx } from "../sfx.js";
import { sound } from "../audio.js";
import { $ } from "./dom.js";
import { ENDING_DELAY } from "./ending.js";
import { seatOf } from "./room.js";
import { curGame } from "./screens.js";
import { FX_SOUND, me, ui } from "./state.js";

export function playFx(fx, winner) {
    const seen = new Set();
    for (const f of fx || []) {
        const name = FX_SOUND[f.t];
        if (name && !seen.has(name)) {
            seen.add(name);
            Sfx.play(name);
        }
    }
    if (winner !== undefined && winner !== null && winner !== -1) {
        const mine = seatOf(curGame() || { players: [] }, me);
        Sfx.later(250, mine === -1 || winner === mine ? "win" : "lose");
    }
    const g = curGame();
    const reason = g && g.state ? g.state.reason : undefined;
    const turn = (fx || []).find((f) => f.t === "turn");
    if (turn && g && (winner === undefined || winner === null || winner === -1)) turnSplash(g, turn.side);
    if (winner !== undefined && winner !== null && winner !== -1) ui.endingAt = performance.now() + ENDING_DELAY;
    if (ui.board3d) ui.board3d.play(fx, winner === -1 ? undefined : winner, reason);
}

/** A banner across the middle when the turn passes, so nobody misses whose move it is. */
let splashTimer = 0;
function turnSplash(g, side) {
    const slot = seatOf(g, me);
    const box = $("turn-splash");
    const mine = side === slot;
    box.textContent = mine ? "Your turn" : side === 0 ? "The dragon's turn" : "The dwarves' turn";
    box.className = "turn-splash" + (mine ? " mine" : "");
    void box.offsetWidth; // restarts the animation
    box.classList.add("show");
    clearTimeout(splashTimer);
    splashTimer = setTimeout(() => box.classList.remove("show"), 1500);
    if (mine) sound("lock", { v: 0.5, rate: 0.8 });
}
