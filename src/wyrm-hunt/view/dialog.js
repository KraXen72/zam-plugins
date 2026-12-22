// The behaviour every modal dialog shares: the rules, card details, the move history...
import { onCleanup, onMount } from "solid-js";

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Makes the element given to the returned ref behave as a modal dialog while the calling
 * component lives: focus moves in and stays in, Escape closes, and on close the focus goes
 * back to what had it before.
 */
export function useDialog(close) {
    const opener = document.activeElement;
    let dialog;
    const keys = (e) => {
        if (e.key === "Escape") {
            e.preventDefault();
            close();
        } else if (e.key === "Tab") {
            const items = Array.from(dialog.querySelectorAll(FOCUSABLE)).filter((el) => el.checkVisibility());
            const at = items.indexOf(document.activeElement);
            // inside the dialog the browser moves the focus itself; only its ends wrap
            if (at !== -1 && at !== (e.shiftKey ? 0 : items.length - 1)) return;
            e.preventDefault();
            (items[e.shiftKey ? items.length - 1 : 0] || dialog).focus();
        }
    };
    onMount(() => {
        (dialog.querySelector(FOCUSABLE) || dialog).focus();
        document.addEventListener("keydown", keys);
    });
    onCleanup(() => {
        document.removeEventListener("keydown", keys);
        if (opener && opener.isConnected) opener.focus();
    });
    return (el) => (dialog = el);
}
