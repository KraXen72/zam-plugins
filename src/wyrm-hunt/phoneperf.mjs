// How smoothly the widget runs in the phone's own browser. Drives a tab of the
// phone's Brave over its devtools socket, with no extra dependency: it runs on
// Windows' node against the adb-forwarded port.
//
// One-time setup (from WSL, with the phone plugged in):
//
//   adb forward tcp:9222 localabstract:chrome_devtools_remote   (the phone's adb)
//   python -m http.server 8790 --bind 127.0.0.1 --directory <this repo>   (on Windows)
//   adb reverse tcp:8790 tcp:8790                               (the phone's adb)
//
// then open http://127.0.0.1:8790/widgets/com.zam.wyrm-hunt/widget.html?theme=dark&perf
// in the phone's Brave (the harness reloads it itself).
//
//   node phoneperf.mjs                     the hand wheel, practising as the dragon
//   node phoneperf.mjs camera-dwarves       the named cases
//   PORT=8791 node phoneperf.mjs            another server port
//
// Like handperf.mjs, each case stages a practice game, plays a fixed burst of
// erratic touch input and reports the frames the page took and the main
// thread's work. Unlike it, the rendering here is the phone's own, so the frame
// gaps are the real ones.
//
// The page is reloaded before each case with the jig's seeded random numbers,
// so every run deals the same hand.

const PORT = process.env.PORT || "8790";
const CDP = process.env.CDP || "http://127.0.0.1:9222";

// a frame slower than this missed at least one 60 Hz refresh (the phone may run at 120)
const DROPPED_MS = 1000 / 60 + 4;

const CASES = {
    wheel: { side: "dragon", play: playWheel },
    "wheel-dwarves": { side: "dwarves", play: playWheel },
    camera: { side: "dragon", play: playCamera },
    "camera-dwarves": { side: "dwarves", play: playCamera },
    idle: { side: "dragon", play: (page) => sleep(page, 6000) },
};

const sleep = (page, ms) => page.eval(`new Promise(r => setTimeout(r, ${ms}))`, true);

/* ---- a small CDP client over the page's devtools socket ---------------------- */

/** A devtools page target: finds the widget's tab and speaks CDP to it. */
class Page {
    static async open() {
        const targets = await (await fetch(`${CDP}/json/list`)).json();
        const target = targets.find((t) => t.type === "page" && t.url.includes(`${PORT}/widgets/com.zam.wyrm-hunt`));
        if (!target) throw new Error(`no widget tab on port ${PORT}: open it in the phone's browser first`);
        const ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            ws.onopen = resolve;
            ws.onerror = () => reject(new Error("cannot reach " + target.webSocketDebuggerUrl));
        });
        const page = new Page(ws);
        await page.send("Page.enable");
        await page.send("Runtime.enable");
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

/* ---- measuring --------------------------------------------------------------- */

// set before the page loads: the seeded random numbers, the frame and long-frame recorders
const INIT = `
(() => {
    let x = 0x2f6b1d;
    const next = () => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return x / 4294967296; };
    Math.random = next;
    crypto.getRandomValues = (a) => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(next() * 256); return a; };
    window.__frames = [];
    window.__long = [];
    window.__record = false;
    const tick = (t) => { if (window.__record) window.__frames.push(t); requestAnimationFrame(tick); };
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

async function measure(page, name, scene) {
    // a fresh load with the seeded random numbers, then a practice game as the case's side
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: INIT });
    await page.send("Page.reload");
    await page.waitFor("window.wyrmBoard && window.wyrmBoard.artDone", 120000);
    if (scene.side === "dwarves") await page.tapText("The Dwarves");
    await page.tapText("Practice");
    await page.waitFor("window.wyrm && window.wyrm.curGame() && window.wyrm.curGame().state", 20000);
    await sleep(page, 2500);
    // BOARD=0 stops the 3D board, to tell its cost from the interface's
    if (process.env.BOARD === "0") await page.eval("window.wyrmBoard.setActive(false)");

    await page.send("Performance.enable");
    const before = await page.send("Performance.getMetrics");
    let profile = null;
    if (process.env.PROFILE) {
        await page.send("Profiler.enable");
        await page.send("Profiler.setSamplingInterval", { interval: 200 });
        await page.send("Profiler.start");
    }
    await page.eval("window.__frames.length = 0; window.__long.length = 0; window.__record = true");
    await scene.play(page);
    await page.eval("window.__record = false");
    if (process.env.PROFILE) profile = (await page.send("Profiler.stop")).profile;
    const after = await page.send("Performance.getMetrics");
    const { frames, long } = await page.eval("({ frames: window.__frames, long: window.__long })");

    const gaps = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b);
    const ms = (m) => ((metric(after, m) - metric(before, m)) * 1000).toFixed(0);
    const at = (p) => gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * p))];
    const dropped = gaps.filter((g) => g > DROPPED_MS).length;
    // the phone's Chromium reports the short field names; newer ones the detailed ones
    const blocking = long.reduce((n, l) => n + (l.blockingDuration ?? l.blocking), 0);
    const scripts = long.reduce((n, l) => n + (l.scripts ? l.scripts.reduce((s, e) => s + e.duration, 0) : l.script || 0), 0);
    const styles = long.reduce((n, l) => n + (l.styleAndLayoutStart ? l.duration - l.styleAndLayoutStart : l.style || 0), 0);
    const renders = long.reduce((n, l) => n + (l.renderStart ? l.duration - (l.styleAndLayoutStart || l.renderStart) : l.render || 0), 0);
    const fastest = gaps[0];
    console.log(
        [
            `${name}: ${gaps.length} frames, ${dropped} slower than ${DROPPED_MS.toFixed(1)} ms`,
            `  frame ms: fastest ${fastest.toFixed(1)} (the screen's refresh), median ${at(0.5).toFixed(1)}, 95th ${at(0.95).toFixed(1)}, worst ${gaps[gaps.length - 1].toFixed(1)}`,
            `  main thread ms: script ${ms("ScriptDuration")}, style ${ms("RecalcStyleDuration")}, layout ${ms("LayoutDuration")}, all tasks ${ms("TaskDuration")}`,
            `  layouts ${metric(after, "LayoutCount") - metric(before, "LayoutCount")}, style recalcs ${metric(after, "RecalcStyleCount") - metric(before, "RecalcStyleCount")}`,
            `  long frames ${long.length}, blocking ${blocking.toFixed(0)} ms (script ${scripts.toFixed(0)}, style+layout ${styles.toFixed(0)}, render ${renders.toFixed(0)})`,
        ].join("\n"),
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
    for (const name of wanted.length ? wanted : ["wheel"]) await measure(page, name, CASES[name]);
} finally {
    page.ws.close();
}
