import { uxYaml, uxList, uxMap, uxText } from './ustx.js';
// What a voicebank can say, read from its oto.ini: any alias style, any pitch.

// alias -> { file, offset, consonant, cutoff, preutterance, overlap }
export function bkOto(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const e = line.indexOf("=");
    if (e < 0) continue;
    const p = line.slice(e + 1).split(",");
    const n = (i) => Number.parseFloat(p[i]) || 0;
    const file = line.slice(0, e).trim();
    // An empty alias means the file name.
    const alias = p[0].trim() || file.replace(/\.[^.]+$/, "");
    if (!map.has(alias))
      map.set(alias, { file, offset: n(1), consonant: n(2), cutoff: n(3), preutterance: n(4), overlap: n(5) });
  }
  return map;
}

// prefix.map rows: note name, prefix, suffix.
function bkAffixes(text) {
  const rows = [];
  for (const line of (text ?? "").split(/\r?\n/)) {
    const p = line.split("\t");
    if (/^[A-G]#?-?\d$/.test(p[0]?.trim() ?? "")) rows.push([(p[1] ?? "").trim(), (p[2] ?? "").trim()]);
  }
  return rows;
}

const BK_STYLES = [
  // [style, language, aliases that only this style has]
  ["xsampa", "en", ["- h@", "@ t", "t@", "V -", "{ k-", "{ t", "E n", "D@", "- hE", "- st", "aI t", "I N"]],
  ["arpasing", "en", ["- hh", "ae t", "ih n", "s t", "ax n", "ah n", "- dh", "hh ae", "iy -", "k ae", "eh l", "ay t"]],
  ["kana", "ja", ["\u3042", "\u304b", "\u3093", "\u3057", "\u306e", "\u305f", "- \u3042", "- \u304b", "a \u304b", "a \u3093"]],
  ["romaji", "ja", ["ka", "shi", "tsu", "no", "ta", "ma", "ri", "- ka", "a ka", "a n"]],
];

// { style, language, affix: [prefix, suffix], name(alias) -> stored alias | null }
export function bkProfile(oto, prefixMap) {
  const affixes = [["", ""], ...bkAffixes(prefixMap)];
  // Banks recorded at several pitches also mark aliases by a plain suffix.
  const tails = new Map();
  for (const a of oto.keys()) {
    const m = /[ _]?[A-G]#?[2-5]$/.exec(a);
    if (m && m.index > 0) tails.set(m[0], (tails.get(m[0]) ?? 0) + 1);
  }
  for (const [t, n] of tails) if (n > 20) affixes.push(["", t]);
  let best = null;
  for (const [style, language, marks] of BK_STYLES)
    for (const [pre, suf] of affixes) {
      const hits = marks.filter((a) => oto.has(pre + a + suf)).length;
      if (hits >= 4 && (!best || hits / marks.length > best.score))
        best = { style, language, affix: [pre, suf], score: hits / marks.length };
    }
  if (!best) return null;
  const [pre, suf] = best.affix;
  const seen = new Map();
  best.name = (a) => {
    if (!seen.has(a)) seen.set(a, oto.has(pre + a + suf) ? pre + a + suf : oto.has(a) ? a : null);
    return seen.get(a);
  };
  return best;
}

// Which recordings sing a note: a bank may hold several pitches and voice
// colors. Rows of [color, prefix, suffix, lowest, highest note], from
// character.yaml, or from prefix.map where there is none.
export function bkColors(prefixMap, yaml) {
  const NOTE = { C: 0, "C#": 1, D: 2, "D#": 3, E: 4, F: 5, "F#": 6, G: 7, "G#": 8, A: 9, "A#": 10, B: 11 };
  const tone = (s) => { const m = /^([A-G]#?)(-?\d)$/.exec(s.trim()); return m ? NOTE[m[1]] + 12 * (Number(m[2]) + 1) : NaN; };
  const rows = [];
  try {
    for (const b of uxList(uxMap(yaml ? uxYaml(yaml) : null).subbanks).map(uxMap)) {
      const ranges = uxList(b.tone_ranges).filter((r) => typeof r === "string");
      for (const r of ranges.length ? ranges : ["C-1-B9"]) {
        const m = /^\s*([A-G]#?-?\d)(?:\s*-\s*([A-G]#?-?\d))?\s*$/.exec(r);
        if (m) rows.push([uxText(b.color), uxText(b.prefix), uxText(b.suffix), tone(m[1]), tone(m[2] ?? m[1])]);
      }
    }
  } catch { /* a bank without readable colors */ }
  if (!rows.some((r) => !r[0]))
    for (const line of (prefixMap ?? "").split(/\r?\n/)) {
      const p = line.split("\t"), t = tone(p[0] ?? "");
      if (Number.isFinite(t)) rows.push(["", (p[1] ?? "").trim(), (p[2] ?? "").trim(), t, t]);
    }
  return rows;
}

// Like a profile's name(), but for a note of a song: { tone, color, alt }.
export function bkChoose(oto, profile, rows) {
  if (!rows.length) return (a, n) => (n?.alt && profile.name(a + n.alt)) || profile.name(a);
  return (a, n) => {
    const tone = Math.round(n?.tone ?? 60);
    for (const color of new Set([n?.color ?? "", ""])) {
      const own = rows.filter((r) => r[0] === color);
      const far = (r) => Math.max(0, r[3] - tone, tone - r[4]);
      const row = own.sort((p, q) => far(p) - far(q))[0];
      if (!row) continue;
      // A color may lack the units that lead over from the vowel before.
      const bare = a.replace(/^[-*a-z] (?=[^\x00-\x7f])/, "");
      const forms = !color || bare === a ? [a] : [a, ...(/^[a-z] /.test(a) && /^[\u3042\u3044\u3046\u3048\u304a\u3093]/.test(bare) ? [`* ${bare}`] : []), bare];
      for (const s of n?.alt ? forms.flatMap((f) => [f + n.alt, f]) : forms) if (oto.has(row[1] + s + row[2])) return row[1] + s + row[2];
    }
    return profile.name(a);
  };
}

// Median voice pitch of some samples, as a MIDI number; null when unclear.
export function bkPitch(waves, rate = 44100) {
  const all = [];
  for (const x of waves) {
    const win = Math.round(rate * 0.04), lo = Math.floor(rate / 650), hi = Math.ceil(rate / 70);
    let peak = 0;
    for (let i = 0; i < x.length; i += 7) peak = Math.max(peak, Math.abs(x[i]));
    const hop = Math.max(Math.round(rate * 0.05), Math.floor((x.length - win - hi) / 40));
    for (let at = 0; at + win + hi < x.length; at += hop) {
      const c = (l) => {
        let ab = 0, aa = 1e-9, bb = 1e-9;
        for (let i = 0; i < win; i += 5) {
          const p = x[at + i], q = x[at + i + l];
          ab += p * q; aa += p * p; bb += q * q;
        }
        return Math.sqrt(aa / (win / 5)) < peak * 0.08 ? 0 : ab / Math.sqrt(aa * bb);
      };
      const v = new Float32Array(hi + 1);
      let top = 0;
      for (let l = lo; l <= hi; l++) top = Math.max(top, (v[l] = c(l)));
      if (top < 0.85) continue;
      // The first peak about as high as the best one: not an octave below.
      for (let l = lo + 1; l < hi; l++)
        if (v[l] > top * 0.93 && v[l] >= v[l - 1] && v[l] >= v[l + 1]) { all.push(rate / l); break; }
    }
  }
  if (all.length < 8) return null;
  all.sort((a, b) => a - b);
  return 69 + 12 * Math.log2(all[all.length >> 1] / 440);
}
