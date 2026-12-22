// Japanese speech planner: readings and alias resolution come from the existing
// planner (`planClause`), this lays the morae out as speech.
const JA_TUNE = { moraMs: 128, commaMs: 200, sentenceMs: 380, endMs: 110, baseSt: 60.6, highSt: 2, declineSt: 3, fallSt: 1.5, riseSt: 5 };
const JA_WORDS = [
  [/重音テト/g, "カサネテト"], [/重音/g, "カサネ"], [/初音ミク/g, "ハツネミク"],
  [/こんにちは/g, "こんにちわ"], [/こんばんは/g, "こんばんわ"],
  [/今日は/g, "キョウわ"], [/明日/g, "アシタ"], [/昨日/g, "キノウ"], [/私/g, "ワタシ"], [/行っ/g, "イッ"],
];
const JA_DIGIT = ["", "イチ", "ニ", "サン", "ヨン", "ゴ", "ロク", "ナナ", "ハチ", "キュウ"];
function jaNumber(s) {
  if (s.length > 12 || (s.length > 1 && s[0] === "0"))
    return [...s].map((c) => (c === "0" ? "ゼロ" : JA_DIGIT[Number(c)])).join("");
  if (/^0+$/.test(s)) return "ゼロ";
  const four = (n) => {
    let r = "";
    const k = Math.floor(n / 1000), h = Math.floor(n / 100) % 10, t = Math.floor(n / 10) % 10;
    if (k) r += k === 1 ? "セン" : k === 3 ? "サンゼン" : k === 8 ? "ハッセン" : JA_DIGIT[k] + "セン";
    if (h) r += h === 1 ? "ヒャク" : h === 3 ? "サンビャク" : h === 6 ? "ロッピャク" : h === 8 ? "ハッピャク" : JA_DIGIT[h] + "ヒャク";
    if (t) r += (t === 1 ? "" : JA_DIGIT[t]) + "ジュウ";
    return r + JA_DIGIT[n % 10];
  };
  let n = Number(s), out = "";
  for (const u of ["", "マン", "オク"]) {
    if (n % 10000) out = four(n % 10000) + u + out;
    n = Math.floor(n / 10000);
  }
  return out;
}
const JA_COUNTER = [[/4時/g, "ヨジ"], [/7時/g, "シチジ"], [/9時/g, "クジ"], [/4月/g, "シガツ"], [/7月/g, "シチガツ"], [/9月/g, "クガツ"], [/1人/g, "ヒトリ"], [/2人/g, "フタリ"]];
const JA_UNIT = { 時: "ジ", 分: "フン", 人: "ニン", 月: "ガツ", 日: "ニチ", 年: "ネン", 円: "エン", 回: "カイ", 個: "コ" };
export function jaPrepare(text) {
  let s = text.normalize("NFKC").replace(/https?:\/\/\S+/g, " ");
  for (const [a, b] of JA_WORDS) s = s.replace(a, b);
  for (const [a, b] of JA_COUNTER) s = s.replace(new RegExp(`(^|\\D)${a.source}`, "g"), `$1${b}`);
  s = s.replace(/(\d)(時|分|人|月|日|年|円|回|個)(?!間)/g, (_, d, c) => d + JA_UNIT[c]);
  s = s.replace(/(\d),(?=\d{3})/g, "$1").replace(/(\d+)\.(\d+)/g, (_, a, b) =>
    jaNumber(a) + "テン" + [...b].map((c) => (c === "0" ? "ゼロ" : JA_DIGIT[Number(c)])).join(""));
  s = s.replace(/\d+/g, jaNumber).replace(/%/g, "パーセント");
  // Topic は and direction へ are said wa and e. Kanji or katakana directly
  // before them (or に/で/と + は) is the particle in nearly every sentence.
  s = s.replace(/([\p{Script=Han}\p{Script=Katakana}ー々]|には|では|とは|のは|れは|こは|かは)は(?![じずっぁ-ょ])/gu, "$1わ")
    .replace(/(に|で|と|の|れ|こ)は(?=[\p{Script=Han}\p{Script=Katakana}、。\s]|$|とて|いい|あ)/gu, "$1わ")
    .replace(/([\p{Script=Han}\p{Script=Katakana}ー])へ(?=[\p{Script=Han}\p{Script=Katakana}、。\s]|$)/gu, "$1え");
  return s;
}

export function planJapanese(text, { planClause, aliases, tempo = 1 }) {
  const T = JA_TUNE, known = new Set(aliases), skipped = [], notes = [], curves = [];
  const mora = T.moraMs / tempo;
  let t = 150;
  for (const m of jaPrepare(text).matchAll(/([^。！？!?、,…\n]+)([。！？!?、,…\n]*)/g)) {
    const plan = planClause(m[1]);
    skipped.push(...plan.skipped);
    if (!plan.notes.length) continue;
    const end = /[?？]/.test(m[2]) ? "rise" : !m[2] || /[。！!\n]/.test(m[2]) ? "fall" : "continue";
    const t0 = t, own = [];
    let prevEnd = null;
    for (const n of plan.notes) {
      const gap = prevEnd === null ? 0 : n.start_time - prevEnd;
      prevEnd = n.start_time + n.duration;
      let alias = n.alias, lead = own.length === 0;
      if (gap > 20) {
        // っ: hold the closure, then a fresh attack.
        t += Math.min(gap, 85) / tempo;
        const bare = alias.slice(alias.lastIndexOf(" ") + 1);
        const fresh = [`- ${bare}`, bare].find((a) => known.has(a));
        if (fresh) alias = fresh;
        lead = true;
        const p = own[own.length - 1];
        if (p) p.stop = true;
      }
      // A held vowel (ー) arrives as one long note.
      const morae = Math.max(1, Math.round(n.duration / 150));
      const d = mora * morae;
      own.push({ alias, at: t, dur: d, lead });
      t += d;
    }
    const last = own[own.length - 1];
    last.dur += 60 / tempo;
    const span = t - t0, rise = t0 + mora * 1.1;
    const at = (x) => {
      const q = Math.min(1, Math.max(0, (x - t0 - mora * 0.3) / (rise - t0)));
      let st = T.baseSt + T.highSt * q * q * (3 - 2 * q);
      st -= T.declineSt * Math.min(1, Math.max(0, (x - rise) / Math.max(900, span)));
      const r = Math.min(1, Math.max(0, (x - (t - mora * 1.4)) / (mora * 1.4)));
      st += (end === "rise" ? T.riseSt : end === "continue" ? 0.6 : -T.fallSt) * r * r;
      return st + 0.12 * Math.sin(x / 91) + 0.08 * Math.sin(x / 37 + 1);
    };
    curves.push({ until: t + 150, at });
    for (const n of own) notes.push({ part: curves.length - 1, vcv: /^[a-z] /.test(n.alias), alias: n.alias, start_time: n.at, duration: n.dur, lead: n.lead, stop: n.stop });
    t += T.endMs + (end === "continue" ? T.commaMs : T.sentenceMs) / tempo;
    if (notes.length > 1500) break;
  }
  const f0 = (x) => 440 * 2 ** (((curves.find((k) => x < k.until) ?? curves[curves.length - 1]).at(x) - 69) / 12);
  return { language: "ja", notes, skipped, f0 };
}
