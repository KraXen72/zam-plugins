// Theme and loading the room's history.
import { ZamWidget } from "../widget-api.js";
import { ZamGames } from "../zam-games.js";
import { draw } from "./board-view.js";
import { markGamesRead, refreshView, showLobbyNote } from "../view/store.js";
import { revealDue } from "./moves.js";
import { ingestRedaction } from "./redact.js";
import { sendWaiting } from "./outbox.js";
import { isOpen, opened } from "./open-game.js";
import { ingest } from "./room.js";
import { refresh } from "./screens.js";
import { games, ui } from "./state.js";

export function applyTheme(name) {
    document.documentElement.setAttribute(
        "data-theme",
        name === "dark" ? "dark" : "light",
    );
    if (ui.board3d) ui.board3d.setTheme(name === "dark");
    draw();
}
const byTs = (a, b) =>
    (Number(a.origin_server_ts) || 0) - (Number(b.origin_server_ts) || 0);

// a v2 game being read on its own, by game id
const wholeReads = new Map();

/**
 * Reads one v2 game on its own (its events can sit far apart in the room's history) and
 * takes it in. The loading bar shows over the game screen while it is open, else the lobby.
 */
export function readWholeGame(gid) {
    if (!ZamGames.isV2Id(gid)) return Promise.resolve();
    const running = wholeReads.get(gid);
    if (running) return running;
    const el = opened() ? ui.gameEl : ui.lobbyEl;
    const bar = el ? ZamGames.loadingBar(el) : null;
    if (bar) bar.set("Loading game...");
    const done = ZamGames.readGame(gid)
        .then((events) => {
            events.forEach((ev) => ingest(ev, false));
        })
        .catch(() => {
            /* the game stays as far as it was read */
        })
        .then(() => {
            wholeReads.delete(gid);
            if (games.has(gid)) sendWaiting(games.get(gid));
            if (bar) bar.set(null);
            if (isOpen(gid)) refresh();
            refreshView();
        });
    wholeReads.set(gid, done);
    return done;
}

/**
 * Loads the room's games: the newest events, the games those start, then the history.
 * The lobby waits for the games to be in; the redactions are applied after them.
 */
export async function loadRoom() {
    const bar = ui.lobbyEl ? ZamGames.loadingBar(ui.lobbyEl) : null;
    const failed = new Set();
    // the redactions are read at the same time and applied after the games
    const redsRead = ZamWidget.readEvents("m.room.redaction", 400).catch(
        () => [],
    );
    try {
        await ZamGames.loadRoom({
            quickLimit: 100,
            fullLimit: 600,
            onEvents(events) {
                events.forEach((ev) => ingest(ev, false));
                refreshView();
            },
            onPhase(name) {
                if (name.indexOf("error:") === 0) {
                    failed.add(name.slice(6));
                    return;
                }
                if (!bar) return;
                if (name === "quick" || name === "games") bar.set("Loading games...");
                else if (name === "history") bar.set("Loading older games...");
                else if (name === "done") bar.set(null);
            },
        });
    } catch (_) {
        failed.add("quick");
        failed.add("history");
    }
    // the host answers once its search of the room is over, so only now may an empty list say there are no games
    if (failed.has("quick") && failed.has("history"))
        showLobbyNote("The games in this room couldn't be loaded. Close the game and open it again.", true);
    markGamesRead();
    refreshView();
    const reds = await redsRead;
    reds.slice().sort(byTs).forEach(ingestRedaction);
    revealDue();
    games.forEach(sendWaiting);
    refreshView();
}
