import { wlCore, wlRender } from './worldline.js';
import { TO_MANNERS, toShape, toNoise, toGrowl, TO_USUAL } from './tone.js';
// Our own UTAU engine. It joins pieces of the bank's recordings instead of
// rebuilding them from a model, which keeps the singer's real timbre.
//
// Two halves. `psNotes` decides what a UTAU project can store for each note:
// start point, preutterance, overlap, consonant velocity, volume, envelope.
// `psRender` (or `wlRender`, worldline.js) plays those and nothing else, so the same notes can be written to
// a file for any other UTAU engine.
const PS_SR = 44100;

// Voicing and pitch marks of one recording of a voice around `hz`.
export function psAnalyze(x, hz = 279) {
  const hop = 220;
  const win = 1024;
  const loLag = Math.floor(PS_SR / (hz * 1.505));
  const hiLag = Math.ceil((PS_SR * 1.55) / hz);
  const frames = Math.max(0, Math.floor((x.length - win - hiLag) / hop));
  const lag = new Float32Array(frames);
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  const step = 2;
  const corr = (a, b, n) => {
    let ab = 0, aa = 1e-9, bb = 1e-9;
    for (let i = 0; i < n; i += step) {
      const p = x[a + i], q = x[b + i];
      ab += p * q; aa += p * p; bb += q * q;
    }
    return ab / Math.sqrt(aa * bb);
  };
  // Energy of every other sample up to each point, so no window is summed twice.
  const sum = new Float64Array(x.length + step);
  for (let i = 0; i < x.length; i++) sum[i + step] = sum[i] + x[i] * x[i];
  for (let f = 0; f < frames; f++) {
    const at = f * hop;
    let e = 0;
    for (let i = 0; i < win; i += 4) e += x[at + i] * x[at + i];
    if (Math.sqrt((e * 4) / win) < peak * 0.012) continue;
    let best = 0, bl = 0;
    const own = 1e-9 + sum[at + win] - sum[at];
    for (let l = loLag; l <= hiLag; l += 2) {
      const from = at + l;
      let a = 0, b = 0, c = 0, d = 0;
      for (let i = 0; i < win; i += 8) {
        a += x[at + i] * x[from + i];
        b += x[at + i + 2] * x[from + i + 2];
        c += x[at + i + 4] * x[from + i + 4];
        d += x[at + i + 6] * x[from + i + 6];
      }
      c = (a + b + c + d) / Math.sqrt(own * (1e-9 + sum[from + win] - sum[from]));
      if (c > best) { best = c; bl = l; }
    }
    for (const l of [bl - 1, bl + 1]) {
      const c = corr(at, at + l, win);
      if (c > best) { best = c; bl = l; }
    }
    if (best > 0.72) lag[f] = bl;
  }
  // The analysis window is centred, so frame f speaks for at + win/2.
  const lagAt = (s) => {
    const f = Math.round((s - win / 2) / hop);
    return f >= 0 && f < frames ? lag[f] : 0;
  };
  const marks = [];
  const periods = [];
  let f = 0;
  while (f < frames) {
    if (!lag[f]) { f++; continue; }
    let g = f;
    while (g < frames && lag[g]) g++;
    if (g - f >= 4) {
      const from = f * hop + win / 2;
      const to = (g - 1) * hop + win / 2;
      // Anchor on the strongest negative peak, then walk both ways by period.
      let anchor = from;
      for (let i = from; i < to; i++) if (x[i] < x[anchor]) anchor = i;
      const walk = (dir) => {
        const list = [];
        let s = anchor;
        for (;;) {
          const T = lagAt(s) || lagAt(s + dir * hop);
          if (!T) break;
          const guess = s + dir * T;
          if (guess < from - T || guess > to + T || guess < T || guess > x.length - 2 * T) break;
          let best = -2, bi = guess;
          const r = Math.round(T * 0.12);
          for (let d = -r; d <= r; d++) {
            const c = corr(s - (T >> 1), guess + d - (T >> 1), T) - Math.abs(d) * 0.001;
            if (c > best) { best = c; bi = guess + d; }
          }
          list.push([bi, T]);
          s = bi;
        }
        return list;
      };
      const seg = [...walk(-1).reverse(), [anchor, lagAt(anchor) || 158], ...walk(1)];
      for (const [m, T] of seg)
        if (!marks.length || m > marks[marks.length - 1] + 40) { marks.push(m); periods.push(T); }
    }
    f = g;
  }
  // Loudness of the vowels in this take (they were recorded unevenly).
  const lv = [];
  for (let f = 0; f < frames; f++)
    if (lag[f]) {
      let e = 0;
      for (let i = 0; i < win; i += 4) e += x[f * hop + i] ** 2;
      lv.push(Math.sqrt((e * 4) / win));
    }
  lv.sort((p, q) => p - q);
  const sorted = [...periods].sort((p, q) => p - q);
  return { x, marks, periods, peak, period: sorted[sorted.length >> 1] ?? 0, level: lv.length ? lv[Math.floor(lv.length * 0.8)] : 0 };
}

