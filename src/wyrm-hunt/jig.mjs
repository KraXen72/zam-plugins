// The shared set-up of the scripts that open the built widget (shots.mjs, look.mjs, handperf.mjs,
// flat/bake.mjs): the widget on a local server, a seeded practice game, and a staged turn with a
// fixed hand and pieces.
//
// WIDGET_FILE=<path> opens that built widget instead of this checkout's, to compare two builds.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { devices } from "playwright-core";
import { CARDS, DWARVES as DWARF_INFO } from "./rules.js";

const here = dirname(fileURLToPath(import.meta.url));
export const root = join(here, "..", "..");
export const widgetFile = process.env.WIDGET_FILE || join(root, "widgets", "com.zam.wyrm-hunt", "widget.html");

export const DRAGON = 0;
export const DWARVES = 1;
export const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
export const PHONE = devices["Pixel 7"];

// The two hands used by the scenes, as card specs ("bite 2/move 2": a card with Bite 2 or Move 2).
export const DRAGON_HAND = ["bite 2/move 2", "fire 2", "flight", "move 1/guard", "bite 3", "guard"];
export const DWARF_HAND = ["strike 1/step 1", "crossbow 1/march 1", "step 1/shield", "rally 1", "net/step 1", "strike 2"];
// The dragon in the middle with the Warden next to it, so Bite and Strike can be played.
export const PIECES = { dragon: [0, 0], dwarves: [[-2, 2], [0, 1], [2, -2]] };
export const LOG = [
    { n: 1, sender: "@computer:practice", side: DWARVES, text: "played Step 1." },
    { n: 2, sender: "@computer:practice", side: DWARVES, text: "played Crossbow 1: dragon wounded (Armour).", passes: DRAGON },
    { n: 3, sender: "@you:local", side: DRAGON, text: "drew two cards." },
];

/** The ids of the cards with these specs, each id used once. */
export function cardIds(specs) {
    const used = new Set();
    return specs.map((spec) => {
        const id = CARDS.findIndex((c, i) => !used.has(i) && c.opts.map((o) => o.k + (o.n ? " " + o.n : "")).join("/") === spec);
        if (id === -1) throw new Error("no card " + spec);
        used.add(id);
        return id;
    });
}

