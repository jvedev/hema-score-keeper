# User manual (HTML, with screenshots) — plan

Goal: a user manual for the HEMA apps, written once per topic and assembled into per-app, per-role and
one complete manual, with offline search, clean browser print-to-PDF and an optional on-device
"Ask the manual" layer.

## Structure

```
docs/manual/
  build.mjs              Node build script (no npm packages)
  manuals.json           which topics go in which manual (apps, roles, complete)
  topics/en/<id>.md      one source file per topic (front matter: title, apps, roles, summary)
  assets/                manual.css, search.js, ask.js (copied into the site)
  screenshots/           PNG/JPEG screenshots, referenced from topics
  screenshots/README.md  how the screenshots were taken / how to retake them
  site/                  GENERATED (committed so it opens without building)
    index.html           start page: list of manuals + search
    <manual-id>.html     one page per manual, TOC from headings
    search-index.json    + search-index.js (same data, works from file://)
```

- Topic sources are a small Markdown subset (headings, paragraphs, lists, numbered steps, tables,
  bold/italic/code, links, images, `> Note:` callouts) converted by `build.mjs` itself.
- Language: topics live in `topics/en/`; a Dutch version is added as `topics/nl/` with the same ids and
  `build.mjs --lang nl` (falls back to English per missing topic).
- Build: `node docs/manual/build.mjs` → regenerates `docs/manual/site/`.

## Manuals and topics

Apps: Event-admin, Score-keeper, Display screens, Competition admin, Participant app.
Roles: Organiser / Event admin, Table / score keeper, Referee & officials, Fighter / participant,
Competition admin, Screens & OBS director, System admin. Plus **Complete manual**.

Topic list (ids): getting-started, accounts-and-sign-in, install-and-run (system admin),
event-overview, event-arenas, event-planning, rulesets, tournament-create, participants,
officials-and-access, stages, pools-and-matches, brackets, live-results-and-ring-links,
score-keeper-ring, score-keeper-bout, score-keeper-timeout, referee-approval, competition-bout,
displays-page, hall-scoreboard, obs-overlay, competition-admin-overview, competition-settings,
competition-signups, needs-you-and-objections, bout-chat, board, competitions-in-event-admin,
participant-app-install, participant-account, participant-bouts-and-objections,
participant-notifications, ask-the-manual, troubleshooting.

## Search and AI

- `search.js`: tokenised index (title weighted, body), prefix match, results link to
  `<manual>.html#<topic>`; data loaded from `search-index.js` (a `<script>`) so it works from `file://`.
- `ask.js`: feature-detects `LanguageModel` (Chrome Prompt API / Gemini Nano; Edge equivalent). If
  available, runs the search, passes the top 3 topics (trimmed to ~3000 characters) as context with a
  "answer only from this text, otherwise say the manual does not cover it" instruction, streams the
  answer and lists source links. Otherwise the Ask box is hidden. No external AI.
- Serving: backend serves `docs/manual/site` at `/manual/` when the folder exists (same origin,
  `http://localhost:3001/manual/` — localhost counts as secure context for the Prompt API).

## Print

`@media print`: hide nav/search/ask; TOC printed; `break-inside: avoid` on figures, step lists, tables
and callouts; `break-before: page` per chapter in the complete manual; images max-height so they fit.

## Status / next

- 2026-11-21: plan written.
- 2026-11-21: **built.** 37 English topics → 13 manuals (complete, 7 roles, 5 apps) in `docs/manual/site/`,
  46 screenshots, offline search, print CSS, "Ask the manual", backend serves the site at `/manual/`
  (`manualMount()` in `apps/backend/src/static-apps.ts`, with a test). How to build / retake: `docs/manual/README.md`.
  Deviation from the plan: screenshots live directly in `site/screenshots/` (not generated) and are taken with
  Playwright (`docs/manual/screenshots.mjs`) instead of the browser pane, so they are reproducible and sharp.
