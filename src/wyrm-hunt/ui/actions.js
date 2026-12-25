// What the interface's buttons do outside of picking a play: starting, joining, resigning,
// deleting and replaying games. Taps that pick a play live in choices.js.
import { ZamGames } from "../zam-games.js";
import { refreshView, reportFailure, say, showLobbyNote } from "../view/store.js";
import { addMention } from "./host.js";
import { nameOf } from "./members.js";
import { joinGame, newGame, sendGameEvent } from "./moves.js";
import { awaited, opened, stopWaiting, waitFor } from "./open-game.js";
import { keepPractice, newPractice } from "./practice.js";
import { deleteGroup, dropGame, redactMine } from "./redact.js";
import { ingest, mergeRematches, seatOf } from "./room.js";
import { closeGame, curGame, openGame, refresh } from "./screens.js";
import { EVENT_TYPE, games, me } from "./state.js";

/** Starts a game against the computer on this device. */
export function startPractice(side, level) {
    openGame(newPractice(side, level));
}

/** Opens the room game that `making` posts (see newGame), if the player still waits for it by then. */
async function openWhenMade(making) {
    const wish = waitFor();
    const gid = await making;
    if (gid) openGame(gid, wish);
    // the room did not take it
    else stopWaiting(wish);
}

/** Challenges the room: posts a new game for anyone to join, and opens it. */
export function startRoomGame(side) {
    return openWhenMade(newGame(null, null, side));
}

export async function joinOpenGame() {
    const g = curGame();
    if (!g) return;
    // who joins here no longer waits for another game
    stopWaiting(awaited());
    try {
        await joinGame(g);
    } catch (e) {
        reportFailure(g.gid, "You couldn't join the game. Check your connection and try again.");
    }
}

/**
 * A button that needs a second tap within three seconds ("resign", "delete"): the first tap
 * arms it, the second does the thing. Returns whether this was the second.
 */
function armed(button) {
    const open = opened();
    clearTimeout(open.armTimer);
    const isSecond = open.armed === button;
    open.armed = isSecond ? null : button;
    if (!isSecond) {
        open.armTimer = setTimeout(() => {
            open.armed = null;
            refreshView();
        }, 3000);
    }
    refreshView();
    return isSecond;
}

export async function resign() {
    const g = curGame();
    if (!g || !armed("resign")) return;
    if (g.local) {
        clearTimeout(g.botTimer);
        g.resignedBy = seatOf(g, me);
        g.state = Object.assign({}, g.state, { winner: 1 - g.resignedBy });
        keepPractice();
        refresh();
        return;
    }
    const other = g.players[1 - seatOf(g, me)];
    const content = { v: 1, kind: "resign" };
    addMention(content, other, nameOf(me) + " resigned your Wyrm Hunt game.");
    // the resignation ends the game: the other player wins
    ZamGames.link(g.gid, content, { winners: other ? [other] : [] });
    say("Sending your resignation...", true);
    try {
        const r = await sendGameEvent(content);
        // never older than what was seen already: a slow clock must not turn a resignation into a cancel
        ingest({ type: EVENT_TYPE, sender: me, content, event_id: r && r.event_id, origin_server_ts: Math.max(Date.now(), g.ts) }, false);
        refresh();
    } catch (e) {
        reportFailure(g.gid, "Your resignation wasn't sent. Check your connection and try again.");
    }
}

/**
 * Another game with the same players: a new practice game, or a rematch posted to the room.
 * The player keeps their side unless `swap`; a rematch the other player already posted keeps its own.
 */
export async function rematch(swap) {
    const g = curGame();
    if (!g) return;
    const mine = seatOf(g, me);
    const side = swap ? 1 - mine : mine;
    if (g.local) {
        openGame(newPractice(side, g.level));
        return;
    }
    const other = g.players[1 - mine];
    mergeRematches(g.gid);
    const twin = Array.from(games.values()).find((o) => o.rematchOf === g.gid && !o.merged && seatOf(o, me) !== -1 && seatOf(o, other) !== -1);
    if (twin) {
        openGame(twin.gid);
        return;
    }
    await openWhenMade(newGame(other, g.gid, side));
}

export async function deleteGame() {
    const g = curGame();
    if (!g || seatOf(g, me) === -1 || !armed("delete")) return;
    if (g.local) {
        clearTimeout(g.botTimer);
        games.delete(g.gid);
        keepPractice();
        closeGame();
        return;
    }
    const group = deleteGroup(g.gid);
    group.forEach(dropGame);
    closeGame();
    showLobbyNote("Deleting the game...", false);
    let failed = 0;
    for (let i = 0; i < group.length; i++) {
        try {
            failed += (await redactMine(group[i], i === 0)).failed;
        } catch (e) {
            failed++;
        }
    }
    showLobbyNote(failed ? "Part of the game couldn't be deleted, so the other player may still see it." : "Game deleted.", !!failed);
}

/** Hides the result of a finished game, so the player can look at the board in colour. */
export function viewBoard() {
    opened().result = "away";
    refresh();
}
