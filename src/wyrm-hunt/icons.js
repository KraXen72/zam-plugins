// Icons from game-icons.net (CC BY 3.0, authors credited in the rules), drawn in currentColor.

import armor from "./icons/lorc--scale-mail.svg";
import back from "./icons/lorc--return-arrow.svg";
import bite from "./icons/lorc--bestial-fangs.svg";
import breakfree from "./icons/lorc--wing-cloak.svg";
import close from "./icons/lorc--cross-mark.svg";
import crossbow from "./icons/carl-olsen--crossbow.svg";
import deck from "./icons/faithtoken--card-draw.svg";
import del from "./icons/delapouite--trash-can.svg";
import dragon from "./icons/lorc--dragon-head.svg";
import drop from "./icons/lorc--drop.svg";
import dwarf from "./icons/delapouite--dwarf-face.svg";
import fire from "./icons/lorc--fire-breath.svg";
import flight from "./icons/lorc--bat-wing.svg";
import fury from "./icons/lorc--lightning-frequency.svg";
import march from "./icons/skoll--footsteps.svg";
import move from "./icons/lorc--footprint.svg";
import net from "./icons/lorc--fishing-net.svg";
import rally from "./icons/lorc--crossed-axes.svg";
import resign from "./icons/lorc--broken-shield.svg";
import rules from "./icons/delapouite--rule-book.svg";
import shield from "./icons/delapouite--viking-shield.svg";
import step from "./icons/lorc--boot-prints.svg";
import strike from "./icons/lorc--battle-axe.svg";
import wait from "./icons/lorc--hourglass.svg";

const ICONS = {
    armor,
    back,
    bite,
    breakfree,
    close,
    crossbow,
    deck,
    delete: del,
    dragon,
    drop,
    dwarf,
    fire,
    flight,
    fury,
    guard: armor,
    march,
    move,
    net,
    rally,
    resign,
    rules,
    shield,
    step,
    strike,
    wait,
};

/** An icon as an element: a <span class="icon"> holding the SVG. */
export function icon(name, className) {
    const span = document.createElement("span");
    span.className = "icon" + (className ? " " + className : "");
    span.setAttribute("aria-hidden", "true");
    span.innerHTML = ICONS[name] || "";
    return span;
}

/** Fills every element with a data-icon attribute with that icon, in front of its text. */
export function mountIcons(root) {
    for (const el of root.querySelectorAll("[data-icon]")) el.prepend(icon(el.dataset.icon));
}
