import { tetoText } from "./strings.js";
// Plays plans and songs through the singing engine (psola.js), which runs in a
// worker: reading a recording takes tens of milliseconds, too long for the page.
const pbBanks = new WeakMap(); // voicebank -> { oto, profile, shift }
// The pitch the planners were tuned at: Teto's banks, as MIDI numbers.
const PB_HOME = { en: 61.1, ja: 62.5 };

function pbBank(bank) {
  let b = pbBanks.get(bank);
  if (!b) {
    const oto = bkOto(AI(bank.oto));
    // An oto.ini may list recordings the bank does not have.
    for (const [alias, o] of oto) if (!bank.samples.has(g0(o.file))) oto.delete(alias);
    const map = bank.prefixMap && AI(bank.prefixMap);
    b = { oto, profile: bkProfile(oto, map), shift: null };
    const rows = bkColors(map, bank.colors);
    b.rows = rows;
    if (b.profile) b.choose = bkChoose(oto, b.profile, rows);
    // Recorded at several pitches: each file has its own.
    b.many = new Set(rows.map((r) => r[1] + "|" + r[2])).size > 1;
    pbBanks.set(bank, b);
  }
  return b;
}

// How far this singer's recordings lie from the pitch the planners assume.
async function pbShift(bank, b, language) {
  b.shift ??= (async () => {
    const all = [...new Set(bank.samples.values())];
    const waves = [];
    for (const i of [0.15, 0.35, 0.55, 0.8]) {
      try {
        const bytes = await all[Math.floor(all.length * i)].read();
        const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        waves.push((await new OfflineAudioContext(1, 1, 44100).decodeAudioData(buf)).getChannelData(0));
      } catch { /* one sample less to judge by */ }
    }
    return bkPitch(waves);
  })();
  const pitch = await b.shift;
  return pitch === null ? 0 : pitch - PB_HOME[language];
}

export function pbPlan(bank, language, text, tempo, natural) {
  const { oto, profile } = pbBank(bank);
  if (!profile) return null;
  const lookup = (w) => oA(w, "hand-first");
  if (profile.language === "en")
    return language === "en" ? (natural ? enSentences : planEnglish)(text, { lookup, tempo, style: profile.style, name: profile.name }) : null;
  const aliases = [...oto.keys()];
  const skipped = [];
  const say = language === "en" ? enToKana(text, lookup, skipped) : text;
  const plan = planJapanese(say, { planClause: (t) => XH(t, { aliases }), aliases, tempo });
  return { ...plan, skipped: [...skipped, ...plan.skipped] };
}

// The engine: a worker, or this thread where workers cannot start. `files` are
// the recordings it holds, the least recently used first.
const PB_KEEP = 160;
const pbEngine = { port: null, timer: 0, busy: 0 };

// A worker of the engine: { ask, close }. `lost` runs when it stops by itself.
async function pbWorker(api, lost) {
  const waiting = new Map();
  let next = 1;
  const worker = new Worker(await api.assets.url("engine/psola-worker.js", "text/javascript"), { type: "module" });
  const fail = (e) => {
    for (const w of waiting.values()) w.rej(new Error(tetoText("engineStopped", { reason: e.message ?? e })));
    waiting.clear();
    if (e !== "closed") lost?.();
  };
  worker.onerror = fail;
  worker.onmessage = ({ data }) => {
    const w = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) w?.rej(new Error(data.error));
    else w?.res(data.pcm);
  };
  const ask = (m, give) => new Promise((res, rej) => {
    waiting.set(next, { res, rej });
    worker.postMessage({ ...m, id: next++ }, give ?? []);
  });
  return { ask, close: () => { worker.terminate(); fail("closed"); } };
}

