// The tone controls of OpenUtau's WORLDLINE renderer (tension, gender,
// breathiness, voicing), with its formulas, on the grains of psola.js. Also
// growl, as its hifisampler does it.
const TO_SR = 44100;

const toTables = new Map();
function toTable(n) {
  let t = toTables.get(n);
  if (t) return t;
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), rev = new Uint16Array(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  for (let i = 1, bits = Math.log2(n); i < n; i++) rev[i] = (rev[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  toTables.set(n, (t = { cos, sin, rev, re: new Float64Array(n), im: new Float64Array(n) }));
  return t;
}
// In place, forward. Swap re and im for the inverse (without the 1/n).
function toFft(re, im, { cos, sin, rev }) {
  const n = re.length;
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) { let v = re[i]; re[i] = re[j]; re[j] = v; v = im[i]; im[i] = im[j]; im[j] = v; }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2, step = n / size;
    for (let at = 0; at < n; at += size)
      for (let i = 0, k = 0; i < half; i++, k += step) {
        const p = at + i, q = p + half, c = cos[k], s = sin[k];
        const a = re[q] * c + im[q] * s, b = im[q] * c - re[q] * s;
        re[q] = re[p] - a; im[q] = im[p] - b;
        re[p] += a; im[p] += b;
      }
  }
}

// A natural cubic spline through the points, sampled at 0..n-1.
function toSpline(px, py, n) {
  const m = px.length, h = [], a = new Float64Array(m), b = new Float64Array(m), k = new Float64Array(m);
  for (let i = 0; i + 1 < m; i++) h.push(px[i + 1] - px[i]);
  b[0] = 1;
  for (let i = 1; i + 1 < m; i++) {
    const f = h[i - 1] / b[i - 1];
    b[i] = 2 * (h[i - 1] + h[i]) - (i > 1 ? f * h[i - 1] : 0);
    a[i] = 6 * ((py[i + 1] - py[i]) / h[i] - (py[i] - py[i - 1]) / h[i - 1]) - (i > 1 ? f * a[i - 1] : 0);
  }
  for (let i = m - 2; i > 0; i--) k[i] = (a[i] - h[i] * k[i + 1]) / b[i];
  const out = new Float64Array(n);
  for (let x = 0, i = 0; x < n; x++) {
    while (i + 2 < m && px[i + 1] <= x) i++;
    const u = px[i + 1] - x, v = x - px[i], d = h[i];
    out[x] = (k[i] * u ** 3 + k[i + 1] * v ** 3) / (6 * d) + (py[i] / d - (k[i] * d) / 6) * u + (py[i + 1] / d - (k[i + 1] * d) / 6) * v;
  }
  return out;
}

// Tension as a gain on each frequency of the voice: less of the lowest
// harmonic and more of the next few kilohertz, or the reverse.
const TO_BINS = 1025; // the resolution OpenUtau does it at
const toGains = new Map();
export function toTension(f0, value, n) {
  const step = Math.round(24 * Math.log2(f0 / 55)); // quarter tones
  const key = `${step} ${value} ${n}`;
  let gain = toGains.get(key);
  if (gain) return gain;
  const v = value / 100, bins = ((55 * 2 ** (step / 24)) / (TO_SR / 2)) * TO_BINS;
  const low = -1.5 * v, high = v < 0 ? 4 * v : 2 * v;
  const px = [0, bins], py = [low, low];
  let x = 4;
  for (; x * bins < 250; x++) { px.push(x * bins); py.push(high); }
  while (x * bins < 350) x++;
  for (; x * bins < TO_BINS + bins; x++) { px.push(x * bins); py.push(0); }
  const at = toSpline(px, py, TO_BINS), half = n / 2;
  gain = new Float64Array(half + 1);
  for (let i = 0; i <= half; i++) gain[i] = Math.exp(at[Math.round((i * (TO_BINS - 1)) / half)]); // of the power
  if (toGains.size > 4000) toGains.clear();
  toGains.set(key, gain);
  return gain;
}

