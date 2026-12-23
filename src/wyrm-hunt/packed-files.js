// The files that travel packed in the widget next to its script: pictures, sounds, models and
// clips. The widget's loader (see pack.mjs) has unpacked them before the script runs. The build
// imports this module only in place of those files (see build.mjs).

const files = window.packedFiles;

/** The bytes of file `name`. */
export function fileBytes(name) {
    return files[name];
}

/** File `name` as a data: URL. Pages with a strict content policy may not load blob: URLs. */
export function fileUrl(name, type) {
    const bytes = files[name];
    const CHUNK = 0x8000; // a function takes only so many arguments
    let text = "";
    for (let i = 0; i < bytes.length; i += CHUNK) text += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    return `data:${type};base64,${btoa(text)}`;
}
