# Results and Public Page (Event lifecycle phase 10) Implementation Plan

> **For agentic workers:** execute task by task; keep **Status / next** at the bottom current after every task so work can stop and resume at any point.

**Goal:** A final ranking per tournament, a public page per Event without sign-in, and an export of the fought tournament bouts for the external Glicko-2 rating.

**Specs:** `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` sections 3.1 (map link), 3.9 and 5 item 10.

## Decisions

1. **Final ranking** is computed on every request and never stored or edited (`finalRanking` in `packages/ranking`). Final 1–2; bronze final 3–4, without one both semi-final losers share 3rd; losers of an earlier round share the first place of that round; then everybody who did not reach the bracket, in the order the bracket was seeded in.
2. **A place appears as soon as it is certain**, not only at the end: a round's losers when the whole round is decided, the pool fighters when the bracket has been filled. The ranking says whether it is final. A tournament without a bracket has a ranking once its pools are done.
3. **Disqualified for the tournament: no place**, and the places below close up. A withdrawn fighter keeps the place they fought for; without a single fought match they are left out. Pages do not say why somebody is missing.
4. **A pool is one arena in one time slot.** Bracket seeding took all pool matches of a stage on one arena as one pool, so two pools after each other on the same arena were ranked as one. Fixed first, because the ranking follows the seeding. Groups on one arena that share a fighter still count as one pool.
5. **Public page** `<participant app>/e/<eventId>`, data from `GET /api/v1/public/events/:id`: 404 unless `isPublic` and the Event is not a draft. Shows date, time, venue with map link, per arena the current bout and the next two, the programme, and per tournament the final ranking, bracket and pools. Only names and clubs of fighters: no volunteers, no user ids, no word about withdrawal or disqualification.
6. The page refreshes every 15 seconds. The server keeps the answer for 5 seconds per Event, so a hall full of phones costs one calculation; whether the Event is public is checked on every request.
7. **The map link** is a search link to Google Maps with venue and address; nothing is loaded from it until somebody presses it.
8. **Results in the app:** everyone with a place in the Event gets a *Results* section with the same content (`GET /api/v1/events/:id/day/results`), also when the Event is not public.
9. **Event admin:** next to the Public switch the public link, with open and copy.
10. **Export:** `GET /api/v1/events/:id/bout-export`, Event admins, once the Event is finished or archived (before that results still change). The Event page downloads it as CSV with fixed English column names: date, event, tournament, stage, ruleset, both fighters with a stable id, name and club, scores, result, how it was decided, finish time. Void matches and walkovers are left out: nobody fought. A match decided by disqualification is in, marked as such.
11. Out of scope: a list of public Events, results of linked Competitions on the page, the rating calculation itself.
12. No schema change.
13. **A finished Event stays in the app** for the people in it until 14 days after its date, with only results, own matches and the overviews (found in the browser check: it used to disappear the moment it was finished).

## Tasks

- [x] **1. Ranking and backend:** pools per time slot, `finalRanking`, results, public page data, export; OpenAPI; tests.
- [x] **2. Participant app:** public page and Results section; i18n en + nl; tests.
- [x] **3. Event admin:** public link and export; i18n; tests.
- [x] **4. Checks and docs:** suites, typecheck, browser check, manual, spec, status.

## Status / next

- 2026-12-23: plan written.
- 2026-12-23: tasks 1-4 built. Seeding fix `f2d3f1c`, backend `f8379f2`, screens in the commit after it.
- Tests: backend 762 passed, 4 failed; ui 588, competition 287, ranking 58, event-admin-api 3 passed; typecheck clean. The four failures were there before this phase: live-store "has the expected columns" and "rejects duplicates on the unique indexes", display-data "two running bouts", live-bouts "stores a double".
- Browser check on a copy of the dev database: public page signed out at 375 px, live with a running bout and after finishing; Results section at 1024 px; link to a match; unknown Event's message; public link and CSV in Event-admin. 200 page loads at once took 0.24 s.
- Found and fixed in that check: with three fighters the only semi-final loser never got a place; a finished Event vanished from the app (decision 13); the public page had no way to retry when the server was away on opening.
- Not checked: a real phone, the Dutch texts in the browser, the Copy link button and the retry button by hand.
- 2026-12-23: manual pictures of the bracket, finals, overlays, hall screen, director panel, results and public page (`docs/manual/screenshots-event-day.mjs`); hall screen and overlay checked in the semi-final, bronze final and final. Bracket headings and the club column in the ranking straightened.
- 2026-12-23: Event-admin, the planner and the score-keeper show `User.name` (helpers in `packages/ui/src/person-name.ts`); before, they used `username` as the name. `PATCH /event-participants/:id` takes `name` instead of `username`: somebody with an account keeps their username, without one it follows the name. Names need not be unique; typing a name shared by several people finds nobody, so the list offers their username. Backend 763 passed (4 known failures), ui 591, score-keeper 129; checked in the browser.
- Next: this was the last phase of the build order in spec section 5. The later items there need their own brainstorm.
