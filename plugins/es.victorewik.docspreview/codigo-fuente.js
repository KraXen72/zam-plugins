import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import * as pdfWorker from "pdfjs-dist/legacy/build/pdf.worker.mjs";
import { renderAsync } from "docx-preview";
import JSZip from "jszip";
import { odtPage } from "./odt.js";
import { officeBlocks, sheets, SHEETS, WORD, OTHER, ODF } from "./office.js";

globalThis.pdfjsWorker = pdfWorker; // todo en un solo archivo, sin cargar nada de fuera

const MAX_BYTES = 30 * 1024 * 1024;
const MAX_PAGES = 100;
const AUTO_TEXT = 1024 * 1024; // más grande: la tarjeta no descarga sola, y no se edita
const AUTO_DOC = 8 * 1024 * 1024;
const TEXT_EXT = /\.(txt|md|markdown|json|html?|xml|csv|tsv|log|ya?ml|toml|ini|conf|cfg|env|[cm]?js|jsx|tsx?|fdf|xfdf|py|sh|bash|java|kt|c|h|cpp|hpp|cs|go|rs|rb|php|lua|sql|css|scss|svelte|vue)$|(^|\/)(Dockerfile|Caddyfile|Makefile)$/i;
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
let closeCurrent = null;

const nameOf = (ev) => String(ev?.content?.filename || ev?.content?.body || "");
const kindOf = (name, mime = "") => {
    const n = name.toLowerCase();
    if (mime === "application/pdf" || n.endsWith(".pdf")) return "pdf";
    if (mime === DOCX || WORD.test(n)) return "docx";
    if (SHEETS.test(n)) return "sheet";
    if (ODF.test(n)) return "odf";
    if (OTHER.test(n)) return "office";
    if (TEXT_EXT.test(n) || /^text\//.test(mime) || mime === "application/json") return "text";
    return null;
};

function fileInfo(zam, roomId, eventId) {
    const ev = zam.matrix.getEvent(roomId, eventId);
    if (!ev || ev.isRedacted || ev.content?.msgtype !== "m.file") return null;
    const name = nameOf(ev);
    const mime = ev.content.info?.mimetype || "";
    const kind = kindOf(name, mime);
    return kind && { name, mime, kind, size: ev.content.info?.size };
}

const cache = new Map(); // últimos adjuntos, para que abrir sea inmediato
function getMedia(zam, roomId, eventId) {
    let p = cache.get(eventId);
    if (!p) {
        p = zam.matrix.getMedia(roomId, eventId);
        cache.set(eventId, p);
        p.catch(() => cache.delete(eventId));
        if (cache.size > 12) cache.delete(cache.keys().next().value);
    }
    return p;
}

const ICONS = {
    file: "M6 3h8l4 4v14H6z M14 3v4h4",
    minus: "M5 12h14",
    plus: "M5 12h14 M12 5v14",
    jump: "M20 5v5a4 4 0 0 1-4 4H5 M9 10l-4 4 4 4",
    download: "M12 4v11 M7 11l5 5 5-5 M5 20h14",
    close: "M6 6l12 12 M18 6L6 18",
};
function icon(name) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: 20, height: 20, fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", ICONS[name]);
    svg.append(path);
    svg.style.flexShrink = "0";
    return svg;
}

const make = (tag, css, text) => {
    const el = document.createElement(tag);
    if (css) el.style.cssText = css;
    if (text !== undefined) el.textContent = text;
    return el;
};
const BUTTON = "display:flex;align-items:center;justify-content:center;flex-shrink:0;min-width:34px;height:34px;padding:0 6px;border:0;border-radius:6px;background:transparent;color:var(--zam-text-secondary,#555);font:inherit;font-size:13px;cursor:pointer";

/** Texto UTF-8, recordando BOM y saltos de Windows para devolver el archivo igual. */
async function readText(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    let text, editable = true;
    try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
        text = new TextDecoder().decode(bytes);
        editable = false; // otra codificación: guardar lo estropearía
    }
    if (text.includes("\0")) editable = false;
    return { text, editable, bom, crlf: text.includes("\r\n") };
}

