/* Recorded sounds and music for Wyrm Hunt.
 *
 * UI sounds are short CC0 recordings (Kenney's Casino, RPG, Interface and UI audio packs).
 * Music is two CC0 loops by RandomMind on OpenGameArt: one for the lobby, one for games.
 * Everything is inlined as data URLs and decoded on the first user gesture.
 * The sound toggle (Sfx.muted) mutes the UI sounds; music has its own toggle.
 */
import { Sfx } from "./sfx.js";
import hover from "./sounds/hover.mp3";
import pick from "./sounds/pick.mp3";
import unpick from "./sounds/unpick.mp3";
import lock from "./sounds/lock.mp3";
import draw from "./sounds/draw.mp3";
import click from "./sounds/click.mp3";
import tick from "./sounds/tick.mp3";
import stamp from "./sounds/stamp.mp3";
import bookOpen from "./sounds/book-open.mp3";
import bookClose from "./sounds/book-close.mp3";
import page from "./sounds/page.mp3";
import menuMusic from "./sounds/music-menu.mp3";
import gameMusic from "./sounds/music-game.mp3";

const SOUNDS = { hover, pick, unpick, lock, draw, click, tick, stamp, bookOpen, bookClose, page };
const MUSIC = { menu: menuMusic, game: gameMusic };
const MUSIC_KEY = "zam.wyrm-hunt.music";
const MUSIC_VOLUME = 0.32;

let ac = null;
let sfxBus = null;
let musicBus = null;
const buffers = new Map(); // name -> AudioBuffer, once decoded
const lastAt = new Map();
let musicOn = true;
try {
    musicOn = localStorage.getItem(MUSIC_KEY) !== "0";
} catch (e) {}
let wantTrack = null; // the loop that should play: "menu", "game" or null
let playing = null; // { name, source, gain }

/** The bytes of a sound. The build inlines sounds as data: URLs, which pages with a strict content policy may not fetch. */
async function load(url) {
    if (!url.startsWith("data:")) return (await fetch(url)).arrayBuffer();
    const text = atob(url.slice(url.indexOf(",") + 1));
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return bytes.buffer;
}

async function decode(name, url) {
    const bytes = await load(url);
    const buffer = await ac.decodeAudioData(bytes);
    buffers.set(name, buffer);
    return buffer;
}

/** Starts audio on the first user gesture; browsers refuse it before one. */
function unlock() {
    if (!ac) {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        ac = new C();
        sfxBus = ac.createGain();
        sfxBus.gain.value = 0.8;
        sfxBus.connect(ac.destination);
        musicBus = ac.createGain();
        musicBus.gain.value = MUSIC_VOLUME;
        musicBus.connect(ac.destination);
        for (const [name, url] of Object.entries(SOUNDS)) decode(name, url).catch(() => {});
    }
    if (ac.state === "suspended" && !document.hidden) ac.resume().catch(() => {});
    syncMusic();
}
for (const t of ["pointerdown", "keydown", "touchstart"]) window.addEventListener(t, unlock, { capture: true, passive: true });

// Nothing plays while the page is hidden. Suspending the context also holds a music loop
// that starts in the meantime (the toggle, or a decode finishing) until the page returns.
function suspend() {
    if (ac) ac.suspend().catch(() => {});
}
function resume() {
    if (ac && !document.hidden) ac.resume().catch(() => {});
}
document.addEventListener("visibilitychange", () => (document.hidden ? suspend() : resume()));
window.addEventListener("pagehide", suspend);
window.addEventListener("pageshow", resume);

/** Plays a UI sound. `v` scales the volume, `rate` the pitch; repeats within `gap` ms are dropped. */
export function sound(name, { v = 1, rate = 1, gap = 40 } = {}) {
    if (!ac || Sfx.muted || ac.state !== "running") return;
    const buffer = buffers.get(name);
    if (!buffer) return;
    const now = performance.now();
    if (now - (lastAt.get(name) || -1e9) < gap) return;
    lastAt.set(name, now);
    const src = ac.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate * (0.97 + Math.random() * 0.06); // a little variety
    const g = ac.createGain();
    g.gain.value = v;
    src.connect(g);
    g.connect(sfxBus);
    src.start();
}

/**
 * The part of a decoded loop between its first and last audible sample. MP3 encoders pad
 * the start and end with silence, which would leave a gap at every repeat.
 */
function audibleRange(buffer) {
    const data = buffer.getChannelData(0);
    const quiet = 0.002;
    let start = 0;
    while (start < data.length && Math.abs(data[start]) < quiet) start++;
    let end = data.length - 1;
    while (end > start && Math.abs(data[end]) < quiet) end--;
    return [start / buffer.sampleRate, (end + 1) / buffer.sampleRate];
}

/** Chooses the music loop for the current screen; it cross-fades once audio can play. */
export function music(track) {
    wantTrack = track;
    syncMusic();
}

export function musicEnabled() {
    return musicOn;
}

export function setMusicEnabled(on) {
    musicOn = on;
    try {
        localStorage.setItem(MUSIC_KEY, on ? "1" : "0");
    } catch (e) {}
    syncMusic();
}

async function syncMusic() {
    if (!ac) return;
    const target = musicOn ? wantTrack : null;
    if (playing && playing.name === target) return;
    if (playing) {
        const old = playing;
        old.gain.gain.setTargetAtTime(0, ac.currentTime, 0.4);
        old.source.stop(ac.currentTime + 2);
        playing = null;
    }
    if (!target) return;
    const buffer = buffers.get(target) || (await decode(target, MUSIC[target]).catch(() => null));
    // the wanted track may have changed while it was decoding
    if (!buffer || wantTrack !== target || (playing && playing.name === target)) return;
    if (!musicOn) return;
    const source = ac.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    [source.loopStart, source.loopEnd] = audibleRange(buffer);
    const gain = ac.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(1, ac.currentTime, 0.6);
    source.connect(gain);
    gain.connect(musicBus);
    source.start(0, source.loopStart);
    playing = { name: target, source, gain };
}

