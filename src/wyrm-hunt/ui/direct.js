// Moves sent straight from device to device (Matrix to-device messages, MSC3819), which arrive
// sooner than room events. They only make the other player's board quicker: every move is also a
// room event, and the game works without them.
import { ZamWidget } from "../widget-api.js";
import { hostRequest } from "./host.js";
import { seatOf, takeDirectMove } from "./room.js";
import { CAP_DIRECT_SEND, DIRECT_TYPE, games, me } from "./state.js";

/** Tells the other player's devices about move `n` of the game. */
export function sendDirect(g, n, act) {
    const other = g.players[1 - seatOf(g, me)];
    if (!other || !ZamWidget.hasCapability(CAP_DIRECT_SEND)) return;
    const content = { v: 1, game: g.gid, n, act };
    // "*" reaches every device: a widget does not know which one the player uses, so the message can't be encrypted for it
    hostRequest("send_to_device", { type: DIRECT_TYPE, encrypted: false, messages: { [other]: { "*": content } } }).catch(() => {
        // the room event brings the move
    });
}

/** Calls `onMove(game)` when a move arrives from the other player's device and shows on the board. */
export function listenForDirect(onMove) {
    window.addEventListener("message", (event) => {
        if (event.source !== window.parent) return;
        const { api, action, widgetId, data } = event.data || {};
        if (api !== "toWidget" || action !== "send_to_device" || widgetId !== ZamWidget.widgetId) return;
        if (!data || data.type !== DIRECT_TYPE || !data.content) return;
        const g = games.get(data.content.game);
        if (g && takeDirectMove(g, data.sender, data.content)) onMove(g);
    });
}
