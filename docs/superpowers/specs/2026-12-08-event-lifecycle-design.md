# Event lifecycle, participants and check-in design

Status: Approved (2026-12-08). Phase 0 implemented (2026-12-09); phase 1 (lifecycle, details, check-in slot, read-only and live-editing guards) implemented 2026-12-09 — see `plans/2026-12-08-event-lifecycle-phase-1.md`; phase 2 (event participants, volunteering, skills, withdrawal) implemented 2026-12-10, browser-checked and reviewed 2026-12-11, awaiting the user's acceptance — see `plans/2026-12-09-event-lifecycle-phase-2.md`.
Event-day app extended in a design interview on 2026-12-20 (section 3.5c, new roles in 3.5, checks in 3.8,
phases 3–9 in section 5 replace the former phases 3–4).
Date: 2026-12-08
Source: design interview with the product owner on 2026-12-08 (24 decisions, recorded below)

## 1. Goal

Turn an Event from a named folder of tournaments into a managed, dated occasion with its own
lifecycle: planned, checked in at the door, run live, finished and archived. Make the person who
attends an Event (fighter, volunteer or both) a first-class record, add a check-in desk with an
optional gear check, a final ranking per tournament, and a public event page.

## 2. Current state (verified 2026-12-08)

- `Event` has a name, ruleset, `allFightersAreVolunteers` and `isPublic`; no date, place or status.
  "Live" on the event page is derived from its tournaments.
- Each tournament has its own live switch; "Start tournament now" starts the first tournament that
  is not live yet.
- People exist per tournament only (`Entry`, kind FIGHTER / VOLUNTEER / BOTH). Volunteer role
  willingness (`judgeVolunteer` etc.) and `Skill` (one level per skill) live on `User`.
- Event admins are not automatically tournament admins in code (27 routes check
  `requireEventTournamentAdmin` only), contrary to the 2026-11-20 decision that an Event admin
  manages every part of their Event.
- No check-in, no gear check, no final ranking (`ranking-view` is exported but unused), no closing
  or archiving, no data flow from tournaments to Competitions.

## 3. Decisions

### 3.1 Event fields

- An Event has one **date** (one-day events only; multi-day is a later phase), a **venue name** and
  an **address**, both free text. The public page turns the address into a map link.
  Publishing an Event (DRAFT → PLANNED) requires all three: date, venue name and address
  (user decision 2026-12-09); from PLANNED on they cannot be cleared.
- An Event has a **start time** and an optional **end time** (user decision 2026-12-09). The start time is
  also the start of the Event planning (one source). Every planning starts with a **check-in time slot**
  from the start time; fighting begins after it. Check-in desk and gear checker volunteers are assigned
  to that slot when the check-in desk is built (phase 5). The go-live checklist warns when the programme
  runs past the end time. The checklist only warns; only "no scheduled phase at all" blocks going live.
- An Event has an explicit **status**; nothing about it is derived from its tournaments.

### 3.2 Lifecycle

`DRAFT → PLANNED → CHECK_IN → LIVE → FINISHED → ARCHIVED`

| Status | Meaning |
|---|---|
| DRAFT | Visible to admins only, even when `isPublic` is set. Date and place may be empty. |
| PLANNED | Date and place required. Public when `isPublic` is set. |
| CHECK_IN | The check-in desk is open. |
| LIVE | All tournaments are live; check-in stays open (late arrivals, afternoon tournaments). |
| FINISHED | Everything is read-only. |
| ARCHIVED | Hidden from default lists, read-only, can be restored. |

Transitions:
- Forward one step at a time, set by an Event admin.
- PLANNED → DRAFT: always allowed.
- CHECK_IN → PLANNED: always allowed; existing check-ins are kept.
- LIVE → CHECK_IN: only while no bout has started in the Event.
- Once any bout has started, LIVE only moves forward to FINISHED.
- LIVE → FINISHED: only when no bout is running.
- FINISHED → LIVE ("reopen"): allowed for an Event admin with a mandatory reason; who, when and why
  are recorded.
- ARCHIVED → FINISHED: restore.

### 3.3 The Event is the only live switch

- Setting the Event to LIVE makes all its tournaments live. Tournaments have no live switch of
  their own any more; which tournament fights on which ring and when follows from the planning.
