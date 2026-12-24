// How smoothly the widget runs in the phone's own browser. Drives a tab of the
// phone's Brave over its devtools socket, with no extra dependency: it runs on
// Windows' node against the adb-forwarded port.
//
// Phone run, from WSL with the phone plugged in, unlocked and charging. Build the
// widget first (node src/wyrm-hunt/build.mjs), then from the repo's root:
//
//   1. python3 -m http.server 8790 --bind 127.0.0.1
//   2. adb.exe reverse tcp:8790 tcp:8790
//   3. adb.exe forward tcp:9222 localabstract:chrome_devtools_remote
//   4. adb.exe shell "am start -a android.intent.action.VIEW \
//        -d 'http://127.0.0.1:8790/widgets/com.zam.wyrm-hunt/widget.html?theme=dark&perf' com.brave.browser"
//   5. node.exe src/wyrm-hunt/phoneperf.mjs idle camera action
//   6. close the tab, then adb.exe forward --remove tcp:9222, adb.exe reverse --remove tcp:8790
//      and stop the server
//
// To compare two builds, serve a folder holding each build's widget.html and set
// WIDGET to its path on the server.
//
// Cases (default: idle camera action): idle, camera, camera-dwarves, action
// (bites, fire, a flight, a blow on the dragon), wheel, wheel-dwarves.
//
// Settings, as environment variables (to node.exe they pass through WSLENV, e.g.
// WSLENV=PORT:CDP PORT=8791 node.exe ...):
//   PORT, CDP      the server's port and the devtools address
//   WIDGET         the widget's path on the server
//   EMULATE=1      without a phone: a 412x915 touch screen at 2.625 in a desktop
//                  browser started with --remote-debugging-port. THROTTLE=4 slows its
//                  CPU. Its frame times are the desktop GPU's, not a phone's.
//   REFRESH=1      prints the drawn frames' gaps too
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
// The page is reloaded before each case with the jig's seeded random numbers,
// so every run deals the same hand.

const PORT = process.env.PORT || "8790";
const CDP = process.env.CDP || "http://127.0.0.1:9222";
const WIDGET = process.env.WIDGET || "widgets/com.zam.wyrm-hunt/widget.html";
const URL_PATH = `${PORT}/${WIDGET}`;

const CASES = {
    wheel: { side: "dragon", play: playWheel },
    "wheel-dwarves": { side: "dwarves", play: playWheel },
    camera: { side: "dragon", play: playCamera },
    "camera-dwarves": { side: "dwarves", play: playCamera },
    idle: { side: "dragon", play: (page) => sleep(page, 6000) },
    action: { side: "dragon", play: playAction },
};

const sleep = (page, ms) => page.eval(`new Promise(r => setTimeout(r, ${ms}))`, true);

/* ---- a small CDP client over the page's devtools socket ---------------------- */

