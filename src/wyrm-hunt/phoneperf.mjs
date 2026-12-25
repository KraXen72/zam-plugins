// How smoothly the widget runs, and how fast it starts, in a phone's own browser or on this computer.
// Drives a tab of the browser over its devtools socket, with no extra dependency for the phone: it runs
// on Windows' node against the adb-forwarded port.
//
// Phone run, with the phone plugged in, unlocked and charging. Build the widget first
// (node src/wyrm-hunt/build.mjs), then from the repo's root:
//
//   1. python3 -m http.server 8790 --bind 127.0.0.1
//   2. adb reverse tcp:8790 tcp:8790
//   3. adb forward tcp:9222 localabstract:chrome_devtools_remote
//   4. adb shell "am start -a android.intent.action.VIEW \
//        -d 'http://127.0.0.1:8790/widgets/com.zam.wyrm-hunt/widget.html?theme=dark\&perf' com.android.chrome"
//   5. node src/wyrm-hunt/phoneperf.mjs idle camera action
//   6. close the tab, then adb forward --remove tcp:9222, adb reverse --remove tcp:8790
//      and stop the server
//
// To compare two builds, serve a folder holding each build's widget.html and set
// WIDGET to its path on the server.
//
// Desktop run: WYRM_GPU=1 EMULATE=1 node src/wyrm-hunt/phoneperf.mjs camera. It serves this checkout's
// widget (WIDGET_FILE=<path>: another build's) and starts a browser of its own.
//
// Cases (default: idle camera action): idle, camera, camera-dwarves, erratic (fast flicks, reversals and
// pinches without a pause, 15 s), erratic-dwarves, action (bites, fire, a flight, a blow on the dragon),
// wheel, wheel-dwarves, start (only loads the page). Every case loads the page again, and says how long the
// board took to start.
//
// Settings, as environment variables:
//   PORT, CDP      phone: the server's port and the devtools address
//   WIDGET         phone: the widget's path on the server
//   IFRAME=1       the widget runs in an iframe like the Zam app's (look/speed-frame.html). On the phone the
//                  server must have that page beside the widget, as frame.html, and the tab must show it.
//   EMULATE=1      without a phone: a 412x915 touch screen at 2.625 on this computer. EMULATE=2560x1440@1
//                  is a screen of that size and pixel ratio. Needs WYRM_GPU=1. Its frame times are this
//                  computer's, not a phone's.
//   VSYNC=0        with EMULATE: draws as fast as it can, not at the screen's pace. "Within one refresh"
//                  then says nothing.
//   THROTTLE=4     slows the CPU
//   FIXED=1.0      holds the board at that resolution (canvas pixels per CSS pixel), and has it draw idle motion
//                  at every refresh. Without it the board adapts both, and two builds may not compare.
//                  Its numbers do not compare with those of a run without it: the figures move twice as often on a 120 Hz screen.
//   PARTS=a,b,c    switches one part of the board off after another (look/speed-parts.js has them; PARTS=all is
//                  every one) and plays the case without it and, before and after, with the board untouched.
//                  Prints what each part costs. A cost below the spread of the untouched runs says nothing.
//                  Implies FIXED=1.0.
//   GPUTIME=1      times the graphics card's work on each frame, in a browser that has timer queries (the
//                  desktop's; not Chrome on a phone with a Mali chip)
//   ALLOC=1        samples the JavaScript heap: bytes allocated per drawn frame
//   PROFILE=1      prints the functions with the most own time
//   SETUP='<js>'   runs the script in the page once the game has started, e.g. to try a change
//                  without rebuilding, or 'wyrmBoard.setWorld(1, 1)' for the world at its busiest
//   BOARD=0        stops the 3D board, to tell its cost from the interface's
//
// Like handperf.mjs, each case stages a practice game, plays a fixed burst of
// input and reports the frames the page took, what the board drew in them
// (GPU-independent counts) and the main thread's work.
//
// The page is loaded with the jig's seeded random numbers, so every run deals the same hand.
//
// A line that starts with VOID says why the numbers before it are worth nothing; the exit code is then 1.
import { PART_NAMES, switchOff } from "./look/speed-parts.js";
import { Page, openDesktop } from "./look/speed-page.mjs";
import { installRecorder, pinBoard } from "./look/speed-recorder.js";
import { costs, gapsOf, pace, percentiles, refreshInterval, resolutions, startLines } from "./look/speed-stats.js";