- Competitions stay independent of the Event status.
- Going LIVE is always allowed after a **pre-flight checklist**; the admin confirms explicitly.
  The only hard requirement: at least one scheduled phase in the Event. A tournament without
  planning simply has nothing to fight yet. Checklist warnings (amended 2026-12-08):
  - tournaments without fighters;
  - **every stage of every tournament scheduled**: each stage has at least one scheduled phase on
    an arena;
  - **officials per scheduled phase**: every scheduled phase (pools, elimination and finals) meets
    the Event's **minimum per role**, an Event setting with defaults Judge 1, Jury 1, Table 1,
    Facilitator 0 (e.g. "Longsword pool 2, Arena B 10:00: 0 of 1 Table");
  - **everyone checked in**: added together with the check-in desk (section 5, phase 5).

### 3.4 Editing rules per status

- Until LIVE: everything editable.
- LIVE: everything that has not been fought yet stays editable; what has been fought or is running
  is fixed:
  - participants can be added or withdrawn while their pool has not started; a later withdrawal
    marks them "withdrawn" in their remaining bouts;
  - planning (time slots, rings, officials) can change for phases and bouts that have not started;
  - a ruleset is locked once a stage using it has started;
  - results change only through the correction form, with revision history.
- FINISHED and ARCHIVED: read-only.

### 3.5 Roles and rights

- **Event admin**: all rights on all tournaments of the Event, the check-in desk and the Event
  status. (Fixes the code mismatch in section 2.)
- **Tournament admin**: rights scoped to one tournament (participants, stages, brackets,
  corrections); cannot change the Event status.
- **Check-in desk** (per Event): may check people in, fill in check-in data and add participants at
  the door (section 3.5c); nothing else.
