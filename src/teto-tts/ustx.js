// Reads OpenUtau projects (.ustx). They arrive from strangers in a chat, so
// sizes, depth and numbers are all limited here.
const UX_MAX_TEXT = 50 * 1024 * 1024;
const UX_MAX_NOTES = 100000;
const UX_MAX_DEPTH = 40;
const UX_MAX_MS = 4 * 3600 * 1000;

// The part of YAML these files use. Every scalar stays a string (or null), so a
// lyric like "no", "1" or "~" is never mistaken for something else.
export function uxYaml(text) {
  if (text.length > UX_MAX_TEXT) throw new Error("This project file is too large.");
  const lines = [];
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)) {
    const body = raw.trimStart();
    lines.push({ indent: raw.length - body.length, text: body.trimEnd() });
  }
  let i = 0;
  const bad = () => new Error(`This project file could not be read (line ${Math.min(i + 1, lines.length)}).`);
  const skip = () => {
    while (i < lines.length && (!lines[i].text || lines[i].text[0] === "#" || (!lines[i].indent && /^(---|\.\.\.|%.*)$/.test(lines[i].text)))) i++;
    return i < lines.length;
  };
  // A quoted scalar at s[p]: [value, position after it], or null if unclosed.
  const ESC = { n: "\n", t: "\t", r: "\r", 0: "\0", a: "\x07", b: "\b", e: "\x1b", f: "\f", v: "\v", _: "\u00a0", N: "\u0085", L: "\u2028", P: "\u2029" };
  const quoted = (s, p) => {
    const q = s[p++];
    let out = "";
    while (p < s.length) {
      const c = s[p++];
      if (c === q) {
        if (q === "'" && s[p] === "'") { out += "'"; p++; continue; }
        return [out, p];
      }
      if (c === "\\" && q === '"') {
        const e = s[p++];
        const size = { x: 2, u: 4, U: 8 }[e];
        if (!size) { out += ESC[e] ?? e ?? ""; continue; }
        const code = parseInt(s.slice(p, p + size), 16);
        out += code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
        p += size;
      } else out += c;
    }
    return null;
  };
  const plain = (s) => {
    const v = s.replace(/(^|\s)#.*$/, "").trim();
    return v === "" || v === "null" ? null : v;
  };
  // [a, {b: c}] at s[p]: [value, position after it], or null if unclosed.
  const flow = (s, p, depth) => {
    if (depth > UX_MAX_DEPTH) throw bad();
    const list = s[p] === "[";
    const close = list ? "]" : "}";
    const out = list ? [] : Object.create(null);
    p++;
    for (;;) {
      while (p < s.length && /[\s,]/.test(s[p])) p++;
      if (p >= s.length) return null;
      if (s[p] === close) return [out, p + 1];
      const value = (stop) => {
        while (s[p] === " ") p++;
        let got;
        if (s[p] === "[" || s[p] === "{") got = flow(s, p, depth + 1);
        else if (s[p] === '"' || s[p] === "'") got = quoted(s, p);
        else {
          let e = p;
          while (e < s.length && !stop.includes(s[e])) e++;
          got = [plain(s.slice(p, e)), e];
        }
        if (got) p = got[1];
        return got;
      };
      const key = value(list ? ",]" : ":,}");
      if (!key) return null;
      if (list) { out.push(key[0]); continue; }
      while (s[p] === " ") p++;
      if (s[p] !== ":") { out[String(key[0])] = null; continue; }
      p++;
      const v = value(",}");
      if (!v) return null;
      out[String(key[0])] = v[0];
    }
  };
  // The value written from `s` on line i, at least deeper than `indent`.
  const scalar = (s, indent, depth) => {
    if (/^[|>][-+0-9]*$/.test(s)) {
      const body = [];
      let base = -1;
      for (i++; i < lines.length && (!lines[i].text || lines[i].indent > indent); i++) {
        if (base < 0 && lines[i].text) base = lines[i].indent;
        body.push(" ".repeat(Math.max(0, lines[i].indent - base)) + lines[i].text);
      }
      while (body.length && !body[body.length - 1].trim()) body.pop();
      return body.join(s[0] === "|" ? "\n" : " ") + (s.includes("-") ? "" : "\n");
    }
    const read = s[0] === "[" || s[0] === "{" ? (t) => flow(t, 0, depth) : s[0] === '"' || s[0] === "'" ? (t) => quoted(t, 0) : null;
    if (read) {
      let got = read(s);
      if (!got) {
        // It goes on over the next lines.
        const parts = [s];
        const close = s[0] === "[" ? "]" : s[0] === "{" ? "}" : s[0];
        for (i++; i < lines.length && parts.length < 20000; i++) {
          parts.push(lines[i].text);
          if (lines[i].text.includes(close) && (got = read(parts.join(" ")))) break;
          if (parts.length > 200 && read && s[0] !== "[") break;
        }
        if (!got) throw bad();
      }
      i++;
      return got[0];
    }
    i++;
    let v = plain(s);
    while (v !== null && i < lines.length && lines[i].text && lines[i].indent > indent && lines[i].text[0] !== "#") v += ` ${plain(lines[i++].text) ?? ""}`;
    return v;
  };
  const isItem = (t) => t === "-" || t.startsWith("- ");
  // "key: value" -> [key, rest], or null.
  const pair = (t) => {
    if (t[0] === '"' || t[0] === "'") {
      const got = quoted(t, 0);
      const rest = got && t.slice(got[1]).trimStart();
      return rest && /^:(\s|$)/.test(rest) ? [got[0], rest.slice(1).trim()] : null;
    }
    if (t[0] === "[" || t[0] === "{") return null;
    const at = t.search(/:(\s|$)/);
    return at > 0 ? [t.slice(0, at).trim(), t.slice(at + 1).trim()] : null;
  };
  const node = (depth) => {
    if (depth > UX_MAX_DEPTH) throw bad();
    const { indent, text: first } = lines[i];
    if (isItem(first)) {
      const out = [];
      while (skip() && lines[i].indent === indent && isItem(lines[i].text)) {
        const rest = lines[i].text.slice(1);
        const body = rest.trimStart();
        if (body && body[0] !== "#") {
          // What follows the dash is a line of its own, further in.
          if (isItem(body) || pair(body)) {
            lines[i] = { indent: indent + 1 + rest.length - body.length, text: body };
            out.push(node(depth + 1));
          } else out.push(scalar(body, indent, depth + 1));
        } else {
          i++;
          out.push(skip() && lines[i].indent > indent ? node(depth + 1) : null);
        }
      }
      return out;
    }
    if (!pair(first)) return scalar(first, indent - 1, depth);
    const out = Object.create(null);
    while (skip() && lines[i].indent === indent) {
      const kv = isItem(lines[i].text) ? null : pair(lines[i].text);
      if (!kv) throw bad();
      const [key, rest] = kv;
      if (rest && rest[0] !== "#") out[key] = scalar(rest, indent, depth + 1);
      else {
        i++;
        const more = skip() && (lines[i].indent > indent || (lines[i].indent === indent && isItem(lines[i].text)));
        out[key] = more ? node(depth + 1) : null;
      }
    }
    return out;
  };
  if (!skip()) return null;
  const doc = node(0);
  if (skip()) throw bad();
  return doc;
}

