// How the interface covers the board's screen, for fitting the board into what is left.

// what covers a wide screen's board, in CSS pixels, as laid out in style.css: the hunt timer's
// lower edge, and the hand with its gap to the screen's edge (cards are --cw wide, 1.4 times as tall)
export const TIMER_BOTTOM = 110;
export const handHeight = (w, h) => Math.min(156, Math.max(92, Math.min(0.17 * w, 0.19 * h))) * 1.4 + 14;
// the gap the fit leaves between the board and what covers it
export const FIT_GAP = 6;

/** Whether the screen is a desktop window, where the whole board stands between the timer and the hand. */
export const isDesktop = (w, h) => w / h >= 0.8 && w > 640 && h > 480;
