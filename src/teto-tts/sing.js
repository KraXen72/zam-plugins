import { EN_TUNE, enPhones, enUnits, enNote } from './speech-en.js';
import { uxPitch, uxCurve } from './ustx.js';
import { PS_PLAIN } from './psola.js';
// Songs: turns the lyrics and notes of a .ustx voice part into the same kind of
// plan the speech planners make, so the engine sings it with any bank.

const SG_REST = /^(r|[aiueon] [r-]|sp|ap|br|sil|pau|cl|q)?$/i;
// "+" sings the word's next syllable; these hold the one before.
const SG_HOLD = /^([-\u30fc~]|\+[~*-])$/;

// Phonetic hints as people write them, e.g. [f ao r r] or [t ih dx], in the
// dictionary's symbols. `cut`: it ends in a glottal stop.
const SG_ALSO = { AX: ["AH0"], AXR: ["ER0"], IX: ["IH0"], UX: ["UW"], DX: ["D"], NX: ["N"], TR: ["T", "R"], DR: ["D", "R"], CL: [], Q: [], VF: [] };
function sgHint(text) {
  const names = text.trim().toUpperCase().split(/\s+/);
  const said = names.flatMap((p) => SG_ALSO[p] ?? [p]).map((p) => (EN_ARPA_VOWEL.test(p) && !/\d$/.test(p) ? `${p}1` : p));
  if (!said.length || !said.every((p) => EN_ARPA_NAMES.has(p.replace(/\d$/, "")))) return null;
  // A sound written twice is only held longer: [r r], [ae ae], [ay iy].
  const kept = said.filter((p, i) => {
    const q = said[i - 1]?.replace(/\d$/, ""), own = p.replace(/\d$/, "");
    return q !== own && !(q === "ER" && own === "R") && !(own === "IY" && /^(AY|EY|OY)$/.test(q)) && !(own === "UW" && /^(AW|OW)$/.test(q));
  });
  return { phones: kept, cut: /^(CL|Q|VF)$/.test(names[names.length - 1]) };
}
const sgVowels = (phones) => phones.filter((p) => EN_ARPA_VOWEL.test(p)).length;

function sgWord(lyric, lookup) {
  const text = lyric.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z' ]/g, "").trim();
  if (!text) return null;
  const words = text.split(/ +/).map((w) => lookup(w) ?? sgHint(w.split("'").join(" "))?.phones);
  return words.every(Boolean) ? words.flat() : null;
}

// A word's sounds with its hints put in. A hint on the word itself is its first
// syllable when the dictionary knows more of them; one on a "+" note is that
// note's syllable.
function sgSpell(word, slots) {
  const syllables = [];
  let open = [];
  for (const p of word ?? []) {
    open.push(p);
    if (EN_ARPA_VOWEL.test(p)) { syllables.push(open); open = []; }
  }
  if (syllables.length) syllables[syllables.length - 1].push(...open);
  const first = slots[0].hint;
  if (first && sgVowels(first.phones) !== 1) syllables.length = 0;
  const out = [], used = [];
  // Dictionary syllables that no note is left for go to the last one.
  const last = slots.length - 1;
  slots.forEach((slot, k) => {
    const hint = slot.hint?.phones;
    let own = hint ?? (k === last ? syllables.slice(k).flat() : syllables[k]) ?? [];
    if (!hint && slots[k - 1]?.hint) {
      // "some[m p]thing": what the hint already closed with is not said again.
      const coda = slots[k - 1].hint.phones;
      while (own.length > 1 && !EN_ARPA_VOWEL.test(own[1]) && coda.includes(own[0])) own = own.slice(1);
    }
    out.push(...own);
    const n = sgVowels(own);
    if (!n) { if (used.length) used[used.length - 1].end = slot.end; else used.push(slot); return; }
    const d = (slot.end - slot.at) / n;
    for (let i = 0; i < n; i++) used.push({ ...slot, at: slot.at + d * i, end: slot.at + d * (i + 1) });
  });
  return { phones: out, slots: used };
}
const EN_ARPA_VOWEL = /^(AA|AE|AH|AO|AW|AY|EH|ER|EY|IH|IY|OW|OY|UH|UW)/;
const EN_ARPA_NAMES = new Set("AA AE AH AO AW AY EH ER EY IH IY OW OY UH UW B CH D DH F G HH JH K L M N NG P R S SH T TH V W Y Z ZH".split(" "));

