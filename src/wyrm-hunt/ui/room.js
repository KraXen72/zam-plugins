// Room state: taking room events into the games map, replaying moves, rematch merging, and the status and result text of a game.
import {
    sha256,
    AREAS,
    DWARVES,
    CARDS,
    optName,
    cardName,
    actorOf,
    dealSeed,
    initialState,
    applyAct,
} from "../rules.js";
import { nameOf } from "./members.js";
import {
    deleted,
    EVENT_TYPE,
    gameEvents,
    games,
    HEX32,
    HEX64,
    me,
    newEventGame,
    seenEvents,
    SIDE_NAME,
} from "./state.js";
import { loadRoom } from "./sync.js";

export function recordEvent(gid, id, sender, kind) {
    if (!id) return;
    let list = gameEvents.get(gid);
    if (!list) gameEvents.set(gid, (list = []));
    if (!list.some((e) => e.id === id)) list.push({ id, sender, kind });
    if (kind === "new") newEventGame.set(id, gid);
}
export function seatOf(g, user) {
    return g.players[0] === user ? 0 : g.players[1] === user ? 1 : -1;
}
function seedOf(g, user) {
    return user === g.creator ? g.creatorSeed : g.joinSeed;
}
function maybeDeal(g) {
    if (
        g.state ||
        !g.creatorSeed ||
        !g.joinSeed ||
        !g.players[0] ||
        !g.players[1]
    )
        return;
    g.state = initialState(
        dealSeed(seedOf(g, g.players[0]), seedOf(g, g.players[1])),
    );
    flushBuffer(g);
}
export function pushLog(g, text) {
    g.log = (g.log || []).concat([text]).slice(-8);
}
export function describeMove(sender, act, fx) {
    const who = nameOf(sender);
    let s;
    if (act.t === "draw") s = who + " drew two cards";
    else if (act.t === "discard") s = who + " discarded to the hand limit";
    else if (act.t === "respond")
        s =
            who +
            (act.block && act.block.length
                ? " blocked " + act.block.length + " hit(s)"
                : " took the hits");
    else if (act.t === "breakfree") s = who + " broke free of the net";
    else if (act.t === "fury") s = who + " called up the Warden's fury";
    else if (act.t === "place") s = who + " placed the dwarves";
    else if (act.t === "keep") s = who + " kept the starting hand";
    else if (act.t === "redraw") s = who + " exchanged the starting hand";
    else
        s =
            who +
            " played " +
            cardName(act.card) +
            " (" +
            optName(CARDS[act.card].opts[act.opt]) +
            ")";
    const bits = [];
    for (const f of fx || []) {
        if (f.t === "hit")
            bits.push(DWARVES[f.target].name + " takes " + f.dmg);
        else if (f.t === "dead")
            bits.push(DWARVES[f.target].name + " is slain");
        else if (f.t === "wound")
            bits.push("dragon wounded (" + AREAS[f.area].name + ")");
        else if (f.t === "block") bits.push("hit blocked");
        else if (f.t === "net") bits.push("dragon netted");
    }
    return bits.length ? s + ": " + bits.join(", ") + "." : s + ".";
}
/** Applies one move event of the game. Returns whether it was taken. */
function applyRoomMove(g, c, sender, ts, live) {
    const actor = actorOf(g.state);
    if (g.players[actor] !== sender) return false;
    const st = applyAct(g.state, c.act);
    if (!st) return false;
    g.state = st;
    g.n = c.n;
    g.ts = Math.max(g.ts, ts);
    g.last = {
        n: c.n,
        sender,
        act: c.act,
        fx: st.fx,
        live: !!live,
        shown: false,
    };
    pushLog(g, describeMove(sender, c.act, st.fx));
    return true;
}
function flushBuffer(g) {
    let next;
    while (g.state && (next = g.buffer.get(g.n + 1))) {
        g.buffer.delete(g.n + 1);
        if (!applyRoomMove(g, next.c, next.sender, next.ts, next.live)) break;
    }
    for (const k of Array.from(g.buffer.keys()))
        if (k <= g.n) g.buffer.delete(k);
}
let reloadTimer = 0;
/** Takes one room event into the games map. Returns the game it changed. */
export function ingest(ev, live) {
    if (!ev || ev.type !== EVENT_TYPE) return null;
    const c = ev.content || {};
    if (c.v !== 1 || typeof c.game !== "string") return null;
    const id = ev.event_id || c.game + ":" + c.kind + ":" + c.n;
    if (seenEvents.has(id)) return null;
    seenEvents.add(id);
    recordEvent(c.game, ev.event_id, ev.sender, c.kind);
    if (deleted.has(c.game)) return null;
    const sender = ev.sender;
    const ts = Number(ev.origin_server_ts) || Date.now();
    let g = games.get(c.game);

    if (c.kind === "new") {
        if (
            g ||
            (c.side !== 0 && c.side !== 1) ||
            typeof c.seed_hash !== "string" ||
            !HEX64.test(c.seed_hash)
        )
            return null;
        g = {
            gid: c.game,
            creator: sender,
            players: [null, null],
            seedHash: c.seed_hash,
            sealed: typeof c.sealed === "string" ? c.sealed : null,
            creatorSeed: null,
            joinSeed: null,
            state: null,
            buffer: new Map(),
            n: 0,
            last: null,
            log: [],
            cancelled: false,
            resignedBy: -1,
            rematchOf: typeof c.rematch === "string" ? c.rematch : null,
            merged: null,
            ts,
        };
        g.players[c.side] = sender;
        if (typeof c.opponent === "string" && c.opponent !== sender)
            g.players[1 - c.side] = c.opponent;
        games.set(c.game, g);
        if (g.rematchOf) mergeRematches(g.rematchOf);
        return g;
    }
    if (!g) return null;
    if (c.kind === "join") {
        if (
            g.joinSeed ||
            sender === g.creator ||
            typeof c.seed !== "string" ||
            !HEX32.test(c.seed)
        )
            return null;
        if (g.players.indexOf(sender) === -1) {
            const free = g.players.indexOf(null);
            if (free === -1) return null;
            g.players[free] = sender;
        }
        g.joinSeed = c.seed;
        g.ts = Math.max(g.ts, ts);
        maybeDeal(g);
        return g;
    }
    if (c.kind === "start") {
        if (
            g.creatorSeed ||
            sender !== g.creator ||
            typeof c.seed !== "string" ||
            !HEX32.test(c.seed) ||
            sha256(c.seed) !== g.seedHash
        )
            return null;
        g.creatorSeed = c.seed;
        maybeDeal(g);
        return g;
    }
    if (c.kind === "resign") {
        if (g.cancelled || (g.state && g.state.winner !== -1)) return null;
        const slot = seatOf(g, sender);
        if (slot === -1) return null;
        g.resignedBy = slot;
        if (!g.state) g.cancelled = true;
        else g.state = Object.assign({}, g.state, { winner: 1 - slot });
        g.ts = Math.max(g.ts, ts);
        return g;
    }
    if (c.kind === "move") {
        if (
            !g.state ||
            !Number.isInteger(c.n) ||
            typeof c.act !== "object" ||
            c.act === null
        )
            return null;
        if (c.n <= g.n) return null;
        if (c.n > g.n + 1) {
            if (!g.buffer.has(c.n))
                g.buffer.set(c.n, { c, sender, ts, live: !!live });
            clearTimeout(reloadTimer);
            reloadTimer = setTimeout(() => loadRoom().catch(() => {}), 1500);
            return null;
        }
        if (!applyRoomMove(g, c, sender, ts, live)) return null;
        flushBuffer(g);
        return g;
    }
    return null;
}
// Both players can press Rematch before either sees the other's game: fold the rematches
// of one game between the same two players into one, and pick the same one on every device.
export function mergeRematches(prevGid) {
    const pair = (o) => [o.players[0], o.players[1]].sort().join(" ");
    const byId = (a, b) => (a.gid < b.gid ? -1 : a.gid > b.gid ? 1 : 0);
    const twins = Array.from(games.values()).filter(
        (o) =>
            o.rematchOf === prevGid &&
            o.players[0] &&
            o.players[1] &&
            !o.cancelled,
    );
    const started = (o) => o.n > 0 || (o.state && o.state.winner !== -1);
    const played = twins.filter(started).sort(byId);
    const empty = twins.filter((o) => !started(o)).sort(byId);
    const keep = played[0] || empty[0];
    if (!keep) return;
    for (const o of played) o.merged = null;
    for (const o of empty)
        o.merged = o !== keep && pair(o) === pair(keep) ? keep.gid : null;
}
export function resolveGame(gid) {
    let g = games.get(gid);
    for (let i = 0; g && g.merged && i < 4; i++) g = games.get(g.merged);
    return g || null;
}
export function isDone(g) {
    return g.cancelled || (g.state && g.state.winner !== -1);
}
export function resultText(g) {
    const st = g.state;
    const slot = seatOf(g, me);
    let base;
    if (g.cancelled) return "This game was cancelled.";
    if (g.resignedBy !== -1 && g.resignedBy !== undefined)
        base = nameOf(g.players[g.resignedBy]) + " resigned.";
    else if (st.winner === 0)
        base =
            st.reason === "time"
                ? "The dragon wins: the dwarves ran out of time."
                : "The dragon wins.";
    else base = "The dwarves slay the dragon.";
    if (slot === -1 || g.cancelled) return base;
    return (st.winner === slot ? "You win. " : "You lose. ") + base;
}
export function gameStatus(g) {
    const slot = seatOf(g, me);
    if (isDone(g))
        return {
            text: g.cancelled
                ? "Cancelled"
                : slot === -1
                  ? SIDE_NAME[g.state.winner] + " won"
                  : g.state.winner === slot
                    ? "You won"
                    : "You lost",
            go: false,
            done: true,
        };
    if (!g.state) {
        if (slot === -1 && g.creator !== me && g.players.indexOf(null) !== -1)
            return { text: "Join", go: true, done: false };
        return { text: "Waiting for a player", go: false, done: false };
    }
    const actor = actorOf(g.state);
    if (g.players[actor] === me)
        return { text: "Your turn", go: true, done: false };
    return {
        text: nameOf(g.players[actor]) + "'s turn",
        go: false,
        done: false,
    };
}
