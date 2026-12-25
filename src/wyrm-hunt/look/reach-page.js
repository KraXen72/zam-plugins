// The part of look.mjs reach that runs in the built widget's page: what lies over the hexes, the figures and the
// buttons of the board and the interface as they stand, and how large they are. Everything is measured by asking
// the page what is at a point (elementFromPoint), over a grid of points.
import { Vector3 } from "three";
import { SQRT3, hexCentre } from "../board/geometry.js";
import { ALL_HEXES, hk } from "../rules.js";

const NAMES = ["Archer", "Warden", "Netter"];

/** What the parts of the interface are called, the inner ones first. An element that is in none of them goes by its class. */
const PARTS = [
    [".ending .band", "result band"],
    [".ending", "result"],
    [".choice", "option square"],
    [".notice", "notice"],
    [".prompt", "prompt"],
    [".hit", "attack slip"],
    [".btn.fury", "Fury button"],
    [".tray .btn", "tray button"],
    [".card", "hand card"],
    [".ledger.dragon", "dragon ledger"],
    [".ledger.dwarves", "dwarf ledger"],
    [".ledgers", "wound backdrop"],
    [".fuse", "hunt timer"],
    [".player-tag", "name tag"],
    [".token-btn", "round button"],
    [".deck", "deck"],
    [".hand-count", "hand count"],
    [".actions", "action orbs"],
    [".log", "move log"],
    [".tray", "tray box"],
    [".turn-band", "turn band"],
];
/** Boxes that only hold others and show nothing themselves. */
const EMPTY_BOXES = "#app, .game, .tray, .ledgers, .hand, .pile, .leaving, .hits, .buttons, .choices, .ending, .topbar, .tools, .tool-list, .players";
/** What the player has to see at any time: the timer's number and its hourglass, the actions left, and the cards in the hand and the deck. */
const READOUTS = { "the timer's number": ".fuse .count", "the timer's hourglass": ".fuse .end", "the action orbs": ".actions .orb", "the hand count": ".hand-count", "the deck's count": ".deck .count-tag" };

/** Below this opacity a part does not hide what is under it. */
const FAINT = 0.15;

