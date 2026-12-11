// The computer player of practice games. It plays to help people learn the rules, so it
// never looks at hidden cards: the opponent's hand and both decks' order stay unknown to it.
// It only uses what a player at the table could work out (what is left in each deck, and
// how many cards each hand holds).
//
// Every strength runs the same loop: try each legal action and pick the one whose result
// scores best, plus some randomness. The score starts from the basics (wounds, health,
// deaths, the net, an attack waiting for blocks). Each strength switches on more of the
// heuristics below, plans further ahead and is less random.

import {
    SIDE_DRAGON,
    SIDE_DWARVES,
    AREAS,
    CARDS,
    DIRS,
    HAND_MAX,
    adjacent,
    hexDist,
    inLine,
    rayDwarves,
    totalWounds,
    actorOf,
    defenceKind,
    hasDefence,
    legalActions,
    applyAct,
    woundPlan,
    wireAct,
} from "./rules.js";

export const LEVELS = ["easy", "medium", "hard"];

/**
 * The heuristics each strength uses:
 * - clock: the dwarves' cards are their time; drawing into a discard wastes it.
 * - hand: keep useful cards (blocks, strong attacks) and throw away weak ones.
 * - distance: the dwarves close in on the dragon; the dragon keeps its distance.
 * - caution: a badly hurt dwarf steps back from the dragon.
 * - archer: the Archer looks for a clear line to the dragon; the dragon leaves it.
 * - crippled: a dragon that can no longer walk or fly is worth more to the dwarves.
 * - threats: what the other side could do next turn (bites, dwarves lined up for fire).
 * - plan: plays out its whole turn before choosing the first action.
 * - redraw: exchanges a starting hand that is clearly weaker than average.
 */
const SETTINGS = {
    easy: { heuristics: ["clock", "hand", "distance", "caution"], noise: 7, beam: 0, redrawBelow: 0 },
    medium: { heuristics: ["clock", "hand", "distance", "caution", "archer", "crippled", "plan"], noise: 1.5, beam: 5, redrawBelow: 0.6 },
    hard: { heuristics: ["clock", "hand", "distance", "caution", "archer", "crippled", "plan", "threats", "redraw"], noise: 0.5, beam: 8, redrawBelow: 0.8 },
};
// The easy dwarves choose loosely enough that a new dragon player who only walks up to them
// and bites wins about one game in four (a simulated beginner won 28% of 300 games at noise
// 7, and 14% at noise 4).
// The game favours the dragon: it wins by lasting until the dwarves run out of cards. So the
// easy dragon ignores the clock and its distance, and chooses much more loosely than easy
// dwarves. In bot games it now loses about half the time to easy dwarves and three in four
// to medium ones; it beat both about four times in five before.
const EASY_DRAGON = { heuristics: ["hand"], noise: 20, beam: 0, redrawBelow: 0 };
function settingsOf(level, side) {
    const s = level === "easy" && side === SIDE_DRAGON ? EASY_DRAGON : SETTINGS[level] || SETTINGS.easy;
    return { ...s, on: new Set(s.heuristics) };
}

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

/** The kinds of the options a dwarf must be alive to use. */
const OPTION_DWARF = { crossbow: 0, net: 2 };

/** How useful a card is to hold, by its best option that can still be used. */
function cardWorth(st, id) {
    let best = 0;
    for (const o of CARDS[id].opts) {
        const needs = OPTION_DWARF[o.k];
        if (needs !== undefined && !st.dwarves[needs].alive) continue;
        let worth = 0.5; // moves
        if (o.k === "guard" || o.k === "shield") worth = 1.2;
        else if (o.k === "net") worth = 1.0;
        else if (["bite", "fire", "strike", "rally", "crossbow"].includes(o.k)) worth = 0.4 + 0.5 * o.n;
        best = Math.max(best, worth);
    }
    return best;
}
/**
 * How useful a hand is: the worth of the six best cards (the rest must be thrown away).
 * The last `blind` cards were just drawn and count at the average worth of the cards
 * they came from, since the computer must decide to draw without seeing them.
 */
function handWorth(st, side, blind = 0) {
    const hand = st.hands[side];
    const seen = hand.slice(0, hand.length - blind);
    const unknown = hand.slice(hand.length - blind).concat(st.decks[side]);
    const average = unknown.length ? unknown.reduce((sum, id) => sum + cardWorth(st, id), 0) / unknown.length : 0;
    const worths = seen.map((id) => cardWorth(st, id));
    for (let i = 0; i < blind; i++) worths.push(average);
    worths.sort((a, b) => b - a);
    return worths.slice(0, HAND_MAX).reduce((sum, w) => sum + w, 0);
}

