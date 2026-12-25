// The prompts in the rail beside the board (board/areas.js): what the player can do now that is not a
// card. Keep or swap the starting hand, confirm the dwarves' places, pick a card's option, answer an attack, discard,
// play or cancel a picked play, break free, join, or play again.
import { createMemo, createSignal, Index, Match, Show, Switch } from "solid-js";
import { DWARVES, KIND_NAME, defenceKind, hasDefence } from "../rules.js";
import { joinOpenGame, rematch } from "../ui/actions.js";
import { cancelPick, cardOptions, press, tapHit } from "../ui/choices.js";
import { opened } from "../ui/open-game.js";
import { isDone, seatOf } from "../ui/room.js";
import { curGame } from "../ui/screens.js";
import { DWARF_LETTER, DWARF_SEAL, me } from "../ui/state.js";
import { ON_BOARD, picks, turnState, whyNot } from "../ui/turn.js";
import { playLabel, promptOf } from "./model.js";
import { Icon, Orb, Wax, torn } from "./parts.jsx";
import { endFlash, flashed, watch } from "./store.js";

/** What the tray offers now, from the game and the turn machine. */
function trayModel() {
    watch();
    const g = curGame();
    const st = g.state;
    const slot = seatOf(g, me);
    const state = turnState();
    const sel = picks();
    const finished = isDone(g);
    const m = { state, st, sel, slot };
    m.join = !finished && slot === -1 && g.players.indexOf(null) !== -1 && g.creator !== me && !st;
    // while the result shows, it has these buttons
    m.rematch = finished && slot !== -1 && g.players[0] && g.players[1] && !g.cancelled && opened().result !== "shown";
    m.placing = state === "placing" || state === "placed";
    // a card is picked, and the player picks its target on the board, or has just picked it
    m.aiming = ON_BOARD.has(state) && !m.placing;
    m.warned = !!flashed();
    m.isPicked = sel.card !== -1;
    m.playLabel = whyNot({ type: "play" }) ? "" : playLabel();
    m.canDiscard = !whyNot({ type: "discard" });
    m.breakFree = state === "ready" && !whyNot({ type: "breakfree" });
    m.canRedraw = !whyNot({ type: "redraw" });
    m.choosing = cardOptions().length > 0;
    if (st && st.pending && (state === "blocking" || state === "watching") && st.winner === -1) m.hits = hitsOf(st, state === "blocking" ? sel.blocks : [], state === "blocking");
    // while the other side plays, the prompt only says so
    m.asks = m.warned || m.join || m.rematch || !!m.hits || (state !== "watching" && !!promptOf(g).text);
    return m;
}

/** One entry per hit of the attack waiting for an answer: who is hit, by what, how hard. */
function hitsOf(st, blocks, mine) {
    const P = st.pending;
    const canBlock = mine && st.hands[P.defender].some((id) => hasDefence(id, P.defender));
    return P.hits.map((h, i) => {
        const by = P.by ? P.by[i] : undefined;
        return {
            i,
            target: h.target,
            name: h.target === -1 ? "Dragon" : DWARVES[h.target].name,
            dmg: h.dmg,
            blocked: blocks.includes(i),
            kind: P.k || null,
            by,
            canBlock,
            defence: defenceKind(P.defender),
        };
    });
}

export function Tray() {
    const model = createMemo(trayModel, undefined, { equals: false });
    // what stands around the tray makes way for it by these classes: the hand and the latest move (style/cards.css, rail.css)
    const classes = () => {
        const { choosing, aiming, state, warned, asks } = model();
        return { choosing, aiming, wounding: state === "wounds", attacked: !!model().hits, warned, asks: !!asks };
    };
    return (
        <div class="tray" classList={classes()}>
            <Notice />
            <Prompt />
            <Switch>
                <Match when={model().state === "hands"}>
                    <div class="buttons">
                        <button type="button" class="btn primary" onClick={() => press("keep")}>
                            Keep
                        </button>
                        <RedrawButton />
                    </div>
                </Match>
                <Match when={model().placing}>
                    <div class="buttons">
                        <Show when={model().canRedraw}>
                            <RedrawButton />
                        </Show>
                        <Show when={model().state === "placed"}>
                            <button type="button" class="btn primary" onClick={() => press("place")}>
                                Confirm
                            </button>
                        </Show>
                    </div>
                </Match>
                <Match when={model().choosing}>
                    <div class="buttons">
                        <button type="button" class="btn" onClick={cancelPick}>
                            Cancel
                        </button>
                    </div>
                </Match>
                <Match when={model().hits}>
                    <Hits hits={model().hits} blocking={model().state === "blocking"} anyBlocked={model().sel.blocks && model().sel.blocks.length > 0} />
                </Match>
                <Match when={model().state === "discarding"}>
                    <div class="buttons">
                        <button
                            type="button"
                            class="btn primary"
                            disabled={!model().canDiscard}
                            onClick={() => press("discard")}
                        >
                            <Icon name="close" />
                            Discard {model().sel.discard.length}/{model().st.needDiscard}
                        </button>
                    </div>
                </Match>
                <Match when={model().isPicked}>
                    <div class="buttons">
                        <button type="button" class="btn" onClick={cancelPick}>
                            Cancel
                        </button>
                        <Show when={model().playLabel}>
                            <button type="button" class="btn primary" onClick={() => press("play")}>
                                {model().playLabel}
                            </button>
                        </Show>
                    </div>
                </Match>
            </Switch>
            <Show when={model().breakFree}>
                <div class="buttons">
                    <button type="button" class="btn primary" title="This takes your whole turn" onClick={() => press("breakfree")}>
                        <Orb />
                        <Orb />
                        <Icon name="breakfree" />
                        Break free
                    </button>
                </div>
            </Show>
            <Show when={model().join}>
                <div class="buttons">
                    <JoinButton />
                </div>
            </Show>
            <Show when={model().rematch}>
                <div class="buttons">
                    <PlayAgain />
                </div>
            </Show>
        </div>
    );
}

