---
title: Keeping a ring
part: scoring
manuals: table, score-keeper
summary: Open the ring link, sign in, take over a ring, the bout list, the sync status and ring settings.
---
At the table you score from a phone or tablet in the **score-keeper**. The tournament desk gives you the **ring link** (or its QR code).

![Signing in to keep a ring.](screenshots/sk-ring-signin.png){phone}

1. Open the ring link and sign in with your own account.
2. The ring page shows the tournament, the arena and **You keep this ring**.
3. Press **Open** on the bout to fight. The next bout is marked and named at the top (**Next bout: … vs …**).

![The ring page: bouts in order with their status and score.](screenshots/sk-ring.png){phone}

Each bout shows **Not started**, **Running** or **Done** with its score. Done bouts can't be opened again.

## One table keeps a ring

Only one device scores a ring at a time. If somebody else keeps it, you see **Kept by {name}**, the bouts can only be viewed, and the button **Take this ring** appears. Taking over asks for confirmation: the other device turns read-only and the clock pauses. This is how a new table takes over in the middle of a bout without losing anything.

![Another device keeps this ring: view only, with Take this ring.](screenshots/sk-ring-kept-by-other.png){phone}

## Sync status

Every action is sent to the server at once. The status line tells you how that goes:

| Status | Meaning |
|---|---|
| **All sent** | Everything is on the server. |
| **{n} not sent** | Still sending. |
| **Offline · {n} not sent** | No connection; actions wait on this device and are sent when the connection is back. Keep the page open. |
| **{n} refused by the server** | The server did not accept some actions (for example the bout was already finished elsewhere). Press **OK**; anything listed under *Not applied* must be entered again if it still matters. |

If your sign-in expires the app asks you to sign in again to send the rest. A ring link that was replaced shows "This ring link is no longer valid": ask the desk for the new link or QR code.

## Ring settings

**Ring settings** on the ring page sets the **Fighter colours** (left and right) from the Event's colours. The change applies from the next bout.
