// Zam plugin: Emoji Stealer (com.zam.emoji-stealer)
//
// Right-click (desktop) or long-press (touch) a custom emoji, a custom
// reaction or a sticker in the timeline, including a sticker dropped onto a
// message, to open a small popover that copies it into:
//   - your personal pack   (account data `im.ponies.user_emotes`), or
//   - any pack of a joined room/space you may edit (`m.room.image_pack`).
// The "Steal emoji / sticker" message action does the same for a message.
//
// What the clicked element stands for comes from the host
// (`zam.matrix.getEventImages`), never from the DOM: the DOM only tells us
// which candidate was pointed at. Encrypted media has no mxc, so it is
// downloaded with `zam.matrix.getMedia` and re-uploaded in plaintext with
// `zam.matrix.uploadMedia`, because packs can only reference mxc URIs.
//
// Pack reads and writes go through `zam.unsafe.getClient()` (the curated
// matrix.* API does not cover state events / account data). That is a
// full-trust escape hatch; it is declared in manifest.json as "unsafe".

// Attribute on a sticker dropped onto a message (its attachment event id).
// Keep in step with the timeline markup.
const DROPPED_STICKER_ATTR = "data-sticker-event-id";

const SETTINGS = [
    {
        key: "rightClick",
        type: "toggle",
        label: "Right-click to steal",
        default: true,
        description:
            "Right-clicking a custom emoji or sticker opens the steal popover instead of the browser menu.",
    },
    {
        key: "longPress",
        type: "toggle",
        label: "Long-press to steal",
        default: true,
        description:
            "Long-pressing a custom emoji or sticker on touch screens opens the steal popover (replaces the message menu for that press).",
    },
    {
        key: "reactions",
        type: "toggle",
        label: "Include reactions",
        default: true,
        description:
            "Also steal from custom emoji reactions. Long-pressing a custom reaction then no longer shows who reacted.",
    },
    {
        key: "messageAction",
        type: "toggle",
        label: '"Steal emoji" message action',
        default: true,
        description:
            "Add a Steal emoji / sticker entry to the menu of messages that contain custom emoji or stickers.",
    },
];

// MSC2545 image packs. Zam reads the stable type first and writes only the
// stable one; the legacy im.ponies type is read for rooms that only have it.
const ROOM_PACK_TYPE = "m.room.image_pack";
const LEGACY_ROOM_PACK_TYPE = "im.ponies.room_emotes";
const USER_PACK_TYPE = "im.ponies.user_emotes";
const USER_DEST = "user";
const LONG_PRESS_MS = 450; // just under the host's 500 ms row long-press
const MOVE_TOLERANCE_PX = 10;
const SHORTCODE_RE = /^[A-Za-z0-9_.+-]+$/;
const PREVIEW_PX = 96;
// A plain image this small, under a click, may be the candidate when nothing
// else matched (a big attachment photo is never an emoji).
const SMALL_IMAGE_PX = 96;
// Material "add_reaction" (24x24, filled) — the host renders it as <path d>.
const ICON =
    "M18 9V7h-2V2.84C14.77 2.3 13.42 2 11.99 2 6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12c0-1.05-.17-2.05-.47-3H18zm-2.5-1c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5-1.5-.67-1.5-1.5.67-1.5 1.5-1.5zm-7 0c.83 0 1.5.67 1.5 1.5S9.33 11 8.5 11 7 10.33 7 9.5 7.67 8 8.5 8zm3.5 9.5c-2.33 0-4.31-1.46-5.11-3.5h10.22c-.8 2.04-2.78 3.5-5.11 3.5zM22 3h2v2h-2v2h-2V5h-2V3h2V1h2v2z";

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** ":blob_cat:" -> "blob_cat"; strip anything the app's validator rejects. */
function cleanShortcode(raw) {
    const s = String(raw || "")
        .trim()
        .replace(/^:+|:+$/g, "")
        .replace(/\s+/g, "_")
        .replace(/[^A-Za-z0-9_.+-]/g, "");
    return s || "emoji";
}

/** The shortcode a candidate is offered under: its own, else a slug of its
 *  body (file names lose their extension), else a generic name. */
