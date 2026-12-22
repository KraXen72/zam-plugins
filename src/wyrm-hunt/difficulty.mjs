// Measures how hard the computer player is: scripted players (see DIFFICULTY.md) play it at
// every strength on both sides, with fixed seeds, and the table shows how often they win.
//
//   node src/wyrm-hunt/difficulty.mjs [--games 400] [--seed tune] [--players skilled,beginner]
//       [--levels hard] [--sides dragon,dwarves] [--workers 8]
//   node src/wyrm-hunt/difficulty.mjs --log skilled:hard:dragon:0 [--seed tune]
//
// --habits adds a second table on how the computer played: how often it attacks, lets an
// attack go, draws, throws cards away or backs off, and how its games end.
//
// A script's name works as a level too (--levels beginner), which shows how much of a
// result comes from the game itself rather than from the computer. To try other settings
// without editing ai.js, --set changes the computer's settings or weights for one run:
// --set noise=5,slip=0.3,dragonThreat=2
//
// The scripted players are written apart from ai.js and use only what a person at the table
// would know: their own cards, the board, and which cards have been played.

import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { botChoose, LEVELS, SETTINGS } from "./ai.js";
import {
    ALL_HEXES,
    AREAS,
    CARDS,
    DWARVES,
    HAND_MAX,
    actorOf,
    applyAct,
    cardName,
    dragonDamage,
    hasDefence,
    hexDist,
    initialState,
    legalActions,
    optName,
    playOptions,
    rayDwarves,
    inLine,
    sha256,
    totalWounds,
    wireAct,
    woundPlan,
} from "./rules.js";

const PLAYERS = ["aimless", "beginner", "skilled"];
const SIDE_NAMES = ["dragon", "dwarves"];
const MOVE_LIMIT = 600;

/* ---- what the scripted players share -------------------------------------------------- */

const pickOne = (list, random) => list[Math.floor(random() * list.length)];

/** The option an action plays, e.g. "bite". */
const kindOf = (a) => (a.t === "play" ? CARDS[a.card].opts[a.opt].k : a.t);
const isAttack = (a) => a.t === "play" && !!(a.hits && a.hits.length);
const damageOf = (a) => a.hits.reduce((sum, h) => sum + h.dmg, 0);

/** Sends an action as a move event, filling dwarf wounds in the rows named by `areas`. */
function send(st, a, areas) {
    if (a.t !== "play") return a;
    const plan = woundPlan(st, a);
    if (!plan) return wireAct(a, []);
    const w = st.dragon.w.slice();
    const alloc = [];
    for (let i = 0; i < plan.total; i++) {
        const area = i < plan.armorLeft ? 1 : areas.find((x) => w[x] < AREAS[x].cap) || 1;
        if (i >= plan.armorLeft) w[area]++;
        alloc.push(area);
    }
    return wireAct(a, alloc);
}

/** The distance from the other side: the dragon's to its nearest dwarf, or the dwarves' summed. */
function gap(st, side, dragon, dwarves) {
    const distances = st.dwarves.flatMap((d, i) => (d.alive ? [hexDist(dwarves[i], dragon)] : []));
    return side === 0 ? Math.min(...distances) * 10 + distances.reduce((a, b) => a + b, 0) : distances.reduce((a, b) => a + b, 0);
}

/** Where the pieces would stand after a move action. */
function after(st, a) {
    const dwarves = st.dwarves.map((d) => d.pos);
    let dragon = st.dragon.pos;
    if (a.to) dragon = a.to;
    if (a.moves) for (const [i, q, r] of a.moves) dwarves[i] = [q, r];
    return { dragon, dwarves };
}

/* ---- Aimless --------------------------------------------------------------------------- */

