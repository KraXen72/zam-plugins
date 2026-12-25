// When a game ends, the board plays its closing scene while the picture fades to grey; then
// the result appears on a band across the board, with the next steps below it. How far this has
// come is the open game's `result` (see gameRecord in open-game.js).
import { SIDE_DWARVES } from "../rules.js";
import { refreshView, watch } from "../view/store.js";
import { nameOf } from "./members.js";
import { opened } from "./open-game.js";
import { isDone, seatOf } from "./room.js";
import { curGame } from "./screens.js";
import { me, ui } from "./state.js";

/** How many ms after the winning move's scene starts on the board the result shows: the dragon takes its time to fall. */
export const endingDelay = (winner) => (winner === SIDE_DWARVES ? 6500 : 5000);

/** Shows the result of the open game `g` once its closing scene has played. */
export function scheduleResult(g) {
    const open = opened();
    if (!isDone(g) || g.cancelled) {
        // a winning move can be taken back: the game goes on, and its next end has a scene of its own
        clearTimeout(open.resultTimer);
        open.result = null;
        open.resultDue = 0;
        return;
    }
    if (open.result) return;
    open.result = "due";
    armResult(open);
}

/**
 * Shows the result once it is due. The winning move may wait for the dragon to land first
 * (see Board.play): then the result waits until its scene has started, which moves
 * `resultDue` later (see playFx).
 */
function armResult(open) {
    const waiting = () => open.resultDue > performance.now() || (ui.board3d && ui.board3d.dragonWaiting());
    open.resultTimer = setTimeout(
        () => {
            if (waiting()) return armResult(open);
            open.result = "shown";
            refreshView();
        },
        Math.min(500, Math.max(0, open.resultDue - performance.now())),
    );
}

/** The title and the one line of the open game's result, for the player or a watcher, while it shows; else null. */
export function shownResult() {
    watch();
    if (opened()?.result !== "shown") return null;
    const g = curGame();
    const slot = seatOf(g, me);
    const st = g.state;
    const won = slot !== -1 && st.winner === slot;
    const title = slot === -1 ? (st.winner === SIDE_DWARVES ? "Dwarves win" : "Dragon wins") : won ? "Victory" : "Defeat";
    return { title, reason: endingReason(g), won: slot === -1 || won };
}

/** One line on how the game ended, in the players' terms. */
function endingReason(g) {
    const st = g.state;
    if (g.resignedBy !== -1 && g.resignedBy !== undefined) return nameOf(g.players[g.resignedBy]) + " resigned.";
    if (st.winner === SIDE_DWARVES) return "The dwarves killed the dragon.";
    if (st.reason === "time") return "The dwarves ran out of cards, and the dragon got away.";
    return "All three dwarves are dead.";
}