const { env } = process;
const WIDGET = env.WIDGET || "widgets/com.zam.wyrm-hunt/widget.html";
const FRAMED = !!env.IFRAME;
const PARTS = env.PARTS === "all" ? PART_NAMES : env.PARTS?.split(",").map((name) => name.trim());
const FIXED = Number(env.FIXED || (PARTS ? 1 : 0));
const SCREEN = emulatedScreen(env.EMULATE);

const CASES = {
    start: {},
    wheel: { side: "dragon", play: playWheel },
    "wheel-dwarves": { side: "dwarves", play: playWheel },
    camera: { side: "dragon", play: playCamera },
    "camera-dwarves": { side: "dwarves", play: playCamera },
    erratic: { side: "dragon", play: playErratic },
    "erratic-dwarves": { side: "dwarves", play: playErratic },
    idle: { side: "dragon", play: () => sleep(6000) },
    action: { side: "dragon", stage: stageAction, play: playAction },
};

/** Waits here, not in the page: asking the page to wait would show up as its own work. */
async function sleep(ms) {
    const until = performance.now() + ms;
    // Windows wakes a timer up to 16 ms late
    if (ms > 40) await new Promise((r) => setTimeout(r, ms - 20));
    while (performance.now() < until) await new Promise((r) => setImmediate(r));
}

/* ---- the cases --------------------------------------------------------------- */

/** A fixed pseudo-random sequence, so every run plays the same input (as in jig.mjs). */
function sequence(seed) {
    let x = seed;
    return () => {
        x = (Math.imul(x, 1103515245) + 12345) >>> 0;
        return x / 4294967296;
    };
}

/** The centre of the hand and of each card on screen. */
function handGeometry(page) {
    return page.eval(`(() => {
        const box = (el) => {
            const r = el.getBoundingClientRect();
            return [r.left + r.width / 2, r.top + r.height / 2];
        };
        const cards = [...document.querySelectorAll(".hand .card")].filter(c => c.style.opacity !== "0");
        return { hand: box(document.querySelector(".hand")), cards: cards.map(box) };
    })()`);
}

/** Swipes back and forth across the hand with sudden reversals, then taps cards in quick succession. */
async function playWheel(page) {
    const random = sequence(7);
    const width = await page.eval("innerWidth");
    for (let round = 0; round < 4; round++) {
        const { hand } = await handGeometry(page);
        let [x, y] = hand;
        await page.touch("touchStart", [[x, y]]);
        for (let i = 0; i < 50; i++) {
            x = Math.min(width - 10, Math.max(10, x + (random() - 0.5) * 140));
            await page.touch("touchMove", [[x, y + (random() - 0.5) * 20]]);
            await sleep(6);
        }
        await page.touch("touchEnd");
        await sleep(150);
        for (let i = 0; i < 6; i++) {
            const now = await handGeometry(page);
            const card = now.cards[Math.floor(random() * now.cards.length)];
            if (!card) continue;
            await page.touch("touchStart", [card]);
            await page.touch("touchEnd");
            await sleep(40 + random() * 80);
        }
    }
}

/** Turns the board's camera with one finger, slowly and abruptly, then pinches it in and out. */
async function playCamera(page) {
    const random = sequence(3);
    const [w, h] = await page.eval("[innerWidth, innerHeight]");
    const [cx, cy] = [w / 2, h * 0.4];
    for (let round = 0; round < 5; round++) {
        let [x, y] = [cx, cy];
        await page.touch("touchStart", [[x, y]]);
        for (let i = 0; i < 40; i++) {
            // every few moves the direction jumps: a slow drift, then a fast flick
            const speed = i % 10 < 6 ? 8 : 45;
            x += (random() - 0.5) * 2 * speed;
            y += (random() - 0.5) * 2 * speed;
            await page.touch("touchMove", [[x, y]]);
            await sleep(8);
        }
        await page.touch("touchEnd");
        await sleep(100);
        // a pinch: two fingers spreading and closing
        let spread = 60;
        await page.touch("touchStart", [[cx - spread, cy], [cx + spread, cy]]);
        for (let i = 0; i < 20; i++) {
            spread = Math.max(30, Math.min(400, spread + (i < 10 ? 25 : -25)));
            await page.touch("touchMove", [[cx - spread, cy], [cx + spread, cy]]);
            await sleep(10);
        }
        await page.touch("touchEnd");
        await sleep(100);
    }
}

