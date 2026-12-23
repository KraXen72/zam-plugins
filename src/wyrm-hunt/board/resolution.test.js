import { describe, expect, it } from "vitest";
import { Resolution } from "./resolution.js";

/**
 * Plays `count` frames whose lengths come from `frameAt(ratio, i)`, so a test can make frames
 * faster at a lower resolution, as on a real screen.
 */
function play(res, frameAt, count) {
    for (let i = 0; i < count; i++) res.sample(frameAt(res.ratio, i));
}

/** A 60 Hz screen whose board misses every refresh above `fits` device pixels per CSS pixel. */
const sixtyHz = (fits) => (ratio) => (ratio > fits ? 30 : 16.7);

/** A 120 Hz screen whose board misses every third refresh above `fits`. */
const oneTwentyHz = (fits) => (ratio, i) => (ratio > fits && i % 3 === 2 ? 16.7 : 8.3);

describe("Resolution", () => {
    it("starts as sharp as the screen, up to 2 device pixels per CSS pixel", () => {
        expect(new Resolution(2.625).ratio).toBe(2);
        expect(new Resolution(1.25).ratio).toBe(1.25);
    });

    it("steps down after two slow batches in a row, until the frames keep up", () => {
        const res = new Resolution(2.625);
        play(res, sixtyHz(1.2), 40);
        expect(res.ratio).toBe(2);
        play(res, sixtyHz(1.2), 40);
        expect(res.ratio).toBe(1.7);
        play(res, sixtyHz(1.2), 800);
        expect(res.ratio).toBe(1.2);
    });

    it("never steps below 1", () => {
        const res = new Resolution(2);
        play(res, sixtyHz(0.5), 2000);
        expect(res.ratio).toBe(1);
    });

    it("on a 120 Hz screen, steps down when every few frames miss a refresh", () => {
        const res = new Resolution(2);
        play(res, oneTwentyHz(1.8), 80);
        expect(res.ratio).toBe(1.7);
    });

    it("goes back up when a lower resolution does not make the frames faster", () => {
        const res = new Resolution(2);
        play(res, oneTwentyHz(0), 80);
        expect(res.ratio).toBe(1.7);
        play(res, oneTwentyHz(0), 80);
        expect(res.ratio).toBe(2);
        play(res, oneTwentyHz(0), 800);
        expect(res.ratio).toBe(2);
    });

    it("rises again after a run of smooth frames, but not to a resolution that was too slow", () => {
        const res = new Resolution(2);
        // the frames keep up at 1.45 until the board gets cheaper (say, a fire burst ends)
        play(res, sixtyHz(1.45), 40 * 6);
        expect(res.ratio).toBe(1.45);
        play(res, () => 16, 40 * 6);
        expect(res.ratio).toBe(1.6);
        play(res, () => 16, 40 * 12);
        expect(res.ratio).toBe(1.65);
    });

    it("keeps a 60 Hz screen's steady frames", () => {
        const res = new Resolution(2);
        play(res, () => 16.7, 400);
        expect(res.ratio).toBe(2);
    });

    it("keeps a 120 Hz screen's resolution when idle frames are capped to every other refresh", () => {
        const res = new Resolution(2);
        play(res, () => 8.3, 80);

        for (let i = 0; i < 400; i++) res.sample(16.7, true);
        play(res, () => 8.3, 400);

        expect(res.ratio).toBe(2);
    });

    it("does not rise again on capped frames, which have twice the time", () => {
        const res = new Resolution(2);
        play(res, oneTwentyHz(1.8), 80);

        for (let i = 0; i < 2000; i++) res.sample(8.3, true);

        expect(res.ratio).toBe(1.7);
    });

    it("steps down on full-rate frames that miss refreshes between capped ones", () => {
        const res = new Resolution(2);
        play(res, () => 8.3, 80);

        for (let i = 0; i < 80; i++) {
            res.sample(16.7, true);
            res.sample(i % 3 === 2 ? 16.7 : 8.3);
        }

        expect(res.ratio).toBe(1.7);
    });

    it("ignores pauses such as a hidden tab", () => {
        const res = new Resolution(2);
        play(res, () => 500, 200);
        expect(res.ratio).toBe(2);
    });

    it("ignores a few long stalls of the page, which a lower resolution would not shorten", () => {
        const res = new Resolution(2);
        play(res, (_, i) => (i % 10 === 9 ? 45 : 8.3), 400);
        expect(res.ratio).toBe(2);
    });
});
