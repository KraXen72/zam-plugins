// How the interface covers the board's screen, for fitting the board into what is left.

// what covers a wide screen's board, in CSS pixels, as laid out in style.css: the hunt timer's
// lower edge, and the hand with its gap to the screen's edge (cards are --cw wide, 1.4 times as tall)
export const TIMER_BOTTOM = 110;
export const handHeight = (w, h) => Math.min(156, Math.max(92, Math.min(0.17 * w, 0.19 * h))) * 1.4 + 14;
// the gap the fit leaves between the board and what covers it
export const FIT_GAP = 6;

// On a phone, as laid out in style.css: the prompts stand under the ledgers, down to this line.
// The deck stands at the right edge above the hand, the action orbs and Fury at the left edge.
const PHONE_TRAY_BOTTOM = 268;
const PHONE_DECK = { width: 67, height: 141 };
const PHONE_ACTIONS = { width: 135, height: 50 };
const phoneHandHeight = (w) => Math.min(112, Math.max(84, 0.26 * w)) * 1.4 + 10;
// the row of buttons above the hand, where the prompts have no room beside the board
const TRAY_HEIGHT = 84;

/** Whether the prompts stand beside the board while the player picks a hex, as in style.css. */
const hasSideTray = (w, h) => w / h >= 1.4;

/**
 * Where nothing covers a board that cannot be moved: between `top` and `bottom`, except for the
 * `covered` corners, each a box down to `bottom`.
 */
export function freeArea(w, h) {
    if (w <= 640) {
        const handTop = h - phoneHandHeight(w);
        const covered = [
            { left: w - PHONE_DECK.width, right: w, top: handTop - PHONE_DECK.height },
            { left: 0, right: PHONE_ACTIONS.width, top: handTop - PHONE_ACTIONS.height },
        ];
        return { top: PHONE_TRAY_BOTTOM + FIT_GAP, bottom: handTop - FIT_GAP, covered };
    }
    if (h <= 480) return { top: h * 0.24, bottom: h * 0.82, covered: [] };
    const bottom = h - handHeight(w, h) - FIT_GAP;
    if (hasSideTray(w, h)) return { top: TIMER_BOTTOM + FIT_GAP, bottom, covered: [] };
    return { top: h * 0.24, bottom: bottom - TRAY_HEIGHT, covered: [] };
}

/** Whether the screen is a desktop window, where the whole board stands between the timer and the hand. */
export const isDesktop = (w, h) => w / h >= 0.8 && w > 640 && h > 480;
