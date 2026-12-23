// The view's reactive state, and the bridge from the game logic to it.
//
// The game logic (ui/) keeps its state in plain objects that it changes in place: the games,
// the open game (`view`) and the turn machine. After every change it calls refreshView(),
// which ticks one signal; every component that reads the game calls watch() first, so it
// recomputes from the current state. The few things only the interface knows (a flashed
// warning, the lobby's picks, whether the rules are open) are signals of their own here.
import { createSignal } from "solid-js";
import { sound } from "../audio.js";
import { storeGet, storeSet } from "../ui/dom.js";

const [tick, setTick] = createSignal(0);

/** Makes the calling computation recompute whenever the game state changes. */
export function watch() {
    tick();
}

/** Redraws the interface from the game state. */
export function refreshView() {
    setTick((n) => n + 1);
}

/* ---- a warning above the tray for a few seconds ------------------------------------------- */

const [flashed, setFlashed] = createSignal(null);
let flashTimer = 0;
export { flashed };

/**
 * Shows `text` above the tray for a few seconds, e.g. "That move is not legal." The notice
 * ends itself when its fade-out finishes; the timer only clears a warning no tray showed.
 */
export function flash(text) {
    clearTimeout(flashTimer);
    // a new object each time, so a repeated warning plays its entrance again
    const warning = { text };
    setFlashed(warning);
    flashTimer = setTimeout(() => endFlash(warning), 8000);
}

/** Clears `warning`, unless a newer one has replaced it. */
export function endFlash(warning) {
    if (flashed() === warning) setFlashed(null);
}

/* ---- the lobby ------------------------------------------------------------------------------ */

const [lobbyNote, setLobbyNote] = createSignal(null);
export { lobbyNote };

/** A line under the lobby's buttons, e.g. "Game deleted."; an empty text hides it. */
export function showLobbyNote(text, isError) {
    setLobbyNote(text ? { text, isError: !!isError } : null);
}

// until the room's games have been read, an empty list says it is searching
const [gamesLoaded, setGamesLoaded] = createSignal(false);
export { gamesLoaded };
export function markGamesRead() {
    setGamesLoaded(true);
}

/** A choice kept in local storage between visits. */
function stored(key, read, write) {
    const [value, setValue] = createSignal(read(storeGet(key)));
    const set = (v) => {
        setValue(() => v);
        storeSet(key, write(v));
    };
    return [value, set];
}

/** The side the player picked in the lobby: 0 the dragon, 1 the dwarves. */
export const [chosenSide, setChosenSide] = stored("wyrmhunt.side", (s) => (s === "1" ? 1 : 0), String);
/** The computer's strength for practice games. */
export const [chosenLevel, setChosenLevel] = stored("wyrmhunt.level", (s) => (["easy", "medium", "hard"].includes(s) ? s : "easy"), String);
/** Whether a new room game also posts an invite card to the chat. */
export const [wantInvite, setWantInvite] = stored("wyrmhunt.invite", (s) => s !== "0", (on) => (on ? "1" : "0"));

/* ---- the rules ------------------------------------------------------------------------------ */

const [rulesOpen, setRulesOpen] = createSignal(false);
export { rulesOpen };

/** Opens or closes the rules, with the sound of a book. */
export function toggleRules() {
    const open = !rulesOpen();
    setRulesOpen(open);
    sound(open ? "bookOpen" : "bookClose", { v: 0.8 });
    if (open) setTimeout(() => sound("page", { v: 0.5 }), 120);
}

/* ---- moments in a game ---------------------------------------------------------------------- */

// whether the pointer is on something that costs an action (a playable card, the deck)
const [costHovered, setCostHovered] = createSignal(false);
export { costHovered };
/** Makes the action orb that a play or draw would spend flicker while the pointer is on it. */
export function showCost(on) {
    setCostHovered(!!on);
}

// whose turn it now is, shown on a band across the board; `n` restarts the animation
const [turnBand, setTurnBand] = createSignal(null);
export { turnBand };
let bandCount = 0;
export function showTurnBand(text, mine) {
    setTurnBand({ text, mine, n: ++bandCount });
}

// the result of a finished game, shown once its closing scene has played
const [ending, setEnding] = createSignal(null);
export { ending };
export function showEnding(result) {
    setEnding(result);
}
export function hideEnding() {
    setEnding(null);
}

/** Whether the player has slid the 3D board's view off the board's centre. */
export const [viewPanned, setViewPanned] = createSignal(false);

/* ---- the card a long press opened in full ------------------------------------------------- */

const [detailCard, setDetailCard] = createSignal(-1);
export { detailCard };
/** Opens a card's details over the screen; -1 closes them. */
export function showCardDetail(id) {
    setDetailCard(id);
}
