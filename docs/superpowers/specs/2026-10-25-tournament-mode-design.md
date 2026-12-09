# Tournament mode — design

Status: draft for the user's review (brainstormed 2026-10-25). Note (2026-12-09): per-tournament live activation (`POST /tournaments/:id/live`) is replaced by the Event lifecycle — every tournament goes live with the Event (`2026-12-08-event-lifecycle-design.md` section 3.3). Builds on the competition platform (phases 1–7, see `2026-10-19-competition-admin-design.md` §4.10, "future tournament mode").

> **Superseded in part (user decision 2026-11-17).** Spreadsheet (sheet) mode is dropped: the
> spreadsheet is no longer a source, backup, or sync target, and Google Sheets/xlsx import,
> sync, and backup are removed. SQLite is the only source of truth; live tournaments exist only
> as database-mode projections of an Event-admin Tournament. Nothing is in production, so no
> data, migrations, or API compatibility are preserved. Everything below about the spreadsheet
> (goals 5–6, the shadow run, §8a–8b, sheet layout, sync worker) is historical. The removal is
> planned in `../plans/2026-11-17-remove-spreadsheet-mode.md`.

## 1. Intent and why

On a tournament day the club runs everything from a spreadsheet on a laptop: the spreadsheet holds the schedule, people type every exchange into it, and its formulas produce the eliminations and finals. It works, but it is slow (downloading a participant list "takes forever") and nobody away from the laptop can see what is happening.

Tournament mode puts phones and screens around the rings:
- **the table (score-keeper)** opens its ring and scores that ring's bouts in order;
- **a scoreboard** on a monitor by each ring shows time, score and who is on deck;
- later, **fighters** see their pool schedule, get an on-deck heads-up and follow a live "who's in / who's out" view.

The user wants to start using it soon, alongside the spreadsheet (a **shadow run**): if anything goes wrong, people switch straight back to typing into the sheet, which is already up to date. Later, tournament admin may replace the spreadsheet as the place where tournaments are planned; the table and scoreboard must not need to change when that happens.

## 2. Goals

1. A signed-in score-keeper opens the right ring from a link or QR code and gets that ring's bouts in order; next bout ready right after the current one.
2. Every exchange is stored on the backend the moment it is entered.
3. Another person can take over a ring on another phone **in the middle of a bout** (phone broken / battery dead) and carry on from where it was.
4. A scoreboard per ring, on any device driving a monitor (same PC as the table, another PC, or a phone), follows the ring live.
5. The spreadsheet stays a complete, current backup: participants, pools and schedule come from it; every exchange is written back into it in the background; its own formulas keep producing eliminations and finals.
6. A visible, robust check during the day that the backup sheet really is updating.
7. Works on venue WiFi or on a local network the club sets up, without internet for live play.
8. (Last phase) fighters: pool schedule, on-deck alert, live standings/bracket view.

## 3. Non-goals

- Tournament planning in the apps (pools, elimination seeding, scheduling logic). In sheet mode the spreadsheet does it; in database mode tournament admin / event-admin does it.
- The apps advancing winners in a bracket by themselves. The sheet works it out; someone presses "import" again (user decision).
- Relying on Google Sheets for communication between apps or devices.
- Reusing the legacy Google Sheets integration in the repo (`apps/backend/src/google-sheets.ts`, `packages/sheets-client`) — the user asked not to look at it; whether any of it is reused is the user's call (see §9).

## 4. Anti-goals (a failure even if it works)

- **Wrong scores** — on the table, the scoreboard, the backend or the backup sheet.
- **Holdups** — the tournament waiting on the apps, the network, a sync or a person fiddling with the laptop.

Every design choice below is weighed against these two.

## 5. Constraints

