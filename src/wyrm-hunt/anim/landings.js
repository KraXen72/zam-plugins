// Tries the dwarves' strikes and the Archer's bolts against the dragon and finds where they land, for
// `run.mjs record`; the game reads the result (see strikes.js).
import * as THREE from "three";
import { isHeld, meshesIn, surface, travelTo } from "./contact.js";
import { BOLT_LANES, DWARF_STRIKES, LONGEST_REACH, SHORTEST_REACH, STRUCK, stepDown } from "./strikes.js";

/** Runs `fn` with the dragon turned so that what comes from straight ahead comes from `side` degrees to its left. */
function turned(dragon, side, fn) {
    dragon.model.rotation.y = -THREE.MathUtils.degToRad(side);
    const result = fn();
    dragon.model.rotation.y = 0;
    return result;
}

/**
 * What lands each dwarf's strike, by the dragon's clip, the dwarf, the side he strikes from and the
 * moment (see strikes.js): how far he leaps in, in hundredths, and which of his turns he takes. `pose`
 * shows a clip of the dragon at a time, and `dwarves` are the three figures; `clipNamed` finds a clip of theirs.
 */
export function strikeReaches({ dragon, pose, dwarves, clipNamed }) {
    const AHEAD = new THREE.Vector3(0, 0, -1);
    // tried from further back than he ever strikes from
    const travel = (what, hide) => (travelTo(what, hide, AHEAD, LONGEST_REACH - SHORTEST_REACH, (far) => stepDown(far + SHORTEST_REACH)) ?? Infinity) + SHORTEST_REACH;
    const poses = DWARF_STRIKES.map(({ clip, lands, turns }, i) => {
        const d = dwarves[i];
        d.mixer.stopAllAction();
        d.mixer.clipAction(clipNamed(clip)).play();
        d.mixer.setTime(lands);
        const tried = turns.map((turn) => {
            // on the next hex, facing the dragon
            d.root.position.set(0, d.root.position.y, Math.sqrt(3) - SHORTEST_REACH);
            d.root.rotation.y = Math.PI + turn;
            d.figure.updateMatrixWorld(true);
            return { weapon: surface(meshesIn(d.root, (o) => isHeld(o) && !/Shield/.test(o.name))), body: surface(meshesIn(d.root, (o) => o.isSkinnedMesh)) };
        });
        d.mixer.stopAllAction();
        d.root.position.z = d.root.rotation.y = 0;
        return tried;
    });
    /** The first turn whose weapon meets the hide before his body does, or else the one that comes closest to it; null if none lands. */
    const landing = (tried, hide) => {
        let best = null;
        for (const [turn, { weapon, body }] of tried.entries()) {
            const reach = travel(weapon, hide);
            // it misses, or is in the dragon before he sets out
            if (reach === Infinity || reach === SHORTEST_REACH) continue;
            const through = reach - travel(body, hide);
            if (!best || through < best.through) best = { through, reach, turn };
            if (through < 0.03) break;
        }
        return best && [Math.round(best.reach * 100), best.turn];
    };
    return Object.fromEntries(
        Object.entries(STRUCK).map(([name, { sides, times }]) => {
            const found = DWARF_STRIKES.map(() => sides.map(() => []));
            sides.forEach((side, s) =>
                turned(dragon, side, () => {
                    for (const t of times) {
                        pose(name, t);
                        const hide = surface(meshesIn(dragon.model));
                        poses.forEach((tried, i) => {
                            const lands = landing(tried, hide);
                            if (!lands) throw new Error(`dwarf ${i} cannot land his strike from ${side} degrees, ${t} s into ${name}`);
                            found[i][s].push(lands);
                        });
                    }
                }),
            );
            return [name, found];
        }),
    );
}

/**
 * Where a bolt meets the dragon, in hundredths, by the dragon's clip and the side it comes from (see
 * strikes.js): the `height` over the dragon's middle it is aimed at, and how far from there it stops at
 * each moment. Of the heights it takes the one at which that changes least from moment to moment: a bolt
 * at the edge of a swaying head would now meet it and now miss.
 */
export function boltStops({ dragon, pose }) {
    const { from, heights, sides } = BOLT_LANES;
    const stopsFrom = (name, side) => {
        const hides = STRUCK[name].times.map((t) => {
            pose(name, t);
            return surface(meshesIn(dragon.model));
        });
        const tried = heights.map((height) => {
            const aim = new THREE.Vector3(0, height, 0);
            const lane = new THREE.Ray(from, aim.clone().sub(from).normalize());
            const found = hides.map((hide) => {
                const met = hide.boundsTree.raycastFirst(lane, THREE.DoubleSide);
                return met ? aim.clone().sub(met.point).dot(lane.direction) : -Infinity;
            });
            const jumps = found.map((stop, k) => Math.abs(stop - found.at(k - 1)));
            return { height, found, worst: found.includes(-Infinity) ? Infinity : Math.max(...jumps) };
        });
        const { height, found, worst } = tried.reduce((best, one) => (one.worst < best.worst ? one : best));
        if (worst === Infinity) throw new Error(`a bolt from ${side} degrees misses the dragon in ${name}`);
        return { height: Math.round(height * 100), stops: found.map((stop) => Math.round(stop * 100)) };
    };
    return Object.fromEntries(Object.keys(STRUCK).map((name) => [name, sides.map((side) => turned(dragon, side, () => stopsFrom(name, side)))]));
}
