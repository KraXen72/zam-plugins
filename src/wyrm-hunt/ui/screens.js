// Switching between the lobby and a game, and redrawing the open game.
import { Sfx } from "../sfx.js";
import { music } from "../audio.js";
import { refreshView } from "../view/store.js";
import { draw, resize } from "./board-view.js";
import { syncTurn } from "./turn.js";
import { storeGet, storeSet } from "./dom.js";
import { cancelEnding, scheduleEnding } from "./ending.js";
import { ZamGames } from "../zam-games.js";
import { joinGame } from "./moves.js";
import { botSoon } from "./practice.js";
import { isDone, resolveGame, seatOf } from "./room.js";
import { readWholeGame } from "./sync.js";
import { games, me, ui, view } from "./state.js";

export function curGame() {
    return view.gid ? games.get(view.gid) : null;
}
export function seenKey(gid) {
    return "wyrmhunt.seen." + gid;
}
/** Notes that the player has seen the open room game up to its last move. */
function markSeen(g) {
    if (g.local || seatOf(g, me) === -1 || g.n <= view.seen) return;
    view.seen = g.n;
    storeSet(seenKey(g.gid), String(g.n));
}
export function openGame(gid) {
    const g = resolveGame(gid);
    if (!g) return;
    view.gid = g.gid;
    music("game");
    view.endFor = null;
    view.boardViewed = null;
    cancelEnding();
    if (ui.board3d) ui.board3d.resetEnding();
    view.resignArmed = false;
    view.deleteArmed = false;
    view.hover = -1;
    if (ui.board3d) ui.board3d.setActive(true);
    const seen = storeGet(seenKey(g.gid));
    view.seen = seen === null ? -1 : Number(seen);
    // only a room game opened before and still on has news to tell
    view.since =
        seen !== null && !g.local && seatOf(g, me) !== -1 && !isDone(g)
            ? view.seen
            : null;
    // A seat already held by this player (a rematch) is joined by this device, so the game can start.
    if (!g.state && seatOf(g, me) !== -1 && g.creator !== me && !g.joinSent) {
        g.joinSent = true;
        joinGame(g).catch(() => {});
    }
    // a restored practice game may be waiting for the computer
    if (g.local) botSoon(g);
    refresh();
    // the game screen is in the page now: let the board fit the space it leaves
    requestAnimationFrame(resize);
    // a v2 game may have events the room's first reads did not bring: read the whole game
    if (ZamGames.isV2Id(g.gid) && !g.local) readWholeGame(g.gid);
}
export function closeGame() {
    Sfx.cancel();
    view.gid = null;
    music("menu");
    cancelEnding();
    if (ui.board3d) ui.board3d.setActive(false);
    syncTurn(null, -1, true);
    refreshView();
}
/** Redraws the open game, after the turn machine has caught up with its state. */
export function refresh() {
    const g = curGame();
    if (g) markSeen(g);
    // an online move on its way to the server locks the controls until the server answers
    syncTurn(g, g ? seatOf(g, me) : -1, g ? isDone(g) || !!g.sending : true);
    scheduleEnding(g);
    refreshView();
    draw();
}