function table(rows) {
    const t = make("table", "border-collapse:collapse;background:#fff;color:#000;font-size:12px;text-align:left");
    for (const r of rows) {
        const tr = t.insertRow();
        for (const c of r) {
            const td = tr.insertCell();
            td.textContent = c;
            td.style.cssText = "border:1px solid #ccc;padding:2px 6px;white-space:nowrap";
        }
    }
    return t;
}

/** Pinta los bloques como una hoja blanca. */
function paper(blocks) {
    const page = make("div", "box-sizing:border-box;max-width:800px;margin:8px auto;padding:20px;background:#fff;color:#111;text-align:left;overflow-wrap:anywhere");
    for (const b of blocks) {
        if (b.h !== undefined) page.append(make("h3", "margin:18px 0 8px;font-size:17px;border-bottom:1px solid #ddd", b.h));
        else if (b.p !== undefined) page.append(make("p", "margin:6px 0;white-space:pre-wrap", b.p));
        else if (b.rows) {
            const wrap = make("div", "overflow:auto;margin:8px 0");
            wrap.append(table(b.rows));
            page.append(wrap);
        } else if (b.img) {
            const img = make("img", "display:block;max-width:100%;margin:8px auto");
            img.src = b.img;
            page.append(img);
        }
    }
    if (!blocks.length) page.append(make("p", "", "No se ha encontrado texto ni imágenes que mostrar."));
    return page;
}

/**
 * Un solo motor para la mini vista y la pantalla completa: pinta el documento en
 * `host` (de ancho fijo `width`; el zoom lo escala). Devuelve la limpieza.
 */
async function renderDoc(blob, info, host, { width, mini, scroller, alive }) {
    host.style.width = width + "px";
    if (info.kind === "pdf") return renderPdf(blob, host, { width, mini, scroller, alive });
    if (info.kind === "docx") return renderDocx(blob, host, width);
    if (info.kind === "sheet") {
        const book = await sheets(blob, mini ? 40 : 500);
        host.append(paper(book.flatMap((h) => [{ h: h.name }, { rows: h.rows }])));
    } else if (info.kind === "odf") {
        const page = await odtPage(blob, info.name);
        // En pequeño, sin las líneas vacías del principio (portadas).
        while (mini && page.firstChild && !page.firstChild.textContent.trim() && !page.firstChild.querySelector?.("img,table")) page.firstChild.remove();
        page.style.margin = "0";
        page.style.maxWidth = "none";
        host.append(page);
    } else if (info.kind === "office") host.append(paper(await officeBlocks(info.name, blob)));
    else {
        const { text } = await readText(mini ? blob.slice(0, 20000) : blob);
        host.append(make("pre", "margin:0;padding:12px;background:#fff;color:#111;font:13px/1.45 monospace;white-space:pre-wrap;overflow-wrap:anywhere;text-align:left", text));
    }
}

async function renderPdf(blob, host, { width, mini, scroller, alive }) {
    const task = pdfjs.getDocument({ data: await blob.arrayBuffer(), isEvalSupported: false, useSystemFonts: true });
    const pdf = await task.promise;
    const total = Math.min(pdf.numPages, mini ? 10 : MAX_PAGES);
    let queue = Promise.resolve();
    // Cada página se dibuja cuando se acerca a la vista.
    const watcher = new IntersectionObserver((entries) => {
        for (const { isIntersecting, target } of entries) {
            if (!isIntersecting) continue;
            watcher.unobserve(target);
            queue = queue.then(async () => {
                if (!alive()) return;
                const page = await pdf.getPage(Number(target.dataset.page));
                const base = page.getViewport({ scale: 1 });
                const vp = page.getViewport({ scale: (width / base.width) * (mini ? 1 : Math.min(window.devicePixelRatio || 1, 2) * 1.25) });
                const canvas = make("canvas", "display:block;width:100%");
                canvas.width = vp.width;
                canvas.height = vp.height;
                await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
                target.style.height = "";
                target.replaceChildren(canvas);
            }).catch(() => {});
        }
    }, { root: scroller, rootMargin: "300px" });
    const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
    for (let i = 1; i <= total && alive(); i++) {
        const slot = make("div", `background:#fff;margin:0 0 8px;height:${(width * first.height) / first.width}px`);
        slot.dataset.page = i;
        host.append(slot);
        watcher.observe(slot);
    }
    if (pdf.numPages > total) host.append(make("p", "text-align:center;font-size:13px", `Se muestran las primeras ${total} páginas.`));
    return () => {
        watcher.disconnect();
        task.destroy();
    };
}

