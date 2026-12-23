// Plays a .ustx project in a chat message: a play button, a seek bar, the time
// and a volume, like Zam's own MIDI player.
const SO_MAX = 50 * 1024 * 1024;
const SO_AHEAD = 12000; // ms of song kept ready
let soNow = null; // the song that is playing

// The parts that sound.
function soParts(song) {
  const solo = song.tracks.some((t) => t.solo);
  return song.parts.filter((p) => p.notes.length && !song.tracks[p.track]?.mute && (!solo || song.tracks[p.track]?.solo));
}

// The song's phrases as engine jobs, in time order. A large project takes
// seconds, so the page gets a turn now and then.
// `banks`: language -> bank of pbBank.
export async function soJobs(song, banks, lookup, skipped) {
  const jobs = [];
  let turn = performance.now();
  for (const part of soParts(song)) {
    const track = song.tracks[part.track] ?? {};
    const language = sgLanguage(song, part), b = banks[language];
    if (!b) continue;
    const plan = sgPlan(part, language, { lookup, profile: b.profile, skipped, track, oto: b.oto });
    // OpenUtau's fader: it falls faster below -16 dB and ends at -24.
    const db = Math.min(12, track.volume ?? 0);
    const level = db <= -24 ? 0 : 10 ** ((db < -16 ? db * 2 + 16 : db) / 20);
    if (!level) continue;
    const tremble = uxTremble(part);
    const dyn = part.curves?.dyn ?? [];
    const phrases = new Map();
    for (const n of plan.notes) {
      if (!phrases.has(n.part)) phrases.set(n.part, []);
      phrases.get(n.part).push(n);
    }
    for (const [p, notes] of phrases) {
      if (performance.now() - turn > 30) {
        await m3Turn();
        turn = performance.now();
      }
      const job = psJob({ ...plan, notes }, p, b.oto, b.choose ?? b.profile.name, 0, plan.tone);
      if (!job) continue;
      const last = job.units[job.units.length - 1];
      jobs.push({ job, language, level, dyn, tremble, pan: (track.pan ?? 0) / 100, start: job.start, end: job.start + last.at + last.dur });
    }
  }
  return jobs.sort((x, y) => x.start - y.start);
}

// The dynamics curve (tenths of a dB) drawn on a phrase.
export function soDynamics(pcm, { start, dyn, level, tremble }) {
  let i = dyn.length ? uxFind(dyn, (p) => p[0], start) : 0;
  const at = (ms) => (tremble ? tremble(ms) : 1) * drawn(ms);
  const drawn = (ms) => {
    if (!dyn.length || ms < dyn[0][0] || ms > dyn[dyn.length - 1][0]) return level;
    while (i + 2 < dyn.length && dyn[i + 1][0] < ms) i++;
    const [a, b] = [dyn[i], dyn[Math.min(i + 1, dyn.length - 1)]];
    const v = b[0] > a[0] ? a[1] + ((b[1] - a[1]) * (ms - a[0])) / (b[0] - a[0]) : a[1];
    return level * (v <= -240 ? 0 : 10 ** (v / 200));
  };
  const hop = 128;
  let g0 = at(start);
  for (let x = 0; x < pcm.length; x += hop) {
    const g1 = at(start + ((x + hop) / 44100) * 1000);
    for (let k = 0; k < hop && x + k < pcm.length; k++) pcm[x + k] *= g0 + ((g1 - g0) * k) / hop;
    g0 = g1;
  }
  return pcm;
}

