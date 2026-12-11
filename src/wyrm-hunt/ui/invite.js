// The invite card posted into the room when a game is created.
import { ZamWidget } from "../widget-api.js";
import { storeGet, storeSet } from "./dom.js";
import { hostRequest } from "./host.js";
import { nameOf, userPill } from "./members.js";
import { cardKey } from "./redact.js";
import {
    CAP_CARD_READ,
    CAP_CARD_SEND,
    CAP_CREATE,
    CAP_FETCH,
    CAP_IMAGE,
    CAP_READ_IMAGES,
    CAP_TEXT,
    CAP_UPLOAD,
    CARD_EVENT,
    CARD_REL,
    LAUNCH_KEY,
    me,
    WIDGET_BUNDLE_ID,
} from "./state.js";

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
export async function postInvite(gid, opponent, side) {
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
