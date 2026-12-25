// Sends the player's moves to the room, in order and without making the player wait.
//
// A move waits in `g.outbox` until the room has every move before it, so the room's record never
// has a gap. A send that fails is tried again with the same event; the other devices ignore a
// second copy of a move they already have.
import { ZamWidget } from "../widget-api.js";
import { ZamGames } from "../zam-games.js";
import { Sfx } from "../sfx.js";
import { refreshView, reportFailure } from "../view/store.js";
import { lastRecorded, takeBack } from "./early.js";
import { isOpen } from "./open-game.js";
import { ingest } from "./room.js";
import { refresh } from "./screens.js";
import { EVENT_TYPE, me } from "./state.js";

/** Seconds to wait before each new try. After the last one, the move is taken back. */
const RETRY_AFTER = [1, 3, 8, 20, 30];
/** Seconds until the player is told that a move is still on its way. */
const SLOW_AFTER = 2;

const wait = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/**
 * Queues the player's move, already shown on the board, for the room.
 *
 * @param {{ n: number, content: object, end: { winners: string[] } | null }} move
 *   the room event's content, and the result when the move ends the game
 */
export function queueMove(g, move) {
    g.outbox.push({ ...move, isSlow: false, hasFailed: false });
    sendWaiting(g);
}

/** Sends the moves of the game that can go now. Call it whenever the room's record has grown. */
export async function sendWaiting(g) {
    if (g.isSending) return;
    g.isSending = true;
    try {
        while (g.outbox.length && g.outbox[0].n === lastRecorded(g) + 1) await sendMove(g, g.outbox[0]);
    } finally {
        g.isSending = false;
    }
}

/** How sending the player's moves goes: "failed" while it is being retried, "slow" when it takes long, else null. */
export function sendingTrouble(g) {
    if (g.outbox.some((move) => move.hasFailed)) return "failed";
    return g.outbox.some((move) => move.isSlow) ? "slow" : null;
}

async function sendMove(g, move) {
    const slowTimer = setTimeout(() => {
        move.isSlow = true;
        refreshView();
    }, SLOW_AFTER * 1000);

    // linked just before the first try, so it names the latest events this device knows
    ZamGames.link(g.gid, move.content, move.end);
    const eventId = await sendUntilTaken(g, move);
    clearTimeout(slowTimer);

    // the room's own copy of the event may have arrived first, or another move in its place
    if (!g.outbox.includes(move)) return;
    if (eventId === null) return giveUp(g, move);
    g.outbox = g.outbox.filter((other) => other !== move);
    ingest({ type: EVENT_TYPE, sender: me, content: move.content, event_id: eventId, origin_server_ts: Date.now() }, false);
    refresh();
}

/** Sends the move until the room takes it. Returns the event's id, or null when every try failed or the move is no longer wanted. */
async function sendUntilTaken(g, move) {
    for (const seconds of [...RETRY_AFTER, null]) {
        if (!g.outbox.includes(move)) return null;
        try {
            const { event_id: eventId } = await ZamWidget.sendEvent(EVENT_TYPE, move.content);
            return eventId;
        } catch (_) {
            // tried again below, unless its event has reached the room all the same
        }
        if (seconds === null) return null;
        move.hasFailed = true;
        refreshView();
        await wait(seconds);
    }
}

/** The room never took the move: the game goes back to before it. */
function giveUp(g, move) {
    takeBack(g, move.n);
    // another game may be open by now: it goes on undisturbed
    if (isOpen(g.gid)) {
        Sfx.cancel();
        Sfx.play("error");
    }
    reportFailure(g.gid, "Your move couldn't be sent, so it was taken back. Check your connection and try again.");
    refresh();
}
