// Whether the player's system asks for less motion.

// there is none in the tests
const query = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");

/** Whether things should move less; it can change while the game is open. */
export const lessMotion = () => !!query?.matches;

/** Runs `fn` whenever that changes. */
export const onMotionChange = (fn) => query?.addEventListener("change", fn);