/** Steps or flies to and fro and draws cards; never attacks on purpose, blocks what it can. */
function aimless(st, side, random, memory) {
    const actions = legalActions(st);
    if (st.phase === "hands") return { t: "keep" };
    if (st.phase === "setup") return pickOne(actions.filter((a) => a.t === "place"), random);
    if (st.pending) return actions.reduce((most, a) => (a.block.length > most.block.length ? a : most));
    if (st.needDiscard) return pickOne(actions, random);
    const free = actions.find((a) => a.t === "breakfree");
    if (free) return free;
    const moves = actions.filter((a) => a.t === "play" && (a.to || a.moves));
    // back to where it came from when it can, else anywhere
    const back = moves.find((a) => memory.from && String(side === 0 ? a.to : a.moves) === memory.from);
    const move = back || (moves.length ? pickOne(moves, random) : null);
    const draw = actions.find((a) => a.t === "draw");
    if (move && (!draw || random() < 0.5)) {
        memory.from = side === 0 ? String(st.dragon.pos) : String(move.moves.map(([i]) => [i, ...st.dwarves[i].pos]));
        return send(st, move, [1, 2, 3]);
    }
    if (draw) return draw;
    const rest = actions.filter((a) => !isAttack(a) && a.t !== "fury");
    return send(st, pickOne(rest.length ? rest : actions, random), [1, 2, 3]);
}

/* ---- Beginner --------------------------------------------------------------------------- */

/**
 * Attacks when it can, else walks towards the other side, else draws. Looks only at the
 * action at hand, and blocks nine attacks in ten.
 */
function beginner(st, side, random) {
    const actions = legalActions(st);
    if (st.phase === "hands") return { t: "keep" };
    if (st.phase === "setup") return pickOne(actions.filter((a) => a.t === "place"), random);
    if (st.pending) {
        const most = Math.max(...actions.map((a) => a.block.length));
        const block = random() < 0.9 ? most : 0;
        return pickOne(actions.filter((a) => a.block.length === block), random);
    }
    if (st.needDiscard) return pickOne(actions, random);
    const attacks = actions.filter(isAttack);
    if (attacks.length) {
        const most = Math.max(...attacks.map(damageOf));
        return send(st, pickOne(attacks.filter((a) => damageOf(a) === most), random), [1, 2, 3].sort(() => random() - 0.5));
    }
    const free = actions.find((a) => a.t === "breakfree");
    if (free) return free;
    const now = gap(st, side, st.dragon.pos, st.dwarves.map((d) => d.pos));
    let closer = [];
    let best = now;
    for (const a of actions) {
        if (a.t !== "play" || !(a.to || a.moves)) continue;
        const to = after(st, a);
        const distance = gap(st, side, to.dragon, to.dwarves);
        if (distance < best) [best, closer] = [distance, [a]];
        else if (distance === best && closer.length) closer.push(a);
    }
    if (closer.length) return send(st, pickOne(closer, random), [1, 2, 3]);
    const net = actions.find((a) => kindOf(a) === "net");
    if (net) return send(st, net, [1, 2, 3]);
    const draw = actions.find((a) => a.t === "draw");
    if (draw) return draw;
    return send(st, pickOne(actions.filter((a) => a.t !== "fury"), random), [1, 2, 3]);
}

/* ---- Skilled ---------------------------------------------------------------------------- */

const CARD_VALUE = { move: 1, flight: 2, bite: 3, fire: 3, guard: 3, step: 1, march: 1.5, strike: 2.5, rally: 2.5, crossbow: 1.5, net: 3, shield: 2.5 };

function valueOf(st, id) {
    return Math.max(
        ...CARDS[id].opts.map((o) => {
            if (o.k === "flight" && st.dragon.w[1]) return st.dragon.w[1] >= AREAS[1].cap ? 0 : 0.6;
            if (o.k === "fire" && st.dragon.w[2] >= AREAS[2].cap) return 0;
            if (o.k === "move" && st.dragon.w[3] >= AREAS[3].cap) return 0;
            return CARD_VALUE[o.k] + o.n * 0.5;
        }),
    );
}

/** The chance a hand of the other side holds `kind`, from the cards not yet played. */
function chanceOf(st, side, kind) {
    const unseen = st.hands[side].concat(st.decks[side]);
    const wanted = unseen.filter((id) => CARDS[id].opts.some((o) => o.k === kind)).length;
    let none = 1;
    for (let i = 0; i < st.hands[side].length; i++) none *= Math.max(0, unseen.length - wanted - i) / (unseen.length - i);
    return 1 - none;
}

/** What an attack is worth on average: damage, with a bonus for kills, less the chance of a block. */
function attackGain(st, a, blockChance) {
    let gain = 0;
    a.hits.forEach((h, i) => {
        let worth;
        if (h.target === -1) worth = 3 * h.dmg + (st.dragon.w[0] + h.dmg > AREAS[0].cap ? 1.5 : 0);
        else {
            const d = st.dwarves[h.target];
            // finish off one dwarf rather than spread the damage; kills matter most
            worth = 3 * h.dmg + (DWARVES[h.target].hp - d.hp) * 0.5 + (h.dmg >= d.hp ? 9 : 0);
        }
        gain += i === 0 ? worth * (1 - blockChance) : worth;
    });
    return gain;
}

