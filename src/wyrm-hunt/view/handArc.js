// The places of the cards that lie side by side in the hand, on a shallow arc. Lengths are in px, unless they are
// said to be in card widths. handLayout.js lays the hand out with it, and turns it into a wheel where they don't fit.
import { CARD_HEIGHT } from "../board/areas.js";
import { HAND_MAX } from "../rules.js";

const RADIUS = 30; // of the arc, in card widths: a shallow one keeps the outer cards on the screen
export const RAISED_SIZE = 1.14; // how much a hovered or picked card grows
const TIGHT = 0.7; // card widths between more cards than the player may keep, below which one that grew would hide the name on the next
export const WHEEL_STEP = 0.96; // card widths between card centres on the wheel: neighbours overlap a little, so more of the next card peeks in
const ROOM = { raised: 0.2, spent: 0.1 }; // how far the others move away from such a card, in card widths
const EDGE = 2; // what stays free beside the outermost card of a hand that has to give some up

/** Whether `n` cards of width `w` side by side are too many for a hand `handWidth` wide on a tall screen. */
export const needsWheel = (n, w, handWidth) => n * w * WHEEL_STEP > handWidth;

/**
 * How far apart the middles of `n` cards of width `w` lie, in a hand `handWidth` wide in the middle of a screen
 * `screenWidth` wide.
 */
export function stepOf(n, w, handWidth, screenWidth) {
    if (n === 1) return w;
    const step = Math.min(w * 0.94, (handWidth - w) / (n - 1));
    if (n <= HAND_MAX) return step;
    // More cards than the player may keep reach the edges of a square screen. The outermost one leans out over its
    // own place, and still has to be on the screen when the one beside it is raised
    const furthest = (screenWidth / 2 - EDGE - w / 2) / (1 + CARD_HEIGHT / RADIUS);
    return Math.min(step, (2 * (furthest - w * ROOM.raised)) / (n - 1));
}

/**
 * Where each card belongs, `step` apart. Of each it takes whether it is raised (`isUp`) or would be spent on a block
 * (`isSpent`), and its `lift`. A raised card grows where there is room, and nudges its neighbours aside.
 */
export function arcPlaces(cards, w, step) {
    const radius = w * RADIUS;
    const raisedSize = cards.length > HAND_MAX && step < w * TIGHT ? 1 : RAISED_SIZE;
    const roomFor = ({ isUp, isSpent }) => (isUp ? ROOM.raised : isSpent ? ROOM.spent : 0);
    return cards.map((card, i) => {
        let x = (i - (cards.length - 1) / 2) * step;
        // the others make room for a raised card, the nearest ones most
        cards.forEach((other, j) => {
            if (j !== i && roomFor(other) > roomFor(card)) x += (Math.sign(i - j) * w * roomFor(other)) / Math.abs(i - j) ** 1.5;
        });
        const turn = x / radius;
        return { x: x + Math.sin(turn) * card.lift, y: radius * (1 - Math.cos(turn)) - Math.cos(turn) * card.lift, turn, size: card.isUp ? raisedSize : 1 };
    });
}
