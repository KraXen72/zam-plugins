// The hand of cards: card elements, option art, and the layout and animation of the hand.
import { DWARVES, CARDS, KIND_NAME, optName, playOptions } from "../rules.js";
import { icon } from "../icons.js";
import { sound } from "../audio.js";
import { cardClick, setOpt } from "./choices.js";
import { $, el } from "./dom.js";
import { seatOf } from "./room.js";
import { me, ui } from "./state.js";
import { PICKING, picks, turnState } from "./turn.js";
import { layoutWheel, wheel, wheelMode } from "./wheel.js";

/** A short explanation under the name of cards whose effect the name alone does not tell. */
const CARD_HELP = {
    rally: "Up to two dwarves beside the dragon strike 1 each",
    march: "Move up to two dwarves 1 hex each",
};

/** A card in the hand: cost orb, picture, option names, and the option values as coins. */
function cardEl(id, { sel, dim, discard }) {
    const card = CARDS[id];
    const reaction = card.opts.every((o) => o.k === "guard" || o.k === "shield");
    const btn = el("button", {
        type: "button",
        className: "card side" + card.side + (card.opts.length > 1 ? " two" : "") + (sel ? " sel" : "") + (dim ? " dim" : "") + (discard ? " discard" : ""),
        "aria-pressed": sel ? "true" : "false",
        "data-id": String(id),
        title: card.opts.map(optName).join(" or ") + (reaction ? " (reaction, no action)" : " (one action)"),
    });
    // every card costs one action, so only the free reactions are marked
    if (reaction) btn.appendChild(el("span", { className: "badge" }, "Reaction"));
    // like the original cards: one picture, with a medallion per option (icon and value)
    const art = el("span", { className: "art" });
    art.appendChild(cardArt(card.opts[0].k));
    btn.appendChild(art);
    const medals = el("span", { className: "opt-medals" });
    for (const o of card.opts) {
        const m = el("span", { className: "opt-medal" });
        m.appendChild(icon(o.k));
        if (o.n) m.appendChild(el("b", {}, String(o.n)));
        medals.appendChild(m);
    }
    btn.appendChild(medals);
    const names = el("span", { className: "names" });
    card.opts.forEach((o, oi) => {
        if (oi) names.appendChild(el("small", {}, "or"));
        names.appendChild(el("span", {}, KIND_NAME[o.k]));
    });
    if (card.opts.length === 1 && CARD_HELP[card.opts[0].k]) names.appendChild(el("small", { className: "help" }, CARD_HELP[card.opts[0].k]));
    btn.appendChild(names);
    btn.addEventListener("click", () => cardClick(id));
    return btn;
}
/** The picture for an option: a rendered scene once the board has made one, else its icon. */
function cardArt(kind) {
    const url = ui.board3d && ui.board3d.cardArt ? ui.board3d.cardArt(kind) : null;
    if (!url) return icon(kind);
    return el("img", { src: url, alt: "" });
}
// The hand keeps one element per card, so cards can glide between places: a drawn card
// flies in from the deck, and the others ease aside to make room for it.
const handCards = new Map(); // card id -> its element
let handGame = null;
export function renderHand(g) {
    const hand = $("hand");
    const st = g.state;
    const slot = seatOf(g, me);
    if (handGame !== g.gid) {
        handGame = g.gid;
        handCards.clear();
        hand.textContent = "";
    }
    const note = hand.querySelector(".empty");
    if (note) note.remove();
    if (!st || slot === -1) {
        hand.appendChild(el("p", { className: "empty" }, slot === -1 ? "Watching: hands are only shown to their players." : "Hands are dealt once both players have joined."));
        return;
    }
    const ids = st.hands[slot];
    for (const [id, node] of handCards) {
        if (ids.includes(id)) continue;
        node.remove();
        handCards.delete(id);
    }
    const sel = picks();
    const discarding = turnState() === "discarding";
    const picking = PICKING.has(turnState());
    const artReady = ui.board3d && ui.board3d.artDone ? "1" : "0";
    for (const id of ids) {
        const flags = {
            sel: sel.card === id,
            discard: discarding && sel.discard.includes(id),
            dim: picking && playOptions(st, slot, id).length === 0,
        };
        const old = handCards.get(id);
        if (old && old.dataset.art === artReady) {
            old.classList.toggle("sel", flags.sel);
            old.classList.toggle("discard", flags.discard);
            old.classList.toggle("dim", flags.dim);
            old.setAttribute("aria-pressed", flags.sel ? "true" : "false");
            optionPop(old, id);
            markLostOptions(old, id, st);
            hand.appendChild(old); // keeps the hand order
            continue;
        }
        const node = cardEl(id, flags);
        node.dataset.art = artReady;
        node.addEventListener("pointerenter", () => {
            // a re-render moves the card in the DOM, which fires pointerenter again under a still pointer
            if (ui.handHover !== id) sound("hover", { v: 0.25, gap: 60 });
            layoutHand(id);
        });
        node.addEventListener("pointerleave", () => layoutHand(-1));
        if (old) node.style.transform = old.style.transform;
        else {
            node.style.transform = deckTransform();
            node.classList.add("arriving");
            setTimeout(() => node.classList.remove("arriving"), 900);
        }
        if (old) {
            old.replaceWith(node);
            if (arc.has(old)) arc.set(node, arc.get(old));
        }
        hand.appendChild(node);
        handCards.set(id, node);
        optionPop(node, id);
        markLostOptions(node, id, st);
    }
    if (!ids.length) hand.appendChild(el("p", { className: "empty" }, "No cards in hand."));
    void hand.offsetWidth; // new cards start at the deck before they move
    layoutHand(ui.handHover);
}
/** The dwarf an option needs alive: Crossbow needs the Archer, Net the Netter. */
const OPTION_DWARF = { crossbow: 0, net: 2 };
/** Crosses out the options on a card that can no longer be used because their dwarf is dead. */
function markLostOptions(node, id, st) {
    const medals = node.querySelectorAll(".opt-medal");
    const names = node.querySelectorAll(".names > span");
    CARDS[id].opts.forEach((o, oi) => {
        const needs = OPTION_DWARF[o.k];
        const lost = needs !== undefined && !st.dwarves[needs].alive;
        medals[oi].classList.toggle("lost", lost);
        names[oi].classList.toggle("lost", lost);
        if (lost) medals[oi].title = DWARVES[needs].name + " is dead";
    });
}
/**
 * When the selected card has two usable options, they pop up above the card as round
 * buttons. They sit inside the card, so they follow its tilt on the arc.
 */
