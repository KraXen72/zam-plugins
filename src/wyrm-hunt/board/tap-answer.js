// What the board says to a tap that does nothing: a short tag over the hex, which turns red for a moment. Both
// boards show it with this; the full sentence stands in the rail (see explain in ui/choices.js).

import { lessMotion } from "../motion.js";

/** How high over the middle of its hex the tag stands, in units: over the feet of a figure, under his own tag. */
export const ANSWER_HEIGHT = 0.5;
/** Seconds the tag stays. Its styles (.board-answer) fade it out by then. */
const LASTS = 2.6;
/** Seconds until the red is at its height, until the flash has sunk to its glow, and until that fades and is gone. */
const FLASH = { up: 0.06, down: 0.32, fades: 1, gone: 1.5 };
/** How strong that glow is, and for less motion all of it. */
const GLOW = 0.6;
/** For less motion the hex turns red as slowly as this, in seconds. */
const CALM_UP = 0.25;

/** How red the hex is `t` seconds after the tap, from 0 to 1. */
export function redness(t, isCalm) {
    const { up, down, fades, gone } = FLASH;
    if (t >= gone) return 0;
    if (t >= fades) return (GLOW * (gone - t)) / (gone - fades);
    if (isCalm) return GLOW * Math.min(1, t / CALM_UP);
    if (t < up) return t / up;
    return t < down ? 1 - ((1 - GLOW) * (t - up)) / (down - up) : GLOW;
}

export class TapAnswer {
    /** `parent` is the layer with the figures' tags. */
    constructor(parent) {
        this.parent = parent;
        this.el = null;
        /** The tapped hex ([q, r]) and its middle on the ground, while there is an answer. */
        this.hex = this.at = null;
        this.isWrong = false;
        this.t = 0;
        this.width = 0;
    }

    /** Shows `text` over the hex whose middle is `at`. Without `isWrong` it only asks something, and the hex does not turn red. */
    show(hex, at, text, isWrong) {
        this.clear();
        const el = document.createElement("div");
        el.className = "board-answer" + (isWrong ? "" : " asks");
        // for look.mjs taps
        el.setAttribute("data-answer", "");
        // the sentence in the rail is read out
        el.setAttribute("aria-hidden", "true");
        const tag = document.createElement("span");
        tag.textContent = text;
        el.append(tag);
        this.parent.append(el);
        Object.assign(this, { el, hex, at, isWrong, t: 0, width: el.offsetWidth });
    }

    clear() {
        this.el?.remove();
        this.el = this.hex = this.at = null;
    }

    step(dt) {
        if (!this.el) return;
        this.t += dt;
        if (this.t >= LASTS) this.clear();
    }

    /** How red the hex is now, from 0 to 1. */
    get glow() {
        return this.el && this.isWrong ? redness(this.t, lessMotion()) : 0;
    }

    /** Holds the tag over the point (x, y) of the screen, its lower edge there, inside the box `area` across. */
    place(x, y, { left, right }) {
        const half = this.width / 2;
        const middle = Math.max(left + half, Math.min(right - half, x));
        const transform = `translate(${(middle - half).toFixed(1)}px, ${y.toFixed(1)}px) translateY(-100%)`;
        if (this.el.placedAt === transform) return;
        this.el.placedAt = transform;
        this.el.style.transform = transform;
    }
}
