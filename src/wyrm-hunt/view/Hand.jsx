// The player's hand, its cards, and the deck they draw from.
import { createEffect, createMemo, For, onCleanup, onMount, Show } from "solid-js";
import { CARDS, HAND_MAX, KIND_NAME, blockCards, hasDefence, optName, playOptions } from "../rules.js";
import { draw } from "../ui/board-view.js";
import { $ } from "../ui/dom.js";
import { cardClick, cardOptions, setOpt } from "../ui/choices.js";
import { cardSound, sound } from "../audio.js";
import { sendAct } from "../ui/moves.js";
import { lostReason, unplayableReason } from "../ui/reasons.js";
import { seatOf } from "../ui/room.js";
import { opened } from "../ui/open-game.js";
import { curGame } from "../ui/screens.js";
import { me, ui } from "../ui/state.js";
import { PICKING, picks, turnState } from "../ui/turn.js";
import { setupCardDrag } from "./cardDrag.js";
import { optionText } from "./cardText.js";
import { clearHand, dealHand, layoutHand, resizeHand, setupWheelSwipe } from "./handLayout.js";
import { onCardStep } from "./handMotion.js";
import { Icon, Orb, Wax, cardEdge } from "./parts.jsx";
import { showCardDetail, showCost, watch } from "./store.js";

/** Guard and Shield cards answer attacks for free; every other card costs one action. */
const isReaction = (id) => CARDS[id].opts.every((o) => o.k === "guard" || o.k === "shield");

/** The hand as the view needs it: the player's cards and, for each, how it looks now. */
function handModel() {
    watch();
    const g = curGame();
    const st = g && g.state;
    const slot = g ? seatOf(g, me) : -1;
    if (!st || slot === -1) return { ids: [], note: slot === -1 ? "You are watching. Only the players can see their cards." : "You get your cards once both players have joined." };
    const ids = st.hands[slot];
    const sel = picks();
    const state = turnState();
    const picking = PICKING.has(state);
    // while answering an attack, the defence cards the picked blocks would spend
    const spend = state === "blocking" ? blockCards(ids, slot, sel.blocks.length) : [];
    const look = new Map();
    for (const id of ids) {
        const unplayable = picking && playOptions(st, slot, id).length === 0;
        const text = CARDS[id].opts.map((o) => optName(o) + ": " + optionText(o)).join("\n");
        look.set(id, {
            sel: sel.card === id,
            discard: state === "discarding" && sel.discard.includes(id),
            dim: unplayable || (state === "blocking" && !hasDefence(id, slot)),
            spend: spend.includes(id),
            title: unplayable ? unplayableReason(st, id) + "\n\n" + text : text,
            lost: CARDS[id].opts.map((o) => lostReason(st, o.k)),
            costly: picking && !unplayable && !isReaction(id),
            choices: sel.card === id ? cardOptions() : [],
        });
    }
    return { ids: ids.slice(), look, note: ids.length ? "" : "No cards in hand." };
}

/** How card `id` leaves the player's hand, from the move that took it: see leaveHand in handMotion.js. */
function wayOut(id) {
    const g = curGame();
    // the hand was swapped, or a draw did not count
    if (g?.state?.decks[seatOf(g, me)]?.includes(id)) return "deck";
    const act = g?.last?.act;
    if (!act) return "fade";
    if (act.t === "discard" && act.cards.includes(id)) return "discard";
    // a block names the hits, not the cards it spends
    return act.t === "respond" || act.card === id ? "play" : "fade";
}

export function Hand() {
    let hand;
    let leaving;
    let drag;
    const model = createMemo(handModel, undefined, { equals: false });
    // after every redraw the cards move to their new places
    createEffect(() => {
        model();
        const wasHovered = opened().handHover !== -1;
        dealHand(hand, leaving, wayOut);
        if (wasHovered && opened().handHover === -1) showCost(false);
        drag?.check();
    });
    onCardStep(cardSound);
    onMount(() => {
        onCleanup(setupWheelSwipe(hand));
        drag = setupCardDrag(hand);
        onCleanup(drag.stop);
        const relayout = () => resizeHand(hand);
        window.addEventListener("resize", relayout);
        onCleanup(() => window.removeEventListener("resize", relayout));
        onCleanup(() => clearHand(leaving));
    });
    const pointerSpeed = speedMeter();
    const hover = (e, id, costly) => {
        const speed = pointerSpeed(e);
        // a finger does not hover: its tap has a sound of its own
        if (opened().handHover !== id && e.pointerType !== "touch") cardSound("hover", speed);
        layoutHand(hand, id);
        showCost(costly);
        draw();
    };
    const leave = () => {
        layoutHand(hand, -1);
        showCost(false);
        draw();
    };
    return (
        <>
            <div class="hand" ref={hand} role="group" aria-label="Your hand">
                <Show when={model().note}>
                    <p class="empty">{model().note}</p>
                </Show>
                <For each={model().ids}>
                    {(id) => {
                        const look = () => model().look.get(id) || {};
                        return <Card id={id} look={look()} onHover={(e) => hover(e, id, look().costly)} onLeave={leave} />;
                    }}
                </For>
            </div>
            {/* the cards on their way out: only to look at */}
            <div class="leaving" ref={leaving} aria-hidden="true" prop:inert={true} />
        </>
    );
}