/**
 * How good the board looks to `side` at the end of its turn: the attacks it has ready for
 * next turn, and the ones it leaves the other side.
 */
function outlook(st, side, hand) {
    const has = (kind) => hand.some((id) => CARDS[id].opts.some((o) => o.k === kind));
    const D = st.dragon;
    const alive = st.dwarves.filter((d) => d.alive);
    const adjacent = alive.filter((d) => hexDist(d.pos, D.pos) === 1);
    const near = alive.filter((d) => hexDist(d.pos, D.pos) === 2);
    let lined = 0;
    for (let dir = 0; dir < 6; dir++) lined = Math.max(lined, rayDwarves(st, dir).length);
    let score = 0;
    if (side === 0) {
        const fire = D.w[2] < AREAS[2].cap;
        // what I can do next turn: bite a neighbour, burn a line, or move into either
        const canMove = !D.netted && ((has("move") && D.w[3] < AREAS[3].cap) || (has("flight") && D.w[1] < AREAS[1].cap));
        if (has("bite")) score += adjacent.length ? 4 : canMove ? 2.5 : 0;
        if (has("fire") && fire) score += 3 * lined + (lined >= 2 ? 2 : 0) + (canMove && lined < 2 ? 1.5 : 0);
        // what they can do to me: strike from next door or one step away, or shoot along a line
        const strike = chanceOf(st, 1, "strike") + chanceOf(st, 1, "rally");
        score -= 3 * strike * Math.min(2, adjacent.length + chanceOf(st, 1, "step") * near.length);
        if (st.dwarves[0].alive) score -= 2 * chanceOf(st, 1, "crossbow") * (inLine(st, 0) ? 1 : 0.5);
    } else {
        const ready = (has("strike") ? 1 : 0) + (has("rally") ? 1 : 0);
        if (ready) score += 3 * Math.min(2, adjacent.length + (has("step") || has("march") ? near.length : 0));
        if (has("crossbow") && st.dwarves[0].alive && inLine(st, 0)) score += 3;
        const bite = chanceOf(st, 0, "bite");
        const fire = D.w[2] < AREAS[2].cap ? chanceOf(st, 0, "fire") : 0;
        const reach = !D.netted && (D.w[3] < AREAS[3].cap || D.w[1] < AREAS[1].cap) ? 0.7 : 0;
        score -= 5 * bite * (adjacent.length ? 1 : reach);
        score -= fire * (3 * lined + (lined >= 2 ? 4 : 0));
        // keep the wounded out of the way
        for (const d of alive) if (d.hp <= 2 && hexDist(d.pos, D.pos) === 1) score -= 4 * bite;
        for (const d of alive) score -= 0.4 * hexDist(d.pos, D.pos);
    }
    return score;
}

/** The actions of the turn, one for each way the board can end up. */
function choices(st, side, hand) {
    const out = [];
    if (st.decks[side].length) out.push({ t: "draw" });
    if (side === 0 && st.dragon.netted && st.actionsUsed === 0 && st.actionsMax === 2) out.push({ t: "breakfree" });
    if (side === 1 && !st.furyUsed && st.dwarves[1].alive && st.dwarves[1].hp > 1 && st.actionsUsed < st.actionsMax) out.push({ t: "fury" });
    const names = new Set();
    const seen = new Set();
    for (const id of hand) {
        const name = cardName(id);
        if (names.has(name)) continue;
        names.add(name);
        for (const a of playOptions(st, side, id)) {
            if (a.moves || a.to) {
                const to = after(st, a);
                // standing still wastes the card; two dwarves marching in either order end up the same
                if (String(to.dragon) === String(st.dragon.pos) && String(to.dwarves) === String(st.dwarves.map((d) => d.pos))) continue;
                const key = name + String(to.dragon) + String(to.dwarves);
                if (seen.has(key)) continue;
                seen.add(key);
            }
            out.push(a);
        }
    }
    return out;
}

/** How many of the most promising actions get the rest of the turn thought through. */
const LOOK_FURTHER = 8;

