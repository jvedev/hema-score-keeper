---
title: Events
part: event
manuals: organiser, event-admin
summary: Create an Event, take it from draft to live to finished, and find your way around its page: details, tournaments, rating competitions, planning, rulesets and displays.
---
An **Event** is one gathering, for example a weekend championship. It owns the arenas, the day planning, the rulesets, the hall screens, and any number of tournaments and rating competitions.

![The Events page lists every Event you can manage.](screenshots/ea-events.png)

## Create an Event

1. Open Event-admin and press **New event**.
2. Enter the **Event name** and, if you know them, the **Date**, **Venue** and **Address**.
3. Press **Create event**. The Event's card appears on the Events page with its status (*Draft*); click it to open the Event.

Archived Events are hidden from the Events page; tick **Show archived** to see them.

## From draft to finished

An Event has a status, shown next to its name. The buttons next to the status are the steps that are possible now:

| Status | What it means | Next steps |
|---|---|---|
| **Draft** | Only its administrators see it. | **Publish** (needs date, venue and address). |
| **Planned** | Published; the day is being prepared. | **Open check-in**, **Back to draft**. |
| **Check-in** | Fighters are arriving. | **Go live**, **Close check-in**. |
| **Live** | Every tournament is live on the rings. | **Finish event**; **Back to check-in** only while nothing has been fought. |
| **Finished** | Read-only: nothing can change or be scored. | **Reopen** (with a reason), **Archive**. |
| **Archived** | Kept for the record, hidden from the list. | **Restore**. |

**Go live** first shows a checklist: tournaments without fighters, stages that are not in the planning, a planning that runs past the end time, phases with fewer officials than the minimum, and people who have not [checked in](topic:check-in-and-checks). These are warnings; you can still go live. Only an Event without any planned phase cannot go live.

While the Event is live, what was already fought stays fixed: you cannot delete a fighter who has fought, move or delete a phase in which a bout was fought, or reschedule a fought match.

**Make public** gives the Event a page that anyone can open, and a finished Event can export its bouts; see [Results, public page and export](topic:results-and-public-page).

## Details

The **Details** section holds the **Date**, **Venue**, **Address**, the **Start time** (the planning starts here, with 30 minutes of check-in) and the optional **End time**, and the **Minimum officials per phase** for judges, jury, table and facilitators. The go-live checklist uses the end time and the minimums.

## The Event page

![The Event page with its tournaments and rating competitions.](screenshots/ea-event-overview.png)

- **Event planning**, **Participants**, **Rulesets** and **Displays** (top right) open the Event's planning, people, rulesets and hall screens. The **Participants** page lists everybody who fights or volunteers, their role preferences and judge and jury levels, and lets you withdraw someone; see [Participants](topic:participants).
- **Tournaments**: one card per tournament with its number of fighters and stages. **New tournament** adds one. Use **Delete** and confirm to remove a tournament that has not had a bout fought; see [Tournaments](topic:tournament-create).
- **Rating competitions**: competitions that are part of this Event. **Add competition** creates a new one or attaches an existing one; see [Rating competitions inside an Event](topic:competitions-in-event-admin).
- The arena count shows how many arenas the Event has; see [Arenas and fighter colours](topic:event-arenas).
- The breadcrumb at the top (Events / Event / …) and the Event selector in the top bar take you back up or to another Event.
