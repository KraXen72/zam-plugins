// What lies over the board for a moment or on request: the turn band, the result of a game,
// and the rules.
import { createEffect, For, onCleanup, onMount, Show } from "solid-js";
import { Sfx } from "../sfx.js";
import { viewBoard } from "../ui/actions.js";
import { closeGame } from "../ui/screens.js";
import { CARDS, KIND_NAME } from "../rules.js";
import { ui } from "../ui/state.js";
import { optionText } from "./cardText.js";
import { Icon, Orb, Token, Wax, torn } from "./parts.jsx";
import { PlayAgain } from "./Tray.jsx";
import { detailCard, ending, rulesOpen, showCardDetail, toggleRules, turnBand } from "./store.js";

/** Whose turn it now is: a dark band across the board that opens, holds and fades. */
export function TurnBand() {
    let el;
    createEffect(() => {
        const band = turnBand();
        if (!band) return;
        el.classList.remove("go");
        void el.offsetWidth; // restarts the animation
        el.classList.add("go");
        Sfx.play("swipe");
    });
    return (
        <div class="turn-band" classList={{ mine: !!(turnBand() && turnBand().mine) }} ref={el} aria-hidden="true">
            <span class="bar" />
            <span class="text">{turnBand() ? turnBand().text : ""}</span>
        </div>
    );
}

