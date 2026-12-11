// The action orbs and the side panel with the player's controls.
import {
    AREAS,
    DWARVES,
    HAND_MAX,
    defenceKind,
    hasDefence,
    actorOf,
    canFury,
    fitAlloc,
    woundPlan,
} from "../rules.js";
import { icon } from "../icons.js";
import { $, el } from "./dom.js";
import { nameOf } from "./members.js";
import { sendAct } from "./moves.js";
import { seatOf } from "./room.js";
import { refresh } from "./screens.js";
import { me, SIDE_NAME, view } from "./state.js";

/** The action orbs, the deck, and the actions that are not cards (break free, fury). */
export function renderActions(g) {
    const st = g.state;
    const slot = seatOf(g, me);
    const orbs = $("orbs");
    const bar = $("actions");
    const deck = $("deck");
    const free = $("break-free");
    free.hidden = true;
    orbs.textContent = "";
    bar.textContent = "";
    deck.textContent = "";
    const count = $("hand-count");
    count.hidden = slot === -1 || !st || st.phase !== "play";
    if (!count.hidden) {
        const held = st.hands[slot].length;
        count.textContent = "Hand ";
        count.appendChild(el("b", {}, held + "/" + HAND_MAX));
        count.classList.toggle("full", held >= HAND_MAX);
        count.title = "Cards in your hand, of the " + HAND_MAX + " you may keep at the end of an action";
    }
    const playing = st && st.winner === -1 && st.phase === "play";
    if (playing) {
        const left = st.pending || st.needDiscard ? 0 : st.actionsMax - st.actionsUsed;
        for (let i = 0; i < st.actionsMax; i++) orbs.appendChild(el("i", { className: "orb" + (i < left ? " on" : "") }));
        orbs.className = "orbs" + (actorOf(st) === slot ? "" : " theirs");
        orbs.appendChild(el("span", { className: "label" }, st.turn === slot ? "Your actions" : SIDE_NAME[st.turn] + "'s actions"));
    }
    const mine = slot !== -1 && playing && actorOf(st) === slot && !st.pending && !st.needDiscard;
    if (slot !== -1 && st) {
        const canDraw = mine && st.decks[slot].length > 0 && st.actionsUsed < st.actionsMax;
        deck.disabled = !canDraw;
        deck.classList.toggle("ready", canDraw);
        deck.append(icon("deck"), el("span", { className: "count" }, String(st.decks[slot].length)));
        deck.hidden = false;
    } else deck.hidden = true;
    if (!mine) return;
    // breaking free sits in the middle above the hand, in the same tray as Cancel and Play
    free.hidden = !(slot === 0 && st.dragon.netted && st.actionsUsed === 0 && st.actionsMax === 2);
    if (slot === 1 && canFury(st)) {
        const b = el("button", { type: "button", className: "btn" });
        b.append(el("span", { className: "cost" }, "+1"), icon("fury"), "Fury");
        b.title = "The Warden loses 1 health; the dwarves get a third action";
        b.addEventListener("click", () => sendAct({ t: "fury" }));
        bar.appendChild(b);
    }
}
export function renderPanel(g) {
    const panel = $("panel");
    const st = g.state;
    const slot = seatOf(g, me);
    panel.textContent = "";
    panel.hidden = true;
    panel.classList.remove("bare");
    if (!st || st.winner !== -1) return;
    if (st.phase === "hands") {
        if (actorOf(st) !== slot) return;
        panel.hidden = false;
        panel.appendChild(el("p", { className: "note" }, "Advanced rule: before play begins, each side may exchange its whole starting hand once."));
        const row = el("div", { className: "row" });
        const keep = el("button", { type: "button", className: "btn primary" }, "Keep hand");
        keep.addEventListener("click", () => sendAct({ t: "keep" }));
        row.append(keep, redrawButton());
        panel.appendChild(row);
        return;
    }
    if (st.phase === "setup") {
        // the hint line says what to do; the panel only holds the buttons, floating above the hand
        if (actorOf(st) !== slot) return;
        const placed = view.place.indexOf(null) === -1;
        const canRedraw = !st.redrawn[slot];
        if (!placed && !canRedraw) return;
        panel.hidden = false;
        panel.classList.add("bare");
        const row = el("div", { className: "row" });
        if (canRedraw) row.appendChild(redrawButton());
        if (placed) {
            const ok = el("button", { type: "button", className: "btn primary" }, "Confirm placement");
            ok.addEventListener("click", () => sendAct({ t: "place", pos: view.place.map((p) => p.slice()) }));
            row.appendChild(ok);
        }
        panel.appendChild(row);
        return;
    }
    if (view.keyed !== st.n) {
        view.keyed = st.n;
        view.blocks = new Set();
        view.discard = new Set();
    }
    const actor = actorOf(st);
    if (st.pending) {
        panel.hidden = false;
        const P = st.pending;
        if (actor !== slot) {
            panel.appendChild(
                el(
                    "p",
                    { className: "note" },
                    "Waiting for " +
                        nameOf(g.players[actor]) +
                        " to decide on blocks.",
                ),
            );
            return;
        }
        const kind = defenceKind(slot);
        const avail = st.hands[slot].filter((id) =>
            hasDefence(id, slot),
        ).length;
        panel.appendChild(
            el(
                "p",
                { className: "note" },
                "Incoming attack. Block hits with your " +
                    (slot === 1 ? "Shields" : "Guards") +
                    " (" +
                    avail +
                    " available, one per hit).",
            ),
        );
        const row = el("div", { className: "row" });
        P.hits.forEach((h, i) => {
            const on = view.blocks.has(i);
            const who = h.target === -1 ? "dragon" : DWARVES[h.target].name;
            const b = el(
                "button",
                {
                    type: "button",
                    className: "btn",
                    "aria-pressed": on ? "true" : "false",
                },
                (on ? "Blocking" : "Block") +
                    " hit " +
                    (i + 1) +
                    ": " +
                    who +
                    " takes " +
                    h.dmg,
            );
            b.disabled = !on && view.blocks.size >= avail;
            b.addEventListener("click", () => {
                if (on) view.blocks.delete(i);
                else view.blocks.add(i);
                refresh();
            });
            row.appendChild(b);
        });
        panel.appendChild(row);
        const ok = el(
            "button",
            { type: "button", className: "btn primary" },
            view.blocks.size ? "Confirm blocks" : "Take the hits",
        );
        ok.addEventListener("click", () =>
            sendAct({
                t: "respond",
                block: Array.from(view.blocks).sort((a, b) => a - b),
            }),
        );
        panel.appendChild(ok);
        void kind;
        return;
    }
    if (st.needDiscard && actor === slot) {
        panel.hidden = false;
        panel.appendChild(el("p", { className: "note" }, "Hand's full. Select cards to discard:"));
        panel.appendChild(el("p", { className: "discard-count" }, view.discard.size + "/" + st.needDiscard));
        const ok = el(
            "button",
            { type: "button", className: "btn primary" },
            "Discard",
        );
        ok.disabled = view.discard.size !== st.needDiscard;
        ok.addEventListener("click", () =>
            sendAct({ t: "discard", cards: Array.from(view.discard) }),
        );
        panel.appendChild(ok);
        return;
    }
    if (view.card >= 0 && actor === slot && view.chosen) {
        // a card with two usable options shows them above the card itself (see optionPop)
        const plan = woundPlan(st, view.chosen);
        if (plan && plan.choose) {
            panel.hidden = false;
            for (let k = plan.armorLeft; k < plan.total; k++) panel.appendChild(areaPick(st, plan, k));
        }
    }
}

