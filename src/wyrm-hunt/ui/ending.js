// The ending screen shown when a game ends.
import { SIDE_DWARVES } from "../rules.js";
import { $, el } from "./dom.js";
import { nameOf } from "./members.js";
import { isDone, seatOf } from "./room.js";
import { me, ui, view } from "./state.js";

// When a game ends, the board plays its closing scene while the picture fades to grey;
// then the result grows in from the middle with a burst of embers, and the next steps below.
export const ENDING_DELAY = 3200; // ms between the winning move and the result
let endingTimer = 0;
export function renderEnding(g) {
    const finished = isDone(g);
    $("game").classList.toggle("ended", finished && !g.cancelled);
    if (!finished || g.cancelled) {
        hideEnding();
        return;
    }
    if (view.endFor === g.gid) return;
    view.endFor = g.gid;
    endingTimer = setTimeout(() => showEnding(g), Math.max(0, ui.endingAt - performance.now()));
}
function showEnding(g) {
    if (view.gid !== g.gid) return;
    const slot = seatOf(g, me);
    const st = g.state;
    const won = slot !== -1 && st.winner === slot;
    const box = $("ending");
    box.classList.toggle("won", slot === -1 || won);
    $("ending-title").textContent = slot === -1 ? (st.winner === SIDE_DWARVES ? "Dwarves win" : "Dragon wins") : won ? "Victory" : "Defeat";
    $("ending-sub").textContent = endingReason(g);
    $("ending-again").hidden = $("rematch").hidden;
    const burst = $("ending-burst");
    burst.textContent = "";
    for (let i = 0; i < 46; i++) {
        const s = el("span", { className: "ember" });
        const a = Math.random() * Math.PI * 2;
        const r = 120 + Math.random() * 260;
        s.style.setProperty("--x", (Math.cos(a) * r).toFixed(0) + "px");
        s.style.setProperty("--y", (Math.sin(a) * r * 0.55 - 40).toFixed(0) + "px");
        s.style.animationDelay = (Math.random() * 0.5).toFixed(2) + "s";
        burst.appendChild(s);
    }
    box.hidden = false;
}
export function hideEnding() {
    clearTimeout(endingTimer);
    $("ending").hidden = true;
}
/** One line on how the game ended, in the players' terms. */
function endingReason(g) {
    const st = g.state;
    if (g.resignedBy !== -1 && g.resignedBy !== undefined) return nameOf(g.players[g.resignedBy]) + " resigned.";
    if (st.winner === SIDE_DWARVES) return "The dwarves brought the dragon down.";
    if (st.reason === "time") return "The dwarves spent every card; the dragon manages to get away.";
    return "No dwarf is left standing.";
}
