// Natural timing and melody for English, from a small neural voice (Kitten TTS
// Nano, Apache-2.0, cut down to its prosody predictor). It never makes a sound:
// it only says how long each phone lasts and how the pitch moves.
const PR_SYMBOLS = [..."$;:,.!?\u00a1\u00bf\u2014\u2026\"\u00ab\u00bb\u201c\u201d ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz\u0251\u0250\u0252\u00e6\u0253\u0299\u03b2\u0254\u0255\u00e7\u0257\u0256\u00f0\u02a4\u0259\u0258\u025a\u025b\u025c\u025d\u025e\u025f\u0284\u0261\u0260\u0262\u029b\u0266\u0267\u0127\u0265\u029c\u0268\u026a\u029d\u026d\u026c\u026b\u026e\u029f\u0271\u026f\u0270\u014b\u0273\u0272\u0274\u00f8\u0275\u0278\u03b8\u0153\u0276\u0298\u0279\u027a\u027e\u027b\u0280\u0281\u027d\u0282\u0283\u0288\u02a7\u0289\u028a\u028b\u2c71\u028c\u0263\u0264\u028d\u03c7\u028e\u028f\u0291\u0290\u0292\u0294\u02a1\u0295\u02a2\u01c0\u01c1\u01c2\u01c3\u02c8\u02cc\u02d0"];
const PR_ID = new Map(PR_SYMBOLS.map((c, i) => [c, i]));
const PR_IPA = {
  "@": "\u0259", V: "\u028c", I: "\u026a", U: "\u028a", E: "\u025b", "{": "\u00e6", A: "\u0251\u02d0", O: "\u0254\u02d0",
  i: "i\u02d0", u: "u\u02d0", "3": "\u025c\u02d0", eI: "e\u026a", aI: "a\u026a", aU: "a\u028a", oU: "o\u028a", OI: "\u0254\u026a",
  D: "\u00f0", T: "\u03b8", S: "\u0283", Z: "\u0292", tS: "t\u0283", dZ: "d\u0292", N: "\u014b", r: "\u0279", g: "\u0261",
};
// clauses: [{ phones, end }] of one sentence. Resolves the model input and which
// phone each symbol belongs to: [clause, phone], or [clause, -1] for the pause
// after a clause.
export function prInput(clauses) {
  const ids = [0], owner = [null];
  const add = (s, o) => { for (const c of s) { ids.push(PR_ID.get(c)); owner.push(o); } };
  clauses.forEach((c, k) => {
    c.phones.forEach((p, i) => {
      if (p.first && i) add(" ", [k, i]);
      let s = PR_IPA[p.p] ?? p.p;
      if (p.v && p.p === "3" && !p.stress) s = "\u025a";
      if (p.v && p.p === "i" && !p.stress) s = "i";
      if (p.v && p.stress && !p.weak) s = (p.stress === 1 ? "\u02c8" : "\u02cc") + s;
      if (p.long) s += s;
      add(s, [k, i]);
    });
    add(" ", [k, -1]);
    add({ rise: "?", fall: ".", continue: "," }[c.end], [k, -1]);
    if (k < clauses.length - 1) add(" ", [k, -1]);
  });
  ids.push(0); owner.push(null);
  return { ids, owner };
}
const PR_FRAME = 25; // ms; the pitch comes at twice that rate
// What the model said, per clause: { phones: [{ from, ms }], pause, melody },
// `from` in the model's own time, `melody(t)` in semitones from its middle.
export function prRead(clauses, owner, frames, f0) {
  const out = clauses.map((c) => ({ phones: c.phones.map(() => ({ from: 0, ms: 0 })), pause: 0 }));
  let t = 0;
  owner.forEach((o, i) => {
    const ms = Number(frames[i]) * PR_FRAME;
    if (o && o[1] < 0) out[o[0]].pause += ms;
    else if (o) {
      const p = out[o[0]].phones[o[1]];
      if (!p.ms) p.from = t;
      p.ms += ms;
    }
    t += ms;
  });
  // The pitch dies away around voiceless sounds: keep the steady part, bridge
  // the rest.
  const step = PR_FRAME / 2;
  const st = Array.from(f0, (v) => (v > 60 ? 12 * Math.log2(v / 100) : NaN));
  const raw = st.map((v, i) => {
    const near = [st[i - 1], st[i + 1]];
    return near.every((x) => Math.abs(x - v) < 2.5) ? v : NaN;
  });
  const known = raw.flatMap((v, i) => (Number.isNaN(v) ? [] : [i]));
  if (!known.length) return null;
  let k = 0; // the last known point at or before i, as an index into `known`
  const line = raw.map((v, i) => {
    while (k + 1 < known.length && known[k + 1] <= i) k++;
    const a = known[k], b = known[k + 1];
    if (i <= a || b === undefined) return raw[a];
    return raw[a] + ((raw[b] - raw[a]) * (i - a)) / (b - a);
  });
  const mid = known.map((i) => raw[i]).sort((a, b) => a - b)[known.length >> 1];
  const smooth = line.map((v, i) => ((line[i - 1] ?? v) + 2 * v + (line[i + 1] ?? v)) / 4 - mid);
  const melody = (x) => {
    const q = Math.min(smooth.length - 1.001, Math.max(0, x / step - 0.5)), i = Math.floor(q);
    return smooth[i] + (smooth[i + 1] - smooth[i]) * (q - i);
  };
  return out.map((c) => ({ ...c, melody }));
}

