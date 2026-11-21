---
title: Live scoring and ring links
part: tournament
manuals: organiser, table, event-admin, score-keeper
summary: Switch on live scoring, hand out table links per ring, set the ring rules, colours and scoreboard settings, and correct results.
---
The **Live results** tab connects the tournament to the tables. Each arena with planned bouts becomes a **ring**.

![The Live results tab: rings with their links, and the live results.](screenshots/ea-tournament-live-results.png)

## Switch on live scoring

Press **Activate live tournament** and confirm. This cannot be undone. The status then reads **Live active** with the number of rings and bouts.

## Rings and links

For every ring:

- **Table keeper link**: the link for the table's phone or tablet. Whoever opens it signs in and keeps the ring; see [Keeping a ring](topic:score-keeper-ring). **Current keeper** shows who scores it now.
- **Scoreboard link**: a simple read-only scoreboard (no sign-in). For hall screens and OBS use the Event's [Displays](topic:displays-page) instead.
- **Rotate table keeper** / **Rotate scoreboard** make a new link and stop the old one (after confirmation). Use this when a link got out, or to stop a table.
- **Colors**: the left and right fighter colour of the ring.
- **Scoreboard settings**: **Mirrored** (swap sides for a screen facing the table; colours stay with their fighter), **Show next** bout, **Text size** and **Theme** (dark or light).

## Ring rules

The **Ring rules** are what the tables score with. A table picks up a change when it opens its next bout.

| Field | Meaning |
|---|---|
| Round time (seconds) | Length of a round. |
| Points a hit can score | The point buttons in the hit dialog, comma separated. |
| Max doubles (0 = no limit) | Doubles after which the bout ends. |
| Point cap per round (0 = none) | The round ends when a fighter reaches it. |
| Last-exchange window (seconds, 0 = off) | Time at the end in which the last exchange is still fought. |
| Rounds (best of; 1 = no rounds) | Number of rounds. |
| Break between rounds (seconds) | Counted down on the table and the screens. |
| Overtime after | *The last round only* or *Every round*. |
| Extensions on a tie, Extension time | Extra time when the score is tied. |
| Sudden death after the extensions | After the extensions, the next hit wins. |

An invalid value is refused with a message that names the field.

## Live results

The list at the bottom shows the finished bouts with their scores. **Correct** fixes a recorded result.
