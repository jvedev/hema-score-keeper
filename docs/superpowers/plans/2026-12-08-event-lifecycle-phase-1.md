# Event Lifecycle (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every Event a date, venue, address and an explicit lifecycle status, make the Event the only live switch with a pre-flight checklist (all stages scheduled, minimum officials per role), enforce the editing rules per status, and let Event admins manage every tournament of their Event.

**Depends on:** phase 0 (`2026-12-08-tournament-structure.md`): tournaments are created with all their stages, so "every stage scheduled" is meaningful.

**Architecture:** A pure transition module (`apps/backend/src/events/event-lifecycle.ts`) decides which action is allowed from which status; a route `POST /api/v1/events/:id/transitions` gathers the facts (bouts started/running, scheduled phases), applies the transition and its side effects (activating or removing live scoring for all tournaments) in one transaction. Mutation routes call small guards (`requireEventWritable`, `requireTournamentWritable`, `requireLiveTournamentWritable`). The UI shows the status and the allowed actions the API returns; per-tournament live buttons disappear.

**Tech Stack:** Fastify + Kysely + better-sqlite3 (backend), Vitest 4 (backend and browser-mode UI tests), plain custom elements on `BaseComponent` (`@hema/ui`), API client `@hema/event-admin-api`.

**Spec:** `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` (sections 3.1–3.5; section 5 item 1).

## Global Constraints

- Everything in the repository is English (code, identifiers, comments, commits, docs); UI text goes through `t()` with keys in both `packages/ui/src/i18n/messages/en.ts` and `nl.ts` (`i18n.test.ts` enforces equal key sets and non-empty Dutch).
- Schema change: edit `apps/backend/src/schema.ts` and `BackendDatabase` in `apps/backend/src/db.ts`, bump `SCHEMA_VERSION` from 9 to 10 (phase 0 used 9), then `npm run backend:db:reset` (stop the backend first, see the `dev-services` skill). No migrations or repair code.
- Status values exactly: `DRAFT`, `PLANNED`, `CHECK_IN`, `LIVE`, `FINISHED`, `ARCHIVED`. New events start as `DRAFT`.
- Refusals use `throw new HttpError(409, message, details?, { reason: "<CODE>" })`; reason codes in this plan are part of the API.
- Competitions are not affected by the Event status (no guard on `competitions/*` routes).
- After code changes run `npm run dev:restart`. Use Bash, not PowerShell. Commit after each task (user approved working autonomously with commits per finished part).

## Decisions made in this plan (not in the spec; confirm during review)