// Many voices at once need room, or the limiter squeezes them.
export function soRoom(jobs) {
  const edges = jobs.flatMap((j) => [[j.start, 1], [j.end, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let most = 1, now = 0;
  for (const [, d] of edges) most = Math.max(most, (now += d));
  return 2 / (1 + Math.sqrt(most));
}

// jobs -> a player. `on` gets { time, state } as it plays.
// `ctx` comes from the click: some browsers only let a click start sound.
export function soPlayer(ctx, sing, jobs, durationMs, on) {
  let gain = null, t0 = 0, from = 0, state = "paused", closed = false;
  let timer = 0, pumping = false, turn = 0, volume = 1;
  const room = soRoom(jobs);
  const ready = new Map(); // job -> AudioBuffer
  let live = new Map(); // job -> source
  const time = () => (ctx && live.size + (state === "paused" ? 0 : 1) ? Math.min(durationMs, from + Math.max(0, ctx.currentTime - t0) * 1000) : from);
  const say = () => on({ time: time(), state });
  const silence = () => { for (const s of live.values()) { try { s.stop(); } catch { /* not started */ } s.disconnect(); } live = new Map(); };
  // One node per position left or right.
  const sides = new Map();
  const side = (pan) => {
    let node = sides.get(pan);
    if (!node && ctx.createStereoPanner) {
      node = ctx.createStereoPanner();
      node.pan.value = Math.max(-1, Math.min(1, pan));
      // It takes 3 dB off, which a track in the middle does not lose.
      const level = ctx.createGain();
      level.gain.value = Math.SQRT2;
      node.connect(level).connect(gain);
      sides.set(pan, node);
    }
    return node ?? gain;
  };
  const schedule = (j) => {
    const buffer = ready.get(j);
    if (live.has(j) || !buffer) return;
    const when = t0 + (j.start - from) / 1000, late = ctx.currentTime - when;
    if (late >= buffer.duration) return;
    const s = ctx.createBufferSource();
    s.buffer = buffer;
    s.connect(j.pan ? side(j.pan) : gain);
    s.start(Math.max(when, ctx.currentTime), Math.max(0, late));
    live.set(j, s);
  };
  const pump = async () => {
    if (pumping) return;
    pumping = true;
    const mine = turn;
    try {
      while (!closed && state !== "paused" && mine === turn) {
        const now = time();
        for (const j of ready.keys()) if (j.end < now - 30000 || j.start > now + 60000) ready.delete(j);
        const next = jobs.find((j) => j.end > now && !ready.has(j));
        if (!next || next.start > now + SO_AHEAD) break;
        const pcm = await sing(next);
        if (closed || !ctx) return;
        const buffer = ctx.createBuffer(1, Math.max(1, pcm.length), 44100);
        buffer.getChannelData(0).set(pcm);
        ready.set(next, buffer);
        if (mine === turn && state !== "paused") schedule(next);
      }
    } catch (e) {
      if (!closed) { pause(); on({ time: time(), state: "failed", error: e }); }
    } finally {
      pumping = false;
      if (mine !== turn && state !== "paused") pump();
    }
  };
  // Runs while playing: waits where the engine has not caught up yet.
  const tick = () => {
    const now = time();
    if (now >= durationMs - 5) { pause(); from = 0; on({ time: durationMs, state: "ended" }); return; }
    const gap = jobs.find((j) => j.end > now && j.start < now + 120 && !ready.has(j));
    if (gap) { state = "waiting"; if (ctx.state === "running") ctx.suspend(); }
    else if (state === "waiting") { state = "playing"; ctx.resume(); }
    pump();
    say();
  };
  const begin = () => {
    turn++;
    silence();
    t0 = ctx.currentTime + 0.05;
    for (const j of ready.keys()) if (j.end > from) schedule(j);
  };
  function pause() {
    if (state === "paused") return;
    from = time();
    state = "paused";
    turn++;
    clearInterval(timer);
    silence();
    ctx?.suspend();
    if (soNow === me) soNow = null;
    me.release?.();
    say();
  }
  const me = {
    play() {
      if (closed || state !== "paused") return;
      soNow?.pause();
      soNow = me;
      if (!gain) {
        gain = ctx.createGain();
        const limit = ctx.createDynamicsCompressor();
        limit.threshold.value = -6;
        limit.ratio.value = 12;
        limit.attack.value = 0.003;
        gain.gain.value = volume * room;
        gain.connect(limit).connect(ctx.destination);
      }
      me.release = pbHold();
      state = "waiting";
      begin();
      timer = setInterval(tick, 100);
      tick();
    },
    pause,
    seek(ms) {
      from = Math.min(durationMs, Math.max(0, ms));
      if (state !== "paused") { begin(); tick(); } else say();
    },
    setVolume(v) { volume = v; if (gain) gain.gain.value = v * room; },
    get playing() { return state !== "paused"; },
    close() { pause(); closed = true; ready.clear(); ctx?.close(); ctx = null; },
  };
  return me;
}

const soClock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

// Zam keeps one volume for all its media players; this one follows it.
const SO_VOLUME = "settings:mediaVolume";
function soVolume() {
  try {
    const v = JSON.parse(localStorage.getItem(SO_VOLUME));
    if (v.volume >= 0 && v.volume <= 1) return v.muted ? 0 : v.volume;
  } catch { /* none saved */ }
  return 1;
}

const soBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "")), (c) => c.charCodeAt(0));

