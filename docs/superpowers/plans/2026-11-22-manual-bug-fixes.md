# Bug fixes found while making the user manual (2026-11-22)

Source: `docs/superpowers/plans/2026-11-21-user-manual.md` ("Finding" and "Open / known gaps"). Branch `jetbrains-ai`.

## Status / next

| # | Bug | Outcome | Commit |
|---|---|---|---|
| 1 | End match refused after a live bout (hit, warning with deduction, Timeout + Continue, time up) | **Fixed.** Not the warning/timeout: the refusal was `409 The Event-admin match already has a result outside live scoring.` The dev seed gives Arena B pool-2 match 1 (and all of pool 1) a result before live scoring starts; the projection still offered those bouts as playable. | `515f038` |
| 2 | Pool bouts with results cannot be finished live | **Fixed with #1** (same cause). | `515f038` |
| 3 | No ring-rules editor in the current Event-admin | **Added** on the tournament's **Live results** tab (form + layout fix). | `ede8d81`, `7175a4d` |
| 4 | No Event colour-list editor | **Added** as the **Fighter colours** section on the Event page. | `9a0b729` |
| 5 | "16 volunteers" for the Feder Cup's 16 fighters | **Not a bug**, explained and locked in with a test. | `80ae570` |

### Decisions

- **#1/#2: fix in the projection, not (only) the seed.** `projectDatabaseTournament` now gives a match with a score,
  winner or exchanges a `DONE` bout (`finishedAt` empty so screens don't flash it as just ended), and a later projection
  closes an unstarted bout whose match got a result meanwhile. The external result is left as it is. The seed keeps
  its results: finished pools are useful demo data, and an organiser may enter results by hand before going live, so
  the app has to handle it anyway. Test: `apps/backend/test/database-mode.test.ts` ("projects a match that already
  has a result outside live scoring as a done bout").
- **#5:** the seeded Event has **All fighters are volunteers** on, so `POST /entries` stores a FIGHTER entry as BOTH
  (`apps/backend/src/server.ts`). The overview counts entries that are not FIGHTER-only, which is right. Test in
  `apps/backend/test/event-admin-journey.test.ts`.
- **#3/#4:** the form helpers moved from `event-view` to `packages/ui/src/admin-forms/` (`ring-rules-form.ts`,
  `event-colors.ts`, with their tests). The ring-rules form checks input with the same ranges as the server
  (`ringRulesProblems`) before `PUT /live-tournaments/:id/rules`. The colour editor uses the colour API routes.
- **`event-view` is no longer loaded** (2026-11-22, `7eafad4`): its global `event-view-app.css` (html/body height
  100%, body overflow hidden) stopped long Event-admin pages from scrolling on a laptop. Event-admin no longer imports
  it and the `@hema/ui` barrel no longer re-exports it; Event-admin's `index.html` has the base rules it needs. The
  component's files still exist (with their tests) and can be deleted once nobody needs them as reference.
- Editing an entry focuses the name field (`50b0b5a`).

### Verified

- Laptop check (1366×768, Feder Cup Participants): the page scrolls to the last of 16 rows; Edit on that row
  scrolls back to the form with the name field focused. Full checks green afterwards.
- Backend tests for live/database mode, entries; UI tests for the workspace (ring rules: load, save with PUT,
  invalid input refused before the server), the Event page (colour list render, add, move, refusal message).
- On the running dev stack (old backend first, then restarted on the fix): the old code reproduced the 409 on a
  Feder Cup pool bout; after the restart a re-projection turned every decided bout into Done, and a bout with a hit,
  a warning with deduction, timeout on/off and finish returned 200 and is Done.
- Hall screen result view: a hall screen on Arena A showed state `ENDED` and **Result** right after End match and
  went back after ~15 s (screenshot `display-hall-result.png`).
- Full checks 2026-11-22 after all commits: `npm run typecheck`, `npm test` (all workspaces, 0 failures), `npm run build`, `npm run test:database-mode:smoke` — all exit 0.

- 2026-11-22 (later): **hall result view alignment fixed** (`display-blocks.css`): the pair is a two-column grid
  whose sides share two rows (subgrid), so a name that wraps to two lines no longer pushes that side's score down.
  Checked in Chromium with the real CSS (left name two lines, both scores at the same top) and on the dev stack
  (Open Steel pool-1 "Bout 5", seeded result cleared to play it; new `display-hall-result.png`).

- 2026-11-22 (later, request from the merge session): **"I can't create an arena in an event."** The arena editor
  existed only in `event-view`. Added an **Arenas** section on the Event page (`admin-forms/event-arenas.ts`,
  `event-overview-view`): list in order, add (placed last, colours from the Event's colour list), rename, recolour,
  move up/down (orders renumbered 1..n), delete after confirmation; en/nl texts. Backend: `DELETE /arenas/:id`
  silently cascaded (dropped the arena's scheduled phases and stage links, unlinked matches, live rings, screens); it
  now refuses with 409 `ARENA_IN_USE` (`apps/backend/test/arenas.test.ts`). Checked live: deleting Arena A → 409.
- Full checks after the Arenas work: typecheck, tests (0 failures), build, smoke — all exit 0.
- **Other `event-view` editors the current Event-admin lacks** (audit of its API calls, not fixed here):
  - Event settings: rename the Event, default ruleset, "All fighters are volunteers" (`updateEvent`).
  - Delete an Event (`deleteEvent`) and delete a tournament (`deleteTournament`).
  - Refresh live bouts after schedule changes (`projectDatabaseLive`, `POST /live-tournaments/:id/project`).
  - Result correction: the Live results tab's **Correct** button sets `#showingCorrectionModal` but no dialog is
    ever rendered, so it does nothing (`correctDatabaseLiveResult` is unused outside `event-view`).
  - `createStageArena` (stage–arena links) is legacy; the planner uses scheduled phases instead. Skills and entry
    edits are covered by `updateEntryParticipant`.

### Dev database notes

The DB reset was refused by the agent's permission check, so the screenshots were taken on the existing dev data.
To get there, the dev DB was changed for testing (allowed): the two bouts stuck RUNNING by the old bug were set DONE,
Feder Cup live scoring was activated and two of its bouts were played, a hall screen "Arena A screen" was added, and
the seeded result of Open Steel pool-1 match "Bout 1" was cleared to play it live. A `npm run backend:db:reset` +
`node docs/manual/demo-data.mjs` gives clean data again (the `liveBout`/`resultFlash` steps then work as written).

### Manual

Topics updated: `live-results-and-ring-links` (ring rules form, decided matches become Done), `event-arenas`
(Fighter colours section), `hall-scoreboard` (result screenshot). New screenshots: `ea-ring-rules`,
`ea-event-colors`, `display-hall-result`. `screenshots.mjs` now sets the round time through the Ring rules form and
shoots it, and shoots the colour list. Site rebuilt.

### Open

- `event-view` removal (see above).
