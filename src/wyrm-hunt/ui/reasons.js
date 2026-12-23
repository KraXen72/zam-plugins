// Why a card or one of its options cannot be used, in the player's words: shown when a dim card
// is tapped, as the card's tooltip, and as marks on options the game has taken away.
import { AREAS, CARDS } from "../rules.js";

const [, FLIGHT, FIRE, MOVE] = AREAS.keys();

/**
 * Why option kind `k` is out of use for now: a dead dwarf, a full wound row on the dragon, or
 * the net. `mark` names the icon shown on the struck-out option ("" for none). Null when the
 * option is still usable in principle.
 */
export function lostReason(st, k) {
    const { dragon, dwarves } = st;
    const [archer, , netter] = dwarves;
    const isFull = (area) => dragon.w[area] >= AREAS[area].cap;
    const wounded = (text) => ({ text, mark: "drop" });
    const netted = (text) => ({ text, mark: "net" });
    const dead = (text) => ({ text, mark: "" });

    switch (k) {
        case "crossbow":
            return archer.alive ? null : dead("Your Archer is dead, so nobody can shoot the crossbow.");
        case "net":
            return netter.alive ? null : dead("Your Netter is dead, so nobody can throw the net.");
        case "move":
            if (dragon.netted) return netted("Your dragon is caught in a net, so it can't move.");
            return isFull(MOVE) ? wounded("Your dragon's legs are fully wounded, so it can't move.") : null;
        case "flight":
            if (dragon.netted) return netted("Your dragon is caught in a net, so it can't fly.");
            return isFull(FLIGHT) ? wounded("Your dragon's wings are fully wounded, so it can't fly.") : null;
        case "fire":
            return isFull(FIRE) ? wounded("Your dragon's throat is fully wounded, so it can't breathe fire.") : null;
        default:
            return null;
    }
}

/** Why option kind `k` has no use in this position (the board decides it, so it may change next move). */
function positionReason(st, k) {
    switch (k) {
        case "bite":
            return "No dwarf is next to your dragon, so it can't bite anyone.";
        case "fire":
            return "No dwarf is in a straight line from your dragon, so its fire can't reach anyone.";
        case "guard":
            return "You can only use a Guard to block an attack.";
        case "strike":
        case "rally":
            return "None of your dwarves is next to the dragon, so they can't strike it.";
        case "crossbow":
            return isArcherInLine(st)
                ? "Another dwarf stands between your Archer and the dragon, so your Archer can't shoot."
                : "Your Archer isn't in a straight line with the dragon, so your Archer can't shoot.";
        case "net":
            return "The dragon is already caught in a net.";
        case "shield":
            return "You can only use a Shield to block an attack.";
        default:
            return "You can't play this card now.";
    }
}

/** Whether a straight line of hexes joins the Archer and the dragon, whoever stands on it. */
function isArcherInLine({ dwarves, dragon }) {
    const [archer] = dwarves;
    const dq = archer.pos[0] - dragon.pos[0];
    const dr = archer.pos[1] - dragon.pos[1];
    return dq === 0 || dr === 0 || dq === -dr;
}

/** Why card `id` has no legal play now: a sentence for each of its options. */
export function unplayableReason(st, id) {
    const reasons = CARDS[id].opts.map(({ k }) => lostReason(st, k)?.text ?? positionReason(st, k));
    return [...new Set(reasons)].join(" ");
}