/** What a full wound area takes from the dragon. */
const AREA_LOSS = { 1: "can no longer fly", 2: "can no longer breathe fire", 3: "can no longer move" };

/**
 * The choice of area for dragon wound k past the armour: three round icon buttons. The line
 * above says what the hovered (else the chosen) area's hit does; full areas are greyed out.
 */
function areaPick(st, plan, k) {
    const box = el("div", { className: "area-choice" });
    const line = el("p", { className: "note" });
    const several = plan.total - plan.armorLeft > 1;
    // the wounds before this one count towards how full each area is
    const filled = st.dragon.w.slice();
    for (let j = plan.armorLeft; j < k; j++) filled[view.alloc[j]]++;
    const describe = (a) => {
        const after = filled[a] + 1;
        const what = after >= AREAS[a].cap ? "the dragon " + AREA_LOSS[a] : after + " of " + AREAS[a].cap + " wounds";
        line.textContent = (several ? "Wound " + (k - plan.armorLeft + 1) + ": " : "Wound past the armour: ") + AREAS[a].name + ", " + what + ".";
    };
    const row = el("div", { className: "area-pick" });
    for (const a of [1, 2, 3]) {
        const full = filled[a] >= AREAS[a].cap;
        const b = el("button", {
            type: "button",
            "aria-pressed": view.alloc[k] === a ? "true" : "false",
            "aria-label": AREAS[a].name,
            title: full ? AREAS[a].name + " is full" : AREAS[a].name,
        });
        b.appendChild(icon(AREAS[a].name.toLowerCase()));
        b.disabled = full;
        b.addEventListener("pointerenter", () => describe(a));
        b.addEventListener("pointerleave", () => describe(view.alloc[k]));
        b.addEventListener("click", () => {
            const wanted = view.alloc.slice();
            wanted[k] = a;
            view.alloc = fitAlloc(st, plan, wanted);
            refresh();
        });
        row.appendChild(b);
    }
    describe(view.alloc[k]);
    box.append(line, row);
    return box;
}
/** The button for the advanced rule: four new cards for the whole starting hand. */
function redrawButton() {
    const b = el("button", { type: "button", className: "btn" }, "New hand");
    b.title = "Shuffle your hand back into the deck and draw four new cards (once)";
    b.addEventListener("click", () => sendAct({ t: "redraw" }));
    return b;
}
