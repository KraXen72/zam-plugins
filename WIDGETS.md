# Bundle widgets

A bundle widget is a Matrix room widget shipped as **one self-contained HTML file**.
All JavaScript and CSS is inline, images and fonts are `data:` URIs, and the file makes
no network requests (the one exception is a LiveKit connection, see Live updates below).
There is no build step: a `.html` file is the whole widget.

Zam loads a bundle widget in a sandboxed iframe (`allow-scripts allow-forms allow-modals`),
so it runs on an opaque origin. That means:

- `localStorage` works, but Zam shims it and stores the data per account. Wrap every access in `try/catch`.
- `indexedDB` and cookies are not available.
- Talk to Zam with the Matrix Widget API over `postMessage` (see the client block below).

## Add a widget in Zam

1. Upload the `.html` file as a file in a room.
2. Choose **Add as widget** on the file, or open the Widgets panel, choose **Add**, then upload the file.

Widgets published in this repo appear under Settings, Plugins, Widgets, where you can add one to a room.

## Format rules

- One file. Inline everything. No external scripts, styles, fonts, or images.
  The build rejects `<script src>`, `<link href>`, media `src` and CSS `url()` values that point at `http(s)://` or `//` addresses.
- Put the manifest in `<head>`. The host reads it to learn the widget's name and capabilities:

    ```html
    <script type="application/json" id="zam-widget">
        {
            "format": 1,
            "id": "com.zam.my-widget",
            "name": "My widget",
            "version": "1.0.0",
            "description": "One sentence about what the widget does.",
            "author": "Zam",
            "capabilities": []
        }
    </script>
    ```

    - `format`: always `1`.
    - `id`: must equal the folder name in `widgets/` (reverse-DNS style, like `com.zam.dice-roller`).
    - `name`: the title shown in Zam. Must not be empty.
    - `version`: `x.y.z` only (no pre-release suffix). Bump it on every change.
    - `description`: one sentence, shown in the Widgets list.
    - `author`: a display name.
    - `capabilities`: the Matrix capability strings the widget needs (see below).

- Read the query parameters the host passes: `widgetId`, `parentUrl`, `roomId`, `userId`,
  `theme` (`light` or `dark`), and `lang`.
- Use `localStorage` only for per-user convenience, and never rely on it. Handle it being unavailable.
- Use no em dash (U+2014) in user-facing text. Zam's build checks `src/` for it.

## Add a widget to this repo

1. Create `widgets/<id>/widget.html`, where `<id>` matches the manifest `id`.
2. Run `pnpm build:widgets`. The script checks each manifest (id equals the folder name,
   `name` is set, `version` is `x.y.z`, `description` and `author` are set), checks the file
   is at most 10 MB and self-contained, and rewrites the `widgets` array in `index.json`
   with each file's `sha256` and `size`. It also adds the optional `icon` entry when
   `icon.png` exists (see Icon below). It fails and changes nothing if any widget is invalid.
3. Run `pnpm test`, then commit the widget file and `index.json` together.

Zam fetches the file from the latest commit on `main` and checks its SHA-256 and size against
that commit's `index.json`, so change the file only through the build script. Pushing to `main`
publishes it.

## Icon (optional)

A widget may ship `widgets/<id>/icon.png`, which Zam shows as the widget's avatar.

- PNG only. Square, 256x256 recommended. At most 256 KB (262144 bytes).
- Optional. Without `icon.png` the widget has no `icon` entry in `index.json`.
- The build script checks the PNG signature and size, then adds an `icon` entry
  with the file's `path`, `sha256` and `size`. A file that is too big or not a PNG fails the build.
- Keep the source (for example `icon.svg`) next to it if you like. The build ignores other files.

## Widget API client

Every example in this repo starts its script with the same client block, marked
`ZAM WIDGET API CLIENT`. Copy that block unchanged into your widget, then use:

- `ZamWidget.ready`: resolves once Zam has approved the capabilities.
- `ZamWidget.sendEvent(type, content)`: resolves to `{ room_id, event_id }`.
- `ZamWidget.readEvents(type, limit, msgtype?)`: resolves to an array of events.
- `ZamWidget.onEvent(fn)`: called with each room event pushed to the widget.
- `ZamWidget.hasCapability(cap)`: whether Zam approved a capability string.