/**
 * The best way to play out the turn: the damage done on the way, and the board at the
 * end. The most promising first actions are followed by every second one.
 */
function plan(st, side, depth, hand) {
    const blockChance = chanceOf(st, 1 - side, side === 0 ? "shield" : "guard") * 0.8;
    const more = depth > 1 && st.actionsUsed + 1 < st.actionsMax;
    const actions = choices(st, side, hand);
    const tried = [];
    // the deck is the dwarves' clock: a dragon that cannot strike waits and draws
    for (const a of actions) {
        let score = 0;
        let next = st;
        let left = hand;
        if (a.t === "draw") {
            const room = HAND_MAX - hand.length;
            score = side === 0 ? Math.min(room, 2) * 1.5 : room >= 2 ? 2.5 : room * 1.5 - 3;
        } else if (a.t === "breakfree") score = 3;
        else if (a.t === "fury") {
            // only with two attacks ready, and a Warden that can spare the health
            if (st.dwarves[1].hp <= 2 || actions.filter(isAttack).length < 2) continue;
            score = 3;
            next = { ...st, actionsMax: 3, furyUsed: true };
        } else {
            left = hand.filter((id) => id !== a.card);
            // what the card would have been worth later; flight that is about to be lost is cheap
            score = -valueOf(st, a.card) * 0.5;
            next = { ...st, hands: st.hands.slice(), actionsUsed: st.actionsUsed + 1 };
            next.hands[side] = left;
            if (isAttack(a)) {
                score += attackGain(st, a, blockChance);
                // probe with the weaker attack while a stronger one waits behind it
                const stronger = actions.some((b) => isAttack(b) && b.card !== a.card && damageOf(b) > damageOf(a) && b.target === a.target);
                if (stronger && more) score += 2 * blockChance;
                // a finished dwarf leaves the board
                if (a.hits[0].target !== -1)
                    next.dwarves = st.dwarves.map((d, i) => {
                        const hit = a.hits.find((h) => h.target === i);
                        return hit && hit.dmg >= d.hp ? { ...d, alive: false, hp: 0 } : d;
                    });
            } else if (a.to) next.dragon = { ...st.dragon, pos: a.to };
            else if (a.moves) {
                next.dwarves = st.dwarves.map((d, i) => {
                    const move = a.moves.find((m) => m[0] === i);
                    return move ? { ...d, pos: [move[1], move[2]] } : d;
                });
            } else {
                // the net holds the dragon: worth most when dwarves are close enough to use it
                score += 5 + 2 * st.dwarves.filter((d) => d.alive && hexDist(d.pos, st.dragon.pos) <= 2).length;
                next.dragon = { ...st.dragon, netted: true };
            }
        }
        const goesOn = more && a.t !== "draw" && a.t !== "breakfree";
        tried.push({ a, next, left, gained: score, score: score + outlook(next, side, left), goesOn });
    }
    tried.sort((x, y) => y.score - x.score);
    let best = { score: -Infinity, action: null };
    for (const [i, t] of tried.entries()) {
        let { score } = t;
        if (t.goesOn) {
            if (i >= LOOK_FURTHER) continue;
            const rest = plan(t.next, side, depth - 1, t.left);
            if (rest.action) score = t.gained + rest.score;
        }
        if (score > best.score) best = { score, action: t.a };
    }
    return best;
}

/** Whether to take a hit rather than spend a block on it. */
function takesHit(st, side, hand) {
    const { hits } = st.pending;
    const blocks = hand.filter((id) => hasDefence(id, side)).length;
    if (hits.length > 1 || hits[0].dmg > 1 || blocks > 1) return false;
    if (hits[0].target === -1) return totalWounds(st) < AREAS[0].cap;
    // a dwarf with health to spare lets the small hit through, to block the bigger one after
    return st.dwarves[hits[0].target].hp > 3;
}

