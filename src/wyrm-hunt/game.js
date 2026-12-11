import { ZamWidget } from "./widget-api.js";
import { Sfx } from "./sfx.js";
import { sha256, randomHex, DIRS, SIDE_DWARVES, WOUNDS, AREAS, DWARVES, CARDS, KIND_NAME, optName, cardName, defenceKind, hasDefence, onBoard, hk, cardIds, ALL_HEXES, setupHexOk, totalWounds, actorOf, dealSeed, initialState, playOptions, canFury, applyAct, woundPlan, wireAct } from "./rules.js";
import { icon, mountIcons } from "./icons.js";
import { botChoose } from "./ai.js";
import { sound, music, musicEnabled, setMusicEnabled } from "./audio.js";
import { create as createBoard3d } from "./board3d.js";
/* ---------------------------------------------------------------------------
 * Wyrm Hunt
 *
 * Two players in a room. The dragon's player and the dwarves' player each commit
 * to a random seed: the creator commits to a hash in "new" (and seals the seed for
 * its own devices), the joiner sends its seed in "join", and the creator reveals its
 * seed in "start". The deal seed hashes both, so nobody alone decides the decks.
 * Every move is a room event, and every device replays them with the rules above.
 *
 * Hands are not drawn from a dealer: every device can work out every hand from the
 * seeds, which is the same trust model as Last Card. Event values are integers or
 * strings only (unencrypted rooms refuse floats).
 * ------------------------------------------------------------------------- */
const EVENT_TYPE = "moe.crafty.wyrmhunt";
const CAP_SEND = "org.matrix.msc2762.send.event:" + EVENT_TYPE;
const CAP_IMAGE = "org.matrix.msc2762.send.event:m.room.message#m.image";
const CAP_READ_IMAGES =
    "org.matrix.msc2762.receive.event:m.room.message#m.image";
const CAP_TEXT = "org.matrix.msc2762.send.event:m.room.message#m.text";
const CAP_UPLOAD = "org.matrix.msc4039.upload_file";
const CAP_REDACT = "org.matrix.msc2762.send.event:m.room.redaction";
const CAP_MEMBERS = "org.matrix.msc2762.receive.state_event:m.room.member";
const CAP_DOWNLOAD = "org.matrix.msc4039.download_file";
const CAP_CREATE = "org.matrix.msc2762.receive.state_event:m.room.create";
const CARD_EVENT = "moe.crafty.invite_card";
const CARD_REL = "moe.crafty.invite_card";
const CAP_CARD_SEND = "org.matrix.msc2762.send.event:" + CARD_EVENT;
const CAP_CARD_READ = "org.matrix.msc2762.receive.event:" + CARD_EVENT;
const CAP_FETCH = "org.matrix.msc4039.download_file";
const LAUNCH_KEY = "moe.crafty.widget_launch";
const WIDGET_BUNDLE_ID = "com.zam.wyrm-hunt";
const HEX32 = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const SIDE_NAME = ["Dragon", "Dwarves"];
const DWARF_COLOUR = ["#3f8f5a", "#c9a227", "#3d6fb0"];
const DWARF_LETTER = ["A", "W", "N"];
const FX_SOUND = {
    dragon: "whoosh",
    dwarves: "whoosh",
    fire: "fire",
    net: "net",
    hit: "strike",
    wound: "strike",
    dead: "strike",
    block: "select",
    fury: "notify",
    draw: "select",
    redraw: "select",
};

// ---- Small helpers --------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs)
        for (const k of Object.keys(attrs)) {
            if (k === "className") node.className = attrs[k];
            else node.setAttribute(k, attrs[k]);
        }
    if (text !== undefined) node.textContent = text;
    return node;
}
function storeGet(key) {
    try {
        return window.localStorage.getItem(key);
    } catch (_) {
        return null;
    }
}
function storeSet(key, value) {
    try {
        window.localStorage.setItem(key, value);
    } catch (_) {}
}
function localpart(userId) {
    return (
        String(userId || "")
            .replace(/^@/, "")
            .split(":")[0] || "someone"
    );
}
const displayNames = new Map();
function nameOf(userId) {
    return displayNames.get(userId) || localpart(userId);
}
const avatarMxc = new Map();
function takeMember(ev) {
    if (!ev || ev.type !== "m.room.member" || typeof ev.state_key !== "string")
        return false;
    const c = ev.content || {};
    const u = ev.state_key;
    const dn =
        typeof c.displayname === "string"
            ? c.displayname.trim().slice(0, 64)
            : "";
    const av =
        typeof c.avatar_url === "string" && c.avatar_url.startsWith("mxc://")
            ? c.avatar_url
            : "";
    const before = displayNames.get(u) + "\n" + avatarMxc.get(u);
    if (dn) displayNames.set(u, dn);
    else displayNames.delete(u);
    if (av) avatarMxc.set(u, av);
    else avatarMxc.delete(u);
    return before !== displayNames.get(u) + "\n" + avatarMxc.get(u);
}
const avatarImg = new Map();
function loadAvatar(mxc) {
    if (avatarImg.has(mxc) || !ZamWidget.hasCapability(CAP_DOWNLOAD)) return;
    avatarImg.set(mxc, null);
    hostRequest("org.matrix.msc4039.download_file", { content_uri: mxc })
        .then((r) => {
            const f = r && r.file;
            if (!f) return;
            const blob = f instanceof Blob ? f : new Blob([f]);
            if (blob.size > 8 * 1024 * 1024) return;
            avatarImg.set(mxc, URL.createObjectURL(blob));
            renderLobby();
            if (view.gid) renderGame();
        })
        .catch(() => {});
}
function avatarEl(userId) {
    const name = nameOf(userId);
    let h = 0;
    for (const ch of String(userId)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const a = el(
        "span",
        { className: "avatar", "aria-hidden": "true" },
        Array.from(name)[0].toUpperCase(),
    );
    a.style.background = "hsl(" + (h % 360) + " 45% 42%)";
    const mxc = avatarMxc.get(userId);
    if (mxc) {
        loadAvatar(mxc);
        const src = avatarImg.get(mxc);
        if (src) {
            const img = el("img", { src, alt: "" });
            img.addEventListener("error", () => img.remove());
            a.appendChild(img);
        }
    }
    return a;
}
function newGameId() {
    return randomHex(8);
}
const me = ZamWidget.userId;

// Raw widget API request, for actions the shared client block does not wrap.
function hostRequest(action, data) {
    return new Promise((resolve, reject) => {
        let origin = null;
        try {
            origin = new URL(
                new URLSearchParams(location.search).get("parentUrl") || "",
            ).origin;
        } catch (_) {}
        if (!origin || origin === "null" || window.parent === window) {
            reject(new Error("no host"));
            return;
        }
        const requestId = "wh-" + newGameId();
        const timer = setTimeout(() => {
            window.removeEventListener("message", onMsg);
            reject(new Error("timeout"));
        }, 30000);
        function onMsg(ev) {
            if (ev.source !== window.parent) return;
            const m = ev.data;
            if (
                !m ||
                m.api !== "fromWidget" ||
                m.requestId !== requestId ||
                !("response" in m)
            )
                return;
            clearTimeout(timer);
            window.removeEventListener("message", onMsg);
            if (m.response && m.response.error)
                reject(new Error(m.response.error.message || "error"));
            else resolve(m.response || {});
        }
        window.addEventListener("message", onMsg);
        window.parent.postMessage(
            {
                api: "fromWidget",
                widgetId: ZamWidget.widgetId,
                requestId,
                action,
                data,
            },
            origin,
        );
    });
}
function seal(text, keyText) {
    const bytes = new TextEncoder().encode(text);
    let hex = "";
    for (let i = 0; hex.length < bytes.length * 2; i++)
        hex += sha256("wyrmhunt-seal:" + keyText + ":" + i);
    let bin = "";
    for (let i = 0; i < bytes.length; i++)
        bin += String.fromCharCode(
            bytes[i] ^ parseInt(hex.substr(i * 2, 2), 16),
        );
    return btoa(bin);
}
function unseal(sealed, keyText) {
    try {
        const bin = atob(sealed);
        let hex = "";
        for (let i = 0; hex.length < bin.length * 2; i++)
            hex += sha256("wyrmhunt-seal:" + keyText + ":" + i);
        let out = "";
        for (let i = 0; i < bin.length; i++)
            out += String.fromCharCode(
                bin.charCodeAt(i) ^ parseInt(hex.substr(i * 2, 2), 16),
            );
        return out; // the seed is ASCII hex
    } catch (_) {
        return null;
    }
}
function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (ch) => "&#" + ch.charCodeAt(0) + ";");
}
function userPill(userId) {
    return (
        '<a href="https://matrix.to/#/' +
        escapeHtml(userId) +
        '">' +
        escapeHtml(nameOf(userId)) +
        "</a>"
    );
}
// Matrix notifies a user named in m.mentions. Events that should not notify anyone say so
// with an empty m.mentions.
function addMention(content, userId, body) {
    if (userId && userId !== me) {
        content["m.mentions"] = { user_ids: [userId] };
        if (body) content.body = body;
    } else content["m.mentions"] = {};
    return content;
}
function flash(text) {
    const st = $("status");
    st.textContent = text;
    st.className = "status warn";
    clearTimeout(flash.timer);
    flash.timer = setTimeout(refresh, 2600);
}

// ---- Room state -----------------------------------------------------------------------
// gid -> { gid, creator, players: [dragon user|null, dwarves user|null], seedHash, sealed,
//          creatorSeed, joinSeed, state (rules state or null), n, last, cancelled, log,
//          buffer (move number -> event), rematchOf, merged, ts }
const games = new Map();
const seenEvents = new Set();
const gameEvents = new Map();
const newEventGame = new Map();
const deleted = new Set();
const mySeeds = new Map(); // gid -> my seed, for games I created