function defaultShortcode(cand) {
    const isSticker =
        cand.kind === "sticker" || cand.kind === "attachedSticker";
    if (cand.shortcode) return cleanShortcode(cand.shortcode);
    const slug = String(cand.body || "")
        .replace(/\.(png|gif|webp|apng|jpe?g|svg)$/i, "")
        .toLowerCase()
        .replace(/[^a-z0-9_.+-]+/g, "_")
        .replace(/^_+|_+$/g, "");
    if (slug) return cleanShortcode(slug);
    return isSticker ? "sticker" : "emoji";
}

/** The info fields a pack image keeps (MSC2545). */
function pickInfo(info) {
    if (!info || typeof info !== "object") return undefined;
    const out = {};
    for (const k of ["w", "h", "mimetype", "size"]) {
        if (info[k] !== undefined && info[k] !== null) out[k] = info[k];
    }
    return Object.keys(out).length ? out : undefined;
}

/** The shortcode-like label of an element: its title, aria-label, alt, or
 *  the data-mx-emoticon attribute, with colons stripped. */
function labelOf(node) {
    if (!node) return "";
    const raw =
        node.getAttribute("title") ||
        node.getAttribute("aria-label") ||
        node.getAttribute("alt") ||
        node.getAttribute("data-mx-emoticon") ||
        "";
    return raw.trim().replace(/^:+|:+$/g, "");
}

function hasPackContent(content) {
    return (
        !!content &&
        typeof content === "object" &&
        !Array.isArray(content) &&
        (content.pack !== undefined || content.images !== undefined)
    );
}

/** One pack's content from its stable and legacy state events, merged the way
 *  Zam does: stable wins per key, and an empty stable event deletes the pack
 *  whatever the legacy one holds. Null when neither exists. */
function mergePack(stable, legacy) {
    if (stable == null) return legacy ?? null;
    if (!hasPackContent(stable) || !hasPackContent(legacy)) return stable;
    return {
        ...legacy,
        ...stable,
        pack: { ...legacy.pack, ...stable.pack },
        images: { ...legacy.images, ...stable.images },
    };
}

function isNotFound(e) {
    return (
        !!e &&
        (e.httpStatus === 404 ||
            e.errcode === "M_NOT_FOUND" ||
            (e.data && e.data.errcode === "M_NOT_FOUND"))
    );
}

