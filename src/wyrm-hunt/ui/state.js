// Shared state of the Wyrm Hunt widget: protocol constants, the games and events seen so far, the open game (`view`), and the few bindings other modules reassign (`ui`).
import { ZamWidget } from "../widget-api.js";

export const EVENT_TYPE = "moe.crafty.wyrmhunt";
export const CAP_SEND = "org.matrix.msc2762.send.event:" + EVENT_TYPE;
export const CAP_IMAGE = "org.matrix.msc2762.send.event:m.room.message#m.image";
// moves sent from device to device (see direct.js)
export const DIRECT_TYPE = "moe.crafty.wyrmhunt.move";
export const CAP_DIRECT_SEND = "org.matrix.msc3819.send.to_device:" + DIRECT_TYPE;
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
export const DWARF_SEAL = ["archer", "warden", "netter"]; // their wax seals in style.css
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
// outside Zam (the HTML file opened on its own) there is no user id: practice games still
// need one for the player's seat
export const me = ZamWidget.userId || "@you:local";
// inside Zam, where there is a room to play in
export const HOSTED = window.parent !== window && !!ZamWidget.userId;

// gid -> { gid, creator, players: [dragon user|null, dwarves user|null], seedHash, sealed,
//          creatorSeed, joins (every join seen, oldest first), join (the seated one), acceptedJoin
//          (the id the start names), joinSeed, invited (the opponent was named), state (rules state or null), n, last, cancelled, log,
//          buffer (move number -> events claiming it), resigns, dealTs, resignedBy, rematchOf, merged, ts,
//          early (moves shown before the room has them, see early.js), outbox (the player's moves still
//          to be sent, see outbox.js), direct (move number -> act that arrived from the other player's
//          device), wasCorrected (the room had another move than an early one) }
export const games = new Map();
export const seenEvents = new Set();
export const gameEvents = new Map();
export const newEventGame = new Map();
export const deleted = new Set();
export const mySeeds = new Map(); // gid -> my seed, for games I created

// the open game and the screen around it; what the player has picked lives in the turn machine (turn.js)
export const view = {
    gid: null,
    hover: -1, // key of the hex under the pointer, or -1
    endFor: null, // the game whose result has been shown
    boardViewed: null, // the finished game whose board the player chose to look at in colour
    seen: -1, // the last move number stored as seen for the open game
    since: null, // the open game's "Since you left" list shows moves after this number; null for none
    resignArmed: false,
    deleteArmed: false,
};

/**
 * Bindings that more than one module reassigns. Imported bindings are read-only,
 * so they are properties of this object instead.
 */
export const ui = {
    // The board (board3d.js, or board2d.js without WebGL) is ready once its models or pictures are loaded; until then draw() does nothing.
    board3d: null,
    // The card the pointer is over in the hand, or -1.
    handHover: -1,
    // When the result of a finished game is due (performance.now() time), set when the winning move is played.
    endingAt: 0,
    // A game id from a launch message, waiting for the game to arrive from the room.
    pendingLaunch: null,
    // The lobby and the game screen elements: where the loading bar and the leaderboard go.
    lobbyEl: null,
    gameEl: null,
    // Online matches, in the online build only (see online/install.js): sending moves and
    // resigning, and the screens the interface shows for them. null in every other build.
    online: null,
};