const uxNum = (v, or, lo = -1e9, hi = 1e9) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : or;
};
const uxTrue = (v) => typeof v === "string" && v.toLowerCase() === "true";
export const uxList = (v) => (Array.isArray(v) ? v : []);
export const uxMap = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : Object.create(null));
export const uxText = (v) => (typeof v === "string" ? v.slice(0, 200) : "");

export function uxSong(text) {
  const doc = uxYaml(text);
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || !Array.isArray(doc.voice_parts)) throw new Error("This is not an OpenUtau project.");
  // Ticks to milliseconds, through the tempo changes.
  const tempos = uxList(doc.tempos).map(uxMap)
    .map((t) => ({ tick: uxNum(t.position, 0, 0), bpm: uxNum(t.bpm, 0) }))
    .filter((t) => t.bpm >= 5 && t.bpm <= 2000).sort((a, b) => a.tick - b.tick);
  if (!tempos.length) tempos.push({ tick: 0, bpm: uxNum(doc.bpm, 120, 5, 2000) });
  tempos[0].tick = 0;
  tempos.forEach((t, k) => {
    const p = tempos[k - 1];
    t.ms = p ? p.ms + (t.tick - p.tick) * p.per : 0;
    t.per = 60000 / t.bpm / 480;
  });
  const toMs = (tick) => {
    let k = tempos.length - 1;
    while (k > 0 && tempos[k].tick > tick) k--;
    return tempos[k].ms + (tick - tempos[k].tick) * tempos[k].per;
  };
  // What a note's settings are unless it says otherwise; a project or a track
  // may have its own idea of that.
  const usual = (list) => {
    const out = Object.create(null);
    for (const [key, e] of Object.entries(uxMap(list)).slice(0, 500)) {
      const m = uxMap(e), abbr = uxText(m.abbr) || key;
      const v = uxNum(m.custom_default_value, uxNum(m.default_value, NaN));
      if (Number.isFinite(v)) out[abbr] = v;
    }
    return out;
  };
  const common = usual(doc.expressions);
  const tracks = uxList(doc.tracks).slice(0, 500).map(uxMap).map((t) => ({
    usual: { ...common, ...usual(Array.isArray(t.track_expressions) ? Object.fromEntries(t.track_expressions.map((e, i) => [i, e])) : t.track_expressions) },
    colors: uxList(t.voice_color_names).slice(0, 200).map(uxText),
    name: uxText(t.track_name), singer: uxText(t.singer), phonemizer: uxText(t.phonemizer), renderer: uxText(uxMap(t.renderer_settings).renderer),
    mute: uxTrue(t.mute), solo: uxTrue(t.solo), volume: uxNum(t.volume, 0, -60, 24), pan: uxNum(t.pan, 0, -100, 100),
  }));
  let count = 0;
  const parts = uxList(doc.voice_parts).slice(0, 2000).map(uxMap).map((p) => {
    const start = uxNum(p.position, 0, 0);
    const notes = [];
    for (const raw of uxList(p.notes)) {
      if (++count > UX_MAX_NOTES) throw new Error("This project has too many notes.");
      const n = uxMap(raw);
      const tick = start + uxNum(n.position, NaN), length = uxNum(n.duration, 0), tone = uxNum(n.tone, NaN, 0, 127) + uxNum(n.tuning, 0, -1200, 1200) / 100;
      if (!(length > 0) || !Number.isFinite(tick) || !Number.isFinite(tone)) continue;
      const at = toMs(tick), dur = toMs(tick + length) - at;
      if (at < 0 || at + dur > UX_MAX_MS) continue;
      const pitch = uxMap(n.pitch), vib = uxMap(n.vibrato);
      const exp = Object.create(null);
      for (const e of [...uxList(n.note_expressions), ...uxList(n.phoneme_expressions)].map(uxMap)) {
        const v = uxNum(e.value, NaN);
        if (typeof e.abbr !== "string" || !Number.isFinite(v)) continue;
        // By phoneme: [value of the first, of the second, ..]
        const i = uxNum(e.index, 0);
        if (Number.isInteger(i) && i >= 0 && i < 100) (exp[e.abbr] ??= [])[i] = v;
      }
      notes.push({
        at, dur, tick, endTick: tick + length, tone, lyric: uxText(n.lyric),
        points: uxList(pitch.data).slice(0, 2000).map(uxMap)
          .map((q) => ({ x: uxNum(q.x, NaN, -60000, 600000), y: uxNum(q.y, NaN, -1200, 1200) / 10, shape: uxText(q.shape) || "io" }))
          .filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y)).sort((a, b) => a.x - b.x),
        snapFirst: uxTrue(pitch.snap_first),
        vibrato: {
          length: uxNum(vib.length, 0, 0, 100), period: uxNum(vib.period, 175, 5, 5000), depth: uxNum(vib.depth, 0, 0, 1200),
          in: uxNum(vib.in, 0, 0, 100), out: uxNum(vib.out, 0, 0, 100), shift: uxNum(vib.shift, 0, -100, 100), drift: uxNum(vib.drift, 0, -100, 100), volume: uxNum(vib.vol_link, 0, -100, 100),
        },
        phonemes: uxList(n.phoneme_overrides).slice(0, 100).map(uxMap).map((o) => ({
          index: uxNum(o.index, 0), phoneme: uxText(o.phoneme) || undefined, offset: o.offset == null ? undefined : toMs(tick + uxNum(o.offset, 0)) - at, attack: uxNum(o.attack_time_delta, undefined), release: uxNum(o.release_time_delta, undefined), preutter: uxNum(o.preutter_delta, undefined), overlap: uxNum(o.overlap_delta, undefined),
        })),
        exp,
      });
    }
    notes.sort((a, b) => a.at - b.at);
    const curves = Object.create(null);
    for (const c of uxList(p.curves).map(uxMap)) {
      const ys = uxList(c.ys);
      if (typeof c.abbr !== "string") continue;
      curves[c.abbr] = uxList(c.xs).slice(0, ys.length)
        .map((x, k) => [toMs(start + uxNum(x, NaN)), uxNum(ys[k], NaN, -20000, 20000)])
        .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y)).sort((a, b) => a[0] - b[0]);
    }
    return { track: uxNum(p.track_no, 0, 0), name: uxText(p.name), notes, curves };
  });
  parts.sort((a, b) => (a.notes[0]?.at ?? 0) - (b.notes[0]?.at ?? 0));
  let durationMs = 0;
  for (const p of parts) for (const n of p.notes) durationMs = Math.max(durationMs, n.at + n.dur);
  return { name: uxText(doc.name), durationMs, tracks, parts };
}

