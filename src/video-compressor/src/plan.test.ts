import { describe, expect, it } from "vitest";
import {
    type CompressSettings,
    fitSize,
    isTooSlow,
    isWorthIt,
    shouldCompress,
    videoBitrate,
} from "./plan";

const settings: CompressSettings = {
    enabled: true,
    minMegabytes: 10,
    quality: "balanced",
    uploadMbps: 20,
};
const video = { name: "clip.mp4", type: "video/mp4", size: 60e6 };

describe("shouldCompress", () => {
    it("takes videos above the size limit", () => {
        expect(shouldCompress(video, settings)).toBe(true);
        expect(shouldCompress({ ...video, size: 9e6 }, settings)).toBe(false);
    });
    it("goes by the extension when the file has no type", () => {
        const untyped = { ...video, type: "" };
        expect(shouldCompress({ ...untyped, name: "a.MKV" }, settings)).toBe(
            true,
        );
        expect(shouldCompress({ ...untyped, name: "a.zip" }, settings)).toBe(
            false,
        );
    });
    it("leaves other files alone, and everything when switched off", () => {
        const gif = { ...video, name: "a.gif", type: "image/gif" };
        expect(shouldCompress(gif, settings)).toBe(false);
        expect(shouldCompress(video, { ...settings, enabled: false })).toBe(
            false,
        );
    });
});

describe("fitSize", () => {
    it.each([
        ["4K", 3840, 2160, 1920, 1080],
        ["portrait phone", 1440, 3120, 886, 1920],
        ["4:3", 2048, 1536, 1440, 1080],
        ["smaller than the limit", 1280, 720, 1280, 720],
        ["odd sides", 1281, 721, 1282, 722],
    ])("%s", (_name, width, height, outWidth, outHeight) => {
        expect(fitSize(width, height)).toEqual({
            width: outWidth,
            height: outHeight,
        });
    });
});

describe("videoBitrate", () => {
    it("scales with the picture, down to a floor", () => {
        const at = (width: number, height: number) =>
            videoBitrate({ width, height }, "balanced");
        expect(at(1920, 1080)).toBe(3_000_000);
        expect(at(960, 1080)).toBe(1_500_000);
        expect(at(160, 90)).toBe(400_000);
    });
});

describe("isWorthIt", () => {
    it("wants a copy at least a quarter smaller", () => {
        expect(isWorthIt(100, 75)).toBe(true);
        expect(isWorthIt(100, 76)).toBe(false);
    });
});

describe("isTooSlow", () => {
    // at 20 Mbit/s: 24 s for the original, 4 s for the copy
    const base = {
        originalBytes: 60e6,
        compressedBytes: 10e6,
        uploadMbps: 20,
        elapsedSeconds: 5,
    };
    it("compares the compression time left with the upload time it saves", () => {
        expect(isTooSlow({ ...base, fraction: 0.5 })).toBe(false); // 5 s
        expect(isTooSlow({ ...base, fraction: 0.1 })).toBe(true); // 45 s
    });
    it("finishes a copy that is nearly done, however long it took", () => {
        const late = { ...base, elapsedSeconds: 60 };
        expect(isTooSlow({ ...late, fraction: 0.9 })).toBe(false); // 7 s
        expect(isTooSlow({ ...late, fraction: 1 })).toBe(false);
    });
    it("waits for a few seconds of measurements", () => {
        const early = { ...base, elapsedSeconds: 1, fraction: 0.01 };
        expect(isTooSlow(early)).toBe(false);
    });
    it("never gives up when the upload speed is 0", () => {
        const slow = { ...base, fraction: 0.01, uploadMbps: 0 };
        expect(isTooSlow(slow)).toBe(false);
    });
});