async function pbStart(api) {
  const files = new Map(); // bank and file -> promise
  try {
    return { files, ...(await pbWorker(api, () => { if (pbEngine.port) pbDispose(); })) };
  } catch (e) {
    console.warn("[teto-tts] no worker for the singing engine:", e);
    const takes = new Map();
    return {
      files, close() {},
      ask: async ({ take, drop, job }) => {
        await new Promise((r) => setTimeout(r, 0));
        for (const f of drop ?? []) takes.delete(f);
        if (take) takes.set(take.file, psAnalyze(take.x, take.hz));
        return job && psPlay(job, takes).pcm;
      },
    };
  }
}

export function pbDispose() {
  clearTimeout(pbEngine.timer);
  const port = pbEngine.port;
  pbEngine.port = null;
  port?.then((p) => p.close(), () => {});
}

// While something plays the engine stays; a minute later its memory goes.
export function pbHold() {
  clearTimeout(pbEngine.timer);
  pbEngine.busy++;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--pbEngine.busy === 0) pbEngine.timer = setTimeout(pbDispose, 60000);
  };
}

// A recording as { x, hz }: its samples and about which pitch it has.
async function pbRead(bank, file, hz, many) {
  const bytes = await bank.samples.get(g0(file)).read();
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const audio = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(buf);
  const x = audio.getChannelData(0).slice(), own = many ? bkPitch([x]) : null;
  return { x, hz: own === null ? hz : 440 * 2 ** ((own - 69) / 12) };
}

// Several engines at once, to have a whole song soon. `sing` is called like
// pbSing. Null where there are no workers.
export async function pbTeam(api) {
  const cores = navigator.hardwareConcurrency || 2, small = (navigator.deviceMemory ?? 8) < 8;
  const size = Math.max(1, Math.min(small ? 3 : 8, Math.floor(cores / 2)));
  const team = [];
  const close = () => { for (const w of team) w.close(); };
  try {
    for (let i = 0; i < size; i++) team.push({ ...(await pbWorker(api)), has: new Set(), busy: 0 });
  } catch (e) {
    console.warn("[teto-tts] no workers:", e);
    close();
    return null;
  }
  const least = () => team.reduce((a, b) => (b.busy < a.busy ? b : a));
  const work = async (w, m, give) => { w.busy++; try { return await w.ask(m, give); } finally { w.busy--; } };
  // Each recording is taken apart once, by whoever is free.
  const takes = new Map();
  const take = (bank, file, hz, many) => {
    const key = `${bank.id}|${file}`;
    let t = takes.get(key);
    takes.delete(key);
    t ??= pbRead(bank, file, hz, many).then((read) => work(least(), { read }, [read.x.buffer]));
    t.catch(() => {});
    takes.set(key, t);
    if (takes.size > PB_KEEP * 2) takes.delete(takes.keys().next().value);
    return t;
  };
  const free = [...team], queue = [];
  return {
    size, close,
    async sing(_, bank, job, hz, many) {
      const files = [...new Set(job.units.flatMap((u) => (u.other ? [u.oto.file, u.other.file] : [u.oto.file])))];
      const known = await Promise.all(files.map((f) => take(bank, f, hz, many)));
      const w = free.pop() ?? (await new Promise((r) => queue.push(r)));
      try {
        if (api.settings.get("worldline", true) === false) job = { ...job, hop: 0 };
        const key = (f) => `${bank.id}|${f}`, drop = [];
        files.forEach((f, i) => {
          if (!w.has.has(key(f))) w.ask({ known: { file: key(f), take: known[i] } }).catch(() => {});
          w.has.delete(key(f));
          w.has.add(key(f));
        });
        const units = job.units.map((u) => ({ ...u, oto: { ...u.oto, file: key(u.oto.file) }, other: u.other && { ...u.other, file: key(u.other.file) } }));
        const pcm = await work(w, { job: { ...job, units } });
        while (w.has.size > PB_KEEP) { const old = w.has.values().next().value; w.has.delete(old); drop.push(old); }
        if (drop.length) w.ask({ drop }).catch(() => {});
        return pcm;
      } finally {
        const next = queue.shift();
        if (next) next(w); else free.push(w);
      }
    },
  };
}