/** A devtools page target: finds the widget's tab and speaks CDP to it. */
class Page {
    static async open() {
        const targets = await (await fetch(`${CDP}/json/list`)).json();
        let target = targets.find((t) => t.type === "page" && t.url.includes(URL_PATH));
        // a desktop browser lets the harness open its own tab
        if (!target && process.env.EMULATE) target = await (await fetch(`${CDP}/json/new?http://127.0.0.1:${URL_PATH}?theme=dark%26perf`, { method: "PUT" })).json();
        if (!target) throw new Error(`no widget tab at ${URL_PATH}: open it in the phone's browser first`);
        const ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            ws.onopen = resolve;
            ws.onerror = () => reject(new Error("cannot reach " + target.webSocketDebuggerUrl));
        });
        const page = new Page(ws);
        await page.send("Page.enable");
        await page.send("Runtime.enable");
        // once per session: a script added again would run twice on the next load
        await page.send("Page.addScriptToEvaluateOnNewDocument", { source: INIT });
        return page;
    }

    constructor(ws) {
        this.ws = ws;
        this.nextId = 0;
        this.pending = new Map();
        ws.onmessage = (event) => {
            const message = JSON.parse(event.data);
            const waiting = message.id && this.pending.get(message.id);
            if (!waiting) return;
            this.pending.delete(message.id);
            if (message.error) waiting.reject(new Error(message.error.message));
            else waiting.resolve(message.result);
        };
    }

    send(method, params = {}) {
        const id = ++this.nextId;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }

    /** Runs `expression` in the page; with `awaitPromise`, waits for its promise. Returns the value. */
    async eval(expression, awaitPromise = false) {
        const r = await this.send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
    }

    /** Waits until `expression` is true in the page. */
    async waitFor(expression, timeout) {
        const start = Date.now();
        while (!(await this.eval(expression))) {
            if (Date.now() - start > timeout) throw new Error("timed out waiting for " + expression);
            await new Promise((r) => setTimeout(r, 250));
        }
    }

    touch(type, points) {
        return this.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : points.map(([x, y]) => ({ x, y })) });
    }

    /** Taps `selector`'s element after finding it by its text, the way a finger would. */
    async tapText(text) {
        const point = await this.eval(`(() => {
            const el = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return [r.left + r.width / 2, r.top + r.height / 2];
        })()`);
        if (!point) throw new Error(`no button "${text}"`);
        await this.touch("touchStart", [point]);
        await this.touch("touchEnd", []);
    }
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
            await sleep(page, 6);
        }
        await page.touch("touchEnd", []);
        await sleep(page, 150);
        for (let i = 0; i < 6; i++) {
            const now = await handGeometry(page);
            const card = now.cards[Math.floor(random() * now.cards.length)];
            if (!card) continue;
            await page.touch("touchStart", [card]);
            await page.touch("touchEnd", []);
            await sleep(page, 40 + random() * 80);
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
            await sleep(page, 8);
        }
        await page.touch("touchEnd", []);
        await sleep(page, 100);
        // a pinch: two fingers spreading and closing
        let spread = 60;
        await page.touch("touchStart", [[cx - spread, cy], [cx + spread, cy]]);
        for (let i = 0; i < 20; i++) {
            spread = Math.max(30, Math.min(400, spread + (i < 10 ? 25 : -25)));
            await page.touch("touchMove", [[cx - spread, cy], [cx + spread, cy]]);
            await sleep(page, 10);
        }
        await page.touch("touchEnd", []);
        await sleep(page, 100);
    }
}

/** Puts the practice game's pieces next to each other, then plays bites, fire, a flight and a blow on the dragon. */
async function playAction(page) {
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
    await sleep(page, 2000);
    await resetRecords(page);
    const play = (effects) => page.eval(`window.wyrmBoard.play(${JSON.stringify(effects)}, undefined, undefined, () => {})`);
    // a bite that lands, and one that meets a shield
    await play([{ t: "attack", k: "bite", targets: [1], by: [] }]);
    await sleep(page, 900);
    await play([{ t: "hit", target: 1, dmg: 2 }]);
    await sleep(page, 2500);
    await play([{ t: "attack", k: "bite", targets: [1], by: [] }]);
    await sleep(page, 900);
    await play([{ t: "block", target: 1 }]);
    await sleep(page, 2500);
    // fire along the line to the Warden
    await play([{ t: "attack", k: "fire", targets: [1], by: [] }, { t: "fire", dir: 5 }]);
    await sleep(page, 1800);
    await play([{ t: "block", target: 1 }]);
    await sleep(page, 3000);
    // the dwarves strike and the dragon is wounded
    await play([{ t: "attack", k: "strike", targets: [-1], by: [1] }]);
    await sleep(page, 700);
    await play([{ t: "wound", area: 0 }]);
    await sleep(page, 1800);
    // a flight across the valley
    await page.eval(`(() => {
        const b = window.wyrmBoard;
        const view = structuredClone(b.view);
        view.dragon.pos = [-2, 0];
        b.play([{ t: "dragon", fly: true }], undefined, undefined, () => {});
        b.update(view);
    })()`);
    await sleep(page, 4000);
}

/* ---- measuring --------------------------------------------------------------- */

