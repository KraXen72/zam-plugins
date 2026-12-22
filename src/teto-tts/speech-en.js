import { xsUnits } from './xsampa.js';
// English speech planner for the TETO-English CVVC bank.
// text -> words -> phones -> syllables -> phone timing -> bank units -> notes.
// An UTAU note starts where its unit's preutterance ends: the vowel onset for a
// "CV" unit, the end of the vowel for a "V C" one. So once every phone has a
// start time, each unit is simply placed on the phone it leads into.

const EN_VOWEL = {
  AA: "A", AE: "{", AH: "V", AO: "O", AW: "aU", AY: "aI", EH: "E", ER: "3",
  EY: "eI", IH: "I", IY: "i", OW: "oU", OY: "OI", UH: "U", UW: "u",
};
const EN_CONS = {
  B: "b", CH: "tS", D: "d", DH: "D", F: "f", G: "g", HH: "h", JH: "dZ", K: "k",
  L: "l", M: "m", N: "n", NG: "N", P: "p", R: "r", S: "s", SH: "S", T: "t",
  TH: "T", V: "v", W: "w", Y: "j", Z: "z", ZH: "Z",
};
const EN_TUNE = {
  // vowel ms: [stressed, unstressed]
  vowel: {
    "@": [90, 62], V: [125, 80], I: [115, 80], U: [115, 80], E: [130, 90],
    "{": [160, 110], A: [160, 110], O: [165, 110], i: [150, 95], u: [150, 95],
    "3": [160, 100], eI: [175, 125], aI: [190, 135], aU: [195, 140],
    oU: [175, 120], OI: [200, 150],
  },
  cons: {
    p: 85, t: 80, k: 85, b: 70, d: 65, g: 70, tS: 110, dZ: 85, f: 100, T: 95,
    s: 110, S: 115, h: 70, v: 65, D: 55, z: 85, Z: 80, m: 75, n: 70, N: 75,
    l: 70, r: 75, w: 75, j: 70,
  },
  rate: 1.2,
  elide: false,
  // Choose recordings the way OpenUtau does (xsampa.js).
  openutau: true,
  release: 0.5,
  // "truck", "cream": the r after p, t, k starts as breath, ms. The bank's
  // takes start the voice at once, which makes "drug" of it.
  clusterAsp: 45,
  // English says "tr" nearly as "chr".
  chr: true,
  // Silence before a final p, t, k lets go, ms: the bank has next to none, and
  // then a k is heard as a hiss or a g.
  closure: 45,
  openCoda: ["m", "n", "N"],
  // Breath after p, t, k before the voice starts, ms: [stressed, word-initial].
  aspMs: [60, 30],
  // Vowels run longer before b, d, g, v, z...
  preLenisScale: 1.15,
  // Pitch after p, t, k starts high and after b, d, g low, semitones.
  microSt: [0.9, -1.1],
  consScale: 1,
  // The first sound of a content word.
  wordScale: 1.25,
  // How far the last syllable dies away, dB; with consonants after it.
  closeDb: 7,
  afterS: 0.7,
  clusterScale: 1.1,
  finalVowelScale: 1.45,
  finalMaxMs: 330,
  finalConsScale: 1.25,
  preFortisScale: 0.85,
  weakScale: 1.05,
  accentScale: 1.1,
  endMs: 110,
  commaMs: 190,
  sentenceMs: 380,
  baseSt: 61.4,
  declineSt: 3,
  accentSt: 2.8,
  fallSt: 2.6,
  continueSt: 1,
  riseSt: 4.5,
  minSt: 56,
  maxSt: 67,
};
const EN_STOP = new Set(["p", "t", "k", "b", "d", "g", "tS", "dZ"]);
const EN_LENIS = new Set(["b", "d", "g", "dZ", "v", "z"]);
const EN_VOICELESS = new Set(["p", "t", "k", "f", "T", "s", "S", "tS", "h"]);
const EN_ONSETS = new Set(
  ("pl pr bl br tr tw dr dw kl kr kw gl gr gw fl fr Tr Tw Sr sl sw sp st sk sm " +
    "sn spr str skr spl skl stw skw pj bj kj gj fj vj mj hj").split(" "),
);
// Function words lose their stress, and most of them their full vowel.
const EN_WEAK = {
  a: "AH0", an: "AH0 N", the: "DH AH0", and: "AH0 N D", of: "AH0 V",
  to: "T UH0", for: "F ER0", from: "F R AH0 M", as: "AH0 Z", at: "AH0 T",
  was: "W AH0 Z", but: "B AH0 T", that: "DH AE0 T", than: "DH AH0 N",
  them: "DH AH0 M", can: "K AH0 N", are: "", is: "", am: "", be: "", been: "",
  in: "", on: "", it: "", its: "", "it's": "", i: "", "i'm": "", you: "",
  your: "", he: "", she: "", we: "", they: "", his: "", her: "", him: "",
  my: "", me: "", us: "", our: "", with: "", or: "", if: "", so: "", have: "",
  has: "", had: "", do: "", does: "", will: "", would: "", could: "",
  should: "", were: "", their: "", there: "", by: "", into: "", just: "",
};
const EN_LETTER = {
  A: "EY1", B: "B IY1", C: "S IY1", D: "D IY1", E: "IY1", F: "EH1 F",
  G: "JH IY1", H: "EY1 CH", I: "AY1", J: "JH EY1", K: "K EY1", L: "EH1 L",
  M: "EH1 M", N: "EH1 N", O: "OW1", P: "P IY1", Q: "K Y UW1", R: "AA1 R",
  S: "EH1 S", T: "T IY1", U: "Y UW1", V: "V IY1", W: "D AH1 B AH0 L Y UW0",
  X: "EH1 K S", Y: "W AY1", Z: "Z IY1",
};
const EN_SAY = {
  teto: "T EH1 T OW0", kasane: "K AA0 S AA1 N EY0", miku: "M IY1 K UW0",
  hatsune: "HH AA0 T S UW1 N EY0", utau: "UW1 T AA0 UW0",
  lol: "L AA1 L", lmao: "L AH0 M AW1", omg: "OW2 EH2 M JH IY1",
  btw: "B AY1 DH AH0 W EY1", idk: "AY2 D OW2 N T N OW1",
  tbh: "T IY2 B IY2 EY1 CH", imo: "AY2 EH2 M OW1", ngl: "EH2 N JH IY2 EH1 L",
  brb: "B IY2 AA2 R B IY1", wtf: "D AH2 B AH0 L Y UW0 T IY2 EH1 F",
  pls: "P L IY1 Z", plz: "P L IY1 Z", thx: "TH AE1 NG K S",
  update: "AH1 P D EY2 T", updates: "AH1 P D EY2 T S",
  matrix: "M EY1 T R IH0 K S", emoji: "IH0 M OW1 JH IY0",
};

