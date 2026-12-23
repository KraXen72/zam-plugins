// What each card option does, in a sentence, for the card details a long press opens.
import { KIND_NAME, optName } from "../rules.js";

const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
const hexes = (n) => (n === 1 ? "1 hex" : n + " hexes");

/** What an option does when played, with its number filled in. */
export function optionText(o) {
    const n = o.n;
    switch (o.k) {
        case "move":
            return "The dragon moves up to " + hexes(n) + ". It can't move while it is caught in a net, or once its Move row is full of wounds.";
        case "flight":
            return "The dragon flies to any empty hex. It can't fly while it is caught in a net, or once its Flight row is full of wounds.";
        case "bite":
            return "The dragon bites a dwarf next to it, who takes " + plural(n, "wound") + ".";
        case "fire":
            return "The dragon breathes fire in a straight line. Every dwarf in the line takes " + plural(n, "wound") + ". It can't breathe fire once its Fire row is full of wounds.";
        case "guard":
            return "Blocks one hit on the dragon. You play it when the dwarves attack, and it costs no action.";
        case "step":
            return "One dwarf moves up to " + hexes(n) + ".";
        case "march":
            return "One or two dwarves move, each up to " + hexes(n) + ".";
        case "strike":
            return "A dwarf next to the dragon strikes it. The dragon takes " + plural(n, "wound") + ".";
        case "rally":
            return "One or two dwarves next to the dragon strike it. Each strike gives it 1 wound.";
        case "crossbow":
            return "The Archer shoots the dragon, which takes " + plural(n, "wound") + ". They must be in a straight line with nobody in between.";
        case "net":
            return "The Netter catches the dragon in a net. It can't move or fly until it spends a whole turn breaking free.";
        case "shield":
            return "Blocks one hit on a dwarf. You play it when the dragon attacks, and it costs no action.";
        default:
            return KIND_NAME[o.k] || optName(o);
    }
}
