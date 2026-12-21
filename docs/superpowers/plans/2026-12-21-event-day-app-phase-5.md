# Check-in and Checks (Event lifecycle phase 5) Implementation Plan

> **For agentic workers:** execute task by task; keep **Status / next** at the bottom current after every task so work can stop and resume at any point.

**Goal:** The check-in desk, gear checkers, head referees, the volunteer coordinator and Event admins run the door in the participant app: find a person (search, list or their own QR code), check them in, record the protection and weapon checks on tiles, and add participants at the door when the Event and tournament allow it. The Event admin sets this up (switches, protection mode, weapon lists), the planner assigns checked-in fighters and shows who is missing, and the go-live checklist warns about people not checked in.

**Spec:** `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` sections 3.5 (rights table in 3.5c), 3.5c "Adding participants at the door", 3.8, and section 5 item 5.

**Depends on:** phases 3–4 (EventRole + `hasEventRole`, linking codes, `/me/event-day`, Event page sections in `apps/competition`).

## Current state (verified 2026-12-21)

- No check-in, check or weapon data exists. `EventRole` already allows `CHECK_IN_DESK` and `GEAR_CHECKER`.
- Event settings are edited in `event-overview-view.ts` (`#renderDetails`, `PATCH /events/:id`); tournament settings only have name and ruleset (`tournament-workspace-view.ts` `renderTournamentForm`, `PATCH /tournaments/:id`).
- Fighters are assigned to pools **client-side** by the planner (`handleRandomAssignFighters`, `event-planner-view.ts:1286`) through `POST /scheduled-phases/:id/assignments`; the fighter filter is at :1317.
- Go-live checklist: `loadGoLiveChecklist` (`event-facts.ts:112`) with typed lists, shown by `#renderLifecycleDialog` in `event-overview-view.ts`.
- "Started" matches: `startedMatchIds` in `events/withdrawal.ts:134` ignores PENDING live bouts (use this notion; `stagesHaveStarted` counts PENDING bouts and would close at GO_LIVE).
- Creating users needs an admin account (`POST /users`), adding participants needs an Event admin: a desk volunteer cannot add anyone today.
- No QR scanner exists; no npm packages may be added. The native `BarcodeDetector` + `getUserMedia` works in Chromium/Android only.

## Global constraints

- Schema change: edit `schema.ts` + `db.ts`, `SCHEMA_VERSION` 12 → 13, `test/schema.test.ts`; the dev database reset needs the user's approval (asked once the code is ready). `docs/manual/demo-event-day.mjs` re-creates a live demo afterwards.
- English in the repo; UI text through `t()` (en + nl, Dutch "evenement").
- Every check and check-in records who and when (`app.now()`).
- Do not stage the user's unrelated working-tree changes; Bash, not PowerShell; `npm run dev:restart` after code changes.

## Decisions made in this plan (agent decisions within the spec; for the user's review)

1. **Settings.**
   - Event: `doorAddsAllowed` (default off) and `protectionCheckMode` `NONE | EVENT | PER_TOURNAMENT` (default `NONE`).
   - Tournament: `doorAddsAllowed` (default off), `protectionCheck` (on/off, used only when the Event mode is `PER_TOURNAMENT`) and a weapon list (`TournamentWeapon`: name, order; empty = the tournament supplies its own weapons). Weapons can be added, renamed and removed; removing one removes its check results.