// Sings one job of psJob; resolves to its sound.
export async function pbSing(api, bank, job, hz, many) {
  pbEngine.port ??= pbStart(api);
  if (api.settings.get("worldline", true) === false) job = { ...job, hop: 0 };
  const port = await pbEngine.port;
  const key = (file) => `${bank.id}|${file}`;
  const names = [...new Set(job.units.flatMap((u) => (u.other ? [u.oto.file, u.other.file] : [u.oto.file])))];
  const loads = names.map((file) => {
    const k = key(file);
    let load = port.files.get(k);
    if (load) port.files.delete(k);
    else {
      load = (async () => {
        const read = await pbRead(bank, file, hz, many);
        await port.ask({ take: { file: k, ...read } }, [read.x.buffer]);
      })();
      load.catch(() => port.files.delete(k));
    }
    port.files.set(k, load);
    return load;
  });
  await Promise.all(loads);
  const units = job.units.map((u) => ({ ...u, oto: { ...u.oto, file: key(u.oto.file) }, other: u.other && { ...u.other, file: key(u.other.file) } }));
  const sung = port.ask({ job: { ...job, units } });
  // Messages arrive in order, so nothing is dropped before it was sung.
  const drop = [];
  while (port.files.size > Math.max(PB_KEEP, names.length)) {
    const oldest = port.files.keys().next().value;
    port.files.delete(oldest);
    drop.push(oldest);
  }
  if (drop.length) port.ask({ drop }).catch(() => {});
  return sung;
}

// The plan's clauses in time order, as jobs. English comes one sentence at a
// time, each with the prosody the model gives it; the next sentence is asked
// for early.
async function* pbJobs(api, plan, b, shift, asked) {
  if (!plan.sentences) {
    for (const p of new Set(plan.notes.map((n) => n.part))) {
      const job = psJob(plan, p, b.oto, b.profile.name, shift);
      if (job) yield job;
    }
    return;
  }
  let t = 120;
  for (let i = 0; i < plan.sentences.length; i++) {
    const prosody = await asked;
    const next = plan.sentences[i + 1];
    asked = next && prAsk(api, next, 4000);
    const said = plan.plan(i, t, prosody);
    for (const p of new Set(said.notes.map((n) => n.part))) {
      const job = psJob(said, p, b.oto, b.profile.name, shift);
      if (job) yield job;
    }
    t = said.end;
  }
}

export const pbHz = (language, shift) => 440 * 2 ** ((PB_HOME[language] + shift - 69) / 12);

// Speaks a plan. Resolves `ready` at the first sound.
export function pbSpeak(api, bank, plan, playback) {
  let cancelled = false;
  let started;
  const ready = new Promise((res, rej) => { started = { res, rej }; });
  const release = pbHold();
  // The first message also waits for the model to load, but not for long.
  const asked = plan.sentences && prAsk(api, plan.sentences[0], 2500);
  const done = (async () => {
    const b = pbBank(bank);
    const shift = await pbShift(bank, b, plan.language);
    const hz = pbHz(plan.language, shift);
    let late = 0;
    let first = true;
    const jobs = pbJobs(api, plan, b, shift, asked);
    // The next clause is sung while this one plays.
    const pull = async () => {
      const { value: job, done: over } = await jobs.next();
      return over ? null : { start: job.start, pcm: await pbSing(api, bank, job, hz) };
    };
    for (let turn = await pull(); turn && !cancelled; turn = await pull()) {
      if (!first) late = Math.max(late, playback.positionMs() + 100 - turn.start);
      first = false;
      playback.schedule(turn.start + late, turn.pcm);
      started.res();
    }
  })().finally(() => { release(); if (plan.sentences) prRest(); });
  done.then(() => started.res(), (e) => started.rej(e));
  ready.catch(() => {});
  return { ready, done, cancel: () => { cancelled = true; } };
}
