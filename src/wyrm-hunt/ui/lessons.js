// The first game teaches by playing: when a thing first matters, the rail says one extra sentence about it, a
// lesson. It asks for nothing and stops nothing.
//
// A lesson begins the first time its moment comes, and shows as long as the moment lasts: not while the player picks
// a target, for example, when the rail has other things to say. It is learned, and never comes again on this device,
// once it has stood there long enough to be read and the player has made a move, or once they have closed it. One
// moment has one lesson: when the player closes it, the next one waits for the next move, or for something else to do
// in this one, such as picking a target. A lesson that can wait (`isCalm`) comes only when the turn has had no other
// of its kind, so that a first turn is not a page to read.
//
// Where the rail has no room for both, a lesson takes the prompt's place. So it brings a `cue`: what to do now, which
// shows only there. The two have to fit beside the buttons of a small phone's rail (style/rail.css): about 100
// characters in the player's turn, 90 beside buttons, and 60 in an attack.
import { AREAS, DIRS, KIND_NAME, SIDE_DRAGON, SIDE_DWARVES, canFury, cardIds, defenceKind, rayDwarves } from "../rules.js";
import { refreshView } from "../view/store.js";
import { storeGet, storeSet } from "./dom.js";
import { lessonRecord, opened } from "./open-game.js";
import { readingTime } from "./reading.js";
import { picks, turnState } from "./turn.js";

const STORE_KEY = "wyrmhunt.lessons";

const DWARF_DECK_SIZE = cardIds(SIDE_DWARVES).length;

const isDragon = ({ slot }) => slot === SIDE_DRAGON;
/** The player's turn, with nothing picked. While the dragon is netted, its button to break free leaves room for the lesson about the net only. */
const isReady = (now) => now.state === "ready" && !(isDragon(now) && now.st.dragon.netted);
/** The first part of the dragon that is full of wounds and lost to it, by its number, or -1. The armour is none. */
const lostPart = ({ st }) => AREAS.findIndex(({ cap }, a) => a && st.dragon.w[a] >= cap);
const isArmourFull = ({ st }) => st.dragon.w[0] >= AREAS[0].cap;
const FIRE = 2;
const couldBurn = ({ st }) => st.dragon.w[FIRE] < AREAS[FIRE].cap && DIRS.some((_, dir) => rayDwarves(st, dir).length);
const hasMouse = () => !window.matchMedia?.("(hover: none)").matches;

/**
 * The lessons, the most urgent first: `when` its moment is, from where the game stands ({ state, st, slot } and the
 * other picks of turn.js); what it says then (`cue` and `text`); and the `page` of the rules that says more. `until`
 * gives a value that changes once the lesson is learned; without it, that is the number of moves. `isCalm` ones are
 * as true in the next turn.
 */
export const LESSONS = [
    {
        id: "placing",
        page: "Your turn",
        when: ({ state, place }) => state === "placing" && !place.some(Boolean),
        // a new hand is a move too, but teaches nothing of this
        until: ({ st }) => st.phase,
        cue: () => "Tap a glowing hex for the Archer.",
        text: () => "The Archer shoots from afar. The Warden and the Netter come next.",
    },
    {
        id: "blocking",
        page: "Blocking",
        when: ({ state }) => state === "blocking",
        cue: () => "Incoming attack!",
        text: ({ slot }) => `Each Block spends a ${KIND_NAME[defenceKind(slot)]}, but no action.`,
    },
    {
        id: "armour",
        page: "Wounds",
        when: (now) => now.state === "wounds" || (isReady(now) && isDragon(now) && isArmourFull(now)),
        cue: (now) => (isDragon(now) ? "" : "Tap a part for wounds past the armour."),
        text: (now) => (isDragon(now) ? "Your armour is full. Wounds now go to Flight, Fire or Move, and you can't use a part that is full." : "The dragon can't use a full part."),
    },
    {
        id: "fire",
        page: "Dragon cards",
        when: ({ state, cands }) => state === "target" && cands[0].k === "fire",
        cue: () => "Tap a glowing line.",
        text: () => "Fire hits every dwarf in the line, near or far.",
    },
    {
        id: "goal",
        page: "Goal",
        isCalm: true,
        when: isReady,
        text: (now) => (isDragon(now) ? "Kill all three dwarves, or survive until their cards run out. The bar at the top shows how many are left." : "Kill the dragon before you run out of cards. The bar at the top shows how many you have left."),
    },
    {
        id: "net",
        page: "Dwarf cards",
        when: ({ state, st }) => state === "ready" && st.dragon.netted,
        cue: (now) => (isDragon(now) ? "Netted!" : ""),
        text: (now) => (isDragon(now) ? "No Move or Flight until you break free with both actions." : "The dragon is netted: no Move or Flight until it spends a whole turn to break free."),
    },
    {
        id: "full-row",
        page: "Wounds",
        when: (now) => isReady(now) && lostPart(now) !== -1,
        text(now) {
            // a dragon that can't use Move may still fly
            const { name } = AREAS[lostPart(now)];
            return `${name} is full of wounds: ${isDragon(now) ? "you" : "the dragon"} can't use ${name} for the rest of the game.`;
        },
    },
    {
        id: "line-of-fire",
        page: "Dragon cards",
        when: (now) => isReady(now) && !isDragon(now) && couldBurn(now),
        text: () => "The dragon's fire hits every dwarf in a straight line from it, near or far. Keep out of its lines.",
    },
    {
        id: "hand-limit",
        page: "Your turn",
        // before that, the prompt says what a draw will cost
        when: ({ state }) => state === "discarding",
        cue: () => "Tap the cards to discard.",
        text: () => "You can hold no more than six.",
    },
    {
        id: "actions",
        page: "Your turn",
        isCalm: true,
        // the dragon has one action only in its first turn, and the dwarves three with Fury
        when: (now) => isReady(now) && now.st.actionsMax === 2,
        text: () => "The orbs at the bottom left are your two actions. After both, your turn ends by itself.",
    },
    {
        id: "timer",
        page: "Goal",
        isCalm: true,
        when: (now) => isReady(now) && now.st.decks[SIDE_DWARVES].length + now.st.hands[SIDE_DWARVES].length < DWARF_DECK_SIZE,
        text: (now) => (isDragon(now) ? "The bar at the top is the dwarves' time. Cards they play, block with or discard shorten it." : "The bar at the top is your time. Cards you play, block with or discard shorten it. A draw does not."),
    },
    {
        id: "fury",
        page: "Wounds",
        isCalm: true,
        when: (now) => isReady(now) && !isDragon(now) && canFury(now.st),
        text: () => "Fury, once in a game: the Warden takes a wound, and you get a third action in this turn.",
    },
    {
        id: "card-details",
        page: "Controls",
        isCalm: true,
        when: isReady,
        text: () => `To read what a card does, ${hasMouse() ? "right-click" : "hold a finger on"} it.`,
    },
];