- **Gear checker** (per Event): may record protection and weapon checks only (section 3.8).
- Added 2026-12-20 (section 3.5c):
  - **Head referee** (per tournament or for the whole Event): inspects and edits score and warning
    events, disqualifies, withdraws a no-show, moves a match to another arena, checks people in and
    records checks, within their tournament(s).
  - **Volunteer coordinator** (per Event): assigns, swaps and replaces officials, sends confirmation
    requests and records answers on someone's behalf, approves replacement proposals, sends messages,
    checks people in and adds participants at the door.
  - **Director** (per Event): controls the display screens only.
  - The existing FACILITATOR official role is shown as **Ringmaster** (fighters' armbands, point of
    contact for the ring's progress, water, etc.).
- A person may hold several roles; the app shows the sections of all of them. The Event admin may do
  everything.
- Every check records who did it and when.

### 3.5a Tournament structure (added 2026-12-08)

- The **ruleset is about the bouts only** (scoring, time, point or exchange limits, extension and
  sudden death, cards). Tournament structure is stored separately.
- The four bracket settings live on the **bracket root stage** (the ELIMINATION stage, or the SEMI_FINAL/FINAL
  stage of a finals-only structure), next to `eliminationParticipantCount`: **seeding**, **pairing**,
  **bronze match** and **separate final stages**. Pool sizes stay on the POOL stage.
- Each stage gets a "Structure" block in the tournament workspace where these settings are shown
  and editable while nothing in that stage has been fought.
- **Creating a tournament** chooses a structure; all chosen stages are created at once so they can
  be scheduled immediately:
  - *Pools → Elimination → Finals* (default): POOL, ELIMINATION, and BRONZE_FINAL + FINAL as
    separate stages;
  - *Pools → Elimination*: POOL, ELIMINATION (final and bronze inside the elimination stage);
  - *Pools → Semi-finals → Bronze → Gold*: POOL, SEMI_FINAL, BRONZE_FINAL and FINAL; filling from the
    pool results takes the top four seed places into the semi-finals (1 v 4 and 2 v 3, pool-mates
    kept apart), and the semi-final winners go to the FINAL while the losers go to the BRONZE_FINAL;
  - *Pools → Bronze → Gold*: POOL, FINAL and BRONZE_FINAL (no elimination bracket); filling from the
    pool results takes the top two seed places into the FINAL and, with a bronze match, places three
    and four into the BRONZE_FINAL;
  - *Pools only*;
  - *Elimination only* (with or without separate finals).
  Without a bronze match the SEMI_FINAL/FINAL structures omit the BRONZE_FINAL stage (and POOLS_FINALS
  takes only the top two). Other structures (such as two pool rounds) are added by hand afterwards;
  stages can be added or removed while nothing has been fought.
- Creation dialog fields and defaults: structure *Pools → Elimination → Finals*; number to the
  elimination **16** (or "everyone"); seeding by pool result; pairing keeps pool-mates apart as long
  as possible; bronze match **yes**; finals as separate stages **yes**. Within an Event the dialog
  is prefilled with the choices of the previously created tournament.
- *Elimination only*: fighters with an entry seed are placed on their seeded position; the others
  fill the remaining positions by a **stored random draw** (regenerating gives the same bracket
  while nothing has been fought); byes go to the top seeds when the count is not a power of 2.

### 3.5b Event-day app (added 2026-12-08)

- Preparation and the day itself are separated. **Preparation** stays in the Event admin (laptop),
  later organised as tabs at the top (to be brainstormed in a later phase).
- **The day itself** gets one new **phone-first app** (installable PWA) with sections per role and
  Event status:
  - check-in desk (check-in desk role), gear check (gear checker role);
  - **ring mode** for whoever is assigned to a ring (Table, Judge, Jury) and for admins: the
    current score-keeper becomes a module of this app; after claiming a ring the app locks into
    full-screen ring mode that is only left deliberately; the scoring code loads only when a ring
    is opened; the old score-keeper URL redirects so existing QR codes and ring links keep working;
  - for Event admins: day overview per ring (current and next bout, bouts left, ahead/behind the
    planning), Event status actions (open check-in, go live with checklist, finish, reopen),
    check-in progress (fighters and volunteers present, who is missing per pool), **activating
    time slots** (moving the current slot), and small interventions: withdraw a no-show, replace an
    official, move a bout to another ring, correct a result.
- Large planning changes, rulesets and tournament structure stay in the Event admin.

### 3.5c Event-day app, extended (user decisions 2026-12-20)

Design interview of 2026-12-20; extends 3.5b, which stays valid where not changed here.

**One app.** The event-day app is the existing participant app (`apps/competition`) extended with
sections per role and Event status; Competitions stay in it. One install, one sign-in. Preparation
stays in the Event admin.

**Linking code (account ↔ event participant).**
- When a person is added to an Event (single add or bulk import), their event participant gets a
  **linking code** at once. The Event admin shows per participant **Copy link** and a QR code, plus a
  **CSV export** of all participants (name, club, linking link) for the organiser's own mail or group
  app. No sending from the app, no printable cards (later, if wanted).
- The link is **single-use**: opening it lets the person choose a password or sign in with an existing
  account; the account is then linked to the person and the event participant. Afterwards the link
  says "already linked, sign in in the app". An admin can make a new link.
- The check-in desk shows no QR code. The app is **optional**: check-in never requires a linked account.
- In the app a participant can show their **own QR code** so a desk or checker finds them at once
  (NFC later). Searching or picking a name from a list is always possible and is the default.

**Adding participants at the door.**
- The check-in desk, volunteer coordinator, head referee and Event admin may add a participant on the
  day (name, club, tournaments, volunteer); they are checked in at once and get a linking code.
- Allowed only when the **Event switch** ("participants may be added at the door"; it also covers
  volunteers) is on **and**, per tournament, that tournament's switch is on.
- A tournament disappears from this choice as soon as its pool stage starts, whatever the switch says.
  A fighter added while the pools are already assigned gives the admin a notice on the day overview
  ("new fighter: re-assign pools?"); re-assignment is never automatic.

**Overviews (everyone with a role on the day, and fighters).**
- **Arena overview**: all arenas side by side; per arena ahead/behind the schedule, matches fought and
  to go, and an ETA for the end of the running pool. Tapping an arena shows its matches, progress and a
  result list per match per pool.
- **ETA**: from the planned durations while few matches are fought, then increasingly from the arena's
  measured pace. **Ahead/behind** always compares with the (possibly shifted) schedule. Fighters see
  when their pool is expected to start.
- **Event timeline**: progress of the whole Event, ahead/behind, and what happens where.
- **Fighters** also see the bracket in the eliminations and **their own matches in full detail**
  (every score, warning and correction with its time, read-only); other matches show result and
  standings only.
- **Volunteers** see their duties: role, arena and when they are expected.
- **Ringmaster**: read-only view of their arena (current and next matches, progress, ETA).

**Results, corrections and disqualification (head referee and Event admin only).**
- Drill down per match to all score and warning events and edit them.
- **Disqualify** either for the match only (the fighter loses it and continues) or for the whole
  tournament (reuses the withdrawal logic with its own status and reason; the remaining matches are
  walkovers and the fighter gets no place in the final ranking).
- **Within a phase** a change is recomputed automatically (pool table; in the bracket the new winner
  moves on while the next match has not been fought). **Across phases** nothing is recomputed: the app
  warns what already depends on it (e.g. "bracket already filled from this pool") and the head referee
  or admin adjusts by hand (swap a fighter, set a result). A change is never refused; every change
  records who, when and why.

**Time slots.**
- The Event admin moves to the next time slot by hand ("Next time slot"); nothing is automatic.
- When ahead (or behind), the admin can move the next slot with a start time (e.g. "starts in 15
  minutes"). All later slots shift with it; ETAs and ahead/behind use the new schedule; fighters and
  volunteers with a duty in a shifted slot get one notification with their new time.

**Volunteers on the day.**
- The planner's pre-assignment stays the assignment. Per phase it is **confirmed**: the request "can
  and will you still?" goes out when the previous phase on that arena has finished; the coordinator or
  admin can assign and ask by hand earlier (e.g. a pool is done and it is clear who goes through).
- Asking happens through the app or in person; the coordinator records answers on behalf of people
  without a phone (most people do not have their phone at hand, so the coordinator walking round is
  the main channel).
- A missing answer triggers nothing automatically: the coordinator sees open requests and how long
  they have been open; the day overview shows e.g. "2 of 3 judges confirmed". Starting a phase is
  never blocked.
- On a refusal, a no-show, a person not registered or late, the app makes a **replacement proposal**
  that the coordinator or admin approves and the replacement confirms.

**Messages and notifications.**
- Event admin and coordinator send messages to everyone, all volunteers, a role, an arena (everyone
  assigned there, including the fighters of the running pool), a tournament's fighters, or one person.
  A message can be a **yes/no question**; the sender sees each answer. Volunteer confirmation requests
  use the same mechanism. No chat.
- Notifications always arrive **in the app over the local network** (WebSocket, sound/vibration,
  badge) while it is open; the coordinator sees whether a request was seen. **Web Push** is an extra
  that works only when the venue has internet (push services are on the internet). Automatic
  notifications: pool starts in about 15 minutes, duty expected in about 15 minutes, "your match is
  next", one update when an ETA moves a lot, shifted time slots.

**Ring mode.** A person confirmed for the table of an arena sees a large "Open ring <arena>" button;
Event admins and head referees can open any ring. The coordinator assigns a stand-in first. Old ring
links keep redirecting (3.5b).

**Screens.** The director panel and all-screens control of the display-screens spec (its phase 2)
become a section of this app for the Director role and Event admins; the layout editor and state rules
stay in the Event admin.

**Rights on the day** (Event admin: all):

| Action | Head referee | Coordinator | Check-in desk | Gear checker | Director | Ringmaster |
|---|---|---|---|---|---|---|
| Check in, add at the door | ✓ | ✓ | ✓ | | | |
| Record protection / weapon checks | ✓ | | | ✓ | | |
| Withdraw a no-show | ✓ | | | | | |
| Replace officials, assign volunteers | | ✓ | | | | |
| Move a match to another arena | ✓ | | | | | |
| Edit score / warning events, disqualify | ✓ | | | | | |
| Time slots, Event status | | | | | | |
| Control screens | | | | | ✓ | |
| Send messages | | ✓ | | | | |
| Overviews (read) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

### 3.6 Event participant

- New concept: **event participant** = person × Event. Check-in, gear check, volunteer role and
  (later) custom attributes live here. A person checks in once per Event.
- Tournament entries hang under the event participant and only mean "fights in this tournament".
- **Volunteering is Event-level**: an event participant is a fighter (via entries), a volunteer, or
  both. The planner assigns volunteers from the whole Event across all tournaments.
  `allFightersAreVolunteers` becomes the default when adding fighters.
- **Registration status** on the event participant: `REGISTERED`, `CONFIRMED`, `WITHDRAWN`.
  For now admins enter participants (optionally by import); self-registration is a later phase and
  must fit this status without rework.
- **Role preferences** (judge, jury, table, other): a default per person, copied onto the event
  participant when added, then editable per Event without changing the person's default.

### 3.7 Skills

- Two levels per skill:
  - **self-assessed** level: on the person, valid for all Events, set by the person;
  - **assessed** level: per Event, set by an Event admin, with who and when.
- Automatic volunteer assignment uses the assessed level when present, otherwise the self-assessed
  level. The planner shows both.
- For a new Event, the latest assessment from an earlier Event is shown as a **suggestion**
  ("Judge 3, assessed at Event X, 2026-10-12") that an admin can adopt with one click; it is never
  applied automatically.
- **Privacy**: skills are never public. A participant can see and edit their own self-assessed
  level but can never see how an organisation assessed them. Assessed levels are visible only to
  admins of that Event (and system admins).

### 3.8 Check-in and gear check

- The check-in desk screen opens at CHECK_IN and stays available during LIVE: search a person,
  check in, record the gear check.
- Gear check is **registration only**: `PASSED`, `FAILED` or not done, with who, when and a note;
  re-checking is possible. It never warns or blocks anywhere.
- Changed 2026-12-20 — two optional checks:
  - **Protection check**: an Event setting *not recorded* (also when referees check it in the pools),
    *once per Event*, or *per tournament* (then each tournament has its own on/off).
  - **Weapon check**: per tournament, a list of weapons to check (e.g. longsword and buckler); empty
    when the tournament supplies its own weapons. Result: approved or rejected (flex, length and weight
    are not recorded separately).
  - The checker searches or picks a name (or scans the participant's own QR code) and sees only the
    tiles that apply, e.g. *Gear*, *Longsword*, *Buckler*. Tiles are grey (not checked), green
    (approved) or red (rejected, optional note); a tap changes the state. One Gear checker role does
    both checks. The overview shows the head referee and admin who has not been checked.
- From CHECK_IN on, automatic pool assignment uses **checked-in fighters only** (can be switched
  off). The planner shows per pool who has not checked in yet.
- No-shows are withdrawn manually by an admin; nothing is withdrawn automatically.
- An admin can re-run pool assignment at any moment before that tournament's pool stage starts.

### 3.9 Results and public page

- **Final ranking per tournament**, computed from results, never edited by hand: places 1–2 from
  the final, 3–4 from the bronze final (without a bronze final both semi-final losers share 3rd);
  earlier bracket losers share the place of their round (5–8, 9–16, …); fighters who did not reach
  the bracket are ordered by pool result. A disqualification is handled as a result correction.
- **Public event page** (no sign-in) when `isPublic` is set and the Event is PLANNED or later:
  date, venue and programme; per ring the current and next bout; pool results, brackets and final
  rankings. Only name and club of participants are shown. When `isPublic` is off only the
  per-screen token links work.
- **Export** of finished tournament bouts (fighters, scores, date, ruleset) for the quarterly
  external Glicko-2 rating. Tournament bouts keep everything needed for a later Competition link.

## 4. Later phases (out of scope now)

- Self-registration for Events.
- Custom attributes per Event (definition: name, type yes/no / text / choice, applies to fighter /
  volunteer / all, shown at check-in; value per event participant), e.g. diet, loaner gear.
- Multi-day Events.
- Tournament bouts counting for linked Competitions.

## 5. Implementation phases

0. **Tournament structure** (section 3.5a): bracket settings move from the ruleset to the
   ELIMINATION stage, structure choice and defaults at tournament creation, Structure block per
   stage, elimination-only seeding with a stored draw. *Built and browser-checked 2026-12-09
   (`77d6fc4`..`1d65178`).*
1. **Event lifecycle**: date, venue, status and transitions (including back-steps and reopen),
   Event as the only live switch (remove per-tournament live), pre-flight checklist (all stages
   scheduled, minimum officials per role), editing rules per status, Event-admin rights fix.
2. **Event participant and volunteers**: event participant with registration status, Event-level
   volunteering, role preferences per Event, two skill levels with per-Event assessment and
   suggestions, planner assigns volunteers Event-wide. *Implemented 2026-12-10 (plan
   `plans/2026-12-09-event-lifecycle-phase-2.md`), including withdrawal; pending the dev database reset and
   the browser check.*
Phases 3–9 replace the former phases 3 (event-day app) and 4 (check-in desk); order agreed 2026-12-20
(sections 3.5b and 3.5c):

3. **App base**: the participant app becomes the event-day app with sections per role; new roles
   (head referee, volunteer coordinator, director, gear checker; FACILITATOR shown as Ringmaster);
   linking code per event participant with link, QR and CSV export; own QR code in the app. *Built and browser-checked
   2026-12-21 (plan `plans/2026-12-20-event-day-app-phase-3.md`, `93756ce`..`136d712`).*
4. **Overviews for everyone**: arena overview (ahead/behind, fought/to go, ETA), Event timeline,
   results per pool and arena, bracket, own matches in detail, volunteer duties, ringmaster view. *Built and
   browser-checked 2026-12-21 (plan `plans/2026-12-21-event-day-app-phase-4.md`).*
5. **Check-in and checks**: check-in, adding at the door with its switches, protection and weapon
   check tiles and settings, checked-in-only auto-assignment, not-checked-in indicators in the
   planner, re-assign-pools notice, "everyone checked in" in the go-live checklist. *Built and
   browser-checked 2026-12-23 (plan `plans/2026-12-21-event-day-app-phase-5.md`, from `d24cb89`); scanning a
   QR code with a real phone camera is still to be tried.*
6. **Ring mode**: score-keeper as a module, opened from the assignment, redirect from the old URL.
   *Built 2026-12-23 (plan `2026-12-23-event-day-app-phase-6.md`). Until phase 8 adds confirmation, the
   assignment itself gives the button.*
7. **Match control**: drill-down and editing of score/warning events, disqualification, recompute
   within a phase and warn across phases, small interventions, Event status actions, next/shifted
   time slots. *Built and browser-checked 2026-12-23 (plan `plans/2026-12-23-event-day-app-phase-7.md`).
   Disqualified for the tournament follows the withdrawal rules: unfought pool matches are void, bracket
   matches walkovers.*
8. **Volunteers on the day**: confirmation per phase, replacement proposals, coordinator screens,
   messages with yes/no questions, in-app notifications and Web Push. *Built and browser-checked
   2026-12-23 (plan `plans/2026-12-23-event-day-app-phase-8.md`; schema 15). Somebody who said no keeps
   the duty until replaced, without the large ring button.*
9. **Screens**: director panel in the app (display-screens spec phase 2). *Built and browser-checked
   2026-12-23 (plan `plans/2026-12-23-event-day-app-phase-9.md`; schema 16).*
10. **Results and public**: final ranking per tournament, public event page with map link,
   Glicko-2 export. *Built and browser-checked 2026-12-23 (plan
   `plans/2026-12-23-event-day-app-phase-10.md`; no schema change). A pool is one arena in one time slot.*

Later: brainstorm on the Event admin (laptop) with tabs at the top, plus the items in section 4.

Each phase gets its own plan in `docs/superpowers/plans/` and is agreed before implementation.
Schema changes follow `AGENTS.md`: edit `apps/backend/src/schema.ts` and reset the dev database.

## 6. Documents this supersedes or makes stale

- `docs/event-planner-design.md`: describes `EventVolunteer` and `Pool` tables and exactly one
  Judge/Jury/Table per phase; none of these match the code.
- `docs/superpowers/plans/2026-11-07-unified-event-admin-ux*.md`: still assume spreadsheet mode and
  a `/stages/:stageId` route.
- `docs/superpowers/specs/2026-10-25-tournament-mode-design.md`: per-tournament live activation is
  replaced by section 3.3 of this spec; its bracket settings in the ruleset (section 11) move to
  the ELIMINATION stage (section 3.5a).