// set before the page loads: the seeded random numbers, the frame and long-frame recorders,
// and counters of what WebGL draws
const INIT = `
(() => {
    let x = 0x2f6b1d;
    const next = () => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return x / 4294967296; };
    Math.random = next;
    crypto.getRandomValues = (a) => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(next() * 256); return a; };
    window.__frames = [];
    window.__drawn = [];
    window.__long = [];
    window.__record = false;
    const count = (window.__gl = { draws: 0, triangles: 0, passes: 0, pixels: 0 });
    let fresh = true;
    let seen = 0;
    const gl = WebGL2RenderingContext.prototype;
    const bind = gl.bindFramebuffer;
    gl.bindFramebuffer = function (...args) { fresh = true; return bind.apply(this, args); };
    for (const [name, vertices, instances] of [["drawArrays", 2], ["drawElements", 1], ["drawArraysInstanced", 2, 3], ["drawElementsInstanced", 1, 4]]) {
        const draw = gl[name];
        gl[name] = function (...args) {
            if (window.__record) {
                count.draws++;
                if (args[0] === this.TRIANGLES) count.triangles += (args[vertices] / 3) * (instances ? args[instances] : 1);
                // a pass: the first draw into a framebuffer since it was bound; its pixels are the viewport's
                if (fresh) {
                    fresh = false;
                    count.passes++;
                    const view = this.getParameter(this.VIEWPORT);
                    count.pixels += view[2] * view[3];
                }
            }
            return draw.apply(this, args);
        };
    }
    let last = 0;
    const tick = (t) => {
        if (window.__record) {
            window.__frames.push(t);
            // the board drew since the last refresh
            if (count.draws !== seen) window.__drawn.push(last);
            seen = count.draws;
        }
        last = t;
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    try {
        new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
                window.__long.push({ duration: e.duration, blocking: e.blockingDuration, script: e.scripting, style: e.styleAndLayout, render: e.render });
            }
        }).observe({ type: "long-animation-frame" });
    } catch (e) {}
})();
`;

const metric = (list, name) => list.metrics.find((m) => m.name === name).value;

const resetRecords = (page) => page.eval("window.__frames.length = window.__drawn.length = window.__long.length = 0; Object.assign(window.__gl, { draws: 0, triangles: 0, passes: 0, pixels: 0 })");

/** The gaps between timestamps, sorted, and a function for their percentiles. */
function spread(times) {
    const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
    return { gaps, at: (p) => gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * p))] ?? NaN };
}

/** The bytes of a sampled heap profile's tree. */
const allocated = (node) => node.selfSize + node.children.reduce((n, child) => n + allocated(child), 0);

