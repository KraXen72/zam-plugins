// Sending room events: moves, new games, joining, and revealing the creator's seed.
import { ZamWidget } from "../widget-api.js";
import { ZamGames } from "../zam-games.js";
import { sha256, randomHex, actorOf } from "../rules.js";
import { sound } from "../audio.js";
import { turnState } from "./turn.js";
import { storeSet } from "./dom.js";
import { addMention, seal, unseal } from "./host.js";
import { postInvite } from "./invite.js";
import { refreshView, say, showLobbyNote, wantInvite } from "../view/store.js";
import { nameOf } from "./members.js";
import { awaited, isOpen, stopWaiting } from "./open-game.js";
import { applyLocal, botSoon } from "./practice.js";
import { sendDirect } from "./direct.js";
import { queueMove } from "./outbox.js";
import { ingest, playOwnMove, seatOf } from "./room.js";
import { curGame, refresh, seenKey } from "./screens.js";
import { playFx } from "./sound.js";
import { CAP_SEND, EVENT_TYPE, games, HEX32, me, mySeeds } from "./state.js";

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
/** Whether a move takes cards from the player's hand or brings new ones: those make their own sounds (see cardSound in audio.js). */
function movesCards(act) {
    return act.t === "play" || act.t === "discard" || act.t === "draw" || act.t === "redraw" || (act.t === "respond" && act.block.length > 0);
}
/**
 * Plays `act` for the player. It shows at once; in a room game it then goes to the other
 * player's device and to the room.
 */
export function sendAct(act) {
    const g = curGame();
    if (!g || !g.state) return;
    if (turnState() === "watching") {
        say("It's not your turn.");
        return;
    }
    if (!g.local && !ZamWidget.hasCapability(CAP_SEND)) {
        say("Zam hasn't given this game permission to send moves.", true);
        // back to the state the rules call for: the turn machine waits for this move to go
        refresh();
        return;
    }

    // who plays on here no longer waits for another game
    stopWaiting(awaited());
    if (!movesCards(act)) sound("lock", { v: 0.9 });
    const isLegal = g.local ? applyLocal(g, me, act) : playInRoom(g, act);
    if (!isLegal) say("The rules don't allow that move.", true);
    refresh();
    if (g.local) botSoon(g);
}
/** Plays the player's move in a room game. Returns whether the rules allow it. */
function playInRoom(g, act) {
    if (!playOwnMove(g, act)) return false;
    const { n, state } = g;
    storeSet(seenKey(g.gid), String(n));
    playFx(state.fx, state.winner);
    sendDirect(g, n, act);

    const content = { v: 1, kind: "move", n, act, players: g.players.slice() };
    const isOver = state.winner !== -1;
    const next = isOver ? g.players[1 - seatOf(g, me)] : g.players[actorOf(state)];
    addMention(content, next, nameOf(me) + " moved in Wyrm Hunt. Your turn.", true);
    // the move that ends the game names its winner, so the game can leave the live list
    queueMove(g, { n, content, end: isOver ? { winners: [g.players[state.winner]] } : null });
    return true;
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
                if (isOpen(g.gid)) refresh();
            })
            .catch(() => {
                g.revealing = false;
            });
    }
}
