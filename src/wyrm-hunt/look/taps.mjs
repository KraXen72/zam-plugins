// Whether the game answers every tap that does nothing: the taps a player makes by mistake, made for real at every
// size (see screens.mjs for the sizes, the moments and how to pick some), each with what the game says to it.
//
// An answer is a text that appears on the screen within a moment of the tap: the warning over the tray (.notice), or
// any element with the attribute data-answer, which is also how a card or figure that lights up as an answer says so.
// A tap on a hex, or on a figure while a card is picked, needs its answer where the player looks: at most NEAR px away.
import { DRAGON, DWARVES, MOMENTS, PIECES, cardIds, deviceOf, stageMoment } from "../jig.mjs";
import { faultsIn, reportFaults } from "./faults.mjs";
import { SIDE_NAME, eachScreen, momentsOf } from "./screens.mjs";

const ANSWER = ".notice, [data-answer]";
/** How long after a tap its answer may take to appear, in ms. */
const ANSWERS_WITHIN = 350;
/** By so many px an answer may run off the screen: its padding, not its text. */
const EDGE = 8;
/** How far from the tap the answer to a tap on the board may stand, in px. */
const NEAR = 120;

const hex = (q, r) => ({ hex: [q, r] });
const card = (spec) => ({ card: spec });
const element = (selector) => ({ element: selector });

/** Nobody stands next to the dragon or in line with it. */
const FAR = { dragon: [0, 0], dwarves: [[-2, 1], [-1, 2], [2, -1]] };
/** The Warden stands between the Archer and the dragon. */
const SHADED = { dragon: [0, 0], dwarves: [[0, 2], [0, 1], [2, -1]] };
/** The Archer and the Warden are in line with the dragon, the Netter is not. */
const TWO_LINES = { dragon: [0, 0], dwarves: [[0, -2], [0, 1], [2, -1]] };
const BITTEN = { dragon: [0, 0], dwarves: [[-1, 0], [0, 1], [2, -1]] };

/**
 * The taps by side: the moment (of MOMENTS in jig.mjs) they are made in, what is tapped by mistake, the tap itself,
 * and what differs from the moment.
 */