/** How long the case `erratic` plays. */
const ERRATIC_MS = 15_000;

/** One gesture of the case `erratic`: how long it takes, and where the fingers are at the share `s` (0 to 1) of it. */
function erraticGesture(random, w, h) {
    const between = (least, most) => least + (most - least) * random();
    const size = Math.min(w, h);
    const from = [w * between(0.35, 0.65), h * between(0.3, 0.5)];
    const way = between(0, 2 * Math.PI);
    const along = (distance) => [from[0] + Math.cos(way) * distance, from[1] + Math.sin(way) * distance];
    const kind = random();
    // a flick, let go at full speed
    if (kind < 0.4) {
        const far = size * between(0.4, 0.8);
        return { ms: between(80, 160), at: (s) => [along(far * s)] };
    }
    // a finger that stays down and turns back again and again
    if (kind < 0.7) {
        const turns = Math.round(between(3, 7));
        const far = size * between(0.2, 0.5);
        return { ms: turns * between(60, 120), at: (s) => [along(far * Math.sin(s * turns * Math.PI))] };
    }
    // a pinch in and out, that slides as well
    const times = Math.round(between(1, 3));
    const [near, wide] = [size * 0.1, size * between(0.25, 0.4)];
    return {
        ms: times * between(140, 260),
        at: (s) => {
            const spread = near + (wide - near) * (0.5 - 0.5 * Math.cos(s * times * 2 * Math.PI));
            const [x, y] = along(size * 0.15 * s);
            return [[x - spread, y], [x + spread, y]];
        },
    };
}

/**
 * Turns and zooms the camera as fast as fingers go, without a pause. The fingers follow the clock, so they
 * go the same ways at the same times however fast the page answers. Each move waits for the page to take the last.
 */
async function playErratic(page) {
    const random = sequence(5);
    const [w, h] = await page.eval("[innerWidth, innerHeight]");
    const begin = performance.now();
    for (let due = 0; due < ERRATIC_MS; ) {
        const { ms, at } = erraticGesture(random, w, h);
        await page.touch("touchStart", at(0));
        for (let s = 0; s < 1; ) {
            s = Math.min(1, (performance.now() - begin - due) / ms);
            await page.touch("touchMove", at(s));
        }
        await page.touch("touchEnd");
        due += ms;
    }
}

/** Puts the practice game's pieces next to each other. */
async function stageAction(page) {
    await page.eval(`(() => {
        const w = window.wyrm;
        const g = w.curGame();
        // the computer must not move while the case plays
        clearTimeout(g.botTimer);
        g.botTimer = 0;
        const state = structuredClone(g.state);
        g.state = state;
        Object.assign(state, { phase: "play", turn: 1, actionsUsed: 0, actionsMax: 2, dragonFirstDone: true, pending: null, needDiscard: 0, fx: [] });
        state.dragon.pos = [0, 0];
        [[-2, 2], [0, 1], [2, -2]].forEach((pos, i) => (state.dwarves[i].pos = pos));
        w.refresh();
    })()`);
    await sleep(2000);
}

/** Bites, fire, a flight and a blow on the dragon. */
async function playAction(page) {
    const play = (effects) => page.eval(`window.wyrmBoard.play(${JSON.stringify(effects)}, undefined, undefined, () => {})`);
    // a bite that lands, and one that meets a shield
    await play([{ t: "attack", k: "bite", targets: [1], by: [] }]);
    await sleep(900);
    await play([{ t: "hit", target: 1, dmg: 2 }]);
    await sleep(2500);
    await play([{ t: "attack", k: "bite", targets: [1], by: [] }]);
    await sleep(900);
    await play([{ t: "block", target: 1 }]);
    await sleep(2500);
    // fire along the line to the Warden
    await play([{ t: "attack", k: "fire", targets: [1], by: [] }, { t: "fire", dir: 5 }]);
    await sleep(1800);
    await play([{ t: "block", target: 1 }]);
    await sleep(3000);
    // the dwarves strike and the dragon is wounded
    await play([{ t: "attack", k: "strike", targets: [-1], by: [1] }]);
    await sleep(700);
    await play([{ t: "wound", area: 0 }]);
    await sleep(1800);
    // a flight across the valley
    await page.eval(`(() => {
        const b = window.wyrmBoard;
        const view = structuredClone(b.view);
        view.dragon.pos = [-2, 0];
        b.play([{ t: "dragon", fly: true }], undefined, undefined, () => {});
        b.update(view);
    })()`);
    await sleep(4000);
}