/** Returns a function that says how fast the pointer came, in px per second, since the last event it was given. */
function speedMeter() {
    let last = null;
    return (e) => {
        const before = last;
        last = { x: e.clientX, y: e.clientY, time: e.timeStamp };
        if (!before) return 0;
        return (Math.hypot(last.x - before.x, last.y - before.y) / Math.max(1, last.time - before.time)) * 1000;
    };
}

/** A card: its shadows, the frame in its side's colour, the picture, and a line per option. */
export function Card(props) {
    const card = CARDS[props.id];
    const free = isReaction(props.id);
    const art = () => {
        watch();
        return ui.board3d && ui.board3d.cardArt ? ui.board3d.cardArt(card.opts[0].k) : null;
    };
    const look = () => props.look || {};
    const hold = holdToShow(props.id);
    let press;
    return (
        // the card's button and the option buttons sit side by side: buttons cannot nest
        <div
            data-id={props.id}
            class={"card " + (card.side ? "dwarves" : "dragon")}
            classList={{ sel: !!look().sel, discard: !!look().discard, dim: !!look().dim, spend: !!look().spend }}
            onPointerEnter={props.onHover}
            onPointerLeave={props.onLeave}
            onPointerDown={hold.down}
            onContextMenu={hold.contextMenu}
            onClick={(e) => {
                if (hold.swallowClick(e)) return;
                cardClick(props.id);
                // a click without a pointer came from the keyboard
                if (e.detail === 0) followPick(press);
            }}
            onKeyDown={(e) => {
                // a held key must not play the card it just picked
                if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
                else if (e.key.toLowerCase() === "i" && !e.ctrlKey && !e.metaKey && !e.altKey) showCardDetail(props.id);
            }}
        >
            <span class="near" />
            <span class="far" />
            <button type="button" class="card-press" ref={press} aria-pressed={!!look().sel} title={look().title} style={{ "--torn": cardEdge(props.id) }}>
                <span class="edge" />
                <span class="stock" />
                <span class="face">
                    <span class="art">
                        <Show when={art()} fallback={<Icon name={card.opts[0].k} />}>
                            <img src={art()} alt="" />
                        </Show>
                    </span>
                    <span class={"text" + (card.opts.length === 1 ? " single" : "")}>
                        <For each={card.opts}>
                            {(o, i) => (
                                <>
                                    <Show when={i() > 0}>
                                        <span class="or">or</span>
                                    </Show>
                                    <span class={"opt" + (look().lost && look().lost[i()] ? " lost" : "")} title={look().lost && look().lost[i()] ? look().lost[i()].text : undefined}>
                                        <Wax kind={card.side ? "woad" : ""} icon={o.k} />
                                        <span class="name">{KIND_NAME[o.k]}</span>
                                        <Show when={o.n}>
                                            <span class="val num">{o.n}</span>
                                        </Show>
                                    </span>
                                </>
                            )}
                        </For>
                    </span>
                </span>
                <Orb state={"cost" + (free ? " free" : "")} title={free ? "Blocking costs no action" : "Costs one action"} />
            </button>
            {/* its back, while it is face down on its way from or to the deck */}
            <span class={"cover " + (card.side ? "dwarves" : "dragon")}>
                <span class="back">
                    <CardBackEmblem side={card.side} />
                </span>
            </span>
            <Show when={look().choices && look().choices.length}>
                <span class="choices">
                    <For each={look().choices}>
                        {(oi) => (
                            <Choice
                                option={card.opts[oi]}
                                side={card.side}
                                onPick={(byKeyboard) => {
                                    setOpt(oi);
                                    if (byKeyboard) followPick(press);
                                }}
                            />
                        )}
                    </For>
                </span>
            </Show>
        </div>
    );
}

/** After a pick by keyboard, the focus goes where the next key is needed: the board for a target, else the card. */
function followPick(press) {
    if (turnState() === "target") $("stage").focus();
    else press.focus();
}