// The file `name` of a message, as text. A gallery message holds several files
// and `getMedia` only knows the message's own; `nth` tells files of one name apart.
export async function soFetch(api, { roomId, eventId, name, nth }) {
  const large = "This project is too large to sing.";
  const content = api.matrix.getEvent(roomId, eventId)?.content;
  if (!Array.isArray(content?.itemtypes)) {
    if (content?.info?.size > SO_MAX) throw new Error(large);
    const { blob } = await api.matrix.getMedia(roomId, eventId);
    if (blob.size > SO_MAX) throw new Error(large);
    return blob.text();
  }
  const files = content.itemtypes.filter((f) => (f?.itemtype === "m.file" || f?.itemtype === "m.audio") && (f.filename || f.body) === name);
  const item = files[nth] ?? files[0];
  const mxc = item?.file?.url ?? item?.url;
  if (!mxc) throw new Error("This file could not be found in the message.");
  if (item.info?.size > SO_MAX) throw new Error(large);
  // Despite its name this fetches any file, exactly as the server has it.
  const got = await (await fetch(await api.matrix.getImageUrl(mxc))).arrayBuffer();
  if (got.byteLength > SO_MAX) throw new Error(large);
  if (!item.file) return new TextDecoder().decode(got);
  const { key, iv, hashes } = item.file;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", got));
  const want = soBytes(hashes?.sha256 ?? "");
  if (want.length !== hash.length || want.some((b, i) => b !== hash[i])) throw new Error("This file was damaged on its way here.");
  const aes = await crypto.subtle.importKey("jwk", { kty: "oct", k: key.k, alg: "A256CTR", ext: true }, "AES-CTR", false, ["decrypt"]);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-CTR", counter: soBytes(iv), length: 64 }, aes, got));
}

// Teto's other voice colors (strain, shout, whisper ..) are a voicebank of
// their own, fetched when someone asks for them.
const SO_COLORS = "song-colors";
async function soAddColors(api) {
  const bytes = await tfGet(api, "colors", (x) => tfCheck("colors", x));
  HH.set(SO_COLORS, AE(bytes, SO_COLORS));
}
// The colors a song asks for that `b` does not have.
function soMissing(song, b) {
  const missing = new Set();
  for (const p of soParts(song)) {
    if (sgLanguage(song, p) !== "ja") continue;
    const names = song.tracks[p.track]?.colors ?? [];
    for (const n of p.notes) for (const v of [...(n.exp.clr ?? []), ...(p.curves.xsy?.some((q) => q[1] > 0) ? n.exp.clry ?? [] : [])]) if (v && names[v] && !b.rows.some((r) => r[0] === names[v])) missing.add(names[v]);
  }
  return missing;
}

// The bank for a language: the user's own if it can sing it, else Teto's.
async function soBank(api, language) {
  const set = r0(api);
  if (language === "ja") {
    try {
      const bytes = HH.has(SO_COLORS) ? null : await wH(SO_COLORS);
      if (bytes) HH.set(SO_COLORS, AE(bytes, SO_COLORS));
      const bank = await HH.get(SO_COLORS);
      if (bank) return { bank, b: pbBank(bank) };
    } catch (e) {
      HH.delete(SO_COLORS);
      console.warn("[teto-tts] voice colors:", e);
    }
  }
  for (const bank of set.bank === "url" ? ["url", "auto"] : ["auto"]) {
    const choice = mA({ ...set, bank }, language);
    if (!choice) continue;
    const got = await IE(api, choice), b = pbBank(got);
    if (b.profile && (b.profile.language === "ja") === (language === "ja")) return { bank: got, b };
  }
  throw new Error("No voicebank here can sing this project's lyrics.");
}

