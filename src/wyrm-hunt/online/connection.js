// The browser's WebSocket connection to one match. It says hello with the seat token, keeps the
// connection alive with small pings that Cloudflare answers without waking the match, and
// reconnects after a drop, waiting a little longer after each failed try.
import { PROTOCOL } from "./match.js";

const PING_EVERY_MS = 25_000;
const RETRY_MS = [500, 1000, 2000, 4000, 8000];

/**
 * A connection to match `code`. `onMessage(msg)` gets every message from the server, and
 * `onStatus(status)` each change of "connecting", "open" or "reconnecting".
 * `token()` gives the seat token to say hello with at each (re)connection.
 */
export function connect(code, { token, onMessage, onStatus }) {
    let ws = null;
    let tries = 0;
    let pingTimer = 0;
    let retryTimer = 0;
    let closed = false;

    function open() {
        clearTimeout(retryTimer);
        const url = new URL(`/api/matches/${code}/socket`, location.href);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        ws = new WebSocket(url);
        ws.onopen = () => {
            tries = 0;
            ws.send(
                JSON.stringify({ t: "hello", v: PROTOCOL, token: token() }),
            );
            onStatus("open");
            pingTimer = setInterval(
                () => ws.readyState === WebSocket.OPEN && ws.send("ping"),
                PING_EVERY_MS,
            );
        };
        ws.onmessage = (ev) => {
            if (ev.data === "pong") return;
            let msg;
            try {
                msg = JSON.parse(ev.data);
            } catch (_) {
                return;
            }
            if (msg.t === "gone" || msg.t === "reload") closed = true;
            onMessage(msg);
        };
        ws.onclose = () => {
            clearInterval(pingTimer);
            if (closed) return;
            onStatus("reconnecting");
            retryTimer = setTimeout(
                open,
                RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)],
            );
        };
    }

    // a page coming back from the background or the network returning: try at once
    const retryNow = () => {
        if (
            closed ||
            document.hidden ||
            (ws && ws.readyState <= WebSocket.OPEN)
        )
            return;
        tries = 0;
        open();
    };
    document.addEventListener("visibilitychange", retryNow);
    window.addEventListener("online", retryNow);

    onStatus("connecting");
    open();
    return {
        /** Sends a message; returns false when the connection is not open. */
        send(msg) {
            if (!ws || ws.readyState !== WebSocket.OPEN) return false;
            ws.send(JSON.stringify(msg));
            return true;
        },
        close() {
            closed = true;
            clearTimeout(retryTimer);
            clearInterval(pingTimer);
            document.removeEventListener("visibilitychange", retryNow);
            window.removeEventListener("online", retryNow);
            if (ws) ws.close();
        },
    };
}
