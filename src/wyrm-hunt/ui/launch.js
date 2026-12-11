// Opening a game from a message that launched the widget.
import { openGame } from "./screens.js";
import { games, ui } from "./state.js";

export function parseLaunch(raw) {
    if (!raw) return null;
    if (typeof raw === "object")
        return typeof raw.game === "string" ? raw.game : null;
    try {
        const o = JSON.parse(raw);
        if (o && typeof o.game === "string") return o.game;
    } catch (_) {}
    return /^[0-9a-f]{8,32}$/.test(raw) ? raw : null;
}
export function launch(gid) {
    if (!gid) return;
    if (games.has(gid)) {
        ui.pendingLaunch = null;
        openGame(gid);
    } else ui.pendingLaunch = gid;
}
