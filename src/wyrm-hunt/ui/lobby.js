// The lobby: the game lists, the note under them, the lobby's side and level pickers and the rules overlay.
import { sound } from "../audio.js";
import { $, el } from "./dom.js";
import { avatarEl, nameOf } from "./members.js";
import { gameStatus, isDone, seatOf } from "./room.js";
import { openGame } from "./screens.js";
import { games, me } from "./state.js";

export function renderLobby() {
    const mine = [];
    const open = [];
    const done = [];
    const list = Array.from(games.values()).sort((a, b) => b.ts - a.ts);
    for (const g of list) {
        if (g.merged) continue;
        const slot = seatOf(g, me);
        if (isDone(g)) {
            if (slot !== -1 && !g.cancelled) done.push(g);
        } else if (slot !== -1) mine.push(g);
        else if (g.players.indexOf(null) !== -1 && g.creator !== me)
            open.push(g);
    }
    fillList($("my-games"), $("my-empty"), mine);
    fillList($("open-games"), $("open-empty"), open);
    fillList($("done-games"), $("done-empty"), done.slice(0, 10));
}
function fillList(ul, empty, items) {
    ul.textContent = "";
    empty.hidden = items.length > 0;
    for (const g of items) {
        const st = gameStatus(g);
        const slot = seatOf(g, me);
        let vs;
        if (slot === -1)
            vs =
                (g.players[0] ? nameOf(g.players[0]) : "Open seat") +
                " vs " +
                (g.players[1] ? nameOf(g.players[1]) : "Open seat");
        else {
            const other = g.players[1 - slot];
            vs =
                (slot === 0 ? "Dragon" : "Dwarves") +
                ", " +
                (other ? "vs " + nameOf(other) : "waiting for an opponent");
        }
        const li = el("li");
        const b = el("button", { type: "button" });
        const face =
            slot === -1 ? g.players[0] || g.players[1] : g.players[1 - slot];
        if (face) b.appendChild(avatarEl(face));
        b.appendChild(el("span", { className: "vs" }, vs));
        b.appendChild(
            el("span", { className: "tag" + (st.go ? " go" : "") }, st.text),
        );
        b.addEventListener("click", () => openGame(g.gid));
        li.appendChild(b);
        ul.appendChild(li);
    }
}
export function showLobbyNote(text, isError) {
    const n = $("lobby-note");
    n.textContent = text || "";
    n.hidden = !text;
    n.className = "note" + (isError ? " err" : "");
}

/** Opens or closes the rules; each rule card rises in a little after the one before. */
export function toggleRules() {
    const box = $("rules");
    box.hidden = !box.hidden;
    sound(box.hidden ? "bookClose" : "bookOpen", { v: 0.8 });
    if (box.hidden) return;
    setTimeout(() => sound("page", { v: 0.5 }), 120);
    box.querySelectorAll(".rule-card").forEach((card, n) => {
        card.style.animation = "none";
        void card.offsetWidth;
        card.style.animation = "";
        card.style.animationDelay = n * 70 + "ms";
    });
}
/** The side picked in the lobby: 0 dragon, 1 dwarves. */
export function chosenSide() {
    const picked = document.querySelector('input[name="side"]:checked');
    return picked && picked.value === "1" ? 1 : 0;
}
/** The computer's strength picked in the lobby. */
export function chosenLevel() {
    const picked = document.querySelector('input[name="level"]:checked');
    return picked ? picked.value : "easy";
}
