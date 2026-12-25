import { tetoText } from "./strings.js";
import { psAuto, psReach } from "./psola.js";
import { uxText } from "./ustx.js";
// Spoken messages as OpenUtau projects. Every recording the engine would play
// becomes a note with its alias as the lyric, so the project needs the same
// voicebank but no phonemizer. At 125 bpm a tick is a millisecond.

const EX_CURVES = { dyn: ["dynamics (curve)", -240, 120], pitd: ["pitch deviation (curve)", -1200, 1200] };
const EX_GRID = 5; // ticks between the points of a curve

// Takes `jobs` of psJob, in time order. Returns the text of a .ustx file.
export function exProject(jobs, { name, singer }) {
  const start = jobs[0].start - 100;
  const notes = [], pitch = [], loud = [];
  jobs.forEach(({ start: from, units, close }) => {
    const reach = psReach(units.map((u) => ({ ...u, take: { x: [], marks: [], periods: [] } })));
    units.forEach((u, k) => {
      const next = units[k + 1];
      const at = Math.round(from + u.at - start), stop = Math.round(from + u.at + u.dur - start);
      const until = next ? Math.round(from + next.at - start) : Infinity;
      // Where the engine has one sound run into the next, so do the notes.
      const end = next && until - stop < 5 ? until : Math.min(stop, until);
      notes.push({ at, dur: Math.max(1, end - at), alias: u.stored ?? u.alias, gain: u.gain ?? 1, oto: u.oto, lead: reach[k].preutterance, overlap: reach[k].joined ? reach[k].overlap : null });
    });
    const last = units[units.length - 1];
    const a = from + units[0].at - reach[0].preutterance - start, b = from + last.at + last.dur - start;
    pitch.push([a, b, (t) => job69(jobs, t + start)]);
    if (close) {
      const c = (t) => from + t - start;
      loud.push([a, 0], [c(close.from), 0], [c(close.end), -10 * (close.db ?? 10)], [Math.max(c(close.end) + 5, Math.min(b, c(close.end) + close.tail)), -240]);
    }
  });
  // One tone for all: the speech melody is the pitch curve alone.
  const heard = pitch.flatMap(([a, b, f]) => Array.from({ length: Math.ceil((b - a) / 20) }, (_, i) => f(a + i * 20))).sort((p, q) => p - q);
  const tone = Math.min(107, Math.max(24, Math.round(heard[heard.length >> 1] ?? 60)));
  const xs = [], ys = [];
  for (const [a, b, f] of pitch)
    for (let t = Math.max(xs.length ? xs[xs.length - 1] + EX_GRID : 0, Math.floor(a / EX_GRID) * EX_GRID); t <= b; t += EX_GRID) {
      xs.push(t);
      ys.push(Math.round(Math.min(1200, Math.max(-1200, (f(t) - tone) * 100))));
    }
  const dx = [], dy = [];
  for (const [t, v] of loud) {
    const x = Math.max(Math.round(t / EX_GRID) * EX_GRID, dx.length ? dx[dx.length - 1] + EX_GRID : 0);
    dx.push(x); dy.push(Math.max(-240, Math.round(v)));
  }
  const q = (s) => JSON.stringify(s), end = notes[notes.length - 1].at + notes[notes.length - 1].dur + 480;
  const lines = [
    `name: ${q(name)}`, `comment: ${q("Made by the Teto TTS plugin for Zam. Pick the voicebank as the singer.")}`,
    "output_dir: Vocal", "cache_dir: UCache", 'ustx_version: "0.6"', "bpm: 125", "beat_per_bar: 4", "beat_unit: 4", "expressions:",
  ];
  for (const [abbr, [title, min, max]] of Object.entries(EX_CURVES))
    lines.push(`  ${abbr}:`, `    name: ${title}`, `    abbr: ${abbr}`, "    type: Curve", `    min: ${min}`, `    max: ${max}`, "    default_value: 0", "    is_flag: false", '    flag: ""');
  lines.push(
    "time_signatures:", "- bar_position: 0", "  beat_per_bar: 4", "  beat_unit: 4", "tempos:", "- position: 0", "  bpm: 125",
    "tracks:", `- singer: ${q(singer)}`, "  phonemizer: OpenUtau.Core.DefaultPhonemizer", "  renderer_settings:", "    renderer: WORLDLINE-R",
    "  track_name: Speech", "  track_color: Blue", "  mute: false", "  solo: false", "  volume: 0", "  pan: 0",
    "voice_parts:", `- duration: ${end}`, `  name: ${q(name)}`, '  comment: ""', "  track_no: 0", "  position: 0", "  notes:",
  );
  notes.forEach((n, k) => {
    const p = notes[k - 1];
    const auto = psAuto(n.oto, 1, n.at, p && { at: p.at, dur: p.dur });
    const more = [Math.round(n.lead - auto.lead), n.overlap === null ? 0 : Math.round(n.overlap - auto.overlap)];
    lines.push(`  - position: ${n.at}`, `    duration: ${n.dur}`, `    tone: ${tone}`, `    lyric: ${q(n.alias)}`,
      "    pitch:", "      data:", "      - {x: 0, y: 0, shape: io}", "      - {x: 0, y: 0, shape: io}", "      snap_first: true",
      "    vibrato: {length: 0, period: 175, depth: 25, in: 10, out: 10, shift: 0, drift: 0}");
    lines.push(n.gain === 1 ? "    phoneme_expressions: []" : `    phoneme_expressions:\n    - {index: 0, abbr: vol, value: ${Math.round(Math.min(2, n.gain) * 100)}}`);
    lines.push(more[0] || more[1] ? `    phoneme_overrides:\n    - {index: 0, preutter_delta: ${more[0]}, overlap_delta: ${more[1]}}` : "    phoneme_overrides: []");
  });
  lines.push("  curves:");
  const curve = (abbr, x, y) => x.length && lines.push(`  - xs: [${x.join(", ")}]`, `    ys: [${y.join(", ")}]`, `    abbr: ${abbr}`);
  curve("dyn", dx, dy);
  curve("pitd", xs, ys);
  lines.push("wave_parts: []", "");
  return lines.join("\n");
}