// Kana, their vowels, and the romaji some projects use instead.
const SG_ROWS = {
  "": "\u3042\u3044\u3046\u3048\u304a", k: "\u304b\u304d\u304f\u3051\u3053", g: "\u304c\u304e\u3050\u3052\u3054", s: "\u3055\u3057\u3059\u305b\u305d",
  z: "\u3056\u3058\u305a\u305c\u305e", t: "\u305f\u3061\u3064\u3066\u3068", d: "\u3060\u3062\u3065\u3067\u3069", n: "\u306a\u306b\u306c\u306d\u306e",
  h: "\u306f\u3072\u3075\u3078\u307b", b: "\u3070\u3073\u3076\u3079\u307c", p: "\u3071\u3074\u3077\u307a\u307d", m: "\u307e\u307f\u3080\u3081\u3082", r: "\u3089\u308a\u308b\u308c\u308d",
};
const SG_KANA = new Map(); // romaji -> kana
const SG_VOWEL = new Map([["\u3093", "n"], ["\u3041", "a"], ["\u3043", "i"], ["\u3045", "u"], ["\u3047", "e"], ["\u3049", "o"], ["\u3083", "a"], ["\u3085", "u"], ["\u3087", "o"], ["\u3084", "a"], ["\u3086", "u"], ["\u3088", "o"], ["\u308f", "a"], ["\u3092", "o"], ["\u3094", "u"]]);
for (const [c, row] of Object.entries(SG_ROWS))
  [..."aiueo"].forEach((v, i) => {
    SG_KANA.set(c + v, row[i]);
    SG_VOWEL.set(row[i], v);
    if (c && c !== "d" && i === 1)
      for (const [y, small] of [["a", "\u3083"], ["u", "\u3085"], ["o", "\u3087"]]) SG_KANA.set(`${c}y${y}`, row[i] + small);
  });
for (const pair of ("ya \u3084 yu \u3086 yo \u3088 wa \u308f wo \u3092 n \u3093 nn \u3093 shi \u3057 chi \u3061 tsu \u3064 fu \u3075 ji \u3058 sha \u3057\u3083 shu \u3057\u3085 sho \u3057\u3087 she \u3057\u3047 " +
  "cha \u3061\u3083 chu \u3061\u3085 cho \u3061\u3087 che \u3061\u3047 ja \u3058\u3083 ju \u3058\u3085 jo \u3058\u3087 je \u3058\u3047 fa \u3075\u3041 fi \u3075\u3043 fe \u3075\u3047 fo \u3075\u3049 ti \u3066\u3043 di \u3067\u3043 " +
  "tu \u3068\u3045 du \u3069\u3045 wi \u3046\u3043 we \u3046\u3047 va \u3094\u3041 vi \u3094\u3043 vu \u3094 ve \u3094\u3047 vo \u3094\u3049 tsa \u3064\u3041 tsi \u3064\u3043 tse \u3064\u3047 tso \u3064\u3049 ye \u3044\u3047").matchAll(/(\S+) (\S+)/g))
  SG_KANA.set(pair[1], pair[2]);

