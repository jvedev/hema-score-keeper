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
- Open / known gaps:
  - Screenshots come from a **non-pristine dev database** (the reset was blocked by the permission classifier in
    this session): Arena B had leftover screens and bouts from earlier testing, so the ring list shows bouts
    fought out of order and some score-keeper shots show "2 refused by the server". Retake after a reset.
  - No screenshots yet for: objection review + bout chat, Needs you with items, the score-keeper start screen /
    competition-bout form / Bout finished approval, the participant To do list, sudden death and the result flash
    on the hall screen, ruleset and Event-colour editors, bracket tree. (The display spec's earlier JPGs were
    no longer in the checkout.)
  - The printed table of contents has no page numbers (Chrome does not support `target-counter`).
  - The Windows package and `build:deployment` do not copy `docs/manual/site`, so `/manual/` exists only where
    the repo's docs folder is present next to the backend.
  - Dutch: structure ready (`--lang nl`, `topics/nl/`), no translations yet.
- Next: reset the dev DB and rerun `screenshots.mjs`; add the missing screenshots above (extend
  `screenshots.mjs`); Dutch topics; optionally include the manual in the deployment build.
