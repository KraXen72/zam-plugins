import { describe, expect, it } from "vitest";
import { CARD_HEIGHT, areasOf } from "../board/areas.js";
import { SIZES } from "../jig.mjs";
import { arcPlaces, needsWheel, stepOf } from "./handArc.js";

const COUNTS = [1, 2, 3, 4, 5, 6, 7, 8];
/** Two squares between the served sizes, one of them with small cards for its width. */
const SCREENS = [...SIZES.map((size) => size.split("x").map(Number)), [660, 820], [860, 640]];

/** A wheel shows a part of the hand, and lets the outer cards fade out at the edges. */
function isWheel(w, h, n) {
    const { shape, cardWidth, areas } = areasOf(w, h);
    return shape === "tall" && needsWheel(n, cardWidth, areas.hand.right - areas.hand.left);
}
const CASES = SCREENS.flatMap(([w, h]) => COUNTS.filter((n) => !isWheel(w, h, n)).map((n) => [n, w, h]));

/** How far the cards reach over the left and right edge of the screen, in card widths; card `raised` is under the pointer, and `marked` is to be thrown away. */
function overEdge(n, w, h, { raised = -1, marked = -1 } = {}) {
    const { cardWidth, areas } = areasOf(w, h);
    const { left, right } = areas.hand;
    const cards = Array.from({ length: n }, (_, i) => ({ isUp: i === raised, lift: cardWidth * (i === raised ? 0.22 : i === marked ? 0.03 : 0) }));
    const places = arcPlaces(cards, cardWidth, stepOf(n, cardWidth, right - left, w));
    // a card grows and turns about the middle of its lower edge
    const corners = places.flatMap(({ x, turn, size }) =>
        [-0.5, 0.5].flatMap((across) => [0, CARD_HEIGHT].map((up) => (left + right) / 2 + x + size * cardWidth * (across * Math.cos(turn) + up * Math.sin(turn)))),
    );
    return Math.max(-Math.min(...corners), Math.max(...corners) - w) / cardWidth;
}

describe("the arc of the hand", () => {
    it.each(CASES)("keeps %i cards on a screen of %i by %i", (n, w, h) => {
        expect(overEdge(n, w, h)).toBeLessThanOrEqual(0);
    });

    it.each(CASES)("keeps %i cards on a screen of %i by %i while one is raised", (n, w, h) => {
        // a hand that the player may keep lies as wide as it can: a raised card pushes the outermost over the edge a little
        const most = n > 6 ? 0 : 0.06;
        for (let raised = 0; raised < n; raised++) {
            for (let marked = 0; marked < n; marked++) expect(overEdge(n, w, h, { raised, marked }), `card ${raised + 1} raised, ${marked + 1} marked`).toBeLessThanOrEqual(most);
        }
    });

    it("lets a raised card hide no more of the next one, whose name begins at its left, than fits beside that", () => {
        for (const [w, h] of [[600, 600], [720, 720], [900, 900]]) {
            const { cardWidth, areas } = areasOf(w, h);
            for (const n of COUNTS) {
                const step = stepOf(n, cardWidth, areas.hand.right - areas.hand.left, w);
                for (let raised = 0; raised < n - 1; raised++) {
                    const cards = Array.from({ length: n }, (_, i) => ({ isUp: i === raised, lift: 0 }));
                    const [one, next] = arcPlaces(cards, cardWidth, step).slice(raised, raised + 2);
                    const hidden = (one.x + (one.size * cardWidth) / 2 - (next.x - cardWidth / 2)) / cardWidth;
                    expect(hidden, `card ${raised + 1} of ${n} at ${w}x${h}`).toBeLessThan(0.15);
                }
            }
        }
    });

    it("moves only more than six cards closer together, and only where they would reach the edges", () => {
        const stepAt = (n, w, h) => {
            const { cardWidth, areas } = areasOf(w, h);
            const handWidth = areas.hand.right - areas.hand.left;
            return [stepOf(n, cardWidth, handWidth, w), Math.min(cardWidth * 0.94, (handWidth - cardWidth) / (n - 1))];
        };
        for (const n of [2, 4, 6]) expect(stepAt(n, 600, 600)[0], `${n} cards`).toBe(stepAt(n, 600, 600)[1]);
        for (const n of [7, 8]) {
            expect(stepAt(n, 600, 600)[0], `${n} cards`).toBeLessThan(stepAt(n, 600, 600)[1]);
            for (const [w, h] of [[1920, 1080], [1440, 810], [844, 390]]) expect(stepAt(n, w, h)[0], `${n} cards at ${w}x${h}`).toBe(stepAt(n, w, h)[1]);
        }
    });
});
