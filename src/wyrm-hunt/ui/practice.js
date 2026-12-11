// Practice games against the computer.
import { randomHex, actorOf, initialState, applyAct } from "../rules.js";
import { botChoose } from "../ai.js";
import { renderLobby } from "./lobby.js";
import { describeMove, isDone, pushLog } from "./room.js";
import { refresh } from "./screens.js";
import { playFx } from "./sound.js";
import { games, me, view } from "./state.js";

// A practice game lives only in this widget: no room events. The computer plays the other
// side with a greedy one-move lookahead and some randomness, so it is easy to beat.
export const BOT = "@computer:practice";
const BOT_DELAY_MS = 1100;
export function newPractice(side, level) {
    const gid = "practice-" + randomHex(8);
    const g = {
        gid,
        local: true,
        creator: me,
        players: [null, null],
        state: initialState(randomHex(32)),
        level, // the computer's strength: "easy", "medium" or "hard"
        buffer: new Map(),
        n: 0,
        last: null,
        log: [],
        cancelled: false,
        resignedBy: -1,
        rematchOf: null,
        merged: null,
        ts: Date.now(),
    };
    g.players[side] = me;
    g.players[1 - side] = BOT;
    games.set(gid, g);
    botSoon(g);
    return gid;
}
/** Applies a move in a practice game. Returns whether it was legal. */
export function applyLocal(g, who, act) {
    const next = applyAct(g.state, act);
    if (!next) return false;
    g.state = next;
    g.n++;
    g.last = {
        n: g.n,
        sender: who,
        act,
        fx: next.fx,
        live: false,
        shown: true,
    };
    pushLog(g, describeMove(who, act, next.fx));
    g.ts = Date.now();
    if (view.gid === g.gid) playFx(next.fx, next.winner);
    return true;
}
/** Lets the computer move after a pause, for as long as it is its turn. */
export function botSoon(g) {
    if (g.botTimer || isDone(g) || g.players[actorOf(g.state)] !== BOT) return;
    g.botTimer = setTimeout(() => {
        g.botTimer = 0;
        if (!games.has(g.gid) || isDone(g)) return;
        const act = botChoose(g.state, g.level);
        if (act) applyLocal(g, BOT, act);
        if (view.gid === g.gid) refresh();
        else renderLobby();
        if (act) botSoon(g);
    }, BOT_DELAY_MS);
}
