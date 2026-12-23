import { test } from "vitest";
import assert from "node:assert/strict";
import { sgTiming } from "./sing.js";
import { psNotes } from "./psola.js";

const unit = (alias, base) => ({ alias, base });
const note = { dur: 500, tick: 0, endTick: 480 };

test("what leads to a vowel is counted back from its note", () => {
  const u = sgTiming([unit("- kV", true), unit("V s"), unit("s t"), unit("tI", true), unit("I n-")], [{ at: 0, end: 500, note }, { at: 500, end: 1000, note }], (n) => ({ "s t": 80, tI: 60 })[n.alias] ?? 100);
  assert.deepEqual(u.map((n) => Math.round(n.start_time)), [0, 360, 440, 500, 948]);
  assert.equal(Math.round(u[4].duration), 52); // 50 ticks
});

test("consonants never take more than 0.8 of the note before", () => {
  const u = sgTiming([unit("- V", true), unit("V s"), unit("sI", true)], [{ at: 0, end: 100, note }, { at: 100, end: 500, note }], () => 250);
  assert.deepEqual(u.map((n) => Math.round(n.start_time)), [0, 20, 100]);
});

test("a note reaches back as far as OpenUtau lets it", () => {
  const take = { x: new Float32Array(44100), marks: [], periods: [], level: 0, peak: 0 };
  const oto = { offset: 0, consonant: 150, cutoff: -900, preutterance: 100, overlap: 40 };
  const units = [[0, 750], [750, 50], [800, 500]].map(([at, dur]) => ({ alias: "a", at, dur, oto, take, exact: true, hold: true }));
  const n = psNotes(units, () => 200, null);
  assert.equal(n[1].preutterance, 100);
  // 60 ms before the overlap, but only half of 50 may be taken: 25 / 60 of all.
  assert.ok(Math.abs(n[2].preutterance - 41.67) < 0.01);
  assert.ok(Math.abs(n[2].overlap - 16.67) < 0.01);
});