// El DOCX se pinta en un iframe sin scripts y sin red: el archivo puede venir de cualquiera.
async function renderDocx(blob, host, width) {
    const frame = make("iframe", `display:block;width:${width}px;height:200px;border:0;background:#fff;pointer-events:none`);
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.tabIndex = -1;
    const ready = new Promise((r) => (frame.onload = r));
    frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; font-src data: blob:; style-src 'unsafe-inline'"><body style="margin:0">`;
    host.append(frame);
    await ready;
    const doc = frame.contentDocument;
    await renderAsync(blob, doc.body, doc.head, { renderAltChunks: false, useBase64URL: true, ignoreWidth: width < 700 });
    // Después de renderAsync, que vacía el <head>.
    doc.head.append(Object.assign(doc.createElement("style"), { textContent: ".docx-wrapper{padding:0!important;background:#fff!important}.docx-wrapper>section.docx{box-shadow:none!important;min-height:0!important;margin-bottom:8px!important}" + (width < 700 ? ".docx-wrapper>section.docx{padding:32px!important}" : "") }));
    const fit = () => (frame.style.height = doc.body.scrollHeight + "px");
    fit();
    const timer = setTimeout(fit, 500); // imágenes y fuentes
    return () => clearTimeout(timer);
}

/** Tarjeta bajo un mensaje con archivo. Devuelve la limpieza. */
function attachCard(zam, row) {
    const roomId = zam.navigation.getActiveRoomId();
    const eventId = row.dataset.eventId;
    if (!roomId || !eventId) return;
    let dead = false, timer, watcher, card, style, destroy, tries = 0;

    const build = () => {
        if (dead) return;
        const info = fileInfo(zam, roomId, eventId);
        if (!info) {
            // Puede que aún se esté descifrando.
            if (++tries < 4) timer = setTimeout(build, tries * 1500);
            return;
        }
        // La burbuja de Zam; si cambia su marcado, la tarjeta queda bajo el mensaje.
        const bubble = row.querySelector("[data-sticker-surface] .own-bubble, [data-sticker-surface] .other-bubble") || row.querySelector("[data-sticker-surface] > .contents > .contents");
        card = make("div", "box-sizing:border-box;width:320px;max-width:100%;margin-top:6px;border-radius:8px;overflow:hidden;cursor:pointer;text-align:left;background:#fff;color:#222;border:1px solid rgba(0,0,0,.12)");
        if (!bubble) card.style.cssText += ";flex-basis:100%;order:99;margin-left:52px;max-width:calc(100% - 52px)";
        card.setAttribute("role", "button");
        card.tabIndex = 0;
        const body = make("div", "height:220px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#8a8d93 #eee");
        const small = info.size > (info.kind === "text" ? AUTO_TEXT : AUTO_DOC);
        body.append(make("p", "margin:8px;font-size:13px", small ? "Archivo grande: toca para abrir." : "Cargando…"));
        card.title = "Vista previa de " + info.name;
        card.append(body, make("div", "padding:5px 8px;font-size:12px;border-top:1px solid #ddd;text-align:right;color:#555", "⤢ Ampliar"));
        // Que un toque en la tarjeta no active los gestos del mensaje.
        for (const t of ["pointerdown", "touchstart", "touchmove", "touchend", "mousedown", "dblclick", "contextmenu"]) {
            card.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
        }
        const open = (e) => {
            e.preventDefault();
            e.stopPropagation();
            openViewer(zam, roomId, eventId);
        };
        card.addEventListener("click", open);
        card.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && open(e));
        if (!bubble) style = zam.dom.style(row, { "flex-wrap": "wrap" });
        (bubble || row).append(card);
        if (small) return;
        watcher = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) return;
            watcher.disconnect();
            (async () => {
                const { blob } = await getMedia(zam, roomId, eventId);
                if (dead) return;
                const host = make("div", "text-align:left");
                const width = info.kind === "text" || info.kind === "sheet" ? 480 : 640;
                body.replaceChildren(host);
                host.style.zoom = body.clientWidth / width || 0.5;
                destroy = await renderDoc(blob, info, host, { width, mini: true, scroller: body, alive: () => !dead });
                if (dead) destroy?.();
            })().catch(() => body.replaceChildren(make("p", "margin:8px;font-size:13px", "Toca para abrir.")));
        }, { rootMargin: "200px" });
        watcher.observe(card);
    };
    build();
    return () => {
        dead = true;
        clearTimeout(timer);
        watcher?.disconnect();
        destroy?.();
        card?.remove();
        style?.dispose();
    };
}