// A lyric as morae in hiragana, or null when it is not Japanese.
function sgMorae(lyric) {
  let s = lyric.trim().replace(/^[-a-z] (?=\S)/, ""); // "a ka": the part before is the bank's affair
  const kana = SG_KANA.get(s.toLowerCase());
  if (kana) return [kana];
  s = s.replace(/[\u30a1-\u30f4]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  if (!/^[\u3041-\u3094\u30fc]+$/.test(s)) return null;
  return s.match(/[^\u3041\u3043\u3045\u3047\u3049\u3083\u3085\u3087\u30fc][\u3041\u3043\u3045\u3047\u3049\u3083\u3085\u3087]*\u30fc*|./g);
}

// "ja" or "en": what a part is sung in. Its track names the phonemizer; where
// that says nothing, the lyrics decide.
export function sgLanguage(song, part) {
  if (sgPlain(song.tracks[part.track]) && part.notes.some((n) => /\S [^aiueon]?-$/.test(n.lyric))) return "en";
  const by = song.tracks[part.track]?.phonemizer ?? "";
  if (/Japanese|\bJA/.test(by)) return "ja";
  if (/Arpasing|English|\.En[A-Z]/.test(by)) return "en";
  let ja = 0, all = 0;
  for (const p of [part])
    for (const n of p.notes) {
      const l = n.lyric.trim();
      if (SG_REST.test(l) || SG_HOLD.test(l) || l === "+") continue;
      all++;
      if (sgMorae(l)) ja++;
    }
  return all && ja / all > 0.7 ? "ja" : "en";
}

// Projects without a phonemizer name the recordings themselves.
const sgPlain = (track) => /DefaultPhonemizer$/.test(track?.phonemizer ?? "");
function sgAliases(part, { has, skipped, track, language }) {
  const notes = [];
  let index = -1, end = -1e9;
  for (const n of part.notes) {
    const lyric = n.lyric.trim(), last = notes[notes.length - 1];
    if (lyric === "+" || SG_HOLD.test(lyric)) { if (last && n.at - end < 30) { last.duration = n.at + n.dur - last.start_time; end = n.at + n.dur; } continue; }
    if (SG_REST.test(lyric) && !has(lyric)) continue;
    if (!has(lyric)) { skipped.add(lyric); continue; }
    if (n.at - end > 400 || index < 0) index++;
    const from = { lead: n, i: 0, note: n };
    notes.push(language === "en" ? { ...enNote({ alias: lyric, at: n.at, dur: n.dur }, index), exact: true, from } : { part: index, alias: lyric, start_time: n.at, duration: n.dur, vcv: /^[a-z] /.test(lyric), exact: true, from });
    end = n.at + n.dur;
  }
  return sgSettings(notes, track, has);
}

// Joins notes into syllables: [{ lyric, at, end, gain }], "+" as null lyric.
function sgSlots(part) {
  const out = [];
  for (const n of part.notes) {
    const [, bare, hinted] = /^(.*?)(?:\s*\[([^\]]*)\])?$/.exec(n.lyric.trim()) ?? [0, n.lyric.trim()];
    const lyric = bare || (hinted ? "[" : "");
    const hint = hinted ? sgHint(hinted) : null;
    const last = out[out.length - 1];
    const touches = last && n.at - last.end < 30;
    if (SG_REST.test(lyric)) continue;
    // Where two notes overlap the later one wins.
    if (last && last.end > n.at) last.end = Math.max(last.at + 20, n.at);
    if (SG_HOLD.test(lyric) && touches) last.end = n.at + n.dur;
    else if ((SG_HOLD.test(lyric) || lyric === "+") && !last) continue;
    else out.push({ lyric: lyric === "+" || SG_HOLD.test(lyric) ? null : lyric, at: n.at, end: n.at + n.dur, touches, hint, note: n });
  }
  return out;
}

// The value a note gives its i-th phoneme. Projects list them one by one, and
// another phonemizer may have counted fewer than there are here: then the last
// one goes on.
function sgValue(note, track, key, i, plain) {
  const own = note.exp?.[key];
  const v = own?.[i] ?? (own && i >= own.length && own[0] !== undefined ? own[own.length - 1] : undefined);
  return v ?? track?.usual?.[key] ?? plain;
}

