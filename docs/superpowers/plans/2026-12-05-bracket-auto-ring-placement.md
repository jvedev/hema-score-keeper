# Bracket auto ring placement (spec 11.1)

Status: **approved, implementing** (design approved 2026-12-05, including pre-created final stages).

## Goal

A bracket match with both fighters known appears on the score-keeper rings without anyone planning
it by hand. Manual placement (plan form) keeps priority and is never overwritten. Fixes the reported
problem: elimination phase active, score-keeper shows no bouts. The Final and Bronze final stages
must be plannable in the Event planner **before** the bracket is generated (user decision 2026-12-05).

Design: `specs/2026-10-25-tournament-mode-design.md` section 11.1.

## Current behaviour (verified 2026-12-05, dev database)

- Bracket matches are only projected when they have a `ScheduledMatch` row
  (`apps/backend/src/live/database-mode.ts`, non-pool match without scheduled placement is skipped).
- The dev database has 4 elimination matches, 2 elimination scheduled phases (Arena A/B), but no
  `ScheduledMatch` rows → 0 elimination live bouts.
- Bracket generation: `POST /api/v1/stages/:id/bracket` (`tournaments/bracket-routes.ts`).
  Advancement: `tournaments/bracket-advance.ts` (`advanceBracket`, runs in the result transaction,
  calls `refreshLiveBoutForMatch`).

## Tasks

0. **Pre-create Final/Bronze-final stages (user decision 2026-12-05):** export the bracket settings
   resolution (`bracketSettingsFor`, now private in `tournaments/bracket-routes.ts`) and add
   `ensureFinalStages(executor, tournament, event)`: with `separateFinalStages` on, ensure a FINAL
   stage exists (and a BRONZE_FINAL stage when the bronze match is on), reusing existing stages,
   name `null` so the UI shows its localized type label. Call it: in `POST /api/v1/tournaments`
   (inside the creation transaction), in `POST /api/v1/stages` when an ELIMINATION stage is created,
   and in `PATCH /api/v1/tournaments/:id` when the ruleset changes. `fillBracket` keeps its ensure
   logic (idempotent reuse). Switching the setting off later leaves the stages; the Stages tab can
   delete an unused one.

1. **Auto-placement helper** (backend, new function near `bracket-advance.ts`):
   `autoPlaceBracketMatch(executor, matchId)`: if the match is a bracket match (`bracketKind` not
   null), both `entryAId` and `entryBId` are set, and it has no `ScheduledMatch` row yet, insert a
   `ScheduledMatch` row. Phase choice: rank the tournament's bracket matches by
   `(bracketRound, MAIN before BRONZE, bracketPosition)`; the match's rank *i* maps to the *i mod n*-th
   of its stage's scheduled phases, ordered by (time-slot order, arena order). Order = next free
   bout order within that phase (same rule as pool auto-ordering). No-op when the stage has no
   scheduled phases. Idempotent.
2. **Hooks:**
   - After bracket generation (`POST /stages/:id/bracket`): run the helper for every first-round
     match that already has both fighters (direct seeds; byes stay unplaced until filled).
   - In `advanceBracket`, after `placeInSlot` fills a target match: run the helper for that target
     match (same transaction as the result write, so `refreshLiveBoutForMatch` sees the placement).
3. **Catch-up in the projection** (`projectDatabaseLiveTournament`): before building the desired
   bouts, run the helper for every bracket match of the tournament that has both fighters and no
   placement. This heals existing databases (the current dev database needs no reset) and covers
   phases added later. Already-placed matches are never touched.
4. **Projection guard (revised during implementation):** none. A scheduled bracket match with
   unknown fighters must stay a waiting bout with empty names — that is existing, wanted behaviour
   (the next-match display, and `bracket-fill.test.ts` covers its refresh). Auto-placement itself
   only places a match once both fighters are known. Note: because auto-placed matches are on a
   ring, Event-admin completion refuses for them (same as pools); the existing bracket-fill test
   was updated to fight its semi-final through live scoring.
5. **Tests (backend suite):**
   - generation places first-round matches round-robin over the stage's phases, in bracket order;
   - advancing a result auto-places the next match with both fighters;
   - a manually planned bracket match is never moved or duplicated;
   - un-scheduled (unschedule route) bracket matches stay unplaced until re-advanced;
   - a stage without scheduled phases → no placement, no error;
   - a bracket match with a missing fighter is never auto-placed and never projected without a
     manual placement (a manually placed one stays a waiting bout, as before);
   - separate-final-stages layout: bronze/final are placed in their own stage's phases;
   - catch-up: existing unscheduled bracket matches with both fighters get placed on projection;
   - pre-creation: tournament with a separate-final-stages ruleset immediately has FINAL and
     BRONZE_FINAL stages (plannable before the bracket); without the setting it does not; changing
     the tournament's ruleset creates them.

## Verification (2026-12-05)

- New suite `apps/backend/test/bracket-auto-placement.test.ts`: 9 tests, all pass.
- Full backend suite: 466 passed; the 4 remaining failures (live-store ×2, live-bouts ×1,
  display-data ×1) fail identically on the unmodified tree (verified via `git stash`) and are
  pre-existing, unrelated to this change.
- Backend typecheck: clean. No packages installed.
6. **Verification:** full backend suite, workspace typecheck, `npm run dev:restart`, then browser
   check by the user: score-keeper shows the two semi-finals on Arena A and Arena B (dev database,
   no reset).

## Out of scope

- UI changes (the plan form and matches table keep working as-is).
- Any change to pool match ordering or the scoreboard display.

## Status / next

- 2026-12-05: **implemented and verified.** Dev database healed via a live re-projection: the two
  elimination semi-finals now appear on Arena A and Arena B (14 projected bouts, was 12). No
  database reset was needed. Next: the user's browser acceptance on the score-keeper
  (http://localhost:5180), then nothing further in this phase. Nothing committed (user commits).
