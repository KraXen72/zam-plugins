// The way a figure takes across the board, so that it never passes through another one.
import { DIRS, onBoard } from "../rules.js";
import { hexCentre } from "../board/geometry.js";

/** Two figures stand clear of each other with this much between their middles: the radius of the dragon's base and of a dwarf's. */
const CLEARANCE = 1.3;

const isSame = (a, b) => a[0] === b[0] && a[1] === b[1];

/**
 * The points a figure passes on its way from hex `from` to hex `to`, ending at `to`: straight
 * there if nobody stands in the way, else from hex to hex around the figures on the `taken`
 * hexes, as the rules move it.
 */
export function glidePath(from, to, taken) {
    const hexes = isClear(from, to, taken) ? [to] : walkAround(from, to, taken) || [to];
    return hexes.map(([q, r]) => {
        const { x, z } = hexCentre(q, r);
        return { x, z };
    });
}

/** Whether a straight way between two hexes keeps clear of every taken hex. */
function isClear(from, to, taken) {
    const start = hexCentre(from[0], from[1]);
    const way = hexCentre(to[0], to[1]).sub(start);
    return taken.every((hex) => {
        const towards = hexCentre(hex[0], hex[1]).sub(start);
        const share = way.lengthSq() ? towards.dot(way) / way.lengthSq() : 0;
        const closest = way.clone().multiplyScalar(Math.min(1, Math.max(0, share)));
        return towards.distanceTo(closest) >= CLEARANCE;
    });
}

/** The hexes of a shortest way from `from` to `to` over free hexes, without `from`; null when there is none. */
function walkAround(from, to, taken) {
    const ways = [[from]];
    const seen = [from];
    for (const way of ways) {
        const last = way[way.length - 1];
        if (isSame(last, to)) return way.slice(1);
        for (const [dq, dr] of DIRS) {
            const next = [last[0] + dq, last[1] + dr];
            const isFree = onBoard(next[0], next[1]) && !taken.some((hex) => isSame(hex, next));
            if (!isFree || seen.some((hex) => isSame(hex, next))) continue;
            seen.push(next);
            ways.push([...way, next]);
        }
    }
    return null;
}
