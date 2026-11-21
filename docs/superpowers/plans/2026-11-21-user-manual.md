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