// Consonants whose recording is noise from its start.
const PS_NOISY = new Set(["f", "s", "S", "T", "h"]);
const PS_STOPS = new Set(["p", "t", "k", "b", "d", "g", "tS", "dZ"]);
export const PS_TUNE = {
  // Breath after an aspirated stop.
  breath: 0.03,
  breathOf: { p: 0.02 }, // more sounds like an f
  // How much firmer a final p, t, k lets go than it was recorded.
  release: 2.2,
  vowel: 0.16,
  burst: 1.6,
  vcFrac: 0.55,
  vcMax: 90,
  cvFrac: 0.7,
  affricate: 0.85,
  // Loudest moment of each hiss.
  noise: { s: 0.08, S: 0.08, tS: 0.08, z: 0.056, Z: 0.056, dZ: 0.056, f: 0.032, T: 0.028, h: 0.032 },
  maxBoost: 3.2,
  maxHold: 1.8,
};
const psClamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function psNearest(marks, s) {
  let lo = 0, hi = marks.length - 1;
  if (hi < 0) return -1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (marks[m] <= s) lo = m; else hi = m;
  }
  return Math.abs(marks[lo] - s) <= Math.abs(marks[hi] - s) ? lo : hi;
}

// The shared voice pulses of a clause, in samples. All voiced sound sits on
// them, so two notes always crossfade in phase.
function psPulses(f0, samples) {
  const list = [];
  for (let t = 0; t < samples; ) {
    list.push(Math.round(t));
    t += PS_SR / f0((t / PS_SR) * 1000);
  }
  return list;
}

// Where a note's grains go and what they are cut from: on the shared pulses
// where the recording is voiced, on a fixed grid where it is not.
const PS_GRID = 110;
function psGrains(n, pulses, limit) {
  const ms = PS_SR / 1000;
  const { marks, periods } = n.take;
  const a = Math.max(0, Math.floor((n.at - n.preutterance) * ms));
  const b = Math.min(limit, Math.ceil(n.end * ms));
  const list = [];
  let e = pulses.findIndex((v) => v >= a - 200);
  if (e < 0) e = pulses.length;
  let t = a;
  let seed = 1 + Math.round(a) % 65521;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  // The voiced period a pulse falls on, or -1.
  const markAt = (e) => {
    if (e >= pulses.length) return -1;
    const s = n.src(pulses[e] / ms);
    const m = psNearest(marks, s);
    return m >= 0 && Math.abs(marks[m] - s) < periods[m] * 0.75 ? m : -1;
  };
  while (t < b + PS_GRID) {
    while (e < pulses.length && pulses[e] < t) e++;
    const m = markAt(e);
    if (m >= 0 && pulses[e] - t < Math.max(260, periods[m] * 1.2)) {
      list.push({ c: pulses[e], s: marks[m], T: periods[m] });
      t = pulses[e] + 40;
      e++;
    } else {
      const s = n.src(t / ms);
      const rate = (n.src((t + PS_GRID) / ms) - s) / PS_GRID;
      if (rate > 0.97) {
        list.push({ c: t, s: Math.round(s), T: 0 });
        t += PS_GRID;
        continue;
      }
      // Stretched noise comes back a moment later. At one fixed distance that
      // echo rings like a beep, so the distances differ.
      const size = n.take.x.length;
      const from = s >= 0 && s < size ? psClamp(s + (random() - 0.5) * 300 * (1 - rate), 460, Math.max(460, size - 460)) : s;
      list.push({ c: t, s: Math.round(from), T: 0 });
      let step = 200 + Math.round(random() * 260);
      for (let k = e; k < pulses.length && pulses[k] < t + step + 40; k++) if (markAt(k) >= 0) { step = PS_GRID; break; }
      t += step;
    }
  }
  return { a, b, list };
}

// How far a note reaches into the one before (`p`), by OpenUtau's rules.
// v: how much longer its consonant takes.
export function psAuto(oto, v, at, p) {
  let lead = Math.max(0, oto.preutterance * v), overlap = oto.overlap * v;
  const gap = p ? at - p.at - p.dur : Infinity, joined = gap <= 1;
  let most = lead;
  if (joined) {
    const room = at - p.at;
    most = Math.min(lead, room);
    if (overlap > 0 && lead - overlap > room / 2) most = Math.min(most, (room / 2 / (lead - overlap)) * lead);
  } else if (gap < lead) most = gap;
  if (most < lead) { overlap *= most / lead; lead = most; }
  if (joined) {
    const room = at - p.at;
    if (overlap < 0) overlap = Math.max(overlap, Math.min(0, 35 - room + lead));
    overlap = Math.max(overlap, 5 - room + lead);
  }
  return { lead, overlap, joined };
}

