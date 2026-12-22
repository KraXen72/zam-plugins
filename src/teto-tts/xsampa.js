// Which recordings spell a phrase in an English X-SAMPA bank. Follows the
// "EN X-SAMPA" phonemizer of OpenUtau (EnXSampaPhonemizer.cs by Lotte V),
// MIT License, Copyright (c) 2014 StAkira. Only the choice of recordings is
// theirs: OpenUtau hangs them on sung notes, here each is placed on the phone
// it leads into.
const XS_AFFRICATE = new Set(["tS", "dZ"]);
const XS_GLIDE = { aI: "j", eI: "j", OI: "j", aU: "w", oU: "w", "3": "r" };

// Aliases a bank lacks, and what to try instead: [is it that kind of bank, from, to].
function xsFallbacks(has) {
  const no = (a) => !has(`- ${a}`) && !has(a);
  const out = [];
  if (no("V")) out.push([/E/g, "e"], [/V/g, "@"], [/O/g, "o"]);
  if (no("I") || no("U")) out.push([/(^|[^aeO])I/g, "$1i"], [/(^|[^ao])U/g, "$1u"]);
  if (no("bV")) out.push([/V/g, "@"]); // Teto's missing takes
  if (!has("N g") || !has("N k")) out.push([/N (?=[gk])/g, "n "]);
  out.push([/([^@3]|^)r (?=\S)/g, "$13 "]);
  return out;
}