// Puts a project's settings on units, which know their note and their place in
// its word: `lead` is the word's note, `i` the place, `note` the one sounding.
function sgSettings(units, track, has) {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // OpenUtau's own renderer leaves "mod" alone, only "mod+" counts there.
  const worldline = /^WORLDLINE/.test(track?.renderer ?? "");
  for (const u of units) {
    const { lead, i, note } = u.from;
    const get = (key, plain) => sgValue(lead, track, key, i, plain);
    const hand = lead.phonemes?.find((o) => o.index === i) ?? {};
    if (hand.phoneme && has(hand.phoneme)) Object.assign(u, { alias: hand.phoneme }, u.vcv === undefined && { head: enNote({ alias: hand.phoneme }, 0).head, cons: enNote({ alias: hand.phoneme }, 0).cons });
    u.shift = hand.offset ?? 0;
    u.gain = clamp(get("vol", 100) / 100, 0, 2);
    const set = {
      vel: clamp(get("vel", 100), 0, 200), atk: clamp(get("atk", 100), 0, 200), dec: clamp(get("dec", 0), 0, 100), norm: clamp(get("norm", 86), 0, 100),
      mod: clamp((worldline ? 0 : get("mod", 0)) + get("mod+", 0), 0, 100), direct: get("dir", 0) > 0 ? 1 : 0,
      gender: clamp(get("gen", 0), -100, 100), tension: clamp(get("ten", 0), -100, 100), breath: clamp(get("bre", 0) + get("brea", 0), -100, 100),
      voice: clamp(get("voi", 100), 0, 100), muffle: clamp(get("lpf", 0), 0, 100),
      preutter: clamp(hand.preutter ?? 0, -2000, 2000), overlap: clamp(hand.overlap ?? 0, -2000, 2000),
      attack: clamp(hand.attack ?? 0, -2000, 2000), release: clamp(hand.release ?? 0, -2000, 2000),
    };
    if (Object.keys(set).some((k) => set[k] !== PS_PLAIN[k])) u.set = set;
    // Which recordings: a voice color, those of a higher or lower note, takes.
    u.tone = note.tone + get("shft", 0);
    u.color = track?.colors?.[get("clr", 0)] ?? "";
    if (track?.crosses) u.color2 = track.colors?.[get("clry", 0)] ?? "";
    if (get("alt", 0) > 0) u.alt = Math.round(get("alt", 0));
    delete u.from;
  }
  // Moved by hand: the unit before gives way or fills the gap.
  units.forEach((u, k) => {
    const p = units[k - 1], next = units[k + 1], { shift } = u;
    delete u.shift;
    if (!shift) return;
    const end = u.start_time + u.duration, same = p && p.part === u.part;
    const at = Math.min(Math.max(u.start_time + shift, same ? p.start_time + 10 : 0), next && next.part === u.part ? next.start_time - 10 : end - 10);
    if (same && p.start_time + p.duration > Math.min(at, u.start_time) - 1) p.duration = at - p.start_time;
    u.start_time = at;
    u.duration = Math.max(10, end - at);
  });
  return units;
}

// When each unit starts, by OpenUtau's rules for English: what leads to a vowel
// is counted back from its note, each unit as long as the lead-in of the one
// after it and all of them at most 0.8 of the note before; an ending's last
// unit starts 50 ticks before the note stops.
// `lead(u)`: a unit's lead-in, ms. The units get their start and duration.
export function sgTiming(units, slots, lead) {
  let from = 0, k = 0;
  const place = (to, at, room, last) => {
    const length = [last];
    for (let i = to - 1; i >= from; i--) length.unshift(lead(units[i + 1]));
    const sum = length.reduce((a, b) => a + b, 0), fit = room && sum > room * 0.8 ? (room * 0.8) / sum : 1;
    for (let i = to, t = at; i >= from; i--) units[i].start_time = t -= length[i - from] * fit;
    from = to + 1;
  };
  units.forEach((u, i) => {
    if (!u.base || k >= slots.length) return;
    place(i, slots[k].at, k ? slots[k].at - slots[k - 1].at : 0, 0);
    k++;
  });
  const s = slots[slots.length - 1], room = s.end - s.at;
  const tick = s.note ? s.note.dur / (s.note.endTick - s.note.tick) : 1;
  if (from < units.length) place(units.length - 1, s.end, room, Math.min(50 * tick, room / 3));
  for (let i = units.length - 2; i >= 0; i--) units[i].start_time = Math.min(units[i].start_time, units[i + 1].start_time - 10 * tick);
  units.forEach((u, i) => { u.duration = Math.max(5, (units[i + 1]?.start_time ?? s.end) - u.start_time); u.exact = true; });
  return units;
}

const SG_LONG = 25000; // ms after which a phrase is cut at the next word