// The timing of units, see psNotes.
export function psReach(units) {
  const T = PS_TUNE;
  const ms = PS_SR / 1000;
  return units.map((u, k) => {
    const p = units[k - 1];
    const o = u.oto;
    // A unit like "st" starts with the end of the vowel it was recorded after.
    // After a consonant that is a hiccup in the hiss: leave it out.
    const scrap = u.after && PS_NOISY.has(u.alias[0]) ? Math.min(Math.max(0, o.overlap), o.preutterance * 0.5) : 0;
    const set = u.set ?? PS_PLAIN;
    // Consonant velocity: how much longer the consonant takes.
    const v = 2 ** (1 - set.vel / 100);
    const pre = Math.max(0, o.preutterance - scrap) * v;
    const n = { alias: u.alias, at: u.at, dur: u.dur, head: u.head, asp: u.asp, breathy: u.breathy, burst: u.burst, oto: o, take: u.take, slow: v, joined: false };
    if (u.exact) {
      const { lead, overlap, joined } = psAuto(o, v, u.at, p);
      return { ...n, joined, preutterance: lead, overlap: joined ? overlap : 5 };
    }
    const gapless = p && p.at + p.dur >= u.at - Math.max(pre, u.reach ?? 0) - 1 && !u.lead && !(u.reach && PS_STOPS.has(u.head));
    if (!gapless) return { ...n, preutterance: pre, overlap: 4 };
    n.joined = true;
    const room = u.at - p.at;
    if (u.vcv) {
      // A Japanese VCV unit brings its own vowel-to-consonant move along.
      const lead = Math.min(pre, room * 0.85);
      return { ...n, preutterance: lead, overlap: Math.min(45, lead * 0.45) };
    }
    // After a coda nothing leads into this unit, so it must bring its whole
    // consonant. The markers often start midway through a noisy one: reach back
    // for as long as the take is still noise.
    if (u.reach) {
      const from = o.offset * ms;
      let more = 0;
      while (more < u.reach - pre && from > (more + 5) * ms) {
        const m = psNearest(u.take.marks, from - (more + 5) * ms);
        if (m >= 0 && Math.abs(u.take.marks[m] - from + (more + 5) * ms) < 1.2 * u.take.periods[m]) break;
        more += 5;
      }
      const own = scrap ? pre : PS_NOISY.has(u.head) ? pre + more : pre;
      // The rest of the slot is filled by stretching. (Stops never get here:
      // the silence before them is their closure, so they start afresh.)
      const slow = own > 0 ? psClamp(u.reach / own, 1, T.maxHold) : 1;
      return { ...n, preutterance: Math.min(own * slow, room * 0.95), overlap: 12, slow: slow * v };
    }
    const lead = u.breathy ? Math.min(pre, room - 12) : u.vc ? Math.min(room * T.vcFrac, T.vcMax) : Math.min(pre, room * (/^(tS|dZ)$/.test(u.head) ? T.affricate : T.cvFrac));
    return { ...n, preutterance: lead, overlap: Math.max(5, u.vc ? Math.min(40, lead * 0.75) : Math.min(22, lead * 0.5)) };
  });
}