// The pitch at a time of the plan, as a MIDI number.
function job69(jobs, t) {
  let j = jobs[0];
  for (const k of jobs) if (k.start <= t + 60) j = k;
  const hz = j.f0[Math.min(j.f0.length - 1, Math.max(0, Math.round((t - j.start) / 2)))];
  return 69 + 12 * Math.log2(hz / 440);
}

// Hands a file to the user. Android and iOS have no downloads of their own.
async function exSave(api, blob, name) {
  const saver = globalThis.Capacitor?.isNativePlatform?.() && globalThis.Capacitor.Plugins?.MediaSaver;
  if (saver) {
    const data = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result.slice(r.result.indexOf(",") + 1));
      r.onerror = () => rej(new Error(tetoText("saveFailed")));
      r.readAsDataURL(blob);
    });
    await saver.save({ data, filename: name, mimeType: blob.type });
    api.ui.notify({ title: "Teto TTS", body: tetoText("savedTo", { name }) });
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Saves what a message says as a project.
export async function exMessage(api, { text, language, choice, tempo }) {
  try {
    const natural = language === "en" && !!api.settings.get("naturalProsody", true);
    if (natural) prStart(api);
    const bank = await IE(api, choice);
    const plan = pbPlan(bank, language, text, tempo, natural);
    if (!plan || !(plan.sentences ?? plan.notes).length) throw new Error(tetoText("noVoiceSpeak"));
    const b = pbBank(bank), jobs = [];
    try {
      const shift = await pbShift(bank, b, plan.language);
      for await (const job of pbJobs(api, plan, b, shift, plan.sentences && prAsk(api, plan.sentences[0], 8000))) jobs.push(job);
    } finally { if (plan.sentences) prRest(); }
    if (!jobs.length) throw new Error(tetoText("nothingSpoken"));
    const name = uxText(text).replace(/\s+/g, " ").trim().slice(0, 60);
    const file = name.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 40).trim() || "teto";
    await exSave(api, new Blob([exProject(jobs, { name, singer: "\u91cd\u97f3\u30c6\u30c8\u97f3\u58f0\u30e9\u30a4\u30d6\u30e9\u30ea\u30fc" })], { type: "application/octet-stream" }), `${file}.ustx`);
  } catch (e) {
    console.warn("[teto-tts]", e);
    api.ui.notify({ title: "Teto TTS", body: tetoText("couldNotMake", { reason: e.message ?? e }) });
  }
}
