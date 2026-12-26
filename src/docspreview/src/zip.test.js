import { expect, test } from "vitest";
import JSZip from "jszip";
import { checkZip } from "./zip.js";

const zipOf = async (...sizes) => {
    const zip = new JSZip();
    sizes.forEach((size, i) => zip.file(`${i}.xml`, new Uint8Array(size)));
    return new Blob([await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })]);
};

test("passes a zip within the limit", async () => {
    await expect(checkZip(await zipOf(500_000, 500_000), 1_000_000)).resolves.toBeUndefined();
});

test("rejects a small zip that unpacks past the limit", async () => {
    const blob = await zipOf(20_000_000);
    expect(blob.size).toBeLessThan(100_000);
    await expect(checkZip(blob, 1_000_000)).rejects.toThrow("zip too large");
});

test("adds up the files", async () => {
    await expect(checkZip(await zipOf(600_000, 600_000), 1_000_000)).rejects.toThrow("zip too large");
});

test("counts what is unpacked, not the size the zip declares", async () => {
    const bytes = new Uint8Array(await (await zipOf(20_000_000)).arrayBuffer());
    const view = new DataView(bytes.buffer);
    for (let i = 0; i + 28 < bytes.length; i++) {
        if (view.getUint32(i, true) === 0x04034b50) view.setUint32(i + 22, 10, true);
        if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 10, true);
    }
    await expect(checkZip(new Blob([bytes]), 1_000_000)).rejects.toThrow("zip too large");
});

test("leaves files that aren't zips alone", async () => {
    await expect(checkZip(new Blob(["{\\rtf1 hello}"]), 1)).resolves.toBeUndefined();
});