const TAPS = {
    [DRAGON]: [
        ["hands", "a card", card("fire 2")],
        ["hands", "a hex", hex(1, 0)],
        ["ready", "an empty hex", hex(1, 0)],
        ["ready", "the own dragon", hex(0, 0)],
        ["ready", "a dwarf next to the dragon", hex(0, 1)],
        ["ready", "Flight, wings full", card("flight"), { wounds: [4, 2, 0, 0] }],
        ["ready", "Move, legs full", card("move 2"), { hand: ["move 2"], wounds: [4, 0, 0, 3] }],
        ["ready", "Fire, throat full", card("fire 2"), { wounds: [4, 0, 2, 0] }],
        ["ready", "Fire, nobody in line", card("fire 2"), { pieces: FAR }],
        ["ready", "Bite, nobody next to it", card("bite 3"), { pieces: FAR }],
        ["ready", "Guard as an action", card("guard")],
        ["ready", "Bite or Move, nobody next to it (goes on as Move)", card("bite 2/move 2"), { pieces: FAR }],
        ["ready", "the empty deck", element(".deck"), { noDeck: true }],
        ["netted", "Flight", card("flight")],
        ["netted", "Move", card("move 2"), { hand: ["move 2"] }],
        ["netted", "Bite or Move (goes on as Bite)", card("bite 2/move 2")],
        ["netted", "Break free, one action used", element(".tray .btn.primary"), { rules: { actionsUsed: 1 } }],
        ["target", "Flight to a taken hex", hex(0, 1)],
        ["target", "Move to a hex out of reach", hex(2, 0), { hand: ["move 1/guard"], cards: ["move 1/guard"] }],
        ["target", "Bite at a dwarf too far away", hex(2, -1), { pieces: BITTEN, cards: ["bite 3"] }],
        ["fire", "a hex with nobody in that line", hex(-1, 0), { pieces: TWO_LINES }],
        ["fire", "a dwarf out of line", hex(2, -1), { pieces: TWO_LINES }],
        ["option", "the board", hex(0, 1)],
        ["hits2", "a card without a Guard", card("fire 2")],
        ["hits2", "the own dragon", hex(0, 0)],
        ["hits2", "the deck", element(".deck")],
        ["hits2-helpless", "the hit", element(".hit"), { hand: ["fire 2", "flight"] }],
        ["hits2-blocked", "a second hit with one Guard", element(".hit:not(.blocked)"), { hand: ["guard", "flight"] }],
        ["discard", "one card too many", card("fire 2"), { hand: [...MOMENTS[DRAGON].ready.hand, "move 2"], rules: { needDiscard: 1 } }],
        ["discard", "Discard with too few cards", element(".tray .btn.primary"), { cards: [] }],
        ["discard", "the deck", element(".deck"), { cards: [] }],
        ["waiting", "a card", card("fire 2")],
        ["waiting", "a hex", hex(1, 0)],
        ["waiting", "the deck", element(".deck")],
    ],
    [DWARVES]: [
        ["placing", "a hex next to the dragon", hex(1, 0)],
        ["placing", "the dragon's hex", hex(0, 0)],
        ["placing", "a fourth hex", hex(0, -2), { taps: [[-2, 0], [2, 0], [0, 2]] }],
        ["placing", "a card", card("march 1")],
        ["ready", "an own dwarf", hex(0, 1)],
        ["ready", "the dragon", hex(0, 0)],
        ["ready", "Strike, nobody next to the dragon", card("strike 2"), { pieces: FAR }],
        ["ready", "Rally, nobody next to the dragon", card("rally 1"), { pieces: FAR }],
        ["ready", "Strike or Step, nobody next to the dragon (goes on as Step)", card("strike 1/step 1"), { pieces: FAR }],
        ["ready", "Crossbow, not in line", card("crossbow 1"), { hand: ["crossbow 1"], pieces: FAR }],
        ["ready", "Crossbow, a dwarf in between", card("crossbow 1"), { hand: ["crossbow 1"], pieces: SHADED }],
        ["ready", "Crossbow, Archer dead", card("crossbow 1"), { hand: ["crossbow 1"], health: [0, 6, 4] }],
        ["ready", "Net, dragon netted", card("net"), { hand: ["net"], netted: true }],
        ["ready", "Net, Netter dead", card("net"), { hand: ["net"], health: [5, 6, 0] }],
        ["ready", "Shield as an action", card("shield"), { hand: ["shield"] }],
        ["ready", "Fury, used", element(".btn.fury"), { rules: { furyUsed: true } }],
        ["ready", "Fury, Warden on his last health", element(".btn.fury"), { health: [5, 1, 4] }],
        ["target", "Strike with a dwarf too far away", hex(-2, 2)],
        ["target", "Strike at an empty hex", hex(-1, 0)],
        ["target", "Step onto the dragon", hex(0, 0), { cards: ["step 1/shield"] }],
        ["march-from", "Step to a hex too far away", hex(0, 2), { cards: ["step 1/shield"] }],
        ["march-from", "Step to a taken hex", hex(0, 0), { pieces: { dragon: [0, 0], dwarves: [[-1, 1], [0, 1], [2, -2]] }, cards: ["step 1/shield"], taps: [[-1, 1]] }],
        ["march-again", "March with the dwarf who has moved", hex(-1, 2)],
        ["rally", "Rally with a dwarf too far away", hex(-2, 2), { taps: [] }],
        ["wound", "the Armour row", element(".ledger.dragon .lrow:nth-of-type(1)"), { wounds: [3, 0, 2, 0] }],
        ["wound", "a full row", element(".ledger.dragon .lrow:nth-of-type(3)"), { wounds: [3, 0, 2, 0] }],
        ["hit1", "a card without a Shield", card("rally 1")],
        ["hit1", "the dwarf who is hit", hex(0, 1)],
        ["waiting", "an own dwarf", hex(0, 1)],
    ],
};

