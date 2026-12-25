import { tetoText } from "./strings.js";
// Songs as MP3 files. Phrases are mixed and encoded as they are sung, so a long
// song never lies in memory as a whole.

const M3_RATE = 44100;
const M3_STEP = 256; // samples between the points of the limiter's gain
const M3_AHEAD = 4; // steps it looks ahead
const M3_TOP = 0.89; // -1 dB

// LAME, through wasm-media-encoders. `wasm`: the bytes of mp3.wasm.
export async function m3Encoder(wasm, channels) {
  const { instance } = await WebAssembly.instantiate(wasm, {
    wasi_snapshot_preview1: { proc_exit: (c) => { throw new Error(tetoText("mp3Stopped", { code: c })); } },
    env: { emscripten_notify_memory_growth() {} },
  });
  const x = instance.exports;
  x._initialize();
  // { channels, sample rate, bitrate, VBR quality (-1: constant), output rate }
  const at = x.malloc(20);
  new Int32Array(x.memory.buffer, at, 5).set([channels, M3_RATE, channels === 2 ? 192 : 128, 0, 0]);
  new Float32Array(x.memory.buffer, at, 5)[3] = -1;
  const ref = x.enc_init(at);
  x.free(at);
  if (!ref) throw new Error(tetoText("mp3NoStart"));
  const take = (n) => {
    if (n < 0) throw new Error(tetoText("mp3Failed", { code: n }));
    return new Uint8Array(x.memory.buffer, x.enc_get_out_buf(ref), n).slice();
  };
  return {
    encode(sides) {
      const n = sides[0].length, list = x.enc_get_pcm(ref, n);
      if (!list) throw new Error(tetoText("mp3Memory"));
      const where = new Int32Array(x.memory.buffer, list, channels).slice();
      sides.forEach((s, c) => new Float32Array(x.memory.buffer, where[c], n).set(s));
      return take(x.enc_encode(ref, n));
    },
    finish: () => take(x.enc_flush(ref)),
  };
}

// Holds peaks below M3_TOP. Feed it pieces; it gives them back a little later.
export function m3Limiter(channels) {
  let rest = Array.from({ length: channels }, () => new Float32Array(0)), gain = 1;
  return (sides, last) => {
    const all = rest.map((r, c) => { const o = new Float32Array(r.length + sides[c].length); o.set(r); o.set(sides[c], r.length); return o; });
    const size = all[0].length, steps = Math.ceil(size / M3_STEP);
    const want = new Float32Array(steps).fill(1);
    for (let k = 0; k < steps; k++) {
      let top = 0;
      for (const s of all) for (let i = k * M3_STEP; i < Math.min(size, (k + 1) * M3_STEP); i++) top = Math.max(top, Math.abs(s[i]));
      if (top > M3_TOP) want[k] = M3_TOP / top;
    }
    const done = last ? steps : Math.max(0, Math.floor(size / M3_STEP) - M3_AHEAD);
    for (let k = 0; k < done; k++) {
      // Down in time for the loudest moment ahead, up again slowly. At a step's
      // start the gain already suits it, at its end the next one.
      let to = 1;
      for (let j = 1; j <= M3_AHEAD && k + j < steps; j++) to = Math.min(to, gain + (want[k + j] - gain) / j, want[k + 1]);
      to = Math.min(to, want[k], gain + (1 - gain) * 0.03);
      const from = Math.min(gain, want[k]);
      for (const s of all) for (let i = 0; i < M3_STEP && k * M3_STEP + i < size; i++) s[k * M3_STEP + i] *= from + ((to - from) * i) / M3_STEP;
      gain = to;
    }
    const cut = Math.min(size, done * M3_STEP);
    rest = all.map((s) => s.slice(cut));
    return all.map((s) => s.subarray(0, cut));
  };
}

// Gives the page a turn. Timers would crawl while it is in the background.
const m3Turn = () => new Promise((r) => {
  const c = new MessageChannel();
  c.port1.onmessage = () => { c.port1.close(); r(); };
  c.port2.postMessage(0);
});

// jobs of soJobs -> the parts of an MP3 file, or null when `on` returns false.
// `ahead`: how many phrases to ask for at once.
// `on(share)` hears how much is done, 0..1.
export async function m3Song(jobs, sing, durationMs, wasm, on, ahead = 1) {
  const order = [...jobs].sort((a, b) => a.start - b.start);
  const channels = order.some((j) => j.pan) ? 2 : 1;
  const encoder = await m3Encoder(wasm, channels), limit = m3Limiter(channels), room = soRoom(jobs);
  const parts = [], size = Math.ceil((durationMs * M3_RATE) / 1000);
  let mixed = Array.from({ length: channels }, () => new Float32Array(0)), done = 0; // samples already encoded
  // What lies before `to` is complete. Long rests go in pieces too.
  const flush = async (to, last) => {
    while (done < to || last) {
      const n = Math.min(to - done, M3_RATE * 5), end = last && done + n >= to;
      const piece = limit(mixed.map((s) => { const p = new Float32Array(n); p.set(s.subarray(0, n)); return p; }), end);
      mixed = mixed.map((s) => s.slice(n));
      done += n;
      if (piece[0].length) parts.push(encoder.encode(piece));
      await m3Turn();
      if (end) break;
    }
  };
  const asked = new Map();
  for (const [k, j] of order.entries()) {
    for (const next of order.slice(k, k + ahead)) if (!asked.has(next)) { const p = sing(next); p.catch(() => {}); asked.set(next, p); }
    if (on(Math.min(1, done / size)) === false) return null;
    const at = Math.max(done, Math.round((j.start * M3_RATE) / 1000));
    await flush(Math.min(size, at), false);
    const pcm = await asked.get(j), angle = (((j.pan ?? 0) + 1) * Math.PI) / 4;
    asked.set(j, null);
    const need = at - done + pcm.length;
    if (mixed[0].length < need) mixed = mixed.map((s) => { const o = new Float32Array(need); o.set(s); return o; });
    mixed.forEach((s, c) => {
      const g = room * (j.pan ? Math.SQRT2 * (c ? Math.sin(angle) : Math.cos(angle)) : 1);
      for (let i = 0; i < pcm.length; i++) s[at - done + i] += pcm[i] * g;
    });
  }
  if (on(Math.min(1, done / size)) === false) return null;
  await flush(Math.max(size, done + 1), true);
  parts.push(encoder.finish());
  return parts;
}
