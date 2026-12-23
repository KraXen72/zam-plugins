// Where the interface covers the board, and how large the board can be between it. Both boards
// use this, so each stands in the middle of the screen with every hex free to tap.
//
// The sizes are in CSS pixels, as laid out in style.css.

import { ALL_HEXES } from "../rules.js";
import { hexCentre } from "./geometry.js";

/** The gap the fit leaves between the board and what covers the screen. */
const GAP = 6;
/** The share of the screen's width the board may take. */
const WIDEST = 0.97;
/** How much smaller the board gets with each try, until it fits. */
const SHRINK = 0.99;

/**
 * Where the interface leaves the board uncovered while the player picks a hex: between `top` and
 * `bottom`, except for the `covered` boxes, which reach in from the corners.
 */
function freeArea(w, h) {
    if (w <= 640) return phoneArea(w, h);
    // the two ledgers, in the upper corners
    const ledgerWidth = 280;
    const ledgers = [
        { left: 0, right: ledgerWidth, top: 0, bottom: 251 },
        { left: w - ledgerWidth, right: w, top: 0, bottom: 251 },
    ];
    if (h <= 480) return shortArea(h);

    const cardWidth = Math.min(156, Math.max(92, Math.min(0.17 * w, 0.19 * h)));
    const handTop = h - (cardWidth * 1.4 + 14);
    const timerBottom = 110;
    // the prompts stand beside the board in a wide window, and above the hand in a narrow one
    if (w / h >= 1.4) return { top: timerBottom + GAP, bottom: handTop - GAP, covered: ledgers };
    const trayHeight = 128;
    return { top: timerBottom + GAP, bottom: handTop - trayHeight - GAP, covered: ledgers };
}

/** An upright phone: prompts under the ledgers, and the action orbs and the deck in the corners above the hand. */
function phoneArea(w, h) {
    const cardWidth = Math.min(112, Math.max(84, 0.26 * w));
    const handTop = h - (cardWidth * 1.4 + 10);
    const promptBottom = 268;
    const covered = [
        // the action orbs, with Fury
        { left: 0, right: 135, top: handTop - 50, bottom: h },
        // the deck, with the hand count at its left
        { left: w - 67, right: w, top: handTop - 97, bottom: h },
        { left: w - 134, right: w, top: handTop - 33, bottom: h },
    ];
    return { top: promptBottom + GAP, bottom: handTop - GAP, covered };
}

/** A phone on its side: the hand sinks until only the picked card shows, and the ledgers make way. */
function shortArea(h) {
    const timerBottom = 100;
    const pickedCardHeight = 46;
    return { top: timerBottom + GAP, bottom: h - pickedCardHeight - GAP, covered: [] };
}

/** The corners and edge middles of every board hex, as points [x, z] on the ground. */
const HEX_OUTLINES = ALL_HEXES.flatMap(([q, r]) => {
    const centre = hexCentre(q, r);
    const points = [];
    for (let k = 0; k < 6; k++) {
        const angle = (Math.PI / 3) * k;
        const next = angle + Math.PI / 3;
        const corner = [centre.x + Math.cos(angle), centre.z + Math.sin(angle)];
        const middle = [centre.x + (Math.cos(angle) + Math.cos(next)) / 2, centre.z + (Math.sin(angle) + Math.sin(next)) / 2];
        points.push(corner, middle);
    }
    return points;
});

/**
 * Fits the board to a screen of w by h pixels: as large as it can be with every hex uncovered and
 * the middle hex halfway across. Returns the pixels per unit at the middle hex (`unit`), and how
 * far down the screen that hex shows (`y`).
 *
 * @param {(x: number, z: number, unit: number) => { x: number, y: number }} project where a point
 *   of the ground shows from the board's camera, in pixels from the middle hex
 */
export function fitBoard(w, h, project) {
    const { top, bottom, covered } = freeArea(w, h);
    const smallest = 8;

    // the board is over 8 units wide, so this first size is always too large
    for (let unit = (w * WIDEST) / 8; unit > smallest; unit *= SHRINK) {
        const points = HEX_OUTLINES.map(([x, z]) => project(x, z, unit));
        const y = clearHeight(points);
        if (y !== null) return { unit, y };
    }
    return { unit: smallest, y: (top + bottom) / 2 };

    /** Where the middle hex can stand with every point uncovered: halfway if possible, else as little higher as will do. */
    function clearHeight(points) {
        const reach = Math.max(...points.map((p) => p.x));
        if (reach > (w * WIDEST) / 2) return null;

        const highest = top - Math.min(...points.map((p) => p.y));
        const lowest = bottom - Math.max(...points.map((p) => p.y));
        if (highest > lowest) return null;

        const isCovered = (p, y) =>
            covered.some(({ left, right, top, bottom }) => w / 2 + p.x > left && w / 2 + p.x < right && y + p.y > top && y + p.y < bottom);
        const steps = 8;
        for (let step = 0; step <= steps; step++) {
            const y = lowest + ((highest - lowest) * (steps + step)) / (2 * steps);
            if (!points.some((p) => isCovered(p, y))) return y;
        }
        return null;
    }
}
