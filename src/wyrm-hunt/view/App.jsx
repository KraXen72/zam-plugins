// The whole interface over the 3D board: the lobby or the open game, and the rules.
import { createEffect, createMemo, onCleanup, onMount, Show } from "solid-js";
import { syncBoardKeys } from "../ui/board-view.js";
import { cancelPick } from "../ui/choices.js";
import { $ } from "../ui/dom.js";
import { opened } from "../ui/open-game.js";
import { draggedCard } from "../ui/press.js";
import { isDone, seatOf } from "../ui/room.js";
import { curGame } from "../ui/screens.js";
import { me, ui } from "../ui/state.js";
import { picks } from "../ui/turn.js";
import { Deck, Hand, HandCount } from "./Hand.jsx";
import { ActionOrbs, DragonLedger, DwarfLedger, HuntTimer, RecentreButton, TopBar } from "./Hud.jsx";
import { Lobby } from "./Lobby.jsx";
import { MoveLog, SinceYouLeft } from "./MoveLog.jsx";
import { CardDetail, Ending, Rules, TurnBand } from "./Overlays.jsx";
import { Tray } from "./Tray.jsx";
import { watch } from "./store.js";

export function App() {
    const open = createMemo(() => {
        watch();
        return opened();
    });
    // the board takes the keyboard only while it has something to pick
    createEffect(() => {
        watch();
        syncBoardKeys();
    });
    return (
        <>
            <Show when={open()} keyed fallback={<Lobby />}>
                {/* takes an argument, so Show calls it once: else opening the rules would rebuild the game screen */}
                {(_) => <Game />}
            </Show>
            <Rules />
        </>
    );
}

/** Escape cancels the pick, unless a dialog is open to take it. */
function cancelOnEscape(e) {
    if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("[aria-modal=true]")) return;
    const card = picks().card;
    const inPlay = document.activeElement === $("stage") || !!document.activeElement.closest(".hand, .tray");
    cancelPick();
    // the focus goes back to the card that was put back
    if (inPlay && card !== -1) document.querySelector(`.hand .card[data-id="${card}"] .card-press`)?.focus();
}

/** The game screen: everything around the board while a game is open. */
function Game() {
    const model = createMemo(
        () => {
            watch();
            const g = curGame();
            if (!g) return { ended: false, canRematch: false, isDragging: false };
            const finished = isDone(g) && !g.cancelled;
            const slot = seatOf(g, me);
            return {
                // the board turns grey once the game is over, unless the player asked to look at it
                ended: finished && opened().result !== "away",
                canRematch: finished && slot !== -1 && !!g.players[0] && !!g.players[1],
                isDragging: draggedCard() !== -1,
            };
        },
        undefined,
        { equals: false },
    );
    onMount(() => {
        document.addEventListener("keydown", cancelOnEscape);
        onCleanup(() => document.removeEventListener("keydown", cancelOnEscape));
    });
    return (
        <section class="game" ref={(el) => (ui.gameEl = el)} classList={{ ended: model().ended, dragging: model().isDragging }}>
            <TopBar />
            <HuntTimer />
            <div class="ledgers">
                <DragonLedger />
                <DwarfLedger />
            </div>
            <ActionOrbs />
            {/* before the moves and the hand: both make way for what it asks (its classes) */}
            <Tray />
            <MoveLog />
            <Hand />
            <HandCount />
            <div class="pile">
                <RecentreButton />
                <Deck />
            </div>
            <TurnBand />
            <CardDetail />
            <Ending canRematch={model().canRematch} />
            <SinceYouLeft />
        </section>
    );
}