/**
 * The chance that `side` holds at least k defence cards, for k = 1, 2, ..., worked out
 * from public information: the defence cards left among that side's unplayed cards, and
 * how many of those cards are in its hand (each treated as an independent draw).
 */
function defenceOdds(st, side, most) {
    const unseen = st.hands[side].concat(st.decks[side]);
    const n = st.hands[side].length;
    if (!unseen.length || !n) return Array(most).fill(0);
    const kind = defenceKind(side);
    const p = unseen.filter((id) => CARDS[id].opts.some((o) => o.k === kind)).length / unseen.length;
    const odds = [];
    let below = 0; // P(fewer than k defence cards)
    let choose = 1; // n choose j
    for (let k = 1; k <= most; k++) {
        const j = k - 1;
        below += choose * p ** j * (1 - p) ** (n - j);
        choose = (choose * (n - j)) / (j + 1);
        odds.push(Math.max(0, 1 - below));
    }
    return odds;
}

/**
 * How good a state is for the dwarves; the dragon wants the opposite. `on` holds the
 * heuristics in use (see SETTINGS).
 */
export function dwarvesValue(st, on, blind = [0, 0]) {
    if (st.winner !== -1) return st.winner === SIDE_DWARVES ? 10000 : -10000;
    const D = st.dragon;
    let v = 12 * totalWounds(st);
    st.dwarves.forEach((d) => {
        if (!d.alive) {
            v -= 15;
            return;
        }
        v += 3 * d.hp;
        if (!d.pos) return;
        const distance = hexDist(d.pos, D.pos);
        if (distance === 1) v += 2;
        if (on.has("caution") && d.hp <= 2) v += 1.5 * Math.min(distance, 3);
        else if (on.has("distance")) v -= 0.6 * distance;
    });
    if (D.netted) v += 5;

    if (on.has("crippled")) {
        if (D.w[3] >= AREAS[3].cap) v += 6;
        if (D.w[1] >= AREAS[1].cap) v += 6;
    }
    if (on.has("archer") && st.phase === "play" && st.dwarves[0].alive && inLine(st, 0)) v += 1.5;
    if (on.has("clock")) {
        // cards past the hand limit are about to be thrown away
        const dwarfCards = st.decks[SIDE_DWARVES].length + Math.min(HAND_MAX, st.hands[SIDE_DWARVES].length);
        const dragonCards = st.decks[SIDE_DRAGON].length + Math.min(HAND_MAX, st.hands[SIDE_DRAGON].length);
        v += 1.2 * dwarfCards - 0.5 * dragonCards;
    } else v += 1.5 * (st.hands[SIDE_DWARVES].length - st.hands[SIDE_DRAGON].length);
    if (on.has("hand")) v += handWorth(st, SIDE_DWARVES, blind[SIDE_DWARVES]) - handWorth(st, SIDE_DRAGON, blind[SIDE_DRAGON]);

    // an attack waiting for an answer: hits the defender may block, judged from public
    // information. A block also costs the defender a card: for the dwarves, a card of time.
    if (st.pending) {
        const P = st.pending;
        const odds = defenceOdds(st, P.defender, P.hits.length);
        const blockCost = P.defender === SIDE_DRAGON ? 1.7 : -2.4;
        P.hits.forEach((h, i) => {
            v += (1 - odds[i]) * (h.target === -1 ? 12 * h.dmg : -3 * h.dmg);
            v += odds[i] * blockCost;
        });
    }
    if (on.has("threats") && st.phase === "play") v += threatValue(st);
    return v;
}

/** What each side could do to the other on its next turn, as a value for the dwarves. */
function threatValue(st) {
    const D = st.dragon;
    let v = 0;
    // dwarves next to the dragon can be bitten
    for (const d of st.dwarves) if (d.alive && d.pos && adjacent(d.pos, D.pos)) v -= 1.2;
    // dwarves lined up from the dragon burn together
    if (D.w[2] < AREAS[2].cap)
        for (let dir = 0; dir < DIRS.length; dir++) {
            const lined = rayDwarves(st, dir).length;
            if (lined >= 2) v -= 1.5 * (lined - 1);
        }
    return v;
}

/** One action per card kind: equal cards in hand give equal plays. */
function distinctActions(st) {
    const seen = new Set();
    const out = [];
    for (const a of legalActions(st)) {
        const key = a.t === "play" ? JSON.stringify([CARDS[a.card].opts, a.opt, a.to, a.target, a.dir, a.moves, a.dwarves]) : JSON.stringify(a);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(a);
    }
    return out;
}