function sgEnglish(part, { lookup, has, style, skipped, track, oto }) {
  // Words with the slots of their syllables.
  const words = [];
  for (const s of sgSlots(part)) {
    if (s.lyric === null && words.length) { words[words.length - 1].slots.push(s); continue; }
    words.push({ slots: [s] });
  }
  for (const w of words) {
    const { lyric, hint } = w.slots[0];
    const known = lyric === null ? null : sgWord(lyric, lookup);
    if (!known && !hint) skipped.add(lyric ?? "+");
    w.cut = w.slots[w.slots.length - 1].hint?.cut;
    Object.assign(w, sgSpell(known ?? (hint ? null : ["AA1"]), w.slots));
    if (!sgVowels(w.phones)) w.phones = null; // "hh": a breath
  }
  const phrases = [];
  let open = null;
  for (const w of words) {
    if (!w.phones) { open = null; continue; }
    const stop = w.slots[w.slots.length - 1];
    // Inside a word there are no gaps.
    w.slots.forEach((s, i) => { if (i) w.slots[i - 1].end = s.at; });
    if (!open || !w.slots[0].touches || w.slots[0].at - open[0].slots[0].at > SG_LONG) phrases.push((open = []));
    open.push(w);
    if (w.cut) {
      stop.end -= Math.min(60, (stop.end - stop.at) * 0.3);
      open = null;
    }
  }
  const notes = [];
  phrases.forEach((phrase, index) => {
    const ph = enPhones({ words: phrase.map((w) => ({ text: "", phones: w.phones, weak: false })) });
    // Every vowel gets a slot: spare notes stretch the last one, spare vowels
    // share the last note.
    const slots = phrase.flatMap((w) => {
      const vowels = w.phones.filter((p) => EN_ARPA_VOWEL.test(p)).length;
      const own = w.slots.slice(0, vowels).map((s) => ({ ...s }));
      const last = own[own.length - 1];
      last.end = w.slots[w.slots.length - 1].end;
      const more = vowels - own.length;
      if (!more) return own;
      const d = (last.end - last.at) / (more + 1);
      own.pop();
      for (let i = 0; i <= more; i++) own.push({ ...last, at: last.at + d * i, end: last.at + d * (i + 1) });
      return own;
    });
    const at = ph.flatMap((p, i) => (p.v ? [i] : []));
    at.forEach((i, k) => { ph[i].t = slots[k].at; ph[i].d = slots[k].end - slots[k].at; ph[i].stress = 1; });
    // Consonants take their time from the vowel before them.
    const fit = (run, end, room) => {
      const want = run.map((p) => EN_TUNE.cons[p.p] * (run.length > 1 ? 0.95 : 1.05) * (p.long ? 1.3 : 1));
      const sum = want.reduce((a, b) => a + b, 0);
      const k = Math.min(1, room / Math.max(1, sum));
      let t = end - sum * k;
      run.forEach((p, i) => { p.t = t; p.d = want[i] * k; t += p.d; });
      return sum * k;
    };
    at.forEach((i, k) => {
      const before = k ? at[k - 1] : -1;
      const run = ph.slice(before + 1, i);
      if (!run.length) return;
      if (before < 0) fit(run, ph[i].t, 260);
      else ph[before].d -= fit(run, ph[i].t, ph[before].d * 0.55);
    });
    const last = at[at.length - 1];
    const coda = ph.slice(last + 1);
    const tail = 70; // the release after the last sound
    ph[last].d = Math.max(ph[last].d * 0.6, ph[last].d - tail);
    const whole = slots.map((s) => ({ ...s }));
    let end = ph[last].t + ph[last].d;
    if (coda.length) ph[last].d -= fit(coda, end, ph[last].d * 0.45);
    // The word a unit belongs to, its place in it, and the note it sounds on.
    const starts = phrase.map(() => Infinity);
    for (const p of ph) starts[p.word] = Math.min(starts[p.word], p.t);
    const places = phrase.map(() => 0);
    const raw = enUnits(ph, { has, style, rate: 1, end, held: true });
    // With all vowels accounted for, OpenUtau's timing; a unit then belongs to
    // the word whose vowel it leads to.
    const exact = oto && raw.filter((u) => u.base).length === slots.length;
    const owner = (j) => { while (j < raw.length && !raw[j].base) j++; return j < raw.length ? raw.slice(0, j).filter((u) => u.base).length : slots.length - 1; };
    const spoken = at.map((i) => ph[i].word);
    const units = raw.map((u, j) => {
      let w = 0, k = 0;
      for (let i = 1; i < starts.length; i++) if (starts[i] <= u.at + 1) w = i;
      for (let i = 1; i < slots.length; i++) if (slots[i].at <= u.at + 1) k = i;
      if (exact) w = spoken[owner(j)];
      return { ...enNote(u, index), hold: !u.reach && !/[ -]/.test(u.alias), from: { lead: phrase[w].slots[0].note, i: places[w]++, note: slots[k].note } };
    });
    if (exact) sgTiming(units, whole, (u) => {
      const o = oto(u.alias, { tone: u.from.note.tone });
      const { lead, i } = u.from;
      return o ? (o.preutterance - Math.min(0, o.overlap)) * 2 ** (1 - Math.min(200, Math.max(0, sgValue(lead, track, "vel", i, 100))) / 100) : 100;
    });
    notes.push(...sgSettings(units, track, has));
  });
  return notes;
}