- Live play must not depend on the internet or on Google. The backend must run on a laptop on the venue's local network (WiFi or the club's own network); phones and scoreboards reach it there.
- Google Sheets is too slow to read live (user's experience); it may be written to in the background only.
- The spreadsheet is a local file on the laptop today (Excel-type); a Google Sheet copy is also acceptable as the online backup.
- A few clicks per round at the laptop are acceptable; fewer is better.
- Existing stack: Fastify + Kysely + SQLite backend; Vite/TS apps; shared views in `packages/ui`; EN/NL; dark theme; phone first.
- Repo rules: work on `master`, the user commits.

## 6. Decided by the user

**Two modes for a tournament** (user's working names: *sheet mode* and *database mode*; a better name is welcome):
- In both modes live play runs from the backend database (SQLite). The difference is where the tournament comes from and what happens to results.
- **Sheet mode:** participants, pools and the schedule are imported from the spreadsheet. Results are mirrored back into the spreadsheet. **Any signed-in account with the ring link may score.**
- **Database mode:** the tournament comes from tournament admin / event-admin. **Only people assigned to that ring may score.**

For database mode, the source is the persistent Event-admin `Event → Tournament` model, which already contains arenas, stages, rounds, matches and scheduled-phase assignments. This is separate from the ratings/competition `Competition` model in competition-admin. Users assigned to the scheduled ring phase as `TABLE`, `JUDGE` or `JURY` may score that ring. The creator of the Event-admin tournament is an administrator and may assign additional tournament administrators; a `SYSTEM_ADMIN` can administer every tournament. The tournament creator/admin relationship must be stored and enforced by the backend, not inferred from client state. Live exchanges are authoritative during live scoring; finishing a bout transactionally projects results to the Event-admin match records. A tournament admin corrects a finished bout by editing its exchanges; the previous record remains available as a revision and the corrected result is re-projected. Each ring needs an explicit bout order because the current schedule has no order within a time slot.

Existing Event-admin tournaments without a recorded creator or administrator remain unowned until a `SYSTEM_ADMIN` explicitly assigns their first tournament admin; no user is granted ownership implicitly. For live bout ordering, time-slot order is primary. Within a time slot, every bout on a ring shares one explicit order across scheduled phases. Pool matches map automatically from their generated round/time-slot and arena; their initial order follows the pool generator's match order, is persisted explicitly, and can be edited in Event-admin after database-mode activation. Bracket matches must be explicitly placed in a scheduled phase; bracket round numbers are not assumed to be schedule time slots. The order represents sequence, not a guaranteed start time or match duration. Matches without an assigned arena are not projected into live scoring until they are assigned to a ring.

**The spreadsheet as source and backup (sheet mode):**
- The sheets have reserved ranges for each bout's exchange results (example `C6:D36`; exact layout to come from the real sheet).
- A **schedule sheet** lists the fights, with the sheet and start cell where each bout's exchanges go.
- **Every exchange** is written into the bout's reserved range, not only the outcome.
- Results go asynchronously to the Google Sheet online, and a local file on the PC is also kept as a backup.
- When the pools are done, the sheet works out the eliminations. Someone presses **one button** to import the bracket into the apps, and presses it again after each round.

**The robust check:** the table can keep the Google Sheet open on their PC to see it updating.

**Getting a ring:** the score-keeper scans a QR code at the tournament admin desk or on a sheet on the ring table, or opens a URL sent via Signal/WhatsApp. That ring's fights load. They activate the first match. They check the scoreboard is in sync and working. **The score-keeper must be signed in.**

**Takeover:** someone else can take over on another phone right in the middle of a bout.

**Scoreboard layout A** ("bout first"):
- the two fighters in the ring's colours with big scores and warnings, and the time in the middle;
- a strip at the bottom with **on deck** and the bout after;
- a big "Next: X vs Y" screen between bouts.
- Mockup: `.superpowers/brainstorm/1849-1792935951/content/scoreboard.html`.

**Bracket view:** live results as bouts finish, with "who's in / who's out" (most tournament apps the user knows show only that ranking, not the schedule; the user wants both).

**Phase order:** (1) live bouts on the backend + spreadsheet import + background backup with sync check; (2) table ring mode + takeover; (3) scoreboard; (4) fighter phones.

## 7. Claude's calls (for the user to check)

- **Ring link:** one per ring, opening that ring in the score-keeper. The scoreboard gets its **own view-only link/QR per ring**, which can be opened without signing in and cannot score.
- **Takeover clock:** the bout timer pauses at the last time the backend knows. The new keeper restarts it. The bout never "runs on" unseen.
- **One active keeper per ring:** a takeover moves the ring to the new device, and the old device becomes read-only if it comes back. This avoids two devices scoring one bout.
- **Exchanges are the source of truth:** score and warnings are derived from the stored exchanges (as in `packages/match-engine`), so the table, scoreboard and sheet can never disagree on the arithmetic.
- **Sync status visible in the apps:** "sheet updated 12 s ago", or red when failing. The sync also writes a "last updated" time into a cell of the sheet.
- **Re-import is safe:**
  - Imports are keyed on the schedule sheet's bout identity: the target sheet + start cell, plus the ring and order.
  - Importing again updates bouts that have not started and adds new ones.
  - It never changes or removes a bout that already has exchanges; those are reported as "skipped" instead.
- **Imported fighters are names:** in phases 1–3, fighters come in as names and clubs from the sheet. Linking them to accounts is decided in phase 4 (fighter phones).
- **The apps never read results back from the sheet:**
  - Import reads only participants, pools, the schedule and the bracket.
  - If a ring falls back to typing in the sheet, that ring stops using the apps for the rest of the day.
  - Its later bouts are taken from the next import.
- **Corrections:**
  - The keeper can undo the last exchange during a bout.
  - A finished bout is corrected by an admin.
  - Any change rewrites that bout's whole range in the sheet, so the backup always matches the database.
- **Takeover notice:** the old device shows "this ring was taken over by X" and becomes read-only.
- **Scoreboard link:**
  - It holds an unguessable random token per ring per tournament.
  - An admin can make a new one, which stops the old link.
- **Starting point:** the score-keeper's existing **Event** mode, which already picks an event and an arena (= ring) and finds the active bout. "Ring" maps to the existing `Arena`, "pool" to a `Stage` of type POOL, and the schedule to `EventSchedule` / `ScheduledPhase` (see §8).

## 8. What exists today (recon 2026-10-25, Google Sheets code not read)

- **event-admin:** real API (`packages/event-admin-api`, backend `server.ts` ~759–1560). It covers events, tournaments, arenas (order, left/right colour), stages (POOL), entries, rulesets and the schedule (time slots, scheduled phases stage+arena+slot, assignments judge/jury/table/fighter). Tables are in the baseline schema `apps/backend/src/schema.ts` (since 2026-11-17; previously Prisma-style `sql/migrations/*`).
- **tournament-admin:** only `<stage-view>`, in memory, with no persistence (a first draft, open to change).
- **score-keeper:** the launcher offers Stand alone / Google Sheets / Event / Competition bout.
  - Event mode picks event + arena and finds the active bout from `schedule.currentTimeSlotId` + stage placement (`main.ts` ~800).
  - Results are saved only on completion (`matches/:id/complete`).
  - Timer and score live in memory in `MatchStore` (match-engine) and `hema-timer` (setInterval).
- **Missing:** no realtime anywhere (no WebSocket/SSE), no scoreboard, no on-deck concept. `Bout.ring` exists but is unused.

## 8a. The real spreadsheet (`DEVELOPMENT_TournamentPoolsV3_.xlsx`, repo root; a Google Sheet exported as Excel)

**Sheets:** `Pool_1`, `Pool_2`, `Pool_3`, `Eliminations`, `Showcase`, `Results`. Most cells are formulas (about 885 per pool sheet).

**Pool sheet:**
- Six fighters are typed in `H8:H13`.
- The 15 matches sit in three column blocks (B–F, H–L, N–R), one block every 20 rows. The match header rows are 25, 45, 65, 85 and 105; `Match 1` is `B25`, `Match 6` is `H25`, `Match 11` is `N25`.
- In a header row, the left fighter is a formula in C/I/O and the right fighter in E/K/Q.
- Each match has 15 exchange rows. For `Match 1` these are rows 26–40. The **inputs** are the left fighter's points in D/J/P and the right fighter's points in E/K/Q.
- The neighbouring columns (C/F, I/L, O/R) are formulas: a double, where both inputs are above 0, scores 0.
- Row +16 sums the points and doubles; row +17 is the match result.
- A match list with status ("Pending" …) is in `L3:O17`. Rankings are in `AG`/`AH`, by matches won, then doubles, then points.

**Eliminations sheet:**
- Seeding comes from the pools (gold, silver, bronze sorted).
- Quarter finals 1–4, semifinals 1–2, final and bronze.
- Match blocks have the same layout as the pools: header row 27, exchanges from row 28.

**Results / Showcase:** sorted overall results and display tables.

**What this means:**
- One exchange = two numbers, left points and right points, written into the match block's input columns.
- The sheet records no warnings (open question for the user).
- The fighters in elimination matches are formula results. Importing from the Google Sheet, or from an `.xlsx` export, which carries the calculated values, gives the names directly.
- The local backup `.xlsx` is written as values into the input cells. Excel or Google recalculates the formulas when the file is opened.
- There is **no ring or time assignment** in the sheet today. The schedule sheet the user proposed would add it: for each match, the ring, its order on that ring, and the sheet + header cell. In the pools, the order defaults to Match 1…15.

## 8b. Decided after reading the sheet (user)

- **New exchange columns:** the sheet gets another column to mark a **double**, and a way to record **who scored first and who scored second**.
- **Afterblows rule coming:** a new rule will soon tell **doubles** apart from **afterblows**. The sheet's layout for that isn't known yet.
  - The exchange writer must therefore be driven by a **layout mapping per sheet version** (which column holds what), not hard-coded cells.
  - The app's exchange record must capture left points, right points, the double flag and the first scorer, and be ready for an afterblow kind.
- **Where it runs:** the backend runs **on a laptop at the venue**, with the **option to run it from the internet** (the same backend, hosted). Live play needs only the local network.
- **Claude's call (sign-in at the venue):** the laptop backend has its own accounts. Score-keepers are signed in there, either from a copy of the central accounts taken before the event or by creating accounts on the spot. Sign-in never needs the internet. The builder settles the exact mechanism.

- **Online backup in phase 1 (user):** exchanges are pushed to the Google Sheet online as well as to the local file, from phase 1.

- **Warnings (user):** warnings stay in the apps only. A warning with a **point deduction** is written into the sheet as a **negative entry** for that fighter (Claude's call: as its own exchange row in the bout's range).

## 9. Open (the user's) — status after the conversation

- Q4 database mode: **sheet mode first**; database mode later, not in these phases.
- Q5 venue laptop: **runs on a laptop, optionally hosted online** (§8b).
- Q1 spreadsheet: **analysed** (§8a). The new double / first-scorer columns and the afterblow layout follow later, via the layout mapping.
- Q3 online backup: **Google Sheet and local file, both from phase 1**. The legacy Google Sheets code was not read. Whether to reuse it is decided when phase 1 is planned.
- Q2 mode names: **kept as "sheet mode" / "database mode"** (Claude's call, using the user's working names).

The original list, kept for reference:

1. The real spreadsheet: sheet names, the reserved ranges and what one exchange row holds (columns), how pools/participants are laid out, and where the eliminations appear. Needed before the importer and writer can be built (phase 1).
2. Mode names: keep "sheet mode / database mode", or something else?
4. Is database mode built in these four phases, or only sheet mode now (with database mode later)? If now: who assigns people to a ring — the existing event-admin assignments?
5. The venue laptop: does it run the backend with a copy of the accounts (so sign-in works without internet), or do phones still sign in against the central server? And is a Windows laptop with Node fine?
3. Online backup: a Google Sheet copy pushed in the background, the local file, or both (the user mentioned both)? And is the legacy Google Sheets code in the repo off-limits for reuse?

## 10. Left to the builder

- Live transport between backend and devices (e.g. Server-Sent Events or WebSocket). It must work on a plain local network and recover after a dropped connection.
- The .xlsx library and how the local backup file is written safely (no partial writes). How the Google Sheet is written (API, batching, retries, back-off), always off the live path.
- The schema for live bouts in tournaments (reuse `Match`/`Exchange`, or the phase-3 `Bout` model) — pick the one that keeps exchanges as the single source of truth and lets competition and tournament share views.
- How the backend is packaged to run on the venue laptop.
- Phase plans: one plan per phase, in `docs/superpowers/plans/`, each approved by the user before building.

## 11. Brackets in database mode (user decisions, 2026-11-20)

With spreadsheet mode dropped (2026-11-17), the apps now generate the elimination bracket and advance
winners themselves; the earlier exclusion ("the sheet works it out") no longer applies. Plan:
`plans/2026-11-20-phase-4-stages-and-matches.md`, Part C.

- **Stage structure:** one bracket stage by default. A tournament has a Pools stage and one
  Elimination stage that holds the whole bracket; its rounds are the bracket rounds (for example
  quarter-finals, semi-finals, final and bronze). New tournaments no longer get a separate Semi-final
  stage.
- **Separate final stages (setting, user 2026-11-20):** optionally the bronze match and the final are
  their own stages, after the Elimination stage: Elimination (up to the semi-finals), then Bronze
  final, then Final. Reason: when an Event has several tournaments (for example "Women+ longsword" and
  "Open longsword"), their bronze finals and finals are often fought in their own time slots, for
  example together at the end of the day. Like other stages they are then placed in time slots in the
  Event planner. The setting is off by default (everything in the Elimination stage) and sits with
  the other bracket rules in the ruleset. Automatic advancing works across the stages: semi-final
  winners go to the Final stage's match, the losers to the Bronze final stage's match. With the
  bronze match switched off there is no Bronze final stage.
- **Seeding (pluggable rule):** default "by pool place": all pool winners first, then all second
  places, and so on; within the same place by the pool ranking rules (match points, then points
  scored, then fewest conceded). Seeding is a named rule chosen in the ruleset, implemented behind a
  small rule interface so other rules can be added or swapped easily.
- **Pairing (pluggable rule):** default "standard, pools apart": classic bracket order (1 v 8, 4 v 5,
  2 v 7, 3 v 6 for eight places) with byes for the top seeds when there are fewer fighters than
  places; when two fighters from the same pool would meet in the first round, swap with the nearest
  seed so they do not. Also a ruleset rule.
- **Bronze match:** on by default, can be switched off in the ruleset; the two semi-final losers
  fight for third place.
- **Advancing:** automatic. When a bracket match result is saved or corrected, the winner is placed
  in the next match (and semi-final losers in the bronze match). A correction re-places them while
  the next match has not started; otherwise it is refused with a clear message.

### 11.1 Automatic ring placement for bracket matches (approved, 2026-12-05)

Problem found in the dev database (2026-12-05): after the pools, the elimination bracket is generated
and advanced automatically, but bracket matches still need a manual `ScheduledMatch` placement per
match before the live projection includes them (`database-mode.ts`: a non-pool match without a
scheduled placement is skipped). With the elimination phases scheduled but no matches placed, the
score-keeper shows no bouts at all in the elimination phase. Asking a ring volunteer to open
Event-admin and plan each bracket match by hand mid-tournament is not acceptable.

**Decision (proposed):** a bracket match becomes visible on the rings automatically; manual
placement stays available and always wins.

- **Rule:** whenever a bracket match has both fighters and no `ScheduledMatch` row yet, the backend
  places it automatically in the next free order of a scheduled phase of its own stage. This happens
  at the two moments fighters become known: bracket generation (`POST /stages/:id/bracket`, first
  round with direct seeds) and fighter placement by advancement (`advanceBracket`, same transaction
  as the result write).
- **Distribution:** candidate phases of the stage are ordered by time-slot order, then arena order;
  matches are taken in bracket order (bracket round, then position, bronze match after the round's
  main matches) and assigned round-robin across the stage's phases. So two semi-finals spread over
  Arena A and Arena B; with one phase everything runs in sequence there.
- **Waiting bouts unchanged:** a bracket match that was placed (manually, or automatically once both
  fighters are known) is projected like any scheduled bout; while its fighters are not yet known it
  shows as a waiting bout with empty names, exactly as before. Auto-placement simply never places a
  match before both of its fighters are known. Pool behaviour is unchanged.
- **Consequence for scoring:** once a bracket match is on a ring, it is fought through the
  score-keeper — Event-admin's match completion refuses while a live bout exists, as for pools. An
  admin who wants to fight a bracket match off-ring can un-schedule it; it stays off the rings until
  the next live projection (activation, stage advance, or the reproject button) places it again.
- **Manual override:** the existing plan form (match → phase + order) keeps working and is never
  undone by automation: only a bracket match without a `ScheduledMatch` row is auto-placed, and a
  placed match is never auto-moved. Un-scheduling a bracket match is still possible; it then becomes
  invisible on the rings again until re-placed or re-advanced.
- **No phase scheduled:** if the bracket's stage has no scheduled phase, matches stay unplaced and
  nothing is projected (same as today); live activation already requires at least one scheduled phase.
- **Late stage phases:** if a scheduled phase for the stage is added later, already-placed matches do
  not move; only not-yet-placed matches use the new phases.

Resolved open points (user, 2026-12-05):
1. **Distribution:** round-robin across the stage's scheduled phases, confirmed. Placement is
   deterministic per bracket order: rank the tournament's bracket matches by bracket round, then
   position (MAIN matches before the round's BRONZE match), then place match *i* on phase
   *i mod phase count* of its stage.
2. **Bronze vs final:** follows the planned phases. With the "separate final stages" ruleset setting
   the bronze match and final are their own stages with their own phases and are placed there; in
   the default single-Elimination-stage layout round-robin may run bronze and final in parallel on
   different rings, which the user accepts (manual re-planning stays possible).
3. **Planning the final's time slot in advance (user, 2026-12-05):** the Final and Bronze final
   stages must exist before the bracket is generated, so their time slots can be planned in the
   Event planner like pools and elimination. The backend pre-creates them from the tournament's
   effective bracket settings (ruleset chain: tournament → event → defaults) when a tournament is
   created, when an Elimination stage is added, and when a tournament's ruleset changes;
   `fillBracket` keeps its existing ensure logic and reuses the pre-created stages. Pre-created
   stages have no name, so the UI shows its localized stage-type label. Switching the ruleset
   setting off later does not delete the stages; an unused stage can be removed on the Stages tab.

Implementation plan: `plans/2026-12-05-bracket-auto-ring-placement.md`.
