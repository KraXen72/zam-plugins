# Zam plugins

Zam's official plugin repo. Zam reads it straight from GitHub at a pinned
commit, so what's published here is what users run.

New to writing plugins? [GUIDE.md](GUIDE.md) shows which part of the API
to use for what (settings tabs, member list, custom events, overlays, DOM).

## Layout

    index.json            the catalogue (schema 1): plugins, widgets
    plugins/<id>/         each published plugin: manifest.json (every file with
                          its size and SHA-256), the entry bundle, its files
    widgets/<id>/         each bundle widget: one self-contained widget.html
    loader/widget.html    the widget loader and store page served at
                          https://zam.crafty.moe/widget.html
    src/<name>/           source of the plugins built here (src/dpdfnet:
                          com.zam.dpdfnet)
    zam-api/              Zam's plugin API (TypeScript declarations, and the
                          Java interfaces Android native hosts implement),
                          copied from Zam by scripts/sync-zam-api.mjs

There are three categories. Plugins are the `plugins` array of index.json.
Themes are plugins with `"category": "theme"`, which Zam lists under Themes.
Widgets are the `widgets` array, one HTML file each, which you add to a room
as a widget. Settings → Plugins has Plugins, Themes and Widgets tabs. See
[WIDGETS.md](WIDGETS.md) for the widget format.

## Widgets in other Matrix clients

[loader/widget.html](loader/widget.html) is the page served at
https://zam.crafty.moe/widget.html. Clients other than Zam load bundle
widgets through it, and added to a room on its own it is a widget store that
lists the widgets in this repo and runs them. To add it, send this in the room
from any Matrix client that supports `/addwidget` (Element, for one):

    /addwidget https://zam.crafty.moe/widget.html?roomId=$matrix_room_id&userId=$matrix_user_id&theme=$org.matrix.msc2873.client_theme

The client fills in the `$` variables. The copy here is for reference: edit it,
then copy it to the web server.

## Working on a widget

    npm run build:widgets   checks widgets/*/widget.html and rewrites the
                            widgets array in index.json (sha256 and size)

Add `widgets/<id>/widget.html`, run the build, then commit both.

## Working on a plugin

    npm install
    npm run check         type-check against zam-api/
    npm test
    npm run build:dpdfnet writes plugins/com.zam.dpdfnet and its index.json entry

Bump the plugin's version in its build script, build, commit the source and
the output together, and push. When Zam's plugin API changes, refresh
zam-api/ from a Zam checkout:

    npm run sync-api -- ../vue_matrix_client

A plugin's `minAppVersion` is the first Zam with every API it uses.