/* ---- measuring --------------------------------------------------------------- */

const metric = (list, name) => list.metrics.find((m) => m.name === name).value;

/** The bytes of a sampled heap profile's tree. */
const allocated = (node) => node.selfSize + node.children.reduce((n, child) => n + allocated(child), 0);

/** The screen that EMULATE asks for, or null without it. */
function emulatedScreen(text) {
    if (!text) return null;
    if (text === "1") return { width: 412, height: 915, ratio: 2.625, mobile: true };
    const [, width, height, ratio = 1] = text.match(/^(\d+)x(\d+)(?:@([\d.]+))?$/) || [];
    if (!width) throw new Error("EMULATE is 1 or a screen such as 2560x1440@1");
    return { width: Number(width), height: Number(height), ratio: Number(ratio), mobile: false };
}

/** Loads the page again, and prints what it runs on and how it started. Returns the screen's refresh interval in ms. */
async function load(page, name) {
    if (SCREEN) {
        const { width, height, mobile } = SCREEN;
        // 0: the browser keeps its own pixel ratio (see openDesktop)
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: 0 });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
        await page.send("Page.bringToFront");
    }
    if (page.widget) await page.sendToWidget("Emulation.setCPUThrottlingRate", { rate: 1 });
    await page.reload();
    await page.waitFor("window.wyrmBoard && window.wyrmBoard.artDone", 120000);
    // the lobby stops the board, so the page refreshes as fast as the screen does
    await sleep(500);
    const start = await page.eval("window.speed.start()");
    const interval = refreshInterval(await page.eval("window.speed.refreshes(60)", true));
    const { renderer, width, height, ratio } = await page.eval("window.speed.screen()");
    console.log(`-- ${name}${FRAMED ? " in an iframe" : ""}: a page of ${(start.bytes / 1024).toFixed(0)} KB, ${width}x${height} at ${ratio.toFixed(2)}, a refresh every ${interval.toFixed(1)} ms, drawn by ${renderer}`);
    console.log(startLines(start).join("\n"));
    return interval;
}

/** Starts a practice game on the loaded page and sets it up as the settings say. */
async function startGame(page, scene) {
    if (scene.side === "dwarves") await page.tapText("The Dwarves");
    await page.tapText("Practice");
    await page.waitFor("window.wyrm && window.wyrm.curGame() && window.wyrm.curGame().state", 20000);
    await sleep(2500);
    // BOARD=0 stops the 3D board, to tell its cost from the interface's
    if (env.BOARD === "0") await page.eval("window.wyrmBoard.setActive(false)");
    if (FIXED) await page.eval(`(${pinBoard})(${FIXED})`);
    if (env.SETUP) await page.eval(env.SETUP);
    // whatever that changed may need new shaders
    if (FIXED || env.SETUP) await sleep(1500);
    if (env.THROTTLE) await page.sendToWidget("Emulation.setCPUThrottlingRate", { rate: Number(env.THROTTLE) });
}

