// Dragging a card to its target, as plain functions that know no page: when a press turns into a
// drag, and which picks of the turn machine (turn.js) a card makes where it is let go. A drag
// makes the same picks as taps do. view/cardDrag.js connects it to the pointers and the board.
import { hk } from "../rules.js";
import { takesTap, targetsOf, waysOf } from "./turn.js";

const TURN_AFTER = 8; // px a finger goes sideways before the wheel turns with it
const DRAG_AFTER = 12; // px before a press takes the card along: a click may slip a little

/**
 * What a pointer that went (dx, dy) from its press means: "turn" the wheel, "drag" the card, or
 * null while that is open. With `onlyUp` (a finger, or a hand that is a wheel) a drag must go
 * up; else it may go anywhere.
 */
export function meaningOf(dx, dy, onlyUp) {
    if (!onlyUp) return Math.hypot(dx, dy) >= DRAG_AFTER ? "drag" : null;
    if (-dy > Math.abs(dx)) return -dy >= DRAG_AFTER ? "drag" : null;
    return Math.abs(dx) >= TURN_AFTER ? "turn" : null;
}

/**
 * Follows the one pointer that presses a card. It takes pointer events and calls
 *   start(card)   the press became a drag; returns whether the card can be dragged at all
 *   move(x, y)    the dragged card's pointer moved
 *   drop(x, y)    it was let go there
 *   cancel()      it ended without a drop
 */
export function trackDrag({ start, move, drop, cancel }) {
    let press = null; // { id, card, x, y, onlyUp }
    let phase = "none"; // "pressed", "dragging", or "spent": the pointer is still down, but means nothing any more
    let hasMovedCard = false;

    /** Ends what the pointer was doing; the rest of its way until it lifts means nothing. */
    function interrupt() {
        if (phase === "none") return false;
        const wasDragging = phase === "dragging";
        phase = "spent";
        if (wasDragging) cancel();
        return wasDragging;
    }
    return {
        /** Anything but the pointer itself ends the drag. Returns whether there was one. */
        interrupt,
        /** A pointer went down anywhere, before press() hears of it: a second one ends the drag. Returns whether there was one. */
        down() {
            if (interrupt()) return true;
            hasMovedCard = false;
            return false;
        },
        /** A pointer pressed `card`. */
        press(e, card, onlyUp) {
            if (!e.isPrimary || e.button !== 0) return;
            press = { id: e.pointerId, card, x: e.clientX, y: e.clientY, onlyUp };
            phase = "pressed";
        },
        move(e) {
            if (e.pointerId !== press?.id || phase === "none" || phase === "spent") return;
            // it was let go where the page could not see it
            if (!e.buttons) return void interrupt();
            if (phase === "pressed") {
                const meaning = meaningOf(e.clientX - press.x, e.clientY - press.y, press.onlyUp);
                if (!meaning) return;
                phase = "spent";
                if (meaning === "turn") return;
                hasMovedCard = true;
                if (!start(press.card)) return;
                phase = "dragging";
            }
            move(e.clientX, e.clientY);
        },
        up(e) {
            if (e.pointerId !== press?.id) return;
            const wasDragging = phase === "dragging";
            phase = "none";
            if (wasDragging) drop(e.clientX, e.clientY);
        },
        /** Whether a click belongs to the drag that just ended, and is no tap on the card. A key press is one always. */
        ownsClick(e) {
            return hasMovedCard && e.detail !== 0;
        },
    };
}

/**
 * The picks that letting the picked card go on `hex` ([q, r], or null beside the board) makes, as
 * events for the turn machine. An empty list leaves the card picked, so the game asks for its
 * option. Null puts it back.
 */
export function picksOfDrop(ctx, hex) {
    if (!hex) return null;
    const [q, r] = hex;
    const isOpen = ctx.opt < 0; // two options, none picked yet
    const fitting = waysOf(ctx).filter((way) => takesTap(way, q, r));
    if (fitting.length === 1) {
        const tap = { type: "tap", q, r };
        return isOpen ? [{ type: "option", oi: fitting[0].opt }, tap] : [tap];
    }
    if (isOpen) return [];
    // a card that needs no target: like the second tap on it
    return needsNoTarget(ctx) ? [{ type: "card", id: ctx.card }] : null;
}

function needsNoTarget(ctx) {
    if (!ctx.byCardTap) return false;
    const { hexes, dwarves } = targetsOf(ctx);
    return !hexes.size && !dwarves.size;
}

/**
 * The hexes and dwarves that take the dragged card, over all its options, for highlighting on the
 * board. A dwarf under the pointer, whose hex has the key `over`, lights his hex too: a finger
 * hides him, and a pale hex would look like a wrong one.
 */
export function dropTargets(ctx, over) {
    const t = { hexes: new Set(), dwarves: new Set() };
    const { dragon, dwarves } = ctx.st;
    for (const way of waysOf(ctx)) {
        const targets = targetsOf(way);
        targets.hexes.forEach((key) => t.hexes.add(key));
        targets.dwarves.forEach((i) => t.dwarves.add(i));
        // figures that stand for a target: the dragon under attack, a dwarf in the line of fire
        if (takesTap(way, ...dragon.pos)) t.hexes.add(hk(...dragon.pos));
        dwarves.forEach((d, i) => {
            if (!d.alive || !takesTap(way, ...d.pos)) return;
            t.dwarves.add(i);
            if (hk(...d.pos) === over) t.hexes.add(over);
        });
    }
    return t;
}
