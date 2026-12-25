// The tags over the figures, shared by the 3D board (board3d.js) and the flat one (board2d.js).

import { writeCentred } from "../view/ink.js";

export function makeLabel(parent, kind, info) {
    const el = document.createElement("div");
    el.className = "board3d-label " + kind;
    if (info) el.style.setProperty("--dwarf", info.colour);
    parent.appendChild(el);
    el.hidden = true;
    return el;
}

/**
 * Writes a figure's label: the dwarf's letter, the health or wounds left, and a damage chip
 * per incoming hit (red, or struck through once blocked). The board updates on every hover,
 * so a label is only rewritten when its content changes: each rewrite restyles the page.
 */
export function fillLabel(label, { letter, text, title, threats }) {
    const key = JSON.stringify([letter, text, title, threats]);
    if (label.dataset.key === key) return;
    label.dataset.key = key;
    label.replaceChildren();
    if (letter) {
        const name = document.createElement("b");
        label.append(name);
        writeCentred(name, letter);
    }
    const value = document.createElement("span");
    value.textContent = text;
    label.append(value);
    for (const h of threats) {
        const chip = document.createElement("span");
        chip.className = "threat" + (h.blocked ? " blocked" : "");
        chip.textContent = "-" + h.dmg;
        label.append(chip);
    }
    label.title = title;
}

/** How tall a tag is, with a little air. */
const TAG_HEIGHT = 26;

/** How far beside a figure's foot its tag stands clear of him, as a share of how high it is held. */
const ASIDE = 0.55;
/** How far past the middle of the board, in px, a figure has to be before his tag changes sides: a shake of the camera stays within that. */
const ACROSS = 24;
/** From which share of its height on a tag that has come down stands wholly beside its figure. */
const LOWERED = 0.4;

/**
 * The CSS transform that holds a tag over the point `x` across the screen, its lower edge `y` down it. A figure on
 * the farthest hex, whose `foot` is that far down, would wear it behind the ledgers: there it comes down to the `top`
 * of the board's area (see areas.js), but never below his foot. Then it would hide him, so the lower it comes, the
 * further it goes aside, away from the `middle` of the board. With `staysOver`, for a word that is gone soon, it does
 * not. The side is kept on the `label`: a figure on the middle hex would else change it with every shake.
 */
export function tagTransform(label, { x, y, foot, top, middle, staysOver }) {
    if (!label.side || (x - middle) * label.side < -ACROSS) label.side = x < middle - ACROSS ? -1 : 1;
    const lowered = Math.max(y, Math.min(foot, top + TAG_HEIGHT));
    const height = foot - y;
    const share = staysOver || lowered === y ? 0 : Math.min(1, (lowered - y) / (LOWERED * height));
    const aside = share * label.side;
    return `translate(${(x + aside * ASIDE * height).toFixed(1)}px, ${lowered.toFixed(1)}px) translate(${(50 * aside - 50).toFixed(1)}%, -100%)`;
}

/** Shows or hides an element, touching the DOM only when that changes. */
export function setHidden(el, hidden) {
    if (el.hidden !== hidden) el.hidden = hidden;
}