function el(tag, style, props) {
    const node = document.createElement(tag);
    if (style) node.style.cssText = style;
    if (props) Object.assign(node, props);
    return node;
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export function onload(zam) {
    zam.settings.define(SETTINGS);
    const setting = (k) => zam.settings.get(k, true);
    const client = () => zam.unsafe.getClient();

    // ----- Matrix helpers (live SDK objects stay inside this block) -----

    function roomState(room) {
        try {
            return room.getLiveTimeline().getState("f") || room.currentState;
        } catch {
            return room.currentState;
        }
    }

    /** Every pack in a room as { stateKey, content }, stable and legacy
     *  events merged per state key. */
    function roomPacks(room) {
        const st = roomState(room);
        const byKey = new Map();
        const collect = (type, field) => {
            const evs = st ? st.getStateEvents(type) : [];
            for (const ev of Array.isArray(evs) ? evs : evs ? [evs] : []) {
                const key = ev.getStateKey() || "";
                const entry = byKey.get(key) || {};
                entry[field] = ev.getContent() || {};
                byKey.set(key, entry);
            }
        };
        collect(ROOM_PACK_TYPE, "stable");
        collect(LEGACY_ROOM_PACK_TYPE, "legacy");
        return [...byKey].map(([stateKey, entry]) => ({
            stateKey,
            content: mergePack(entry.stable, entry.legacy) || {},
        }));
    }

    /** Destinations the user can write to: personal pack first, then every
     *  pack in joined spaces, then joined rooms. A writable room with no pack
     *  yet gets one entry for a new default pack (state key ""). */
    function listDestinations() {
        const c = client();
        if (!c) return [];
        const me = c.getUserId();
        const dests = [
            {
                id: USER_DEST,
                kind: "user",
                label: "My Emojis",
                sub: "Personal pack",
            },
        ];
        const rooms = c
            .getRooms()
            .filter((r) => r.getMyMembership() === "join")
            .filter((r) => {
                const st = roomState(r);
                return st && st.maySendStateEvent(ROOM_PACK_TYPE, me);
            })
            .sort((a, b) => {
                const sa = a.isSpaceRoom() ? 0 : 1;
                const sb = b.isSpaceRoom() ? 0 : 1;
                return sa - sb || (a.name || "").localeCompare(b.name || "");
            });
        for (const room of rooms) {
            const kind = room.isSpaceRoom() ? "Space" : "Room";
            const roomName = room.name || room.roomId;
            const packs = roomPacks(room);
            if (packs.length === 0) {
                dests.push({
                    id: room.roomId + "|",
                    kind: "room",
                    roomId: room.roomId,
                    stateKey: "",
                    label: roomName,
                    sub: kind + " · new pack",
                    newPackName: roomName + " Emojis",
                });
                continue;
            }
            for (const pack of packs) {
                const stateKey = pack.stateKey;
                const packName =
                    (pack.content.pack && pack.content.pack.display_name) ||
                    stateKey ||
                    roomName + " Emojis";
                dests.push({
                    id: room.roomId + "|" + stateKey,
                    kind: "room",
                    roomId: room.roomId,
                    stateKey,
                    label: roomName,
                    sub: packs.length > 1 ? kind + " · " + packName : kind,
                    newPackName: packName,
                });
            }
        }
        return dests;
    }

    async function readPack(dest) {
        const c = client();
        if (dest.kind === "user") {
            const ev = c.getAccountData(USER_PACK_TYPE);
            return (ev && ev.getContent()) || {};
        }
        // A missing event is fine; any other failure must stop the write, or
        // an unreadable pack would be overwritten with just the new image.
        const read = (type) =>
            c.getStateEvent(dest.roomId, type, dest.stateKey).catch((e) => {
                if (isNotFound(e)) return null;
                throw e;
            });
        const [stable, legacy] = await Promise.all([
            read(ROOM_PACK_TYPE),
            read(LEGACY_ROOM_PACK_TYPE),
        ]);
        return mergePack(stable, legacy) || {};
    }

    /** Rooms always get the stable type. readPack has already merged a
     *  legacy-only pack's images in, so the write copies them across. */
    async function writePack(dest, content) {
        const c = client();
        if (dest.kind === "user") {
            await c.setAccountData(USER_PACK_TYPE, content);
        } else {
            await c.sendStateEvent(
                dest.roomId,
                ROOM_PACK_TYPE,
                content,
                dest.stateKey,
            );
        }
    }

    /** A plain-HTTP thumbnail URL for an mxc, the same shape the app uses for
     *  its own emoji pickers. Null when it is not an mxc or not logged in. */
    function mxcPreview(mxc) {
        const m = /^mxc:\/\/([^/]+)\/([^/?#]+)$/.exec(mxc || "");
        const c = client();
        if (!m || !c) return null;
        return (
            c.getHomeserverUrl() +
            "/_matrix/client/v1/media/thumbnail/" +
            encodeURIComponent(m[1]) +
            "/" +
            encodeURIComponent(m[2]) +
            "?width=" +
            PREVIEW_PX +
            "&height=" +
            PREVIEW_PX +
            "&method=scale&animated=true"
        );
    }

    // ----- Candidates from the host -----

    /** The host's candidates for a message or row, minus the kinds the user
     *  turned off, each tagged with its room. */
    function usableCandidates(roomId, eventId) {
        let raw = [];
        try {
            raw = zam.matrix.getEventImages(roomId, eventId) || [];
        } catch {
            return [];
        }
        const seen = new Set();
        const out = [];
        for (const c of raw) {
            if (!c || (!c.mxc && !c.sourceEventId)) continue;
            if (c.kind === "reaction" && !setting("reactions")) continue;
            const key = [
                c.kind,
                c.mxc || c.sourceEventId,
                c.shortcode || "",
            ].join("|");
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ ...c, roomId });
        }
        return out;
    }

    function roomIdOf(row) {
        const marked = row.querySelector("[data-sticker-room-id]");
        const fromRow = marked && marked.getAttribute("data-sticker-room-id");
        return fromRow || zam.navigation.getActiveRoomId() || null;
    }

    /** The candidate a pointer at `target` means, or null. Only timeline rows
     *  count, so the emoji picker and pack settings are left alone. */
    function candidateAt(target) {
        if (!(target instanceof Element)) return null;
        const row = target.closest("[data-event-id]");
        if (!row) return null;
        const eventId = row.getAttribute("data-event-id");
        const roomId = eventId ? roomIdOf(row) : null;
        if (!roomId) return null;
        const cands = usableCandidates(roomId, eventId);
        if (cands.length === 0) return null;
        const within = (node) => (node && row.contains(node) ? node : null);

        // A sticker dropped onto the message.
        const dropped = within(
            target.closest("[" + DROPPED_STICKER_ATTR + "]"),
        );
        if (dropped) {
            const src = dropped.getAttribute(DROPPED_STICKER_ATTR);
            const hit = cands.find(
                (c) => c.kind === "attachedSticker" && c.sourceEventId === src,
            );
            if (hit) return hit;
        }

        // A reaction button, matched by its shortcode; an inline emoji by its.
        const button = within(target.closest("button"));
        const image = within(
            target.closest("img, [role='img'], [data-mx-emoticon]"),
        );
        const label = labelOf(image) || (button ? labelOf(button) : "");
        if (label) {
            const kind = button ? "reaction" : "emoticon";
            const hit = cands.find(
                (c) => c.kind === kind && c.shortcode === label,
            );
            if (hit) return hit;
        }

        // The message's own sticker (its image, not an emoji or a reaction).
        if (image && !button && !image.hasAttribute("data-mx-emoticon")) {
            const sticker = cands.find((c) => c.kind === "sticker");
            if (sticker) return sticker;
        }

        // Unlabelled small image with exactly one candidate: that one.
        if (image && cands.length === 1) {
            const r = image.getBoundingClientRect();
            if (r.width <= SMALL_IMAGE_PX && r.height <= SMALL_IMAGE_PX) {
                return cands[0];
            }
        }
        return null;
    }

    // ----- Popover UI -----

    let popover = null;
    let lastOpen = 0;
    // Preview object URLs for encrypted media; revoked when the popover goes.
    let previewGen = 0;
    const blobUrls = new Set();

    function closePopover() {
        previewGen++;
        for (const url of blobUrls) URL.revokeObjectURL(url);
        blobUrls.clear();
        if (popover) popover.dispose();
        popover = null;
    }

    /** Point `img` at a preview of `cand`: its mxc thumbnail, or a decrypted
     *  copy of the encrypted media. */
    function loadPreview(cand, img) {
        const gen = previewGen;
        const direct = cand.mxc ? mxcPreview(cand.mxc) : null;
        if (direct) {
            img.src = direct;
            return;
        }
        if (!cand.sourceEventId) return;
        zam.matrix
            .getMedia(cand.roomId, cand.sourceEventId)
            .then(({ blob }) => {
                if (gen !== previewGen) return;
                const url = URL.createObjectURL(blob);
                blobUrls.add(url);
                img.src = url;
            })
            .catch(() => {
                img.title = "Preview unavailable";
            });
    }

    const INPUT_STYLE =
        "width:100%;box-sizing:border-box;padding:6px 8px;border-radius:4px;border:1px solid var(--zam-divider);background:var(--zam-bg-dark);color:var(--zam-text-primary);font:inherit;font-size:14px;outline:none;";

    function renderSteal(root, cand, candidates) {
        root.style.cssText =
            "width:300px;max-width:calc(100vw - 16px);padding:12px;display:flex;flex-direction:column;gap:10px;color:var(--zam-text-primary);font-size:14px;";

        // Several candidates (from the message action): pick one first.
        if (candidates && candidates.length > 1) {
            const grid = el(
                "div",
                "display:flex;flex-wrap:wrap;gap:6px;padding-bottom:8px;border-bottom:1px solid var(--zam-divider);",
            );
            for (const c of candidates) {
                const active = c === cand;
                const b = el(
                    "button",
                    "padding:4px;border-radius:6px;cursor:pointer;background:" +
                        (active ? "var(--zam-bg-hover)" : "transparent") +
                        ";border:1px solid " +
                        (active
                            ? "rgb(var(--zam-accent-rgb))"
                            : "transparent") +
                        ";",
                    { type: "button", title: c.shortcode || c.body || "" },
                );
                const thumb = el(
                    "img",
                    "width:28px;height:28px;object-fit:contain;display:block;",
                    { alt: "" },
                );
                loadPreview(c, thumb);
                b.appendChild(thumb);
                b.addEventListener("click", () => {
                    root.replaceChildren();
                    renderSteal(root, c, candidates);
                });
                grid.appendChild(b);
            }
            root.appendChild(grid);
        }

        // Header: preview + shortcode field.
        const shortcode = defaultShortcode(cand);
        const head = el("div", "display:flex;align-items:center;gap:10px;");
        const preview = el(
            "img",
            "width:48px;height:48px;object-fit:contain;flex-shrink:0;border-radius:4px;background:var(--zam-bg-dark);",
            { alt: shortcode },
        );
        loadPreview(cand, preview);
        head.appendChild(preview);
        const fieldWrap = el(
            "label",
            "flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;",
        );
        fieldWrap.appendChild(
            el(
                "span",
                "font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.02em;color:var(--zam-text-secondary);",
                { textContent: "Shortcode" },
            ),
        );
        const input = el("input", INPUT_STYLE, {
            value: shortcode,
            spellcheck: false,
            autocomplete: "off",
        });
        input.setAttribute("autocapitalize", "off");
        fieldWrap.appendChild(input);
        head.appendChild(fieldWrap);
        root.appendChild(head);

        // Destination list (filterable when long).
        const dests = listDestinations();
        let selected =
            dests.find(
                (d) => d.id === zam.storage.get("lastDest", USER_DEST),
            ) || dests[0];

        root.appendChild(
            el(
                "span",
                "font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.02em;color:var(--zam-text-secondary);",
                { textContent: "Add to" },
            ),
        );
        let filter = null;
        if (dests.length > 6) {
            filter = el("input", INPUT_STYLE, {
                placeholder: "Search rooms and spaces",
            });
            root.appendChild(filter);
        }
        const list = el(
            "div",
            "display:flex;flex-direction:column;gap:2px;max-height:216px;overflow-y:auto;overscroll-behavior:contain;",
            { role: "listbox" },
        );
        root.appendChild(list);

        const status = el(
            "div",
            "font-size:12px;min-height:0;color:var(--zam-text-secondary);",
        );
        root.appendChild(status);

        const actions = el(
            "div",
            "display:flex;justify-content:flex-end;gap:8px;",
        );
        const cancel = el(
            "button",
            "padding:6px 12px;border-radius:4px;border:0;background:transparent;color:var(--zam-text-primary);cursor:pointer;font:inherit;",
            { type: "button", textContent: "Cancel" },
        );
        const submit = el(
            "button",
            "padding:6px 14px;border-radius:4px;border:0;background:rgb(var(--zam-accent-fill-rgb, var(--zam-accent-rgb)));color:#fff;cursor:pointer;font:inherit;font-weight:600;",
            { type: "button", textContent: "Steal" },
        );
        actions.append(cancel, submit);
        root.appendChild(actions);

        let confirmOverwrite = false;
        let busy = false;
        const setStatus = (text, tone) => {
            status.textContent = text || "";
            status.style.color =
                tone === "error"
                    ? "rgb(var(--zam-danger-rgb))"
                    : tone === "warn"
                      ? "rgb(var(--zam-warning-rgb))"
                      : "var(--zam-text-secondary)";
        };
        const resetConfirm = () => {
            confirmOverwrite = false;
            submit.textContent = "Steal";
            setStatus("");
        };

        function drawList() {
            const q = filter ? filter.value.trim().toLowerCase() : "";
            list.replaceChildren();
            for (const d of dests) {
                if (
                    q &&
                    d.kind !== "user" &&
                    !(d.label + " " + d.sub).toLowerCase().includes(q)
                ) {
                    continue;
                }
                const active = d === selected;
                const row = el(
                    "button",
                    "display:flex;flex-direction:column;align-items:flex-start;gap:1px;width:100%;text-align:left;padding:6px 8px;border-radius:4px;border:0;cursor:pointer;font:inherit;color:var(--zam-text-primary);background:" +
                        (active ? "var(--zam-bg-hover)" : "transparent") +
                        ";box-shadow:" +
                        (active
                            ? "inset 3px 0 0 rgb(var(--zam-accent-rgb))"
                            : "none") +
                        ";",
                    { type: "button" },
                );
                row.setAttribute("role", "option");
                row.setAttribute("aria-selected", String(active));
                row.appendChild(
                    el(
                        "span",
                        "font-weight:600;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;",
                        {
                            textContent: d.label,
                        },
                    ),
                );
                row.appendChild(
                    el("span", "font-size:12px;color:var(--zam-text-muted);", {
                        textContent: d.sub,
                    }),
                );
                row.addEventListener("click", () => {
                    selected = d;
                    resetConfirm();
                    drawList();
                });
                list.appendChild(row);
            }
            if (!list.firstChild) {
                list.appendChild(
                    el("div", "padding:6px 8px;color:var(--zam-text-muted);", {
                        textContent: "No matches",
                    }),
                );
            }
        }
        drawList();
        if (filter) filter.addEventListener("input", drawList);
        input.addEventListener("input", resetConfirm);

        async function doSteal() {
            if (busy || !selected) return;
            const name = input.value.trim().replace(/^:+|:+$/g, "");
            if (!SHORTCODE_RE.test(name)) {
                setStatus(
                    "Use only letters, numbers, dots, underscores, pluses, and hyphens.",
                    "error",
                );
                return;
            }
            busy = true;
            submit.disabled = true;
            submit.style.opacity = "0.6";
            try {
                const dest = selected;
                const current = await readPack(dest);
                const images = { ...(current.images || {}) };
                const existing = images[name];
                if (cand.mxc && existing && existing.url === cand.mxc) {
                    setStatus(
                        ":" + name + ": is already in that pack.",
                        "warn",
                    );
                    return;
                }
                if (existing && !confirmOverwrite) {
                    confirmOverwrite = true;
                    submit.textContent = "Replace";
                    setStatus(
                        ":" +
                            name +
                            ": already exists there. Press Replace to overwrite it, or pick another name.",
                        "warn",
                    );
                    return;
                }
                let mxc = cand.mxc;
                let info = pickInfo(cand.info);
                if (!mxc) {
                    // Encrypted media: a plaintext copy gives a usable mxc.
                    const media = await zam.matrix.getMedia(
                        cand.roomId,
                        cand.sourceEventId,
                    );
                    const type =
                        media.mimetype ||
                        media.blob.type ||
                        "application/octet-stream";
                    const up = await zam.matrix.uploadMedia(media.blob, {
                        name,
                        type,
                    });
                    mxc = up.mxcUrl;
                    info = {
                        ...(info || {}),
                        mimetype: type,
                        size: media.blob.size,
                    };
                }
                if (existing && existing.url === mxc) {
                    setStatus(
                        ":" + name + ": is already in that pack.",
                        "warn",
                    );
                    return;
                }
                const sticker =
                    cand.kind === "sticker" || cand.kind === "attachedSticker";
                const image = {
                    url: mxc,
                    usage: [sticker ? "sticker" : "emoticon"],
                };
                if (info) image.info = info;
                images[name] = image;
                const pack = { ...(current.pack || {}) };
                if (!pack.display_name) {
                    pack.display_name =
                        dest.kind === "user" ? "My Emojis" : dest.newPackName;
                }
                await writePack(dest, { ...current, pack, images });
                zam.storage.set("lastDest", dest.id);
                closePopover();
                zam.ui.notify({
                    body:
                        "Added :" +
                        name +
                        ": to " +
                        (dest.kind === "user" ? "your emojis" : dest.label),
                });
            } catch (e) {
                const code = e && (e.errcode || (e.data && e.data.errcode));
                setStatus(
                    code === "M_FORBIDDEN"
                        ? "You don't have permission to edit that pack."
                        : "Couldn't add emoji: " + ((e && e.message) || e),
                    "error",
                );
            } finally {
                busy = false;
                submit.disabled = false;
                submit.style.opacity = "";
            }
        }

        submit.addEventListener("click", doSteal);
        cancel.addEventListener("click", closePopover);
        input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                doSteal();
            }
        });

        // Don't pop the soft keyboard on touch; focus the field on desktop.
        if (!matchMedia("(pointer: coarse)").matches) {
            requestAnimationFrame(() => {
                input.focus();
                input.select();
            });
        }
    }

    function openSteal(cand, anchor, candidates) {
        if (!client()) return;
        const now = Date.now();
        if (now - lastOpen < 700) return; // long-press + Android contextmenu
        lastOpen = now;
        closePopover();
        popover = zam.ui.openPopover({
            anchor,
            render(root) {
                renderSteal(root, cand, candidates);
            },
        });
    }

    // ----- Gestures (document, capture phase) -----

    let press = null; // { timer, x, y, fired }

    function cancelPress() {
        if (press && press.timer) clearTimeout(press.timer);
        press = null;
    }

    function onContextMenu(e) {
        const found = candidateAt(e.target);
        if (!found) return;
        // Android fires contextmenu on long-press too; honor the touch setting.
        const touchy =
            press !== null || matchMedia("(pointer: coarse)").matches;
        if (!setting(touchy ? "longPress" : "rightClick")) return;
        e.preventDefault();
        e.stopPropagation();
        openSteal(found, e.target, [found]);
    }

    function onTouchStart(e) {
        cancelPress();
        if (!setting("longPress") || e.touches.length !== 1) return;
        const target = e.target;
        const found = candidateAt(target);
        if (!found) return;
        // Keep the row's long-press menu, swipe and double-tap, the reaction
        // "who reacted" sheet, and link-copy from arming for this press.
        e.stopPropagation();
        const t = e.touches[0];
        press = { x: t.clientX, y: t.clientY, fired: false, timer: null };
        press.timer = setTimeout(() => {
            if (!press) return;
            press.timer = null;
            press.fired = true;
            navigator.vibrate && navigator.vibrate(50);
            openSteal(found, target, [found]);
        }, LONG_PRESS_MS);
    }

    function onTouchMove(e) {
        if (!press || !press.timer) return;
        const t = e.touches[0];
        if (
            Math.hypot(t.clientX - press.x, t.clientY - press.y) >
            MOVE_TOLERANCE_PX
        ) {
            clearTimeout(press.timer);
            press.timer = null;
        }
    }

    function onTouchEnd(e) {
        if (press && press.fired) {
            // Swallow the tap that ends the long-press (reaction toggle, row
            // select) — the popover is already open.
            e.preventDefault();
            e.stopPropagation();
        }
        cancelPress();
    }

    const opts = { capture: true };
    const touchOpts = { capture: true, passive: false };
    document.addEventListener("contextmenu", onContextMenu, opts);
    document.addEventListener("touchstart", onTouchStart, touchOpts);
    document.addEventListener("touchmove", onTouchMove, opts);
    document.addEventListener("touchend", onTouchEnd, touchOpts);
    document.addEventListener("touchcancel", cancelPress, opts);

    // No iOS image callout / Android image drag on stealable emoji and stickers.
    const style = document.createElement("style");
    style.textContent =
        "[data-event-id] img[data-mx-emoticon],[data-event-id] button img,[data-event-id] [" +
        DROPPED_STICKER_ATTR +
        "] img{-webkit-touch-callout:none;-webkit-user-drag:none;}";
    document.head.appendChild(style);

    teardown = () => {
        cancelPress();
        closePopover();
        document.removeEventListener("contextmenu", onContextMenu, opts);
        document.removeEventListener("touchstart", onTouchStart, touchOpts);
        document.removeEventListener("touchmove", onTouchMove, opts);
        document.removeEventListener("touchend", onTouchEnd, touchOpts);
        document.removeEventListener("touchcancel", cancelPress, opts);
        style.remove();
    };

    // ----- Message action (keyboard / discoverability fallback) -----

    function rowFor(eventId) {
        return document.querySelector(
            '[data-event-id="' + CSS.escape(eventId) + '"]',
        );
    }

    zam.messages.addAction({
        id: "steal-emoji",
        label: "Steal emoji / sticker",
        icon: ICON,
        when({ roomId, eventId }) {
            if (!setting("messageAction")) return false;
            return usableCandidates(roomId, eventId).length > 0;
        },
        onSelect({ roomId, eventId }) {
            const cands = usableCandidates(roomId, eventId);
            const row = rowFor(eventId);
            if (cands.length === 0 || !row) {
                zam.ui.notify({
                    body: "No custom emoji or sticker found in that message.",
                });
                return;
            }
            // Menu may still be closing; defer so our popover isn't superseded.
            setTimeout(() => openSteal(cands[0], row, cands), 0);
        },
    });
}

let teardown = null;

export function onunload() {
    if (teardown) teardown();
    teardown = null;
}
