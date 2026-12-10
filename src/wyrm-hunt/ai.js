// The computer player of practice games: a greedy one-move lookahead with some
// randomness, so it is easy to beat.

import { SIDE_DRAGON, SIDE_DWARVES, AREAS, hasDefence, adjacent, totalWounds, actorOf, legalActions, applyAct, woundPlan, wireAct } from "./rules.js";

/** Wound areas the computer fills past armour, in order: it takes the dragon's fire first. */
export const BOT_AREAS = [2, 1, 3];
export function botAlloc(st, o) {
    const plan = woundPlan(st, o);
    if (!plan) return [];
    const w = st.dragon.w.slice();
    const alloc = [];
    for (let i = 0; i < plan.total; i++) {
        if (i < plan.armorLeft) {
            alloc.push(1); // armour takes this point, the area is not used
            continue;
        }
        const a = BOT_AREAS.find((x) => w[x] < AREAS[x].cap) || 1;
        w[a]++;
        alloc.push(a);
    }
    return alloc;
}
/** How good a state is for the dwarves; the dragon wants the opposite. */
export function dwarvesValue(st) {
    if (st.winner !== -1) return st.winner === SIDE_DWARVES ? 10000 : -10000;
    let v = 12 * totalWounds(st);
    st.dwarves.forEach((d) => {
        if (!d.alive) v -= 15;
        else {
            v += 3 * d.hp;
            if (d.pos && adjacent(d.pos, st.dragon.pos)) v += 2;
        }
    });
    if (st.dragon.netted) v += 5;
    v += 1.5 * (st.hands[SIDE_DWARVES].length - st.hands[SIDE_DRAGON].length);
    // an attack waiting for an answer: count the hits the defender cannot block
    if (st.pending) {
        const P = st.pending;
        const blocks = st.hands[P.defender].filter((id) =>
            hasDefence(id, P.defender),
        ).length;
        for (const h of P.hits.slice(blocks))
            v += h.target === -1 ? 12 * h.dmg : -3 * h.dmg;
    }
    return v;
}
export function botChoose(st) {
    const side = actorOf(st);
    let best = null;
    let bestScore = -Infinity;
    for (const a of legalActions(st)) {
        const act = a.t === "play" ? wireAct(a, botAlloc(st, a)) : a;
        const next = applyAct(st, act);
        if (!next) continue;
        const value = dwarvesValue(next);
        const score =
            (side === SIDE_DWARVES ? value : -value) + Math.random() * 4;
        if (score > bestScore) {
            bestScore = score;
            best = act;
        }
    }
    return best;
}
