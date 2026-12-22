import { test } from "vitest";
import assert from "node:assert/strict";
import { uxYaml, uxSong, uxPitch } from "./ustx.js";

const near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
const song = (notes, head = "bpm: 120", more = "") => `\uFEFFname: T\r\n${head}\ntracks:\n- singer: s\n  mute: false\n  volume: -3\nvoice_parts:\n- track_no: 0\n  position: 480\n  notes:\n${notes.map(([at, dur, tone, lyric, rest = ""]) => `  - position: ${at}\n    duration: ${dur}\n    tone: ${tone}\n    lyric: ${lyric}\n${rest}`).join("")}${more}`;
const pitch = (points, snap = false) => `    pitch:\n      data:\n${points.map((p) => `      - ${p}\n`).join("")}      snap_first: ${snap}\n`;

test("yaml", () => {
  const y = uxYaml(`a: 'it''s'\nb: "x\\u0041\\n"\nc: {x: -40, y: [1, 'q, r'], z: {k: v}}\nd: []\ne:\nf: |-\n  one\n   two\ng: # note\n- 1\n- - 2\n  - 3\n- k: v\n  l: w\nh: no\ni: ~\n"-": +~\n`);
  assert.equal(y.a, "it's"); assert.equal(y.b, "xA\n"); assert.equal(y.c.x, "-40"); assert.deepEqual(y.c.y, ["1", "q, r"]); assert.equal(y.c.z.k, "v");
  assert.deepEqual(y.d, []); assert.equal(y.e, null); assert.equal(y.f, "one\n two");
  assert.deepEqual(y.g.slice(0, 2), ["1", ["2", "3"]]); assert.equal(y.g[2].l, "w");
  assert.equal(y.h, "no"); assert.equal(y.i, "~"); assert.equal(y["-"], "+~");
});
test("lyrics survive", () => {
  const all = ["la", '"-"', "+", "+~", "n", "y", "no", "'1'", "a ka", "hh", "\u304b"];
  assert.deepEqual(uxSong(song(all.map((l, i) => [i * 480, 480, 60, l]))).parts[0].notes.map((n) => n.lyric), ["la", "-", "+", "+~", "n", "y", "no", "1", "a ka", "hh", "\u304b"]);
});
test("tempo", () => {
  const a = uxSong(song([[0, 480, 60, "la"]])).parts[0].notes[0];
  near(a.at, 500); near(a.dur, 500);
  const b = uxSong(song([[0, 960, 60, "la"]], "tempos:\n- position: 0\n  bpm: 120\n- {position: 960, bpm: 60}")).parts[0].notes[0];
  near(b.at, 500); near(b.dur, 1500);
});
test("pitch", () => {
  const at = (shape, t) => uxPitch(uxSong(song([[0, 480, 60, "la"], [480, 480, 62, "la", pitch([`{x: -100, y: 0, shape: ${shape}}`, "{x: 100, y: 0, shape: io}"], true)]])).parts[0])(t);
  near(at("l", 1000), 61); near(at("io", 1000), 61); near(at("io", 950), 60.293); near(at("i", 1000), 60.586); near(at("o", 1000), 61.414);
  near(at("io", 700), 60); near(at("io", 1300), 62); near(at("l", 0), 60); near(at("l", 99999), 62);
  const v = uxPitch(uxSong(song([[0, 960, 60, "la", "    vibrato: {length: 50, period: 100, depth: 50, in: 0, out: 0, shift: 0, drift: 0}\n"]])).parts[0]);
  near(v(700), 60); near(v(1025), 60.5); near(v(1075), 59.5);
  const p = uxPitch(uxSong(song([[0, 960, 60, "la"]], undefined, "  curves:\n  - xs:\n    - 0\n    - 480\n    ys:\n    - 0\n    - 100\n    abbr: pitd\n")).parts[0]);
  near(p(750), 60.5); near(p(1200), 60);
});
test("hostile files", () => {
  const fails = (t) => assert.throws(() => uxSong(t), (e) => e.constructor === Error && e.message.length < 100);
  for (const t of ["", "hello", "\0\x01\xff", "[1, 2", "a: b\n - c\n:::", "{".repeat(1e5), "- ".repeat(1e5) + "x", "a: 'open", "x".repeat(53e6), "voice_parts: 3"]) fails(t);
  fails(Array.from({ length: 200 }, (_, i) => " ".repeat(i) + "a:").join("\n"));
  uxYaml("__proto__:\n  polluted: 1\nc: {__proto__: {polluted: 1}}");
  assert.equal({}.polluted, undefined);
  const s = uxSong(song([[0, 1e300, 60, "la"], [0, 480, "NaN", "la"], [0, -5, 60, "la"], [1, 480, 1e9, "la"]]));
  for (const n of s.parts[0].notes) assert.ok(Number.isFinite(n.at + n.dur + n.tone) && n.tone <= 127);
  const cut = song([[0, 480, 60, "la", pitch(["{x: 1, y: 2, shape: io}"])]]);
  for (let i = 0; i < cut.length; i++) try { uxSong(cut.slice(0, i)); } catch (e) { assert.equal(e.constructor, Error); }
  assert.throws(() => uxSong(song(Array.from({ length: 100001 }, (_, i) => [i, 1, 60, "a"]))), /too many/);
});
test("tab after a colon", () => assert.equal(uxYaml("a:\t1\nb: 'x: y'\nc: p: q\n").a, "1"));