const HOLD_MS = 450;
const HOLD_SLOP = 10; // px a finger may drift before the hold counts as a swipe

/**
 * Opens a card's details: a finger held still on it, or a right-click. The tap that ends a
 * hold does not also pick the card.
 */
function holdToShow(id) {
    let timer = 0;
    let start = null;
    let held = false;
    let touch = false;
    // the wheel may capture the pointer while it turns, so the drift is watched on the window
    const move = (e) => {
        if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) > HOLD_SLOP) cancel();
    };
    const cancel = () => {
        clearTimeout(timer);
        start = null;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", cancel);
        window.removeEventListener("pointercancel", cancel);
    };
    // a card that goes away takes its hold along
    onCleanup(cancel);
    return {
        down(e) {
            held = false;
            touch = e.pointerType === "touch";
            if (!touch) return;
            cancel();
            start = [e.clientX, e.clientY];
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", cancel);
            window.addEventListener("pointercancel", cancel);
            timer = setTimeout(() => {
                cancel();
                held = true;
                showCardDetail(id);
            }, HOLD_MS);
        },
        contextMenu(e) {
            e.preventDefault();
            // a held finger raises this too, and has its own timer
            if (!touch) showCardDetail(id);
        },
        swallowClick(e) {
            if (!held) return false;
            held = false;
            e.stopPropagation();
            return true;
        },
    };
}

/** One option of a picked card with two, as a glowing square above the card; a tap chooses it. */
function Choice(props) {
    const o = props.option;
    return (
        <button
            type="button"
            class="choice"
            title={KIND_NAME[o.k] + (o.n ? " " + o.n : "")}
            onPointerEnter={() => sound("tick", { v: 0.6 })}
            onClick={(e) => {
                // the tap chooses the option; it must not reach the card, which would put it back
                e.stopPropagation();
                props.onPick(e.detail === 0);
            }}
        >
            <Wax kind={props.side ? "woad" : ""} icon={o.k} />
            <span class="name">
                {KIND_NAME[o.k]}
                <Show when={o.n}>
                    <span class="num">{o.n}</span>
                </Show>
            </span>
        </button>
    );
}

/** The deck: a few card backs with the count; a tap draws two cards for one action. */
export function Deck() {
    const model = createMemo(
        () => {
            watch();
            const g = curGame();
            const st = g && g.state;
            const slot = g ? seatOf(g, me) : -1;
            if (!st || slot === -1) return null;
            const ready = PICKING.has(turnState()) && st.decks[slot].length > 0 && st.actionsUsed < st.actionsMax;
            return { count: st.decks[slot].length, ready, side: slot };
        },
        undefined,
        { equals: false },
    );
    return (
        <Show when={model()}>
            {(m) => (
                <button
                    type="button"
                    class={"deck " + (m().side ? "dwarves" : "dragon")}
                    classList={{ ready: m().ready }}
                    disabled={!m().ready}
                    title="Draw two cards (one action)"
                    onPointerEnter={() => showCost(m().ready)}
                    onPointerLeave={() => showCost(false)}
                    onClick={() => sendAct({ t: "draw" })}
                >
                    <span class="back" />
                    <span class="back" />
                    <span class="back">
                        <CardBackEmblem side={m().side} />
                    </span>
                    <span class="paper flat count-tag">
                        <span class="num">{m().count}</span>
                    </span>
                    <span class="paper flat gain">
                        <Orb />
                        <Icon name="deck" />
                        <span class="num">2</span>
                    </span>
                </button>
            )}
        </Show>
    );
}

/** How many cards are in hand, of the most allowed at the end of an action. */
export function HandCount() {
    const model = createMemo(
        () => {
            watch();
            const g = curGame();
            const st = g && g.state;
            const slot = g ? seatOf(g, me) : -1;
            if (!st || slot === -1 || st.phase !== "play") return null;
            return { held: st.hands[slot].length };
        },
        undefined,
        { equals: false },
    );
    return (
        <Show when={model()}>
            {(m) => (
                <span class={"paper flat hand-count" + (m().held > HAND_MAX ? " full" : "")} title={"Cards in your hand. You can keep " + HAND_MAX + " at the end of an action."}>
                    <Icon name="hand" />
                    <span class="num">
                        {m().held}/{HAND_MAX}
                    </span>
                </span>
            )}
        </Show>
    );
}

/** The medallion on the back of a side's cards: the dragon's head, or a shield over crossed axes for the dwarves. */
function CardBackEmblem(props) {
    return (
        <span class="emblem">
            <Show when={props.side} fallback={<Icon name="dragon" />}>
                <Icon name="rally" class="under" />
                <Icon name="shield" />
            </Show>
        </span>
    );
}
