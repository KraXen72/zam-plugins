// Picking a play: selecting a card, an option, dwarves and hexes on the board.
import {
    DIRS,
    SIDE_DWARVES,
    hk,
    ALL_HEXES,
    setupHexOk,
    actorOf,
    playOptions,
    woundPlan,
    fitAlloc,
    wireAct,
} from "../rules.js";
import { sound } from "../audio.js";
import { worldHex } from "./board-view.js";
import { flash } from "./hud.js";
import { sendAct } from "./moves.js";
import { seatOf } from "./room.js";
import { curGame, refresh } from "./screens.js";
import { me, ui, view } from "./state.js";

export function clearSel() {
    view.card = -1;
    view.all = [];
    view.opt = -1;
    view.cands = [];
    view.picks = [];
    view.seq = [];
    view.cur = -1;
    view.chosen = null;
    view.alloc = [];
}
function needsTarget(o) {
    return (
        o.to !== undefined ||
        o.target !== undefined ||
        o.dir !== undefined ||
        o.moves !== undefined ||
        o.dwarves !== undefined
    );
}
export function cardClick(id) {
    const g = curGame();
    if (!g || !g.state || view.busy || g.state.winner !== -1) return;
    const st = g.state;
    const slot = seatOf(g, me);
    if (st.phase !== "play") {
        const mine = actorOf(st) === slot;
        if (st.phase === "hands") flash(mine ? "Keep your hand or draw a new one first." : "The dragon is looking at its hand.");
        else flash(mine ? "Place the dwarves first." : "The dwarves are taking position.");
        return;
    }
    if (st.needDiscard && st.turn === slot && actorOf(st) === slot) {
        if (view.discard.has(id)) {
            view.discard.delete(id);
            sound("unpick", { v: 0.6 });
        } else if (view.discard.size < st.needDiscard) {
            view.discard.add(id);
            sound("pick", { v: 0.7 });
        }
        refresh();
        return;
    }
    if (st.pending || actorOf(st) !== slot) return;
    if (view.card === id) {
        clearSel();
        sound("unpick", { v: 0.6 });
        refresh();
        return;
    }
    clearSel();
    const all = playOptions(st, slot, id);
    if (!all.length) {
        flash("No legal use for that card now.");
        refresh();
        return;
    }
    sound("pick", { v: 0.8 });
    view.card = id;
    view.all = all;
    const opts = [];
    for (const o of all) if (opts.indexOf(o.opt) === -1) opts.push(o.opt);
    if (opts.length === 1) setOpt(opts[0]);
    else refresh();
}
export function setOpt(oi) {
    view.opt = oi;
    view.cands = view.all.filter((o) => o.opt === oi);
    view.picks = [];
    view.seq = [];
    view.cur = -1;
    view.chosen = null;
    view.alloc = [];
    if (view.cands.length === 1 && !needsTarget(view.cands[0]))
        choose(view.cands[0]);
    else refresh();
}
/** A complete play was picked. Sends it at once unless the player still has to choose (or confirm). */
function choose(o, forceManual) {
    const g = curGame();
    view.chosen = o;
    const plan = woundPlan(g.state, o);
    view.alloc = plan ? fitAlloc(g.state, plan) : [];
    const manual =
        forceManual ||
        o.k === "rally" ||
        o.k === "march" ||
        (plan && plan.choose);
    if (!manual) {
        sendAct(wireAct(o, view.alloc));
        return;
    }
    refresh();
}
function seqPrefix(moves, seq) {
    return seq.every(
        (m, i) =>
            moves[i][0] === m[0] &&
            moves[i][1] === m[1] &&
            moves[i][2] === m[2],
    );
}
export function targetsNow(st) {
    const t = { hexes: new Set(), dwarves: new Set() };
    if (st.phase === "setup") {
        if (seatOf(curGame(), me) === SIDE_DWARVES)
            for (const [q, r] of ALL_HEXES)
                if (setupHexOk(st, q, r)) t.hexes.add(hk(q, r));
        return t;
    }
    const cs = view.cands;
    if (!cs.length) return t;
    const k = cs[0].k;
    if (k === "move" || k === "flight")
        cs.forEach((c) => t.hexes.add(hk(c.to[0], c.to[1])));
    else if (k === "fire")
        cs.forEach((c) => {
            const d = DIRS[c.dir];
            t.hexes.add(hk(st.dragon.pos[0] + d[0], st.dragon.pos[1] + d[1]));
        });
    else if (k === "bite" || k === "strike" || k === "crossbow")
        cs.forEach((c) =>
            t.dwarves.add(c.target !== undefined ? c.target : c.dwarves[0]),
        );
    else if (k === "rally")
        cs.forEach((c) => {
            if (view.picks.every((x) => c.dwarves.indexOf(x) !== -1))
                c.dwarves.forEach((x) => t.dwarves.add(x));
        });
    else if (k === "step" || k === "march")
        cs.forEach((c) => {
            if (
                c.moves.length <= view.seq.length ||
                !seqPrefix(c.moves, view.seq)
            )
                return;
            const m = c.moves[view.seq.length];
            if (view.cur === -1) t.dwarves.add(m[0]);
            else if (m[0] === view.cur) t.hexes.add(hk(m[1], m[2]));
        });
    return t;
}
function pickHex(q, r) {
    const g = curGame();
    const st = g.state;
    const k = view.cands[0].k;
    const key = hk(q, r);
    if (k === "move" || k === "flight") {
        const o = view.cands.find((c) => hk(c.to[0], c.to[1]) === key);
        if (o) choose(o);
    } else if (k === "fire") {
        const o = view.cands.find((c) => {
            const d = DIRS[c.dir];
            return hk(st.dragon.pos[0] + d[0], st.dragon.pos[1] + d[1]) === key;
        });
        if (o) choose(o);
    } else if (k === "step" || k === "march") {
        if (view.cur === -1) return;
        const m = [view.cur, q, r];
        const ok = view.cands.some(
            (c) =>
                c.moves.length > view.seq.length &&
                seqPrefix(c.moves, view.seq) &&
                c.moves[view.seq.length].join() === m.join(),
        );
        if (!ok) return;
        view.seq = view.seq.concat([m]);
        view.cur = -1;
        const exact = view.cands.filter(
            (c) =>
                c.moves.length === view.seq.length &&
                seqPrefix(c.moves, view.seq),
        );
        const ext = view.cands.some(
            (c) =>
                c.moves.length > view.seq.length &&
                seqPrefix(c.moves, view.seq),
        );
        if (exact.length && !ext) choose(exact[0], false);
        else if (exact.length) {
            view.chosen = exact[0];
            refresh();
        } else refresh();
    }
}
function pickDwarf(i) {
    const k = view.cands[0].k;
    if (k === "bite" || k === "strike" || k === "crossbow") {
        const o = view.cands.find(
            (c) => (c.target !== undefined ? c.target : c.dwarves[0]) === i,
        );
        if (o) choose(o);
    } else if (k === "fire") {
        const o = view.cands.find((c) => c.hits.some((h) => h.target === i));
        if (o) choose(o);
    } else if (k === "rally") {
        let picks = view.picks.slice();
        if (picks.indexOf(i) !== -1) picks = picks.filter((x) => x !== i);
        else picks.push(i);
        picks.sort((a, b) => a - b);
        if (picks.length > 2) return;
        if (
            picks.length &&
            !view.cands.some((c) =>
                picks.every((x) => c.dwarves.indexOf(x) !== -1),
            )
        )
            return;
        view.picks = picks;
        view.chosen = null;
        const o = view.cands.find(
            (c) =>
                c.dwarves.length === picks.length &&
                picks.every((x) => c.dwarves.indexOf(x) !== -1),
        );
        if (o) choose(o, true);
        else refresh();
    } else if (k === "step" || k === "march") {
        if (view.cur === i) view.cur = -1;
        else if (
            view.cands.some(
                (c) =>
                    c.moves.length > view.seq.length &&
                    seqPrefix(c.moves, view.seq) &&
                    c.moves[view.seq.length][0] === i,
            )
        )
            view.cur = i;
        refresh();
    }
}
/** Setup: a click places the next dwarf on a legal hex, or picks up the dwarf standing on that hex. */
function setupPick(q, r) {
    const at = view.place.findIndex((p) => p && p[0] === q && p[1] === r);
    if (at !== -1) view.place[at] = null;
    else {
        const next = view.place.indexOf(null);
        if (next === -1 || !setupHexOk(curGame().state, q, r)) return;
        view.place[next] = [q, r];
    }
    refresh();
}
export function boardPick(clientX, clientY) {
    const g = curGame();
    if (!g || !g.state || view.busy) return;
    const st = g.state;
    if (st.pending || actorOf(st) !== seatOf(g, me)) return;
    const h = worldHex(clientX, clientY);
    if (!h) return;
    if (st.phase === "setup") return setupPick(h[0], h[1]);
    if (view.card < 0 || !view.cands.length) return;
    if (h[0] === st.dragon.pos[0] && h[1] === st.dragon.pos[1]) return pickDragon();
    const dw = st.dwarves.findIndex(
        (d) => d.alive && d.pos[0] === h[0] && d.pos[1] === h[1],
    );
    if (dw !== -1) pickDwarf(dw);
    else pickHex(h[0], h[1]);
}
/**
 * A tap on the dragon during a dwarf attack: it attacks when it is clear who strikes
 * (one dwarf can, or Rally with every dwarf that can); otherwise it asks for the dwarf.
 */
function pickDragon() {
    const k = view.cands[0].k;
    if (k !== "strike" && k !== "crossbow" && k !== "rally") return;
    const most = Math.max(...view.cands.map((c) => c.dwarves.length));
    const widest = view.cands.filter((c) => c.dwarves.length === most);
    if (widest.length === 1) {
        if (k === "rally") view.picks = widest[0].dwarves.slice();
        choose(widest[0], k === "rally");
        return;
    }
    // several dwarves could strike: their tiles pulse twice to say "pick one of us"
    if (ui.board3d) ui.board3d.pulseDwarves(Array.from(new Set(view.cands.flatMap((c) => c.dwarves))));
    flash(k === "rally" ? "Tap the dwarves who should strike." : "Tap the dwarf who should strike.");
}
export function sendChosen() {
    const g = curGame();
    if (!g || !view.chosen) return;
    sendAct(wireAct(view.chosen, view.alloc));
}