Capability strings look like `org.matrix.msc2762.send.event:<type>` and
`org.matrix.msc2762.receive.event:<type>`. For messages, use
`org.matrix.msc2762.send.event:m.room.message#m.text`.

The examples show the client block in use: `widgets/com.zam.daily-word/widget.html`
keeps a shared five-letter word game in a custom event type (guesses are checked against the public-domain ENABLE word list), and
`widgets/com.zam.dice-roller/widget.html` posts rolls to the room as text messages.

## Sound effects

The game widgets share a second block, marked `SOUND EFFECTS`, placed right after `<body>`.
It synthesises every sound with Web Audio, so there are no audio files to inline. Copy it unchanged, then:

- Add `<button data-sfx-toggle></button>` in the top right of each view: it becomes the mute toggle.
  The choice is kept in `localStorage` (`zam.sfx.muted`) and applies to every game.
- `Sfx.define({ name(o) { Sfx.tone({...}); Sfx.noise({...}); } })` adds the widget's own sounds.
- `Sfx.play(name, opts)` plays one now; `Sfx.later(ms, name, opts)` times one to an animation,
  and `Sfx.cancel()` drops the pending ones (call it when leaving a game).
- Built in: `click`, `select`, `error`, `notify`, `join`, `win`, `lose`, `draw`, `whoosh`.

Browsers start audio only after a user gesture, so sounds before the first click or key press are skipped.

## Blue pings

A turn notice or other message that should draw attention can be tagged with a top-level
`moe.crafty.matrix.blue_ping: true` key next to its normal `m.mentions`, so every client pings
for it as usual. Zam shows such a message on a blue badge instead of the red mention badge, but
only when the Blue Pings plugin (`com.zam.blue-pings`) is enabled. Other clients ignore the key.

## Live updates

Turn-based widgets send each move as a room event. A real-time game (several players
at once) needs something faster. There are three paths, best first;
`widgets/com.zam.bumper-links/widget.html` uses only the first for gameplay (and room
events for durable records such as round setup and results), so it never falls back to
a slow path and shows a reconnecting state instead:

1. **LiveKit data channel (MatrixRTC).** Ask for `org.matrix.msc4515.rtc_transports`
   and `org.matrix.msc4533.rtc_livekit_get_token`. List the homeserver's transports
   with the `org.matrix.msc4515.get_rtc_transports` action and take an `m.livekit` one
   (its `url` is the SFU; an older `livekit` focus names a JWT service and does not
   work here). Ask for a token with `org.matrix.msc4533.rtc_livekit_get_token`, data
   `{ server_name, url, room_id, slot_id, member_id }`. Zam passes this to the
   homeserver's MSC4195 `/rtc/livekit/get_token` endpoint unchanged and returns its
   body, `{ jwt }`; the homeserver checks that the user is in the room and that the SFU
   is its own (or asks the SFU's homeserver over federation). `member_id` is a fresh
   random string per connection. Connect a bundled `livekit-client` to the same `url`
   with that `jwt` and use `publishData`. Use a slot of the widget's own (for example
   `<event type>#<round id>`), never the room's call slot, and send no `m.rtc.member`
   event, so no call shows in the room. Players on different homeservers only meet if
   they use one SFU: name it in the round's first event (`sfu`, `sfu_server`) and have
   everyone ask for a token for it. A participant's identity is unpadded base64 of
   SHA-256 over `["<userId>","<member_id>"]`, so a message that carries its sender's
   user id and member id can be checked against the participant who sent it. A Zam or
   homeserver without MSC4533 / MSC4195 refuses the request (a `matrix_api_error`),
   so either fall back or tell the player the live game is unavailable.
2. **To-device messages (MSC3819).** Ask for
   `org.matrix.msc3819.send.to_device:<type>` and `org.matrix.msc3819.receive.to_device:<type>`.
   Send with the `send_to_device` action (`{ type, encrypted: false, messages: { userId:
   { "*": content } } }`); incoming ones arrive as the `send_to_device` toWidget action,
   which the client block answers, so add your own `message` listener to read them. A
   bundle widget does not know other users' device ids, so it sends to `*` unencrypted.
   Delivery goes through `/sync`: a few hundred milliseconds.
3. **Room events** of a type of their own, as the last resort: slow, rate limited and
   stored for good, so send as little as possible.

Whatever the path, every number must be an integer: unencrypted rooms reject an event
with a float (`M_BAD_JSON`), and keeping all three paths alike avoids surprises.
