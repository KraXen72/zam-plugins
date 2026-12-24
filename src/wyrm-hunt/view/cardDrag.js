// Dragging a card out of the hand to its target: this connects the drag (ui/drag.js) to the
// pointers, the board under them and the arrow from the card to the pointer. The card itself
// stays in the hand, picked; the arrow says where it goes.
import { hoverHex, worldHex } from "../ui/board-view.js";
import { dropCard, takeCard } from "../ui/choices.js";
import { picksOfDrop, trackDrag } from "../ui/drag.js";
import { ui } from "../ui/state.js";
import { PICKING, picks, turnState } from "../ui/turn.js";
import { arrowOutline } from "./aimArrow.js";
import { cardTop, cardWidth, isWheel, releaseWheel } from "./handLayout.js";
import { followCard } from "./handMotion.js";

const SVG = "http://www.w3.org/2000/svg";

/** The board hex the player sees at a point of the screen, or null where there is none or something covers it. */
function hexInSight(x, y) {
    return document.elementFromPoint(x, y)?.closest("#stage") ? worldHex(x, y) : null;
}

/**
 * Lets the cards of `hand` be dragged. Returns `check`, to call after every redraw: it ends a
 * drag whose card is no longer picked (Escape, the end of the game), and `stop`, the cleanup.
 */
export function setupCardDrag(hand) {
    let dragged = null; // { card, pointer, x, y }
    let frame = 0;
    const arrow = document.createElementNS(SVG, "svg");
    const path = arrow.appendChild(document.createElementNS(SVG, "path"));
    arrow.setAttribute("class", "aim-arrow");

    const drawArrow = () => {
        if (!dragged) return;
        path.setAttribute("d", arrowOutline(cardTop(dragged.card), [dragged.x, dragged.y], cardWidth()));
    };
    /** The pointer has moved: lights the hex under it, and the arrow while a drop would do something. */
    const aim = () => {
        frame = 0;
        const hex = hexInSight(dragged.x, dragged.y);
        hoverHex(hex);
        arrow.classList.toggle("lit", !!picksOfDrop(picks(), hex)?.length);
        drawArrow();
    };
    /** Puts away the arrow; the card goes where the game sends it. */
    const end = () => {
        if (!dragged) return;
        const { card, pointer } = dragged;
        dragged = null;
        cancelAnimationFrame(frame);
        frame = 0;
        followCard(null);
        if (card.hasPointerCapture(pointer)) card.releasePointerCapture(pointer);
        arrow.remove();
    };

    const drag = trackDrag({
        start({ card, pointer }) {
            // a finger that held still has opened the card's details
            if (document.querySelector("[aria-modal=true]")) return false;
            releaseWheel();
            if (!takeCard(Number(card.dataset.id))) return false;
            // the pointer belongs to the card now: no other card and no button feels it, and
            // a release outside the page still arrives
            card.setPointerCapture(pointer);
            dragged = { card, pointer, x: 0, y: 0 };
            // on the board, under the figures' health and the cards; a board that is not there yet, or
            // never comes, shows no health
            path.setAttribute("d", "");
            const stage = document.querySelector("#stage");
            stage.insertBefore(arrow, stage.querySelector(".board3d-labels"));
            followCard(card, drawArrow);
            return true;
        },
        move(x, y) {
            Object.assign(dragged, { x, y });
            frame ||= requestAnimationFrame(aim);
        },
        drop(x, y) {
            end();
            dropCard(hexInSight(x, y));
        },
        cancel() {
            end();
            if (ui.dragged !== -1) dropCard(null);
            else hoverHex(null);
        },
    });

    const press = (e) => {
        // while blocking, discarding or waiting, cards are only tapped
        if (!PICKING.has(turnState())) return;
        const card = e.target.closest(".card");
        // the squares with a picked card's options are buttons of their own
        if (!card || e.target.closest(".choices")) return;
        drag.press(e, { card, pointer: e.pointerId }, e.pointerType !== "mouse" || isWheel(hand));
    };
    // a second finger or button that ends a drag does nothing else
    const swallow = (e) => {
        e.stopPropagation();
        e.preventDefault();
    };
    const down = (e) => drag.down() && swallow(e);
    const menu = (e) => drag.interrupt() && swallow(e);
    // the click at the end of a drag is no tap on the card
    const click = (e) => drag.ownsClick(e) && e.stopPropagation();
    // the browser's own drag of the card's picture would take the pointer away
    const keepPicture = (e) => e.preventDefault();
    const capture = { capture: true };
    hand.addEventListener("pointerdown", press);
    hand.addEventListener("dragstart", keepPicture);
    hand.addEventListener("click", click, capture);
    window.addEventListener("pointerdown", down, capture);
    window.addEventListener("contextmenu", menu, capture);
    window.addEventListener("pointermove", drag.move);
    window.addEventListener("pointerup", drag.up);
    window.addEventListener("pointercancel", drag.interrupt);
    window.addEventListener("blur", drag.interrupt);
    return {
        check() {
            if (dragged && ui.dragged === -1) drag.interrupt();
        },
        stop() {
            end();
            ui.dragged = -1;
            hand.removeEventListener("pointerdown", press);
            hand.removeEventListener("dragstart", keepPicture);
            hand.removeEventListener("click", click, capture);
            window.removeEventListener("pointerdown", down, capture);
            window.removeEventListener("contextmenu", menu, capture);
            window.removeEventListener("pointermove", drag.move);
            window.removeEventListener("pointerup", drag.up);
            window.removeEventListener("pointercancel", drag.interrupt);
            window.removeEventListener("blur", drag.interrupt);
        },
    };
}