function skilled(st, side, random) {
    const actions = legalActions(st);
    const hand = st.hands[side];
    if (st.phase === "hands" || (st.phase === "setup" && !st.redrawn[side])) {
        const attacks = hand.filter((id) => CARDS[id].opts.some((o) => ["bite", "fire", "strike", "rally", "guard", "shield"].includes(o.k)));
        if (attacks.length < 2) return { t: "redraw" };
        if (st.phase === "hands") return { t: "keep" };
    }
    if (st.phase === "setup") {
        // close, but never two dwarves on one line from the dragon
        const places = actions.filter((a) => a.t === "place");
        const scored = places.map((a) => {
            const next = { ...st, dwarves: st.dwarves.map((d, i) => ({ ...d, pos: a.pos[i] })) };
            let lined = 0;
            for (let dir = 0; dir < 6; dir++) lined += Math.max(0, rayDwarves(next, dir).length - 1);
            return { a, score: -10 * lined - a.pos.reduce((sum, pos) => sum + hexDist(pos, st.dragon.pos), 0) + random() };
        });
        return scored.reduce((x, y) => (y.score > x.score ? y : x)).a;
    }
    if (st.pending) {
        const most = actions.reduce((x, a) => (a.block.length > x.block.length ? a : x));
        return takesHit(st, side, hand) ? { t: "respond", block: [] } : most;
    }
    if (st.needDiscard) return actions.reduce((x, a) => (discarded(st, a) < discarded(st, x) ? a : x));
    const { action } = plan(st, side, st.actionsMax - st.actionsUsed, hand);
    // take away flight first, then fire, then walking
    return send(st, action, [1, 2, 3]);
}

const discarded = (st, a) => a.cards.reduce((sum, id) => sum + valueOf(st, id), 0);

const SCRIPTS = { aimless, beginner, skilled };

/* ---- playing games ---------------------------------------------------------------------- */