// units: [{ alias, at, dur, oto, take, vc, vcv, lead, cons, head, reach, asp,
// after, hold, set }] in time order (ms); hold: a last note may be stretched;
// set: what a project says about this note, see psSet; close: how the clause dies away, or null.
export function psNotes(units, f0, close) {
  const T = PS_TUNE;
  const ms = PS_SR / 1000;
  const notes = psReach(units);
  // Timing set by hand.
  notes.forEach((n, k) => {
    const { set } = units[k], p = units[k - 1];
    if (!set || !(set.preutter || set.overlap || set.attack)) return;
    n.preutterance = psClamp(n.preutterance + set.preutter, 1, n.joined ? Math.max(1, n.at - p.at - 5) : 2000);
    n.overlap = psClamp(n.overlap + set.overlap, units[k].exact ? -2000 : 1, Math.max(1, n.preutterance + n.dur));
  });
  notes.forEach((n, k) => {
    const next = notes[k + 1];
    const o = n.oto;
    const len = o.cutoff < 0 ? -o.cutoff : n.take.x.length / ms - o.offset - o.cutoff;
    // Nothing is left when a bank's entry points past the end of its file.
    const avail = Math.max(0, len - o.preutterance);
    const joined = next?.joined;
    n.end = joined ? next.at - next.preutterance + next.overlap : n.at + (units[k].hold ? n.dur : Math.min(n.dur, avail));
    n.out = joined ? (next.overlap > 0 ? next.overlap : Math.min(35, n.dur * 0.4)) : Math.min(35, n.dur * 0.4);
    // Only the steady part of a recording is ever stretched.
    const need = n.end - n.at;
    const fixed = Math.min(Math.max(0, o.consonant - o.preutterance), avail * 0.8);
    const v = 2 ** (1 - (units[k].set ?? PS_PLAIN).vel / 100), held = fixed * v;
    const k2 = need > avail + held - fixed && need > held ? (avail - fixed) / (need - held) : 1;
    n.src = (t) => {
      const d = t - n.at;
      return (o.offset + o.preutterance + (d < 0 ? d / n.slow : d <= held ? d / v : fixed + (d - held) * k2)) * ms;
    };
    if (units[k].closure) {
      // Silence from the quietest moment after the vowel, then the release.
      const q = psQuiet(n.take.x, (o.offset + o.preutterance) * ms), src = n.src, hold = units[k].closure;
      n.shut = [n.at + q, n.at + q + hold];
      n.src = (t) => src(t < n.shut[0] ? t : Math.max(n.shut[0], t - hold));
    }
    n.startPoint = o.preutterance - n.preutterance / n.slow; // into the recording, from its offset
    n.velocity = 100 * (1 - Math.log2(n.slow));
  });
  // Below zero is a gap, made above; the fade itself is OpenUtau's shortest.
  for (const n of notes) n.overlap = Math.max(n.overlap, 4);
  const limit = Math.ceil((Math.max(...notes.map((n) => n.end)) + 60) * ms);
  const pulses = psPulses(f0, limit);
  notes.forEach((n, k) => {
    // Vowels to one level, each hiss to its own.
    const { a, b, list } = psGrains(n, pulses, limit);
    const set = units[k].set;
    let voice = n.take.level ? psClamp(T.vowel / n.take.level, 0.48, 1.36) : 0.8;
    // "P": how far recordings are brought to one level; 86 is usual.
    if (set && set.norm !== 86 && n.take.peak) voice *= (0.5 / n.take.peak) ** ((set.norm - 86) / 100);
    // A song keeps the consonants as loud as they were recorded.
    const plain = units[k].exact;
    let hiss = plain ? voice : voice * T.burst;
    const target = !plain && T.noise[units[k].cons];
    if (target) {
      let top = 0;
      for (const g of list) {
        if (g.T || g.c < a || g.c > b) continue;
        let q = 0;
        for (let i = -220; i < 220; i += 2) q += (n.take.x[g.s + i] ?? 0) ** 2;
        top = Math.max(top, Math.sqrt(q / 220));
      }
      if (top > 1e-4) hiss = psClamp(target / top, 0.32, T.maxBoost);
    }
    let env = [];
    const t0 = -n.preutterance, t1 = n.end - n.at;
    list.forEach((g, i) => {
      const v = g.T ? voice : hiss;
      const t = i ? (g.c + list[i - 1].c) / 2 / ms - n.at : t0;
      if (!env.length) env.push([t0, v]);
      else if (env[env.length - 1][1] !== v && t < t1 - 2) env.push([Math.max(t - 1.5, env[env.length - 1][0]), env[env.length - 1][1]], [t + 1.5, v]);
    });
    if (!env.length) env.push([t0, 0]);
    env.push([t1, env[env.length - 1][1]]);
    if (n.shut) env = psShut(env, n.shut[0] - n.at, n.shut[1] - n.at);
    if (close) env = psClose(env, n.at, close);
    if (set) env = psShape(env, n, set);
    const top = Math.max(1e-3, ...env.map((p) => p[1]));
    n.volume = top * 100 * (units[k].gain ?? 1);
    n.set = set;
    n.envelope = env.map(([t, v]) => [t, v / top]);
  });
  return notes;
}

// What a project may say about one note, at its usual values. Percent; gender,
// tension and breath -100..100; preutter .. release: ms added to the timing.
export const PS_PLAIN = {
  vel: 100, atk: 100, dec: 0, norm: 86, mod: 0, direct: 0, gender: 0, tension: 0, breath: 0, voice: 100, muffle: 0,
  preutter: 0, overlap: 0, attack: 0, release: 0,
};

