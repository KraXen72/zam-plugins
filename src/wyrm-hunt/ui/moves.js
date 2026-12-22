// Sending room events: moves, new games, joining, and revealing the creator's seed.
import { ZamWidget } from "../widget-api.js";
import { ZamGames } from "../zam-games.js";
import { Sfx } from "../sfx.js";
import { sha256, randomHex, actorOf, applyAct } from "../rules.js";
import { sound } from "../audio.js";
import { turnSend, turnState } from "./turn.js";
import { storeSet } from "./dom.js";
import { addMention, seal, unseal } from "./host.js";
import { postInvite } from "./invite.js";
import { flash, refreshView, showLobbyNote, wantInvite } from "../view/store.js";
import { nameOf } from "./members.js";
import { applyLocal, botSoon } from "./practice.js";
import { describeMove, ingest, pushLog, recordEvent, seatOf } from "./room.js";
import { curGame, refresh, seenKey } from "./screens.js";
import { playFx } from "./sound.js";
import { CAP_SEND, EVENT_TYPE, games, HEX32, me, mySeeds, seenEvents, view } from "./state.js";

export function sendGameEvent(content) {
    return ZamWidget.sendEvent(EVENT_TYPE, content);
}
/**
 * The text a new game's seed is sealed with, for the creator's own devices. A v2 game's id
 * is only known after the send, so the seal uses the seed's hash, which is in the event.
 */
function sealKeyText(seedHash) {
    return me + ":" + seedHash + ":seed";
}
/** The seal key of a game this player created: v2 games by hash, v1 games by their id. */
function sealKeyOf(g) {
    return ZamGames.isV2Id(g.gid) ? sealKeyText(g.seedHash) : me + ":" + g.gid + ":seed";
}
/** Plays `act` for the player: at once in a practice game, else as a room event. */
export async function sendAct(act) {
    const g = curGame();
    if (!g || !g.state || turnState() === "sending") return;
    if (turnState() === "watching") {
        flash("It's not your turn.");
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
        if (!legal) flash("The rules don't allow that move.");
        refresh();
        botSoon(g);
        return;
    }
    if (!ZamWidget.hasCapability(CAP_SEND)) {
        flash("Zam hasn't given this game permission to send moves.");
        return;
    }
    const next = applyAct(st, act);
    if (!next) {
        flash("The rules don't allow that move.");
        refresh();
        return;
    }
    const content = {
        v: 1,
        kind: "move",
        n: g.n + 1,
        act,
        players: g.players.slice(),
    };
    // the move that ends the game names its winner, so the game can leave the live list
    const end = next.winner !== -1 ? { winners: [g.players[next.winner]] } : null;
    const who =
        next.winner !== -1 ? g.players[1 - slot] : g.players[actorOf(next)];
    addMention(content, who, nameOf(me) + " moved in Wyrm Hunt. Your turn.", true);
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
    // linked just before the send, so the heads are the ones this device knows
    ZamGames.link(g.gid, content, end);
    try {
        const r = await sendGameEvent(content);
        if (r && r.event_id) {
            seenEvents.add(r.event_id);
            recordEvent(g.gid, r.event_id, me, "move");
            ZamGames.note({
                type: EVENT_TYPE,
                sender: me,
                content,
                event_id: r.event_id,
                origin_server_ts: Date.now(),
            });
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
        showLobbyNote("Zam hasn't given this game permission to send moves.", true);
        return null;
    }
    const seed = randomHex(16);
    const seedHash = sha256(seed);
    // the genesis event: its own event id is the game's id, so nothing names the game yet
    const content = ZamGames.genesis({
        v: 1,
        kind: "new",
        side,
        seed_hash: seedHash,
        sealed: seal(seed, sealKeyText(seedHash)),
    });
    if (opponent) content.opponent = opponent;
    if (rematchOf) content.rematch = rematchOf;
    const invite = wantInvite();
    addMention(
        content,
        invite ? null : opponent,
        nameOf(me) + " wants a rematch at Wyrm Hunt.",
    );
    let gid = null;
    try {
        const r = await sendGameEvent(content);
        gid = (r && r.event_id) || null;
    } catch (e) {
        gid = null;
    }
    if (!gid) {
        showLobbyNote("The game couldn't be created. Check your connection and try again.", true);
        return null;
    }
    mySeeds.set(gid, seed);
    ingest(
        {
            type: EVENT_TYPE,
            sender: me,
            content,
            event_id: gid,
            origin_server_ts: Date.now(),
        },
        false,
    );
    if (invite) postInvite(gid, opponent, side).catch(() => {});
    return gid;
}
export async function joinGame(g) {
    const seed = randomHex(16);
    const content = { v: 1, kind: "join", seed };
    addMention(content, g.creator, nameOf(me) + " joined your Wyrm Hunt game.");
    ZamGames.link(g.gid, content);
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
        if (g.creator !== me || !g.joinSeed || g.creatorSeed || g.revealing || g.cancelled)
            continue;
        let seed = mySeeds.get(g.gid);
        if (!seed && g.sealed) {
            const s = unseal(g.sealed, sealKeyOf(g));
            if (s && HEX32.test(s) && sha256(s) === g.seedHash) seed = s;
        }
        if (!seed) continue;
        g.revealing = true;
        // names the join it accepts, so every device seats the same player
        const content = ZamGames.link(g.gid, { v: 1, kind: "start", seed, join: g.join.id });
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
                refreshView();
                if (view.gid === g.gid) refresh();
            })
            .catch(() => {
                g.revealing = false;
            });
    }
}
