// Sending room events: moves, new games, joining, and revealing the creator's seed.
import { ZamWidget } from "../widget-api.js";
import { Sfx } from "../sfx.js";
import { sha256, randomHex, actorOf, applyAct } from "../rules.js";
import { sound } from "../audio.js";
import { turnSend, turnState } from "./turn.js";
import { $, storeSet } from "./dom.js";
import { addMention, newGameId, seal, unseal } from "./host.js";
import { flash } from "./hud.js";
import { postInvite } from "./invite.js";
import { renderLobby, showLobbyNote } from "./lobby.js";
import { nameOf } from "./members.js";
import { applyLocal, botSoon } from "./practice.js";
import { describeMove, ingest, pushLog, recordEvent, seatOf } from "./room.js";
import { curGame, refresh, seenKey } from "./screens.js";
import { playFx } from "./sound.js";
import { CAP_SEND, EVENT_TYPE, games, HEX32, me, mySeeds, seenEvents, view } from "./state.js";

export function sendGameEvent(content) {
    return ZamWidget.sendEvent(EVENT_TYPE, content);
}
/** Plays `act` for the player: at once in a practice game, else as a room event. */
export async function sendAct(act) {
    const g = curGame();
    if (!g || !g.state || turnState() === "sending") return;
    if (turnState() === "watching") {
        flash("It is not your turn.");
        return;
    }
    const slot = seatOf(g, me);
    const st = g.state;
    sound(act.t === "draw" ? "draw" : "lock", { v: act.t === "draw" ? 0.8 : 0.9 });
    if (g.local) {
        turnSend("send");
        let legal = false;
        try {
            legal = applyLocal(g, me, act);
        } finally {
            turnSend("done");
        }
        if (!legal) flash("That move is not legal.");
        refresh();
        botSoon(g);
        return;
    }
    if (!ZamWidget.hasCapability(CAP_SEND)) {
        flash("Zam did not allow this widget to send moves.");
        return;
    }
    const next = applyAct(st, act);
    if (!next) {
        flash("That move is not legal.");
        refresh();
        return;
    }
    const content = {
        v: 1,
        kind: "move",
        game: g.gid,
        n: g.n + 1,
        act,
        players: g.players.slice(),
    };
    const who =
        next.winner !== -1 ? g.players[1 - slot] : g.players[actorOf(next)];
    addMention(content, who, nameOf(me) + " moved in Wyrm Hunt. Your turn.");
    const saved = {
        state: g.state,
        n: g.n,
        last: g.last,
        ts: g.ts,
        log: (g.log || []).slice(),
    };
    g.state = next;
    g.n = g.n + 1;
    g.last = { n: g.n, sender: me, act, fx: next.fx, live: false, shown: true };
    pushLog(g, describeMove(me, act, next.fx));
    g.ts = Date.now();
    storeSet(seenKey(g.gid), String(g.n));
    turnSend("send");
    playFx(next.fx, next.winner);
    try {
        const r = await sendGameEvent(content);
        if (r && r.event_id) {
            seenEvents.add(r.event_id);
            recordEvent(g.gid, r.event_id, me, "move");
        }
    } catch (e) {
        Object.assign(g, saved); // the room never saw this move
        Sfx.cancel();
        Sfx.play("error");
        flash("Could not send your move. Try again.");
    } finally {
        turnSend("done");
        refresh();
    }
}
export async function newGame(opponent, rematchOf, side) {
    if (!ZamWidget.hasCapability(CAP_SEND)) {
        showLobbyNote("Zam did not allow this widget to send moves.", true);
        return null;
    }
    const gid = newGameId();
    const seed = randomHex(16);
    const content = {
        v: 1,
        kind: "new",
        game: gid,
        side,
        seed_hash: sha256(seed),
        sealed: seal(seed, me + ":" + gid + ":seed"),
    };
    if (opponent) content.opponent = opponent;
    if (rematchOf) content.rematch = rematchOf;
    const invite = $("post-invite").checked;
    addMention(
        content,
        invite ? null : opponent,
        nameOf(me) + " wants a rematch at Wyrm Hunt.",
    );
    const ev = {
        type: EVENT_TYPE,
        sender: me,
        content,
        origin_server_ts: Date.now(),
    };
    mySeeds.set(gid, seed);
    try {
        const r = await sendGameEvent(content);
        ev.event_id = r && r.event_id;
    } catch (e) {
        mySeeds.delete(gid);
        showLobbyNote("Could not start a game in this room.", true);
        return null;
    }
    ingest(ev, false);
    if (invite) postInvite(gid, opponent, side).catch(() => {});
    return gid;
}
export async function joinGame(g) {
    const seed = randomHex(16);
    const content = { v: 1, kind: "join", game: g.gid, seed };
    addMention(content, g.creator, nameOf(me) + " joined your Wyrm Hunt game.");
    const r = await sendGameEvent(content);
    ingest(
        {
            type: EVENT_TYPE,
            sender: me,
            content,
            event_id: r && r.event_id,
            origin_server_ts: Date.now(),
        },
        false,
    );
    // the join seed is needed only once: the creator reveals its own seed, which is what deals
    refresh();
}
/** The creator's client reveals the creator's seed once a player has joined. */
export function revealDue() {
    for (const g of games.values()) {
        if (g.creator !== me || !g.joinSeed || g.creatorSeed || g.revealing)
            continue;
        let seed = mySeeds.get(g.gid);
        if (!seed && g.sealed) {
            const s = unseal(g.sealed, me + ":" + g.gid + ":seed");
            if (s && HEX32.test(s) && sha256(s) === g.seedHash) seed = s;
        }
        if (!seed) continue;
        g.revealing = true;
        const content = { v: 1, kind: "start", game: g.gid, seed };
        sendGameEvent(content)
            .then((r) => {
                ingest(
                    {
                        type: EVENT_TYPE,
                        sender: me,
                        content,
                        event_id: r && r.event_id,
                        origin_server_ts: Date.now(),
                    },
                    false,
                );
                renderLobby();
                if (view.gid === g.gid) refresh();
            })
            .catch(() => {
                g.revealing = false;
            });
    }
}