// Attack: how loud the note is once it has faded in, on its way to full volume
// at its start. Decay: how much it has lost where it fades out.
function psShape(env, n, { atk, dec, attack, release }) {
  if (atk === 100 && !dec && !attack && !release) return env;
  const t0 = -n.preutterance, t4 = n.end - n.at;
  const t1 = Math.min(t4, Math.max(t0 + 5, t0 + n.overlap + attack)), t2 = Math.min(t4, Math.max(0, t1));
  const t3 = Math.max(t2, t4 - n.out - release);
  const a = atk / 100, d = 1 - dec / 100;
  // The engine itself fades over the overlaps; these lines only add to that.
  const at = (t) => {
    if (t < t1) return a * (attack > 0 ? psClamp((t - t0) / (t1 - t0), 0, 1) : 1);
    if (t < t2) return a + ((1 - a) * (t - t1)) / (t2 - t1);
    if (t < t3) return 1 + ((d - 1) * (t - t2)) / (t3 - t2);
    return d * (release > 0 && t4 > t3 ? psClamp((t4 - t) / (t4 - t3), 0, 1) : 1);
  };
  const cuts = [t1 - 0.01, t1, t2, t3, t3 + 0.01].filter((t) => t > env[0][0] && t < env[env.length - 1][0]);
  const times = [...new Set([...env.map((p) => p[0]), ...cuts])].sort((p, q) => p - q);
  // Two points at one time are a step; keep both.
  return times.flatMap((t) => { const own = env.filter((p) => p[0] === t); return (own.length ? own : [[t, psEnvelope(env, t)]]).map((p) => [t, p[1] * at(t)]); });
}

// Quietest moment (ms) in the 70 ms after a sample.
function psQuiet(x, from) {
  let best = 25, low = Infinity;
  for (let t = 5; t < 70; t += 2.5) {
    let e = 0;
    for (let i = -220; i < 220; i += 2) e += (x[Math.round(from + (t * PS_SR) / 1000) + i] ?? 0) ** 2;
    if (e < low) { low = e; best = t; }
  }
  return best;
}

// Nothing between a and b, and what follows let go more firmly.
function psShut(env, a, b) {
  const end = env[env.length - 1][0];
  if (a <= env[0][0] + 8 || b >= end - 5) return env;
  const v = (t) => psEnvelope(env, t);
  return [...env.filter((p) => p[0] < a - 8), [a - 8, v(a - 8)], [a, 0], [b, 0], [b + 1, v(b) * PS_TUNE.release],
    ...env.filter((p) => p[0] > b + 1).map(([t, y]) => [t, y * PS_TUNE.release])];
}

// The last syllable dies away over 10 dB and is then gone.
function psClose(env, at, { from, end, tail, db = 10 }) {
  const fade = (t) => (t <= from ? 1 : t >= end + tail - 0.01 ? 0 : 10 ** ((t < end ? (-db * (t - from)) / (end - from) : -db - (35 * (t - end)) / tail) / 20));
  const first = env[0][0] + at, last = env[env.length - 1][0] + at;
  if (last <= from) return env;
  // Straight lines between these points stay close to the curve.
  const cuts = [from, (from + end) / 2, end, end + tail * 0.3, end + tail * 0.6, end + tail].filter((t) => t > first && t < last);
  const times = [...env.map((p) => p[0]), ...cuts.map((t) => t - at)].sort((p, q) => p - q);
  return times.map((t) => [t, psEnvelope(env, t) * fade(at + t)]);
}

// An envelope's value at a time.
export function psEnvelope(env, t) {
  if (t <= env[0][0]) return env[0][1];
  for (let i = 1; i < env.length; i++)
    if (t < env[i][0]) return env[i - 1][1] + ((env[i][1] - env[i - 1][1]) * (t - env[i - 1][0])) / (env[i][0] - env[i - 1][0]);
  return env[env.length - 1][1];
}

