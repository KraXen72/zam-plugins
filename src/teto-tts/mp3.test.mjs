import { test } from "vitest";
import assert from "node:assert/strict";
import { m3Limiter } from "./mp3.js";

test("the limiter keeps peaks down, loses nothing and leaves quiet sound alone", () => {
  for (const loud of [0.5, 0.95, 2.5]) {
    const x = Float32Array.from({ length: 50001 }, (_, i) => Math.sin(i / 7) * (i > 20000 && i < 30000 ? loud : 0.3));
    const limit = m3Limiter(1), out = [];
    for (let i = 0; i < x.length; i += 7001) out.push(...limit([x.slice(i, i + 7001)], i + 7001 >= x.length)[0]);
    assert.equal(out.length, x.length);
    const top = out.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
    assert.ok(top <= 0.8901, `peak ${top}`);
    if (loud === 0.5) assert.ok(out.every((v, i) => Math.abs(v - x[i]) < 1e-6));
    else assert.ok(Math.abs(out[1000] - x[1000]) < 1e-6);
  }
});
