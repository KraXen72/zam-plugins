// The loading screen over the page (see index.html and loading.css), from the moment the script runs.
import { $ } from "./dom.js";

// a stalled model download must not keep the player out of the lobby, which works without the board
const LONGEST_WAIT = 10_000;
const FADE_MS = 400;

/** Moves the bar to `share` (0 to 1) and says what is loading. */
export function showProgress(share, text) {
    const screen = $("loading");
    if (!screen) return;
    const bar = screen.querySelector(".bar");
    bar.style.animation = "none";
    bar.style.transform = `translateX(${(share - 1) * 100}%)`;
    $("loading-text").textContent = text;
}

/** The interface is on the page: from now on an error no longer means that the game failed to load. */
export function lobbyReady() {
    $("loading").dataset.started = "";
    setTimeout(finishLoading, LONGEST_WAIT);
}

/** Fades the loading screen out and removes it. */
export function finishLoading() {
    const screen = $("loading");
    if (!screen || screen.classList.contains("done")) return;
    screen.classList.add("done");
    setTimeout(() => screen.remove(), FADE_MS);
}

/** Resolves once the page has had a chance to paint. A hidden page paints nothing, so it only waits a moment. */
export function nextPaint() {
    return new Promise((resolve) => {
        requestAnimationFrame(() => setTimeout(resolve));
        setTimeout(resolve, 100);
    });
}
