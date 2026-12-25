// The part of look.mjs taps that runs in the built widget's page: where an element can be tapped, and what the game
// says after a tap.
import { faintTest, gridIn, isBoard, isOnScreen, nameOf, seenShare, tapTaker, withEverythingSolid } from "./seen-page.js";

const ANSWER = ".notice, [data-answer]";
/** An answer smaller than this, in px, or of which less than this share shows, can't be read: it is meant for screen readers, or lies under something. */
const LEAST_SIZE = 8;
const LEAST_SEEN = 0.5;
/** So many frames an answer gets to appear. */
const FRAMES = 30;
/** By so many px an answer may run off the screen: its padding, not its text. */
const EDGE = 8;

/** The answers that have appeared or changed since the last tap, and the dwarves the board has ringed. */
const answers = new Set();
let pulses = [];

function note(node) {
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!el) return;
    const around = el.closest(ANSWER);
    if (around) answers.add(around);
    for (const answer of el.querySelectorAll(ANSWER)) answers.add(answer);
}
new MutationObserver((changes) => {
    for (const { type, target, addedNodes } of changes) type === "childList" ? addedNodes.forEach(note) : note(target);
}).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-answer"] });

const board = window.wyrmBoard;
const pulseDwarves = board.pulseDwarves;
board.pulseDwarves = function (list) {
    pulses = list;
    return pulseDwarves.call(this, list);
};

/** Forgets what the game has said so far. */
window.forgetAnswers = () => {
    answers.clear();
    pulses = [];
};

function canBeRead(el, isFaint) {
    const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
    if (!el.isConnected || Math.min(width, height) < LEAST_SIZE) return false;
    if (left < -EDGE || top < -EDGE || right > innerWidth + EDGE || bottom > innerHeight + EDGE) return false;
    return seenShare(el, isFaint) >= LEAST_SEEN;
}

/** What the game has said since forgetAnswers(), once it has had `within` ms and enough frames for it: its text, and how far from the point `at` (null: anywhere) it stands. */
window.takeAnswers = async (at, within) => {
    // a busy computer draws few frames, and a warning fades in over some of them
    const start = performance.now();
    for (let frames = 0; frames < FRAMES || performance.now() - start < within; frames++) await new Promise(requestAnimationFrame);
    const isFaint = faintTest();
    const readable = withEverythingSolid(() => [...answers].filter((el) => canBeRead(el, isFaint)));
    const distances = readable.map((el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return at ? Math.hypot(Math.max(left - at[0], 0, at[0] - right), Math.max(top - at[1], 0, at[1] - bottom)) : 0;
    });
    const said = readable.map((el) => el.textContent.trim() || "(lights up)");
    if (pulses.length) said.push("(rings the dwarves)");
    return { text: [...new Set(said)].join(" "), distance: at && distances.length ? Math.round(Math.min(...distances)) : null };
};

/** What the player sees at a point of the board before the tap: the part of the interface that takes it, or the cursor. */
window.lookAtBoard = (point) => ({ cover: tapTaker(point), looks: `cursor ${document.getElementById("stage").style.cursor || "default"}` });

/**
 * Where a tap finds the element that `selector` stands for: { point }, the free point nearest to its middle, with
 * what the player sees of it. `point` is null when there is no such element on the screen, when it is a card that has
 * scrolled off it (`isAway`), or when something else takes every tap (`cover`).
 */
window.lookAt = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return { point: null, looks: "not on the screen" };
    const card = el.closest(".hand .card");
    const looks = [el.disabled && "disabled", card?.classList.contains("dim") && "greyed", card?.querySelector(".opt.lost") && "struck option"].filter(Boolean).join(", ");
    const box = el.getBoundingClientRect();
    const middle = [box.left + box.width / 2, box.top + box.height / 2];
    const farness = ([x, y]) => Math.hypot(x - middle[0], y - middle[1]);
    const points = gridIn(box, 4).filter(isOnScreen).sort((a, b) => farness(a) - farness(b));
    const takesTap = (point) => {
        const hit = document.elementFromPoint(...point);
        return hit && (el.contains(hit) || card?.contains(hit));
    };
    const point = points.find(takesTap);
    if (point) return { point, looks };
    // the cards at the ends of a phone's wheel fade out beside the screen
    if (card && (!points.length || faintTest()(card))) return { point: null, isAway: true, looks };
    if (!points.length) return { point: null, looks: "not on the screen" };
    const covers = points.map((p) => document.elementFromPoint(...p)).filter((hit) => hit && !isBoard(hit));
    return { point: null, cover: covers.length ? nameOf(covers[0]) : "the board", looks };
};
