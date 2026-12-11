// Theme and loading the room's history.
import { ZamWidget } from "../widget-api.js";
import { draw } from "./board-view.js";
import { renderLobby, showLobbyNote } from "./lobby.js";
import { revealDue } from "./moves.js";
import { ingestRedaction } from "./redact.js";
import { ingest } from "./room.js";
import { EVENT_TYPE, ui } from "./state.js";

export function applyTheme(name) {
    document.documentElement.setAttribute(
        "data-theme",
        name === "dark" ? "dark" : "light",
    );
    if (ui.board3d) ui.board3d.setTheme(name === "dark");
    draw();
}
export async function loadRoom() {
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
