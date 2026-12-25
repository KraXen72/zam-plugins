// Dragging a card to its target, as plain functions that know no page: which picks of the turn
// machine (turn.js) a card makes where it is let go. A drag makes the same picks as taps do. When a
// press becomes a drag is up to press.js.
import { hk } from "../rules.js";
import { tapRefusal } from "./reasons.js";
import { aimsOf, pickableIn, waysOf } from "./turn-plays.js";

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

/** Whether the picked card goes anywhere on the board: a Net always finds the dragon. */
const goesAnywhere = (state, ctx) => state === "confirm" && ctx.chosen.k === "net";

/** Whether letting the picked card go on `hex` ([q, r], or null beside the board) uses it there. */
export function takesDrop(state, ctx, hex) {
    return !!hex && (waysTo(state, ctx, hex).length > 0 || goesAnywhere(state, ctx));
}

/** Why the picked card, with its option picked too, is put back when it is let go on `hex`, as whyNot() says it. */
export function dropRefusal(state, ctx, [q, r]) {
    // with its wounds still to be placed, its target is as clear as that of a card that waits for Play
    return tapRefusal(state === "wounds" ? "confirm" : state, ctx, q, r);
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
    // like the second tap on it
    return goesAnywhere(state, ctx) ? [{ type: "card", id: ctx.card }] : null;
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
