// Deleting a game: redacting its events and reacting to redactions.
import { ZamWidget } from "../widget-api.js";
import { storeGet, storeSet } from "./dom.js";
import { addMention } from "./host.js";
import { renderLobby, showLobbyNote } from "./lobby.js";
import { nameOf } from "./members.js";
import { sendGameEvent } from "./moves.js";
import { mergeRematches, seatOf } from "./room.js";
import { closeGame } from "./screens.js";
import {
    CAP_REDACT,
    deleted,
    gameEvents,
    games,
    me,
    newEventGame,
    seenEvents,
    view,
} from "./state.js";

const DELETE_RE = /^Deleted Wyrm Hunt game ([0-9a-f]{8,32})$/;
function deleteReason(gid) {
    return "Deleted Wyrm Hunt game " + gid;
}
export function deleteGroup(gid) {
    const out = [gid];
    for (const o of games.values()) if (o.merged === gid) out.push(o.gid);
    return out;
}
export function dropGame(gid) {
    deleted.add(gid);
    const g = games.get(gid);
    games.delete(gid);
    if (g && g.rematchOf) mergeRematches(g.rematchOf);
}
export function cardKey(gid) {
    return "wyrmhunt.card." + me + "." + gid;
}
export async function redactMine(gid, ensureOne) {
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
export function ingestRedaction(ev) {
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