function toWire(st, a) {
    return a.t === "play" ? wireAct(a, botAlloc(st, a)) : a;
}

/** Whether to exchange the starting hand: when it is clearly weaker than an average one. */
function wantsRedraw(st, side, s) {
    if (!s.on.has("redraw")) return false;
    const pool = st.hands[side].concat(st.decks[side]);
    const average = (pool.reduce((sum, id) => sum + cardWorth(st, id), 0) / pool.length) * st.hands[side].length;
    return handWorth(st, side) < s.redrawBelow * average;
}

/**
 * A state's score for `side` under settings `s`. The opponent's hand counts at the
 * average worth of its unseen cards, and the last `drawn` cards of the side's own hand
 * were just drawn and are scored the same way.
 */
function scoreFor(st, side, s, drawn = 0) {
    const blind = [0, 0];
    blind[side] = drawn;
    blind[1 - side] = st.hands[1 - side].length;
    const value = dwarvesValue(st, s.on, blind);
    return side === SIDE_DWARVES ? value : -value;
}
/** The score after action `a` (sent as `act`) led from `before` to `after`. */
function scoreAfter(a, act, before, after, side, s) {
    const drawn = a.t === "draw" ? after.hands[side].length - before.hands[side].length : 0;
    // an attack resolves at once when the defender holds no block, which would give their
    // hand away: score every attack as if the defender still had to decide
    const attack = a.t === "play" && a.hits && a.hits.length && !after.pending;
    const judged = (attack && withOpenAttack(before, act)) || after;
    return scoreFor(judged, side, s, drawn);
}
/** The state after attack `act` while the defender is still deciding on blocks, or null. */
function withOpenAttack(before, act) {
    const defender = 1 - actorOf(before);
    const copy = JSON.parse(JSON.stringify(before));
    // a stand-in block card makes the rules wait for the defender's answer
    copy.hands[defender].push(CARDS.findIndex((c, id) => hasDefence(id, defender)));
    const next = applyAct(copy, act);
    if (!next || !next.pending) return null;
    next.hands[defender].pop();
    return next;
}

/** How long the computer may think about one action, in milliseconds. */
const THINK_MS = 150;

/** Every legal action with the state it leads to and its score, best first. */
function scoredActions(st, side, s) {
    const out = [];
    for (const a of distinctActions(st)) {
        if (a.t === "redraw") continue;
        const act = toWire(st, a);
        const next = applyAct(st, act);
        if (next) out.push({ a, act, next, score: scoreAfter(a, act, st, next, side, s) });
    }
    return out.sort((x, y) => y.score - x.score);
}

/**
 * The score of the best way to play out the rest of this turn from `st`, for `side`.
 * Each step looks further only at the `beam` most promising actions, and stops when time
 * runs out. A draw ends the plan: the computer does not know which cards it will get.
 */
function bestTurnScore(st, side, s, depth, deadline) {
    const stillMine = st.winner === -1 && st.phase === "play" && !st.pending && actorOf(st) === side;
    if (!stillMine || depth === 0 || performance.now() > deadline) return scoreFor(st, side, s);
    const children = scoredActions(st, side, s);
    if (!children.length) return scoreFor(st, side, s);
    let best = -Infinity;
    for (const c of children.slice(0, s.beam)) {
        const ends = c.a.t === "draw" || c.a.t === "discard";
        best = Math.max(best, ends ? c.score : bestTurnScore(c.next, side, s, depth - 1, deadline));
    }
    return best;
}

/** The computer's next action at strength `level` ("easy", "medium" or "hard"). */
export function botChoose(st, level = "easy") {
    const side = actorOf(st);
    const s = settingsOf(level, side);
    if (st.phase === "hands") return { t: wantsRedraw(st, side, s) ? "redraw" : "keep" };
    if (st.phase === "setup" && !st.redrawn[side] && wantsRedraw(st, side, s)) return { t: "redraw" };

    const choices = scoredActions(st, side, s);
    const planning = s.on.has("plan") && st.phase === "play" && !st.pending && !st.needDiscard;
    if (planning) {
        // the most promising first actions get the rest of the turn played out
        const deadline = performance.now() + THINK_MS;
        const depth = st.actionsMax - st.actionsUsed - 1;
        for (const c of choices.slice(0, s.beam * 2))
            if (c.a.t !== "draw" && c.a.t !== "discard") c.score = bestTurnScore(c.next, side, s, depth, deadline);
    }
    let best = null;
    let bestScore = -Infinity;
    for (const c of choices) {
        const score = c.score + Math.random() * s.noise;
        if (score > bestScore) {
            bestScore = score;
            best = c.act;
        }
    }
    return best;
}