// Plays notes from psNotes. f0(ms) -> Hz. tone: curves over the whole job,
// { genc, tenc, brec, voic } -> (ms) => value, each may be missing.
// Returns Float32Array.
export function psRender(notes, f0, tone = {}) {
  if (!notes.length) return new Float32Array(0);
  const ms = PS_SR / 1000;
  const out = new Float32Array(Math.ceil((Math.max(...notes.map((n) => n.end)) + 60) * ms));
  const pulses = psPulses(f0, out.length);
  notes.forEach((n, k) => {
    const x = n.take.x;
    const set = n.set ?? PS_PLAIN;
    const { a, b, list: centres } = psGrains(n, pulses, out.length);
    const from0 = n.at - n.preutterance;
    const gain = new Float32Array(Math.max(0, b - a));
    for (let i = 0; i < gain.length; i++) {
      const t = (a + i) / ms;
      gain[i] = Math.max(0, Math.min(1, (t - from0) / n.overlap, (n.end - t) / n.out)) * (n.volume / 100);
    }
    for (let i = 1, p = 0; i < n.envelope.length; i++) {
      const [ta, va] = n.envelope[i - 1], [tb, vb] = n.envelope[i];
      const stop = i === n.envelope.length - 1 ? gain.length : Math.min(gain.length, Math.round((n.at + tb) * ms) - a);
      for (; p < stop; p++) gain[p] *= tb > ta ? va + ((vb - va) * psClamp((a + p) / ms - n.at - ta, 0, tb - ta)) / (tb - ta) : vb;
    }
    if (set.direct) {
      // As it was recorded, at its own pitch.
      const from = Math.round((n.oto.offset + n.startPoint) * ms);
      for (let i = 0; i < gain.length; i++) out[a + i] += (x[from + i] ?? 0) * gain[i];
      return;
    }
    let seed0 = 99991 + k;
    const random = () => (seed0 = (seed0 * 48271) % 2147483647) / 2147483647;
    // An aspirated stop: the voice waits, and until then the vowel is whispered
    // (its own waveform in short pieces, scattered with random signs).
    let voiceAt = -1;
    if (n.asp) {
      let i = centres.findIndex((g) => g.c > (n.at + 30) * ms);
      if (i < 0) i = centres.length;
      while (i > 0 && centres[i - 1].T) i--;
      if ((i > 0 || n.breathy) && i < centres.length) {
        const from = Math.max(a, centres[i].c - 60);
        voiceAt = from + Math.round(n.asp * ms);
        const L = voiceAt - from + 400;
        const buf = new Float32Array(L + 260);
        let seed = 12345 + k;
        const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
        for (let p = 0; p < L; p += 18 + Math.floor(rnd() * 30)) {
          // What the mouth is doing right then, all of it equally loud.
          const sp = Math.round(n.src((from + p) / ms)) + Math.floor(rnd() * 300);
          let e = 1e-9;
          for (let m = 0; m < 220; m++) e += ((x[sp + m] ?? 0) - 0.93 * (x[sp + m - 1] ?? 0)) ** 2;
          const sign = (rnd() < 0.5 ? -0.01 : 0.01) / Math.sqrt(e / 220);
          for (let m = 0; m < 220; m++) {
            const q = (x[sp + m] ?? 0) - 0.93 * (x[sp + m - 1] ?? 0);
            buf[p + m] += sign * q * (0.5 - 0.5 * Math.cos((2 * Math.PI * m) / 220));
          }
        }
        let e = 1e-9;
        for (let m = 0; m < L; m++) e += buf[m] * buf[m];
        const gn = (PS_TUNE.breathOf[n.head] ?? PS_TUNE.breath) / Math.sqrt(e / L);
        for (let m = 0; m < L && from + m < out.length; m++) {
          const env = Math.min(1, m / 150, (L - m) / 500);
          out[from + m] += buf[m] * gn * env;
        }
      }
    }
    // Each grain is windowed by its distance to its neighbours, so the windows
    // always sum to one, also where voiced meets unvoiced. Two different pieces
    // of noise need equal power instead, or every join is a dip.
    const jump = (p, q) => p && q && !p.T && !q.T && Math.abs(q.s - p.s - (q.c - p.c)) > 5;
    // A grain with its tone changed. Gender moves the whole spectrum, which is
    // the grain read faster or slower.
    const shaped = (g, before, next, left, right, { gender, tension, tint, breath, voice }) => {
      const r = 2 ** (Math.round(gender) / 100), level = r ** (g.T ? -0.75 : -0.5);
      const moved = Math.abs(1 / r - 1) * PS_GRID > 5;
      const loose = [before, next].map((o) => o && !o.T && !g.T && moved);
      const spectral = g.T ? tension || breath !== 1 || voice < 1 || set.muffle || tint : set.muffle;
      const reach = Math.max(left, right);
      const n2 = !spectral ? 2 * reach : reach <= 320 ? 1024 : 2048, mid = n2 / 2;
      const buf = new Float64Array(n2);
      for (let m = Math.max(-left, -mid); m < Math.min(right, mid); m++) {
        const sp = g.s + m / r, i0 = Math.floor(sp), u = sp - i0;
        if (i0 < 1 || i0 + 2 >= x.length) continue;
        const p0 = x[i0 - 1], p1 = x[i0], p2 = x[i0 + 1], p3 = x[i0 + 2];
        const v = u ? p1 + 0.5 * u * (p2 - p0 + u * (2 * p0 - 5 * p1 + 4 * p2 - p3 + u * (3 * (p1 - p2) + p3 - p0))) : p1;
        const c = (Math.PI * m) / (m < 0 ? left : right);
        const eq = loose[m < 0 ? 0 : 1] || jump(...(m < 0 ? [before, g] : [g, next]));
        buf[mid + m] = v * level * (eq ? Math.cos(c / 2) : 0.5 + 0.5 * Math.cos(c)) * (g.T ? 1 : breath);
      }
      if (spectral) {
        const noise = g.T && (breath !== 1 || voice < 1) ? toNoise(n.take, psNearest(n.take.marks, g.s)) : TO_USUAL;
        toShape(buf, Math.min(reach, mid - 1), { f0: f0(g.c / ms), tension, breath, voice, muffle: set.muffle, tint, noise, unvoiced: !g.T, random });
      }
      for (let i = 0; i < n2; i++) {
        const at = g.c - mid + i;
        if (at < a || at >= b) continue;
        out[at] += buf[i] * (voiceAt > 0 && g.T ? psClamp((at - voiceAt) / 350 + 0.5, 0, 1) : 1) * gain[at - a];
      }
    };
    for (let i = 0; i < centres.length; i++) {
      const g = centres[i];
      // Only the burst of "pr", "kr": what follows starts as breath.
      if (n.burst && g.T && g.c > n.at * ms) continue;
      const left = i > 0 ? g.c - centres[i - 1].c : PS_GRID;
      const right = i + 1 < centres.length ? centres[i + 1].c - g.c : PS_GRID;
      const time = g.c / ms;
      const all = (own, curve, lo) => psClamp(own + (curve ? curve(time) : 0), lo, 100);
      let tint = null, extraGender = 0, extraBreath = 0;
      for (const [q, key] of Object.keys(TO_MANNERS).entries()) {
        // 200 is half as much again as 100.
        const v = tone[key] ? psClamp(tone[key](time) / 100, 0, 2) : 0, w = (1.5 * v) / (1 + v / 2);
        if (w < 0.01) continue;
        (tint ??= Object.keys(TO_MANNERS).map(() => 0))[q] = w;
        extraGender += TO_MANNERS[key].gender * w; extraBreath += TO_MANNERS[key].breath * w;
      }
      const gender = all(set.gender + extraGender, tone.genc, -100), tension = Math.round(all(set.tension, tone.tenc, -100));
      const bre = all(set.breath + extraBreath, tone.brec, -100), voi = all(set.voice - (tone.voic ? 100 : 0), tone.voic, 0) / 100;
      if (gender || tension || bre || voi < 1 || set.muffle || tint) {
        shaped(g, centres[i - 1], centres[i + 1], left, right, { gender, tension, tint, breath: bre > 0 ? 1 + bre / 50 : 1 + bre / 100, voice: voi });
        continue;
      }
      const jumps = [jump(centres[i - 1], g), jump(g, centres[i + 1])];
      for (let m = -left; m < right; m++) {
        const at = g.c + m, sp = g.s + m;
        if (at < a || at >= b || sp < 0 || sp >= x.length) continue;
        const u = (Math.PI * m) / (m < 0 ? left : right);
        const w = jumps[m < 0 ? 0 : 1] ? Math.cos(u / 2) : 0.5 + 0.5 * Math.cos(u);
        const held = voiceAt > 0 && g.T ? psClamp((at - voiceAt) / 350 + 0.5, 0, 1) : 1;
        out[at] += x[sp] * w * held * gain[at - a];
      }
    }
  });
  return out;
}