function optionPop(node, id) {
    const old = node.querySelector(".opt-pop");
    if (old) old.remove();
    const sel = picks();
    if (sel.card !== id || turnState() !== "option") return;
    const opts = [];
    for (const o of sel.all) if (!opts.includes(o.opt)) opts.push(o.opt);
    if (opts.length < 2) return;
    const pop = el("span", { className: "opt-pop" });
    opts.forEach((oi, n) => {
        const o = CARDS[id].opts[oi];
        const b = el("button", { type: "button", className: "opt-choice", title: optName(o) });
        b.style.animationDelay = n * 60 + "ms";
        b.append(icon(o.k), el("span", { className: "opt-label" }, optName(o)));
        b.addEventListener("pointerenter", () => sound("tick", { v: 0.6 }));
        b.addEventListener("click", (e) => {
            e.stopPropagation();
            sound("lock", { v: 0.7, rate: 1.15 });
            setOpt(oi);
        });
        pop.appendChild(b);
    });
    node.appendChild(pop);
    sound("pop", { v: 0.7, gap: 200 });
}
/** Where the deck is, as a card transform in the hand's coordinates. */
function deckTransform() {
    const hand = $("hand").getBoundingClientRect();
    const deck = $("deck").getBoundingClientRect();
    if (!deck.width) return "translate(0, 120%)";
    const cardH = hand.height;
    const dx = deck.left + deck.width / 2 - (hand.left + hand.width / 2);
    const dy = deck.top + deck.height / 2 - (hand.bottom - cardH / 2);
    return `translate(${dx}px, ${dy}px) rotate(12deg) scale(0.8)`;
}
/**
 * Lays the cards out side by side on a shallow arc. The hovered card rises outward from the
 * arc's centre and nudges its neighbours aside. Each card eases to its new place along the
 * arc (see stepArc), so it slides around the curve instead of cutting across it.
 * On a phone, a hand that does not fit turns into a wheel instead (see layoutWheel).
 */
