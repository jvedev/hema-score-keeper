---
title: Results, public page and export
part: event
manuals: organiser, event-admin, participant-app, fighter
summary: The final ranking of each tournament, a page about the Event that anyone can open without signing in, and the bouts as a CSV file.
---
## Final ranking

Everyone who is part of the Event finds **Results** in the participant app: open the Event, then **Results**. Per tournament it shows the ranking, the bracket and the pools with their standings and matches.

A place appears as soon as it is certain, so the ranking fills up during the day. It is called **Final ranking** once every place is known.

![Results in the participant app: the final ranking and the bracket.](screenshots/pa-day-results.png){phone}

- The final decides places 1 and 2, the bronze match 3 and 4. Without a bronze match both losers of the semi-finals are 3rd.
- Fighters who lose in the same earlier round share a place.
- Below them come the fighters who did not reach the bracket, in the order of the pool results.
- A tournament without a bracket is ranked by its pools.
- Somebody disqualified for the tournament gets no place and the others move up. Somebody who withdrew keeps the place they fought for.

The ranking is worked out from the matches. To change it, correct the match; see [Match control](topic:match-control).

After the Event is finished it stays in the participant app for two weeks after its date, with the results first.

## Public page

Anyone with the link can open the public page, without an account: spectators, family, clubs.

1. In Event-admin, open the Event and press **Make public**.
2. The link appears under **Public page**. Open it, or press **Copy link** to share it.

The page shows the date and time, the venue with **Open in maps**, what is happening on each arena, the programme, and the results per tournament. It refreshes by itself every 15 seconds. It shows only the names and clubs of fighters, never volunteers or why somebody is missing.

![The public page on a phone during the final.](screenshots/pa-public-live.png){phone}

![The results of a tournament on the public page.](screenshots/pa-public-results.png)

**Make private** closes the page at once. An Event in draft has no public page.

## Export the bouts

Once the Event is finished, **Export bouts (CSV)** on the Event page downloads every fought tournament match, for example to calculate a rating elsewhere. Each row has the date, tournament, stage and ruleset, both fighters with a fixed id, name and club, the scores, the result (**A**, **B** or **DRAW**) and whether the score or a disqualification decided it. Matches that were not fought are left out.