// One clause of a plan as a job for the engine: plain data, so it can be sent
// to a worker. Times are the plan's, less `start`.
const PS_STEP = 2; // ms between points of the pitch
const PS_TONE = 5; // and of the other curves
// tone: OpenUtau's curves by name, each a function of the plan's time.
export function psJob(plan, part, oto, name, shift, tone) {
  let after = false; // did the unit before end in a consonant?
  const units = [];
  for (const n of plan.notes) {
    if (n.part !== part) continue;
    const stored = name(n.alias, n);
    const found = oto.get(stored);
    const other = n.color2 === undefined ? null : oto.get(name(n.alias, { ...n, color: n.color2 }));
    if (found)
      units.push({
        alias: n.alias, stored, at: n.start_time, dur: n.duration, oto: found, after, gain: n.gain ?? 1,
        vc: /^[^-\s]+ /.test(n.alias) && !n.vcv && !/ h/.test(n.alias), vcv: n.vcv && (!n.color || !stored || / /.test(stored)), lead: n.lead,
        cons: n.cons, head: n.head, reach: n.reach, asp: n.asp, breathy: n.breathy, burst: n.burst, closure: n.closure, exact: n.exact, hold: n.hold || n.exact, set: n.set, other: other && other !== found ? other : undefined,
      });
    after = plan.language === "en" && !!n.cons;
  }
  if (!units.length) return null;
  const start = Math.max(0, units[0].at - Math.max(0, units[0].oto.preutterance) - 5);
  for (const u of units) u.at -= start;
  const c = plan.closes?.[part];
  const up = 2 ** (shift / 12);
  const size = Math.ceil((Math.max(...units.map((u) => u.at + u.dur)) + 500) / PS_STEP);
  const f0 = new Float32Array(size);
  for (let i = 0; i < size; i++) f0[i] = plan.f0(start + i * PS_STEP) * up;
  // Only the curves that do something here are sent along.
  const curves = {};
  for (const [key, { at, usual }] of Object.entries(tone ?? {})) {
    const c = Float32Array.from({ length: Math.ceil((size * PS_STEP) / PS_TONE) }, (_, i) => at(start + i * PS_TONE));
    if (c.some((v) => v !== usual)) curves[key] = c;
  }
  // Songs through WORLDLINE-R, in its own 10 ms steps. Speech joins the
  // recordings: a vocoder blurs p, t, k at talking speed.
  return { start, units, f0, hop: tone ? 441 : 0, tone: curves, close: c ? { ...c, from: c.from - start, end: c.end - start } : null };
}