// The model, in a worker of its own. Everything here may fail or be slow: the
// caller then speaks with the built-in timing.
const prModel = { worker: null, waiting: new Map(), next: 1, timer: 0, broken: false, slow: 0 };

export function prDispose() {
  clearTimeout(prModel.timer);
  prModel.worker?.then((w) => w.terminate(), () => {});
  prModel.worker = null;
  for (const w of prModel.waiting.values()) w(null);
  prModel.waiting.clear();
}

export function prStart(api) {
  clearTimeout(prModel.timer);
  prModel.worker ??= (async () => {
    const [wasm, model, ortUrl, glueUrl, workerUrl] = await Promise.all([
      api.assets.get("engine/ort-wasm-simd-threaded.wasm"), api.assets.get("engine/prosody.onnx"),
      api.assets.url("engine/ort.wasm.min.mjs", "text/javascript"),
      api.assets.url("engine/ort-wasm-simd-threaded.mjs", "text/javascript"),
      api.assets.url("engine/prosody-worker.js", "text/javascript"),
    ]);
    const full = (u) => new URL(u, location.href).href;
    const worker = new Worker(workerUrl, { type: "module" });
    const fail = (e) => {
      console.warn("[teto-tts] no natural prosody:", e.message ?? e);
      prModel.broken = true;
      prDispose();
    };
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      const done = prModel.waiting.get(data.id);
      prModel.waiting.delete(data.id);
      if (data.error) fail(data.error);
      done?.(data.error ? null : data);
    };
    worker.postMessage({ init: { ortUrl: full(ortUrl), glueUrl: full(glueUrl), wasm, model } });
    return worker;
  })();
  prModel.worker.catch((e) => {
    console.warn("[teto-tts] no natural prosody:", e);
    prModel.broken = true;
    prModel.worker = null;
  });
}

// The model costs memory: let it go once nothing was spoken for a while.
export function prRest() {
  clearTimeout(prModel.timer);
  prModel.timer = setTimeout(prDispose, 300000);
}

// clauses: one sentence's. Resolves to what prRead gives, or null if that takes
// longer than `patience` ms or fails.
export async function prAsk(api, clauses, patience) {
  if (prModel.broken || prModel.slow > 1) return null;
  const { ids, owner } = prInput(clauses);
  if (ids.length > 500 || ids.includes(undefined)) return null;
  prStart(api);
  const answer = (async () => {
    const worker = await prModel.worker;
    const id = prModel.next++;
    return new Promise((res) => {
      prModel.waiting.set(id, res);
      worker.postMessage({ id, ids });
    });
  })().catch(() => null);
  let timer;
  const late = new Promise((res) => { timer = setTimeout(() => res("late"), patience); });
  const got = await Promise.race([answer, late]);
  clearTimeout(timer);
  if (got === "late") { prModel.slow++; return null; }
  if (!got) return null;
  prModel.slow = 0;
  return prRead(clauses, owner, got.frames, got.f0);
}
