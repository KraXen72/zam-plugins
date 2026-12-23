// Talking to the host client (raw widget API requests, mentions), fresh game ids, and sealing the creator's seed for its own devices.
import { ZamWidget } from "../widget-api.js";
import { sha256, randomHex } from "../rules.js";
import { me } from "./state.js";

export function newGameId() {
    return randomHex(8);
}
// Raw widget API request, for actions the shared client block does not wrap.
export function hostRequest(action, data) {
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
export function seal(text, keyText) {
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
export function unseal(sealed, keyText) {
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
// Matrix notifies a user named in m.mentions. Events that should not notify anyone say so
// with an empty m.mentions.
// `blue` marks a turn notice: Zam counts it as a blue ping; other clients ignore the key.
export function addMention(content, userId, body, blue) {
    if (userId && userId !== me) {
        content["m.mentions"] = { user_ids: [userId] };
        if (blue) content["moe.crafty.matrix.blue_ping"] = true;
        if (body) content.body = body;
    } else content["m.mentions"] = {};
    return content;
}