async function measure(page, name, scene) {
    if (process.env.EMULATE) {
        await page.send("Emulation.setDeviceMetricsOverride", { width: 412, height: 915, deviceScaleFactor: 2.625, mobile: true });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
        await page.send("Page.bringToFront");
    }
    await page.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    // a fresh load with the seeded random numbers, then a practice game as the case's side
    await page.send("Page.reload");
    await page.waitFor("window.wyrmBoard && window.wyrmBoard.artDone", 120000);
    if (scene.side === "dwarves") await page.tapText("The Dwarves");
    await page.tapText("Practice");
    await page.waitFor("window.wyrm && window.wyrm.curGame() && window.wyrm.curGame().state", 20000);
    await sleep(page, 2500);
    // BOARD=0 stops the 3D board, to tell its cost from the interface's
    if (process.env.BOARD === "0") await page.eval("window.wyrmBoard.setActive(false)");
    if (process.env.SETUP) await page.eval(process.env.SETUP);
    if (process.env.THROTTLE) await page.send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.THROTTLE) });

    await page.send("Performance.enable");
    let before = null;
    let profile = null;
    let heap = null;
    if (process.env.PROFILE) {
        await page.send("Profiler.enable");
        await page.send("Profiler.setSamplingInterval", { interval: 200 });
        await page.send("Profiler.start");
    }
    if (process.env.ALLOC) await page.send("HeapProfiler.startSampling", { samplingInterval: 8192, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    await resetRecords(page);
    before = await page.send("Performance.getMetrics");
    await page.eval("window.__record = true");
    await scene.play(page);
    await page.eval("window.__record = false");
    const after = await page.send("Performance.getMetrics");
    if (process.env.ALLOC) heap = (await page.send("HeapProfiler.stopSampling")).profile;
    if (process.env.PROFILE) profile = (await page.send("Profiler.stop")).profile;
    const { frames, drawn, long, counts, ratio } = await page.eval(
        "({ frames: window.__frames, drawn: window.__drawn, long: window.__long, counts: window.__gl, ratio: document.querySelector('.board3d').width / document.querySelector('.board3d').clientWidth })",
    );

    const refreshes = spread(frames);
    // a gap of more than one and a half of the fastest tenth missed a refresh
    const refresh = refreshes.at(0.1);
    const dropped = refreshes.gaps.filter((g) => g > refresh * 1.5).length;
    const board = spread(drawn);
    const ms = (m) => ((metric(after, m) - metric(before, m)) * 1000).toFixed(0);
    // the phone's Chromium reports the short field names; newer ones the detailed ones
    const blocking = long.reduce((n, l) => n + (l.blockingDuration ?? l.blocking), 0);
    const scripts = long.reduce((n, l) => n + (l.scripts ? l.scripts.reduce((s, e) => s + e.duration, 0) : l.script || 0), 0);
    const styles = long.reduce((n, l) => n + (l.styleAndLayoutStart ? l.duration - l.styleAndLayoutStart : l.style || 0), 0);
    const renders = long.reduce((n, l) => n + (l.renderStart ? l.duration - (l.styleAndLayoutStart || l.renderStart) : l.render || 0), 0);
    const each = (n, digits = 0) => (n / Math.max(1, drawn.length)).toFixed(digits);
    console.log(
        [
            `${name}: ${refreshes.gaps.length} refreshes, board drew ${drawn.length} frames at resolution ${ratio.toFixed(2)}`,
            `  refresh ms: fastest tenth ${refresh.toFixed(1)}, median ${refreshes.at(0.5).toFixed(1)}, 95th ${refreshes.at(0.95).toFixed(1)}, worst ${refreshes.at(1).toFixed(1)}, ${dropped} dropped`,
            process.env.REFRESH && `  drawn frame ms: median ${board.at(0.5).toFixed(1)}, 95th ${board.at(0.95).toFixed(1)}, worst ${board.at(1).toFixed(1)}`,
            `  per drawn frame: ${each(counts.draws)} draw calls, ${each(counts.triangles / 1000, 1)}k triangles, ${each(counts.passes, 1)} passes, ${each(counts.pixels / 1e6, 2)}M pixels`,
            `  main thread ms: script ${ms("ScriptDuration")} (${each(ms("ScriptDuration"), 2)} per drawn frame), style ${ms("RecalcStyleDuration")}, layout ${ms("LayoutDuration")}, all tasks ${ms("TaskDuration")}`,
            `  layouts ${metric(after, "LayoutCount") - metric(before, "LayoutCount")}, style recalcs ${metric(after, "RecalcStyleCount") - metric(before, "RecalcStyleCount")}`,
            `  long frames ${long.length}, blocking ${blocking.toFixed(0)} ms (script ${scripts.toFixed(0)}, style+layout ${styles.toFixed(0)}, render ${renders.toFixed(0)})`,
            heap && `  allocated ${each(allocated(heap.head) / 1024, 1)} KB per drawn frame`,
        ]
            .filter(Boolean)
            .join("\n"),
    );
    if (profile) console.log(topFunctions(profile));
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

const wanted = process.argv.slice(2);
for (const name of wanted) if (!CASES[name]) throw new Error("no case " + name + "; cases: " + Object.keys(CASES).join(", "));
const page = await Page.open();
try {
    for (const name of wanted.length ? wanted : ["idle", "camera", "action"]) await measure(page, name, CASES[name]);
} finally {
    page.ws.close();
}
