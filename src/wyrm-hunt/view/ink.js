// Letters centred by their ink. A font centres a letter's line box, which leaves room for tails
// below the line, differs from font to font and is rounded to whole pixels, so a capital in a
// small round seal sits visibly off its middle.

const SVG = "http://www.w3.org/2000/svg";
let context = null;

/** Moves an SVG text that starts in the middle of its picture, so that its ink is in the middle. */
function centreInk(letters, font) {
    context = context || document.createElement("canvas").getContext("2d");
    context.font = font;
    const m = context.measureText(letters.textContent);
    // from the start of the baseline to the middle of the ink, as a share of the 100px font
    const x = (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 200;
    const y = (m.actualBoundingBoxDescent - m.actualBoundingBoxAscent) / 200;
    letters.setAttribute("dx", (-x).toFixed(3) + "em");
    letters.setAttribute("dy", (-y).toFixed(3) + "em");
}

/**
 * Writes `text` into `el` as a picture that covers the badge around it (its nearest positioned
 * parent), with the ink in the badge's very middle. It takes the font and colour of `el`, which
 * must be in the page already.
 */
export function writeCentred(el, text) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("class", "ink");
    const letters = document.createElementNS(SVG, "text");
    letters.setAttribute("x", "50%");
    letters.setAttribute("y", "50%");
    letters.textContent = text;
    svg.append(letters);
    el.replaceChildren(svg);

    const { fontFamily, fontWeight } = getComputedStyle(el);
    const font = `${fontWeight} 100px ${fontFamily}`;
    centreInk(letters, font);
    // one of the game's own fonts may still be loading: another one was measured in its place
    if (!document.fonts.check(font)) document.fonts.load(font).then(() => centreInk(letters, font));
}
