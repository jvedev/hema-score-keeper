# Event-day Overviews (Event lifecycle phase 4) Implementation Plan

> **For agentic workers:** execute task by task; keep **Status / next** at the bottom current after every task so work can stop and resume at any point.

**Goal:** Everyone with a place in an Event sees, in the participant app, how the day is going: all arenas side by side (ahead/behind, fought/to go, ETA), the Event timeline, results per pool and arena, the bracket, a fighter's own matches in full detail, a volunteer's duties, and a read-only arena view for the ringmaster.

**Spec:** `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` section 3.5c "Overviews" and section 5 item 4.

**Depends on:** phase 3 (`2026-12-20-event-day-app-phase-3.md`): `/me/event-day`, the Event page with sections in `apps/competition`.

## Current state (verified 2026-12-21)

- Time slots store `order` and `durationMinutes` only; a slot's start is the Event start plus the earlier durations (`event-facts.ts:142`). A scheduled phase is stage × arena × slot (one pool). No stored planned duration per match: the planner uses `ceil(maxDurationSeconds / 60) + timeBetweenMatchesMinutes` (`event-planner-view.ts:1684`, `calculatePoolDurationMinutes` :1930).
- `Match` has no status column: fought = score, winner or exchanges (`hasResult`, `database-mode.ts:381`; `poolMatchFinished` in `@hema/ranking`). Pool matches belong to a phase through stage + arena + `Round.roundNumber` (= slot order); bracket matches through `ScheduledMatch`.
- After going live a `LiveBout` per match has `startedAt` / `finishedAt` (a result decided outside live scoring has `finishedAt` NULL) and `LiveExchange` rows with wall-clock `createdAt`; corrections store the old state in `LiveBoutRevision`. Warnings are only counts on `LiveBout` (no log); penalty points are DEDUCTION exchanges with a time.
- Reusable: `display-data.ts` (`arenaBouts`, `currentBoutOf`, `pendingInOrder`, `ringStateOf`), `live/bout-pools.ts`, `@hema/ranking` `poolStandings`, `bout-display.ts`/`bout-score.ts`. No overview, ETA or ahead/behind logic exists. `requireLiveRingAccess` refuses fighters and ringmasters; `/events/:id/schedule` exposes full user objects (not for participants).
- The participant app polls (`screens/live-tournament.ts`, 7 s); there is no Event-level socket (that comes with notifications in phase 8).
- `LiveRing.tournamentId` is overwritten by the last projected tournament: overviews select bouts by ring / arena, never by `LiveRing.tournamentId`.

## Global constraints

- English in the repo; UI text through `t()` in `en.ts` and `nl.ts` (Dutch uses "evenement", like the rest of the catalog).
- Schema changes are not expected in this phase; if one turns out necessary, it follows AGENTS.md and the reset needs the user's approval.
- Every time-dependent computation uses `app.now()` (tests drive it with `TestClock`).
- Do not stage the user's unrelated working-tree changes; Bash, not PowerShell; `npm run dev:restart` after code changes.

## Decisions made in this plan (agent decisions within the spec; for the user's review)

