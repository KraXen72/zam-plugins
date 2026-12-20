// Zam plugin: Blue Pings (com.zam.blue-pings)
//
// A message that a widget or bot tags with a top-level
// `moe.crafty.matrix.blue_ping: true` still carries normal mentions, so every
// Matrix client pings for it. With this plugin, Zam counts it on a blue badge
// in the room list and space bar instead of the red mention badge. Without
// it, Zam shows those messages as ordinary mentions.
//
// Written purely against the `zam` host API. The match is all it does: the
// host only offers unread mentions of you, so nothing else is read here.

const BLUE_PING_KEY = "moe.crafty.matrix.blue_ping";

let badge = null;

export function onload(zam) {
    badge = zam.rooms.addMentionBadge({
        id: "blue-pings",
        label: "Blue pings",
        color: "accent",
        match: (e) => e.content?.[BLUE_PING_KEY] === true,
    });
}

export function onunload() {
    if (badge) badge.dispose();
    badge = null;
}
