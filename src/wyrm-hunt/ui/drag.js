// Dragging a card to its target, as plain functions that know no page: when a press turns into a
// drag, and which picks of the turn machine (turn.js) a card makes where it is let go. A drag
// makes the same picks as taps do. view/cardDrag.js connects it to the pointers and the board.
import { hk } from "../rules.js";
import { tapRefusal } from "./reasons.js";
import { aimsOf, pickableIn, waysOf } from "./turn-plays.js";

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

const keyAt = (p) => hk(p[0], p[1]);

/** The hexes, as hk keys, on which the card can be let go for one of its ways (see waysOf). */
function dropHexes({ state, ctx }) {
    const { st, cur } = ctx;
    if (state === "wounds") {
        // its target is clear, and the parts of the dragon are picked after the drop
        const { hexes, dwarves } = aimsOf(state, ctx);
        for (const i of dwarves) hexes.add(keyAt(st.dwarves[i].pos));
        return hexes;
    }
    const hexes = pickableIn(state, ctx);
    // the card is his already, and the game asks for his hex
    if (cur !== -1) hexes.add(keyAt(st.dwarves[cur].pos));
    // the dragon stands for its attackers, and the game asks which
    if (tapRefusal(state, ctx, ...st.dragon.pos)?.ask) hexes.add(keyAt(st.dragon.pos));
    return hexes;
}
/** The ways of the picked card that take it on `hex`. */
const waysTo = (state, ctx, hex) => waysOf(state, ctx).filter((way) => dropHexes(way).has(keyAt(hex)));

/** Whether the picked card needs no target, as a Net: it goes anywhere on the board. */
function needsNoTarget(state, ctx) {
    if (state !== "confirm") return false;
    const { hexes, dwarves } = aimsOf(state, ctx);
    return !hexes.size && !dwarves.size;
}

/** Whether letting the picked card go on `hex` ([q, r], or null beside the board) uses it there. */
export function takesDrop(state, ctx, hex) {
    return !!hex && (waysTo(state, ctx, hex).length > 0 || needsNoTarget(state, ctx));
}

/**
 * The picks that letting the picked card go on `hex` ([q, r], or null beside the board) makes, as
 * events for the turn machine. An empty list leaves the card picked, so the game asks for its
 * option, its hex or its wounds. Null puts it back.
 */
export function picksOfDrop(state, ctx, hex) {
    if (!hex) return null;
    const isOpen = ctx.opt === -1; // two options, none picked yet
    const ways = waysTo(state, ctx, hex);
    if (ways.length === 1) {
        const [way] = ways;
        const events = isOpen ? [{ type: "option", oi: way.ctx.opt }] : [];
        const { st, cur } = way.ctx;
        const isHisAlready = cur !== -1 && keyAt(st.dwarves[cur].pos) === keyAt(hex);
        if (way.state !== "wounds" && !isHisAlready) events.push({ type: "tap", q: hex[0], r: hex[1] });
        return events;
    }
    if (isOpen) return [];
    // a card that needs no target: like the second tap on it
    return needsNoTarget(state, ctx) ? [{ type: "card", id: ctx.card }] : null;
}

/**
 * The hexes and dwarves that take the dragged card, over all its options, for highlighting on the
 * board. A dwarf under the pointer, whose hex has the key `over`, lights his hex too: a finger
 * hides him, and a pale hex would look like a wrong one.
 */
export function dropTargets(state, ctx, over) {
    const targets = aimsOf(state, ctx);
    const takes = new Set(waysOf(state, ctx).flatMap((way) => [...dropHexes(way)]));
    const { dragon, dwarves } = ctx.st;
    // figures that stand for a target: the dragon under attack, a dwarf who could move instead
    if (takes.has(keyAt(dragon.pos))) targets.hexes.add(keyAt(dragon.pos));
    dwarves.forEach((d, i) => {
        if (!d.alive || !takes.has(keyAt(d.pos))) return;
        targets.dwarves.add(i);
        if (keyAt(d.pos) === over) targets.hexes.add(over);
    });
    return targets;
}
