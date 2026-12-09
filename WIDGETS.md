# Bundle widgets

A bundle widget is a Matrix room widget shipped as **one self-contained HTML file**.
All JavaScript and CSS is inline, images and fonts are `data:` URIs, and the file makes
no network requests. There is no build step: a `.html` file is the whole widget.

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
2. Run `npm run build:widgets`. The script checks each manifest (id equals the folder name,
   `name` is set, `version` is `x.y.z`, `description` and `author` are set), checks the file
   is at most 10 MB and self-contained, and rewrites the `widgets` array in `index.json`
   with each file's `sha256` and `size`. It also adds the optional `icon` entry when
   `icon.png` exists (see Icon below). It fails and changes nothing if any widget is invalid.
3. Run `npm test`, then commit the widget file and `index.json` together.

Zam fetches the file at a pinned commit and checks its SHA-256 and size against `index.json`,
so change the file only through the build script.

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
