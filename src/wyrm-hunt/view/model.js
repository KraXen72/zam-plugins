// What the game screen says and shows, worked out from the game and the turn machine.
// Plain functions of the current state: the components call them after watch().
import { AREAS, DWARVES, KIND_NAME, actorOf, defenceKind, hasDefence, hitPreview, playOptions, woundPlan } from "../rules.js";
import { nameOf } from "../ui/members.js";
import { sendingTrouble } from "../ui/outbox.js";
import { resultText, seatOf } from "../ui/room.js";
import { me } from "../ui/state.js";
import { picks, targetsNow, turnState } from "../ui/turn.js";

/**
 * The status line: [text, kind]. kind is "warn" when the player must answer something,
 * "turn" for a plain "whose move" line (the turn chips and the turn band already say it),
 * "mine" for the player's other turns, else "".
 */
export function statusOf(g) {
    const slot = seatOf(g, me);
    const st = g.state;
    if (g.cancelled) return ["This game was cancelled.", ""];
    if (!st) return [waitingForDeal(g, slot), ""];
    if (st.winner !== -1) return [resultText(g), "mine"];
    const actor = actorOf(st);
    if (st.phase === "hands") return actor === slot ? ["Keep your starting hand?", "mine"] : ["The dragon is choosing its starting hand.", ""];
    if (st.phase === "setup") return actor === slot ? ["Place your dwarves.", "mine"] : ["Waiting for the dwarves to be placed.", ""];
    if (st.pending) return actor === slot ? ["Incoming attack!", "warn"] : ["Waiting for " + nameOf(g.players[actor]) + " to answer the attack.", ""];
    if (st.needDiscard) return actor === slot ? ["You have more than six cards.", "warn"] : [nameOf(g.players[actor]) + " is discarding.", ""];
    if (actor === slot) return ["Your move.", "turn"];
    return [nameOf(g.players[actor]) + " to move.", "turn"];
}

/** What an undealt game waits for. The deal takes a message from each player, which can take a while. */
function waitingForDeal(g, slot) {
    if (g.join && g.creator === me) return nameOf(g.join.sender) + " has joined. The cards are being dealt.";
    if (g.joins.some((join) => join.sender === me)) return "You have joined. Waiting for " + nameOf(g.creator) + "'s device to deal the cards.";
    return slot === -1 ? "This game needs a second player." : "Waiting for the other player to join.";
}

/** What the player should know about a move that is slow to reach the room, or "" when all is well. */
export function sendingNote(g) {
    switch (sendingTrouble(g)) {
        case "failed":
            return "Your last move hasn't been sent yet. Trying again.";
        case "slow":
            return "Your last move is still being sent.";
        default:
            return "";
    }
}

/**
 * The prompt above the player's buttons: an optional title for something that needs an
 * answer (an attack, a hand over six), and one line on what to do now. A plain "whose move"
 * status is left out.
 */
export function promptOf(g) {
    const [status, kind] = statusOf(g);
    const hint = hintOf(g);
    const title = kind === "warn" ? status : "";
    const text = hint || sendingNote(g) || (kind === "turn" || kind === "warn" ? "" : status);
    return { title, text };
}

/** One line telling the player what they can do now. */
export function hintOf(g) {
    const st = g.state;
    const slot = seatOf(g, me);
    if (!st || st.winner !== -1 || slot === -1) return "";
    const sel = picks();
    switch (turnState()) {
        case "hands":
            return "Keep these cards, or swap them all for four new ones. You can swap once.";
        case "placing": {
            const next = sel.place.indexOf(null);
            return next === -1 ? "Confirm the placement, or tap a dwarf to pick it up again." : "Tap a glowing hex for the " + DWARVES[next].name + ".";
        }
        case "blocking": {
            const defence = KIND_NAME[defenceKind(slot)];
            const held = st.hands[slot].filter((id) => hasDefence(id, slot)).length;
            if (!held) return "You have no " + defence + " to block with.";
            if (sel.blocks.length) return "Confirm the block, or tap the blocked hit again.";
            return "You have " + (held === 1 ? "a " + defence : held + " " + defence + "s") + ". Tap a hit to block it!";
        }
        case "discarding":
            return "Tap " + st.needDiscard + (st.needDiscard === 1 ? " card" : " cards") + " to discard.";
        case "ready":
            if (slot === 0 && st.dragon.netted) return "Your dragon is caught in a net. Break free, or play a card.";
            if (!st.hands[slot].some((id) => playOptions(st, slot, id).length)) return "You can't play any of these cards now. Tap your deck to draw two.";
            return "";
        case "option":
            return "Pick what to use the card for.";
        case "confirm":
            if (sel.byCardTap) return confirmHint();
            if (sel.rallyOpen) return "Tap another dwarf to join the attack, or place one wound.";
            return choosingArea(st) ? woundHint(st, sel) : "Press Play to confirm.";
        case "target":
            return targetHint(sel);
        default:
            return g.local && actorOf(st) !== slot ? "The computer is thinking." : "";
    }
}

/** Where the wounds past the armour land now: they start on a part of the dragon, and a tap moves them. */
function woundHint(st, sel) {
    const wounds = sel.alloc.slice(woundPlan(st, sel.chosen).armorLeft);
    const parts = AREAS.filter((_, a) => wounds.includes(a)).map((area) => area.name);
    if (wounds.length === 1) return "The wound goes to " + parts[0] + ". Tap another part to move it.";
    return "The wounds go to " + parts.join(" and ") + ". Tap a part to move one there.";
}

/** How to confirm a play the card tap alone completed; a Net has no target on the board. */
function confirmHint() {
    const { hexes, dwarves } = targetsNow();
    return hexes.size || dwarves.size ? "Tap the card again or the glowing target to play it." : "Tap the card again or press Play.";
}

function targetHint(sel) {
    const k = sel.cands[0].k;
    const T = targetsNow();
    if (T.dwarves.size && !T.hexes.size) {
        if (k === "bite") return "Tap the dwarf to bite.";
        if (k === "strike" || k === "crossbow" || k === "rally") return "Tap the dragon, or a dwarf to choose who strikes.";
        return "Tap a glowing dwarf.";
    }
    if (k === "fire") return "Tap a glowing hex to breathe fire that way.";
    if ((k === "step" || k === "march") && sel.cur === -1) return "Tap a dwarf to move.";
    return "Tap a glowing hex.";
}

/**
 * Where the attack being picked or answered would land: the wounds each dragon area gains and
 * the health each dwarf loses. Null when no attack is on.
 */
export function incomingWounds(st) {
    const state = turnState();
    const sel = picks();
    if (st.pending) return hitPreview(st, st.pending.hits, state === "blocking" ? sel.blocks : [], st.pending.alloc);
    if (state === "confirm" && sel.chosen.hits) return hitPreview(st, sel.chosen.hits, [], sel.alloc);
    return null;
}

/** Whether the player is choosing where the wounds of their attack go past the dragon's armour. */
export function choosingArea(st) {
    if (turnState() !== "confirm" || picks().rallyOpen) return false;
    const plan = woundPlan(st, picks().chosen);
    return !!(plan && plan.choose);
}

/** Whether `g` is a game the player sits in. */
export function seated(g) {
    return seatOf(g, me) !== -1;
}
