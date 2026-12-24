// A plain dwarf: the shared body in the simplest clothes that use every tool once. No part of the
// game; it shows how a dwarf's file looks (see README.md) and proves a change to the body:
//
//   node src/wyrm-hunt/models/dwarf-body-sculpt.mjs body-plain _artifacts/look/dwarf-body/plain.glb
//   WYRM_DWARF=_artifacts/look/dwarf-body/plain.glb node src/wyrm-hunt/build.mjs   (and look.mjs, anim/run.mjs)
import { DwarfBody, allRound, joint, mottled, rgb, rigid, smoothstep, spread, surfaceFrom, wrap } from "./dwarf-body.mjs";

const SKIN = { kind: "skin", colour: mottled(rgb("#a8755a"), 0.12, 0.05) };
const HAIR = { kind: "hair", colour: rgb("#573019") };
const HAIR_LIGHT = { kind: "hair", colour: rgb("#6e4124") };
const TUNIC = { kind: "cloth", colour: mottled(rgb("#5b5f55")) };
const MAIL = { kind: "mail", colour: rgb("#8b8d90") };
const LEATHER = { kind: "leather", colour: mottled(rgb("#5a3a24")) };
const SOLE = { kind: "leather", colour: rgb("#241a13") };
const STEEL = { kind: "steel", colour: mottled(rgb("#70757c"), 0.15) };
const WORN = rgb("#b9bdc2");
const BRASS = { kind: "steel", colour: rgb("#a07a3a") };
const FUR = { kind: "hair", colour: rgb("#6f665a") };

export default function plain() {
    const dwarf = new DwarfBody();
    dwarf.addTorso({
        paint: (p) => (Math.abs(p[0]) > 0.46 ? LEATHER : Math.abs(p[0]) > 0.29 ? MAIL : TUNIC),
        // drawn in under the bracers
        press: (p) => 0.014 * smoothstep(0.47, 0.52, Math.abs(p[0])) * smoothstep(0.71, 0.67, Math.abs(p[0])),
    });
    dwarf.addLegs({ paint: () => LEATHER, top: 0.4 });
    dwarf.addBoots({ paint: LEATHER, sole: SOLE });
    dwarf.addHands({ paint: SKIN });
    dwarf.addHead({ paint: SKIN });
    dwarf.addBeard({ paint: HAIR, tones: [HAIR, HAIR_LIGHT] });

    // cloth: a gathered skirt with a torn hem
    dwarf.addSkirt({ paint: TUNIC });
    // plates: a belt with its buckle, shoulders, bracers
    const [low, high] = [[0, 0.5, 0], [0, 0.7, 0]];
    dwarf.plate(wrap(dwarf.torso, high, low, { rows: [0.3, 0.72], angles: allRound(22), lift: 0.03 }), LEATHER, { closed: true, both: false });
    const front = surfaceFrom(dwarf.torso, [0, 0.598, 0], [0, 0, 1], 0.05);
    dwarf.block(front, [0.055, 0.05, 0.012], BRASS, { both: false });
    dwarf.addPauldrons({ paint: STEEL, rim: WORN });
    dwarf.plate(wrap(dwarf.torso, joint["lowerarm.l"], joint["wrist.l"], { rows: [0.2, 0.55, 0.85], angles: spread(-1.9, 1.9, 7), zero: [0, 1, 0], lift: 0.014 }), STEEL, { rim: WORN });
    // fur round the tops of the boots
    const cuff = allRound(9).concat(0).map((a) => ({ p: surfaceFrom(dwarf.boot, [0.171, 0.272, 0.004], [Math.sin(a), 0, Math.cos(a)], -0.004), out: [Math.sin(a), 0, Math.cos(a)] }));
    dwarf.fur(cuff, { length: 0.06, width: 0.035, droop: 1.2, paint: FUR, weights: rigid("lowerleg.l") });
    dwarf.addDirt();
    return dwarf;
}