// ph: phones with their times. Returns [{ alias, to, base }] where `to` is the
// index of the phone the unit leads into (ph.length: the silence at the end).
// `held`: exactly OpenUtau's choices, for notes that are sung. Otherwise words
// that run into each other close the way OpenUtau closes one before a rest,
// wherever the bank has no take joining their consonants: at talking speed its
// bare consonants come out as extra sounds.
export function xsUnits(ph, has, held) {
  const swaps = xsFallbacks(has);
  const real = (alias) => {
    if (has(alias)) return alias;
    let a = alias;
    for (const [from, to] of swaps) {
      a = a.replace(from, to);
      if (has(a)) return a;
    }
    return null;
  };
  const first = (...names) => {
    for (const n of names) {
      const a = real(n);
      if (a) return a;
    }
    return null;
  };
  const out = [];
  const add = (alias, to, base) => alias && out.push({ alias, to, base });
  // Consonants cc (ph[at], ph[at + 1]...) and the vowel after them.
  const syllable = (prev, at, cc, own, v) => {
    const end = at + cc.length;
    if (!cc.length) {
      if (!prev) return add(first(`- ${v}`, v), end, true);
      const whole = first(`${prev} ${v}`, `${prev}${v}`);
      const g = XS_GLIDE[prev];
      if (whole || !g) return add(whole ?? first(v, `- ${v}`), end, true);
      add(first(`${prev} ${g}`, `${prev}${g}`), end, false);
      return add(first(`${g}${v}`, `${g} ${v}`, v, `- ${v}`), end, true);
    }
    const n = cc.length;
    const join = (i) => cc.slice(i).join("");
    const plain = first(`_${cc[n - 1]}${v}`, `${cc[n - 1]}${v}`, `${cc[n - 1]} ${v}`, v);
    let base = plain, firstC = 0, lastC = n - 1;
    if (!prev && n === 1) {
      base = first(`- ${cc[0]}${v}`);
      if (!base) {
        add(first(`- ${cc[0]}`), at);
        base = plain;
      }
    } else if (!prev) {
      base = first(`- ${join(0)}${v}`);
      if (base) lastC = 0;
      else {
        base = plain;
        for (let i = n; i > 1 && !out.length; i--) {
          const a = first(`- ${cc.slice(0, i).join("")}`);
          if (a) {
            add(a, at + i - 1);
            firstC = i - 1;
          }
        }
        if (!out.length) add(first(`- ${cc[0]}`), at);
        const ccv = firstC < n - 1 && first(join(firstC) + v);
        if (ccv) {
          base = ccv;
          lastC = firstC;
        }
      }
    } else {
      const vcv = n === 1 && own === 1 && first(`${prev} ${cc[0]}${v}`);
      const linked = n === 1 && own === 0 && first(`${prev}${cc[0]} ${v}`);
      const vccv = n > 1 && own === n && first(`${prev} ${join(0)}${v}`);
      if (vcv || linked || vccv) {
        base = vcv || linked || vccv;
        lastC = 0;
      } else {
        const ccv = n > 1 && own >= 2 && first(join(0) + v, `- ${join(0)}${v}`);
        if (ccv) {
          base = ccv;
          lastC = 0;
        }
        const two = cc.slice(0, 2).join("");
        const vcc = n > 1 && !XS_AFFRICATE.has(two) && !ccv && first(`${prev} ${two}`, `${prev}${cc[0]} ${cc[1]}`);
        if (vcc) {
          add(vcc, at + 1);
          firstC = 1;
        } else add(first(`${prev} ${cc[0]}`, `${prev} -`), at);
      }
    }
    const link = (i) => (own >= 2 && first(join(i))) || first(`${cc[i]} ${cc[i + 1]}`);
    for (let i = firstC; i < lastC; i++) {
      const whole = own >= 2 ? first(join(i)) : null;
      const cc1 = link(i);
      if (i + 1 < lastC && own >= 2) {
        const ccv = first(join(i + 1) + v, `- ${join(i + 1)}${v}`);
        if (ccv) {
          base = ccv;
          lastC = i;
        }
      }
      if (cc1 && cc1 === whole) {
        add(cc1, end - 1);
        break;
      }
      if (cc1) add(cc1, at + i + 1);
      else if (out[out.length - 1]?.to !== at + i || held) add(first(cc[i]), at + i);
    }
    add(base, end, true);
  };

  // Consonants closing the phrase, or (`mid`) a word inside it.
  const ending = (v, at, cc, mid) => {
    const n = cc.length, end = at + n;
    if (!n) return add(first(`${v} -`), end);
    if (n === 1) {
      if (mid && /^[mnN]$/.test(cc[0]) && first(`${v} ${cc[0]}`)) return add(first(`${v} ${cc[0]}`), at);
      const a = first(`${v} ${cc[0]}-`, `${v}${cc[0]} -`);
      if (a) return add(a, at);
      add(first(`${v} ${cc[0]}`), at);
      return add(first(`${cc[0]} -`, ...(XS_AFFRICATE.has(cc[0]) ? [cc[0]] : [])), end);
    }
    let i = 0;
    const two = cc[0] + cc[1];
    const closed = n === 2 && first(`${v} ${two}-`, `${v}${cc[0]} ${cc[1]}-`);
    if (closed) return add(closed, at + 1);
    const open = first(`${v}${cc[0]} ${cc[1]}`, `${v} ${two}`);
    if (open) {
      add(open, at + 1);
      if (n === 2) return add(first(`${cc[1]} -`), end);
      i = 1;
    } else add(first(`${v} ${cc[0]}`), at);
    for (; i < n - 1; i++) {
      const three = i < n - 2 && first(`${cc[i]} ${cc[i + 1]}${cc[i + 2]}-`);
      if (three) {
        add(three, at + i + 1);
        i++;
        continue;
      }
      const last = i === n - 2;
      const shut = last && first(`${cc[i]} ${cc[i + 1]}-`);
      const pair = shut || first(`${cc[i]} ${cc[i + 1]}`, `${cc[i]}${cc[i + 1]}`);
      if (pair) add(pair, at + i + 1);
      else {
        add(first(cc[i], `${cc[i]} -`), at + i);
        if (last) add(first(`${cc[i + 1]} -`, cc[i + 1]), at + i + 1);
      }
      if (last && pair && !shut) add(first(`${cc[i + 1]} -`), end);
    }
  };

  // Two words (or syllables) whose consonants no take joins.
  const apart = (prev, at, cc, own, v) => {
    const n = cc.length, stop = /^([ptkbdg]|tS|dZ)$/;
    if (held || !prev || n < 2) return false;
    let k = n - own;
    if (own === n) return false;
    if (!own && !(stop.test(cc[n - 1]) && stop.test(cc[n - 2])) && !/^[Nr]$/.test(cc[n - 1])) k--;
    if (!k) return false;
    let joined = true;
    for (let i = 0; i < n - 1; i++) if (!has(`${cc[i]} ${cc[i + 1]}`)) joined = false;
    if (joined) return false;
    ending(prev, at, cc.slice(0, k), true);
    const on = cc.slice(k), end = at + n;
    if (on.length > 1) {
      const all = on.join("");
      const ccv = first(all + v);
      if (ccv) return add(ccv, end, true), true;
      if (first(all)) add(first(all), end - 1);
      else on.slice(0, -1).forEach((c, i) => add(first(c), at + k + i));
    }
    add(on.length ? first(on[on.length - 1] + v, v) : first(v, `- ${v}`), end, true);
    return true;
  };

  let i = 0, prev = null;
  while (i < ph.length) {
    const at = i;
    while (i < ph.length && !ph[i].v) i++;
    const cc = ph.slice(at, i).map((c) => c.p);
    if (i === ph.length) {
      if (prev) ending(prev, at, cc);
      return out;
    }
    const own = ph.slice(at, i).filter((c) => c.word === ph[i].word).length;
    if (!apart(prev, at, cc, own, ph[i].p)) syllable(prev, at, cc, own, ph[i].p);
    prev = ph[i].p;
    i++;
  }
  if (prev) ending(prev, i, []);
  return out;
}