1. **Who may read.** All overview endpoints are for people with a place in the Event: a non-withdrawn event participant, anyone with an Event role, an Event admin, a tournament admin of one of its tournaments, or a system admin. Everything is read-only. Skill levels and contact data never appear.
2. **Planned pace** per match = `ceil(maxDurationSeconds / 60) + timeBetweenMatchesMinutes` of the match's stage and ruleset (the planner's formula, moved to a shared pure function in `@hema/ranking` or a new small module in `apps/backend/src/events/` and reused by the planner where practical).
3. **Measured pace** per arena and phase = median interval between consecutive `finishedAt` times of live-scored matches in that phase (the first one measured from its `startedAt`); results without `finishedAt` are skipped. **Blend:** `pace = planned × (1 − w) + measured × w` with `w = min(measuredCount, 6) / 6`.
4. **ETA** of a running phase = now + (matches to go) × pace, minus the elapsed time of a running match (not below its own share). A phase not started yet starts at the later of its planned start and the ETA of the phase before it on the same arena; its ETA end = that start + count × pace.
5. **Ahead/behind** of a running phase, in whole minutes: `now − (plannedStart + fought × plannedPace)`; positive = behind, negative = ahead. Before a phase starts: behind = `max(0, now − plannedStart)` once the planned start has passed. The planned start is the slot start (slot shifting arrives in phase 7 and will feed the same function).
6. **Phase status**: *not started* (nothing fought, no bout running), *running*, *done* (every match fought or void by withdrawal).
7. **Other people's matches** show fighters, result, score and status only; **own matches** (the signed-in user is one of the fighters) show every exchange and deduction with its wall-clock time, current warning counts, and every correction (who, when, the old score). Event admins and head referees see detail for every match (read-only here; editing is phase 7).
8. **Volunteer duties** = the person's non-FIGHTER `ScheduledAssignment` rows: role (FACILITATOR shown as Ringmaster), tournament and stage, arena, slot label, planned start and expected start (decision 4).
9. **Ringmaster section**: a person with a FACILITATOR duty gets a "Ringmaster" section linking to the arena view of the arena of their current or next duty.
10. **Pools are phases.** A pool is one scheduled phase (stage × arena × slot), named "<stage> · <arena> · <slot label>"; standings per pool from `@hema/ranking` `poolStandings`.
11. **Bracket** is returned by the backend as rounds of matches (round, position, fighters, score, winner, status) per bracket stage; the app draws simple columns (no reuse of the admin's private renderer).
12. **Refresh** by polling every 15 seconds while an overview screen is open, plus a manual refresh button; screens dispose their timer on leave.

## Tasks

### Task 1: Backend overview computation (pure) — [x] done 2026-12-21
- New `apps/backend/src/events/day-progress.ts`: pure functions taking phases (planned start, match count), matches (fought, started/finished times) and `now`, returning per phase status, fought/to go, pace, ETA, ahead/behind, expected start (decisions 2–6). Unit tests with fixed times in `test/day-progress.test.ts` (no database).

### Task 2: Backend loaders and routes — [x] done 2026-12-21
- `apps/backend/src/events/day-overview-routes.ts`, access per decision 1:
  - `GET /api/v1/events/:id/day/arenas`: per arena the current (or next) phase with tournament/stage/slot, status, fought/to go, ahead/behind, ETA, running match and the next two; plus the current slot.
  - `GET /api/v1/events/:id/day/timeline`: slots with planned start, and per slot the phases per arena with status, fought/total and ETA/behind.
  - `GET /api/v1/events/:id/day/arenas/:arenaId`: the arena's phases in order, each with matches (order, fighters, status, score, winner, withdrawn) and pool standings.
  - `GET /api/v1/events/:id/day/tournaments/:tournamentId/bracket` (decision 11).
  - `GET /api/v1/events/:id/day/me`: own pools (phase, arena, planned and expected start, status), own matches (opponent, status, score, arena, expected time) and duties (decision 8).
  - `GET /api/v1/events/:id/day/matches/:matchId`: match detail; full detail per decision 7, otherwise the result only.
- `/me/event-day` gains `ringmaster: boolean` (has a FACILITATOR assignment).
- OpenAPI; participant-app client methods and types; backend tests per route (access, a pool before and during live scoring with `TestClock`, bracket, own detail vs other detail, corrections listed).

### Task 3: Participant app screens — [x] done 2026-12-21
- Event page sections become live: *Arenas* (everyone), *Timeline* (everyone), *My matches* (fighters), *My duties* (volunteers), *Ringmaster* (decision 9), *Brackets* (one link per tournament with a bracket stage). Routes `/events/:id/arenas`, `/events/:id/arenas/:arenaId`, `/events/:id/timeline`, `/events/:id/me/matches`, `/events/:id/matches/:matchId`, `/events/:id/me/duties`, `/events/:id/brackets/:tournamentId`.
- Pure mappers with tests (ahead/behind text, ETA text, status chips, bracket columns), screen tests for the main states, polling with disposer (decision 12). Mobile-first.

### Task 4: Demo data, browser check, docs
- Extend the seed (or a dev script) so the seeded Event has an unfought pool phase, a scheduled bracket and officials incl. a ringmaster, so overviews show real numbers after going live; reset only with the user's approval (no schema change, so a re-seed may be enough).
- Browser check on the participant app (mobile): arenas, arena detail, timeline, own matches and detail, duties, bracket; manual topic for the event day overviews; spec section 5 item 4, this plan's status, `agent-session-context.md`.

## Status / next

- 2026-12-21: plan written. Next: Task 1.
- 2026-12-21: Tasks 1–2 built (not committed, not browser-checked).
  - `plannedMatchMinutes` (decision 2) is in `@hema/ranking` (`match-pace.ts`, with test; ranking `dist` rebuilt). The
    event planner still has its own copy of the formula (it needs match minutes and the gap separately); switching it
    is optional.
  - Task 1: `apps/backend/src/events/day-progress.ts` (pure: `dayProgress`, `measuredPace`, `blendedPace`), tests in
    `test/day-progress.test.ts`. Refinements within decisions 3–6: void matches (withdrawals; in a bracket also
    walkovers) count as fought but take no planned or measured time; a phase not started is never expected before now
    (`max(planned start, previous ETA on the arena, now)`); a done phase's ahead/behind is its last finish against the
    planned end (null without live times); a phase without matches is "not started"; expected starts per match too.
  - Task 2: loader `apps/backend/src/events/day-overview.ts` (one model per request: slots with
    planned start, arenas, phases in arena-chain order with matches in bout order, live bouts selected by
    `LiveBout.sourceMatchId`, progress) and routes in `events/day-overview-routes.ts`; access helper
    `requireEventDayAccess` / `hasEventDayAccess` in `events/access.ts` (403 reason `NOT_IN_EVENT`).
    Pool matches without a `ScheduledMatch` order (before going live) are ordered by seed, as going live orders them.
    Wall-clock: Event date + minutes are read in the server's local time zone (the server runs at the venue); `HH:MM`
    texts too.
  - Shapes (OpenAPI schemas `Day*`, app types in `apps/competition/src/api-types.ts`): `DayPhase` (name, tournament,
    stage, arena, slot, status NOT_STARTED/RUNNING/DONE, fought/toGo/total, planned/expected start and expected end as
    ISO + `HH:MM`, `behindMinutes` (+ behind / − ahead / null), `paceMinutes`, `plannedPaceMinutes`); `DayMatch` (order,
    fighterA/B {entryId, name}, status UPCOMING/RUNNING/DONE/VOID, score (live score while running), winner, withdrawn,
    `mine`, expected start). `/day/arenas` → `{ now, currentSlot, arenas: [{ id, name, phase, running, next[2] }] }`;
    `/day/timeline` → `{ now, currentSlotId, slots: [{ …slot, durationMinutes, isBreak, isCheckIn, phases }] }`;
    `/day/arenas/:arenaId` → `{ now, arena, phases: [DayPhase + matches + standings (pools only)] }`;
    `/day/tournaments/:tournamentId/bracket` → `{ tournament, stages: [{ id, name, type, rounds: [{ round, matches
    (+ position, kind) }] }] }`; `/day/me` → `{ now, phases, matches (+ tournament, stage, phaseId, arena, side,
    opponent), duties: [{ id, role, phase }], ringmasterArenaId }`; `/day/matches/:matchId` → `{ match, tournament,
    stage, phaseId, phaseName, arena, detail: FULL|RESULT, full: { startedAt, finishedAt, warningsA/B, exchanges
    (wall-clock, undone flagged), corrections (revision, when, by whom, old score) } | null }`. FULL for the match's
    fighters, Event/tournament admins (incl. system admin) and head referees of the tournament.
  - `/me/event-day` gains `ringmaster: boolean`.
  - Participant-app client: `dayArenas`, `dayTimeline`, `dayArena`, `dayBracket`, `dayMe`, `dayMatch` (+ test).
  - Tests: `day-progress.test.ts` 14, `day-overview.test.ts` 9 (access incl. withdrawn and role holder, planned day
    before live and behind once the slot passed, running pool with TestClock: fought/to go, behind, ETA, running and
    next two, void by withdrawal, timeline, arena with standings, bracket, `me` with FACILITATOR/JUDGE duties and
    `ringmaster`, own vs other match detail, head referee, correction listed). Full backend suite: 678 passed, the 4
    known failures only (live-store x2, live-bouts double, display-data two running bouts). Ranking 49 passed;
    competition 154 passed; typecheck backend, ranking, competition clean.
  - Open: no dev restart was run (left to the coordinator); a match's own ruleset (Match.rulesetId) is not used for the
    planned pace (stage → tournament → Event only).
  - Next: Task 3 (participant app screens).
- 2026-12-21: Task 3 built (not committed, not browser-checked).
  - Routes (all under the Home tab) in `apps/competition/src/router.ts`: `day-arenas`, `day-arena`, `day-timeline`,
    `day-my-matches`, `day-my-duties`, `day-match`, `day-bracket` for the paths of this task; wired in `main.ts`.
  - Pure mapper `src/mappers/day-overview.ts` (+ test): ahead/behind chip (within ±2 min "on schedule", behind = bad,
    ahead = good), phase and match status chips, "12 of 20 fought", phase clock text (running "ends about", done
    "ended", not started "starts about"), expected start with the planned time only when it differs, score, duty role
    (FACILITATOR → Ringmaster), exchange rows (signed points, double/deduction/undone), bracket tournaments from the
    timeline, bracket columns (titled Final / Semi-finals / Quarter-finals / Round of N by main-match count; a
    BRONZE_FINAL stage or bronze match marked). Test fixtures in `src/mappers/day-fixtures.ts`.
  - Event page sections (`mappers/event-day.ts`): *My matches* (fights), *My duties* (volunteers or ringmaster),
    *Ringmaster* (button: loads `/day/me` and opens the arena of `ringmasterArenaId`, toast when none), *Arenas*,
    *Timeline* and *Brackets* (everyone; one link per tournament with a non-POOL phase on `/day/timeline`, "No bracket
    is scheduled yet" otherwise; the page loads the timeline next to `/me/event-day` and ignores its failure). The
    other role sections stay "Available in a later update"; Event admin and head referee get a note that every match's
    detail opens from the arena view (section field `note`).
  - Screens `src/screens/day-overview.ts`: pure `...Html` builders (tested with `@hema/ui` mocked) inside one polling
    frame (back button, "Updated HH:MM:SS", Refresh button, error line; 15 s poll, timer disposed on leave). Arena
    detail, match and bracket go back through the browser history when opened in the app, else to the arenas / Event
    page. In-app links are `a[data-nav]` handled by `wireNavLinks`. Styles at the end of `src/styles.css`.
  - Deviation: a match's start/finish time (`full.startedAt`/`finishedAt`, ISO only) is formatted on the device;
    exchange and correction times use the server's `HH:MM:SS`/`HH:MM`. On a phone at the venue that is the same zone.
  - i18n: `app.eventDay.*` keys added in `en.ts` and `nl.ts`.
  - Tests: competition 199 passed (16 files); typecheck clean; `@hema/ui` i18n 11 passed; a scratch `vite build`
    succeeded.
  - Open: no dev restart or browser check (Task 4). The arenas card is one link (its running/next matches are not
    separately tappable; the arena detail has them).
  - Next: Task 4 (demo data, browser check, docs).
- 2026-12-21: Task 4 done. Demo script `docs/manual/demo-event-day.mjs` (`7b71744`): second pool slot, elimination slot, officials incl. ringmasters, accounts `iris` (fighter, ringmaster of the elimination) and `olaf` (judge), both password "zwaard", Event moved to today and LIVE, 3 bouts played on Arena A and one left running. Browser check (participant app, mobile, as `iris`): Event page sections, Arenas (A running 3 of 6, behind/ETA; B not started, behind), Arena detail with standings and matches, Timeline, My matches, own match detail (exchanges with times, warnings), My duties (Ringmaster), Brackets link ("No bracket yet": the bracket is not filled in the demo; bracket columns are covered by mapper tests only). Fix found in the check: a phase decided before going live showed "Ended <now>"; it now says "Finished" and chains the ETA from its planned end (`endedTime` added to the phase shape). Manual topic `event-day-overviews`. Tests: competition 200, backend day tests 23, i18n 11.
  - Open: `docs/manual/demo-data.mjs` is stale since phase 2 (`POST /entries` refuses `kind`) and stopped half-way, leaving a partial "Feder Cup" tournament in the dev database; long names are cut off in the arena detail's match rows on a phone; the status chip shows twice on an arena card.
  - **Phase 4 complete.** Next: phase 5 (check-in and checks) after the user agrees; write its plan first.