const EN_ONES = ("zero one two three four five six seven eight nine ten eleven " +
  "twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen").split(" ");
const EN_TENS = "x x twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function enNumber(n) {
  if (n < 20) return EN_ONES[n];
  if (n < 100) return EN_TENS[Math.floor(n / 10)] + (n % 10 ? " " + EN_ONES[n % 10] : "");
  if (n < 1000)
    return EN_ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " and " + enNumber(n % 100) : "");
  for (const [size, name] of [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]])
    if (n >= size)
      return enNumber(Math.floor(n / size)) + " " + name + (n % size ? " " + enNumber(n % size) : "");
  return "";
}
const enDigits = (s) => [...s].map((c) => EN_ONES[Number(c)]).join(" ");
function enInteger(s) {
  if (s.length > 12 || (s.length > 1 && s[0] === "0")) return enDigits(s);
  const n = Number(s);
  if (s.length === 4 && n >= 1100 && n < 2100 && !(n >= 2000 && n < 2010)) {
    const lo = n % 100;
    return enNumber(Math.floor(n / 100)) + " " +
      (lo === 0 ? "hundred" : lo < 10 ? "oh " + EN_ONES[lo] : enNumber(lo));
  }
  return enNumber(n);
}
const EN_ORDINAL = {
  one: "first", two: "second", three: "third", five: "fifth", eight: "eighth",
  nine: "ninth", twelve: "twelfth",
};
function enOrdinal(s) {
  const w = enNumber(Number(s)).split(" ");
  const l = w.pop();
  w.push(EN_ORDINAL[l] ?? (l.endsWith("y") ? l.slice(0, -1) + "ieth" : l + "th"));
  return w.join(" ");
}
function enNormalize(text) {
  return text
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/https?:\/\/(?:www\.)?([^\s/?#]+)\S*/gi, (_, h) => " " + h.replace(/\./g, " dot ") + " ")
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/\$\s?(\d+)(?:\.(\d\d))?/g, (_, d, c) =>
      `${d} dollar${d === "1" ? "" : "s"}${c && c !== "00" ? ` ${Number(c)}` : ""}`)
    .replace(/\b(\d{1,2}):(\d\d)\b/g, (_, h, m) =>
      ` ${enNumber(Number(h))} ${m === "00" ? "o'clock" : m[0] === "0" ? "oh " + EN_ONES[m[1]] : enNumber(Number(m))} `)
    .replace(/\b(\d{1,9})(?:st|nd|rd|th)\b/gi, (_, d) => ` ${enOrdinal(d)} `)
    .replace(/(\d+)\.(\d+)/g, (_, a, b) => ` ${enInteger(a)} point ${enDigits(b)} `)
    .replace(/(^|\s)-(?=\d)/g, "$1minus ")
    .replace(/\d+/g, (d) => ` ${enInteger(d)} `)
    .replace(/%/g, " percent ")
    .replace(/&/g, " and ")
    .replace(/\+/g, " plus ")
    .replace(/=/g, " equals ")
    .replace(/@/g, " at ")
    .replace(/\be\.g\./gi, "for example")
    .replace(/\bi\.e\./gi, "that is")
    .replace(/\betc\b\.?/gi, "et cetera")
    .replace(/\bvs\b\.?/gi, "versus")
    .replace(/\b(Mr|Mrs|Dr)\./g, "$1");
}

// A clause is { words: [{text, phones, weak}], end: "fall" | "rise" | "continue" }.
function enClauses(text, lookup, skipped) {
  const out = [];
  let words = [];
  const close = (end, pause) => {
    if (words.length) out.push({ words, end, pause });
    else if (out.length && pause > out[out.length - 1].pause) {
      out[out.length - 1].pause = pause;
      if (end !== "continue") out[out.length - 1].end = end;
    }
    words = [];
  };
  const re = /([\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)*)|([.!?\u2026]+|\n+)|([,;:()\u2014]|\s[-\u2013]+\s)|([^\s\p{L}\p{M}])/gu;
  for (const m of enNormalize(text).matchAll(re)) {
    if (m[1]) {
      const raw = m[1];
      const key = raw.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      const single = key.length === 1 && key !== "a" && key !== "i";
      const weakForm = EN_WEAK[key];
      let phones = null;
      if (single && EN_LETTER[key.toUpperCase()]) phones = EN_LETTER[key.toUpperCase()].split(" ");
      else if (weakForm) phones = weakForm.split(" ");
      else if (EN_SAY[key]) phones = EN_SAY[key].split(" ");
      else phones = lookup(key);
      if (!phones && /^[a-z]+$/.test(key))
        phones = [...key].flatMap((c) => EN_LETTER[c.toUpperCase()].split(" "));
      if (phones) words.push({ text: key, phones, weak: weakForm !== undefined });
      else skipped.push(raw);
    } else if (m[2]) close(/\?/.test(m[2]) ? "rise" : "fall", EN_TUNE.sentenceMs);
    else if (m[3]) close("continue", EN_TUNE.commaMs);
  }
  close("fall", 0);
  return out;
}

// Phones of one clause: { p, v, stress, weak, word, first, last }.
export function enPhones(clause) {
  const out = [];
  clause.words.forEach((w, wi) => {
    const before = out.length;
    const next = clause.words[wi + 1]?.phones[0];
    let phones = w.phones;
    // "thee update", and "an' then": the d of "and" goes before a consonant.
    if (w.text === "the" && next && /\d$/.test(next)) phones = ["DH", "IY0"];
    if (w.text === "and" && next && !/\d$/.test(next)) phones = ["AH0", "N"];
    if (EN_TUNE.elide && !w.text.endsWith("ed") && next && !/\d$|^(HH|Y|W|R)$/.test(next) && /^(S T|N D|F T)$/.test(phones.slice(-2).join(" ")))
      phones = phones.slice(0, -1);
    for (const arpa of phones) {
      const stress = /\d$/.test(arpa) ? Number(arpa.slice(-1)) : null;
      const base = arpa.replace(/\d$/, "");
      if (EN_VOWEL[base]) {
        const p = base === "AH" && (stress === 0 || w.weak) ? "@" : EN_VOWEL[base];
        out.push({ p, v: true, stress: w.weak ? 0 : stress, weak: w.weak, word: wi });
      } else if (EN_CONS[base]) out.push({ p: EN_CONS[base], v: false, word: wi, weak: w.weak });
    }
    if (out.length > before) {
      out[before].first = true;
      out[out.length - 1].last = true;
    }
  });
  // "battery": an r links "er" to a following vowel.
  for (let i = out.length - 1; i > 0; i--)
    if (out[i].v && out[i - 1].p === "3")
      out.splice(i, 0, { p: "r", v: false, word: out[i].word, weak: out[i].weak });
  // Doubled consonants across a word boundary are one longer consonant.
  for (let i = out.length - 1; i > 0; i--)
    if (!out[i].v && out[i].p === out[i - 1].p) {
      out[i].long = true;
      out.splice(i - 1, 1);
    }
  return out;
}

// Where the onset of the next syllable starts inside a consonant run.
function enSplit(run) {
  if (!run.length) return 0;
  const boundary = run.findIndex((c) => c.first);
  if (boundary >= 0) return boundary;
  // "jumped again": splitting two stops leaves a hole between them. Other
  // clusters read better with their last consonant on the next word.
  const [c1, c2] = run.slice(-2);
  if (c2?.last && EN_STOP.has(c1.p) && EN_STOP.has(c2.p)) return run.length;
  for (let i = 0; i < run.length; i++) {
    const on = run.slice(i).map((c) => c.p).join("");
    if (run.length - i === 1) return run[i].p === "N" ? run.length : i;
    if (EN_ONSETS.has(on)) return i;
  }
  return run.length;
}

// ARPAsing names a unit by the two sounds it joins, "- hh", "hh ax", "l ow",
// "ow -", and its preutterance is where the second one starts.
const EN_ARPA = {
  "@": ["ax", "ah"], V: ["ah", "ax"], I: ["ih"], U: ["uh", "uw"], E: ["eh"], "{": ["ae"], A: ["aa", "ao"],
  O: ["ao", "aa"], i: ["iy"], u: ["uw"], "3": ["er"], eI: ["ey"], aI: ["ay"], aU: ["aw"], oU: ["ow"], OI: ["oy"],
  D: ["dh"], T: ["th"], S: ["sh"], Z: ["zh"], tS: ["ch"], dZ: ["jh"], N: ["ng"], j: ["y"], h: ["hh"],
};
function enArpasing(ph, has, put, breath, end, tail) {
  const names = (p) => (p ? EN_ARPA[p.p] ?? [p.p] : ["-"]);
  for (let i = 0; i <= ph.length; i++) {
    const a = ph[i - 1], b = ph[i];
    const pairs = names(a).flatMap((x) => names(b).map((y) => `${x} ${y}`));
    const alias = [...pairs, ...(b ? names(b).flatMap((y) => [`- ${y}`, y]) : [])].find(has);
    if (alias) put(alias, b ? b.t : end, b ? b.d : tail, undefined, a && b?.v && !a.v ? breath(a, b) : 0);
  }
}

// The bank's units for phones that already have their times (`t`, `d`, ms):
// [{ alias, at, dur, reach, asp }]. `end` is where the last phone ends.
export function enUnits(ph, { has, style, rate, end: speechEnd, held }) {
  const T = EN_TUNE;
  const notes = [];
  // `reach`: how long before `at` the unit's consonants should already sound.
  const put = (alias, at, dur, reach, asp, more) => notes.push({ alias, at, dur, reach, asp, ...more });
  // The bank's p, t, k have a Japanese-length release, which English ears take
  // for b, d, g.
  // Not in songs: there a breath stands out, and OpenUtau adds none.
  const breath = (c, v) => {
    if (held) return 0;
    if (c.p !== "p" && c.p !== "t" && c.p !== "k") return 0;
    const before = ph[ph.indexOf(c) - 1];
    if (before?.p === "s" && before.word === c.word) return 0;
    if (v.stress && !v.weak) return T.aspMs[0];
    return before?.word !== c.word ? T.aspMs[1] : 0;
  };
  const cv = (c, v) => {
    if (has(c + v)) return c + v;
    if (v === "V" && has(c + "@")) return c + "@";
    return v;
  };
  const spread = (cs) => cs.reduce((s, c) => s + c.d, 0);
  // Onset consonants `on` leading into vowel `v`; `prev` is the vowel before.
  const onset = (on, v, prev, start) => {
    const names = on.map((c) => c.p);
    if (!on.length) {
      put(prev ? `${prev} ${v.p}` : start ? `- ${v.p}` : v.p, v.t, v.d);
      return;
    }
    if (names.length === 1) {
      const c = names[0];
      if (start) put(has(`- ${c}${v.p}`) ? `- ${c}${v.p}` : cv(c, v.p), v.t, v.d, undefined, breath(on[0], v));
      else if (c === "h" && prev && has(`${prev} h${v.p}`)) put(`${prev} h${v.p}`, v.t, v.d);
      else {
        if (prev && has(`${prev} ${c}`)) put(`${prev} ${c}`, on[0].t, on[0].d);
        put(cv(c, v.p), v.t, v.d, prev ? undefined : on[0].d, breath(on[0], v));
      }
      return;
    }
    // "Cju" is recorded whole.
    const lastC = names[names.length - 1];
    if (lastC === "j" && v.p === "u" && names.length === 2 && has(`${names[0]}ju`)) {
      if (start && has(`- ${names[0]}ju`)) put(`- ${names[0]}ju`, v.t, v.d);
      else {
        if (prev && has(`${prev} ${names[0]}`)) put(`${prev} ${names[0]}`, on[0].t, spread(on));
        put(`${names[0]}ju`, v.t, v.d);
      }
      return;
    }
    const cl = names.join("");
    if (prev && has(`${prev} ${names[0]}`)) put(`${prev} ${names[0]}`, on[0].t, on[0].d);
    const unit = start && has(`- ${cl}`) ? `- ${cl}` : has(cl) ? cl : null;
    if (unit) put(unit, on[on.length - 1].t, on[on.length - 1].d, prev ? undefined : spread(on.slice(0, -1)));
    else
      for (const c of on.slice(prev ? 1 : 0, -1)) if (has(c.p)) put(c.p, c.t, c.d);
    put(cv(lastC, v.p), v.t, v.d);
  };
  // Coda consonants after vowel `v`; `final` closes the clause.
  const coda = (cs, v, final) => {
    const n = cs.map((c) => c.p);
    const tail = final ? T.endMs * rate : 0;
    if (n.length === 1) {
      // The "-" takes fade out: right for a clause end, or to release a stop.
      const open = `${v.p} ${n[0]}`;
      const a = !final && EN_TUNE.openCoda.includes(n[0]) && has(open) ? open : `${open}-`;
      put(has(a) ? a : open, cs[0].t, cs[0].d + tail);
      return;
    }
    put(has(`${v.p} ${n[0]}`) ? `${v.p} ${n[0]}` : `${v.p} ${n[0]}-`, cs[0].t, cs[0].d);
    const rest = n.slice(1).join("");
    if (has(`${n[0]} ${rest}-`)) {
      put(`${n[0]} ${rest}-`, cs[1].t, spread(cs.slice(1)) + tail);
      return;
    }
    for (let i = 1; i < cs.length; i++) {
      const a = [`${n[i - 1]} ${n[i]}-`, `${n[i - 1]} ${n[i]}`, n[i]].find(has);
      if (a) put(a, cs[i].t, cs[i].d + (i === cs.length - 1 ? tail : 0));
    }
  };

  let i = 0;
  let prev = null;
  if (style === "arpasing") {
    enArpasing(ph, has, put, breath, speechEnd, T.endMs * rate);
    i = ph.length;
  } else if (EN_TUNE.openutau) {
    const units = xsUnits(ph, has, held);
    let done = -1; // the last phone already heard
    units.forEach((u, k) => {
      const p = ph[u.to];
      let at = p ? p.t : speechEnd;
      // "V k" then "k": the second is the release of the first.
      if (k && units[k - 1].to === u.to && !u.base) {
        if (!T.release) return;
        at += p.d * T.release;
      }
      const from = ph[done + 1];
      const c = ph[u.to - 1];
      const onset = !held && /^(?:- )?([ptk])r$/.exec(u.alias);
      const from2 = !held && u.base && k && /^(?:- )?[ptk]r$/.test(units[k - 1].alias) && T.clusterAsp;
      if (onset && T.chr && /tr$/.test(u.alias) && (has("- tS") || has("tS")))
        return put(has("- tS") ? "- tS" : "tS", at, p.d), (done = Math.max(done, u.to));
      // "guests", "desks": the bank slurs the stop between the hisses.
      const split = !held && /^([sfnlm]) ([ptk])s-$/.exec(u.alias);
      if (split && p && ph[u.to + 1] && has(`${split[1]} ${split[2]}-`) && has(`${split[2]} s-`)) {
        const s = ph[u.to + 1], end = u.to + 1 >= ph.length - 1;
        put(`${split[1]} ${split[2]}-`, at, p.d);
        put(`${split[2]} s-`, s.t, s.d + (end ? T.endMs * rate : 0));
        done = Math.max(done, u.to + 1);
        return;
      }
      const more = held ? { base: !!u.base } : from2 ? { asp: T.clusterAsp, breathy: true } : onset && T.clusterAsp ? { burst: true } : !held && T.closure && /^[^- ]\S? [ptk]-$/.test(u.alias) ? { closure: T.closure } : undefined;
      const lead = u.base && u.to - done > 1 && done >= 0 && from ? at - from.t : undefined;
      put(u.alias, at, (p ? p.d : 0) + (u.to >= ph.length - 1 && !p?.v ? T.endMs * rate : 0), lead,
        u.base && c && !c.v ? breath(c, p) : undefined, more);
      done = Math.max(done, u.to);
    });
    i = ph.length;
  }
  while (i < ph.length) {
    const run = [];
    while (i < ph.length && !ph[i].v) run.push(ph[i++]);
    const v = ph[i];
    if (!v) {
      if (run.length) coda(run, prev, true);
      else put(`${prev.p} -`, speechEnd, T.endMs * rate);
      break;
    }
    if (!prev) onset(run, v, null, true);
    else {
      let k = enSplit(run);
      // "back in" links as "ba-kin".
      if (k === run.length && run.length && !(run.length > 1 && EN_STOP.has(run[k - 2].p) && EN_STOP.has(run[k - 1].p)) && run[k - 1].p !== "N" && run[k - 1].p !== "r") k--;
      const cs = run.slice(0, k);
      const on = run.slice(k);
      if (cs.length) coda(cs, prev, false);
      if (cs.length && !on.length) put(v.p, v.t, v.d);
      else onset(on, v, cs.length ? null : prev.p, false);
    }
    prev = v;
    i++;
    if (i === ph.length) put(`${v.p} -`, speechEnd, T.endMs * rate);
  }
  return notes;
}

// How strongly the natural reading stresses each syllable: its peak above the
// line through the whole clause, in semitones. Returns a weight (0 to 1.3) per
// stressed syllable, and the strongest one, on which the final fall starts.
function enStress(ph, vowels, content, prosody) {
  if (content.length < 2) return null;
  const src = prosody.phones;
  const pts = vowels.map((j) => {
    const p = src[j], v = [0.2, 0.4, 0.6, 0.8].map((q) => prosody.melody(p.from + p.ms * q));
    return { j, x: p.from + p.ms / 2, y: Math.max(...v) };
  });
  const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length, my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  const vx = pts.reduce((a, p) => a + (p.x - mx) ** 2, 0) || 1;
  const k = pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / vx;
  const e = new Map(pts.map((p) => [p.j, p.y - my - k * (p.x - mx)]));
  const weight = new Map();
  // A weak word joins in only when the reading really leans on it.
  for (const j of vowels) {
    const w = 0.55 + 0.22 * e.get(j);
    if (content.includes(j)) weight.set(j, Math.min(1.3, Math.max(0.15, w)));
    else if (ph[j].weak && e.get(j) > 2) weight.set(j, Math.min(1, w));
  }
  const top = [...weight.keys()].reduce((a, j) => (weight.get(j) >= weight.get(a) - 0.05 ? j : a));
  weight.set(top, Math.max(1, weight.get(top)));
  return { weight, nucleus: top };
}

function enClauseNotes(clause, has, t0, rate, style) {
  const T = EN_TUNE;
  const ph = enPhones(clause);
  const vowels = ph.flatMap((p, i) => (p.v ? [i] : []));
  if (!vowels.length) return { notes: [], end: t0 };
  const lastV = vowels[vowels.length - 1];
  const content = vowels.filter((i) => !ph[i].weak && ph[i].stress === 1);
  const stress = clause.prosody ? enStress(ph, vowels, content, clause.prosody) : null;
  const nucleus = stress ? stress.nucleus : content.length ? content[content.length - 1] : -1;

  // 1. Durations.
  ph.forEach((p, i) => {
    const next = ph[i + 1];
    let d;
    if (p.v) {
      d = T.vowel[p.p][p.stress ? 0 : 1];
      if (p.weak) d *= T.weakScale;
      if (i === nucleus) d *= T.accentScale;
      if (next && !next.v && EN_VOICELESS.has(next.p)) d *= T.preFortisScale;
      if (next && EN_LENIS.has(next.p) && next.word === p.word && p.stress && !p.weak) d *= T.preLenisScale;
      if (i === lastV) d *= T.finalVowelScale;
    } else {
      d = T.cons[p.p] * T.consScale;
      if ((next && !next.v) || (i > 0 && !ph[i - 1].v)) d *= T.clusterScale;
      if (p.long) d *= 1.35;
      if (p.first && !p.weak && i) d *= T.wordScale;
      // "st" closes for a shorter time than a "t" of its own.
      if (/^[ptk]$/.test(p.p) && ph[i - 1]?.p === "s" && ph[i - 1].word === p.word) d *= T.afterS;
      if (i > lastV) d *= T.finalConsScale;
    }
    p.d = d * rate;
    if (i === lastV) p.d = Math.min(p.d, (T.finalMaxMs * rate) / T.rate);
  });
  let t = t0 + (ph[0].v ? 30 : ph[0].d);
  // The first consonant sounds before t0's downbeat, inside the lead-in.
  ph.forEach((p, i) => {
    if (i === 0 && !p.v) {
      p.t = t0;
      return;
    }
    p.t = t;
    t += p.d;
  });
  const speechEnd = t;

  const notes = enUnits(ph, { has, style, rate, end: speechEnd });

  // 2. One continuous pitch curve for the clause.
  const span = Math.max(1, speechEnd - t0);
  const bumps = (stress ? [...stress.weight.keys()] : content).map((j) => ({
    at: ph[j].t + ph[j].d * 0.45,
    st: T.accentSt * (stress ? stress.weight.get(j) : j === nucleus ? 1 : 0.6),
    w: 170 * rate,
  }));
  const micro = vowels.flatMap((j) => {
    const c = ph[j - 1];
    if (!c || c.v || !ph[j].stress) return [];
    const up = EN_VOICELESS.has(c.p) && ph[j - 2]?.p !== "s";
    return up || /^([bdg]|dZ)$/.test(c.p) ? [{ at: ph[j].t, st: T.microSt[up ? 0 : 1] }] : [];
  });
  const tailAt = ph[nucleus >= 0 ? nucleus : lastV].t + ph[nucleus >= 0 ? nucleus : lastV].d * 0.5;
  const tailLen = Math.max(120, speechEnd - tailAt);
  const move = clause.end === "rise" ? T.riseSt : clause.end === "continue" ? T.continueSt : -T.fallSt;
  const curve = (x) => {
    let st = T.baseSt - T.declineSt * Math.min(1, Math.max(0, (x - t0) / span) ) * Math.min(1, span / 1500);
    for (const b of bumps) {
      const z = (x - b.at) / b.w;
      if (Math.abs(z) < 1) st += (b.st * (1 + Math.cos(Math.PI * z))) / 2;
    }
    for (const m of micro) {
      const z = x - m.at;
      if (z > -60 && z < 100) st += m.st * (z < 0 ? 1 + z / 60 : 1 - z / 100);
    }
    const q = Math.min(1, Math.max(0, (x - tailAt) / tailLen));
    st += move * q * q * (3 - 2 * q);
    // slow drift, so nothing is ever held dead level
    st += 0.12 * Math.sin(x / 91) + 0.08 * Math.sin(x / 37 + 1);
    return Math.min(T.maxSt, Math.max(T.minSt, st));
  };
  // Speech dies away over its last syllable. The bank's endings do not: they
  // hold, then let out a breath.
  const close = { from: ph[lastV].t + ph[lastV].d * 0.3, end: speechEnd, tail: lastV === ph.length - 1 ? 75 : 130, db: lastV === ph.length - 1 ? 10 : T.closeDb };
  return { close, notes: notes.map((n) => ({ ...n, curve })), end: speechEnd + T.endMs * rate };
}

// The consonant whose noise a unit carries ("I s-" -> s, "l pt-" -> t).
function enNoise(alias) {
  const m = /(tS|dZ|[a-zA-Z])-?$/.exec(alias.replace(/^- /, "").replace(EN_TAIL, ""));
  return m ? m[1] : "";
}
const EN_TAIL = /(aI|aU|eI|oU|OI|ju|[@3AEIOUVaeiou{])$/;

// Does this unit begin with the voice on?
const enVoiced = (alias) => !/^(- )?(p|t|k|f|T|s|S|tS|h|th|sh|ch|hh)(?=$|[ -]|[^a-z]|[aeiou])/.test(alias);

// English for a bank that only knows Japanese: the words in katakana, the way a
// Japanese speaker would read them.
const EN_KANA_ROWS = {
  "": "ア イ ウ エ オ", k: "カ キ ク ケ コ", g: "ガ ギ グ ゲ ゴ", s: "サ シ ス セ ソ", T: "サ シ ス セ ソ",
  z: "ザ ジ ズ ゼ ゾ", D: "ザ ジ ズ ゼ ゾ", t: "タ ティ トゥ テ ト", d: "ダ ディ ドゥ デ ド", n: "ナ ニ ヌ ネ ノ",
  h: "ハ ヒ フ ヘ ホ", f: "ファ フィ フ フェ フォ", b: "バ ビ ブ ベ ボ", v: "バ ビ ブ ベ ボ", p: "パ ピ プ ペ ポ",
  m: "マ ミ ム メ モ", j: "ヤ イ ユ イェ ヨ", r: "ラ リ ル レ ロ", l: "ラ リ ル レ ロ", w: "ワ ウィ ウ ウェ ウォ",
  S: "シャ シ シュ シェ ショ", tS: "チャ チ チュ チェ チョ", dZ: "ジャ ジ ジュ ジェ ジョ", Z: "ジャ ジ ジュ ジェ ジョ",
  N: "ンガ ンギ ング ンゲ ンゴ",
};
// vowel -> [row column, what follows]
const EN_KANA_VOWEL = {
  "@": [0, ""], V: [0, ""], "{": [0, ""], A: [0, ""], I: [1, ""], i: [1, "ー"], U: [2, ""], u: [2, "ー"], E: [3, ""],
  O: [4, "ー"], "3": [0, "ー"], eI: [3, "イ"], aI: [0, "イ"], aU: [0, "ウ"], oU: [4, "ー"], OI: [4, "イ"],
};
const EN_KANA_TAIL = { t: "ト", d: "ド", n: "ン", N: "ング", tS: "チ", dZ: "ジ", S: "シュ", Z: "ジュ" };
export function enToKana(text, lookup, skipped = []) {
  let out = "";
  for (const clause of enClauses(text, lookup, skipped)) {
    const ph = enPhones(clause);
    for (let i = 0; i < ph.length; i++) {
      if (ph[i].first && /^teto$/i.test(clause.words[ph[i].word].text)) {
        out += "\u30c6\u30c8";
        while (ph[i + 1] && !ph[i + 1].first) i++;
        continue;
      }
      const p = ph[i], next = ph[i + 1], before = ph[i - 1];
      if (p.v) {
        const [col, tail] = EN_KANA_VOWEL[p.p];
        out += EN_KANA_ROWS[""].split(" ")[col] + tail;
        continue;
      }
      // "r" after a vowel only lengthens it.
      if (p.p === "r" && before?.v && !next?.v) { if (!out.endsWith("ー")) out += "ー"; continue; }
      const link = next?.v && !next.first ? next : null;
      if (link) {
        const [col, tail] = EN_KANA_VOWEL[link.p];
        out += EN_KANA_ROWS[p.p].split(" ")[col] + tail;
        i++;
      } else if (next?.p === "j" && ph[i + 2]?.v && EN_KANA_ROWS[p.p].split(" ")[1].length === 1) {
        out += EN_KANA_ROWS[p.p].split(" ")[1] + (EN_KANA_VOWEL[ph[i + 2].p][0] === 2 ? "ュー" : "ャ");
        i += 2;
      } else {
        // A short vowel before a final stop closes it hard: "cat", "stop".
        if (/^([ptkdg]|tS|dZ)$/.test(p.p) && before?.v && before.p.length === 1 && !"iu3O@".includes(before.p) && (!next || next.first)) out += "ッ";
        out += EN_KANA_TAIL[p.p] ?? (p.p === "m" && next && /^[pb]$/.test(next.p) ? "ン" : EN_KANA_ROWS[p.p].split(" ")[2]);
      }
    }
    out += clause.end === "rise" ? "？" : clause.end === "continue" ? "、" : "。";
  }
  return out;
}

// Speaks some clauses from time `t` on: { notes, f0, end }.
// A unit as a note of a plan, with what the engine wants to know about it.
export function enNote(n, part) {
  return {
    part, alias: n.alias, start_time: n.at, duration: n.dur, reach: n.reach, asp: n.asp, breathy: n.breathy, burst: n.burst, closure: n.closure, base: n.base,
    head: /^(tS|dZ|[a-zA-Z])/.exec(n.alias)?.[1], cons: enNoise(n.alias),
  };
}

function enPlanClauses(clauses, t, prosody, { tempo, style, has }) {
  const notes = [];
  const curves = [];
  const closes = []; // how each clause ends
  for (const [i, clause] of clauses.entries()) {
    clause.prosody = prosody?.[i];
    let pause = clause.pause;
    if (clause.prosody && clause.end === "continue") pause = Math.min(280, Math.max(60, clause.prosody.pause - 60));
    const r = enClauseNotes(clause, has, t, EN_TUNE.rate / tempo, style);
    const part = curves.length; // this clause's index in `curves`
    for (const n of r.notes) notes.push(enNote(n, part));
    if (r.notes.length) closes.push(r.close);
    if (r.notes.length) curves.push({ until: r.end, at: r.notes[0].curve });
    t = r.end + pause / tempo;
    if (notes.length > 1500) break;
  }
  const f0 = (x) => {
    const c = curves.find((k) => x < k.until) ?? curves[curves.length - 1];
    return 440 * 2 ** (((c ? c.at(x) : EN_TUNE.baseSt) - 69) / 12);
  };
  return { language: "en", notes, f0, closes, end: t };
}

// The text as sentences for the prosody model, to be planned one at a time.
// Very long ones break at a comma, so the first sound does not wait for them.
export function enSentences(text, { lookup, aliases, tempo = 1, style = "xsampa", name }) {
  const skipped = [];
  const known = new Set(aliases);
  const has = name ? (a) => !!name(a) : (a) => known.has(a);
  const sentences = [];
  let open = null, size = 0;
  for (const clause of enClauses(text, lookup, skipped)) {
    clause.phones = enPhones(clause);
    if (!clause.phones.some((p) => p.v)) continue;
    if (!open) { sentences.push((open = [])); size = 0; }
    open.push(clause);
    size += clause.phones.length;
    if (clause.end !== "continue" || size > 70) open = null;
  }
  return {
    language: "en", skipped, sentences,
    plan: (i, t, prosody) => enPlanClauses(sentences[i], t, prosody, { tempo, style, has }),
  };
}

export function planEnglish(text, { prosody, ...options }) {
  const all = enSentences(text, options);
  const known = new Set(options.aliases);
  const { notes, f0, closes } = enPlanClauses(all.sentences.flat(), 120, prosody, {
    tempo: options.tempo ?? 1, style: options.style ?? "xsampa",
    has: options.name ? (a) => !!options.name(a) : (a) => known.has(a),
  });
  return { language: "en", notes, skipped: all.skipped, f0, closes };
}
export { EN_TUNE };
