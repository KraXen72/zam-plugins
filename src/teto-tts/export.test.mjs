import { test } from "vitest";
import assert from "node:assert/strict";
import { exProject } from "./export.js";
import { uxSong } from "./ustx.js";
import { sgPlan } from "./sing.js";

test("speech written as a project reads back as the same recordings", () => {
  const oto = { file: "a.wav", offset: 0, consonant: 100, cutoff: -500, preutterance: 60, overlap: 20 };
  const units = [["- tu", 100, 200], ["u b", 300, 80], ["blu", 380, 300]].map(([alias, at, dur]) => ({ alias, stored: alias, at, dur, oto, gain: 1 }));
  const text = exProject([{ start: 50, units, f0: new Float32Array(600).fill(262), close: { from: 500, end: 680, tail: 75, db: 7 } }], { name: 'say "hi": #1', singer: "Teto" });
  const song = uxSong(text), [part] = song.parts;
  assert.equal(song.name, 'say "hi": #1');
  assert.deepEqual(part.notes.map((n) => [n.lyric, Math.round(n.dur)]), [["- tu", 200], ["u b", 80], ["blu", 300]]);
  const plan = sgPlan(part, "en", { lookup: () => null, profile: { name: (a) => a, style: "xsampa" }, skipped: new Set(), track: song.tracks[0] });
  assert.deepEqual(plan.notes.map((n) => n.alias), ["- tu", "u b", "blu"]);
  assert.ok(Math.abs(plan.f0(plan.notes[1].start_time) - 262) < 1);
});