// Draws the player into `el`; returns its cleanup.
// `where()` names the file when it is needed, see soFetch.
export function soMount(api, el, where) {
  const make = (tag, cls, props) => Object.assign(document.createElement(tag), { className: cls }, props);
  const box = make("div", "flex items-center gap-2 w-full min-w-0");
  box.style.minHeight = "28px";
  const seek = make("input", "flex-1 min-w-0 h-1 accent-zam-accent cursor-pointer", { type: "range", min: "0", max: "1", step: "100", value: "0", disabled: true });
  seek.setAttribute("aria-label", "Seek");
  const button = make("button", "w-7 h-7 rounded-full bg-zam-accent flex-shrink-0 flex items-center justify-center", { type: "button" });
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("class", "w-3.5 h-3.5 text-white");
  icon.setAttribute("fill", "currentColor");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  icon.append(path);
  button.append(icon);
  const label = make("span", "text-zam-textMuted text-xs tabular-nums min-w-0", { textContent: "Sing with Teto" });
  const loud = make("input", "w-16 flex-shrink-0 h-1 accent-zam-accent cursor-pointer", { type: "range", min: "0", max: "1", step: "0.01", value: String(soVolume()) });
  loud.setAttribute("aria-label", "Volume");
  const save = make("button", "ml-auto flex-shrink-0 text-xs font-semibold text-zam-textMuted hover:text-zam-textPrimary", { type: "button", title: "Save as MP3", textContent: "MP3" });
  save.setAttribute("aria-label", "Save as MP3");
  // How far a file is, or why there is none.
  const note = make("div", "text-zam-textMuted text-xs");
  note.setAttribute("role", "status");
  // The sliders wait until there is a song for them.
  const sliders = (on) => { seek.style.display = loud.style.display = on ? "" : "none"; };
  sliders(false);
  box.append(button, seek, label, loud, save);
  el.append(box);

  // Shown when the song uses voice colors that are not here.
  let more = null;
  const offer = (missing) => {
    more?.remove();
    more = null;
    if (!missing.size) return;
    const names = [...missing].map((n) => n.split(" - ").pop()).join(", ");
    more = make("button", "block text-zam-textMuted text-xs underline text-left", { type: "button", textContent: `Get voice colors (${names})\u2026`, title: `Downloads ${Math.round(TF_FILES.colors.size / 1e6)} MB from Teto's official site and keeps about 26 MB on this device.` });
    more.onclick = async () => {
      more.disabled = true;
      try {
        await soAddColors(api);
        more?.remove();
        more = null;
        // The next press sings with them.
        player?.close();
        player = null;
        ctx = null;
        parsed = null;
        sliders(false);
        label.textContent = "Voice colors added";
      } catch (e) {
        if (!(e instanceof TfCancelled)) console.warn("[teto-tts] voice colors:", e);
        if (more) more.disabled = false;
      }
    };
    el.append(more);
  };

  let player = null, ctx = null, loading = null, closed = false, dragging = false, total = 0;
  const draw = (on) => {
    path.setAttribute("d", on ? "M6 5h4v14H6zM14 5h4v14h-4z" : "M8 5v14l11-7z");
    button.setAttribute("aria-label", on ? "Pause" : "Play");
  };
  draw(false);
  // The song as jobs and a way to sing them, for playing and for saving.
  let parsed = null;
  const prepare = (say) => (parsed ??= read(say).catch((e) => { parsed = null; throw e; }));
  const read = async (say) => {
    say("Loading\u2026");
    const song = uxSong(await soFetch(api, where()));
    const languages = new Set(soParts(song).map((p) => sgLanguage(song, p)));
    if (!languages.size) throw new Error("There is nothing to sing in this project.");
    say("Loading voicebank\u2026");
    const banks = {}, singers = {};
    for (const language of languages) {
      const { bank, b } = await soBank(api, language);
      banks[language] = b;
      singers[language] = { bank, b, hz: pbHz(language, await pbShift(bank, b, language)) };
    }
    const skipped = new Set();
    const jobs = await soJobs(song, banks, (w) => oA(w, "hand-first"), skipped);
    if (!jobs.length) throw new Error("There is nothing to sing in this project.");
    if (singers.ja && !closed) offer(soMissing(song, singers.ja.b));
    if (skipped.size) box.title = `Not in the dictionary: ${[...skipped].slice(0, 12).join(", ")}`;
    const sing = async (j, by = pbSing) => {
      const { bank, b, hz } = singers[j.language];
      return soDynamics(await by(api, bank, j.job, hz, b.many), j);
    };
    return { jobs, sing, total: Math.max(...jobs.map((j) => j.end)) + 200 };
  };
  const load = async () => {
    const song = await prepare((t) => { label.textContent = t; });
    if (closed) return null;
    total = song.total;
    seek.max = String(total);
    seek.disabled = false;
    sliders(true);
    return soPlayer(ctx, song.sing, song.jobs, total, ({ time, state, error }) => {
      if (closed) return;
      draw(state === "playing" || state === "waiting");
      if (!dragging) seek.value = String(time);
      label.style.opacity = state === "waiting" ? "0.5" : "";
      label.textContent = error ? error.message : `${soClock(time)} / ${soClock(total)}`;
      if (error) console.warn("[teto-tts] song:", error);
      sliders(!error);
    });
  };
  button.onclick = async () => {
    if (player) { if (player.playing) player.pause(); else { gH(); player.play(); } return; }
    if (loading) return;
    if (!ctx) {
      ctx = new AudioContext();
      ctx.resume();
    }
    loading = load();
    try {
      player = await loading;
      if (closed) { player?.close(); return; }
      player.setVolume(Number(loud.value));
      gH();
      player.play();
    } catch (e) {
      console.warn("[teto-tts] song:", e);
      label.textContent = e.message || "This project could not be read.";
    } finally { loading = null; }
  };
  // Pressed again while it works, it stops.
  let saving = null;
  save.onclick = async () => {
    if (saving) { saving.stop = true; note.textContent = "Stopping\u2026"; return; }
    const mine = (saving = { stop: false });
    const say = (t) => { if (!mine.stop && !closed) note.textContent = t; };
    save.title = save.textContent = "Stop";
    save.setAttribute("aria-label", "Stop saving");
    el.append(note);
    let team = null, release = null;
    try {
      const { name } = where();
      const song = await prepare(say);
      const wasm = await api.assets.get("engine/mp3.wasm");
      team = await pbTeam(api);
      if (!team) release = pbHold();
      const parts = await m3Song(song.jobs, team ? (j) => song.sing(j, team.sing) : song.sing, song.total, wasm, (share) => {
        say(`Making the MP3: ${Math.floor(share * 100)}%`);
        return !mine.stop && !closed;
      }, team ? team.size * 2 : 1);
      if (parts) await exSave(api, new Blob(parts, { type: "audio/mpeg" }), name.replace(/\.ustx$/i, "") + ".mp3");
      note.remove();
    } catch (e) {
      console.warn("[teto-tts] mp3:", e);
      note.textContent = e.message || "The MP3 could not be made.";
    } finally {
      team?.close();
      release?.();
      saving = null;
      save.title = "Save as MP3";
      save.textContent = "MP3";
      save.setAttribute("aria-label", "Save as MP3");
    }
  };
  seek.onpointerdown = () => { dragging = true; };
  seek.oninput = () => { label.textContent = `${soClock(Number(seek.value))} / ${soClock(total)}`; };
  seek.onchange = () => { dragging = false; player?.seek(Number(seek.value)); };
  loud.oninput = () => {
    player?.setVolume(Number(loud.value));
    try { localStorage.setItem(SO_VOLUME, JSON.stringify({ volume: Number(loud.value), muted: false })); } catch { /* storage is full */ }
  };
  return () => { closed = true; if (player) player.close(); else ctx?.close(); more?.remove(); note.remove(); box.remove(); };
}

// Puts the player inside the card of every .ustx file in chat, on a row of its
// own below the name. Cards are found by the file name on them.
export function soRegister(api) {
  const names = "p.truncate";
  api.dom?.observe(`[data-event-id] ${names}`, {
    added(label) {
      const name = label.textContent.trim();
      if (!/\.ustx$/i.test(name)) return;
      const card = label.closest(".max-w-sm");
      const row = label.closest("[data-event-id]");
      if (!card || !row) return;
      const el = document.createElement("div");
      el.style.cssText = "flex:0 0 100%;min-width:0";
      // A single file's card is one row of parts, a gallery's a column.
      const wrap = getComputedStyle(card).flexDirection === "row" ? api.dom.style(card, { "flex-wrap": "wrap" }) : null;
      card.append(el);
      const clean = soMount(api, el, () => {
        const list = card.closest("ul");
        const same = list && row.contains(list) ? [...list.querySelectorAll(names)].filter((p) => p.textContent.trim() === name) : [label];
        return { roomId: api.navigation.getActiveRoomId(), eventId: row.dataset.eventId, name, nth: Math.max(0, same.indexOf(label)) };
      });
      return () => { clean(); el.remove(); wrap?.dispose(); };
    },
  });
}
