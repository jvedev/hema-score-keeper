---
title: Live scoring and ring links
part: tournament
manuals: organiser, table, event-admin, score-keeper
summary: How live scoring starts with the Event, hand out table links per ring, set the ring rules, set colours and scoreboard settings, and correct results.
---
The **Live results** tab connects the tournament to the tables. Each arena with planned bouts becomes a **ring**.

![The Live results tab: rings with their links, and the live results.](screenshots/ea-tournament-live-results.png)

## When live scoring starts

Live scoring is not switched on per tournament: it starts for **every tournament at once when the Event goes live** (see [Events](topic:event-overview)). Until then the tab says *Live scoring starts when the event goes live.* Once the Event is live, the tab shows the number of rings and bouts, and a tournament added later is live straight away.

A match that already has a result (entered in Event-admin before live scoring started) becomes a **Done** bout: the tables do not offer it, and its result stays as it was.

## Rings and links

For every ring:

- **Table keeper link**: the link for the table's phone or tablet. It opens ring mode in the participant app; people assigned to the ring find it there without a link. Whoever opens it signs in and keeps the ring; see [Keeping a ring](topic:score-keeper-ring). **Current keeper** shows who scores it now.
- **Scoreboard link**: a simple read-only scoreboard (no sign-in). For hall screens and OBS use the Event's [Displays](topic:displays-page) instead.
- **Rotate table keeper** / **Rotate scoreboard** make a new link and stop the old one (after confirmation). Use this when a link got out, or to stop a table.
- **Colors**: the left and right fighter colour of the ring.
- **Scoreboard settings**: **Mirrored** (swap sides for a screen facing the table; colours stay with their fighter), **Show next** bout, **Text size** and **Theme** (dark or light).

## Ring rules

The tables score with the live tournament's **ring rules**, set in the **Ring rules** form on this tab:

- **Round time** in seconds (3 minutes by default) and the **points a hit can score** (e.g. `1, 2, 3`).
- **Max doubles** and **point cap per round** (0 = no limit), and the **last-exchange window**.
- **Rounds** (best of; 1 = no rounds) with the **break** between them, and whether overtime comes after **the last round only** or every round.
- **Extensions on a tie**, their length, and **sudden death after the extensions**.

Press **Save rules**. Values outside the allowed range are marked and nothing is saved. A table picks up a change when it opens its next bout. Warnings and their penalties come from the defaults.

![The Ring rules form on the Live results tab.](screenshots/ea-ring-rules.png)

## Live results

The list at the bottom shows the finished bouts with their scores. **Correct** fixes a recorded result.

Once the Event is **Finished**, nothing can be scored or corrected any more. To fix a result afterwards, **Reopen** the Event (with a reason) on the Event page.