function recordEvent(gid, id, sender, kind) {
    if (!id) return;
    let list = gameEvents.get(gid);
    if (!list) gameEvents.set(gid, (list = []));
    if (!list.some((e) => e.id === id)) list.push({ id, sender, kind });
    if (kind === "new") newEventGame.set(id, gid);
}
function seatOf(g, user) {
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
function pushLog(g, text) {
    g.log = (g.log || []).concat([text]).slice(-8);
}
function describeMove(sender, act, fx) {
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
function ingest(ev, live) {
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
function mergeRematches(prevGid) {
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
function resolveGame(gid) {
    let g = games.get(gid);
    for (let i = 0; g && g.merged && i < 4; i++) g = games.get(g.merged);
    return g || null;
}
function isDone(g) {
    return g.cancelled || (g.state && g.state.winner !== -1);
}
function resultText(g) {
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
function gameStatus(g) {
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

// ---- Lobby ----------------------------------------------------------------------------
function renderLobby() {
    const mine = [];
    const open = [];
    const done = [];
    const list = Array.from(games.values()).sort((a, b) => b.ts - a.ts);
    for (const g of list) {
        if (g.merged) continue;
        const slot = seatOf(g, me);
        if (isDone(g)) {
            if (slot !== -1 && !g.cancelled) done.push(g);
        } else if (slot !== -1) mine.push(g);
        else if (g.players.indexOf(null) !== -1 && g.creator !== me)
            open.push(g);
    }
    fillList($("my-games"), $("my-empty"), mine);
    fillList($("open-games"), $("open-empty"), open);
    fillList($("done-games"), $("done-empty"), done.slice(0, 10));
}
function fillList(ul, empty, items) {
    ul.textContent = "";
    empty.hidden = items.length > 0;
    for (const g of items) {
        const st = gameStatus(g);
        const slot = seatOf(g, me);
        let vs;
        if (slot === -1)
            vs =
                (g.players[0] ? nameOf(g.players[0]) : "Open seat") +
                " vs " +
                (g.players[1] ? nameOf(g.players[1]) : "Open seat");
        else {
            const other = g.players[1 - slot];
            vs =
                (slot === 0 ? "Dragon" : "Dwarves") +
                ", " +
                (other ? "vs " + nameOf(other) : "waiting for an opponent");
        }
        const li = el("li");
        const b = el("button", { type: "button" });
        const face =
            slot === -1 ? g.players[0] || g.players[1] : g.players[1 - slot];
        if (face) b.appendChild(avatarEl(face));
        b.appendChild(el("span", { className: "vs" }, vs));
        b.appendChild(
            el("span", { className: "tag" + (st.go ? " go" : "") }, st.text),
        );
        b.addEventListener("click", () => openGame(g.gid));
        li.appendChild(b);
        ul.appendChild(li);
    }
}
function showLobbyNote(text, isError) {
    const n = $("lobby-note");
    n.textContent = text || "";
    n.hidden = !text;
    n.className = "note" + (isError ? " err" : "");
}

// ---- Game view ------------------------------------------------------------------------
const view = {
    gid: null,
    card: -1,
    all: [], // every play of the selected card
    opt: -1, // option chosen for the selected card
    cands: [], // plays with that option
    picks: [], // rally: dwarves picked so far
    seq: [], // step and march: moves picked so far, [dwarf, q, r]
    cur: -1, // march and step: dwarf picked, waiting for its hex
    place: [null, null, null], // setup: hex of each dwarf (Archer, Warden, Netter), null until placed
    chosen: null, // a complete play, waiting for Play
    alloc: [], // area for each dragon wound point of the chosen play
    hover: -1,
    discard: new Set(),
    blocks: new Set(),
    keyed: -1, // the state move number the discard and block picks belong to
    busy: false,
    resignArmed: false,
    deleteArmed: false,
};
function curGame() {
    return view.gid ? games.get(view.gid) : null;
}
function clearSel() {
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
function seenKey(gid) {
    return "wyrmhunt.seen." + gid;
}
function openGame(gid) {
    const g = resolveGame(gid);
    if (!g) return;
    view.gid = g.gid;
    music("game");
    view.endFor = null;
    hideEnding();
    if (board3d) board3d.resetEnding();
    clearSel();
    view.resignArmed = false;
    view.deleteArmed = false;
    view.hover = -1;
    view.place = [null, null, null];
    $("lobby").hidden = true;
    $("game").hidden = false;
    if (board3d) board3d.setActive(true);
    resize();
    storeSet(seenKey(g.gid), String(g.n));
    // A seat already held by this player (a rematch) is joined by this device, so the game can start.
    if (!g.state && seatOf(g, me) !== -1 && g.creator !== me && !g.joinSent) {
        g.joinSent = true;
        joinGame(g).catch(() => {});
    }
    refresh();
}
function closeGame() {
    Sfx.cancel();
    view.gid = null;
    music("menu");
    clearSel();
    $("game").hidden = true;
    $("lobby").hidden = false;
    if (board3d) board3d.setActive(false);
    renderLobby();
}
function refresh() {
    renderGame();
    draw();
}
function statusText(g) {
    const slot = seatOf(g, me);
    const st = g.state;
    if (g.cancelled) return ["This game was cancelled.", ""];
    if (!st)
        return [
            slot === -1
                ? "This game needs a second player."
                : "Waiting for the other player to join.",
            "",
        ];
    if (st.winner !== -1) return [resultText(g), "mine"];
    if (st.phase === "hands")
        return actorOf(st) === slot
            ? ["Keep your starting hand?", "mine"]
            : ["The dragon is looking at its starting hand.", ""];
    if (st.phase === "setup")
        return actorOf(st) === slot
            ? [
                  "Place your dwarves.",
                  "mine",
              ]
            : ["Waiting for the dwarves to take position.", ""];
    const actor = actorOf(st);
    if (st.pending)
        return actor === slot
            ? ["Choose which hits to block.", "mine"]
            : [
                  "Waiting for " +
                      nameOf(g.players[actor]) +
                      " to answer the attack.",
                  "",
              ];
    if (st.needDiscard)
        return actor === slot
            ? ["Your hand is over six: discard down to six.", "mine"]
            : [nameOf(g.players[actor]) + " is discarding.", ""];
    if (actor === slot) return ["Your move.", "mine"];
    return [nameOf(g.players[actor]) + " to move.", ""];
}
/** One line under the status telling the player what they can do now. */
function hintText(g) {
    const st = g.state;
    const slot = seatOf(g, me);
    if (!st || st.winner !== -1 || slot === -1) return "";
    const actor = actorOf(st);
    if (actor !== slot) return g.local ? "The computer is thinking." : "";
    if (st.phase === "hands") return "You may exchange your whole hand for four new cards, once.";
    if (st.phase === "setup") {
        const next = view.place.indexOf(null);
        return next === -1
            ? "All placed. Confirm, or tap a dwarf to pick it up."
            : "Tap a glowing hex for the " + DWARVES[next].name + ".";
    }
    if (st.pending) return "Tap the hits to block, then confirm.";
    if (st.needDiscard) return "Tap " + st.needDiscard + " card(s) to throw away.";
    if (view.card < 0) {
        if (slot === 0 && st.dragon.netted) return "You are netted. Break free, or play a card.";
        return "Play a card, or tap your deck to draw two.";
    }
    if (view.chosen) return "Press Play to confirm.";
    const k = view.cands.length ? view.cands[0].k : "";
    if (!k) return "Pick one of the card's options.";
    const T = targetsNow(st);
    if (T.dwarves.size && !T.hexes.size) return k === "bite" ? "Tap the dwarf to bite." : k === "strike" || k === "crossbow" || k === "rally" ? "Tap the dragon, or a glowing dwarf to choose who strikes." : "Tap a glowing dwarf.";
    if (k === "fire") return "Tap a glowing hex to breathe fire that way.";
    if ((k === "step" || k === "march") && view.cur === -1) return "Tap a dwarf to move.";
    return "Tap a glowing hex.";
}
function renderGame() {
    const g = curGame();
    if (!g) return;
    const st = g.state;
    const slot = seatOf(g, me);
    const box = $("players");
    box.textContent = "";
    for (const s of [0, 1]) {
        const u = g.players[s];
        const active = st && st.winner === -1 && actorOf(st) === s;
        const p = el("div", { className: "player side" + s + (active ? " active" : "") });
        p.appendChild(icon(s === 0 ? "dragon" : "dwarf", "side-icon"));
        p.appendChild(el("span", { className: "name" }, u ? (s === slot ? "You" : nameOf(u)) : "Open seat"));
        if (st) p.appendChild(el("span", { className: "cards" }, st.hands[s].length + " cards"));
        box.appendChild(p);
    }
    const [text, cls] = statusText(g);
    $("status").textContent = text;
    $("status").className = "status" + (cls ? " " + cls : "");
    $("hint").textContent = hintText(g);

    const finished = isDone(g);
    renderEnding(g);
    renderMat(st);
    renderTimer(st);
    renderHand(g);
    renderActions(g);
    renderPanel(g);

    const joinable = !finished && slot === -1 && g.players.indexOf(null) !== -1 && g.creator !== me && !st;
    $("join").hidden = !joinable;
    $("rematch").hidden = !(finished && slot !== -1 && g.players[0] && g.players[1] && !g.cancelled);
    $("resign").hidden = finished || slot === -1;
    $("resign").classList.toggle("armed", view.resignArmed);
    $("resign").title = view.resignArmed ? "Tap again to resign" : g.players[1] ? "Resign" : "Cancel";
    $("delete").hidden = slot === -1 || (!g.local && !ZamWidget.hasCapability(CAP_REDACT));
    $("delete").classList.toggle("armed", view.deleteArmed);
    $("delete").title = view.deleteArmed ? "Tap again to delete" : "Delete this game";
    $("play").hidden = !view.chosen || finished;
    $("cancel-plan").hidden = view.card < 0 || finished;
    $("after").hidden = $("join").hidden && $("rematch").hidden && $("play").hidden && $("cancel-plan").hidden;
    $("log").textContent = "";
    for (const line of (g.log || []).slice(-3)) $("log").appendChild(el("li", {}, line));
}
/**
 * The hunt timer: the dwarves' cards left in deck and hand. When it reaches zero the
 * dragon wins, so every drop sends a burst of embers off the end of the bar.
 */
const DWARF_DECK_SIZE = cardIds(SIDE_DWARVES).length;
let timerLeft = -1;
function renderTimer(st) {
    const bar = $("hunt-timer");
    bar.hidden = !st;
    if (!st) return;
    const total = DWARF_DECK_SIZE;
    const left = st.decks[SIDE_DWARVES].length + st.hands[SIDE_DWARVES].length;
    const share = left / total;
    $("timer-fill").style.width = share * 100 + "%";
    $("timer-count").textContent = String(left);
    bar.classList.toggle("low", share <= 0.25);
    if (timerLeft > left) {
        timerSparks(share, Math.min(24, 6 + (timerLeft - left) * 4));
        sound("spend", { v: 0.45 });
    }
    timerLeft = left;
}
function timerSparks(share, count) {
    const box = $("timer-sparks");
    for (let i = 0; i < count; i++) {
        const s = el("span", { className: "spark" });
        s.style.left = share * 100 + "%";
        s.style.setProperty("--dx", (Math.random() * 90 - 20).toFixed(0) + "px");
        s.style.setProperty("--dy", (-Math.random() * 46 - 8).toFixed(0) + "px");
        s.style.animationDelay = (Math.random() * 0.12).toFixed(2) + "s";
        box.appendChild(s);
        setTimeout(() => s.remove(), 1100);
    }
    const bar = $("hunt-timer");
    bar.classList.remove("hit");
    void bar.offsetWidth; // restarts the shake
    bar.classList.add("hit");
}
/**
 * A row of round wound spaces, like the ones on the original player mats. Each wound is a
 * blood token; tokens added since the last render grow in and stamp down, so it is clear
 * what was just hit.
 */
const woundsSeen = new Map(); // row key -> wounds shown last time
function woundSlots(key, wounds, total) {
    const row = el("span", { className: "slots" });
    const before = woundsSeen.has(key) ? woundsSeen.get(key) : wounds;
    woundsSeen.set(key, wounds);
    for (let i = 0; i < total; i++) {
        const slot = el("span", { className: "slot" });
        slot.appendChild(icon("drop"));
        if (i < wounds) {
            const token = el("span", { className: "token" + (i >= before ? " new" : "") });
            token.appendChild(icon("drop"));
            if (i >= before) {
                const delay = (i - before) * 120;
                token.style.animationDelay = delay + "ms";
                // the token lands about halfway through its animation
                setTimeout(() => sound("stamp", { v: 0.9, gap: 0 }), delay + 300);
            }
            slot.appendChild(token);
        }
        row.appendChild(slot);
    }
    return row;
}
const AREA_ICON = ["armor", "flight", "fire", "move"];
function renderMat(st) {
    const mat = $("mat");
    mat.textContent = "";
    const head = el("h3", {});
    head.append(icon("dragon"), "Dragon", el("span", { className: "big", title: "Wounds left" }, String(st ? WOUNDS - totalWounds(st) : WOUNDS)));
    mat.appendChild(head);
    AREAS.forEach((A, a) => {
        const w = st ? st.dragon.w[a] : 0;
        const row = el("div", { className: "hud-row" + (w >= A.cap ? " lost" : ""), title: A.name + ": " + w + " of " + A.cap + " wounds" });
        row.append(icon(AREA_ICON[a]), el("span", { className: "label" }, A.name), woundSlots(view.gid + ":a" + a, w, A.cap), el("span", { className: "count" }, w + "/" + A.cap));
        mat.appendChild(row);
    });
    if (st && st.dragon.netted) mat.appendChild(el("div", { className: "hud-row" }, "Netted"));
    const dw = $("dwarves");
    dw.textContent = "";
    const dhead = el("h3", {});
    dhead.append(icon("dwarf"), "Dwarves");
    if (st && st.furyUsed) dhead.appendChild(el("span", { className: "big", title: "Fury used" }, "\u26A1"));
    dw.appendChild(dhead);
    DWARVES.forEach((info, i) => {
        const d = st ? st.dwarves[i] : { hp: info.hp, alive: true };
        const row = el("div", { className: "hud-row" + (d.alive ? "" : " down"), title: info.name + ": " + d.hp + " of " + info.hp + " health" });
        const medal = el("span", { className: "medal" }, DWARF_LETTER[i]);
        medal.style.setProperty("--dwarf", DWARF_COLOUR[i]);
        row.append(medal, el("span", { className: "label" }, info.name), woundSlots(view.gid + ":d" + i, info.hp - d.hp, info.hp), el("span", { className: "count", title: "Health left" }, d.hp + "/" + info.hp));
        dw.appendChild(row);
    });
}
/** A card in the hand: cost orb, picture, option names, and the option values as coins. */
function cardEl(id, { sel, dim, discard }) {
    const card = CARDS[id];
    const reaction = card.opts.every((o) => o.k === "guard" || o.k === "shield");
    const btn = el("button", {
        type: "button",
        className: "card side" + card.side + (card.opts.length > 1 ? " two" : "") + (sel ? " sel" : "") + (dim ? " dim" : "") + (discard ? " discard" : ""),
        "aria-pressed": sel ? "true" : "false",
        "data-id": String(id),
        title: card.opts.map(optName).join(" or ") + (reaction ? " (reaction, no action)" : " (one action)"),
    });
    // every card costs one action, so only the free reactions are marked
    if (reaction) btn.appendChild(el("span", { className: "badge" }, "Reaction"));
    // like the original cards: one picture, with a medallion per option (icon and value)
    const art = el("span", { className: "art" });
    art.appendChild(cardArt(card.opts[0].k));
    btn.appendChild(art);
    const medals = el("span", { className: "opt-medals" });
    for (const o of card.opts) {
        const m = el("span", { className: "opt-medal" });
        m.appendChild(icon(o.k));
        if (o.n) m.appendChild(el("b", {}, String(o.n)));
        medals.appendChild(m);
    }
    btn.appendChild(medals);
    const names = el("span", { className: "names" });
    card.opts.forEach((o, oi) => {
        if (oi) names.appendChild(el("small", {}, "or"));
        names.appendChild(el("span", {}, KIND_NAME[o.k]));
    });
    btn.appendChild(names);
    btn.addEventListener("click", () => cardClick(id));
    return btn;
}
/** The picture for an option: a rendered scene once the board has made one, else its icon. */
function cardArt(kind) {
    const url = board3d && board3d.cardArt ? board3d.cardArt(kind) : null;
    if (!url) return icon(kind);
    return el("img", { src: url, alt: "" });
}
// The hand keeps one element per card, so cards can glide between places: a drawn card
// flies in from the deck, and the others ease aside to make room for it.
const handCards = new Map(); // card id -> its element
let handGame = null;
let handHover = -1;
function renderHand(g) {
    const hand = $("hand");
    const st = g.state;
    const slot = seatOf(g, me);
    if (handGame !== g.gid) {
        handGame = g.gid;
        handCards.clear();
        hand.textContent = "";
    }
    const note = hand.querySelector(".empty");
    if (note) note.remove();
    if (!st || slot === -1) {
        hand.appendChild(el("p", { className: "empty" }, slot === -1 ? "Watching: hands are only shown to their players." : "Hands are dealt once both players have joined."));
        return;
    }
    const ids = st.hands[slot];
    for (const [id, node] of handCards) {
        if (ids.includes(id)) continue;
        node.remove();
        handCards.delete(id);
    }
    const discarding = st.needDiscard && st.turn === slot && actorOf(st) === slot;
    const myTurn = st.winner === -1 && actorOf(st) === slot && !st.pending && !discarding && st.phase === "play";
    const artReady = board3d && board3d.artDone ? "1" : "0";
    for (const id of ids) {
        const flags = {
            sel: view.card === id,
            discard: discarding && view.discard.has(id),
            dim: myTurn && playOptions(st, slot, id).length === 0,
        };
        const old = handCards.get(id);
        if (old && old.dataset.art === artReady) {
            old.classList.toggle("sel", flags.sel);
            old.classList.toggle("discard", flags.discard);
            old.classList.toggle("dim", flags.dim);
            old.setAttribute("aria-pressed", flags.sel ? "true" : "false");
            optionPop(old, id);
            markLostOptions(old, id, st);
            hand.appendChild(old); // keeps the hand order
            continue;
        }
        const node = cardEl(id, flags);
        node.dataset.art = artReady;
        node.addEventListener("pointerenter", () => {
            layoutHand(id);
            sound("hover", { v: 0.25, gap: 60 });
        });
        node.addEventListener("pointerleave", () => layoutHand(-1));
        if (old) node.style.transform = old.style.transform;
        else {
            node.style.transform = deckTransform();
            node.classList.add("arriving");
            setTimeout(() => node.classList.remove("arriving"), 900);
        }
        if (old) old.replaceWith(node);
        hand.appendChild(node);
        handCards.set(id, node);
        optionPop(node, id);
        markLostOptions(node, id, st);
    }
    if (!ids.length) hand.appendChild(el("p", { className: "empty" }, "No cards in hand."));
    void hand.offsetWidth; // new cards start at the deck before they move
    layoutHand(handHover);
}
/** The dwarf an option needs alive: Crossbow needs the Archer, Net the Netter. */
const OPTION_DWARF = { crossbow: 0, net: 2 };
/** Crosses out the options on a card that can no longer be used because their dwarf is dead. */
function markLostOptions(node, id, st) {
    const medals = node.querySelectorAll(".opt-medal");
    const names = node.querySelectorAll(".names > span");
    CARDS[id].opts.forEach((o, oi) => {
        const needs = OPTION_DWARF[o.k];
        const lost = needs !== undefined && !st.dwarves[needs].alive;
        medals[oi].classList.toggle("lost", lost);
        names[oi].classList.toggle("lost", lost);
        if (lost) medals[oi].title = DWARVES[needs].name + " is dead";
    });
}
/**
 * When the selected card has two usable options, they pop up above the card as round
 * buttons. They sit inside the card, so they follow its tilt on the arc.
 */
function optionPop(node, id) {
    const old = node.querySelector(".opt-pop");
    if (old) old.remove();
    if (view.card !== id || view.opt !== -1) return;
    const opts = [];
    for (const o of view.all) if (!opts.includes(o.opt)) opts.push(o.opt);
    if (opts.length < 2) return;
    const pop = el("span", { className: "opt-pop" });
    opts.forEach((oi, n) => {
        const o = CARDS[id].opts[oi];
        const b = el("button", { type: "button", className: "opt-choice", title: optName(o) });
        b.style.animationDelay = n * 60 + "ms";
        b.append(icon(o.k), el("span", { className: "opt-label" }, optName(o)));
        b.addEventListener("pointerenter", () => sound("tick", { v: 0.6 }));
        b.addEventListener("click", (e) => {
            e.stopPropagation();
            sound("lock", { v: 0.7, rate: 1.15 });
            setOpt(oi);
        });
        pop.appendChild(b);
    });
    node.appendChild(pop);
    sound("pop", { v: 0.7, gap: 200 });
}
/** Where the deck is, as a card transform in the hand's coordinates. */
function deckTransform() {
    const hand = $("hand").getBoundingClientRect();
    const deck = $("deck").getBoundingClientRect();
    if (!deck.width) return "translate(0, 120%)";
    const cardH = hand.height;
    const dx = deck.left + deck.width / 2 - (hand.left + hand.width / 2);
    const dy = deck.top + deck.height / 2 - (hand.bottom - cardH / 2);
    return `translate(${dx}px, ${dy}px) rotate(12deg) scale(0.8)`;
}
/**
 * Lays the cards out side by side on a shallow arc. The hovered card rises outward from the
 * arc's centre and pushes its neighbours aside; the CSS transition eases every move.
 * On a phone, a hand that does not fit turns into a wheel instead (see layoutWheel).
 */
function layoutHand(hoverId) {
    handHover = hoverId;
    const hand = $("hand");
    const cards = Array.from(hand.querySelectorAll(".card"));
    const n = cards.length;
    if (!n) return;
    const w = cards[0].offsetWidth;
    if (wheelMode(hand, w, n)) return layoutWheel(cards, w, hand.clientWidth);
    wheel.offset = 0;
    const step = n > 1 ? Math.min(w * 1.1, (hand.clientWidth - w) / (n - 1)) : 0;
    const radius = w * 32; // a shallow arc keeps the outer cards on screen
    const hi = cards.findIndex((c) => Number(c.dataset.id) === hoverId);
    cards.forEach((c, i) => {
        let x = (i - (n - 1) / 2) * step;
        if (hi !== -1 && i !== hi) x += (Math.sign(i - hi) * w * 0.2) / Math.abs(i - hi);
        const angle = x / radius;
        const y = radius * (1 - Math.cos(angle));
        let lift = i === hi ? w * 0.16 : 0;
        if (c.classList.contains("sel")) lift = Math.max(lift, w * 0.2);
        if (c.classList.contains("discard")) lift = Math.max(lift, w * 0.12);
        const tx = x + Math.sin(angle) * lift;
        const ty = y - Math.cos(angle) * lift;
        c.style.transform = `translate(${tx}px, ${ty}px) rotate(${angle}rad)`;
        c.style.zIndex = String(i === hi ? 50 : i + 1);
        c.style.opacity = "";
    });
}
window.addEventListener("resize", () => layoutHand(handHover));

// ---- Phone hand wheel -----------------------------------------------------------------
// On a narrow screen the cards sit on a wheel: about three and a half show at a time, and a
// sideways swipe turns the wheel. `offset` is the index of the leftmost card in view.
const wheel = { offset: 0, drag: null, dragged: false };
const WHEEL_STEP = 1.04; // card widths between card centres

/** Whether the hand should be a wheel: on a phone, when the cards do not fit side by side. */
function wheelMode(hand, w, n) {
    return window.matchMedia("(max-width: 640px)").matches && n * w * WHEEL_STEP > hand.clientWidth;
}
/** How many cards fit in view (with room for the tilt of the outer ones), and the furthest the wheel can turn. */
function wheelRange(handWidth, w, n) {
    const visible = (handWidth - w * 0.4) / (w * WHEEL_STEP);
    return { visible, max: Math.max(0, n - visible) };
}
function layoutWheel(cards, w, handWidth) {
    const n = cards.length;
    const step = w * WHEEL_STEP;
    const { visible, max } = wheelRange(handWidth, w, n);
    // past either end the wheel gives a little, then springs back on release
    const offset = Math.min(max + 0.3, Math.max(-0.3, wheel.offset));
    const centre = offset + (visible - 1) / 2;
    const radius = w * 5; // a tight arc: the cards turn away towards the edges, like on a wheel
    cards.forEach((c, i) => {
        const x = (i - centre) * step;
        const angle = x / radius;
        let lift = 0;
        if (c.classList.contains("sel")) lift = w * 0.2;
        if (c.classList.contains("discard")) lift = w * 0.12;
        const tx = radius * Math.sin(angle);
        const ty = radius * (1 - Math.cos(angle)) - lift;
        // cards beyond the edges fade out
        const outside = Math.max(0, Math.abs(x) - (handWidth - w) / 2) / w;
        c.style.transform = `translate(${tx}px, ${ty}px) rotate(${angle}rad)`;
        c.style.opacity = String(Math.max(0, 1 - outside * 1.6));
        c.style.zIndex = String(c.classList.contains("sel") ? 50 : 20 - Math.round(Math.abs(x) / w));
    });
}
/** A swipe across the hand turns the wheel; on release it settles on a whole card. */
function setupWheelSwipe() {
    const hand = $("hand");
    hand.addEventListener("pointerdown", (e) => {
        const first = hand.querySelector(".card");
        if (!first || !wheelMode(hand, first.offsetWidth, hand.querySelectorAll(".card").length)) return;
        wheel.drag = { x: e.clientX, offset: wheel.offset, step: first.offsetWidth * WHEEL_STEP };
        wheel.dragged = false;
    });
    window.addEventListener("pointermove", (e) => {
        const d = wheel.drag;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!wheel.dragged && Math.abs(dx) < 8) return;
        wheel.dragged = true;
        hand.classList.add("turning");
        wheel.offset = d.offset - dx / d.step;
        layoutHand(-1);
    });
    window.addEventListener("pointerup", () => {
        if (!wheel.drag) return;
        wheel.drag = null;
        hand.classList.remove("turning");
        const cards = hand.querySelectorAll(".card");
        const { max } = wheelRange(hand.clientWidth, cards[0].offsetWidth, cards.length);
        wheel.offset = Math.min(max, Math.max(0, Math.round(wheel.offset)));
        layoutHand(-1);
    });
    // a swipe is not a tap: the card under the finger stays unpicked
    hand.addEventListener(
        "click",
        (e) => {
            if (!wheel.dragged) return;
            wheel.dragged = false;
            e.stopPropagation();
        },
        true,
    );
}
setupWheelSwipe();
/** The action orbs, the deck, and the actions that are not cards (break free, fury). */
function renderActions(g) {
    const st = g.state;
    const slot = seatOf(g, me);
    const orbs = $("orbs");
    const bar = $("actions");
    const deck = $("deck");
    const free = $("break-free");
    free.hidden = true;
    orbs.textContent = "";
    bar.textContent = "";
    deck.textContent = "";
    const playing = st && st.winner === -1 && st.phase === "play";
    if (playing) {
        const left = st.pending || st.needDiscard ? 0 : st.actionsMax - st.actionsUsed;
        for (let i = 0; i < st.actionsMax; i++) orbs.appendChild(el("i", { className: "orb" + (i < left ? " on" : "") }));
        orbs.className = "orbs" + (actorOf(st) === slot ? "" : " theirs");
        orbs.appendChild(el("span", { className: "label" }, st.turn === slot ? "Your actions" : SIDE_NAME[st.turn] + "'s actions"));
    }
    const mine = slot !== -1 && playing && actorOf(st) === slot && !st.pending && !st.needDiscard;
    if (slot !== -1 && st) {
        const canDraw = mine && st.decks[slot].length > 0 && st.actionsUsed < st.actionsMax;
        deck.disabled = !canDraw;
        deck.classList.toggle("ready", canDraw);
        deck.append(icon("deck"), el("span", { className: "count" }, String(st.decks[slot].length)));
        deck.hidden = false;
    } else deck.hidden = true;
    if (!mine) return;
    // breaking free sits in the middle above the hand, in the same tray as Cancel and Play
    free.hidden = !(slot === 0 && st.dragon.netted && st.actionsUsed === 0 && st.actionsMax === 2);
    if (slot === 1 && canFury(st)) {
        const b = el("button", { type: "button", className: "btn" });
        b.append(el("span", { className: "cost" }, "+1"), icon("fury"), "Fury");
        b.title = "The Warden loses 1 health; the dwarves get a third action";
        b.addEventListener("click", () => sendAct({ t: "fury" }));
        bar.appendChild(b);
    }
}
function renderPanel(g) {
    const panel = $("panel");
    const st = g.state;
    const slot = seatOf(g, me);
    panel.textContent = "";
    panel.hidden = true;
    panel.classList.remove("bare");
    if (!st || st.winner !== -1) return;
    if (st.phase === "hands") {
        if (actorOf(st) !== slot) return;
        panel.hidden = false;
        panel.appendChild(el("p", { className: "note" }, "Advanced rule: before play begins, each side may exchange its whole starting hand once."));
        const row = el("div", { className: "row" });
        const keep = el("button", { type: "button", className: "btn primary" }, "Keep hand");
        keep.addEventListener("click", () => sendAct({ t: "keep" }));
        row.append(keep, redrawButton());
        panel.appendChild(row);
        return;
    }
    if (st.phase === "setup") {
        // the hint line says what to do; the panel only holds the buttons, floating above the hand
        if (actorOf(st) !== slot) return;
        const placed = view.place.indexOf(null) === -1;
        const canRedraw = !st.redrawn[slot];
        if (!placed && !canRedraw) return;
        panel.hidden = false;
        panel.classList.add("bare");
        const row = el("div", { className: "row" });
        if (canRedraw) row.appendChild(redrawButton());
        if (placed) {
            const ok = el("button", { type: "button", className: "btn primary" }, "Confirm placement");
            ok.addEventListener("click", () => sendAct({ t: "place", pos: view.place.map((p) => p.slice()) }));
            row.appendChild(ok);
        }
        panel.appendChild(row);
        return;
    }
    if (view.keyed !== st.n) {
        view.keyed = st.n;
        view.blocks = new Set();
        view.discard = new Set();
    }
    const actor = actorOf(st);
    if (st.pending) {
        panel.hidden = false;
        const P = st.pending;
        if (actor !== slot) {
            panel.appendChild(
                el(
                    "p",
                    { className: "note" },
                    "Waiting for " +
                        nameOf(g.players[actor]) +
                        " to decide on blocks.",
                ),
            );
            return;
        }
        const kind = defenceKind(slot);
        const avail = st.hands[slot].filter((id) =>
            hasDefence(id, slot),
        ).length;
        panel.appendChild(
            el(
                "p",
                { className: "note" },
                "Incoming attack. Block hits with your " +
                    (slot === 1 ? "Shields" : "Guards") +
                    " (" +
                    avail +
                    " available, one per hit).",
            ),
        );
        const row = el("div", { className: "row" });
        P.hits.forEach((h, i) => {
            const on = view.blocks.has(i);
            const who = h.target === -1 ? "dragon" : DWARVES[h.target].name;
            const b = el(
                "button",
                {
                    type: "button",
                    className: "btn",
                    "aria-pressed": on ? "true" : "false",
                },
                (on ? "Blocking" : "Block") +
                    " hit " +
                    (i + 1) +
                    ": " +
                    who +
                    " takes " +
                    h.dmg,
            );
            b.disabled = !on && view.blocks.size >= avail;
            b.addEventListener("click", () => {
                if (on) view.blocks.delete(i);
                else view.blocks.add(i);
                refresh();
            });
            row.appendChild(b);
        });
        panel.appendChild(row);
        const ok = el(
            "button",
            { type: "button", className: "btn primary" },
            view.blocks.size ? "Confirm blocks" : "Take the hits",
        );
        ok.addEventListener("click", () =>
            sendAct({
                t: "respond",
                block: Array.from(view.blocks).sort((a, b) => a - b),
            }),
        );
        panel.appendChild(ok);
        void kind;
        return;
    }
    if (st.needDiscard && actor === slot) {
        panel.hidden = false;
        panel.appendChild(el("p", { className: "note" }, "Hand's full. Select cards to discard:"));
        panel.appendChild(el("p", { className: "discard-count" }, view.discard.size + "/" + st.needDiscard));
        const ok = el(
            "button",
            { type: "button", className: "btn primary" },
            "Discard",
        );
        ok.disabled = view.discard.size !== st.needDiscard;
        ok.addEventListener("click", () =>
            sendAct({ t: "discard", cards: Array.from(view.discard) }),
        );
        panel.appendChild(ok);
        return;
    }
    if (view.card >= 0 && actor === slot) {
        // a card with two usable options shows them above the card itself (see optionPop)
        if (view.chosen) {
            const plan = woundPlan(st, view.chosen);
            if (plan && plan.choose) {
                panel.hidden = false;
                panel.appendChild(
                    el(
                        "p",
                        { className: "note" },
                        "Dwarves choose where the wounds past armour go:",
                    ),
                );
                for (let k = plan.armorLeft; k < plan.total; k++) {
                    const row = el("div", { className: "row" });
                    row.appendChild(
                        el(
                            "span",
                            { className: "note" },
                            "Wound " + (k - plan.armorLeft + 1) + ":",
                        ),
                    );
                    const sel = el("select", {
                        className: "btn",
                        "aria-label": "Wound " + (k + 1) + " area",
                    });
                    for (let a = 1; a <= 3; a++) {
                        const o = el(
                            "option",
                            { value: String(a) },
                            AREAS[a].name +
                                (st.dragon.w[a] >= AREAS[a].cap
                                    ? " (full)"
                                    : ""),
                        );
                        if (st.dragon.w[a] >= AREAS[a].cap) o.disabled = true;
                        if (view.alloc[k] === a) o.selected = true;
                        sel.appendChild(o);
                    }
                    sel.addEventListener("change", () => {
                        view.alloc[k] = Number(sel.value);
                    });
                    row.appendChild(sel);
                    panel.appendChild(row);
                }
            }
        }
    }
}
/** The button for the advanced rule: four new cards for the whole starting hand. */
function redrawButton() {
    const b = el("button", { type: "button", className: "btn" }, "New hand");
    b.title = "Shuffle your hand back into the deck and draw four new cards (once)";
    b.addEventListener("click", () => sendAct({ t: "redraw" }));
    return b;
}

// ---- Card and board choices -----------------------------------------------------------
function needsTarget(o) {
    return (
        o.to !== undefined ||
        o.target !== undefined ||
        o.dir !== undefined ||
        o.moves !== undefined ||
        o.dwarves !== undefined
    );
}
function cardClick(id) {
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
function setOpt(oi) {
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
    view.alloc = plan ? Array(plan.total).fill(1) : [];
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
function targetsNow(st) {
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
function boardPick(clientX, clientY) {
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
    flash(k === "rally" ? "Tap the dwarves who should strike." : "Tap the dwarf who should strike.");
}
function sendChosen() {
    const g = curGame();
    if (!g || !view.chosen) return;
    sendAct(wireAct(view.chosen, view.alloc));
}

// ---- Sending moves --------------------------------------------------------------------
function sendGameEvent(content) {
    return ZamWidget.sendEvent(EVENT_TYPE, content);
}
async function sendAct(act) {
    const g = curGame();
    if (!g || !g.state || view.busy) return;
    const slot = seatOf(g, me);
    const st = g.state;
    if (actorOf(st) !== slot) {
        flash("It is not your turn.");
        return;
    }
    sound(act.t === "draw" ? "draw" : "lock", { v: act.t === "draw" ? 0.8 : 0.9 });
    if (g.local) {
        if (!applyLocal(g, me, act)) flash("That move is not legal.");
        clearSel();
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
    clearSel();
    view.busy = true;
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
        view.busy = false;
        refresh();
    }
}
async function newGame(opponent, rematchOf, side) {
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
async function joinGame(g) {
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
function revealDue() {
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

// ---- Practice against the computer ----------------------------------------------------
// A practice game lives only in this widget: no room events. The computer plays the other
// side with a greedy one-move lookahead and some randomness, so it is easy to beat.
const BOT = "@computer:practice";
const BOT_DELAY_MS = 1100;
displayNames.set(BOT, "Computer");

function newPractice(side, level) {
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
function applyLocal(g, who, act) {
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
function botSoon(g) {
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

// ---- Sound ----------------------------------------------------------------------------
Sfx.define({
    fire(o) {
        Sfx.noise({
            f: 520,
            f2: 160,
            ft: "lowpass",
            q: 0.7,
            d: 0.35,
            a: 0.02,
            v: 0.2 * o.v,
        });
        Sfx.tone({ f: 180, f2: 90, type: "sawtooth", d: 0.3, v: 0.05 * o.v });
    },
    net(o) {
        Sfx.noise({ f: 2000, f2: 900, q: 3, d: 0.3, a: 0.01, v: 0.14 * o.v });
    },
    strike(o) {
        Sfx.tone({ f: 260, f2: 140, type: "triangle", d: 0.1, v: 0.25 * o.v });
        Sfx.noise({ f: 2200, q: 2, d: 0.05, v: 0.1 * o.v });
    },
});
function playFx(fx, winner) {
    const seen = new Set();
    for (const f of fx || []) {
        const name = FX_SOUND[f.t];
        if (name && !seen.has(name)) {
            seen.add(name);
            Sfx.play(name);
        }
    }
    if (winner !== undefined && winner !== null && winner !== -1) {
        const mine = seatOf(curGame() || { players: [] }, me);
        Sfx.later(250, mine === -1 || winner === mine ? "win" : "lose");
    }
    const g = curGame();
    const reason = g && g.state ? g.state.reason : undefined;
    const turn = (fx || []).find((f) => f.t === "turn");
    if (turn && g && (winner === undefined || winner === null || winner === -1)) turnSplash(g, turn.side);
    if (winner !== undefined && winner !== null && winner !== -1) endingAt = performance.now() + ENDING_DELAY;
    if (board3d) board3d.play(fx, winner === -1 ? undefined : winner, reason);
}

/** A banner across the middle when the turn passes, so nobody misses whose move it is. */
let splashTimer = 0;
function turnSplash(g, side) {
    const slot = seatOf(g, me);
    const box = $("turn-splash");
    const mine = side === slot;
    box.textContent = mine ? "Your turn" : side === 0 ? "The dragon's turn" : "The dwarves' turn";
    box.className = "turn-splash" + (mine ? " mine" : "");
    void box.offsetWidth; // restarts the animation
    box.classList.add("show");
    clearTimeout(splashTimer);
    splashTimer = setTimeout(() => box.classList.remove("show"), 1500);
    if (mine) sound("lock", { v: 0.5, rate: 0.8 });
}

// ---- Ending ---------------------------------------------------------------------------
// When a game ends, the board plays its closing scene while the picture fades to grey;
// then the result grows in from the middle with a burst of embers, and the next steps below.
const ENDING_DELAY = 3200; // ms between the winning move and the result
let endingAt = 0;
let endingTimer = 0;
function renderEnding(g) {
    const finished = isDone(g);
    $("game").classList.toggle("ended", finished && !g.cancelled);
    if (!finished || g.cancelled) {
        hideEnding();
        return;
    }
    if (view.endFor === g.gid) return;
    view.endFor = g.gid;
    endingTimer = setTimeout(() => showEnding(g), Math.max(0, endingAt - performance.now()));
}
function showEnding(g) {
    if (view.gid !== g.gid) return;
    const slot = seatOf(g, me);
    const st = g.state;
    const won = slot !== -1 && st.winner === slot;
    const box = $("ending");
    box.classList.toggle("won", slot === -1 || won);
    $("ending-title").textContent = slot === -1 ? (st.winner === SIDE_DWARVES ? "Dwarves win" : "Dragon wins") : won ? "Victory" : "Defeat";
    $("ending-sub").textContent = endingReason(g);
    $("ending-again").hidden = $("rematch").hidden;
    const burst = $("ending-burst");
    burst.textContent = "";
    for (let i = 0; i < 46; i++) {
        const s = el("span", { className: "ember" });
        const a = Math.random() * Math.PI * 2;
        const r = 120 + Math.random() * 260;
        s.style.setProperty("--x", (Math.cos(a) * r).toFixed(0) + "px");
        s.style.setProperty("--y", (Math.sin(a) * r * 0.55 - 40).toFixed(0) + "px");
        s.style.animationDelay = (Math.random() * 0.5).toFixed(2) + "s";
        burst.appendChild(s);
    }
    box.hidden = false;
}
function hideEnding() {
    clearTimeout(endingTimer);
    $("ending").hidden = true;
}
/** One line on how the game ended, in the players' terms. */
function endingReason(g) {
    const st = g.state;
    if (g.resignedBy !== -1 && g.resignedBy !== undefined) return nameOf(g.players[g.resignedBy]) + " resigned.";
    if (st.winner === SIDE_DWARVES) return "The dwarves brought the dragon down.";
    if (st.reason === "time") return "The dwarves spent every card; the dragon manages to get away.";
    return "No dwarf is left standing.";
}
$("ending-again").addEventListener("click", () => $("rematch").click());
$("ending-exit").addEventListener("click", closeGame);
$("ending-view").addEventListener("click", () => {
    $("ending").hidden = true;
    $("game").classList.remove("ended");
});

// ---- Board ----------------------------------------------------------------------------
// The 3D board (board3d.js) is ready once its models are loaded; until then draw() does nothing.
let board3d = null;
let board3dGame = null;
function startBoard() {
    const dwarves = DWARVES.map((d, i) => ({
        name: d.name,
        letter: DWARF_LETTER[i],
        colour: DWARF_COLOUR[i],
    }));
    // the card pictures finish baking after the board appears; redraw the hand with them
    const onArt = () => {
        if (view.gid) renderGame();
    };
    createBoard3d($("stage"), { dwarves, onArt })
        .then((b) => {
            board3d = b;
            board3d.setTheme(
                document.documentElement.getAttribute("data-theme") === "dark",
            );
            for (const side of [0, 1]) $("art-side-" + side).src = board3d.cardArt("side" + side) || "";
            resize();
            // ?perf exposes the board for profiling from the console
            if (new URLSearchParams(location.search).has("perf")) window.wyrmBoard = board3d;
            if (view.gid) refresh();
            // a frame of the valley stays behind the lobby, then the loop rests until a game opens
            else requestAnimationFrame(() => requestAnimationFrame(() => board3d.setActive(false)));
        })
        .catch((e) => {
            console.warn("Wyrm Hunt: no 3D board", e);
            $("stage").classList.add("no-3d");
        });
}
/** The on-board hex under a pointer, or null. */
function worldHex(clientX, clientY) {
    const h = board3d ? board3d.hexAt(clientX, clientY) : null;
    return h && onBoard(h[0], h[1]) ? h : null;
}
function resize() {
    if (!board3d) return;
    board3d.resize();
    draw();
}
function draw() {
    if (!board3d) return;
    const g = curGame();
    const st = g && g.state;
    const snap = board3dGame !== (g && g.gid);
    board3dGame = g && g.gid;
    if (!st) {
        board3d.showHint(null);
        board3d.update({
            snap,
            dragon: null,
            dwarves: DWARVES.map(() => ({ pos: null, hp: 0, alive: false })),
            targetHexes: [],
            targetDwarves: [],
            hover: null,
        });
        return;
    }
    const T = targetsNow(st);
    const setup = st.phase === "setup";
    // while placing, a hovered dwarf can be picked up again: say so instead of showing another dwarf there
    const hovered = setup ? hoveredTarget(T) : null;
    const onPlaced = hovered && view.place.some((p) => p && p[0] === hovered[0] && p[1] === hovered[1]);
    board3d.showHint(onPlaced ? hovered : null, "Pick up");
    board3d.update({
        snap,
        dragon: {
            pos: st.dragon.pos,
            netted: st.dragon.netted,
            left: WOUNDS - totalWounds(st),
        },
        dwarves: st.dwarves.map((d, i) => {
            // while placing, the next dwarf shows see-through on the hovered hex
            const ghost = !onPlaced && setup && i === view.place.indexOf(null) && hovered;
            return {
                pos: setup ? view.place[i] || ghost || null : d.pos,
                ghost: !!ghost && !view.place[i],
                preview: setup ? null : movePreview(i, T),
                hp: d.hp,
                alive: d.alive,
            };
        }),
        targetHexes: ALL_HEXES.filter(([q, r]) => T.hexes.has(hk(q, r))),
        targetDwarves: Array.from(T.dwarves),
        hover: ALL_HEXES.find(([q, r]) => hk(q, r) === view.hover) || null,
    });
}
/**
 * Where a planned Step or March would take dwarf i: the hovered hex while choosing its
 * destination, or the hex already picked for it. Null when it is not moving.
 */
function movePreview(i, T) {
    if (view.cur === i) return hoveredTarget(T);
    const picked = view.seq.filter((m) => m[0] === i).pop();
    return picked ? [picked[1], picked[2]] : null;
}
/** The hovered hex, when it is one of the current targets. */
function hoveredTarget(T) {
    const h = ALL_HEXES.find(([q, r]) => hk(q, r) === view.hover);
    return h && T.hexes.has(hk(h[0], h[1])) ? h : null;
}
const stage = $("stage");
stage.addEventListener("pointermove", (e) => {
    const g = curGame();
    const h =
        g && g.state && (view.cands.length || g.state.phase === "setup")
            ? worldHex(e.clientX, e.clientY)
            : null;
    const key = h ? hk(h[0], h[1]) : -1;
    if (key !== view.hover) {
        view.hover = key;
        draw();
    }
    stage.style.cursor = h ? "pointer" : "default";
});
stage.addEventListener("pointerleave", () => {
    view.hover = -1;
    draw();
});
// a left click or a tap picks; a drag turns the camera instead
let pressAt = null;
stage.addEventListener("pointerdown", (e) => {
    pressAt = e.button === 0 ? [e.clientX, e.clientY] : null;
});
stage.addEventListener("pointerup", (e) => {
    if (!pressAt) return;
    const moved = Math.hypot(e.clientX - pressAt[0], e.clientY - pressAt[1]);
    pressAt = null;
    if (moved < 8) boardPick(e.clientX, e.clientY);
});
$("deck").addEventListener("click", () => sendAct({ t: "draw" }));
$("break-free").addEventListener("click", () => sendAct({ t: "breakfree" }));
mountIcons(document);

// ---- Resign, rematch, delete, join ------------------------------------------------------
$("back").addEventListener("click", closeGame);
/** Opens or closes the rules; each rule card rises in a little after the one before. */
function toggleRules() {
    const box = $("rules");
    box.hidden = !box.hidden;
    sound(box.hidden ? "bookClose" : "bookOpen", { v: 0.8 });
    if (box.hidden) return;
    setTimeout(() => sound("page", { v: 0.5 }), 120);
    box.querySelectorAll(".rule-card").forEach((card, n) => {
        card.style.animation = "none";
        void card.offsetWidth;
        card.style.animation = "";
        card.style.animationDelay = n * 70 + "ms";
    });
}
$("rules-btn").addEventListener("click", toggleRules);
$("lobby-rules").addEventListener("click", toggleRules);
$("rules-close").addEventListener("click", toggleRules);
/** The side picked in the lobby: 0 dragon, 1 dwarves. */
function chosenSide() {
    const picked = document.querySelector('input[name="side"]:checked');
    return picked && picked.value === "1" ? 1 : 0;
}
/** The computer's strength picked in the lobby. */
function chosenLevel() {
    const picked = document.querySelector('input[name="level"]:checked');
    return picked ? picked.value : "easy";
}
$("new-game").addEventListener("click", async () => {
    $("new-game").disabled = true;
    const gid = await newGame(null, null, chosenSide());
    $("new-game").disabled = false;
    if (gid) openGame(gid);
});
$("practice").addEventListener("click", () => openGame(newPractice(chosenSide(), chosenLevel())));
$("post-invite").checked = storeGet("wyrmhunt.invite") !== "0";
$("post-invite").addEventListener("change", () =>
    storeSet("wyrmhunt.invite", $("post-invite").checked ? "1" : "0"),
);
for (const radio of document.querySelectorAll('input[name="side"]')) {
    radio.checked = radio.value === (storeGet("wyrmhunt.side") === "1" ? "1" : "0");
    radio.addEventListener("change", () => storeSet("wyrmhunt.side", String(chosenSide())));
}
for (const radio of document.querySelectorAll('input[name="level"]')) {
    radio.checked = radio.value === (storeGet("wyrmhunt.level") || "easy");
    radio.addEventListener("change", () => storeSet("wyrmhunt.level", chosenLevel()));
}
$("join").addEventListener("click", async () => {
    const g = curGame();
    if (!g) return;
    try {
        await joinGame(g);
    } catch (e) {
        flash("Could not join this game.");
    }
});
$("play").addEventListener("click", sendChosen);
$("cancel-plan").addEventListener("click", () => {
    clearSel();
    refresh();
});
$("resign").addEventListener("click", async () => {
    const g = curGame();
    if (!g) return;
    if (!view.resignArmed) {
        view.resignArmed = true;
        refresh();
        setTimeout(() => {
            view.resignArmed = false;
            if (curGame()) refresh();
        }, 3000);
        return;
    }
    view.resignArmed = false;
    if (g.local) {
        clearTimeout(g.botTimer);
        g.resignedBy = seatOf(g, me);
        g.state = Object.assign({}, g.state, { winner: 1 - g.resignedBy });
        refresh();
        return;
    }
    const other = g.players[1 - seatOf(g, me)];
    const content = { v: 1, kind: "resign", game: g.gid };
    addMention(content, other, nameOf(me) + " resigned your Wyrm Hunt game.");
    try {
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
        refresh();
    } catch (e) {
        flash("Could not reach the room.");
    }
});
$("rematch").addEventListener("click", async () => {
    const g = curGame();
    if (!g) return;
    if (g.local) {
        openGame(newPractice(seatOf(g, me), g.level));
        return;
    }
    const other = g.players[1 - seatOf(g, me)];
    mergeRematches(g.gid);
    const twin = Array.from(games.values()).find(
        (o) =>
            o.rematchOf === g.gid &&
            !o.merged &&
            seatOf(o, me) !== -1 &&
            seatOf(o, other) !== -1,
    );
    if (twin) {
        openGame(twin.gid);
        return;
    }
    $("rematch").disabled = true;
    const gid = await newGame(
        other,
        g.gid,
        chosenSide(),
    );
    $("rematch").disabled = false;
    if (gid && view.gid === g.gid) openGame(gid);
});

const DELETE_RE = /^Deleted Wyrm Hunt game ([0-9a-f]{8,32})$/;
function deleteReason(gid) {
    return "Deleted Wyrm Hunt game " + gid;
}
function deleteGroup(gid) {
    const out = [gid];
    for (const o of games.values()) if (o.merged === gid) out.push(o.gid);
    return out;
}
function dropGame(gid) {
    deleted.add(gid);
    const g = games.get(gid);
    games.delete(gid);
    if (g && g.rematchOf) mergeRematches(g.rematchOf);
}
function cardKey(gid) {
    return "wyrmhunt.card." + me + "." + gid;
}
async function redactMine(gid, ensureOne) {
    const ids = (gameEvents.get(gid) || [])
        .filter((e) => e.sender === me)
        .map((e) => e.id);
    const card = storeGet(cardKey(gid));
    if (card) ids.push(card);
    if (!ids.length && ensureOne) {
        const content = addMention({ v: 1, kind: "delete", game: gid }, null);
        const r = await sendGameEvent(content);
        if (r && r.event_id) {
            seenEvents.add(r.event_id);
            ids.push(r.event_id);
        }
    }
    let failed = 0;
    for (const id of ids) {
        try {
            await ZamWidget.sendEvent("m.room.redaction", {
                redacts: id,
                reason: deleteReason(gid),
            });
        } catch (e) {
            failed++;
        }
    }
    if (card && failed === 0) storeSet(cardKey(gid), "");
    return { sent: ids.length - failed, failed };
}
function ingestRedaction(ev) {
    if (!ev || ev.type !== "m.room.redaction") return;
    const c = ev.content || {};
    const target = typeof ev.redacts === "string" ? ev.redacts : c.redacts;
    const m = typeof c.reason === "string" ? DELETE_RE.exec(c.reason) : null;
    const gid = m ? m[1] : newEventGame.get(target);
    if (!gid || deleted.has(gid)) return;
    const g = games.get(gid);
    if (g && seatOf(g, ev.sender) === -1) return;
    const wasMine =
        ev.sender !== me &&
        (g
            ? seatOf(g, me) !== -1
            : (gameEvents.get(gid) || []).some((e) => e.sender === me));
    const group = deleteGroup(gid);
    const shown = view.gid;
    group.forEach(dropGame);
    if (shown && group.indexOf(shown) !== -1) {
        closeGame();
        showLobbyNote(nameOf(ev.sender) + " deleted that game.", false);
    } else if (!view.gid) renderLobby();
    if (wasMine && ZamWidget.hasCapability(CAP_REDACT))
        group.forEach((id) => redactMine(id, false).catch(() => {}));
}
$("delete").addEventListener("click", async () => {
    const g = curGame();
    if (!g || seatOf(g, me) === -1) return;
    if (!view.deleteArmed) {
        view.deleteArmed = true;
        refresh();
        setTimeout(() => {
            view.deleteArmed = false;
            if (curGame()) refresh();
        }, 3000);
        return;
    }
    view.deleteArmed = false;
    if (g.local) {
        clearTimeout(g.botTimer);
        games.delete(g.gid);
        closeGame();
        return;
    }
    const group = deleteGroup(g.gid);
    group.forEach(dropGame);
    closeGame();
    showLobbyNote("Deleting the game...", false);
    let failed = 0;
    for (let i = 0; i < group.length; i++) {
        try {
            failed += (await redactMine(group[i], i === 0)).failed;
        } catch (e) {
            failed++;
        }
    }
    showLobbyNote(
        failed
            ? "Some of the game's events could not be deleted."
            : "Game deleted.",
        !!failed,
    );
});

// ---- Invite card ----------------------------------------------------------------------
// The card is drawn here, so there is no image to ship. A card already posted in this room is
// reused when its bytes match; otherwise one is uploaded and pointed at, as Four in a Row does.
function drawInviteCard() {
    const cv = document.createElement("canvas");
    cv.width = 600;
    cv.height = 320;
    const c = cv.getContext("2d");
    const grad = c.createLinearGradient(0, 0, 600, 320);
    grad.addColorStop(0, "#1c2a22");
    grad.addColorStop(1, "#3b2418");
    c.fillStyle = grad;
    c.fillRect(0, 0, 600, 320);
    c.fillStyle = "#b8432c";
    c.beginPath();
    c.ellipse(150, 170, 80, 96, 0, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.moveTo(130, 110);
    c.lineTo(20, 40);
    c.lineTo(110, 160);
    c.fill();
    c.beginPath();
    c.moveTo(170, 110);
    c.lineTo(280, 40);
    c.lineTo(190, 160);
    c.fill();
    c.fillStyle = "#f4e7c5";
    c.font = "700 52px sans-serif";
    c.fillText("Wyrm Hunt", 300, 150);
    c.font = "24px sans-serif";
    c.fillText("One dragon against three dwarves", 300, 196);
    return new Promise((resolve) => cv.toBlob(resolve, "image/png"));
}
async function inviteFile() {
    const blob = await drawInviteCard();
    if (!blob) throw new Error("no image");
    return new File([await blob.arrayBuffer()], "wyrm-hunt.png", {
        type: "image/png",
    });
}
let createId = null;
async function roomCreateId() {
    if (createId || !ZamWidget.hasCapability(CAP_CREATE)) return createId;
    try {
        const r = await hostRequest("org.matrix.msc2876.read_events", {
            type: "m.room.create",
            state_key: "",
        });
        const ev =
            r && Array.isArray(r.events)
                ? r.events.find((e) => e && e.type === "m.room.create")
                : null;
        if (ev && typeof ev.event_id === "string") createId = ev.event_id;
    } catch (_) {}
    return createId;
}
async function pointToCard(url, size) {
    if (!ZamWidget.hasCapability(CAP_CARD_SEND)) return;
    const root = await roomCreateId();
    if (!root) return;
    try {
        await ZamWidget.sendEvent(CARD_EVENT, {
            bundle: WIDGET_BUNDLE_ID,
            url,
            size,
            "m.relates_to": { rel_type: CARD_REL, event_id: root },
        });
    } catch (_) {}
}
async function* cardCandidates() {
    const root = ZamWidget.hasCapability(CAP_CARD_READ)
        ? await roomCreateId()
        : null;
    if (root) {
        let from;
        for (let page = 0; page < 4; page++) {
            let r;
            try {
                const q = {
                    event_id: root,
                    rel_type: CARD_REL,
                    event_type: CARD_EVENT,
                    limit: 50,
                    direction: "b",
                };
                if (from) q.from = from;
                r = await hostRequest("org.matrix.msc3869.read_relations", q);
            } catch (_) {
                break;
            }
            for (const ev of (r && Array.isArray(r.chunk) && r.chunk) || []) {
                const c = (ev && ev.type === CARD_EVENT && ev.content) || {};
                yield { url: c.url, size: c.size, bundle: c.bundle };
            }
            if (!r || typeof r.next_batch !== "string" || !r.next_batch) break;
            from = r.next_batch;
        }
    }
    if (!ZamWidget.hasCapability(CAP_READ_IMAGES)) return;
    let loaded = [];
    try {
        loaded = await ZamWidget.readEvents("m.room.message", 200, "m.image");
    } catch (_) {}
    for (const ev of loaded.slice().reverse()) {
        const c = (ev && ev.content) || {};
        const launch = c[LAUNCH_KEY];
        yield {
            url: c.url,
            size: c.info && c.info.size,
            bundle: launch && launch.bundle,
        };
    }
}
async function postedCard(file) {
    if (!ZamWidget.hasCapability(CAP_FETCH)) return null;
    const mine = new Uint8Array(await file.arrayBuffer());
    const tried = new Set();
    for await (const k of cardCandidates()) {
        if (k.bundle !== WIDGET_BUNDLE_ID || k.size !== file.size) continue;
        if (
            typeof k.url !== "string" ||
            !k.url.startsWith("mxc://") ||
            tried.has(k.url)
        )
            continue;
        if (tried.size >= 3) break;
        tried.add(k.url);
        try {
            const r = await hostRequest(CAP_FETCH, { content_uri: k.url });
            const f = r && r.file;
            if (!f) continue;
            const got = new Uint8Array(
                await (f instanceof Blob ? f : new Blob([f])).arrayBuffer(),
            );
            if (
                got.length === mine.length &&
                got.every((v, i) => v === mine[i])
            )
                return k.url;
        } catch (_) {}
    }
    return null;
}
async function inviteCardUrl(file) {
    const key = "wyrmhunt.card." + file.size;
    const kept = storeGet(key);
    if (kept && kept.startsWith("mxc://")) return kept;
    let url = await postedCard(file);
    if (!url) {
        const up = await hostRequest(CAP_UPLOAD, { file });
        if (!up || typeof up.content_uri !== "string")
            throw new Error("upload");
        url = up.content_uri;
        await pointToCard(url, file.size);
    }
    storeSet(key, url);
    return url;
}
function rememberCard(gid, r) {
    if (r && typeof r.event_id === "string") storeSet(cardKey(gid), r.event_id);
}
async function postInvite(gid, opponent, side) {
    const who = nameOf(me);
    const role = side === 1 ? "the dwarves" : "the dragon";
    const body = opponent
        ? who +
          " wants a rematch at Wyrm Hunt. Open the Wyrm Hunt widget to play."
        : who +
          " started a game of Wyrm Hunt as " +
          role +
          ". Open the Wyrm Hunt widget to join.";
    const html = opponent
        ? userPill(me) +
          " wants a rematch with " +
          userPill(opponent) +
          " at Wyrm Hunt. Open the Wyrm Hunt widget to play."
        : userPill(me) +
          " started a game of Wyrm Hunt as " +
          role +
          ". Open the Wyrm Hunt widget to join.";
    const launch = {
        v: 1,
        widget_id: ZamWidget.widgetId,
        bundle: WIDGET_BUNDLE_ID,
        data: { game: gid },
    };
    if (
        ZamWidget.hasCapability(CAP_UPLOAD) &&
        ZamWidget.hasCapability(CAP_IMAGE)
    ) {
        try {
            const file = await inviteFile();
            const url = await inviteCardUrl(file);
            const content = {
                msgtype: "m.image",
                body,
                format: "org.matrix.custom.html",
                formatted_body: html,
                filename: "wyrm-hunt.png",
                url,
                info: {
                    mimetype: "image/png",
                    w: 600,
                    h: 320,
                    size: file.size,
                },
            };
            content[LAUNCH_KEY] = launch;
            content["m.mentions"] = opponent ? { user_ids: [opponent] } : {};
            rememberCard(
                gid,
                await ZamWidget.sendEvent("m.room.message", content),
            );
            return;
        } catch (e) {
            /* fall back to text */
        }
    }
    if (ZamWidget.hasCapability(CAP_TEXT)) {
        const content = {
            msgtype: "m.text",
            body,
            format: "org.matrix.custom.html",
            formatted_body: html,
        };
        content[LAUNCH_KEY] = launch;
        content["m.mentions"] = opponent ? { user_ids: [opponent] } : {};
        rememberCard(gid, await ZamWidget.sendEvent("m.room.message", content));
    }
}

// ---- Launch from a message ------------------------------------------------------------
let pendingLaunch = null;
function parseLaunch(raw) {
    if (!raw) return null;
    if (typeof raw === "object")
        return typeof raw.game === "string" ? raw.game : null;
    try {
        const o = JSON.parse(raw);
        if (o && typeof o.game === "string") return o.game;
    } catch (_) {}
    return /^[0-9a-f]{8,32}$/.test(raw) ? raw : null;
}
function launch(gid) {
    if (!gid) return;
    if (games.has(gid)) {
        pendingLaunch = null;
        openGame(gid);
    } else pendingLaunch = gid;
}
window.addEventListener("message", (ev) => {
    if (ev.source !== window.parent) return;
    const m = ev.data;
    if (!m || m.api !== "toWidget" || m.action !== LAUNCH_KEY) return;
    if (m.widgetId !== ZamWidget.widgetId) return;
    const d = m.data || {};
    launch(parseLaunch(d.data || d));
});

// ---- Room sync, theme, start ----------------------------------------------------------
function applyTheme(name) {
    document.documentElement.setAttribute(
        "data-theme",
        name === "dark" ? "dark" : "light",
    );
    if (board3d) board3d.setTheme(name === "dark");
    draw();
}
applyTheme(ZamWidget.theme);
ZamWidget.onTheme(applyTheme);
new ResizeObserver(resize).observe($("stage"));
window.addEventListener("resize", resize);

async function loadRoom() {
    try {
        const events = await ZamWidget.readEvents(EVENT_TYPE, 600);
        events
            .slice()
            .sort(
                (a, b) =>
                    (Number(a.origin_server_ts) || 0) -
                    (Number(b.origin_server_ts) || 0),
            )
            .forEach((ev) => ingest(ev, false));
    } catch (e) {
        showLobbyNote("Could not load the games in this room.", true);
    }
    try {
        const reds = await ZamWidget.readEvents("m.room.redaction", 400);
        reds.slice()
            .sort(
                (a, b) =>
                    (Number(a.origin_server_ts) || 0) -
                    (Number(b.origin_server_ts) || 0),
            )
            .forEach(ingestRedaction);
    } catch (e) {
        /* no redactions to read */
    }
    revealDue();
    renderLobby();
}

ZamWidget.onEvent((ev) => {
    if (ev && ev.type === "m.room.member") {
        if (takeMember(ev)) {
            renderLobby();
            if (view.gid) refresh();
        }
        return;
    }
    if (ev && ev.type === "m.room.redaction") {
        ingestRedaction(ev);
        return;
    }
    const g = ingest(ev, true);
    if (!g) return;
    revealDue();
    if (pendingLaunch === g.gid) launch(g.gid);
    if (view.gid === g.gid) {
        if (g.last && g.last.live && !g.last.shown) {
            g.last.shown = true;
            playFx(g.last.fx, g.state ? g.state.winner : undefined);
        }
        refresh();
    } else renderLobby();
});

renderLobby();
startBoard();
const startLaunch = parseLaunch(
    new URLSearchParams(location.search).get("launch"),
);
ZamWidget.ready.then(async () => {
    if (!ZamWidget.hasCapability(CAP_SEND))
        showLobbyNote(
            "Zam did not allow this widget to send moves, so you can only watch.",
            true,
        );
    if (ZamWidget.hasCapability(CAP_MEMBERS)) {
        const members = hostRequest("org.matrix.msc2876.read_events", {
            type: "m.room.member",
            state_key: true,
        })
            .then((r) => {
                if (!r || !Array.isArray(r.events)) return;
                r.events.forEach(takeMember);
                renderLobby();
                if (view.gid) refresh();
            })
            .catch(() => {});
        await Promise.race([
            members,
            new Promise((ok) => setTimeout(ok, 2000)),
        ]);
    }
    await loadRoom();
    if (startLaunch) launch(startLaunch);
    else if (view.gid) refresh();
});

// ---- UI sounds and music --------------------------------------------------------------
// every button gives a short click; cards and option buttons have their own sounds
document.addEventListener(
    "click",
    (e) => {
        const b = e.target.closest("button, label.side-card");
        if (!b || b.classList.contains("card") || b.classList.contains("opt-choice") || b.id === "deck") return;
        sound("click", { v: 0.7 });
    },
    true,
);
function paintMusic() {
    for (const b of document.querySelectorAll("[data-music-toggle]")) {
        b.classList.toggle("off", !musicEnabled());
        b.title = musicEnabled() ? "Music on" : "Music off";
        b.setAttribute("aria-pressed", musicEnabled() ? "false" : "true");
    }
}
for (const b of document.querySelectorAll("[data-music-toggle]"))
    b.addEventListener("click", () => {
        setMusicEnabled(!musicEnabled());
        paintMusic();
    });
paintMusic();
if (!view.gid) music("menu");
