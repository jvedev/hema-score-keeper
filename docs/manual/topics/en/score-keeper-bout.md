---
title: Scoring a bout
part: scoring
manuals: table, referee, score-keeper
summary: Start a bout, record hits, doubles and after-blows, give warnings, undo, rounds, and end the match.
---
![A bout before the start.](screenshots/sk-bout.png){phone}

The bout screen shows the clock, both fighters in their colours with their score, and the big action buttons. At the top: the bout number, **Screen awake** (the app keeps the screen on), **Swap colors**, the sync status, **Undo** and **Back to ring**.

1. Press **Start** when the referee starts the bout. The clock runs.
2. For every exchange press **Hit** and enter what happened (below).
3. Give warnings with **Warning**.
4. When the bout is over, press **End match**.

![A running bout: Hit, Warning, Timeout and End match.](screenshots/sk-bout-running.png){phone}

## Recording an exchange

**Hit** opens the score dialog. For each fighter choose **No score**, a number of points, or **Low quality**. The button at the bottom changes with your choice:

- Nobody scored: **No score**.
- One fighter scored: **Hit**.
- Both scored: **First** (under the fighter who hit first, the other is the after-blow) or **Double**. When the rules don't allow after-blows, only **Double**.

**Cancel** closes the dialog without recording anything.

![The score dialog with 2 points chosen for the left fighter.](screenshots/sk-hit-dialog-chosen.png){phone}

## Warnings

**Warning** walks you through three steps:

1. **Choose fighter**.
2. **Choose warning**, for example *Warning* or *Ring out* (the list comes from the ruleset).
3. **Choose penalty**: the points to deduct (0 or more), then **Register warning** and confirm. Some warnings also offer **Disqualify**.

![Step 3 of a warning: the points to deduct.](screenshots/sk-warning-confirm.png){phone}

The bout screen shows the warnings per fighter (**Warnings 0–1**).

## Undo

**Undo** takes back the last recorded action. Use it right away when a wrong button was pressed.

## Rounds, extensions and sudden death

Depending on the ring rules a bout has rounds: **End round** finishes a round, a **Break** counts down, and **Start round {n}** starts the next. A tied score can lead to an **Extension** and then **Sudden death**. The screen shows rounds won, the doubles count and when the maximum of doubles or the point cap is reached.

## Ending the bout

Press **End match** when the referee ends the bout. The score-keeper returns to the ring and the bout shows **Done** with its score. In a tournament the result goes straight into the pool table or bracket.

> **Tip:** In ring mode the scores cannot be edited by double-tapping them, and reset and forfeit are not offered: every change is an exchange or a warning, so the server keeps a complete record.
