import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { packRecording, unpackRecording } from "./pack-recording.js";
import { pack } from "./recording.js";

const readJson = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const roundTrip = (recording) => unpackRecording(packRecording(recording));

describe("packRecording and unpackRecording", () => {
    it.each(["./clips.json", "./dwarf-falls.json"])("give %s back exactly", (name) => {
        const recording = readJson(name);

        expect(roundTrip(recording)).toEqual(recording);
    });

    it("keep the largest steps a 16-bit number can take", () => {
        const recording = { values: pack([1, -1, 1, 1, -1, -1, 0, 1, -1, 0, 1, -1], 1) };

        expect(roundTrip(recording)).toEqual(recording);
    });

    it("keep names, numbers and short lists as they are", () => {
        // "Spine001" could be base64 too
        const recording = { name: "Spine001", lists: [pack([1], 1), "", pack([0.5, 1, 0.5, 1, 0], 1)], times: [0, 0.033], loop: true, range: null };

        expect(roundTrip(recording)).toEqual(recording);
    });

    it("refuse text that would read as a list", () => {
        expect(() => packRecording({ name: "~4,120" })).toThrow(/cannot hold/);
    });

    it("read a packed recording that lies inside a larger buffer", () => {
        const recording = readJson("./dwarf-falls.json");
        const packed = packRecording(recording);
        const larger = new Uint8Array(packed.length + 13);
        larger.set(packed, 13);

        expect(unpackRecording(larger.subarray(13))).toEqual(recording);
    });
});