function sgJapanese(part, { has, skipped, track }) {
  const notes = [];
  let index = -1, vowel = null, end = -1e9, start = 0;
  const release = () => {
    const last = notes[notes.length - 1];
    const alias = last && [`${vowel} -`, `${vowel} R`].find(has);
    if (alias) { last.duration = Math.max(last.duration * 0.6, last.duration - 60); notes.push({ part: index, alias, start_time: last.start_time + last.duration, duration: 90, vcv: true, from: last.from }); }
  };
  for (const s of sgSlots(part)) {
    const morae = s.lyric === null ? null : sgMorae(s.lyric);
    if (!morae) {
      if (s.lyric !== null) skipped.add(s.lyric);
      const last = notes[notes.length - 1];
      if (last && s.at - end < 30) { last.duration = s.end - last.start_time; end = s.end; }
      continue;
    }
    if (s.at - end > 30 || s.at - start > SG_LONG) { release(); index++; vowel = null; start = s.at; }
    const d = (s.end - s.at) / morae.length;
    morae.forEach((m, i) => {
      const at = s.at + d * i, last = notes[notes.length - 1];
      const kana = m.replace(/\u30fc+$/, "");
      if (!kana || kana === "\u3063") { if (last && vowel) last.duration = (kana ? at : at + d) - last.start_time; if (kana) vowel = null; return; }
      const katakana = kana.replace(/[\u3041-\u3094]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
      const alias = [kana, katakana].flatMap((k) => (vowel ? [`${vowel} ${k}`, k, `- ${k}`] : [`- ${k}`, k])).find(has);
      if (!alias) { skipped.add(m); return; }
      notes.push({ part: index, alias, start_time: at, duration: d, vcv: /^[a-z] /.test(alias), lead: !vowel, hold: true, from: { lead: s.note, i, note: s.note } });
      vowel = SG_VOWEL.get(kana[kana.length - 1]) ?? null;
    });
    end = s.end;
  }
  release();
  for (const n of notes) n.exact = true;
  return sgSettings(notes, track, has);
}

// One voice part as a plan. `skipped` (a Set) collects lyrics nobody can sing.
// `track`: the project's, for its settings and voice colors.
export function sgPlan(part, language, { lookup, profile, skipped, track, oto }) {
  const has = (a) => !!profile.name(a);
  track = { ...track, crosses: (part.curves.xsy ?? []).some((p) => p[1] > 0) };
  const named = sgPlain(track) && part.notes.filter((n) => has(n.lyric.trim())).length > part.notes.length / 2;
  const notes = named ? sgAliases(part, { has, skipped, track, language }) : language === "ja" ? sgJapanese(part, { has, skipped, track }) : sgEnglish(part, { lookup, has, style: profile.style, skipped, track, oto: oto && ((a, n) => oto.get(profile.name(a, n))) });
  const pitch = uxPitch(part);
  const tone = {};
  for (const [key, usual] of [["genc", 0], ["tenc", 0], ["brec", 0], ["voic", 100], ["grwc", 0], ["xsy", 0], ["power", 0], ["cute", 0]]) {
    const here = track.usual?.[key] ?? usual;
    if (part.curves[key]?.length || here !== usual) tone[key] = { at: uxCurve(part, key, here), usual };
  }
  return { language, notes, tone, f0: (t) => 440 * 2 ** ((pitch(t) - 69) / 12) };
}