// The last index whose value is <= t, or 0.
function uxFind(list, value, t) {
  let lo = 0, hi = list.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (value(list[m]) <= t) lo = m; else hi = m - 1;
  }
  return lo;
}

// A part's pitch line, ms -> MIDI number, as OpenUtau draws it: each time has a
// note's tone, and every note adds how far its own line lies from that.
export function uxPitch(part) {
  const notes = part.notes;
  if (!notes.length) return () => 60;
  const lines = notes.map((n, k) => {
    const prev = notes[k - 1], end = n.at + n.dur;
    const pts = n.points.map((p) => ({ x: n.at + p.x, y: n.tone + p.y, shape: p.shape }));
    if (!pts.length) pts.push({ x: n.at, y: n.tone, shape: "l" });
    if (n.snapFirst && n.points.length && prev && Math.abs(prev.endTick - n.tick) < 1) pts[0].y = prev.tone;
    if (pts[0].x > n.at) pts.unshift({ x: n.at, y: pts[0].y, shape: "l" });
    if (pts[pts.length - 1].x < end) pts.push({ x: end, y: pts[pts.length - 1].y, shape: "l" });
    return pts;
  });
  const drift = (k, t) => {
    const pts = lines[k];
    if (t < pts[0].x || t >= pts[pts.length - 1].x) return 0;
    const i = uxFind(pts, (p) => p.x, t);
    const a = pts[i], b = pts[i + 1];
    const u = b && b.x > a.x ? (t - a.x) / (b.x - a.x) : 0;
    if (a.shape === "sp" && b && notes[k].points.length > 2 && i > 0) {
      // A smooth line through the neighbouring points as well (Catmull-Rom).
      const p = pts[i - 1], q = pts[i + 2] ?? b, w = b.x - a.x;
      const m0 = b.x > p.x ? ((b.y - p.y) * w) / (b.x - p.x) : 0, m1 = q.x > a.x ? ((q.y - a.y) * w) / (q.x - a.x) : 0;
      const y = (((2 * a.y - 2 * b.y + m0 + m1) * u + (3 * b.y - 3 * a.y - 2 * m0 - m1)) * u + m0) * u + a.y;
      const prev = notes[k - 1];
      return y - (prev && t < prev.at + prev.dur ? prev.tone : notes[k].tone);
    }
    const s = a.shape === "l" ? u : a.shape === "i" ? 1 - Math.cos((u * Math.PI) / 2) : a.shape === "o" ? Math.sin((u * Math.PI) / 2) : (1 - Math.cos(u * Math.PI)) / 2;
    const prev = notes[k - 1];
    return a.y + ((b ?? a).y - a.y) * s - (prev && t < prev.at + prev.dur ? prev.tone : notes[k].tone);
  };
  const vibrato = (n, t) => {
    const v = n.vibrato, pos = (t - n.at) / n.dur, len = v.length / 100;
    if (!len || !v.depth || pos < 1 - len || pos > 1) return 0;
    let y = Math.sin(2 * Math.PI * ((t - n.at - n.dur * (1 - len)) / v.period + v.shift / 100)) * v.depth + (v.depth * v.drift) / 100;
    const fadeIn = (len * v.in) / 100, fadeOut = (len * v.out) / 100;
    if (fadeIn && pos < 1 - len + fadeIn) y *= (pos - 1 + len) / fadeIn;
    else if (fadeOut && pos > 1 - fadeOut) y *= (1 - pos) / fadeOut;
    return y / 100;
  };
  const pitd = part.curves.pitd ?? [];
  return (t) => {
    // Between two notes the pitch already belongs to the second.
    let k = uxFind(notes, (n) => n.at, t);
    if (t >= notes[k].at + notes[k].dur && k + 1 < notes.length) k++;
    let y = notes[k].tone + vibrato(notes[k], t);
    for (let j = Math.max(0, k - 2); j <= k + 2 && j < notes.length; j++) y += drift(j, t);
    if (pitd.length && t >= pitd[0][0] && t <= pitd[pitd.length - 1][0]) {
      const i = uxFind(pitd, (p) => p[0], t), a = pitd[i], b = pitd[i + 1] ?? a;
      y += (a[1] + (b[0] > a[0] ? ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]) : 0)) / 100;
    }
    return Math.min(108, Math.max(24, y));
  };
}

