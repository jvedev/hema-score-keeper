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

## Tasks

- [ ] **1. Ranking and backend:** pools per time slot, `finalRanking`, results, public page data, export; OpenAPI; tests.
- [ ] **2. Participant app:** public page and Results section; i18n en + nl; tests.
- [ ] **3. Event admin:** public link and export; i18n; tests.
- [ ] **4. Checks and docs:** suites, typecheck, browser check, manual, spec, status.

## Status / next

- 2026-12-23: plan written. Next: task 1.