/**
 * A warning in the rail, such as why a greyed-out card cannot be played. Each new one replaces the
 * last and plays its entrance again.
 */
function Notice() {
    return (
        <Show when={flashed()} keyed>
            {(warning) => (
                <div class="notice" role="alert" onAnimationEnd={(e) => e.animationName === "notice-out" && endFlash(warning)}>
                    {warning.text}
                </div>
            )}
        </Show>
    );
}

/** What to do now, before the buttons: e.g. "Tap a glowing hex for the Archer." */
function Prompt() {
    const prompt = createMemo(
        () => {
            watch();
            const g = curGame();
            return g ? promptOf(g) : { title: "", text: "" };
        },
        undefined,
        { equals: (a, b) => a.title === b.title && a.text === b.text },
    );
    return (
        <Show when={prompt().title || prompt().text}>
            <div class="prompt" aria-live="polite">
                <Show when={prompt().title}>
                    <div class="title">{prompt().title}</div>
                </Show>
                <Show when={prompt().text}>
                    <div class="text">{prompt().text}</div>
                </Show>
            </div>
        </Show>
    );
}

/** The advanced rule: the whole starting hand for four new cards, once. */
function RedrawButton() {
    return (
        <button type="button" class="btn" title="Shuffle your cards back into the deck and draw four new ones. You can do this once." onClick={() => press("redraw")}>
            New hand
        </button>
    );
}

/** Takes the open seat. It says so until the room has the message, which can take a while. */
function JoinButton() {
    const [joining, setJoining] = createSignal(false);
    const join = async () => {
        setJoining(true);
        await joinOpenGame();
        setJoining(false);
    };
    return (
        <button type="button" class="btn primary" disabled={joining()} onClick={join}>
            {joining() ? "Joining..." : "Join this game"}
        </button>
    );
}

/** Another game with the same players, on the same sides or swapped. */
export function PlayAgain(props) {
    const [busy, setBusy] = createSignal(false);
    const go = async (swap) => {
        setBusy(true);
        await rematch(swap);
        setBusy(false);
    };
    return (
        <>
            <button type="button" class={"btn primary" + (props.big ? " big" : "")} disabled={busy()} onClick={() => go(false)}>
                Play again
            </button>
            <button type="button" class={"btn" + (props.big ? " big" : "")} disabled={busy()} onClick={() => go(true)}>
                Swap sides
            </button>
        </>
    );
}

/**
 * The attack waiting for an answer: a dark slip per hit. A defender with a card to block with
 * taps a hit to block it (and again to answer), or answers with the buttons below.
 */
function Hits(props) {
    return (
        <>
            <div class="hits">
                <Index each={props.hits}>
                    {(h, n) => {
                        const says = () => {
                            const hit = h().name + " takes " + h().dmg;
                            if (!h().canBlock) return hit;
                            return h().blocked ? h().name + ": blocked. Tap again to confirm." : hit + ". Tap to block.";
                        };
                        return (
                            <button
                                type="button"
                                class="paper dark hit"
                                classList={{ blocked: h().blocked, blockable: h().canBlock }}
                                ref={torn("tb", 3, 70 + n)}
                                style={{ "animation-delay": n * 70 + "ms, " + (400 + n * 200) + "ms" }}
                                disabled={!h().canBlock}
                                aria-pressed={h().blocked}
                                title={says()}
                                // on a small screen the slip shows only the seal
                                aria-label={says()}
                                onClick={() => tapHit(h().i)}
                            >
                                <span class="name">{h().name}</span>
                                <span class="portrait">
                                    <Show when={h().target !== -1} fallback={<Wax class="face" icon="dragon" />}>
                                        <Wax class="face" kind={DWARF_SEAL[h().target]}>
                                            {DWARF_LETTER[h().target]}
                                        </Wax>
                                    </Show>
                                    <Wax class="dmg" kind="blood">
                                        −{h().dmg}
                                    </Wax>
                                </span>
                                <Show when={h().kind}>
                                    <span class="by">
                                        <Icon name={h().kind} />
                                        {KIND_NAME[h().kind]}
                                        <Show when={h().by !== undefined}>
                                            <b> · {DWARF_LETTER[h().by]}</b>
                                        </Show>
                                    </span>
                                </Show>
                                <Show when={h().canBlock}>
                                    <span class="btn block call">
                                        <Icon name={h().defence} />
                                        Block
                                    </span>
                                </Show>
                                <span class="stamp">
                                    <Icon name={h().defence} />
                                    Blocked
                                </span>
                            </button>
                        );
                    }}
                </Index>
            </div>
            <Show when={props.blocking}>
                <div class="buttons">
                    <Show when={props.anyBlocked}>
                        <button type="button" class="btn" onClick={cancelPick}>
                            Cancel
                        </button>
                        <button type="button" class="btn block" onClick={() => press("respond")}>
                            <Icon name={props.hits[0].defence} />
                            Confirm block
                        </button>
                    </Show>
                    <Show when={!props.anyBlocked}>
                        {/* red only when there is no choice, so it never looks like the only answer */}
                        <Show
                            when={props.hits[0].canBlock}
                            fallback={
                                <button type="button" class="btn danger" onClick={() => press("respond")}>
                                    <Icon name="drop" />
                                    Take the hits
                                </button>
                            }
                        >
                            <button type="button" class="btn" title="Take the hits and keep your cards" onClick={() => press("respond")}>
                                Don't block
                            </button>
                        </Show>
                    </Show>
                </div>
            </Show>
        </>
    );
}