function renderEditor(zam, roomId, info, file, box, bar, state) {
    const area = make("textarea", "box-sizing:border-box;width:100%;height:100%;border:0;padding:12px;background:var(--zam-bg,#fff);color:var(--zam-text-primary,#222);font:13px/1.5 monospace;white-space:pre;resize:none");
    area.spellcheck = false;
    area.value = file.text;
    area.readOnly = !file.editable;
    box.append(area);
    if (!file.editable) return;

    const original = area.value;
    const LABEL = window.innerWidth < 520 ? "Enviar" : "Guardar y enviar";
    const save = make("button", BUTTON + ";background:var(--zam-accent-fill,#5c6db1);color:#fff;padding:0 10px;white-space:nowrap", LABEL);
    save.disabled = true;
    save.style.opacity = ".5";
    let armed = false, sending = false;
    const reset = () => {
        armed = false;
        save.textContent = LABEL;
        save.disabled = sending || area.value === original;
        save.style.opacity = save.disabled ? ".5" : "1";
    };
    area.addEventListener("input", () => {
        state.dirty = area.value !== original;
        reset();
    });
    save.onclick = async () => {
        if (!armed) {
            armed = true;
            const room = zam.matrix.getRoomSummary(roomId)?.name || "este chat";
            save.textContent = `¿Enviar a ${room.slice(0, 20)}?`;
            return;
        }
        sending = true;
        save.disabled = true;
        save.textContent = "Enviando…";
        try {
            const sent = area.value;
            const text = (file.bom ? "\ufeff" : "") + (file.crlf ? sent.replace(/\n/g, "\r\n") : sent);
            const type = info.mime || "text/plain";
            await zam.matrix.sendMedia(roomId, new Blob([text], { type }), { name: info.name, type, msgtype: "m.file" });
            state.dirty = false;
            state.close();
            zam.ui.notify({ title: "Vista previa", body: "Versión enviada: " + info.name });
        } catch (e) {
            sending = false;
            reset();
            zam.ui.notify({ title: "No se pudo enviar", body: String(e?.message || e) });
        }
    };
    bar.prepend(save);
}