/** The result of a finished game, on a band across the board, with the next steps below. */
export function Ending(props) {
    return (
        <Show when={ending()}>
            {(result) => (
                <div class={"ending " + (result().won ? "won" : "lost")}>
                    <div class="band">
                        <h2>{result().title}</h2>
                        <p class="sub">{result().reason}</p>
                    </div>
                    <div class="buttons">
                        <Show when={props.canRematch}>
                            <PlayAgain big />
                        </Show>
                        <button type="button" class="btn big" onClick={viewBoard}>
                            View board
                        </button>
                        <button type="button" class="btn big" onClick={closeGame}>
                            Exit
                        </button>
                    </div>
                </div>
            )}
        </Show>
    );
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Makes the element given to the returned ref behave as a modal dialog while the calling
 * component lives: focus moves in and stays in, Escape closes, and on close the focus goes
 * back to what had it before.
 */
function useDialog(close) {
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

const kw = (icon, text) => (
    <span class="kw">
        <Icon name={icon} />
        {text}
    </span>
);

/** The rules on torn pages, and the credits from the build. */
const PAGES = [
    ["Goal", "dragon", "", () => [<>Dwarves: fill all 11 wounds on the dragon.</>, <>Dragon: survive until the dwarves have spent all their cards (the hourglass bar), or slay all three.</>]],
    [
        "Your turn",
        "wait",
        "",
        () => [
            <>Two actions: the ember orbs. The dragon's very first turn has one.</>,
            <>An action is: draw two cards from your deck, or play one card.</>,
            <>Hold at most six cards.</>,
            <>Before play, each side may swap its whole starting hand once: the dragon first, then the dwarves before they take position.</>,
        ],
    ],
    [
        "Dragon cards",
        "dragon",
        "",
        () => [
            <>
                {kw("move", "Move")}: up to N hexes, or stay put. {kw("flight", "Flight")}: to any empty hex.
            </>,
            <>{kw("bite", "Bite")}: hit an adjacent dwarf.</>,
            <>{kw("fire", "Fire")}: hit every dwarf in one straight line.</>,
        ],
    ],
    [
        "Dwarf cards",
        "dwarf",
        "dwarves",
        () => [
            <>
                {kw("step", "Step")}: move one dwarf. {kw("march", "March")}: move one or two. Moving fewer hexes, or none, is allowed.
            </>,
            <>
                {kw("strike", "Strike")}: hit the dragon from next to it. {kw("rally", "Rally")}: two dwarves strike.
            </>,
            <>{kw("crossbow", "Crossbow")}: the Archer shoots along a straight line.</>,
            <>{kw("net", "Net")}: the Netter pins the dragon. Breaking free takes its whole turn.</>,
        ],
    ],
    [
        "Blocking",
        "shield",
        "",
        () => [
            <>
                {kw("guard", "Guard")} (dragon) and {kw("shield", "Shield")} (dwarves) block one hit each.
            </>,
            <>Blocking is free: it costs no action.</>,
        ],
    ],
    [
        "Wounds",
        "drop",
        "",
        () => [
            <>The dragon's first 4 wounds go to armour.</>,
            <>Then the dwarves pick: Flight, Fire or Move. A full row loses that power.</>,
            <>Archer 5, Warden 6, Netter 4 health.</>,
            <>{kw("fury", "Fury")}: once a game the Warden takes a wound for a third action.</>,
        ],
    ],
    [
        "Controls",
        "rules",
        "",
        () => [
            <>Tap a card, then a glowing hex or dwarf. A card with only one possible play waits: tap it again to play it.</>,
            <>To read a card, hold a finger on it, right-click it, or press I on it.</>,
            <>Keyboard: Tab and Enter pick cards and buttons, arrow keys move on the board, Escape cancels.</>,
            <>Right-drag or one finger turns the view; scroll or pinch zooms.</>,
            <>Practice plays the computer on this device only.</>,
        ],
    ],
];

export function Rules() {
    return (
        <Show when={rulesOpen()}>
            <RulesDialog />
        </Show>
    );
}

function RulesDialog() {
    const credits = document.getElementById("credits");
    const dialog = useDialog(toggleRules);
    return (
        <section class="rules" ref={dialog} role="dialog" aria-modal="true" aria-label="How to play" tabindex="-1">
            <header>
                <h2>How to play</h2>
                <Token icon="close" title="Close" onClick={toggleRules} />
            </header>
            <div class="rule-pages">
                <For each={PAGES}>
                    {([title, icon, cls, items], n) => (
                        <article class={"paper burnt rule-page " + cls} ref={torn("tblr", 5, 80 + n())} style={{ "animation-delay": n() * 60 + "ms" }}>
                            <h3>
                                <Icon name={icon} />
                                {title}
                            </h3>
                            <div class="ruled" />
                            <ul>
                                <For each={items()}>{(item) => <li>{item}</li>}</For>
                            </ul>
                        </article>
                    )}
                </For>
                <article class="paper burnt rule-page credits" ref={torn("tblr", 5, 99)} style={{ "animation-delay": PAGES.length * 60 + "ms" }}>
                    <h3>
                        <Icon name="rules" />
                        Credits
                    </h3>
                    <div class="ruled" />
                    <div innerHTML={credits ? credits.innerHTML : ""} />
                </article>
            </div>
        </section>
    );
}

/**
 * A card in full, opened by holding, right-clicking or pressing I on it: its picture, and
 * what each option does. A tap anywhere or Escape closes it.
 */
export function CardDetail() {
    return (
        <Show when={detailCard() !== -1 && CARDS[detailCard()]}>
            {(card) => {
                const art = ui.board3d && ui.board3d.cardArt ? ui.board3d.cardArt(card().opts[0].k) : null;
                let pressed = false;
                const dialog = useDialog(() => showCardDetail(-1));
                const blocks = card().opts.map((o) => o.k === "guard" || o.k === "shield");
                const free = blocks.every(Boolean);
                const cost = free ? "Free: blocking costs no action." : blocks.some(Boolean) ? "Playing it costs one action; blocking with it is free." : "Playing it costs one action.";
                return (
                    // closes on a tap that starts on it: the click from lifting the finger that opened it is ignored
                    <section
                        class="card-detail"
                        ref={dialog}
                        role="dialog"
                        aria-modal="true"
                        aria-label="Card details"
                        tabindex="-1"
                        onPointerDown={() => (pressed = true)}
                        onClick={() => pressed && showCardDetail(-1)}
                    >
                        <div class={"sheet " + (card().side ? "dwarves" : "dragon")}>
                            <Show when={art}>
                                <img class="art" src={art} alt="" />
                            </Show>
                            <For each={card().opts}>
                                {(o, i) => (
                                    <>
                                        <Show when={i() > 0}>
                                            <div class="or">or</div>
                                        </Show>
                                        <div class="opt">
                                            <Wax kind={card().side ? "woad" : ""} icon={o.k} />
                                            <div>
                                                <h3>
                                                    {KIND_NAME[o.k]}
                                                    <Show when={o.n}>
                                                        <span class="num"> {o.n}</span>
                                                    </Show>
                                                </h3>
                                                <p>{optionText(o)}</p>
                                            </div>
                                        </div>
                                    </>
                                )}
                            </For>
                            <div class="cost">
                                <Orb state={free ? "free" : ""} />
                                {cost}
                            </div>
                        </div>
                    </section>
                );
            }}
        </Show>
    );
}
