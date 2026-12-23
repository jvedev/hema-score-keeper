---
title: Participants
part: tournament
manuals: organiser, event-admin
summary: The Event's people: fighters and volunteers, role preferences, judge and jury skill levels, and withdrawing someone.
---
Everybody who takes part in an Event is one **participant** of that Event, once, however many tournaments they fight in or whether they also help as an official. The **Participants** page (`/events/<event>/participants`) lists them. Open it from the **Participants** button on the Event page or from a tournament's workspace.

A participant has a **status**: **Registered**, **Confirmed** or **Withdrawn**. People you add yourself start as *Confirmed*. They can be a **fighter** (they have an entry in one or more tournaments), a **volunteer**, or both. A person who only volunteers is simply a participant without entries.

## The Participants page

- **Filters**: **All**, **Fighters**, **Volunteers**, **Not checked in** and **Withdrawn**.
- **Checked in**: when the person was checked in; Event admins can **Check in** or **Undo** here during check-in and live. See [Check-in, gear and weapon checks](topic:check-in-and-checks).
- **Add participant**: choose an existing person or enter a new name, tick the tournaments they fight in, and tick **Volunteer** if they also help. The person's own volunteer preferences are copied to this Event.
- **Bulk import**: paste several names (one per line) and choose the tournaments, **Volunteer**, the volunteer roles they want to do and an assessed Judge or Jury level for this Event once; those defaults apply to everyone in the list. Only ticked roles are set; unticked roles keep the person's own preferences. A name that is not known yet creates a new person, and someone who already takes part is skipped, so trying again after an error is safe.
- **Volunteer**: the checkbox decides whether the planner may use this person as an official.
- **Role preferences**: Judge, Jury, Table and Other volunteer work. They start as a copy of the person's own default and can be changed per Event without changing the account.
- **Rename**: changes the person's name on every screen. Somebody who already has an account keeps the username they sign in with.
- **Remove** takes the person out of the Event (use **Withdraw** instead when they have already fought).

## Linking link and CSV export

Every participant gets a personal **linking link** as soon as they are added (one by one or by bulk import). With it, the person connects their account in the participant app to their place in this Event. The app is optional: nobody needs it to be checked in.

- **Link** on a row opens the link with a QR code and **Copy**, and says whether it has been used (**Linked on …**) or not (**Not linked yet**).
- The link works **once**. **New link** makes a fresh one; the old link stops working.
- **Export CSV** downloads all participants (name, username, club, status and link), for example to send the links from your own mail or group app.

What the person sees when they open the link: [Your account in the participant app](topic:participant-account).

## Judge and jury skills

For Judge and Jury the page shows three things:

- the person's **own level** (what they say about themselves; read-only here),
- the **assessed level** for this Event, which you set by clicking a star. The auto-assign in the planner uses it,
- a **suggestion** when the person was assessed in an earlier Event: press **Adopt** to take it over.

> **Note:** Skill levels are never public, and a person never sees the level you assessed them at.

## Withdraw a participant

**Withdraw** opens a dialog that explains what will happen. Withdrawal applies to the whole Event, all tournaments and volunteer jobs of the person:

- **During the pools**: the bouts they have left are cancelled and do not count in the standings.
- **After the pools, before the elimination starts**: the bracket is drawn again without them; the best fighter who did not qualify comes in.
- **During the elimination**: their opponent goes through.
- **A finalist for gold** is replaced by the winner of the bronze final (the bronze match is fought first). Without a bronze match, the best-ranked semi-final loser takes the place.
- **A finalist for bronze** is replaced by the best-ranked quarter-final loser (then losers of earlier rounds). A replacement waits until the round it is picked from has been decided.

A bout that is **running** blocks the withdrawal: let the table finish or correct it first. **Undo withdrawal** is possible only while none of the person's bouts has been marked as withdrawn. In the score-keeper ring, a withdrawn bout shows **Withdrawn**, cannot be started and is skipped as the next bout.

## In the tournament workspace

The tournament's **Participants** tab lists everyone on the Event's Participants page. Click the green **Participating** or red **Not participating** label to add or remove that person from this tournament. **Participants only** filters out everyone not entered. Sort by **Name** or **Ranking**; ranking uses the tournament rating in the first column. Add new people to the Event on its Participants page first. Fighters carry **Volunteer** and **Withdrawn** badges, and a name can be edited here. Volunteering, role preferences and skills are managed on the Event's Participants page.

You can move an entry to another tournament of the Event from **Edit**; that is refused when the person is already there, or has matches or official roles in the current tournament.