// One of a part's curves, ms -> value; `usual` where nothing is drawn.
export function uxCurve(part, key, usual) {
  const c = part.curves[key] ?? [];
  return (t) => {
    if (!c.length || t < c[0][0] || t > c[c.length - 1][0]) return usual;
    const i = uxFind(c, (p) => p[0], t), a = c[i], b = c[i + 1] ?? a;
    return a[1] + (b[0] > a[0] ? ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]) : 0);
  };
}

// How loud vibrato makes a part, ms -> factor; null when it does not.
export function uxTremble(part) {
  if (!part.notes.some((n) => n.vibrato.volume && n.vibrato.length)) return null;
  return (t) => {
    const n = part.notes[uxFind(part.notes, (q) => q.at, t)], v = n.vibrato, pos = (t - n.at) / n.dur, len = v.length / 100;
    if (!v.volume || !len || pos < 1 - len || pos > 1) return 1;
    const turn = v.shift / 100 + (v.volume < 0 ? 0.5 : 0);
    let less = (0.3 - Math.sin(2 * Math.PI * ((t - n.at - n.dur * (1 - len)) / v.period + turn)) / 2) * (Math.abs(v.volume) / 100);
    const fadeIn = (len * v.in) / 100, fadeOut = (len * v.out) / 100;
    if (fadeIn && pos < 1 - len + fadeIn) less *= (pos - 1 + len) / fadeIn;
    else if (fadeOut && pos > 1 - fadeOut) less *= (1 - pos) / fadeOut;
    return 1 - less;
  };
}