const nameOf = (el) => PARTS.find(([selector]) => el.closest(selector))?.[1] ?? "." + (el.getAttribute("class") || el.tagName.toLowerCase());
const isOnScreen = ([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
/** Whether `el` belongs to the board, or is the page behind it. */
const isBoard = (el) => !el || document.getElementById("stage").contains(el) || el === document.body || el === document.documentElement;

/** What takes a tap at a point instead of the board, or "". */
function tapTaker(point) {
    if (!isOnScreen(point)) return "off screen";
    const el = document.elementFromPoint(...point);
    return isBoard(el) ? "" : nameOf(el);
}

/** Runs `measure` while every part of the interface is found at a point, also the ones that let taps through. */
function withEverythingSolid(measure) {
    const style = document.createElement("style");
    style.textContent = "#app * { pointer-events: auto !important; }";
    document.head.append(style);
    try {
        return measure();
    } finally {
        style.remove();
    }
}

/** A test whether an element is nearly transparent, with all it is in. */
function faintTest() {
    const opacities = new Map([[null, 1]]);
    const opacityOf = (el) => {
        if (!opacities.has(el)) opacities.set(el, opacityOf(el.parentElement) * Number(getComputedStyle(el).opacity));
        return opacities.get(el);
    };
    return (el) => opacityOf(el) < FAINT;
}

/** The topmost element the player sees at a point, the board's canvas included. Needs withEverythingSolid. */
function seenAt(point, isFaint) {
    return document.elementsFromPoint(...point).find((el) => {
        if (isBoard(el)) return true;
        // the dark sheet behind the wound area is drawn by the ledgers' box
        if (el.matches(".ledgers") && el.querySelector(".choosing")) return true;
        return !el.matches(EMPTY_BOXES) && !isFaint(el);
    });
}

/* ---- areas on the screen ------------------------------------------------------------------------- */

const boxOf = (points) => {
    const [xs, ys] = [0, 1].map((k) => points.map((p) => p[k]));
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
};
/** Twice the area of the triangle a, b, c: its sign says on which side of a line c lies. */
const turnOf = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function isInside(point, polygon) {
    const sides = polygon.map((a, i) => Math.sign(turnOf(a, polygon[(i + 1) % polygon.length], point)));
    return !(sides.includes(1) && sides.includes(-1));
}

/** The outline around `points`. */
function hullOf(points) {
    const sorted = points.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = (list) => {
        const line = [];
        for (const p of list) {
            while (line.length > 1 && turnOf(line.at(-2), line.at(-1), p) <= 0) line.pop();
            line.push(p);
        }
        return line.slice(0, -1);
    };
    return [...half(sorted), ...half(sorted.toReversed())];
}

/** The points of a grid of `step` pixels in a box. */
function gridIn({ left, top, right, bottom }, step) {
    const points = [];
    for (let y = top + step / 2; y < bottom; y += step) for (let x = left + step / 2; x < right; x += step) points.push([x, y]);
    return points;
}
function gridInside(polygon) {
    const box = boxOf(polygon);
    const step = Math.max(3, Math.min(6, (box.bottom - box.top) / 9));
    return gridIn(box, step).filter((p) => isInside(p, polygon));
}

/** A function from a point of the board to the screen, for either board. */
function projection(board) {
    const { left, top, width, height } = board.rect;
    if (board.toScreen)
        return (x, y, z) => {
            const at = board.toScreen(x, y, z);
            return [left + at.x, top + at.y];
        };
    board.camera.updateMatrixWorld();
    return (x, y, z) => {
        const at = new Vector3(x, y, z).project(board.camera);
        return [left + ((at.x + 1) / 2) * width, top + ((1 - at.y) / 2) * height];
    };
}

function hexOutline(q, r, project) {
    const { x, z } = hexCentre(q, r);
    return Array.from({ length: 6 }, (_, k) => project(x + Math.cos((k * Math.PI) / 3), 0, z + Math.sin((k * Math.PI) / 3)));
}

/** Points all over the area in which a tap finds `figure` of the 3D board: its "pick" body. */
function pointsOnSolid({ figure }, project) {
    const body = figure.visible && figure.getObjectByName("pick");
    if (!body) return [];
    body.updateWorldMatrix(true, false);
    const corners = body.geometry.attributes.position;
    const at = Array.from({ length: corners.count }, (_, i) => new Vector3().fromBufferAttribute(corners, i).applyMatrix4(body.matrixWorld));
    return gridInside(hullOf(at.map(({ x, y, z }) => project(x, y, z))));
}

/** The same for the flat board, which only knows the area in its hexAt(): a board with this one figure says where it is. */
function pointsOnFlat(board, figure, project) {
    if (!figure.visible || !figure.at) return [];
    const FOUND = [];
    const marked = { ...figure, hex: FOUND };
    const alone = Object.create(board, {
        figures: { value: () => [marked] },
        dragon: { value: figure === board.dragon ? marked : board.dragon },
        view: { value: { ...board.view, targetHexes: [], targetDwarves: [] } },
    });
    const { x, z } = figure.at;
    const around = boxOf([project(x - 2, 0, z), project(x + 2, 0, z), project(x, 0, z + 2), project(x, 3, z)]);
    return gridIn(around, 4).filter((p) => alone.hexAt(...p) === FOUND);
}

function figuresOf(board, project) {
    const points = (figure) => (board.toScreen ? pointsOnFlat(board, figure, project) : pointsOnSolid(figure, project));
    const { dragon, dwarves } = board.view;
    const all = [["dragon", board.dragon, dragon], ...board.dwarves.map((figure, i) => [NAMES[i], figure, dwarves[i]])];
    return all.map(([name, figure, shown]) => ({ name, hex: shown?.pos, points: points(figure) })).filter((f) => f.points.length);
}

/** Which share of `points` something covers, and which share each part of the interface: `coverAt` names it, or "". */
function coverOf(points, coverAt) {
    const by = {};
    for (const point of points) {
        const name = coverAt(point);
        if (name) by[name] = (by[name] || 0) + 1 / points.length;
    }
    return { share: Object.values(by).reduce((sum, x) => sum + x, 0), by };
}

/* ---- buttons ------------------------------------------------------------------------------------- */

const kindOf = (el) => {
    if (el.matches(".card-press")) return "card";
    if (el.matches(".token-btn")) return "round button";
    if (el.matches(".lrow")) return "wound row";
    if (el.matches(".btn")) return el.matches(".fury") ? "Fury button" : "button";
    return nameOf(el);
};

/** A button's size, and how much of its shape a tap finds: the free share, and of a card its widest free strip. */
function measureButton(el) {
    const box = el.getBoundingClientRect();
    const card = el.closest(".hand .card");
    // a card is found by all of its picture, but not by the options that rise from it
    const isIt = (hit) => hit && (el.contains(hit) || (card && el.matches(".card-press") && card.contains(hit) && !hit.closest(".choice")));
    const [columns, rows] = [24, 9];
    let free = 0;
    let all = 0;
    let widest = 0;
    for (let j = 0; j < rows; j++) {
        let run = 0;
        for (let i = 0; i < columns; i++) {
            const point = [box.left + ((i + 0.5) / columns) * box.width, box.top + ((j + 0.5) / rows) * box.height];
            const isFree = isOnScreen(point) && isIt(document.elementFromPoint(...point));
            // the corners outside a round button are not covered: they are no part of it
            all += !isOnScreen(point) || document.elementsFromPoint(...point).some(isIt);
            run = isFree ? run + 1 : 0;
            free += isFree;
            widest = Math.max(widest, run);
        }
    }
    const name = (el.innerText.trim().replace(/\s+/g, " ") || el.title || el.getAttribute("aria-label") || "").slice(0, 24);
    return { kind: kindOf(el), name, width: Math.round(box.width), height: Math.round(box.height), free: all ? free / all : 0, strip: Math.round((widest / columns) * box.width) };
}

/** What `window.reach()` finds in the page as it stands. */
window.reach = () => {
    const board = window.wyrmBoard;
    const project = projection(board);
    // builds from before this check don't say what takes a tap
    const pickable = window.wyrm.pickableHexes?.() ?? new Set();
    const isPickable = (hex) => !!hex && pickable.has(hk(hex[0], hex[1]));
    const isFaint = faintTest();

    const hexes = ALL_HEXES.map(([q, r]) => {
        const outline = hexOutline(q, r, project);
        return { hex: [q, r], outline, points: gridInside(outline) };
    });
    const figures = figuresOf(board, project);
    const places = [...hexes, ...figures];
    const taps = places.map(({ points }) => coverOf(points, tapTaker));
    // the share of a target on which a tap picks it, and not a figure that stands in front of it
    const own = hexes.map(({ hex, points }) => (isPickable(hex) ? points.filter((p) => !tapTaker(p) && board.hexAt(...p)?.join() === hex.join()).length / points.length : undefined));

    const isUsable = (el) => {
        const { width, height } = el.getBoundingClientRect();
        return width > 0 && height > 0 && getComputedStyle(el).visibility !== "hidden" && !isFaint(el);
    };
    const buttons = [...document.querySelectorAll("#app button:not(:disabled)")].filter(isUsable).map(measureButton);

    const { eyes, readouts } = withEverythingSolid(() => {
        const coverAt = (point) => {
            if (!isOnScreen(point)) return "off screen";
            const el = seenAt(point, isFaint);
            return isBoard(el) ? "" : nameOf(el);
        };
        const freeShare = (el) => {
            const points = gridIn(el.getBoundingClientRect(), 4);
            const isFree = (point) => {
                const top = isOnScreen(point) && seenAt(point, isFaint);
                return top && (el.contains(top) || top.contains(el));
            };
            return points.filter(isFree).length / points.length;
        };
        return {
            eyes: places.map(({ points }) => coverOf(points, coverAt)),
            readouts: Object.entries(READOUTS).flatMap(([name, selector]) => {
                const shown = [...document.querySelectorAll(selector)].filter(isUsable);
                return shown.length ? [{ name, free: Math.min(...shown.map(freeShare)) }] : [];
            }),
        };
    });

    const describe = (place, i) => ({ takesTap: isPickable(place.hex), tap: taps[i], eye: eyes[i] });
    const sizeOf = ({ left, top, right, bottom }) => [right - left, bottom - top];
    const hexSizes = hexes.map(({ outline }) => sizeOf(boxOf(outline)));
    return {
        state: window.wyrm.turnState(),
        board: sizeOf(boxOf(hexes.flatMap(({ outline }) => outline))).map(Math.round),
        smallestHex: [0, 1].map((k) => Math.min(...hexSizes.map((size) => size[k]))),
        hexes: hexes.map((place, i) => ({ hex: place.hex, ...describe(place, i), own: own[i] })),
        figures: figures.map((place, i) => ({ name: place.name, ...describe(place, hexes.length + i) })),
        buttons,
        readouts,
    };
};