// How much of the voice at a pitch mark is noise, in dB at 3, 6, .. 15 kHz:
// what neighbouring periods do not share. The lines map it to what WORLD's own
// analysis (D4C) says; they were fitted on recordings of two of Teto's banks.
const TO_NOISE = [[0.57, -6.1], [0.42, -3], [0.34, -2.7], [0.41, -3.6], [0.3, -3.3]];
export const TO_USUAL = [-15, -8, -4.5, -4.5, -4.5];
export function toNoise(take, m) {
  const { x, marks, periods } = take;
  const cache = (take.noise ??= new Map());
  const known = cache.get(m);
  if (known) return known;
  const c = marks[m], T = periods[m], p = marks[m - 1], q = marks[m + 1];
  let found = TO_USUAL;
  if (T && c - p < T * 1.3 && q - c < T * 1.3 && p >= T && q + T < x.length && T < 1000) {
    const n = 2048, t = toTable(n), { re, im } = t;
    re.fill(0); im.fill(0);
    for (let i = -T + 1; i < T; i++) {
      const w = 0.5 + 0.5 * Math.cos((Math.PI * i) / T);
      re[i + T] = x[c + i] * w;
      im[i + T] = (x[c + i] - (x[p + i] + x[q + i]) / 2) * w;
    }
    toFft(re, im, t);
    found = TO_NOISE.map(([a, b], i) => {
      const mid = Math.round(((i + 1) * 3000 * n) / TO_SR);
      let all = 1e-12, own = 0;
      for (let k = mid - 60; k < mid + 60; k++) {
        const r = n - k, ar = re[k] + re[r], ai = im[k] - im[r], br = im[k] + im[r], bi = re[r] - re[k];
        all += ar * ar + ai * ai; own += (br * br + bi * bi) / 1.5;
      }
      return Math.min(-0.5, a * 10 * Math.log10(own / all + 1e-6) + b);
    });
  }
  cache.set(m, found);
  return found;
}

// Manners of singing some projects ask for by curves of their own ("power",
// "cute"), as changes to the ordinary voice: dB at these frequencies, and what
// they do to the other controls. 100 on the curve is all of it.
const TO_HZ = [250, 500, 1000, 2000, 3000, 4000, 6000, 9000, 14000];
export const TO_MANNERS = {
  // Measured: Teto's strained and shouted recordings against her usual ones,
  // 40 % of it, 2 dB down so that it is not simply louder.
  power: { db: [-4.5, -4.3, -1.6, 2.8, 0, 1.3, 1.4, -1.7, -5.4], gender: 0, breath: 0 },
  // An estimate, there are no such recordings: smaller, brighter, airier.
  cute: { db: [-1, 0, 1, 1, 1.5, 1.5, 1, 0.5, 0], gender: -12, breath: 10 },
};
const toTints = new Map();
export function toTint(tint, n) {
  const key = `${n} ${tint.map((v) => Math.round(v * 20)).join(" ")}`;
  let gain = toTints.get(key);
  if (gain) return gain;
  gain = new Float64Array(n / 2 + 1);
  for (let k = 0, i = 0; k < gain.length; k++) {
    const hz = Math.max(1, (k * TO_SR) / n);
    while (i + 2 < TO_HZ.length && TO_HZ[i + 1] < hz) i++;
    const u = Math.min(1, Math.max(0, Math.log2(hz / TO_HZ[i]) / Math.log2(TO_HZ[i + 1] / TO_HZ[i])));
    let db = 0;
    Object.values(TO_MANNERS).forEach((m, q) => { db += tint[q] * (m.db[i] + (m.db[i + 1] - m.db[i]) * u); });
    gain[k] = 10 ** (db / 10);
  }
  if (toTints.size > 2000) toTints.clear();
  toTints.set(key, gain);
  return gain;
}

