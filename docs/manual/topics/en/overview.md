---
title: The apps at a glance
part: start
manuals: organiser, table, referee, fighter, competition-manager, screens-director, system-admin, event-admin, score-keeper, display, competition-admin, participant-app
summary: Which app does what, who uses it, and how they work together around one server.
---
HEMA Score Keeper is a set of web apps that share one server (the backend) and one database. Everything that happens at a table is stored on the server at once, so other apps (screens, results, the participant app) follow it live, and another table device can take over a ring in the middle of a bout.

| App | Who uses it | What it does |
|---|---|---|
| **Event-admin** | Organisers, Event admins | Events, arenas, the day planning, tournaments with stages, pools and brackets, rulesets, participants and officials, live scoring links, rating competitions inside the Event, and the hall screens (Displays). |
| **Score-keeper** | Table officials | Scores bouts on a phone or tablet: tournament bouts through a ring link, and rating-competition bouts. |
| **Display screens** | Screens in the hall, OBS | Hall scoreboards and transparent OBS overlays per arena. Opened from a screen link, no sign-in. |
| **Competition admin** | Competition organisers | Rating competitions: settings, sign-ups, invite links, the Needs you list, objections with bout chat, the board. |
| **Participant app** | Fighters | Join competitions, see standings and bouts, approve or object to results, bout chat, board, notifications. Installable on a phone. |

## How the pieces fit

1. The organiser builds the Event in Event-admin: arenas, a planning with time slots, a tournament with stages.
2. When the tournament is ready, the organiser switches on live scoring and gives each table its **ring link** (or QR code).
3. The table opens the ring link in the score-keeper, signs in and scores the bouts of that ring.
4. Hall screens and OBS overlays tied to that arena switch to the running bout by themselves.
5. Results flow back into the pool tables and the bracket in Event-admin.

Rating competitions run next to this: bouts are recorded in the score-keeper as **Competition bout**, approved by the referee, and counted in the competition's ranking, which fighters follow in the participant app.

> **Note:** This manual describes what the apps do today. Features marked **HTTPS** only work when the apps are served over HTTPS (installing the participant app and push notifications).