/** Notes from now on in window.answers every element that appears or changes as an answer, and in window.pulses the dwarves the board rings. Runs in the page. */
function recordAnswers(selector) {
    window.answers = new Set();
    const note = (node) => {
        const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
        if (!el) return;
        const inside = el.closest(selector);
        if (inside) window.answers.add(inside);
        for (const answer of el.querySelectorAll(selector)) window.answers.add(answer);
    };
    new MutationObserver((changes) => {
        for (const { type, target, addedNodes } of changes) type === "childList" ? addedNodes.forEach(note) : note(target);
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-answer"] });
    const board = window.wyrmBoard;
    const pulse = board.pulseDwarves;
    board.pulseDwarves = function (list) {
        window.pulses = list;
        return pulse.call(this, list);
    };
}

/** What the game has said since the last look: its text, and how far from the point `at` (null: anywhere) it stands. Runs in the page. */
function takeAnswers([at, EDGE]) {
    const said = [];
    let distance = Infinity;
    for (const el of window.answers) {
        const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
        // an answer that is gone already, or runs off the screen by more than its own edge, can't be read
        const isOnScreen = left > -EDGE && top > -EDGE && right < innerWidth + EDGE && bottom < innerHeight + EDGE;
        if (!el.isConnected || !width || !height || !isOnScreen) continue;
        said.push(el.textContent.trim() || "(lights up)");
        if (at) distance = Math.min(distance, Math.hypot(Math.max(left - at[0], 0, at[0] - right), Math.max(top - at[1], 0, at[1] - bottom)));
    }
    if (window.pulses?.length) said.push("(rings the dwarves)");
    return { text: [...new Set(said)].join(" "), distance: at && said.length ? Math.round(distance) : null };
}

/** Taps for real, and returns what the player could see of the target before, and what the game says. */
async function tapAt(page, { hand }, tap, isTouch) {
    let looks;
    let at = null;
    if (tap.hex) {
        at = await page.evaluate((hex) => window.wyrmBoard.screenOf(...hex), tap.hex);
        if (!isTouch) await page.mouse.move(...at);
        looks = await page.evaluate(([[x, y], isTouch]) => {
            const stage = document.getElementById("stage");
            const over = document.elementFromPoint(x, y);
            // a part of the interface that takes the tap instead of the board
            if (!stage.contains(over)) return `covered by .${over.className}`;
            return isTouch ? "" : `cursor ${stage.style.cursor || "default"}`;
        }, [at, isTouch]);
    }
    await page.evaluate(() => {
        window.answers.clear();
        window.pulses = null;
    });
    if (!tap.hex) {
        const selector = tap.element || `.hand .card[data-id="${cardIds(hand)[hand.indexOf(tap.card)]}"] .card-press`;
        // a click event, since on a phone the card may be scrolled out of the wheel
        looks = await page.evaluate((selector) => {
            const el = document.querySelector(selector);
            if (!el) return "not on the screen";
            const card = el.closest(".card");
            const looks = [el.disabled && "disabled", card?.classList.contains("dim") && "greyed", card?.querySelector(".opt.lost") && "struck option"];
            el.click();
            return looks.filter(Boolean).join(", ");
        }, selector);
    } else if (isTouch) await page.touchscreen.tap(...at);
    else await page.mouse.click(...at);
    await page.waitForTimeout(ANSWERS_WITHIN);
    return { looks, ...(await page.evaluate(takeAnswers, [at, EDGE])) };
}

/** Whether the answer to this tap has to stand beside it: on a hex, and on a figure once a card is picked. */
function needsTag({ hex }, { pieces = PIECES, cards = [] }) {
    if (!hex) return false;
    const isOnFigure = [pieces.dragon, ...pieces.dwarves].some((at) => at.join() === hex.join());
    return !isOnFigure || cards.length > 0;
}

/** Every tap once, with what the player sees of its target before and what the game says, and where the screens differ, on how many of them. */
function printAnswers(found) {
    const shares = (texts) => {
        const all = Map.groupBy(texts, (text) => text);
        return [...all].map(([text, same]) => (all.size > 1 ? `${text} (${same.length} of ${texts.length} screens)` : text)).join("; ");
    };
    for (const side of [DRAGON, DWARVES]) {
        const screens = Object.entries(found).filter(([at]) => at.endsWith(" " + SIDE_NAME[side])).sort();
        if (!screens.length) continue;
        const all = [...new Set(screens.flatMap(([, answers]) => Object.keys(answers)))];
        for (const name of all) {
            const answers = screens.map(([, answers]) => answers[name]).filter(Boolean);
            console.log(`${SIDE_NAME[side]} ${name} | ${shares(answers.map((a) => a.looks || "as usual"))} | ${shares(answers.map((a) => a.text || "NOTHING"))}`);
        }
        console.log(`\n${SIDE_NAME[side]}, taps without an answer: ${screens.map(([at, answers]) => `${at.slice(0, at.lastIndexOf(" "))} ${Object.values(answers).filter((a) => !a.text).length} of ${Object.keys(answers).length}`).join(", ")}\n`);
    }
}

export async function taps(browser, out, base) {
    const known = faultsIn(base, "taps");
    const found = {};
    const faults = await eachScreen(browser, async (page, { side, size, at, onFault }) => {
        await page.evaluate(recordAnswers, ANSWER);
        const wanted = momentsOf(side);
        for (const [moment, what, tap, but] of TAPS[side].filter(([moment]) => wanted.includes(moment))) {
            const scene = { ...MOMENTS[side][moment], ...but };
            const name = `${moment}: ${what}`;
            try {
                await stageMoment(page, side, scene);
                const answer = await tapAt(page, scene, tap, deviceOf(size).hasTouch);
                (found[at] ??= {})[name] = answer;
                const which = `${SIDE_NAME[side]} ${name}`;
                if (!answer.text) onFault({ at, what: `${which}: no answer`, detail: answer.looks, kind: "a tap without an answer" });
                else if (needsTag(tap, scene) && answer.distance > NEAR) onFault({ at, what: `${which}: the answer is far from the tap`, detail: `${answer.distance} px` });
                await page.mouse.move(1, 1);
            } catch (e) {
                onFault({ at, what: `${SIDE_NAME[side]} ${name}: can't be staged`, detail: e.message.split("\n")[0] });
            }
        }
    });
    printAnswers(found);
    reportFaults(out, "taps", { found, faults }, known);
}