- Verified: build has no missing images or broken topic links; `/manual/` serves (backend test passes, typecheck
  clean); search returns sensible topics ("how do I add a screen" → Displays; "timeout" → clock and timeouts);
  "Ask the manual" stays hidden where `LanguageModel.availability()` is `unavailable` (the desktop app's browser),
  and with a stubbed `LanguageModel` in headless Chromium it shows the button, sends ~3.8k chars of the top 3
  topics, streams the answer and links the sources; complete manual prints to 55 A4 pages (cover, contents,
  each part on a new page, screenshots not split, no navigation).
- Not verified: a real Gemini Nano / Edge model answering (no machine with the model available here).
- 2026-11-21 (later): dev DB reset (user OK) and **demo data** added by `docs/manual/demo-data.mjs` (HTTP API only):
  tournament "Feder Cup" (16 fighters, 4 finished pools, bracket with quarter- and semi-finals fought, Final and
  Bronze final planned), and in "Autumn Longsword Open" objections + sign-up approval on, accounts eva/tom/lisa/noah
  (password zwaard), a pending sign-up (sam), an objected bout with a 4-message bout chat, a bout waiting for the
  fighters and one waiting for the referee. All 50+ screenshots retaken on that clean data, including the new ones:
  bracket, finished pools, Feder overview, Needs you, objection review + chat, participant To do and bout chat,
  score-keeper start screen, competition-bout form, Bout finished approval.
- 2026-11-22: the app bugs below are fixed or explained in `docs/superpowers/plans/2026-11-22-manual-bug-fixes.md`
  (End match refusal, ring-rules editor, colour-list editor, volunteer count); the result flash screenshot is taken.
- Finding (fixed 2026-11-22): the current Event-admin had **no ring-rules editor** (the form exists only in the unused `event-view`
  component); the topic now says so. The screenshot script sets a 15 s round through the API for the live bout.
- Finding (fixed 2026-11-22): the Event's colour list editor was also only in `event-view`; the arenas topic no longer claims a screen for it.
- Open / known gaps:
  - Sudden death screenshots added (step `suddenDeath`, run after `liveBout`: 6 s round, tie, **Sudden death** button).
  - (Fixed 2026-11-22, see the bug-fix plan: the match already had a seeded result.) No screenshot of the hall screen's result flash, because of a **suspected app bug** (2026-11-22, not fixed,
    app code untouched): on Arena B, pool-2 bout 1 (Elena vs Floris) was scored in the score-keeper with a hit (2–0),
    a warning with a point deduction, a Timeout + Continue, time up, then **End match**. The server refused the
    finish ("1/2 refused by the server"); the ring list showed the bout Done for a moment, then Running 2–0 again,
    also after later End match attempts (the `resultFlash` step retries it). `GET /api/v1/live-rings/:id/bouts` keeps
    it `RUNNING` without `finishedAt`. Because the arena has a running bout, `ringStateOf()` in
    `apps/backend/src/displays/display-data.ts` never returns ENDED, so screens never show the result, and the hall
    screen keeps showing that old bout. Bouts with only hits (or a sudden-death hit) finish normally. The 4xx is not
    logged by the backend. Next: reproduce with the API (start, exchange, warning with deduction, timeout,
    continue, finish) and read the refusal message. The step `resultFlash` takes the shot once this works.
  - Ruleset editor screenshot added (2026-11-22).
  - Tournament overview counts "16 volunteers" for Feder Cup fighters entered as FIGHTER: not a bug, the Event has
    "All fighters are volunteers" on (see the bug-fix plan).
  - The printed table of contents has no page numbers (Chrome lacks `target-counter`).
  - `/manual/` is not part of the Windows package / `build:deployment`.
  - Dutch: structure ready, no translations yet.
- Next: check the hall result flash (app); Dutch topics; optionally include the manual in the
  deployment build.
