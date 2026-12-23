---
title: Hall scoreboard
part: screens
manuals: organiser, table, screens-director, display
summary: What a hall screen shows before, during and after a bout, during a timeout, and when the connection is lost.
---
A **hall** screen tied to a ring follows that ring all day, also when several tournaments use the arena. It needs no attention once the link is open.

| Ring state | The screen shows |
|---|---|
| Before a bout | The Event banner with your logos and **Next** / **After that**: the next match and the one after. |
| Running | Banner, both names in the ring colours, the score, warnings, the phase ("Pool Phase · Round 1 - Pools", "Semi-final" …) and the clock. It switches by itself when a bout starts. |
| Timeout | The clock shows **Timeout**; after 5 seconds the timeout content. |
| Bout ended | The **Result** for about 15 seconds, then back to the next matches. |
| Idle (no bouts) | The banner and the **Schedule**. |

![Before a bout: banner, the current pairing and who's next.](screenshots/display-hall-oncall.png)

![A running bout on the hall scoreboard.](screenshots/display-hall-running.png)

![After End match: the Result for about 15 seconds, with who fights next.](screenshots/display-hall-result.png)

![The final on the hall scoreboard; the round stands at the bottom left.](screenshots/display-final-hall.png)

The clock counts down smoothly. In **sudden death** it shows negative time in red and counts on. Long names get smaller or are cut off with "…" instead of overlapping. The layout fits 16:9 and 4:3 screens.

A **free** screen (not tied to a ring) shows the banner with the coming matches and schedule, never a running bout.

![A free hall screen: who fights next.](screenshots/display-hall-free.png)

## Connection lost

If the screen can't reach the server for 5 seconds it says **Connection lost** but keeps showing the last data. It recovers by itself when the server is back. Don't close the page.
