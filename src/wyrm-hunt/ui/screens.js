// Switching between the lobby and a game, and redrawing the open game.
import { Sfx } from "../sfx.js";
import { music } from "../audio.js";
import { draw, resize } from "./board-view.js";
import { syncTurn } from "./turn.js";
import { $, storeSet } from "./dom.js";
import { hideEnding } from "./ending.js";
import { renderGame } from "./hud.js";
import { renderLobby } from "./lobby.js";
import { joinGame } from "./moves.js";
import { isDone, resolveGame, seatOf } from "./room.js";
import { games, me, ui, view } from "./state.js";

export function curGame() {
    return view.gid ? games.get(view.gid) : null;
}
export function seenKey(gid) {
    return "wyrmhunt.seen." + gid;
}
export function openGame(gid) {
    const g = resolveGame(gid);
    if (!g) return;
    view.gid = g.gid;
    music("game");
    view.endFor = null;
    hideEnding();
    if (ui.board3d) ui.board3d.resetEnding();
    view.resignArmed = false;
    view.deleteArmed = false;
    view.hover = -1;
    $("lobby").hidden = true;
    $("game").hidden = false;
    if (ui.board3d) ui.board3d.setActive(true);
    resize();
    storeSet(seenKey(g.gid), String(g.n));
    // A seat already held by this player (a rematch) is joined by this device, so the game can start.
    if (!g.state && seatOf(g, me) !== -1 && g.creator !== me && !g.joinSent) {
        g.joinSent = true;
        joinGame(g).catch(() => {});
    }
    refresh();
}
export function closeGame() {
    Sfx.cancel();
    view.gid = null;
    music("menu");
    $("game").hidden = true;
    $("lobby").hidden = false;
    if (ui.board3d) ui.board3d.setActive(false);
    syncTurn(null, -1, true);
    renderLobby();
}
/** Redraws the open game, after the turn machine has caught up with its state. */
export function refresh() {
    const g = curGame();
    syncTurn(g, g ? seatOf(g, me) : -1, g ? isDone(g) : true);
    renderGame();
    draw();
}
