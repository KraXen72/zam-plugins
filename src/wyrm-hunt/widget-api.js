/* ============================================================================
 * ZAM WIDGET API CLIENT - identical in every example. Copy this block as is.
 * Talks the Matrix Widget API over postMessage to the parent (Zam).
 * ========================================================================== */
export const ZamWidget = (() => {
    const params = new URLSearchParams(location.search);
    const widgetId = params.get("widgetId") || "";
    let parentOrigin = null;
    try {
        parentOrigin = new URL(params.get("parentUrl") || "").origin;
    } catch (_) {
        parentOrigin = null;
    }
    if (parentOrigin === "null") parentOrigin = null;

    let manifest = {};
    try {
        manifest =
            JSON.parse(document.getElementById("zam-widget").textContent) || {};
    } catch (_) {
        manifest = {};
    }

    const pending = new Map();
    const eventListeners = new Set();
    const themeListeners = new Set();
    let approved = [];
    let seq = 0;
    let isReady = false;
    let readyResolve;
    const ready = new Promise((resolve) => {
        readyResolve = resolve;
    });

    function post(msg) {
        if (!parentOrigin || window.parent === window) return;
        window.parent.postMessage(msg, parentOrigin);
    }
    function newId(prefix) {
        seq += 1;
        return (
            prefix +
            "-" +
            Date.now().toString(36) +
            "-" +
            seq +
            "-" +
            Math.random().toString(36).slice(2, 8)
        );
    }
    function request(action, data) {
        return new Promise((resolve, reject) => {
            const requestId = newId("req");
            const timer = setTimeout(() => {
                if (pending.delete(requestId))
                    reject(new Error("Zam did not answer " + action));
            }, 15000);
            pending.set(requestId, {
                resolve(v) {
                    clearTimeout(timer);
                    resolve(v);
                },
                reject(e) {
                    clearTimeout(timer);
                    reject(e);
                },
            });
            post({
                api: "fromWidget",
                widgetId,
                requestId,
                action,
                data: data || {},
            });
        });
    }
    function reply(msg, response) {
        post(Object.assign({}, msg, { response: response || {} }));
    }
    function handleToWidget(msg) {
        const data = msg.data || {};
        switch (msg.action) {
            case "capabilities":
                reply(msg, {
                    capabilities: Array.isArray(manifest.capabilities)
                        ? manifest.capabilities
                        : [],
                });
                break;
            case "notify_capabilities":
                approved = Array.isArray(data.approved) ? data.approved : [];
                reply(msg, {});
                if (!isReady) {
                    isReady = true;
                    readyResolve();
                }
                break;
            // The host asks this before answering some requests (read_events).
            // Without a supported_versions list matrix-widget-api throws and never
            // answers them. update_state is left out on purpose: with it the host
            // answers read_events from a timeline window instead of reading.
            case "supported_api_versions":
                reply(msg, {
                    supported_versions: [
                        "0.0.1",
                        "0.0.2",
                        "org.matrix.msc2762",
                        "org.matrix.msc2871",
                        "org.matrix.msc2873",
                        "org.matrix.msc2876",
                    ],
                });
                break;
            case "theme_change":
                reply(msg, {});
                themeListeners.forEach((fn) => {
                    try {
                        fn(data.name === "dark" ? "dark" : "light");
                    } catch (_) {}
                });
                break;
            case "send_event":
                reply(msg, {});
                eventListeners.forEach((fn) => {
                    try {
                        fn(data);
                    } catch (_) {}
                });
                break;
            default:
                reply(msg, {});
        }
    }
    window.addEventListener("message", (ev) => {
        if (ev.source !== window.parent) return;
        const msg = ev.data;
        if (!msg || typeof msg !== "object" || msg.widgetId !== widgetId)
            return;
        if (msg.api === "fromWidget" && "response" in msg) {
            const p = pending.get(msg.requestId);
            if (!p) return;
            pending.delete(msg.requestId);
            const r = msg.response;
            if (r && r.error)
                p.reject(
                    new Error((r.error && r.error.message) || "Zam error"),
                );
            else p.resolve(r || {});
        } else if (msg.api === "toWidget") {
            handleToWidget(msg);
        }
    });
    request("content_loaded", {}).catch(() => {});

    return {
        widgetId,
        manifest,
        ready,
        roomId: params.get("roomId") || "",
        userId: params.get("userId") || "",
        theme: params.get("theme") === "dark" ? "dark" : "light",
        lang: params.get("lang") || "en",
        hasCapability(cap) {
            return approved.indexOf(cap) !== -1;
        },
        async sendEvent(type, content) {
            await ready;
            return request("send_event", { type, content });
        },
        async readEvents(type, limit, msgtype) {
            await ready;
            const data = { type, limit: limit || 50 };
            if (msgtype) data.msgtype = msgtype;
            const r = await request("org.matrix.msc2876.read_events", data);
            return Array.isArray(r.events) ? r.events : [];
        },
        onEvent(fn) {
            eventListeners.add(fn);
            return () => eventListeners.delete(fn);
        },
        onTheme(fn) {
            themeListeners.add(fn);
            return () => themeListeners.delete(fn);
        },
    };
})();
/* ============================ END ZAM WIDGET API CLIENT ==================== */
