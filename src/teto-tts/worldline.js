import { WL_WASM } from './world-wasm.js';
import { TO_MANNERS, toTension, toTint } from './tone.js';
import { psEnvelope, psNearest, PS_PLAIN, PS_TUNE } from './psola.js';
// Plays notes the way OpenUtau's WORLDLINE-R renderer does (Worldline.cs,
// PhraseSynthV2; MIT License, Copyright (c) 2014 StAkira): every recording is
// taken apart into pitch, spectrum and breathiness, those are stretched and
// blended frame by frame, and one voice is built from the result.
const WL_SR = 44100;
const WL_BINS = 1025;
// Frames kept between phrases, 8 KB each.
const WL_KEEP = 6000;
const wlTakes = new Set(); // recordings that have some, the least recently used first

let wlModule;
export function wlCore() {
  if (wlModule === undefined) {
    try {
      const nothing = () => 0;
      const bytes = Uint8Array.from(atob(WL_WASM), (c) => c.charCodeAt(0));
      const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
        wasi_snapshot_preview1: new Proxy({}, { get: () => nothing }),
      });
      exports._initialize?.();
      wlModule = exports;
    } catch (e) {
      console.warn("[teto-tts] no WORLD vocoder:", e);
      wlModule = null;
    }
  }
  return wlModule;
}

// Calls `use` with numbers copied in; arrays are Float64Array or a length.
function wlCall(list, use) {
  const w = wlCore();
  const at = list.map((v) => w.wl_new((typeof v === "number" ? v : v.length) * 8));
  if (at.some((p) => !p)) throw new Error("Not enough memory to sing this");
  list.forEach((v, i) => { if (typeof v !== "number") new Float64Array(w.memory.buffer, at[i], v.length).set(v); });
  use(w, ...at);
  const out = list.map((v, i) => (typeof v === "number" ? new Float64Array(w.memory.buffer, at[i], v).slice() : null));
  at.forEach((p) => w.wl_free(p));
  return out;
}

// Pitch of a recording at a sample, 0 where it is unvoiced.
export function wlPitch({ marks, periods }, s) {
  const m = psNearest(marks, s);
  if (m < 0 || Math.abs(marks[m] - s) > 0.75 * periods[m]) return 0;
  // The time between marks tells it finer than the search did.
  const lo = Math.max(0, m - 1), hi = Math.min(marks.length - 1, m + 1);
  const T = (marks[hi] - marks[lo]) / Math.max(1, hi - lo);
  return WL_SR / (Math.abs(T / periods[m] - 1) < 0.15 ? T : periods[m]);
}

// Frames a..b of a recording: { f0, sp, ap } each. Kept with the recording.
export function wlFrames(take, a, b, hop) {
  if (take.hop !== hop) { take.hop = hop; take.frames = new Map(); }
  wlTakes.delete(take);
  wlTakes.add(take);
  const known = take.frames;
  for (let i = a; i <= b; i++) {
    if (known.has(i)) continue;
    let j = i;
    while (j < b && !known.has(j + 1)) j++;
    const n = j - i + 1, pad = 2048, from = i * hop - pad;
    const x = new Float64Array((n - 1) * hop + 2 * pad);
    for (let k = 0; k < x.length; k++) x[k] = take.x[from + k] ?? 0;
    const f0 = Float64Array.from({ length: n }, (_, k) => wlPitch(take, (i + k) * hop));
    const [, , sp, ap] = wlCall([x, f0, n * WL_BINS, n * WL_BINS], (w, px, pf, ps, pa) => w.wl_analyze(px, x.length, pf, n, hop, pad, ps, pa));
    for (let k = 0; k < n; k++)
      known.set(i + k, { f0: f0[k], sp: Float32Array.from(sp.subarray(k * WL_BINS, (k + 1) * WL_BINS)), ap: Float32Array.from(ap.subarray(k * WL_BINS, (k + 1) * WL_BINS)) });
    i = j;
  }
  return known;
}

