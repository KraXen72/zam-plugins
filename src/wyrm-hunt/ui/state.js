// Shared state of the Wyrm Hunt widget: protocol constants, the games and events seen so far, what the player has selected (`view`), and the few bindings other modules reassign (`ui`).
import { ZamWidget } from "../widget-api.js";

export const EVENT_TYPE = "moe.crafty.wyrmhunt";
export const CAP_SEND = "org.matrix.msc2762.send.event:" + EVENT_TYPE;
export const CAP_IMAGE = "org.matrix.msc2762.send.event:m.room.message#m.image";
export const CAP_READ_IMAGES =
    "org.matrix.msc2762.receive.event:m.room.message#m.image";
export const CAP_TEXT = "org.matrix.msc2762.send.event:m.room.message#m.text";
export const CAP_UPLOAD = "org.matrix.msc4039.upload_file";
export const CAP_REDACT = "org.matrix.msc2762.send.event:m.room.redaction";
export const CAP_MEMBERS = "org.matrix.msc2762.receive.state_event:m.room.member";
export const CAP_DOWNLOAD = "org.matrix.msc4039.download_file";
export const CAP_CREATE = "org.matrix.msc2762.receive.state_event:m.room.create";
export const CARD_EVENT = "moe.crafty.invite_card";
export const CARD_REL = "moe.crafty.invite_card";
export const CAP_CARD_SEND = "org.matrix.msc2762.send.event:" + CARD_EVENT;
export const CAP_CARD_READ = "org.matrix.msc2762.receive.event:" + CARD_EVENT;
export const CAP_FETCH = "org.matrix.msc4039.download_file";
export const LAUNCH_KEY = "moe.crafty.widget_launch";
export const WIDGET_BUNDLE_ID = "com.zam.wyrm-hunt";
export const HEX32 = /^[0-9a-f]{32}$/;
export const HEX64 = /^[0-9a-f]{64}$/;
export const SIDE_NAME = ["Dragon", "Dwarves"];
export const DWARF_COLOUR = ["#3f8f5a", "#c9a227", "#3d6fb0"];
export const DWARF_LETTER = ["A", "W", "N"];
export const FX_SOUND = {
    dragon: "whoosh",
    dwarves: "whoosh",
    fire: "fire",
    net: "net",
    hit: "strike",
    wound: "strike",
    dead: "strike",
    block: "select",
    fury: "notify",
    draw: "select",
    redraw: "select",
};

export const displayNames = new Map();
export const avatarMxc = new Map();
export const avatarImg = new Map();
export const me = ZamWidget.userId;

// gid -> { gid, creator, players: [dragon user|null, dwarves user|null], seedHash, sealed,
//          creatorSeed, joinSeed, state (rules state or null), n, last, cancelled, log,
//          buffer (move number -> event), rematchOf, merged, ts }
export const games = new Map();
export const seenEvents = new Set();
export const gameEvents = new Map();
export const newEventGame = new Map();
export const deleted = new Set();
export const mySeeds = new Map(); // gid -> my seed, for games I created

export const view = {
    gid: null,
    card: -1,
    all: [], // every play of the selected card
    opt: -1, // option chosen for the selected card
    cands: [], // plays with that option
    picks: [], // rally: dwarves picked so far
    seq: [], // step and march: moves picked so far, [dwarf, q, r]
    cur: -1, // march and step: dwarf picked, waiting for its hex
    place: [null, null, null], // setup: hex of each dwarf (Archer, Warden, Netter), null until placed
    chosen: null, // a complete play, waiting for Play
    alloc: [], // area for each dragon wound point of the chosen play
    hover: -1,
    discard: new Set(),
    blocks: new Set(),
    keyed: -1, // the state move number the discard and block picks belong to
    busy: false,
    resignArmed: false,
    deleteArmed: false,
};

/**
 * Bindings that more than one module reassigns. Imported bindings are read-only,
 * so they are properties of this object instead.
 */
export const ui = {
    // The 3D board (board3d.js) is ready once its models are loaded; until then draw() does nothing.
    board3d: null,
    // The card the pointer is over in the hand, or -1.
    handHover: -1,
    // When the result of a finished game is due (performance.now() time), set when the winning move is played.
    endingAt: 0,
    // A game id from a launch message, waiting for the game to arrive from the room.
    pendingLaunch: null,
};
