import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sourceHash } from "./source-hash.mjs";

describe("clips.json", () => {
    it("was recorded from the clips as they are now (if not, run pnpm anim:wyrm-hunt record)", () => {
        const { source } = JSON.parse(readFileSync(new URL("./clips.json", import.meta.url), "utf8"));
        expect(source).toBe(sourceHash());
    });
});