// The spectrum of a whispered vowel, PS_TUNE.breath loud.
function wlWhisper(sp) {
  const out = new Float64Array(WL_BINS);
  let sum = 1e-20;
  for (let k = 0; k < WL_BINS; k++) {
    out[k] = sp[k] * (1.8649 - 1.86 * Math.cos((Math.PI * k) / (WL_BINS - 1)));
    sum += out[k];
  }
  const g = PS_TUNE.breath ** 2 / (sum / WL_BINS);
  return out.map((v) => v * g);
}

// All notes on one row of frames.
function wlBlend(notes, count, f0, tone, hop) {
  const hopMs = (hop / WL_SR) * 1000;
  const sp = new Float64Array(count * WL_BINS).fill(1e-12), ap = new Float64Array(count * WL_BINS).fill(1);
  const pitch = new Float64Array(count), used = new Uint8Array(count);
  const breath = new Float64Array(count).fill(1), voice = new Float64Array(count).fill(1), tension = new Float64Array(count);
  const line = new Float64Array(WL_BINS), air = new Float64Array(WL_BINS);
  for (const n of notes) {
    if (n.set?.direct) continue;
    const set = n.set ?? PS_PLAIN;
    const t0 = n.at - n.preutterance;
    const p0 = Math.max(0, Math.round(t0 / hopMs)), p4 = Math.min(count - 1, Math.round(n.end / hopMs));
    const p1 = Math.max(p0 + 1, Math.round((t0 + n.overlap) / hopMs)), p3 = Math.min(p4 - 1, Math.round((n.end - n.out) / hopMs));
    if (p4 <= p0) continue;
    const last = n.take.x.length / hop - 1;
    const src = (j) => n.src(j * hopMs) / hop;
    const inside = (q) => q >= 0 && q <= last;
    let lo = Infinity, hi = -Infinity;
    for (let j = p0; j < p4; j++) { const q = src(j); if (inside(q)) { lo = Math.min(lo, q); hi = Math.max(hi, q); } }
    if (lo > hi) continue;
    const frames = wlFrames(n.take, Math.floor(lo), Math.min(Math.floor(last), Math.ceil(hi)), hop);
    const near = (q) => frames.get(Math.floor(q)) ?? frames.get(Math.ceil(q));
    // An aspirated stop: the voice waits, and until then the vowel is whispered.
    let whisperEnd = -1, whisperFrom = 0, whisper = null;
    if (n.asp) {
      const spoken = (j) => { const q = src(j); return inside(q) && near(q)?.f0 > 0; };
      let j = Math.max(p0, Math.round((n.at + 30) / hopMs));
      while (j < p4 && !spoken(j)) j++;
      while (j > p0 && spoken(j - 1)) j--;
      if (j > p0 && j < p4) {
        whisperFrom = j;
        whisperEnd = j * hopMs + n.asp;
        const q = src(Math.round((n.at + 45) / hopMs)), f = inside(q) && near(q);
        if (f) whisper = wlWhisper(f.sp); else whisperEnd = -1;
      }
    }
    for (let j = p0; j < p4; j++) {
      const t = j * hopMs, q = src(j);
      if (!inside(q)) continue;
      const i = Math.floor(q), u = q - i, A = frames.get(i) ?? near(q), B = frames.get(i + 1) ?? A;
      const weight = j < p1 ? (j - p0) / (p1 - p0) : j >= p3 ? (p4 - j) / (p4 - p3) : 1;
      let hz = A.f0 * (1 - u) + B.f0 * u;
      const loud = (psEnvelope(n.envelope, t - n.at) * n.volume) / 100;
      for (let k = 0; k < WL_BINS; k++) {
        line[k] = A.sp[k] * (1 - u) + B.sp[k] * u;
        air[k] = A.ap[k] * (1 - u) + B.ap[k] * u;
      }
      let gain = loud * loud;
      if (whisper && j >= whisperFrom && t < whisperEnd) {
        hz = 0;
        line.set(whisper);
        gain = Math.min(1, (whisperEnd - t) / 15 + 0.2);
      }
      const all = (own, curve, low) => Math.min(100, Math.max(low, own + (curve ? curve(t) : 0)));
      let tint = null, gender = set.gender, bre = set.breath;
      for (const [z, key] of Object.keys(TO_MANNERS).entries()) {
        const v = tone[key] ? Math.min(2, Math.max(0, tone[key](t) / 100)) : 0, w = (1.5 * v) / (1 + v / 2);
        if (w < 0.01) continue;
        (tint ??= Object.keys(TO_MANNERS).map(() => 0))[z] = w;
        gender += TO_MANNERS[key].gender * w;
        bre += TO_MANNERS[key].breath * w;
      }
      const ratio = 2 ** (Math.round(all(gender, tone.genc, -100)) / 100);
      const color = tint && hz ? toTint(tint, 2 * (WL_BINS - 1)) : null;
      const shade = set.muffle ? 16000 * 2 ** ((-4.32 * set.muffle) / 100) : 0;
      const row = j * WL_BINS, first = !used[j];
      const wa = first ? 0 : 1 - weight, wb = first ? 1 : weight;
      for (let k = 0; k < WL_BINS; k++) {
        let v = line[k];
        if (ratio !== 1) {
          const at = Math.min(k * ratio, WL_BINS - 1), c = Math.min(Math.floor(at), WL_BINS - 2);
          v = line[c] * (1 - at + c) + line[c + 1] * (at - c);
        }
        if (color) v *= color[k];
        if (shade) v /= 1 + ((k * WL_SR) / (2 * (WL_BINS - 1)) / shade) ** 4;
        sp[row + k] += v * gain * weight;
        ap[row + k] = ap[row + k] * wa + air[k] * wb;
      }
      if (first || weight > 0.5) {
        pitch[j] = hz > 40 ? f0(t) : 0;
        bre = all(bre, tone.brec, -100);
        breath[j] = bre > 0 ? 1 + bre / 50 : 1 + bre / 100;
        voice[j] = all(set.voice - (tone.voic ? 100 : 0), tone.voic, 0) / 100;
        tension[j] = Math.round(all(set.tension, tone.tenc, -100));
      }
      used[j] = 1;
    }
  }
  return { sp, ap, pitch, breath, voice, tension };
}

