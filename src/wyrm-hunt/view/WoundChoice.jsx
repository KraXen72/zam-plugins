// The wound choice: which part of the dragon takes the wounds that go past its armour. A sheet over the hand,
// in the hand's own area (board/areas.js), so the board and the dragon's ledger stay free. The rail asks the
// question and holds Play and Cancel.
import { createMemo, Index, Show } from "solid-js";
import { pickArea } from "../ui/choices.js";
import { draggedCard } from "../ui/press.js";
import { curGame } from "../ui/screens.js";
import { picks, turnState } from "../ui/turn.js";
import { AREA_ICON, Drops } from "./Hud.jsx";
import { woundParts } from "./model.js";
import { Icon, torn } from "./parts.jsx";
import { watch } from "./store.js";

/** What wounds do to a part, in a few words: "full: can't fly", or how many more it takes until then. */
function Effect(props) {
    return (
        <span class="effect">
            <Show when={props.part.left} fallback={props.part.coming ? "then full" : "full"}>
                <span class="num">{props.part.left}</span> more
            </Show>
            {props.part.loss && ": " + props.part.loss}
        </span>
    );
}

/** Whether the player is asked for the wounds' place now. A dragged card asks once it is let go. */
export const asksForPlace = () => turnState() === "wounds" && draggedCard() === -1;

export function WoundChoice() {
    const model = createMemo(
        () => {
            watch();
            return asksForPlace() ? woundParts(curGame().state) : null;
        },
        undefined,
        { equals: false },
    );
    return (
        <Show when={model()}>
            {(parts) => (
                <div class="paper wound-choice" classList={{ preselected: !picks().woundOrder.length }} ref={torn("t", 4, 21)} role="group" aria-label="Where the wound goes">
                    <Index each={parts()}>
                        {(part, a) => (
                            <button
                                type="button"
                                class="wound-row"
                                // a tap on a part that can't take a wound says why
                                aria-disabled={part().isLocked ? "true" : undefined}
                                aria-pressed={part().isLocked ? undefined : part().isPicked}
                                onClick={() => pickArea(a)}
                            >
                                <Icon name={AREA_ICON[a]} />
                                <span class="name">{part().name}</span>
                                <Effect part={part()} />
                                <Drops wounds={part().wounds} total={part().cap} coming={part().coming} />
                            </button>
                        )}
                    </Index>
                </div>
            )}
        </Show>
    );
}
