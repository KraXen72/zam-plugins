// The parts of the board that phoneperf.mjs can switch off one by one (PARTS), to see what each costs.
// They run in the widget's page, on the board that `?perf` exposes. A part that the build does not have
// throws, and is left out.

/**
 * Sets `object[key]` to `value` for a while. Returns how to undo it. An object without `key` throws:
 * otherwise a part that a build does not have would look like one that costs nothing.
 */
function swap(object, key, value) {
    if (!(key in object)) throw new Error("this build has no " + key);
    const was = object[key];
    const inherited = !Object.hasOwn(object, key);
    object[key] = value;
    return () => {
        // a method goes back to its class's; a setter of the class has to be called again
        if (inherited) delete object[key];
        if (object[key] !== was) object[key] = was;
    };
}

/** Hides whole figures from the camera. The board shows and hides them itself in every frame, but leaves their layers alone. */
function unseen(...figures) {
    const undo = [];
    for (const figure of figures)
        figure.traverse((o) => {
            const { mask } = o.layers;
            undo.push(() => (o.layers.mask = mask));
            o.layers.set(5);
        });
    return () => undo.forEach((f) => f());
}

const nothing = () => {};

/** Each part switches itself off on `board` and returns how to switch it on again, or a list of such functions. */
const PARTS = {
    /** All effects after the scene, and the half-float buffer it is drawn into: the scene goes straight to the screen. */
    post: ({ composer }) => [swap(composer.passes[1], "enabled", false), swap(composer.passes[0], "renderToScreen", true)],
    bloom: ({ composer }) => {
        const bloom = composer.passes[1].effects.find(({ name }) => name === "BloomEffect");
        const { blendFunction } = bloom.blendMode;
        const SKIP = 9;
        // out of the shader that puts the effects together, and without its own passes
        bloom.blendMode.blendFunction = SKIP;
        return [swap(bloom, "update", nothing), () => (bloom.blendMode.blendFunction = blendFunction)];
    },
    /** What paints the ground: it keeps its light and shadow, in one colour. */
    ground: ({ land }) => swap(land.ground, "material", new land.ground.material.constructor({ color: "#332d26" })),
    cliffs: ({ land }) => swap(land.cliffs, "visible", false),
    remains: ({ land }) => swap(land.remains, "visible", false),
    grass: ({ land }) => swap(land.grass, "visible", false),
    sky: ({ sky }) => swap(sky, "visible", false),
    hexes: ({ hexes }) => swap(hexes, "visible", false),
    dust: ({ weather }) => swap(weather.effects, "dust", false),
    embers: ({ weather }) => swap(weather.effects, "embers", false),
    // these four show only in a game that somebody wins, or late: SETUP="wyrmBoard.setWorld(1, 1)"
    flames: ({ weather }) => swap(weather.effects, "burning", false),
    smoke: ({ weather }) => swap(weather.effects, "smoke", false),
    shafts: ({ weather }) => swap(weather.effects, "shafts", false),
    storm: ({ weather }) => swap(weather.effects, "storm", false),
    /** The mist, and with it what the weather's light adds to every material. */
    mist: (board) => [swap(board.scene, "fog", null), swap(board, "fitFog", nothing)],
    firelight: ({ fireLight }) => swap(fireLight, "visible", false),
    shadow: ({ sun }) => swap(sun, "castShadow", false),
    /** The holes in the dragon's hide, which may cost a phone its early depth test even while there are none. */
    discard: ({ dragon }) =>
        dragon.materials.map((material) => {
            const compile = material.onBeforeCompile;
            const undo = [
                swap(material, "onBeforeCompile", (shader, renderer) => {
                    compile.call(material, shader, renderer);
                    shader.fragmentShader = shader.fragmentShader.replaceAll("discard;", ";");
                }),
                swap(material, "customProgramCacheKey", () => "whole " + compile),
            ];
            material.needsUpdate = true;
            return () => {
                undo.forEach((f) => f());
                material.needsUpdate = true;
            };
        }),
    /** The figures, drawn and moved. For cases without a fight, which they have to play. */
    dragon: (board) => [unseen(board.dragon.figure), swap(board, "animateDragon", nothing)],
    dwarves: (board) => [unseen(...board.dwarves.map(({ figure }) => figure)), swap(board, "animateDwarves", nothing)],
    sway: ({ dwarves }) => dwarves.map(({ sway }) => swap(sway, "swing", nothing)),
    weather: (board) => swap(board, "animateWeather", nothing),
    /** Keeping the camera out of rock and trees. */
    clearance: (board) => swap(board, "keepCameraClear", nothing),
    labels: (board) => {
        board.labels.style.display = "none";
        return [swap(board, "placeLabels", nothing), () => (board.labels.style.display = "")];
    },
    hand: () => {
        const { style } = document.querySelector(".hand");
        style.display = "none";
        return () => (style.display = "");
    },
    sharp1: () => pinBoard(1),
    sharp2: () => pinBoard(2),
};

export const PART_NAMES = Object.keys(PARTS);

/** The script that switches `part` off in the page; window.speedOn() switches it on again. `pinBoard` is the source of the function of that name (see speed-recorder.js), `ratio` the resolution of the untouched board. */
export const switchOff = (part, pinBoard, ratio) => `(() => {
    const pinBoard = ${pinBoard};
    const swap = ${swap};
    const unseen = ${unseen};
    const nothing = ${nothing};
    const undo = [(${PARTS[part]})(window.wyrmBoard)].flat();
    window.speedOn = () => ${part.startsWith("sharp") ? `pinBoard(${ratio})` : "undo.forEach((on) => on())"};
})()`;