// The pitch the singer had when recording, put back in part ("mod" and "mod+").
function psModulate(notes, units, f0) {
  return Float32Array.from(f0, (hz, i) => {
    const t = i * PS_STEP;
    let k = notes.length - 1;
    while (k > 0 && t < notes[k].at - notes[k].preutterance) k--;
    const n = notes[k], { mod } = units[k].set ?? PS_PLAIN;
    const { marks, periods, period } = n.take;
    if (!mod || !period || t > n.end) return hz;
    const s = n.src(t), m = psNearest(marks, s);
    if (m < 1 || m + 1 >= marks.length || Math.abs(marks[m] - s) > periods[m]) return hz;
    const own = (periods[m - 1] + periods[m] + periods[m + 1]) / 3;
    const fade = psClamp(Math.min((t - n.at + n.preutterance) / Math.max(5, n.overlap), (n.end - t) / Math.max(5, n.out)), 0, 1);
    return hz * psClamp(period / own, 0.7, 1.4) ** ((mod / 100) * fade);
  });
}

// Sings a job. takes: file -> psAnalyze result.
// hop: samples between the frames of WORLDLINE-R; 0 joins the recordings instead.
export function psPlay({ units, f0, tone = {}, close, hop = 0 }, takes) {
  const read = (list, step) => (t) => {
    const q = psClamp(t / step, 0, Math.max(0, list.length - 1.001)), i = Math.floor(q);
    return list[i] + ((list[i + 1] ?? list[i]) - list[i]) * (q - i);
  };
  const curves = {};
  for (const key of ["genc", "tenc", "brec", "voic", ...Object.keys(TO_MANNERS)]) if (tone[key]) curves[key] = read(tone[key], PS_TONE);
  const sing = (list) => {
    const own = list.map((u) => ({ ...u, take: takes.get(u.oto.file) }));
    let pitch = read(f0, PS_STEP);
    let notes = psNotes(own, pitch, close);
    if (own.some((u) => u.set?.mod)) {
      pitch = read(psModulate(notes, own, f0), PS_STEP);
      notes = psNotes(own, pitch, close);
    }
    return { notes, pcm: world ? null : psRender(notes, pitch, curves), pitch };
  };
  const world = wlCore() ? hop : 0;
  let { notes, pcm, pitch } = sing(units);
  if (world) {
    const crossed = tone.xsy && units.some((u) => u.other);
    pcm = wlRender(notes, pitch, curves, world, crossed && {
      notes: sing(units.map((u) => (u.other ? { ...u, oto: u.other } : u))).notes, mix: read(tone.xsy, PS_TONE),
    });
    // As recorded: not through the vocoder.
    const direct = notes.filter((n) => n.set?.direct);
    if (direct.length) psRender(direct, pitch).forEach((v, i) => { if (i < pcm.length) pcm[i] += v; });
  }
  // Cross synthesis: the same phrase in a second voice color. Both sit on the
  // same pulses, so they mix like one voice.
  if (!world && tone.xsy && units.some((u) => u.other)) {
    const second = sing(units.map((u) => (u.other ? { ...u, oto: u.other } : u))).pcm;
    const mix = read(tone.xsy, PS_TONE);
    for (let i = 0; i < pcm.length; i++) {
      const w = psClamp(mix((i / PS_SR) * 1000) / 100, 0, 1);
      pcm[i] = pcm[i] * (1 - w) + (second[i] ?? 0) * w;
    }
  }
  if (tone.grwc) {
    const growl = read(tone.grwc, PS_TONE);
    toGrowl(pcm, (i) => psClamp(growl((i / PS_SR) * 1000) / 100, 0, 1));
  }
  return { notes, pcm };
}