2. **Check-in** is `EventParticipant.checkedInAt` / `checkedInByUserId`. Allowed while the Event is CHECK_IN or LIVE (409 `CHECK_IN_CLOSED` otherwise). Undo check-in is allowed (clears both). Withdrawn participants cannot be checked in (409 `PARTICIPANT_WITHDRAWN`).
3. **Checks** are rows in `ParticipantCheck(eventParticipantId, kind PROTECTION | WEAPON, tournamentId NULL, weaponId NULL, result PASSED | FAILED, note, checkedAt, checkedByUserId)`, one row per tile; a tap cycles grey → green → red → grey (grey = no row). Re-checking overwrites with the new who/when. Checks are allowed in the same statuses as check-in and never block or warn anything else.
4. **Tiles per person:** protection mode `EVENT` → one *Gear* tile; `PER_TOURNAMENT` → one *Gear · <tournament>* tile per tournament they fight in that has the protection check on; weapons → one tile per weapon of each tournament they fight in (the label adds the tournament name only when the person fights in more than one tournament with weapons). Volunteers who do not fight get no tiles.
5. **Rights** (spec 3.5c table): check in / undo: Event admin, head referee (any scope), volunteer coordinator, check-in desk. Checks: Event admin, head referee, gear checker. Add at the door: Event admin, head referee, coordinator, check-in desk. System admins count as Event admins.
6. **Adding at the door** is one route that, in one transaction, creates the person (name, optional club; username = name made unique with a number), the event participant, the entries and the volunteer flag, and checks them in; it returns the participant with its linking code (no QR at the desk, per spec). Refused unless the Event switch is on (409 `DOOR_ADDS_CLOSED`), and per tournament unless its switch is on and its pool stage has no started match (409 `TOURNAMENT_CLOSED_FOR_DOOR`). Adding an existing person (picked from the people search) who is not in the Event yet is allowed the same way.
7. **Re-assign notice** is derived, not stored: a checked-in, non-withdrawn fighter with an entry in a tournament whose pool stage already has fighter assignments, but who is in no pool phase of it. Shown to Event admins as a notice on the Event page ("New fighters not in a pool: … — re-assign pools?") and in the planner; nothing is re-assigned automatically.
8. **Planner:** from CHECK_IN on, *Random assign fighters* uses checked-in fighters only, with a checkbox "Checked-in fighters only" (default on from CHECK_IN, off before) to switch it off; every fighter in a pool slot who is not checked in gets a "not checked in" marker.
9. **Go-live checklist** gains `notCheckedIn` (non-withdrawn participants without check-in, fighters and volunteers) as a warning.
10. **Desk data** comes from one endpoint `GET /events/:id/desk` (rights per decision 5 for any of check-in/check/add): participants (id, name, club, status, checked in, tournaments, volunteer, tiles with state and note), counts (checked in / total, checks open), the tournaments open for door adds, and the caller's rights. The app filters locally.
11. **Participant app:** the *Check-in desk* and *Gear check* sections open one shared desk screen (`/events/:id/desk`) in check-in or check mode: search box, filters (Not checked in / Checked in / Checks open / All), a person sheet with Check in / Undo, the tiles (when the user may check), and *Add at the door* (when allowed). *Scan code* appears only when `BarcodeDetector` is available and reads `hema-ep:<participantId>`. Head referees and Event admins see both sections live; the coordinator sees the desk in check-in mode. Polling every 15 s like the overviews.
12. **Event admin:** Event page *Details* gets the two Event settings; the tournament form gets the door switch, the protection check switch (only when the Event mode is per tournament) and the weapon list; the Participants page gets a *Checked in* column (time, or a Check in button for Event admins) and a *Not checked in* filter.

## Tasks

### Task 1: Schema
- `Event.doorAddsAllowed`, `Event.protectionCheckMode`; `Tournament.doorAddsAllowed`, `Tournament.protectionCheck`; `TournamentWeapon`; `EventParticipant.checkedInAt`, `checkedInByUserId`; `ParticipantCheck` with unique tile indexes; `SCHEMA_VERSION = 13`.

### Task 2: Backend
- Settings in `PATCH /events/:id` and `PATCH /tournaments/:id` (+ `ApiEvent`/`ApiTournament`), weapon routes (`POST /tournaments/:id/weapons`, `PATCH/DELETE /tournament-weapons/:id`).
- `apps/backend/src/events/check-in.ts`: `POST/DELETE /event-participants/:id/check-in`, `PUT/DELETE /event-participants/:id/checks` (tile key + result + note), `GET /events/:id/desk`, `POST /events/:id/door-participants`; tile computation as a pure function with unit tests.
- Checklist `notCheckedIn`; derived notice `GET /events/:id/pool-notices` (or a field on the Event overview data) per decision 7; participants list gains `checkedInAt`; `/me/event-day` unchanged.
- API clients (event-admin-api, participant app), OpenAPI, backend tests per route (rights matrix, statuses, door switches and closing at pool start, tiles per mode, notice).

### Task 3: Event-admin UI
- Decisions 8, 9 (checklist line), 12 and the notice of decision 7; UI tests.

### Task 4: Participant app
- Decision 11; mappers with tests (tile cycling, filters, labels), screen tests, routes.

### Task 5: Reset, demo, browser check, docs
- Ask the user for the dev database reset (schema 13); reset, `docs/manual/demo-event-day.mjs` (extend it: Event in CHECK_IN first with a desk volunteer and gear checker, weapons on the tournament), browser check of desk, gear tiles, door add, planner markers and notice; manual topics; spec section 5 item 5; status.

## Status / next

- 2026-12-21: plan written. Next: Tasks 1–2 (backend).
