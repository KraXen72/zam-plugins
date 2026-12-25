// What a screen check found wrong (see reach.mjs and taps.mjs), as a list that compares with another build's.
//
// A fault is { at, what, detail, kind }: where, what is wrong, the numbers, which may differ between two builds with
// the same fault, and the line it is printed on together with others of its kind (none: with those of the same `what`).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** How many places of a fault are printed; the file has them all. */
const MOST_PLACES = 3;
const keyOf = ({ at, what }) => `${at}: ${what}`;

/** The faults an earlier run of the check `name` left in the folder `base`, for reportFaults; null without a folder. */
export function faultsIn(base, name) {
    if (!base) return null;
    const file = join(base, name + ".json");
    if (!existsSync(file)) throw new Error(`there is no ${file}: run look.mjs ${name} on the build to compare with first, with that folder as OUT`);
    return new Set(JSON.parse(readFileSync(file)).faults.map(keyOf));
}

/**
 * Saves the `found` numbers and the faults of a check as `<name>.json` in the folder `out`, prints the faults and
 * has the script fail when there are any. With `known` (see faultsIn), only faults that are not among them count.
 */
export function reportFaults(out, name, { found, faults }, known) {
    // the screens are measured side by side: their order says nothing
    const sorted = Object.fromEntries(Object.entries(found).sort(([a], [b]) => (a < b ? -1 : 1)));
    const file = join(out, name + ".json");
    writeFileSync(file, JSON.stringify({ faults, found: sorted }, null, 1) + "\n");
    console.log(file);

    const counting = known ? faults.filter((fault) => !known.has(keyOf(fault))) : faults;
    for (const [line, all] of Map.groupBy(counting, ({ kind, what }) => kind || what)) {
        const places = all.slice(0, MOST_PLACES).map(({ at, what, detail }) => at + (what === line ? "" : `, ${what}`) + (detail ? ` (${detail})` : ""));
        console.log(`FAIL  ${line}: ${places.join("; ")}${all.length > MOST_PLACES ? `; and ${all.length - MOST_PLACES} more` : ""}`);
    }
    console.log(`${name}: ${counting.length ? `${counting.length} ${known ? "new " : ""}faults` : "passed"}${known ? `, ${faults.length - counting.length} known ones` : ""}`);
    if (counting.length) process.exitCode = 1;
}
