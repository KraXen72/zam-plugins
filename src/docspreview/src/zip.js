import JSZip from "jszip";

/**
 * Rejects a zip-based document that unpacks to more than `limit` bytes. Anyone
 * can send a file, and a few MB of zip can hold gigabytes: enough to freeze the
 * app. The sizes a zip declares can lie, so this unpacks it and counts, keeping
 * nothing and stopping at the limit. Files that aren't zips pass.
 */
export async function checkZip(blob, limit) {
    let zip;
    try {
        zip = await JSZip.loadAsync(await blob.arrayBuffer());
    } catch {
        return; // not a zip (.xls, .fods...), or a broken one its reader will report
    }
    let total = 0;
    for (const file of Object.values(zip.files)) {
        if (file.dir) continue;
        await new Promise((resolve, reject) => {
            const stream = file.internalStream("uint8array");
            stream.on("data", (chunk) => {
                total += chunk.length;
                if (total <= limit) return;
                stream.pause();
                reject(new RangeError("zip too large"));
            });
            stream.on("error", reject);
            stream.on("end", resolve);
            stream.resume();
        });
    }
}
