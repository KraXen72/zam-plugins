// Room members: display names, avatars and the name pill.
import { ZamWidget } from "../widget-api.js";
import { el, escapeHtml } from "./dom.js";
import { hostRequest } from "./host.js";
import { renderGame } from "./hud.js";
import { renderLobby } from "./lobby.js";
import {
    avatarImg,
    avatarMxc,
    CAP_DOWNLOAD,
    displayNames,
    view,
} from "./state.js";

function localpart(userId) {
    return (
        String(userId || "")
            .replace(/^@/, "")
            .split(":")[0] || "someone"
    );
}
export function nameOf(userId) {
    return displayNames.get(userId) || localpart(userId);
}
export function takeMember(ev) {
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
export function avatarEl(userId) {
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
export function userPill(userId) {
    return (
        '<a href="https://matrix.to/#/' +
        escapeHtml(userId) +
        '">' +
        escapeHtml(nameOf(userId)) +
        "</a>"
    );
}