/** Plays `scene` and records it. Returns the recording (see speed-recorder.js) with the main thread's work in ms (`work`). */
async function record(page, scene) {
    await scene.stage?.(page);
    await page.sendToWidget("Performance.enable");
    if (env.PROFILE) {
        await page.sendToWidget("Profiler.enable");
        await page.sendToWidget("Profiler.setSamplingInterval", { interval: 200 });
        await page.sendToWidget("Profiler.start");
    }
    if (env.ALLOC) await page.sendToWidget("HeapProfiler.startSampling", { samplingInterval: 8192, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    const before = await page.sendToWidget("Performance.getMetrics");
    await page.eval(`window.speed.record(${!!env.GPUTIME})`, true);
    await scene.play(page);
    const recording = await page.eval("window.speed.stop()", true);
    const after = await page.sendToWidget("Performance.getMetrics");
    const heap = env.ALLOC && (await page.sendToWidget("HeapProfiler.stopSampling")).profile;
    const profile = env.PROFILE && (await page.sendToWidget("Profiler.stop")).profile;
    const graphics = await page.eval("window.speed.graphics()", true);
    const passed = (name) => metric(after, name) - metric(before, name);
    const work = {
        ...Object.fromEntries(Object.entries({ script: "ScriptDuration", style: "RecalcStyleDuration", layout: "LayoutDuration", all: "TaskDuration" }).map(([key, name]) => [key, passed(name) * 1000])),
        layouts: passed("LayoutCount"),
        restyles: passed("RecalcStyleCount"),
    };
    return { ...recording, work, heap, profile, graphics };
}

/** Prints why the numbers of this page are worth nothing, if they are. Returns whether they are. */
async function isVoid(page) {
    const faults = await page.eval("window.speed.faults()").catch(() => []);
    if (!faults.length) return false;
    console.log("VOID: " + faults.join(", "));
    process.exitCode = 1;
    return true;
}

/** A recording as lines of text. */
function report(name, interval, recording) {
    const { frames, drawn, long, work, graphics, heap, profile } = recording;
    const refreshes = percentiles(gapsOf(frames));
    const board = percentiles(gapsOf(drawn.map((at) => frames[at])));
    const { within, heldUp, mean } = pace(recording, interval);
    const steps = resolutions(recording);
    const total = (key) => long.reduce((sum, frame) => sum + frame[key], 0).toFixed(0);
    const each = (n, digits = 0) => (n / Math.max(1, drawn.length)).toFixed(digits);
    const spread = (at) => `median ${at(0.5).toFixed(1)}, 95th ${at(0.95).toFixed(1)}, worst ${at(1).toFixed(1)}`;
    return [
        `${name}: ${frames.length - 1} refreshes, board drew ${drawn.length} frames at resolution ${steps.at(-1).ratio.toFixed(2)}${FIXED ? " (held there)" : ""}`,
        drawn.length && `  within one refresh: ${(within * 100).toFixed(1)}% of the drawn frames; mean ${mean.toFixed(1)} ms; ${heldUp} longer than two refreshes`,
        `  resolution over time: ${steps.map(({ ratio, seconds }) => `${ratio.toFixed(2)} for ${seconds.toFixed(1)} s`).join(", ")}`,
        `  refresh ms: ${spread(refreshes)}`,
        `  drawn frame ms: ${spread(board)}`,
        `  per drawn frame: ${each(recording.draws)} draw calls, ${each(recording.triangles / 1000, 1)}k triangles, ${each(recording.passes, 1)} passes, ${each(recording.pixels / 1e6, 2)}M pixels`,
        env.GPUTIME && (graphics ? `  graphics card ms per frame: ${spread(percentiles(graphics))}` : "  graphics card: this browser has no timer for it"),
        `  main thread ms: script ${work.script.toFixed(0)} (${each(work.script, 2)} per drawn frame), style ${work.style.toFixed(0)}, layout ${work.layout.toFixed(0)}, all tasks ${work.all.toFixed(0)} (${each(work.all, 2)} per drawn frame)`,
        `  layouts ${work.layouts}, style recalcs ${work.restyles}`,
        `  long frames ${long.length}, blocking ${total("blocking")} ms (script ${total("script")}, style+layout ${total("style")}, render ${total("render")})`,
        heap && `  allocated ${each(allocated(heap.head) / 1024, 1)} KB per drawn frame`,
        profile && topFunctions(profile),
    ].filter(Boolean);
}

/** Plays the scene with one of PARTS switched off after another, and the untouched board before and after each. Returns whether the numbers hold. */
async function comparePlays(page, name, interval, scene) {
    await page.eval("window.speedView = [window.wyrmBoard.camera.position.clone(), window.wyrmBoard.controls.target.clone()]");
    /** One play from the same view as all others, as ms per drawn frame, or null when it is void. */
    const play = async () => {
        await page.eval("(({ camera, controls }) => { camera.position.copy(window.speedView[0]); controls.target.copy(window.speedView[1]); controls.update(); })(window.wyrmBoard)");
        // a part that has changed may need new shaders
        await sleep(1500);
        const recording = await record(page, scene);
        if (await isVoid(page)) return null;
        const { mean, within } = pace(recording, interval);
        const { graphics, work, drawn } = recording;
        return { within, ms: { script: work.script / drawn.length, frame: mean, ...(graphics && { graphics: percentiles(graphics)(0.5) }) } };
    };
    const line = (part, { ms, within }, cost) => {
        const numbers = Object.entries(ms).map(([key, value]) => `${key} ${value.toFixed(2)}${cost ? ` (costs ${cost[key].toFixed(2)})` : ""}`);
        console.log(`  ${part.padEnd(10)} ${numbers.join(", ")}, ${(within * 100).toFixed(1)}% within one refresh`);
    };
    console.log(`${name}, one part off at a time, at resolution ${FIXED.toFixed(2)}: ms per drawn frame`);
    // the first time the page's scripts are not compiled yet
    if (!(await play())) return false;
    let before = await play();
    if (!before) return false;
    line("untouched", before);
    for (const part of PARTS) {
        try {
            await page.eval(switchOff(part, pinBoard, FIXED));
        } catch (e) {
            console.log(`  ${part.padEnd(10)} not in this build: ${e.message.split("\n")[0]}`);
            continue;
        }
        const without = await play();
        if (!without) return false;
        await page.eval("window.speedOn()");
        const after = await play();
        if (!after) return false;
        line(part, without, costs(before.ms, without.ms, after.ms));
        line("untouched", after);
        before = after;
    }
    return true;
}

/** Measures one case on a freshly loaded page. Returns whether its numbers hold. */
async function measure(page, name, scene) {
    const interval = await load(page, name);
    if (!scene.play) return !(await isVoid(page));
    await startGame(page, scene);
    if (PARTS) return comparePlays(page, name, interval, scene);
    const recording = await record(page, scene);
    console.log(report(name, interval, recording).join("\n"));
    return !(await isVoid(page));
}

/** The functions with the most own time in a CPU profile, as text lines. */
function topFunctions(profile) {
    const byNode = new Map(profile.nodes.map((n) => [n.id, n]));
    const own = new Map();
    profile.samples.forEach((id, i) => {
        const { functionName, url, lineNumber } = byNode.get(id).callFrame;
        const key = `${functionName || "(anonymous)"} ${url.split("/").pop()}:${lineNumber + 1}`;
        own.set(key, (own.get(key) || 0) + (profile.timeDeltas[i] || 0) / 1000);
    });
    const top = [...own].sort((a, b) => b[1] - a[1]).slice(0, 25);
    return top.map(([key, ms]) => `    ${ms.toFixed(0).padStart(6)} ms  ${key}`).join("\n");
}

const wanted = process.argv.length > 2 ? process.argv.slice(2) : ["idle", "camera", "action"];
for (const name of wanted) if (!CASES[name]) throw new Error("no case " + name + "; cases: " + Object.keys(CASES).join(", "));
for (const name of PARTS || []) if (!PART_NAMES.includes(name)) throw new Error("no part " + name + "; parts: " + PART_NAMES.join(", "));
if (env.EMULATE && (env.WIDGET || env.CDP || env.PORT)) throw new Error("EMULATE serves the widget and starts a browser by itself: choose the build with WIDGET_FILE, without WIDGET, CDP and PORT");

const desktop = SCREEN ? await openDesktop({ framed: FRAMED, vsync: env.VSYNC !== "0", ratio: SCREEN.ratio }) : null;
const phone = { cdp: env.CDP || "http://127.0.0.1:9222", address: `${env.PORT || "8790"}/${FRAMED ? WIDGET.replace(/[^/]*$/, "frame.html") : WIDGET}` };
let page = null;
try {
    page = await Page.open({ ...(desktop || phone), framed: FRAMED, script: `(${installRecorder})(${JSON.stringify({ framed: FRAMED })})` });
    // after a fault the browser or the phone is in no state to go on
    for (const name of wanted) if (!(await measure(page, name, CASES[name]))) break;
} catch (e) {
    if (page?.widget) await isVoid(page);
    throw e;
} finally {
    page?.close();
    await desktop?.close();
}