function openViewer(zam, roomId, eventId) {
    if (closeCurrent && closeCurrent() === false) return;
    let open = true;
    let destroy;
    const state = { dirty: false };
    let overlay;
    const close = () => {
        if (!open) return;
        open = false;
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("beforeunload", onLeave);
        destroy?.();
        overlay?.dispose();
        closeCurrent = null;
    };
    const onKey = (e) => {
        if (e.key === "Escape") { e.stopPropagation(); tryClose(); }
    };
    const onLeave = (e) => { if (state.dirty) e.preventDefault(); };
    let closeButton, warned = false;
    const tryClose = () => {
        if (state.dirty && !warned) {
            warned = true;
            closeButton.textContent = "¿Descartar cambios?";
            setTimeout(() => { warned = false; closeButton.replaceChildren(icon("close")); }, 3000);
            return false;
        }
        close();
        return true;
    };
    state.close = close;
    closeCurrent = tryClose;
    window.addEventListener("beforeunload", onLeave);
    window.addEventListener("keydown", onKey, true);

    overlay = zam.ui.addOverlay({
        interactive: true,
        render(el) {
            const name = nameOf(zam.matrix.getEvent(roomId, eventId)) || "Documento";
            const root = document.createElement("div");
            root.style.cssText = "position:fixed;inset:0;display:flex;flex-direction:column;background:#2b2d31;color:#fff;pointer-events:auto;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)";
            root.style.cssText += ";background:var(--zam-bg-tertiary,#e9eaee);color:var(--zam-text-primary,#222);font-family:var(--zam-font-family,inherit);padding-top:0";
            // Cabecera como la de una sala: nombre a la izquierda, acciones a la derecha.
            const bar = make("div", "display:flex;align-items:center;gap:2px;flex-shrink:0;min-height:48px;padding:env(safe-area-inset-top) 8px 0 16px;background:var(--zam-bg,#fff);border-bottom:1px solid var(--zam-divider,#ddd);box-shadow:0 1px 2px rgba(0,0,0,.06)");
            const fileIcon = icon("file");
            fileIcon.style.marginRight = "8px";
            fileIcon.style.color = "var(--zam-text-muted,#777)";
            const title = make("div", "flex:1;min-width:0;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis", name);
            title.title = name;
            const actions = make("div", "display:flex;align-items:center;gap:2px");
            bar.append(fileIcon, title, actions);
            const box = make("div", "flex:1;min-height:0;overflow:auto;padding:8px 6px");
            const status = make("p", "text-align:center", "Cargando…");
            box.append(status);
            const button = (content, hint, onclick) => {
                const b = make("button", BUTTON);
                b.append(content);
                b.title = hint;
                b.setAttribute("aria-label", hint);
                b.onmouseenter = () => (b.style.background = "var(--zam-bg-hover,#eee)");
                b.onmouseleave = () => (b.style.background = "transparent");
                b.onclick = onclick;
                actions.append(b);
                return b;
            };
            let zoom = 1, host, area;
            const setZoom = (z) => {
                zoom = Math.min(3, Math.max(0.5, Math.round(z * 100) / 100));
                percent.textContent = Math.round(zoom * 100) + "%";
                if (host) host.style.zoom = zoom;
                if (area) area.style.fontSize = 13 * zoom + "px";
            };
            button(icon("minus"), "Alejar", () => setZoom(zoom - 0.25));
            const percent = button("100%", "Restablecer zoom", () => setZoom(1));
            button(icon("plus"), "Acercar", () => setZoom(zoom + 0.25));
            button(icon("jump"), "Ir al mensaje", () => {
                if (tryClose()) zam.navigation.openRoom(roomId, { eventId });
            });
            button(icon("download"), "Descargar", async () => {
                const { blob } = await getMedia(zam, roomId, eventId);
                const url = URL.createObjectURL(blob);
                Object.assign(document.createElement("a"), { href: url, download: name }).click();
                setTimeout(() => URL.revokeObjectURL(url), 60000);
            });
            closeButton = button(icon("close"), "Cerrar", tryClose);
            root.append(bar, box);
            el.append(root);

            (async () => {
                const { blob, mimetype } = await getMedia(zam, roomId, eventId);
                if (!open) return;
                const kind = kindOf(name, mimetype);
                if (!kind) throw new Error("Este tipo de archivo todavía no se puede previsualizar.");
                if (blob.size > MAX_BYTES) throw new Error("El archivo pesa más de 30 MB; descárgalo.");
                status.remove();
                if (kind === "text") {
                    const file = await readText(blob);
                    if (!open) return;
                    if (blob.size > AUTO_TEXT) file.editable = false;
                    renderEditor(zam, roomId, { name, mime: mimetype }, file, box, actions, state);
                    area = box.querySelector("textarea");
                    area.style.borderRadius = "8px";
                } else {
                    host = make("div", "margin:0 auto;text-align:left");
                    box.append(host);
                    const width = Math.min(box.clientWidth - 12, 820);
                    destroy = await renderDoc(blob, { name, kind }, host, { width, mini: false, scroller: box, alive: () => open });
                    if (!open) destroy?.();
                }
            })().catch((e) => {
                if (!open) return;
                status.textContent = "No se pudo abrir: " + (e?.message || e);
                box.prepend(status);
            });
            return () => root.remove();
        },
    });
}

export function onload(zam) {
    zam.messages.addAction({
        id: "vista-previa",
        label: "Vista previa",
        when: ({ roomId, eventId }) => !!fileInfo(zam, roomId, eventId),
        onSelect: ({ roomId, eventId }) => openViewer(zam, roomId, eventId),
    });
    zam.dom.observe('[data-zam-region="timeline"] [data-event-id]', { added: (row) => attachCard(zam, row) });
}

export function onunload() {
    closeCurrent?.();
    closeCurrent = null;
    cache.clear();
}