/** Serves the built widget on a free local port. */
async function serve() {
    const html = readFileSync(widgetFile);
    const server = createServer((req, res) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(html);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return server;
}

/** Replaces the page's random numbers (the deal's seeds and the computer's choices) with a fixed sequence. */
function seedRandom() {
    let x = 0x2f6b1d;
    const next = () => {
        x = (Math.imul(x, 1103515245) + 12345) >>> 0;
        return x / 4294967296;
    };
    Math.random = next;
    crypto.getRandomValues = (a) => {
        for (let i = 0; i < a.length; i++) a[i] = Math.floor(next() * 256);
        return a;
    };
}

/** Puts the open practice game into the scene's situation: the player's turn, with its hand and pieces. Runs in the page (see stageScene). */
function stage({ side, hand, foeHand, pieces, log, pending, netted, wounds, health }) {
    const w = window.wyrm;
    const g = w.curGame();
    // the computer must not move while the scene is set up
    clearTimeout(g.botTimer);
    g.botTimer = 0;
    // a new state object: the turn machine looks again only at a state it has not seen
    const st = structuredClone(g.state);
    g.state = st;
    Object.assign(st, { phase: "play", turn: side, actionsUsed: 0, actionsMax: 2, dragonFirstDone: true, furyUsed: false, pending: null, needDiscard: 0, winner: -1, reason: null, fx: [] });
    st.hands[side] = hand;
    if (foeHand) st.hands[1 - side] = foeHand;
    // no card is in a hand and in a deck
    st.decks = st.decks.map((deck, i) => deck.filter((id) => !st.hands[i].includes(id)));
    if (pending) {
        st.pending = pending;
        st.turn = pending.attacker;
    }
    st.dragon.pos = pieces.dragon;
    st.dragon.netted = !!netted;
    st.dragon.w = wounds;
    st.dwarves = pieces.dwarves.map((pos, i) => ({ pos, hp: health[i], alive: health[i] > 0 }));
    g.log = log;
    w.refresh();
}

/**
 * Stages `scene` in the page's open practice game: `side` plays with `hand` and the computer holds
 * `foeHand` (card specs; none: what it was dealt), the figures stand on `pieces`, the dragon has
 * `wounds` per area and may be `netted`, the dwarves have `health` left (0: dead), and `pending` is an
 * attack waiting for its answer.
 */
export function stageScene(page, { side, hand, foeHand, pieces = PIECES, pending, netted, wounds = [0, 0, 0, 0], health = DWARF_INFO.map((d) => d.hp) }) {
    return page.evaluate(stage, { side, hand: cardIds(hand), foeHand: foeHand && cardIds(foeHand), pieces, log: LOG, pending, netted, wounds, health });
}

/**
 * Serves the built widget and returns its URL and a function that stops the server. The
 * widget must be built first (pnpm build:wyrm-hunt).
 */
export async function serveWidget() {
    const server = await serve();
    return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

/**
 * Opens a page on the scene's device, starts a practice game as the scene's side and stages
 * it (see stageScene); a scene with `lobby` stays in the lobby, one with `fresh` shows the game as it starts.
 * `theme` is "dark" (as without it) or "light", and `board` the kind of board, "3d" or "flat".
 * `onError` gets the text of every error in the page and its console, from the start on; without
 * it, uncaught errors are printed. Returns the page and its browser context.
 */
export async function openScene(browser, url, scene, name = "page") {
    // Chromium here emulates WebGL, which the game itself would pass over for its flat board
    const board = scene.board || process.env.BOARD_KIND || "3d";
    const context = await browser.newContext(scene.device);
    await context.addInitScript(seedRandom);
    const page = await context.newPage();
    if (scene.onError) {
        page.on("pageerror", (e) => scene.onError(e.message));
        page.on("console", (m) => m.type() === "error" && scene.onError(m.text()));
    } else page.on("pageerror", (e) => console.error(name + ": " + e.message));
    await page.goto(url + `?theme=${scene.theme || "dark"}&perf&board=${board}`);
    await page.waitForFunction(() => window.wyrmBoard && window.wyrmBoard.artDone, null, { timeout: 240000 });

    // a lobby scene shows the screen before any game
    if (scene.lobby) {
        await page.waitForFunction(() => !document.getElementById("loading"));
        return { context, page };
    }
    if (scene.side === DWARVES) await page.click("text=The Dwarves", { force: true });
    await page.click("text=Practice", { force: true });
    await page.waitForFunction(() => window.wyrm.curGame() && window.wyrm.curGame().state);
    // a fresh scene shows the game as it starts, before the hands are kept
    if (scene.fresh) {
        await page.waitForTimeout(2500);
        return { context, page };
    }
    await stageScene(page, scene);
    // the pieces glide to their places and the cards fly in from the deck
    await page.waitForTimeout(2500);
    return { context, page };
}

/** Fills the page with every baked card picture, side by side, and saves it at `file`. */
export async function saveArtSheet(page, file) {
    const html = await page.evaluate(() => {
        const cells = Object.entries(window.wyrmBoard.art).map(([kind, src]) => `<figure><img src="${src}"><figcaption>${kind}</figcaption></figure>`);
        return `<body style="margin:0;background:#100f0f;color:#cecdc3;font:15px sans-serif;display:grid;grid-template-columns:repeat(4,320px);gap:8px;padding:8px">${cells.join("")}<style>figure{margin:0}img{width:320px;display:block}</style>`;
    });
    await page.setContent(html);
    await page.screenshot({ path: file, fullPage: true });
}
