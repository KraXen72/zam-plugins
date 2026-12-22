// Which of a game's logged moves the player has not seen. A log entry is
// { n, sender, side, text, passes, watched }: the move's number, who made it and from which seat,
// what they did, the side whose turn it starts (if it ends one), and whether it arrived live in
// the open game.

/** The other side's moves after move `seen` that the player of seat `slot` has not watched. */
export function movesSince(log, seen, slot) {
    return log.filter(
        (move) => move.n > seen && move.side !== slot && !move.watched,
    );
}
