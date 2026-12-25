// Sends the player's moves to the room, in order and without making the player wait.
//
// A move waits in `g.outbox` until the room has every move before it, so the room's record never
// has a gap. Each one is an errand (errand.js), which starts when its turn has come. It leaves the
// outbox when the room has the move, or when the move is taken back (see early.js).
import { ZamGames } from "../zam-games.js";
import { Sfx } from "../sfx.js";
import { reportFailure } from "../view/store.js";
import { lastRecorded } from "./early.js";
import { isOpen } from "./open-game.js";
import { isDone, takeBackMove } from "./room.js";
import { roomErrand } from "./room-errand.js";
import { refresh } from "./screens.js";

/**
 * Queues the player's move, already shown on the board, for the room.
 *
 * @param {{ n: number, content: object, end: { winners: string[] } | null }} move
 *   the room event's content, and the result when the move ends the game
 */
export function queueMove(g, { n, content, end }) {
    const errand = roomErrand({
        // linked just before the first try, so it names the latest events this device knows
        prepare: () => ZamGames.link(g.gid, content, end),
        onTaken: () => sendWaiting(g),
        onFailed: () => giveUp(g, n),
    });
    g.outbox.push({ n, errand });
    sendWaiting(g);
}

/** Sends the next move of the game if it can go now. Call it whenever the room's record has grown. */
export function sendWaiting(g) {
    const [next] = g.outbox;
    if (next && next.n === lastRecorded(g) + 1) next.errand.go();
}

/** The room never took move `n`: the game goes back to before it. */
function giveUp(g, n) {
    takeBackMove(g, n);
    // another game may be open by now: it goes on undisturbed
    if (isOpen(g.gid)) {
        Sfx.cancel();
        Sfx.play("error");
    }
    refresh();
    // the other player may have resigned meanwhile: then there is no move to make any more. During an attack a
    // phone's rail has room for two lines
    g.takeBackNews = reportFailure(g.gid, isDone(g) ? "Your move wasn't sent, so it was taken back." : "Your move wasn't sent. Check your connection and try again.");
}