// Changes one windowed grain of the voice. `grain` is n long, its centre at
// n / 2. tension -100..100; breath and voice: gains of the noise and of the
// voice, 1 as recorded; muffle 0..100. `unvoiced`: only muffle applies.
export function toShape(grain, spread, { f0, tension, breath, voice, muffle, tint, noise, unvoiced, random }) {
  const n = grain.length, half = n / 2, t = toTable(n), { re, im } = t;
  re.set(grain);
  im.fill(0);
  const color = tint && !unvoiced ? toTint(tint, n) : null;
  const hiss = !unvoiced && (breath > 1 || voice < 1);
  if (hiss) {
    // Fresh noise where the grain is, for the noise that is added.
    let e = 0;
    for (let i = half - spread; i < half + spread; i++) {
      const w = 0.5 + 0.5 * Math.cos((Math.PI * (i - half)) / spread);
      im[i] = w * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
      e += w * w;
    }
    for (let i = half - spread; i < half + spread; i++) im[i] /= Math.sqrt(e);
  }
  toFft(re, im, t);
  const tense = tension && !unvoiced ? toTension(f0, tension, n) : null;
  const keep = Math.min(1, breath) ** 2 * Math.min(1, voice) ** 2, more = Math.max(0, breath * breath - keep);
  // "H" shades everything above a point that sinks from 16 kHz to 800 Hz.
  const shade = muffle ? 16000 * 2 ** ((-4.32 * muffle) / 100) : 0;
  for (let k = 0; k <= half; k++) {
    const r = (n - k) % n;
    let gr = (re[k] + re[r]) / 2, gi = (im[k] - im[r]) / 2;
    const hz = (k * TO_SR) / n;
    if (!unvoiced) {
      const b = hz / 3000, i = Math.floor(b);
      const lo = i ? noise[Math.min(i, 5) - 1] : -60, hi = i < 5 ? noise[i] : 0;
      const u = i < 5 ? b - i : (hz - 15000) / (TO_SR / 2 - 15000);
      const ap = 10 ** ((lo + (hi - lo) * u) / 10); // of the power
      const g = Math.sqrt((1 - ap) * voice * voice * (tense ? tense[k] : 1) * (color ? color[k] : 1) + ap * keep);
      if (hiss) {
        const wr = (im[k] + im[r]) / 2, wi = (re[r] - re[k]) / 2;
        const a = Math.sqrt((gr * gr + gi * gi) * ap * more);
        gr = gr * g + wr * a; gi = gi * g + wi * a;
      } else { gr *= g; gi *= g; }
    }
    if (shade) { const s = 1 / Math.sqrt(1 + (hz / shade) ** 4); gr *= s; gi *= s; }
    // The mirrored half is written last, so nothing is read after it changed.
    re[k] = gr; im[k] = gi;
    if (k && k < half) { re[r] = gr; im[r] = -gi; }
  }
  im[0] = im[half] = 0;
  toFft(im, re, t);
  for (let i = 0; i < n; i++) grain[i] = re[i] / n;
}

// Butterworth high-pass, `qs` one per pair of poles.
function toHighpass(x, hz, qs) {
  let y = Float64Array.from(x);
  for (const q of qs) {
    const w = (2 * Math.PI * hz) / TO_SR, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al;
    const b0 = (1 + c) / 2 / a0, a1 = (-2 * c) / a0, a2 = (1 - al) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < y.length; i++) {
      const v = y[i], o = b0 * (v - 2 * x1 + x2) - a1 * y1 - a2 * y2;
      x2 = x1; x1 = v; y2 = y1; y1 = o;
      y[i] = o;
    }
  }
  return y;
}

// Growl: everything above 400 Hz wavers up and down 80 times a second.
// strength(i): 0..1 at a sample.
export function toGrowl(pcm, strength) {
  const n = pcm.length, band = toHighpass(pcm, 400, [0.5412, 1.3066]);
  const ratio = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += ratio[i] = 2 ** (((((i * 80) / TO_SR) % 1 < 0.5 ? 1 : -1) * strength(i)) / 12);
  const mean = sum / n;
  let drift = new Float64Array(n), run = 0;
  for (let i = 0; i < n; i++) { run += ratio[i]; drift[i] = run - ratio[0] - i * mean; }
  drift = toHighpass(drift, 20, [Math.SQRT1_2]);
  const moved = new Float64Array(n);
  let was = 1e-20, is = 1e-20;
  for (let i = 0; i < n; i++) {
    const at = Math.min(n - 1, Math.max(0, i + drift[i])), k = Math.floor(at);
    moved[i] = band[k] + (band[Math.min(k + 1, n - 1)] - band[k]) * (at - k);
    was += band[i] ** 2; is += moved[i] ** 2;
  }
  const g = Math.sqrt(was / is);
  for (let i = 0; i < n; i++) pcm[i] += moved[i] * g - band[i];
  return pcm;
}

