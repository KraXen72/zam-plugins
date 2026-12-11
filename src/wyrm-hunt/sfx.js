/* ============================================================================
 * SOUND EFFECTS - identical in every game widget. Synthesised with Web Audio,
 * so there are no sound files. Sfx.play(name, opts) plays a sound now,
 * Sfx.later(ms, name, opts) after a delay, Sfx.cancel() drops the delayed ones.
 * Every <button data-sfx-toggle> becomes a mute toggle; the choice is kept.
 * ========================================================================== */
export const Sfx = (() => {
    const KEY = "zam.sfx.muted";
    let muted = false;
    try {
        muted = localStorage.getItem(KEY) === "1";
    } catch (e) {}
    let ac = null;
    let bus = null;
    let noiseBuf = null;
    let primed = false; // a user gesture has asked the audio to start
    const timers = new Set();
    const lastAt = new Map();
    const sounds = {};

    function ensure() {
        if (ac) return ac;
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return null;
        try {
            ac = new C();
        } catch (e) {
            return null;
        }
        const comp = ac.createDynamicsCompressor();
        comp.connect(ac.destination);
        bus = ac.createGain();
        bus.gain.value = 0.55;
        bus.connect(comp);
        return ac;
    }
    // Browsers only start audio from a user gesture: start it on the first one.
    function unlock() {
        if (muted) return;
        const c = ensure();
        if (!c) return;
        primed = true;
        if (c.state === "suspended") c.resume().catch(() => {});
    }
    for (const t of ["pointerdown", "keydown", "touchstart"])
        window.addEventListener(t, unlock, { capture: true, passive: true });

    /** The context, when a sound can be heard now. Sounds before any gesture are dropped. */
    function live() {
        if (muted || !ac || !primed) return null;
        if (ac.state === "suspended") ac.resume().catch(() => {});
        return ac.state === "closed" ? null : ac;
    }
    function env(c, g, t, v, a, d) {
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0002, v), t + a);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    }
    /** One oscillator: f (Hz), f2 (glide to), type, d (s), v (volume), at (s from now), a (attack s). */
    function tone(o) {
        const c = live();
        if (!c) return;
        const t = c.currentTime + (o.at || 0);
        const d = o.d || 0.12;
        const osc = c.createOscillator();
        osc.type = o.type || "sine";
        osc.frequency.setValueAtTime(o.f, t);
        if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t + d);
        const g = c.createGain();
        env(c, g, t, o.v == null ? 0.25 : o.v, o.a || 0.005, d);
        osc.connect(g);
        g.connect(bus);
        osc.start(t);
        osc.stop(t + d + 0.03);
    }
    /** Filtered noise: f, f2 (filter sweep), ft (filter type), q, d, v, at, a. */
    function noise(o) {
        const c = live();
        if (!c) return;
        if (!noiseBuf) {
            noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
            const ch = noiseBuf.getChannelData(0);
            for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
        }
        const t = c.currentTime + (o.at || 0);
        const d = o.d || 0.15;
        const src = c.createBufferSource();
        src.buffer = noiseBuf;
        src.loop = true;
        const bf = c.createBiquadFilter();
        bf.type = o.ft || "bandpass";
        bf.frequency.setValueAtTime(o.f || 1200, t);
        if (o.f2) bf.frequency.exponentialRampToValueAtTime(o.f2, t + d);
        bf.Q.value = o.q == null ? 1 : o.q;
        const g = c.createGain();
        env(c, g, t, o.v == null ? 0.25 : o.v, o.a || 0.004, d);
        src.connect(bf);
        bf.connect(g);
        g.connect(bus);
        src.start(t, Math.random() * 0.5);
        src.stop(t + d + 0.03);
    }
    /** Notes in a row: list of [f, at, d], all with the options in o. */
    function notes(list, o) {
        for (const [f, at, d] of list) tone(Object.assign({}, o, { f, at, d }));
    }

    // Sounds every game can use. o.v scales the volume (0 to 1).
    Object.assign(sounds, {
        click(o) {
            tone({
                f: 1100,
                f2: 700,
                type: "triangle",
                d: 0.05,
                v: 0.14 * o.v,
            });
        },
        select(o) {
            tone({ f: 620, f2: 820, type: "sine", d: 0.07, v: 0.16 * o.v });
        },
        error(o) {
            notes(
                [
                    [180, 0, 0.1],
                    [140, 0.1, 0.16],
                ],
                { type: "square", v: 0.07 * o.v },
            );
        },
        notify(o) {
            notes(
                [
                    [660, 0, 0.14],
                    [990, 0.1, 0.24],
                ],
                { type: "sine", v: 0.16 * o.v },
            );
        },
        join(o) {
            notes(
                [
                    [520, 0, 0.1],
                    [780, 0.08, 0.18],
                ],
                { type: "triangle", v: 0.15 * o.v },
            );
        },
        win(o) {
            notes(
                [
                    [523, 0, 0.14],
                    [659, 0.1, 0.14],
                    [784, 0.2, 0.14],
                    [1047, 0.3, 0.5],
                ],
                { type: "triangle", v: 0.2 * o.v },
            );
            notes([[1568, 0.3, 0.4]], { type: "sine", v: 0.05 * o.v });
        },
        lose(o) {
            notes(
                [
                    [392, 0, 0.22],
                    [330, 0.2, 0.22],
                    [262, 0.4, 0.55],
                ],
                { type: "triangle", v: 0.18 * o.v },
            );
        },
        draw(o) {
            notes(
                [
                    [440, 0, 0.18],
                    [440, 0.18, 0.35],
                ],
                { type: "triangle", v: 0.15 * o.v },
            );
        },
        whoosh(o) {
            noise({
                f: 300,
                f2: 2400,
                ft: "bandpass",
                q: 0.8,
                d: 0.25,
                a: 0.08,
                v: 0.18 * o.v,
            });
        },
    });

    function play(name, o) {
        if (muted) return;
        const fn = sounds[name];
        if (!fn || !live()) return;
        o = Object.assign({ v: 1 }, o);
        // a burst of the same sound in one moment is one sound
        const now = performance.now();
        const gap = o.gap == null ? 25 : o.gap;
        if (now - (lastAt.get(name) || -1e9) < gap) return;
        lastAt.set(name, now);
        try {
            fn(o);
        } catch (e) {}
    }
    function later(ms, name, o) {
        if (muted) return;
        if (ms <= 0) return play(name, o);
        const id = setTimeout(() => {
            timers.delete(id);
            play(name, o);
        }, ms);
        timers.add(id);
    }
    function cancel() {
        for (const id of timers) clearTimeout(id);
        timers.clear();
    }

    const ICON_ON =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
    const ICON_OFF =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor"/><path d="m16 9 6 6M22 9l-6 6"/></svg>';
    function paint() {
        for (const b of document.querySelectorAll("[data-sfx-toggle]")) {
            b.innerHTML = muted ? ICON_OFF : ICON_ON;
            b.setAttribute("aria-pressed", muted ? "true" : "false");
            b.setAttribute("aria-label", "Mute sound effects");
            b.title = muted ? "Sound off" : "Sound on";
        }
    }
    function setMuted(m) {
        muted = !!m;
        try {
            localStorage.setItem(KEY, muted ? "1" : "0");
        } catch (e) {}
        if (muted) cancel();
        else {
            unlock();
            play("select");
        }
        paint();
    }
    function mount() {
        const st = document.createElement("style");
        st.textContent =
            ".sfx-toggle{display:inline-flex;align-items:center;justify-content:center;flex:none;line-height:0}" +
            ".sfx-toggle svg{width:18px;height:18px;display:block}" +
            '.sfx-toggle[aria-pressed="true"]{opacity:.65}' +
            "button.sfx-toggle.btn{padding-left:8px;padding-right:8px}";
        document.head.prepend(st);
        for (const b of document.querySelectorAll("[data-sfx-toggle]")) {
            b.classList.add("sfx-toggle");
            if (!b.type) b.type = "button";
            b.addEventListener("click", () => setMuted(!muted));
        }
        paint();
    }
    if (document.readyState === "loading")
        document.addEventListener("DOMContentLoaded", mount);
    else mount();

    return {
        play,
        later,
        cancel,
        tone,
        noise,
        notes,
        /** Adds game sounds: { name(o) { Sfx.tone(...) } }. */
        define(map) {
            Object.assign(sounds, map);
        },
        get muted() {
            return muted;
        },
        setMuted,
    };
})();
