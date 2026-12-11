// The phone hand wheel: on a narrow screen the cards sit on a wheel that a sideways swipe turns.
import { $ } from "./dom.js";
import { layoutHand } from "./hand.js";

// On a narrow screen the cards sit on a wheel: about three and a half show at a time, and a
// sideways swipe turns the wheel. `offset` is the index of the leftmost card in view.
export const wheel = { offset: 0, drag: null, dragged: false, centred: -1 };
const WHEEL_STEP = 1.04; // card widths between card centres

/** Whether the hand should be a wheel: on a phone, when the cards do not fit side by side. */
export function wheelMode(hand, w, n) {
    return window.matchMedia("(max-width: 640px)").matches && n * w * WHEEL_STEP > hand.clientWidth;
}
/** How many cards fit in view (with room for the tilt of the outer ones), and the furthest the wheel can turn. */
function wheelRange(handWidth, w, n) {
    const visible = (handWidth - w * 0.4) / (w * WHEEL_STEP);
    return { visible, max: Math.max(0, n - visible) };
}
export function layoutWheel(cards, w, handWidth) {
    const n = cards.length;
    const step = w * WHEEL_STEP;
    const { visible, max } = wheelRange(handWidth, w, n);
    centreSelected(cards, visible, max);
    // past either end the wheel gives a little, then springs back on release; a picked card
    // at either end turns further, into the middle
    const offset = wheel.centred === -1 ? Math.min(max + 0.3, Math.max(-0.3, wheel.offset)) : wheel.offset;
    const centre = offset + (visible - 1) / 2;
    const radius = w * 5; // a tight arc: the cards turn away towards the edges, like on a wheel
    cards.forEach((c, i) => {
        const x = (i - centre) * step;
        const angle = x / radius;
        let lift = 0;
        if (c.classList.contains("sel")) lift = w * 0.2;
        if (c.classList.contains("discard")) lift = w * 0.12;
        const tx = radius * Math.sin(angle);
        const ty = radius * (1 - Math.cos(angle)) - lift;
        // cards beyond the edges fade out
        const outside = Math.max(0, Math.abs(x) - (handWidth - w) / 2) / w;
        c.style.transform = `translate(${tx}px, ${ty}px) rotate(${angle}rad)`;
        c.style.opacity = String(Math.max(0, 1 - outside * 1.6));
        c.style.zIndex = String(c.classList.contains("sel") ? 50 : 20 - Math.round(Math.abs(x) / w));
    });
}
/**
 * A newly picked card turns to the middle of the wheel, so the option buttons above it stay
 * on screen. When the card is put back, the wheel settles inside its ends again.
 */
function centreSelected(cards, visible, max) {
    const index = cards.findIndex((c) => c.classList.contains("sel"));
    const id = index === -1 ? -1 : Number(cards[index].dataset.id);
    if (id === wheel.centred) return;
    wheel.centred = id;
    if (index !== -1) wheel.offset = index - (visible - 1) / 2;
    else wheel.offset = Math.min(max, Math.max(0, Math.round(wheel.offset)));
}

/** A swipe across the hand turns the wheel; on release it settles on a whole card. */
export function setupWheelSwipe() {
    const hand = $("hand");
    hand.addEventListener("pointerdown", (e) => {
        const first = hand.querySelector(".card");
        if (!first || !wheelMode(hand, first.offsetWidth, hand.querySelectorAll(".card").length)) return;
        wheel.drag = { x: e.clientX, offset: wheel.offset, step: first.offsetWidth * WHEEL_STEP };
        wheel.dragged = false;
    });
    window.addEventListener("pointermove", (e) => {
        const d = wheel.drag;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!wheel.dragged && Math.abs(dx) < 8) return;
        wheel.dragged = true;
        hand.classList.add("turning");
        wheel.offset = d.offset - dx / d.step;
        layoutHand(-1);
    });
    window.addEventListener("pointerup", () => {
        if (!wheel.drag) return;
        wheel.drag = null;
        hand.classList.remove("turning");
        const cards = hand.querySelectorAll(".card");
        const { max } = wheelRange(hand.clientWidth, cards[0].offsetWidth, cards.length);
        wheel.offset = Math.min(max, Math.max(0, Math.round(wheel.offset)));
        layoutHand(-1);
    });
    // a swipe is not a tap: the card under the finger stays unpicked
    hand.addEventListener(
        "click",
        (e) => {
            if (!wheel.dragged) return;
            wheel.dragged = false;
            e.stopPropagation();
        },
        true,
    );
}
