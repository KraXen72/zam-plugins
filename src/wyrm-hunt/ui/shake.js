// Whether heavy blows and roars shake the board's camera: the player's choice, kept on this device.
import { storeGet, storeSet } from "./dom.js";

const KEY = "zam.wyrm-hunt.shake";

/** On until the player turns it off, unless their system asks for less motion. */
export function shakeEnabled() {
    const chosen = storeGet(KEY);
    if (chosen) return chosen === "1";
    return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function setShakeEnabled(on) {
    storeSet(KEY, on ? "1" : "0");
}