1. "Place" = `venueName` + `address`. `PUBLISH` (DRAFT → PLANNED) requires `date`, `venueName` **and** `address` (user decision 2026-12-09). Once PLANNED or later, none of the three can be cleared.
2. *(Confirmed 2026-12-09: warnings only.)* The pre-flight checklist (spec 3.3, amended): tournaments without fighters, stages without a scheduled phase, and scheduled phases below the Event's minimum per role. No ring-device item: rings are created on demand. "Everyone checked in" comes with the check-in desk (phase 4). Hard requirement: at least one scheduled phase in the Event.
3. *(Confirmed 2026-12-09.)* GO_LIVE creates live scoring for **every** tournament of the Event, including ones without planning (they get an empty projection). A tournament created while the Event is LIVE is activated on creation.
4. *(Confirmed 2026-12-09.)* LIVE → CHECK_IN removes the Event's `LiveTournament` rows (their `LiveBout`s cascade; `LiveRing.tournamentId` becomes NULL, so ring links and tokens survive).
5. *(Confirmed 2026-12-09, amended.)* `GET /api/v1/events` hides DRAFT events from anyone who is not an admin of that Event (also when `isPublic` is set: a draft is never public), and hides ARCHIVED events unless `?includeArchived=true` (the admin tool's "Show archived" toggle). This list is the management view: archived events are hidden there even when public. Keeping public events visible for visitors after they end belongs to the public event page (phase 5), not to this list. The public event page itself is phase 4.
6. *(Confirmed 2026-12-09.)* Spec 3.4's "a later withdrawal marks them withdrawn in their remaining bouts" needs the `WITHDRAWN` registration status of the event participant, so it moves to phase 2. Phase 1 only keeps fought matches fixed (Task 6). The check-in desk and gear checker roles are phase 3.

7. *(User decision 2026-12-09.)* The Event has a **start time** and an **end time** (`startTimeMinutes`,
   `endTimeMinutes`, minutes after midnight). One source: the planner's start is the Event's start time
   (`EventSchedule.startTimeMinutes` is removed; slots count from `Event.startTimeMinutes`, default 540 = 09:00).
   The end time is optional (NULL = open end); the go-live checklist warns (`scheduleOverrunsEnd`) when the time
   slots end after it. End must be after start (400).
8. *(User decision 2026-12-09.)* Every schedule starts with a **check-in time slot**: created with the schedule,
   order 0, 30 minutes, label "Check-in", marked `isCheckIn`; its duration and label can change, it cannot be
   deleted or moved, and no scheduled phase may use it (409 `CHECK_IN_SLOT`). Fighting starts after it. Assigning
   check-in desk and gear checker volunteers to it is phase 4.

## Review Focus

1. **Two admins press "Go live" at once**: the second call must get 409 `TRANSITION_NOT_ALLOWED`, not a second activation (status check and update inside one transaction). Test in Task 3.
2. **Scoring from a ring device after FINISHED** (a tablet still open): every live-bout mutation must return 409 `EVENT_READ_ONLY`. Test in Task 5.
3. **An Event admin who did not create the tournament** opens its workspace: all tournament routes and ring scoring must work. Test in Task 2.
4. **Reopen without a reason** (empty or whitespace): 400, status unchanged. Test in Task 3.
5. **LIVE → CHECK_IN after a bout was only started** (RUNNING, no exchanges): counts as started, so refused with `BOUTS_STARTED`. Test in Task 3.

---

### Task 1: Event fields, status column and API shape

**Files:**
- Modify: `apps/backend/src/schema.ts` (`SCHEMA_VERSION` :11, `Event` table :155-161)
- Modify: `apps/backend/src/db.ts` (`EventTable` :68-74)
- Modify: `apps/backend/src/api-types.ts` (`ApiEvent` :277, `ApiEventMutationResult` :293)
- Modify: `apps/backend/src/read-model.ts` (event row mapping ~:785, `toEventMutationResult` :1007)
- Modify: `apps/backend/src/server.ts` (POST /api/v1/events :822, PATCH :923, GET /api/v1/events :807)
- Modify: `apps/backend/scripts/seed-database.mjs` (seed events get a date, venue and status `PLANNED`)
- Modify: `packages/event-admin-api/src/index.ts` (`ApiEvent` :379, `createEvent`, `updateEvent`, `listEvents`)
- Test: `apps/backend/test/event-lifecycle.test.ts` (new)

**Interfaces:**
- Produces: `export type EventStatus = "DRAFT" | "PLANNED" | "CHECK_IN" | "LIVE" | "FINISHED" | "ARCHIVED"` in `api-types.ts`; `ApiEvent` and `ApiEventMutationResult` gain `status: EventStatus; date: string | null` (ISO `YYYY-MM-DD`), `venueName: string | null; address: string | null; minimumOfficials: { JUDGE: number; JURY: number; TABLE: number; FACILITATOR: number }` (PATCH accepts a partial `minimumOfficials`, non-negative integers). Client: `createEvent({eventName, date?, venueName?, address?, ...})`, `updateEvent(id, {date?, venueName?, address?, ...})` accepting `null` to clear, `listEvents({includeArchived?: boolean})`.

- [ ] **Step 1: Write failing tests** in `event-lifecycle.test.ts` using `createTestContext`, `insertUser`, `bearer`:
  - `creates an event as DRAFT with optional date and venue`: POST `{eventName:"Spring Open", date:"2027-04-10", venueName:"Sporthal De Brug", address:"Brugweg 12, Utrecht"}` → 200, body `status === "DRAFT"`, fields echoed.
  - `rejects a malformed date`: `date:"10-04-2027"` → 400.
  - `refuses to clear date, venue or address once PLANNED`: set status to `PLANNED` in the DB, PATCH `{date:null}`, `{venueName:null}` and `{address:""}` → each 409 reason `PLACE_AND_DATE_REQUIRED`; `PUBLISH` without an address → 409 `PLACE_AND_DATE_REQUIRED`.
  - `stores minimum officials per role`: new event → `{JUDGE:1, JURY:1, TABLE:1, FACILITATOR:0}`; PATCH `{minimumOfficials:{JURY:2}}` → JURY 2, others unchanged; `-1` → 400.
  - `refuses status in PATCH`: PATCH `{status:"LIVE"}` → 400 (mirrors competitions admin-routes :90).
  - `hides DRAFT events from non-admins and ARCHIVED by default`: one DRAFT, one PLANNED, one ARCHIVED event; anonymous GET /api/v1/events returns only the PLANNED one; the DRAFT event's admin also sees the DRAFT one; `?includeArchived=true` adds the ARCHIVED one; an ARCHIVED event with `isPublic` is also hidden without the flag; a DRAFT event with `isPublic` stays hidden from non-admins.
- [ ] **Step 2: Run** `npm run test --workspace @hema/backend -- test/event-lifecycle.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Schema: add to `Event` `"status" TEXT NOT NULL DEFAULT 'DRAFT' CHECK ("status" IN ('DRAFT','PLANNED','CHECK_IN','LIVE','FINISHED','ARCHIVED'))`, `"date" TEXT`, `"venueName" TEXT`, `"address" TEXT`, `"reopenedAt" TEXT`, `"reopenedByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL`, `"reopenReason" TEXT`, `"minJudges" INTEGER NOT NULL DEFAULT 1`, `"minJury" INTEGER NOT NULL DEFAULT 1`, `"minTable" INTEGER NOT NULL DEFAULT 1`, `"minFacilitators" INTEGER NOT NULL DEFAULT 0` (each `CHECK (... >= 0)`); bump `SCHEMA_VERSION` to 10; mirror in `EventTable`. Date validation: `/^\d{4}-\d{2}-\d{2}$/` plus a real calendar date. Empty strings for venue/address are stored as NULL.
- [ ] **Step 4: Run** the test file → PASS; then `npm run test --workspace @hema/backend` (only the 4 known pre-existing failures may remain: live-store ×2, live-bouts, display-data) and `npm run typecheck`.
- [ ] **Step 5: Reset the dev database** (`npm run backend:db:reset` with the backend stopped) and commit: `feat(backend): add event date, venue and lifecycle status`.

### Task 1b: Event start and end time; the default check-in slot

**Files:**
- Modify: `apps/backend/src/schema.ts` (`Event` gets `"startTimeMinutes" INTEGER NOT NULL DEFAULT 540` and
  `"endTimeMinutes" INTEGER` with range checks 0–1439; `EventSchedule.startTimeMinutes` removed;
  `ScheduleTimeSlot` gets `"isCheckIn" INTEGER NOT NULL DEFAULT 0`), `apps/backend/src/db.ts`
- Modify: every reader of `EventSchedule.startTimeMinutes` (`grep -rn startTimeMinutes apps/backend/src packages`,
  15 places in source: schedule read model, live projection, displays, planner UI, client) to read the Event's
  start time; the planner's "start time" field edits the Event.
- Modify: schedule creation (the route/helper that inserts `EventSchedule`) to insert the check-in slot;
  slot delete/reorder routes refuse the check-in slot; scheduled-phase create/update refuse it
  (`CHECK_IN_SLOT`, like the existing break check in `live/database-mode.ts:125`).
- Modify: `apps/backend/scripts/seed-database.mjs` (seeded schedule gets the check-in slot first)
- Modify: `packages/event-admin-api/src/index.ts`, the planner UI (check-in slot shown first, no delete/move,
  no phases), i18n en/nl
- Test: `apps/backend/test/event-lifecycle.test.ts`, the schedule tests, planner UI tests

- [ ] **Step 1: Write failing tests**: PATCH event `{startTimeMinutes: 510, endTimeMinutes: 1080}` → stored and the
  schedule's first slot starts at 08:30; end before start → 400; a new schedule has exactly one check-in slot at
  order 0 (30 min, `isCheckIn: true`); deleting or moving it → 409 `CHECK_IN_SLOT`; a scheduled phase on it →
  409 `CHECK_IN_SLOT`; the go-live checklist reports `scheduleOverrunsEnd` when the slots end after `endTimeMinutes`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; full backend and UI suites; typecheck.
- [ ] **Step 5: Commit** `feat(backend): event start and end time and a default check-in slot`.

### Task 2: Event admins manage every tournament of their Event

**Files:**
- Modify: `apps/backend/src/tournaments/access.ts` (`isEventTournamentAdmin`)
- Test: `apps/backend/test/tournament-admin.test.ts` (extend)

**Interfaces:**
- Produces: `isEventTournamentAdmin(executor, tournamentId, user)` returns true for SYSTEM_ADMIN, a `TournamentAdmin` row, **or** `isEventAdmin(executor, tournament.eventId, user)`. All 26 `requireEventTournamentAdmin` call sites and `requireLiveRingAccess` inherit this.

- [ ] **Step 1: Write failing tests**: `an event admin who did not create the tournament can manage it`: user B is EventAdmin only; GET entries, POST an entry, PATCH a stage → 2xx. `a tournament admin of another event is still refused` → 403. `an event admin can score on a ring without a scheduled assignment`: via `requireLiveRingAccess` route (use `live-fixtures.ts` with B as caller) → 2xx.
- [ ] **Step 2: Run** `npm run test --workspace @hema/backend -- test/tournament-admin.test.ts` → FAIL.
- [ ] **Step 3: Implement** the extra check in `isEventTournamentAdmin` (look up `Tournament.eventId`; import `isEventAdmin` from `../events/access.js`).
- [ ] **Step 4: Run** the file → PASS; full backend suite.
- [ ] **Step 5: Commit** `fix(backend): event admins manage all tournaments of their event`.

### Task 3: Lifecycle transitions and the Event as the only live switch

**Files:**
- Create: `apps/backend/src/events/event-lifecycle.ts` (pure)
- Create: `apps/backend/src/events/event-lifecycle-routes.ts` (`registerEventLifecycleRoutes(app, database)`, registered next to the others at server.ts:322-335)
- Create: `apps/backend/src/events/event-facts.ts` (queries)
- Modify: `apps/backend/src/live/database-mode.ts` (`activateDatabaseTournament` :65, `projectDatabaseTournament` :99-120)
- Modify: `apps/backend/src/live/live-routes.ts` (remove `POST /api/v1/tournaments/:id/live` :62; GET stays)
- Modify: `apps/backend/src/server.ts` (POST tournaments :1342: activate when the Event is LIVE)
- Modify: `apps/backend/test/live-fixtures.ts` (`createLiveTournament`) and every test that posts to `/tournaments/:id/live` (13 files; `grep -rln '/live"' apps/backend/test`)
- Modify: `apps/backend/src/read-model.ts` (`requireEventApi` adds `allowedActions`)
- Test: `apps/backend/test/event-lifecycle.test.ts`, `apps/backend/test/event-lifecycle-unit.test.ts` (new, pure module)

**Interfaces:**
- Produces in `event-lifecycle.ts`:
  - `export type EventAction = "PUBLISH" | "UNPUBLISH" | "OPEN_CHECK_IN" | "CLOSE_CHECK_IN" | "GO_LIVE" | "BACK_TO_CHECK_IN" | "FINISH" | "REOPEN" | "ARCHIVE" | "RESTORE"`
  - `export interface EventFacts { hasDateAndVenue: boolean; scheduledPhaseCount: number; boutsStarted: boolean; boutRunning: boolean }`
  - `export class EventTransitionError extends Error { constructor(readonly reason: EventTransitionReason, message: string) }` with `EventTransitionReason = "TRANSITION_NOT_ALLOWED" | "PLACE_AND_DATE_REQUIRED" | "NO_SCHEDULED_PHASE" | "BOUTS_STARTED" | "BOUT_RUNNING"`
  - `export function transitionEvent(status: EventStatus, action: EventAction, facts: EventFacts): EventStatus`
  - `export function allowedEventActions(status: EventStatus, facts: EventFacts): EventAction[]`
- Produces in `event-facts.ts`: `loadEventFacts(executor: DbExecutor, eventId: string): Promise<EventFacts>`; `loadGoLiveChecklist(executor, eventId): Promise<GoLiveChecklist>` with `interface GoLiveChecklist { tournamentsWithoutFighters: {id: string; name: string}[]; unscheduledStages: {tournamentId: string; tournamentName: string; stageId: string; stageName: string}[]; scheduleOverrunsEnd: boolean; understaffedPhases: {scheduledPhaseId: string; tournamentName: string; stageName: string; arenaName: string; startTime: string; role: "JUDGE" | "JURY" | "TABLE" | "FACILITATOR"; assigned: number; required: number}[]; scheduledPhaseCount: number }`. A role counts the phase's `ScheduledAssignment` rows with that role.
- Produces routes: `GET /api/v1/events/:id/go-live-checklist` (EventAdmin) → `GoLiveChecklist`; `POST /api/v1/events/:id/transitions` (EventAdmin) body `{action: EventAction, reason?: string}` → `ApiEvent`. `ApiEvent.allowedActions: EventAction[]` (detail route only; `[]` in the list).
- Produces in `database-mode.ts`: `activateDatabaseTournament(executor, sourceTournamentId, userId, now, options?: { allowEmpty?: boolean })`; with `allowEmpty` the "Schedule at least one tournament phase" 409 is skipped and the projection is empty.

Transition table (values from spec 3.2):

| From | Action | To | Condition (reason when it fails) |
|---|---|---|---|
| DRAFT | PUBLISH | PLANNED | `hasDateAndVenue` = date, venue name and address all set (`PLACE_AND_DATE_REQUIRED`) |
| PLANNED | UNPUBLISH | DRAFT | — |
| PLANNED | OPEN_CHECK_IN | CHECK_IN | — |
| CHECK_IN | CLOSE_CHECK_IN | PLANNED | — |
| CHECK_IN | GO_LIVE | LIVE | `scheduledPhaseCount > 0` (`NO_SCHEDULED_PHASE`) |
| LIVE | BACK_TO_CHECK_IN | CHECK_IN | `!boutsStarted` (`BOUTS_STARTED`) |
| LIVE | FINISH | FINISHED | `!boutRunning` (`BOUT_RUNNING`) |
| FINISHED | REOPEN | LIVE | reason non-blank (checked in the route → 400) |
| FINISHED | ARCHIVE | ARCHIVED | — |
| ARCHIVED | RESTORE | FINISHED | — |

Any other pair → `TRANSITION_NOT_ALLOWED`.

"Started" for `boutsStarted` (event level, through `Tournament.eventId`): any `LiveBout` with status `RUNNING` or `DONE` or with a `LiveExchange` row, or any `Match` with a score, a winner or an `Exchange` row (same notion as `requireBracketUntouched`, bracket-routes.ts:176). "Running": any `LiveBout.status = 'RUNNING'`.

- [ ] **Step 1: Write failing unit tests** (`event-lifecycle-unit.test.ts`): one `it.each` over the table rows (allowed → expected status), one over the four failing conditions (expected `reason`), `TRANSITION_NOT_ALLOWED` for `DRAFT/GO_LIVE` and `ARCHIVED/REOPEN`, and `allowedEventActions("LIVE", {…boutsStarted:true, boutRunning:false})` equals `["FINISH"]`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `event-lifecycle.ts`. **Step 4: Run** → PASS.
- [ ] **Step 5: Write failing route tests** in `event-lifecycle.test.ts`:
  - `goes live: activates every tournament, including unplanned ones`: Event in CHECK_IN with tournament T1 (scheduled phase) and T2 (none); POST `{action:"GO_LIVE"}` → status LIVE; GET `/tournaments/T1/live` and `/T2/live` both `active: true`; T1 has bouts.
  - `refuses GO_LIVE without any scheduled phase` → 409 `NO_SCHEDULED_PHASE`, status unchanged.
  - `checklist lists tournaments without fighters, unscheduled stages and understaffed phases`: T1 with POOL scheduled and ELIMINATION not scheduled → one `unscheduledStages` item; the POOL phase with 1 Judge and 0 Table → one `understaffedPhases` item `{role:"TABLE", assigned:0, required:1}`; after setting `minimumOfficials.TABLE` to 0 the item disappears.
  - `back to check-in removes live scoring when nothing was fought`; ring tokens from `GET /events/:id/arena-rings` are the same before and after.
  - `back to check-in is refused once a bout has started (RUNNING, no exchanges)` → `BOUTS_STARTED` (Review Focus 5).
  - `finish is refused while a bout is running` → `BOUT_RUNNING`.
  - `reopen requires a reason` (`""`, `"   "` → 400; Review Focus 4) and records `reopenedAt`, `reopenedByUserId`, `reopenReason`.
  - `concurrent GO_LIVE`: two parallel injects; exactly one 200, the other 409 `TRANSITION_NOT_ALLOWED`; one `LiveTournament` per tournament (Review Focus 1).
  - `a tournament created while LIVE is live at once`.
  - `per-tournament activation route is gone`: POST `/tournaments/:id/live` → 404.
  - `only event admins may transition`: tournament-only admin → 403.
- [ ] **Step 6: Run** → FAIL. **Step 7: Implement** `event-facts.ts`, the routes (status read, check, update and side effects inside `database.transaction()`; map `EventTransitionError` to `HttpError(409, message, undefined, { reason })`), `allowEmpty`, removal of the per-tournament POST, activation in tournament create, `allowedActions` in `requireEventApi`. Side effects: GO_LIVE and REOPEN activate every tournament that has no `LiveTournament` row (`allowEmpty: true`); BACK_TO_CHECK_IN deletes the Event's `LiveTournament` rows.
- [ ] **Step 8: Update the fixture and tests**: add `goLive(ctx, eventId, admin)` to `test/helpers.ts` (sets status `CHECK_IN` in the DB, then POSTs `GO_LIVE`); `createLiveTournament` and the 13 files use it instead of the removed route.
- [ ] **Step 9: Run** the full backend suite (only the 4 known failures) and `npm run typecheck`.
- [ ] **Step 10: Commit** `feat(backend): event lifecycle transitions; the event is the only live switch`.

### Task 4: Read-only guards for FINISHED and ARCHIVED

**Files:**
- Create: `apps/backend/src/events/event-guards.ts`
- Modify: mutation routes in `apps/backend/src/server.ts` (event PATCH/DELETE :923/:953 except status-free actions below, admins :871/:892, rulesets :966/:999, schedule :1046-1183, scheduled phases and assignments :1204-1340, tournaments :1342/:1500/:1589, tournament admins :1434/:1470, arenas :1597-1650, entries :1670-1797, stages :1806-1939, stage arenas/officials :1948-2017, match schedule :2032/:2054, match complete :2070), `apps/backend/src/tournaments/bracket-routes.ts`, `apps/backend/src/events/event-color-routes.ts`, `apps/backend/src/displays/display-routes.ts`, `apps/backend/src/live/live-routes.ts` (PUT rules :235, POST project :141), `apps/backend/src/live/ring-routes.ts`
- Test: `apps/backend/test/event-read-only.test.ts` (new)

**Interfaces:**
- Produces in `event-guards.ts` (each throws `HttpError(409, "This event is finished and read-only.", undefined, { reason: "EVENT_READ_ONLY" })` when the Event status is FINISHED or ARCHIVED, 404 when the entity is missing):
  - `requireEventWritable(executor: DbExecutor, eventId: string): Promise<void>`
  - `requireTournamentWritable(executor: DbExecutor, tournamentId: string): Promise<void>`
  - `requireLiveTournamentWritable(executor: DbExecutor, liveTournamentId: string): Promise<void>`
- Exempt: `POST /events/:id/transitions`, `DELETE /api/v1/events/:id` (deleting a finished event stays possible for its admins), the `isPublic` flag in PATCH, all `competitions/*` routes.

- [ ] **Step 1: Write failing tests**: an Event in FINISHED with one tournament, entry, stage, ruleset, arena and colour; `it.each` over one representative request per route group (PATCH event name, add event admin, edit ruleset, add time slot, add scheduled phase, add tournament, add entry, edit stage, generate bracket, add arena, add colour, add display screen, PUT live rules, complete match) → 409 `EVENT_READ_ONLY`; PATCH `{isPublic:true}` → 200; ARCHIVED behaves the same.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** the guards and call them first thing after the access check in every listed mutation route. **Step 4: Run** → PASS; full suite.
- [ ] **Step 5: Commit** `feat(backend): finished and archived events are read-only`.

### Task 5: Live scoring respects the Event status

**Files:**
- Modify: `apps/backend/src/live/bout-routes.ts` (start :212, exchanges, undo, finish, timeout, correction, clock), `apps/backend/src/live/ring-routes.ts` (claim)
- Test: `apps/backend/test/event-read-only.test.ts` (extend)

**Interfaces:**
- Consumes: `requireLiveTournamentWritable` (Task 4), `goLive` helper (Task 3).

- [ ] **Step 1: Write failing tests** (`live-fixtures.ts`): after FINISH (no bout running) a keeper call to start a bout, add an exchange, undo, finish, timeout, correct a result and claim a ring each → 409 `EVENT_READ_ONLY` (Review Focus 2); after REOPEN with a reason the correction succeeds.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** the guard calls (resolve `LiveBout.tournamentId` / `LiveRing.eventId`). **Step 4: Run** → PASS; full suite.
- [ ] **Step 5: Commit** `feat(backend): no live scoring on finished events`.

### Task 6: Nothing already fought changes while LIVE

**Files:**
- Modify: `apps/backend/src/server.ts` (entry delete/move :1734/:1797, scheduled phase update/delete :1204-1241, assignment delete :1328, match schedule :2032/:2054, stage edit/delete :1806-1939)
- Test: `apps/backend/test/event-live-editing.test.ts` (new)

**Interfaces:**
- Produces in `event-guards.ts`: `requireMatchesNotStarted(executor: DbExecutor, matchIds: string[]): Promise<void>` → 409 reason `ALREADY_FOUGHT` when any match counts as started (same notion as Task 3).

- [ ] **Step 1: Check existing guards first.** For each route listed above, read its handler and note whether it already refuses changes to started matches (`requireUnscored`, `requireBracketUntouched`, ruleset `locked`). Record the result as a table in this plan's Status section; only routes without a guard get one.
- [ ] **Step 2: Write failing tests** for the routes without a guard: with one fought pool match, deleting one of its fighters' entries, moving its scheduled phase, removing an official from its phase and rescheduling the match → 409 `ALREADY_FOUGHT`; the same changes on an untouched phase → 2xx.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement** `requireMatchesNotStarted` and call it. **Step 5: Run** → PASS; full suite.
- [ ] **Step 6: Commit** `feat(backend): fought matches stay fixed while an event is live`.

### Task 7: Event admin UI — details, status and lifecycle actions

**Files:**
- Modify: `packages/event-admin-api/src/index.ts` (`transitionEvent(id, action, reason?)`, `goLiveChecklist(id)`; remove `activateDatabaseLive` from `ApiClient`)
- Modify: `packages/ui/src/components/events-index-view/events-index-view.ts|.html|.css` (create dialog: date, venue, address; list shows date and status badge; "Show archived" toggle dispatching `events-include-archived-changed`)
- Modify: `apps/event-admin/src/main.ts` (`renderEventsIndex` :242: pass the new fields and `includeArchived`)
- Modify: `packages/ui/src/components/event-overview-view/event-overview-view.ts` (replace the derived label :520-544 and the start modal :149-176/:653-668 and per-tournament `activate-live-event` buttons :178/:395 with: a status badge from `event.status`, one button per `event.allowedActions`, a go-live dialog that shows `goLiveChecklist` and needs explicit confirmation, a reopen dialog with a required reason; add a "Details" section (`data-section="details"`) to edit date, venue, address and the minimum officials per role)
- Modify: `packages/ui/src/components/tournament-workspace-view/tournament-workspace-view.ts` (remove `activateLiveTournament` :1061, action `activate-live` :431 and the button :2620; the Live tab says "Live scoring starts when the event goes live." when not active)
- Modify: `packages/ui/src/i18n/messages/en.ts`, `nl.ts`
- Test: `events-index-view.test.ts`, `event-overview-view.test.ts`, `tournament-workspace-view.test.ts` (extend)

**Interfaces:**
- Consumes: `ApiEvent.status`, `allowedActions`, `date`, `venueName`, `address` (Tasks 1, 3); `GET /events/:id/go-live-checklist`; `POST /events/:id/transitions`.
- i18n keys (en / nl): `events.status.DRAFT` "Draft" / "Concept", `events.status.PLANNED` "Planned" / "Gepland", `events.status.CHECK_IN` "Check-in" / "Check-in", `events.status.LIVE` "Live" / "Live", `events.status.FINISHED` "Finished" / "Afgerond", `events.status.ARCHIVED` "Archived" / "Gearchiveerd"; `events.action.<EventAction>` per action (e.g. `GO_LIVE` "Go live" / "Live gaan", `REOPEN` "Reopen" / "Heropenen"); `events.refusal.<reason>` per reason code from Tasks 1, 3, 4, 6; `events.date`, `events.venueName`, `events.address`, `events.minimumOfficials`, `events.showArchived`, `events.goLiveChecklist.*`, `events.reopenReason`. Remove the now unused `events.startTournamentNow`, `events.startTournamentConfirm`, `events.statusPreparation`, `events.activateLive`, `tournament.liveActivate`.

- [ ] **Step 1: Write failing UI tests** (stub `fetch`): index create dialog sends `{eventName, date, venueName, address}`; list shows the status badge text; overview shows buttons exactly for `allowedActions`; "Go live" opens the checklist and only POSTs `GO_LIVE` after confirmation; "Reopen" is disabled until a reason is typed; a 409 with `reason:"BOUTS_STARTED"` shows `events.refusal.BOUTS_STARTED`; the workspace Live tab has no activate button.
- [ ] **Step 2: Run** `npm run test --workspace @hema/ui -- src/components/event-overview-view` (and the other two) → FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** → PASS; `npm run test --workspace @hema/ui`, `npm run typecheck`.
- [ ] **Step 5: Browser check**: `npm run dev:restart`, open the event admin, walk DRAFT → PLANNED → CHECK_IN → LIVE (checklist shown) → FINISHED → REOPEN (reason) → FINISHED → ARCHIVED → RESTORE; take a screenshot of the overview header in LIVE.
- [ ] **Step 6: Commit** `feat(event-admin): event details, status and lifecycle actions`.

### Task 8: Documentation and status

**Files:**
- Modify: `docs/manual/` topics about starting live scoring and the event page (then `node docs/manual/build.mjs`)
- Modify: `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` (Status: phase 1 implemented)
- Modify: `docs/superpowers/specs/2026-10-25-tournament-mode-design.md` (note that per-tournament activation is replaced by the event lifecycle spec 3.3)
- Modify: `apps/backend/openapi.json` (hand-maintained: `ApiEvent` fields, event create/update, `GET /events?includeArchived`, transitions and go-live checklist routes, removed `POST /tournaments/:id/live`)
- Modify: `docs/superpowers/agent-session-context.md` (resume point)
- Modify: this plan's Status / next

- [ ] **Step 1:** Update the manual topics; build; open `/manual/` and check the changed pages render.
- [ ] **Step 2:** Update spec statuses, the session context and Status / next below.
- [ ] **Step 3: Commit** `docs: event lifecycle phase 1 status and manual`.

---

## Status / next

- 2026-12-08: plan written, awaiting the user's review. Not started.
- 2026-12-08: amended for the go-live checklist (all stages scheduled, minimum officials per role) and the dependency on phase 0.
- 2026-12-09: phase 0 is done. Review with the user started: minimum officials default to JUDGE 1, JURY 1, TABLE 1,
  FACILITATOR 0; decision 1 → date, venue name and address are all required to publish. Schema version is 10
  (phase 0 used 9); Task 8 also updates `openapi.json`. Decision 2 confirmed: the checklist only warns (the admin confirms
  explicitly); only "no scheduled phase at all" blocks GO_LIVE. New request: the Event gets a start and end time.
  Decided: one source — the Event's start time *is* the planner's start (`EventSchedule.startTimeMinutes` moves to /
  is driven by the Event); the end time is the planned closing time and the go-live checklist warns when the time
  slots run past it. Also requested: every schedule starts with a default **check-in** time slot (from the Event's
  start time) to which volunteers can be assigned, in particular check-in desk and gear checker volunteers.
  Decided (A): phase 1 creates the check-in slot (Task 1b); the check-in desk and gear checker roles, their
  Event-level assignment to that slot and their rights come with the check-in desk (phase 4).
  Decision 3 confirmed (all tournaments go live). Decision 4 confirmed (ring links and tokens are kept). Decision 5 confirmed: in the management list archived events are hidden unless "Show archived" (public ones too); public visibility for visitors is the public page (phase 5); a draft is never shown to non-admins. Decision 6 confirmed: withdrawal moves to phase 2. **Review of the decisions is complete; next: the user picks an execution approach and phase 1 starts.**
- Next (old): then user reviews this plan (especially "Decisions made in this plan") and picks an execution approach. Before starting, the bracket ring placement browser acceptance (:5180) is still open.
- 2026-12-09: execution started inline (executing-plans). Done: Task 1 (`4169bbc`), Task 1b (`0b4b136`), Task 2
  (`22865b6`), Task 3 (`d368179`; lifecycle transitions, go-live checklist, `POST /tournaments/:id/live` removed).
  Backend suite: only the 4 known failures. The dev database is still on schema 9: `npm run backend:db:reset` needs
  the user's permission (it was refused once by the auto-mode classifier). **Next: Task 4 (`EVENT_READ_ONLY`).**
- 2026-12-09, Task 6 step 1 — existing guards against changing fought matches:

  | Route | Existing guard | Task 6 |
  |---|---|---|
  | `DELETE /entries/:id` | none | `ALREADY_FOUGHT` when a match of the entry has started |
  | `PATCH /entries/:id` (move to another tournament) | none | same, only when the tournament changes |
  | `PATCH /scheduled-phases/:id` | none | `ALREADY_FOUGHT` when a match scheduled in the phase has started |
  | `DELETE /scheduled-phases/:id` | none | same |
  | `DELETE /scheduled-assignments/:id` | none | same, for the assignment's phase |
  | `PUT /matches/:id/schedule`, `DELETE /matches/:id/schedule` | none (projection refuses moving a scored live bout, but the route stored the change first) | `ALREADY_FOUGHT` for the match |
  | `PATCH /stages/:id` | `STAGE_STARTED` for structure changes (`stagesHaveStarted`) | kept; names and other fields stay editable |
  | `DELETE /stages/:id` | none | `ALREADY_FOUGHT` when a match of the stage has started |
- 2026-12-09: Tasks 4–8 done: Task 4 (`953096a`, read-only events), Task 5 (`203b1bb`, no live scoring on finished
  events), Task 6 (`16f1bee`, fought matches fixed), Task 7 (`0b8ab4b`, Event-admin status, actions, go-live and reopen
  dialogs, Details section, events list status and "Show archived"), Task 8 (manual, OpenAPI, spec statuses).
  Tests: UI 514/514; backend only the 4 known pre-existing failures; typecheck only the known `mock/fixtures/events.ts`
  errors. Rulings are in the SDD ledger and the final report. **Next:** whole-branch review (fresh reviewer), then with
  the user's permission `npm run backend:db:reset` (schema 10) + `npm run dev:restart` and the browser check of Task 7
  step 5 (overview status/actions/dialogs, Details save, events list badge and Show archived, planner check-in slot).
- 2026-12-09: whole-branch review done (fresh reviewer): no Critical; the five Review Focus items hold. Fixed (tests
  RED→GREEN in `test/event-live-editing.test.ts`): moving a tournament/entry/stage into a FINISHED or ARCHIVED Event
  (`EVENT_READ_ONLY`), moving a tournament into or out of a LIVE Event (new 409 `EVENT_LIVE`), deleting a tournament
  with fought matches and changing a fought stage beyond name/timing (`ALREADY_FOUGHT`). Deferred: a DRAFT Event is
  still readable by id via `GET /events/:id` (phase 5, public page); minors in the final report. Backend: only the 4
  known failures; UI 514/514. **Next:** the user's permission for `npm run backend:db:reset` (schema 10) +
  `npm run dev:restart`, then the Task 7 step 5 browser check.
- 2026-12-09: with the user's permission the dev database was reset to schema 10 and the services restarted. Browser
  check (:5182) passed: events list badge, date/venue and Show archived (`?includeArchived=true`); Event page status
  and actions; Details save (Table minimum 2 shows up in the checklist); Open check-in → go-live checklist (09:30
  after check-in) → Live (Back to check-in correctly absent: the seed has fought matches) → Finish → Reopen with a
  reason → Live; planner shows the fixed Check-in slot. Found and fixed: the seed still put the pools in round 0, so GO_LIVE
  failed on the seeded event (new `test/seed-database.test.ts`, RED→GREEN); disabled dialog buttons now look disabled.
  Not checked in the browser: typing an end time (covered by the UI test). **Phase 1 is done. Next:** phase 2 of the
  event lifecycle spec (participants, withdrawal) — write its plan and review it with the user first.