// notes: from psNotes. f0(ms) -> Hz. tone: as psRender. hop: samples between
// frames. second: the same notes
// in another voice color, { notes, mix(ms) -> 0..100 }.
export function wlRender(notes, f0, tone, hop, second) {
  if (!notes.length) return new Float32Array(0);
  const length = Math.ceil(((Math.max(...notes.map((n) => n.end)) + 60) * WL_SR) / 1000);
  const count = Math.ceil(length / hop) + 1;
  const { sp, ap, pitch, breath, voice, tension } = wlBlend(notes, count, f0, tone, hop);
  if (second) {
    const o = wlBlend(second.notes, count, f0, tone, hop);
    for (let j = 0; j < count; j++) {
      const w = Math.min(1, Math.max(0, second.mix((j * hop * 1000) / WL_SR) / 100));
      for (let i = j * WL_BINS; i < (j + 1) * WL_BINS; i++) {
        const p = sp[i] * (1 - w), q = o.sp[i] * w;
        ap[i] = (ap[i] * p + o.ap[i] * q) / (p + q);
        sp[i] = p + q;
      }
      if (w > 0.5) pitch[j] = o.pitch[j];
    }
  }
  const tense = new Float64Array(count * WL_BINS).fill(1);
  for (let j = 0; j < count; j++) if (tension[j] && pitch[j]) tense.set(toTension(pitch[j], tension[j], 2 * (WL_BINS - 1)), j * WL_BINS);
  const y = wlCall([pitch, sp, ap, tense, breath, voice, length], (w, a, b, c, d, e, f, out) => w.wl_synth(a, count, b, c, hop, d, e, f, length, out))[6];
  let kept = 0;
  for (const t of wlTakes) kept += t.frames.size;
  for (const t of wlTakes) {
    if (kept <= WL_KEEP) break;
    kept -= t.frames.size;
    t.frames = new Map();
    wlTakes.delete(t);
  }
  return Float32Array.from(y);
}
