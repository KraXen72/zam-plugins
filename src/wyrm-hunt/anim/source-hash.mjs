// Tells whether clips.json (see recording.js) still matches the code and the model it was made from.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const SOURCES = ["bake.js", "contact.js", "dragon-clips.js", "grip.js", "landings.js", "recording.js", "reload.js", "rig.js", "strikes.js", "../models/dragon.glb", "../models/dwarf-archer.glb", "../models/dwarf-netter.glb", "../models/dwarf-warden.glb"];

/** A hash of everything the recorded clips are made from. */
export function sourceHash() {
    const hash = createHash("sha256");
    for (const file of SOURCES) hash.update(readFileSync(new URL(file, import.meta.url)));
    return hash.digest("hex").slice(0, 16);
}
