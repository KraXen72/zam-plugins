// The whole interface over the 3D board: the lobby or the open game, and the rules.
import { createMemo, Show } from "solid-js";
import { isDone, seatOf } from "../ui/room.js";
import { curGame } from "../ui/screens.js";
import { me, ui, view } from "../ui/state.js";
import { Deck, Hand, HandCount } from "./Hand.jsx";
import { ActionOrbs, DragonLedger, DwarfLedger, HuntTimer, TopBar } from "./Hud.jsx";
import { Lobby } from "./Lobby.jsx";
import { MoveLog, SinceYouLeft } from "./MoveLog.jsx";
import { CardDetail, Ending, Rules, TurnBand } from "./Overlays.jsx";
import { Tray } from "./Tray.jsx";
import { watch } from "./store.js";

export function App() {
    const open = createMemo(() => {
        watch();
        return view.gid;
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

/** The game screen: everything around the board while a game is open. */
function Game() {
    const model = createMemo(
        () => {
            watch();
            const g = curGame();
            if (!g) return { ended: false, canRematch: false };
            const finished = isDone(g) && !g.cancelled;
            const slot = seatOf(g, me);
            return {
                // the board turns grey once the game is over, unless the player asked to look at it
                ended: finished && view.boardViewed !== g.gid,
                canRematch: finished && slot !== -1 && !!g.players[0] && !!g.players[1],
            };
        },
        undefined,
        { equals: false },
    );
    return (
        <section class="game" ref={(el) => (ui.gameEl = el)} classList={{ ended: model().ended }}>
            <TopBar />
            <HuntTimer />
            <div class="ledgers">
                <DragonLedger />
                <DwarfLedger />
            </div>
            <MoveLog />
            <ActionOrbs />
            <Tray />
            <Hand />
            <div class="pile">
                <HandCount />
                <Deck />
            </div>
            <TurnBand />
            <CardDetail />
            <Ending canRematch={model().canRematch} />
            <SinceYouLeft />
        </section>
    );
}
