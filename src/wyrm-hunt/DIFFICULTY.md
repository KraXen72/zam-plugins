# Computer player difficulty

This file describes how each strength of the computer player should feel, and how to check it. Tune `ai.js` against this file. When the intended difficulty changes, change this file first.

## The three strengths

| Strength | Who it is for | How it should feel |
| --- | --- | --- |
| Easy | Beginners, and trying the game out | You win as long as you take part. |
| Medium | Players who know the rules | Playing without a plan loses a little more often than it wins. Planning wins clearly. |
| Hard | Players who use every trick | A real challenge. Good play wins about half of the time. |

The targets apply to both sides: a player should meet the same difficulty as the dragon and as the dwarves. The game itself favours the dragon, so each strength may need different settings per side.

## Target win rates

The **player** is the person. Each row describes how they play.

| How the player plays | Against Easy | Against Medium | Against Hard |
| --- | --- | --- | --- |
| **Aimless**: moves back and forth, never tries to attack | loses | loses | loses |
| **Beginner**: approaches, attacks when possible, blocks 80-100% of the time | 95-100% | 40-50% | below the skilled rate |
| **Skilled**: plans one or two turns ahead and uses the tactics below | 95-100% | 80-90% | 40-60% |

"Always wins" is measured as at least 95%, because an unlucky deal can decide a game.

## The players

### Aimless

Steps or flies between a few hexes and draws cards. It ignores chances to attack. The computer must be able to beat this player at every strength, so Easy still has to attack and finish a game.

### Beginner

- Moves towards the other side when it cannot attack.
- Uses Bite, Fire, Strike, Rally or Crossbow when one is possible.
- Blocks 80-100% of the attacks it holds a block for.
- Looks only at the current action. It does not save cards, count cards or line up a later attack.

### Skilled

Plays like the beginner, and also:

- **Plans one or two turns ahead.** Moves so that the next action or turn has a good attack.
- **Lines up fire.** As the dragon, moves to a hex from which Fire hits two or three dwarves.
- **Spends what is about to be lost.** With one of two Flight wounds taken, uses Flight cards while the dragon can still fly, even where a Move card would do.
- **Tests for blocks.** Opens with a weak attack (Bite 2) to draw out a block, then follows with a strong one (Bite 3).
- **Saves blocks.** Takes a small hit to keep a block for a bigger one, especially after a weak opening attack.
- **Chooses wounds.** As the dwarves, fills the row that takes away what the dragon needs most.
- **Watches the clock.** As the dragon, knows that the dwarves lose when their cards run out. As the dwarves, avoids wasting cards.

## How the computer plays

### Easy

- Moves, attacks and blocks sensibly enough to look like an opponent.
- Often picks a second-best action, and regularly leaves an opening.
- Does not plan ahead, set up combinations or save blocks.
- Never makes a move that looks broken, such as standing still for a whole game.

### Medium

- Plans its own current turn and takes the good attacks it can see.
- Blocks most attacks.
- Leaves gaps a planning player can use: it does not expect a stronger second attack, and it may line up its dwarves.

### Hard

- Uses the skilled tactics above, including testing for blocks and saving them.
- Considers what the player could plausibly do next turn, from public information.
- Mixes its choices when two are about equally good, so it cannot be read perfectly. For example, it sometimes blocks the weak opening attack and sometimes takes it.
- Can still misjudge: it does not know the player's hand, and it can be unlucky.

## Fair play

These rules hold at every strength:

- The computer never uses hidden information: the player's hand, or the order of either deck. It may use what a person at the table could work out, such as how many cards a hand holds and which cards have been played.
- It gets the same deal and the same rules as the player. Difficulty comes from its choices.
- It looks ahead about as far as a person would: its own current turn, plus a rough idea of the player's next one. It does not search trees of possible games.
- It decides quickly and does not make the page stutter.

## Measuring

A simulation plays scripted versions of the players above against each strength, on both sides, with fixed seeds. The scripted players follow the same fair-play rules as the computer.

Win rates vary by chance. Over 400 games, a measured 50% is accurate to about five percentage points either way. Tune with one set of seeds and confirm with another.

A scripted player only approximates a person. When real games disagree with the simulation, trust the real games and adjust the scripted player.