const isKnown = (id) => LESSONS.some((lesson) => lesson.id === id);
/** The ids of the lessons this player has learned, on this device. */
const learned = new Set((storeGet(STORE_KEY) || "").split(",").filter(isKnown));
const store = () => storeSet(STORE_KEY, [...learned].join(","));

const valueOf = ({ until = ({ st }) => st?.n }, now) => now.st && until(now);

function learn(lesson, { begun }) {
    begun.delete(lesson);
    learned.add(lesson.id);
    store();
}

/** Brings the lessons of the open game up to date with it. Call it after every change to the game or to what is picked. */
export function syncLessons() {
    const record = opened()?.lessons;
    if (!record) return;
    const { begun, told, shown } = record;
    const now = { ...picks(), state: turnState() };
    const time = performance.now();
    if (shown) begun.get(shown.lesson).unread -= (time - record.at) / 1000;
    record.at = time;
    for (const [lesson, progress] of begun) {
        const value = valueOf(lesson, now);
        if (progress.value === value) continue;
        // a quick move came before the player could have read it
        if (progress.unread <= 0) learn(lesson, record);
        else progress.value = value;
    }
    if (now.st?.turn !== now.slot) record.hadCalm = false;

    const isDue = (lesson) => !learned.has(lesson.id) && lesson.when(now);
    const moment = `${now.st?.n} ${now.state}`;
    let lesson = [...begun.keys()].find(isDue);
    if (!lesson && !told.has(moment)) lesson = LESSONS.find((lesson) => isDue(lesson) && !(lesson.isCalm && record.hadCalm));
    if (!lesson) {
        record.shown = null;
        return;
    }
    const cue = lesson.cue?.(now) ?? "";
    const text = lesson.text(now);
    record.shown = { lesson, id: lesson.id, page: lesson.page, cue, text };
    told.add(moment);
    if (lesson.isCalm) record.hadCalm = true;
    if (!begun.has(lesson)) begun.set(lesson, { value: valueOf(lesson, now), unread: readingTime(cue + text) });
}

/** The lesson that the rail shows now, { id, cue, text, page }, or null. */
export const shownLesson = () => opened()?.lessons.shown ?? null;

/** The player has closed the lesson that shows. */
export function closeLesson() {
    const { lessons } = opened();
    if (!lessons.shown) return;
    learn(lessons.shown.lesson, lessons);
    lessons.shown = null;
    syncLessons();
    refreshView();
}

/** Has every lesson come again at its moment. Returns whether one shows at once. */
export function repeatLessons() {
    learned.clear();
    store();
    opened().lessons = lessonRecord();
    syncLessons();
    refreshView();
    return !!shownLesson();
}

/** Has no lesson come any more but the one called `only`, if any. The scripts that look at one moment of a game call this. */
export function skipLessons(only) {
    for (const { id } of LESSONS) learned.add(id);
    learned.delete(only);
    opened().lessons = lessonRecord();
    syncLessons();
}