export function layoutHand(hoverId) {
    ui.handHover = hoverId;
    const hand = $("hand");
    const cards = Array.from(hand.querySelectorAll(".card"));
    const n = cards.length;
    if (!n) return;
    const w = cards[0].offsetWidth;
    if (wheelMode(hand, w, n)) {
        hand.classList.remove("arc");
        arc.clear();
        return layoutWheel(cards, w, hand.clientWidth);
    }
    hand.classList.add("arc");
    wheel.offset = 0;
    const step = n > 1 ? Math.min(w * 1.1, (hand.clientWidth - w) / (n - 1)) : 0;
    const radius = w * 32; // a shallow arc keeps the outer cards on screen
    const hi = cards.findIndex((c) => Number(c.dataset.id) === hoverId);
    cards.forEach((c, i) => {
        let x = (i - (n - 1) / 2) * step;
        // the neighbours give way a little, the nearest ones most
        if (hi !== -1 && i !== hi) x += (Math.sign(i - hi) * w * 0.12) / Math.abs(i - hi) ** 1.5;
        let lift = i === hi ? w * 0.16 : 0;
        if (c.classList.contains("sel")) lift = Math.max(lift, w * 0.2);
        if (c.classList.contains("discard")) lift = Math.max(lift, w * 0.12);
        c.style.zIndex = String(i === hi ? 50 : i + 1);
        c.style.opacity = "";
        const place = arc.get(c);
        // a new card flies in from the deck with a CSS transition; it joins the easing once there
        if (!place || c.classList.contains("arriving")) {
            arc.set(c, { x, lift, toX: x, toLift: lift, radius });
            c.style.transform = arcTransform(x, lift, radius);
            return;
        }
        Object.assign(place, { toX: x, toLift: lift, radius });
    });
    if (!arcFrame) {
        arcLast = performance.now();
        arcFrame = requestAnimationFrame(stepArc);
    }
}

// Where each card in the arc hand is now, and where it is easing to.
const arc = new Map(); // card element -> { x, lift, toX, toLift, radius }
let arcFrame = 0;
let arcLast = 0;

/** A card's transform at distance x along the arc, lifted outward by `lift`. */
function arcTransform(x, lift, radius) {
    const angle = x / radius;
    const tx = x + Math.sin(angle) * lift;
    const ty = radius * (1 - Math.cos(angle)) - Math.cos(angle) * lift;
    return `translate(${tx}px, ${ty}px) rotate(${angle}rad)`;
}

/** One frame of the arc easing: every card closes most of its distance quickly, then settles (ease-out). */
function stepArc(now) {
    const dt = Math.min(0.05, (now - arcLast) / 1000);
    arcLast = now;
    const k = 1 - Math.exp(-dt * 13);
    let moving = false;
    for (const [c, p] of arc) {
        if (!c.isConnected) {
            arc.delete(c);
            continue;
        }
        if (c.classList.contains("arriving")) continue;
        p.x += (p.toX - p.x) * k;
        p.lift += (p.toLift - p.lift) * k;
        if (Math.abs(p.toX - p.x) < 0.2 && Math.abs(p.toLift - p.lift) < 0.2) {
            p.x = p.toX;
            p.lift = p.toLift;
        } else moving = true;
        c.style.transform = arcTransform(p.x, p.lift, p.radius);
    }
    arcFrame = moving ? requestAnimationFrame(stepArc) : 0;
}