/** A repeatable random number source for the game named `name`. */
function seeded(name) {
    const hex = sha256(name);
    let x = parseInt(hex.slice(0, 8), 16);
    return () => {
        x = (x + 0x6d2b79f5) | 0;
        let t = Math.imul(x ^ (x >>> 15), 1 | x);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function describe(st, side, act) {
    const who = SIDE_NAMES[side];
    if (act.t === "play") {
        const o = CARDS[act.card].opts[act.opt];
        const what = act.to ? " to " + act.to : act.moves ? " " + act.moves.map(([i, q, r]) => DWARVES[i].name + " to " + [q, r]).join("; ") : act.target !== undefined ? " on " + DWARVES[act.target].name : act.dwarves ? " by " + act.dwarves.map((i) => DWARVES[i].name) : "";
        return who + " plays " + optName(o) + what + (dragonDamage(o) ? " " + act.alloc : "");
    }
    if (act.t === "respond") return who + " blocks " + act.block.length + " of " + st.pending.hits.length;
    if (act.t === "discard") return who + " discards " + act.cards.map(cardName).join(", ");
    if (act.t === "place") return who + " places " + act.pos.join(" ; ");
    return who + " " + act.t;
}

/**
 * Plays one game: the scripted `player` sits at `side`, the computer at `level` (or the
 * script of that name) takes the other. The deal, the script's choices and the computer's
 * noise all follow from the seed and the game's number.
 */
export function playGame({ player, level, side, seed, number, tweak }, log) {
    const habits = newHabits();
    let turn = { could: false, attacked: false, gap: null };
    if (tweak && !SCRIPTS[level]) SETTINGS[level][1 - side] = tweaked(SETTINGS[level][1 - side], tweak);
    // the same deals for every player and strength, so their results compare
    const name = seed + ":" + number;
    const random = seeded(name + ":script");
    const bot = seeded(name + ":computer");
    const realRandom = Math.random;
    Math.random = bot;
    try {
        let st = initialState(sha256(name + ":deal"));
        const memory = {};
        const otherMemory = {};
        const opponent = (position) => (SCRIPTS[level] ? SCRIPTS[level](position, actorOf(position), random, otherMemory) : botChoose(position, level));
        let turns = 0;
        for (let moves = 0; st.winner === -1; moves++) {
            if (moves > MOVE_LIMIT) throw new Error("endless game " + name);
            const actor = actorOf(st);
            const act = actor === side ? SCRIPTS[player](st, actor, random, memory) : opponent(st);
            const next = applyAct(st, act);
            if (!next) throw new Error("illegal move by " + (actor === side ? player : level) + ": " + JSON.stringify(act));
            if (actor !== side && st.phase === "play") turn = watch(habits, turn, st, actor, act, next);
            if (log) {
                const events = next.fx.filter((f) => ["hit", "dead", "wound", "block", "free"].includes(f.t)).map((f) => f.t + (f.target >= 0 ? " " + DWARVES[f.target].name : "") + (f.area !== undefined ? " " + AREAS[f.area].name : ""));
                log(describe(st, actor, act) + (events.length ? "  -> " + events.join(", ") : ""));
                if (next.turn !== st.turn && next.phase === "play") log(status(next));
            }
            turns += next.fx.filter((f) => f.t === "turn").length;
            st = next;
        }
        const end = st.reason === "time" ? "time" : st.winner === 1 ? "wounds" : "slain";
        habits.games++;
        habits[end]++;
        return { won: st.winner === side, turns, time: end === "time", winner: st.winner, habits };
    } finally {
        Math.random = realRandom;
    }
}

const newHabits = () => ({ games: 0, turns: 0, actions: 0, attacks: 0, chances: 0, passed: 0, draws: 0, discards: 0, retreats: 0, offered: 0, blocked: 0, wounds: 0, slain: 0, time: 0 });

/**
 * Counts what the computer did with one decision, and returns what is known of its turn so
 * far. A turn passes up an attack when one was possible at some point and none was made.
 */
function watch(habits, turn, st, side, act, next) {
    if (act.t === "respond") {
        habits.offered += st.pending.hits.length;
        habits.blocked += act.block.length;
        return turn;
    }
    if (act.t === "discard") habits.discards += act.cards.length;
    else {
        habits.actions++;
        const attack = isAttack(act.t === "play" ? playOptions(st, side, act.card).find((a) => a.opt === act.opt) : act) || (act.t === "play" && CARDS[act.card].opts[act.opt].k === "net");
        turn.gap ??= gap(st, side, st.dragon.pos, st.dwarves.map((d) => d.pos));
        turn.could ||= legalActions(st).some((a) => isAttack(a) || kindOf(a) === "net");
        turn.attacked ||= attack;
        if (attack) habits.attacks++;
        if (act.t === "draw") habits.draws++;
    }
    // the turn goes on while the same side still has to choose
    if (next.winner === -1 && next.turn === side && !next.fx.some((f) => f.t === "turn")) return turn;
    habits.turns++;
    if (turn.could) habits.chances++;
    if (turn.could && !turn.attacked) habits.passed++;
    const alive = next.dwarves.some((d) => d.alive);
    if (!turn.attacked && alive && turn.gap !== null && gap(next, side, next.dragon.pos, next.dwarves.map((d) => d.pos)) > turn.gap) habits.retreats++;
    return { could: false, attacked: false, gap: null };
}

/** A copy of `settings` with the values of `tweak`, each a setting or a weight. */
function tweaked(settings, tweak) {
    const out = { ...settings, weights: { ...settings.weights } };
    for (const [key, value] of Object.entries(tweak)) {
        if (key in out) out[key] = value;
        else if (key in out.weights) out.weights[key] = value;
        else throw new Error("no setting " + key);
    }
    return out;
}

function status(st) {
    const dwarves = st.dwarves.map((d, i) => DWARVES[i].name[0] + " " + (d.alive ? d.hp + "@" + d.pos : "dead"));
    return `   [dragon @${st.dragon.pos} wounds ${st.dragon.w.join("/")}${st.dragon.netted ? " netted" : ""} | ${dwarves.join("  ")} | cards ${st.hands[0].length}+${st.decks[0].length} / ${st.hands[1].length}+${st.decks[1].length}]`;
}

/* ---- the table -------------------------------------------------------------------------- */

function options() {
    const args = process.argv.slice(2);
    const read = (name, fallback) => {
        const at = args.indexOf("--" + name);
        return at === -1 ? fallback : args[at + 1];
    };
    const list = (name, all) => read(name, all.join(",")).split(",");
    return {
        games: Number(read("games", 400)),
        seed: read("seed", "tune"),
        players: list("players", PLAYERS),
        levels: list("levels", LEVELS),
        sides: list("sides", SIDE_NAMES),
        habits: args.includes("--habits"),
        workers: Number(read("workers", availableParallelism())),
        log: read("log", null),
        tweak: read("set", null) && Object.fromEntries(read("set").split(",").map((pair) => pair.split("=")).map(([key, value]) => [key, JSON.parse(value)])),
    };
}

/** Plays every cell's games on `count` workers and returns the results of each cell. */
async function playCells(cells, games, count) {
    const results = cells.map(() => ({ wins: 0, turns: 0, time: 0, habits: newHabits() }));
    // small batches, so the workers that drew the quick games take up the slack
    const batches = [];
    for (let number = 0; number < games; number += 20) cells.forEach((cell, index) => batches.push({ index, cell, from: number, to: Math.min(games, number + 20) }));
    const work = () =>
        new Promise((resolve, reject) => {
            const worker = new Worker(fileURLToPath(import.meta.url));
            const next = () => {
                const batch = batches.pop();
                if (batch) worker.postMessage(batch);
                else worker.terminate().then(resolve);
            };
            worker.on("message", ({ index, wins, turns, time, habits }) => {
                results[index].wins += wins;
                results[index].turns += turns;
                results[index].time += time;
                add(results[index].habits, habits);
                next();
            });
            worker.on("error", reject);
            next();
        });
    await Promise.all(Array.from({ length: Math.max(1, count) }, work));
    return results;
}

async function main() {
    const o = options();
    if (o.log) {
        const [player, level, side, number] = o.log.split(":");
        const result = playGame({ player, level, side: SIDE_NAMES.indexOf(side), seed: o.seed, number: Number(number), tweak: o.tweak }, console.log);
        console.log(SIDE_NAMES[result.winner] + " win" + (result.time ? " on time" : "") + " after " + result.turns + " turns");
        return;
    }
    const cells = [];
    for (const player of o.players)
        for (const level of o.levels) for (const side of o.sides) cells.push({ player, level, side: SIDE_NAMES.indexOf(side), seed: o.seed, tweak: o.tweak });
    const started = Date.now();
    const results = await playCells(cells, o.games, o.workers);
    console.log(`${o.games} games a cell, seed "${o.seed}". Win rate of the scripted player, 95% margin; turns are both sides'.\n`);
    console.log("| Player | Plays | Against | Wins | Turns | Won on time |");
    console.log("| --- | --- | --- | --- | --- | --- |");
    cells.forEach((cell, i) => {
        const r = results[i];
        const share = r.wins / o.games;
        const margin = 1.96 * Math.sqrt((share * (1 - share)) / o.games);
        console.log(`| ${cell.player} | ${SIDE_NAMES[cell.side]} | ${cell.level} | ${(100 * share).toFixed(1)}% ± ${(100 * margin).toFixed(1)} | ${(r.turns / o.games).toFixed(1)} | ${((100 * r.time) / o.games).toFixed(0)}% |`);
    });
    if (o.habits) printHabits(cells, results);
    console.log(`\n${((Date.now() - started) / 1000).toFixed(0)} s`);
}

function add(sum, habits) {
    for (const key of Object.keys(sum)) sum[key] += habits[key];
}

/** How the computer played at each strength and side, over every scripted player in the run. */
function printHabits(cells, results) {
    const groups = new Map();
    cells.forEach((cell, i) => {
        const key = cell.level + " | " + SIDE_NAMES[1 - cell.side];
        if (!groups.has(key)) groups.set(key, newHabits());
        add(groups.get(key), results[i].habits);
    });
    const percent = (part, all) => (all ? ((100 * part) / all).toFixed(0) + "%" : "-");
    console.log("\nThe computer's habits. Attacks: share of its actions. Passed up: turns with an attack possible and none made. Backs off: turns that only move away.\n");
    console.log("| Strength | Computer plays | Attacks | Passed up | Draws | Cards discarded a game | Backs off | Blocks | Ends: wounds / slain / time |");
    console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const [key, h] of groups)
        console.log(`| ${key} | ${percent(h.attacks, h.actions)} | ${percent(h.passed, h.chances)} | ${percent(h.draws, h.actions)} | ${(h.discards / h.games).toFixed(1)} | ${percent(h.retreats, h.turns)} | ${percent(h.blocked, h.offered)} | ${percent(h.wounds, h.games)} / ${percent(h.slain, h.games)} / ${percent(h.time, h.games)} |`);
}

if (!isMainThread) {
    parentPort.on("message", ({ index, cell, from, to }) => {
        const sum = { index, wins: 0, turns: 0, time: 0, habits: newHabits() };
        for (let number = from; number < to; number++) {
            const r = playGame({ ...cell, number });
            sum.wins += r.won;
            sum.turns += r.turns;
            sum.time += r.time;
            add(sum.habits, r.habits);
        }
        parentPort.postMessage(sum);
    });
} else if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
