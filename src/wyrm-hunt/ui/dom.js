// Small DOM and storage helpers.

export const $ = (id) => document.getElementById(id);
export function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs)
        for (const k of Object.keys(attrs)) {
            if (k === "className") node.className = attrs[k];
            else node.setAttribute(k, attrs[k]);
        }
    if (text !== undefined) node.textContent = text;
    return node;
}
export function storeGet(key) {
    try {
        return window.localStorage.getItem(key);
    } catch (_) {
        return null;
    }
}
export function storeSet(key, value) {
    try {
        window.localStorage.setItem(key, value);
    } catch (_) {}
}
export function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (ch) => "&#" + ch.charCodeAt(0) + ";");
}
