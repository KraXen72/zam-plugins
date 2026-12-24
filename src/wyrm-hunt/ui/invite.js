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
    ui,
    WIDGET_BUNDLE_ID,
} from "./state.js";

const CARD_W = 800;
const CARD_H = 420;

/** Loads a data URL as an image, or resolves null without one. */
function loadImage(url) {
    if (!url) return Promise.resolve(null);
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = url;
    });
}

/** A card-shaped picture in a gilt frame, turned by `angle` around its centre. */
function framedArt(c, img, x, y, w, h, angle, edge) {
    c.save();
    c.translate(x + w / 2, y + h / 2);
    c.rotate(angle);
    c.shadowColor = "rgba(0, 0, 0, 0.7)";
    c.shadowBlur = 24;
    c.shadowOffsetY = 8;
    c.fillStyle = "#1d1611";
    c.beginPath();
    c.roundRect(-w / 2, -h / 2, w, h, 12);
    c.fill();
    c.shadowColor = "transparent";
    c.lineWidth = 4;
    c.strokeStyle = edge;
    c.stroke();
    c.save();
    c.beginPath();
    c.roundRect(-w / 2 + 7, -h / 2 + 7, w - 14, h - 14, 8);
    c.clip();
    const back = c.createRadialGradient(0, -h * 0.1, 10, 0, 0, h * 0.7);
    back.addColorStop(0, "#5a4430");
    back.addColorStop(1, "#16100c");
    c.fillStyle = back;
    c.fillRect(-w / 2, -h / 2, w, h);
    if (img) {
        // cover the frame, like object-fit: cover; what is too much is the empty ground at the foot of the picture
        const k = Math.max((w - 14) / img.width, (h - 14) / img.height);
        c.drawImage(img, (-img.width * k) / 2, -h / 2 + 7, img.width * k, img.height * k);
    }
    c.restore();
    c.lineWidth = 1.5;
    c.strokeStyle = "rgba(226, 180, 82, 0.7)";
    c.beginPath();
    c.roundRect(-w / 2 + 7, -h / 2 + 7, w - 14, h - 14, 8);
    c.stroke();
    c.restore();
}

// The card is drawn here from the board's own rendered pictures: the dragon on the left, the
// three dwarves on the right, the title between them. A card already posted in this room is
// reused when its bytes match; otherwise one is uploaded and pointed at, as Four in a Row does.
async function drawInviteCard() {
    const cv = document.createElement("canvas");
    cv.width = CARD_W;
    cv.height = CARD_H;
    const c = cv.getContext("2d");
    const art = (kind) => (ui.board3d && ui.board3d.cardArt ? ui.board3d.cardArt(kind) : null);
    const [dragon, dwarves] = await Promise.all([loadImage(art("side0")), loadImage(art("side1"))]);
    await document.fonts.load('400 60px "Almendra SC"').catch(() => {});

    // a dark valley lit by the dragon's fire from the left and cold daylight from the right
    c.fillStyle = "#120d0a";
    c.fillRect(0, 0, CARD_W, CARD_H);
    const fire = c.createRadialGradient(170, 250, 20, 170, 250, 420);
    fire.addColorStop(0, "rgba(200, 70, 25, 0.55)");
    fire.addColorStop(1, "rgba(200, 70, 25, 0)");
    c.fillStyle = fire;
    c.fillRect(0, 0, CARD_W, CARD_H);
    const day = c.createRadialGradient(640, 230, 20, 640, 230, 420);
    day.addColorStop(0, "rgba(70, 120, 150, 0.45)");
    day.addColorStop(1, "rgba(70, 120, 150, 0)");
    c.fillStyle = day;
    c.fillRect(0, 0, CARD_W, CARD_H);
    // embers drifting up from the dragon's side
    for (let i = 0; i < 60; i++) {
        const x = (i * 97) % 420;
        const y = CARD_H - ((i * 151) % 360);
        const r = 1 + ((i * 7) % 3);
        c.fillStyle = `rgba(255, ${150 + ((i * 13) % 80)}, 60, ${0.25 + ((i * 17) % 50) / 100})`;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
    }

    framedArt(c, dragon, 28, 76, 254, 284, -0.06, "#a8291d");
    framedArt(c, dwarves, CARD_W - 282, 76, 254, 284, 0.06, "#3e6e8c");

    // the title and the challenge between the two sides
    c.textAlign = "center";
    c.shadowColor = "rgba(0, 0, 0, 0.9)";
    c.shadowBlur = 10;
    c.shadowOffsetY = 3;
    const gold = c.createLinearGradient(0, 120, 0, 190);
    gold.addColorStop(0, "#fff1c4");
    gold.addColorStop(1, "#e2b452");
    c.fillStyle = gold;
    c.font = '400 58px "Almendra SC", Georgia, serif';
    c.fillText("Wyrm", CARD_W / 2, 150);
    c.fillText("Hunt", CARD_W / 2, 206);
    c.fillStyle = "#e9dcc0";
    c.font = '400 24px "Almendra", Georgia, serif';
    c.fillText("Dragon vs. dwarves", CARD_W / 2, 272);
    c.fillStyle = "#b9a98c";
    c.font = '400 18px "Almendra", Georgia, serif';
    c.fillText("A card game for two", CARD_W / 2, 302);
    c.shadowColor = "transparent";
    // a thin gilt rule under the title
    c.strokeStyle = "rgba(226, 180, 82, 0.6)";
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(CARD_W / 2 - 80, 228);
    c.lineTo(CARD_W / 2 + 80, 228);
    c.stroke();
    c.fillStyle = "#e2b452";
    c.beginPath();
    c.moveTo(CARD_W / 2, 222);
    c.lineTo(CARD_W / 2 + 6, 228);
    c.lineTo(CARD_W / 2, 234);
    c.lineTo(CARD_W / 2 - 6, 228);
    c.fill();
    return new Promise((resolve) => cv.toBlob(resolve, "image/png"));
}
// ?perf exposes the card drawing, to look at the card from the console
if (new URLSearchParams(location.search).has("perf")) window.wyrmInviteCard = drawInviteCard;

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
                    w: CARD_W,
                    h: CARD_H,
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
