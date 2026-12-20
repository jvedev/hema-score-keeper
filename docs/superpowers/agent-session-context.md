# Agent session context

This is the concise, repository-owned handoff for an AI agent starting a new session. Read it first, then follow the linked source documents for details. Keep it current whenever project direction or the resume point changes.

## Repository and collaboration

- This is the HEMA Score Keeper monorepo: several apps, shared packages, and a backend.
- The repo is set up for GitHub Copilot and Claude Code side by side (2026-11-17): `AGENTS.md` holds all shared rules; `CLAUDE.md` and `.github/copilot-instructions.md` only point to it; shared skills live once in `.claude/skills/` (VS Code Copilot also discovers that folder). The former `co-pilot` work was fast-forwarded into local `master` at `a85241f`.
- Work directly on the current user-selected branch. The user commits changes unless they explicitly request a commit.
- Ask for the user's permission before installing npm packages; do not run installation commands without approval.
- For scripts and verification commands on this machine, use Bash, DOS `cmd.exe`, Node.js or Python; do not use PowerShell or PowerShell scripts.
- Ask questions one at a time. For large work, agree on the plan for the current phase before implementing it.
- The user wants work and decisions captured continuously, not reconstructed from a long conversation later. Update the relevant notes as decisions and results happen, and leave an explicit resume point before ending a session.

## Current project: tournament mode

**Direction change 2026-11-17 (overrides older notes below):** spreadsheet mode is dropped; SQLite
is the only source of truth. Nothing is in production, so no data, migrations, or API
compatibility need preserving, and the dev database may be discarded. All work is on `master`
and pushed to `origin` (2026-11-17, last commit `396b3df`).

**Resume point (2026-12-20):** added the `POOLS_FINALS` (Pools → Bronze → Gold) and
`POOLS_SEMI_FINALS` (Pools → Semi-finals → Bronze → Gold) tournament structures to the New tournament
dialog and backend (stage creation, bracket fill from pools into SEMI_FINAL/FINAL/BRONZE_FINAL,
advancement/withdrawal support, UI fill actions, i18n, tests, spec 3.5a, OpenAPI, manual). Backend and
UI targeted tests and typechecks pass; dev services restarted. Working tree still has the pre-existing
line-ending noise; do not normalize it. Also 2026-12-20: the ruleset editor no longer closes when
clicking the backdrop, so filled values are kept; covered by a ruleset-view test.

**Follow-up (2026-12-20):** the tournament Participants tab now lists Event participants with green/red
participation toggles, a participants-only filter, and name/ranking sorting. Add people on the Event's
Participants page first. The targeted tournament-workspace UI tests and workspace typechecks pass; the
manual was rebuilt and dev services restarted.

**Follow-up (2026-12-20):** Event-admin's Event overview now has a per-tournament Delete button with a
localized confirmation. It calls the existing protected delete endpoint; deletion refusals (for example,
a tournament with a fought bout) are shown to the admin. Event-overview UI tests and UI/Event-admin
typechecks pass; the manual was updated and dev services restarted and checked. After the user
reported viewing the backend-hosted URL (`localhost:3001/event-admin/...`), rebuilt
`apps/event-admin/dist` and verified that URL serves the bundle containing the Delete label.

**Follow-up (2026-12-20):** volunteer auto-assignment now recognizes when a dual-role participant already
has a scheduled fighter assignment in their tournament. That fixed bout time is respected, without
incorrectly requiring another free pool phase; the planner regression test and UI typecheck pass.
Updated the planning manual, rebuilt the backend-served Event-admin, restarted services and verified
the Event-admin route and backend health.

Done 2026-11-17 (each plan's **Status / next** has details and verification):
- [`plans/2026-11-17-remove-spreadsheet-mode.md`](plans/2026-11-17-remove-spreadsheet-mode.md)
  (commit `88c4dac`): spreadsheet mode removed; ring links/colours/rules in the Event-admin
  live tab.
- [`plans/2026-11-17-baseline-database-schema.md`](plans/2026-11-17-baseline-database-schema.md)
  (commit `88c4dac`): `apps/backend/src/schema.ts` is the only schema (`user_version` 1); old
  databases are refused; `npm run backend:db:reset` backs up, recreates and seeds the dev
  database.
- [`plans/2026-11-17-table-ring-and-scoreboard-settings.md`](plans/2026-11-17-table-ring-and-scoreboard-settings.md)
  (commit `396b3df`): Event colour palette (default red/blue), ring colours and scoreboard
  settings from the table and Event-admin; browser-checked locally, two bugs fixed.

Local dev: seed users `jeroen` (competition admin) and `admin` (SYSTEM_ADMIN), both with the
seed's test password. `.claude/launch.json` has `backend` (:3001), `event-admin-live` (:5182,
sets `VITE_SCORE_KEEPER_URL`) and `score-keeper-live` (:5180).

Open small items: visual check on a real tablet/large monitor; tracked `google.md` contains a
plain-text password (user to rotate/delete); demo Competitions are auto-added on first start
(move to seed only?); backend `PUT /live-tournaments/:id/rules` accepts invalid values silently;
Event-admin client calls a missing `GET /api/v1/events/:id`; stale tracked
`pages-stage/competition/**`.

**Resume point (2026-11-21, display screens phase 1 built):** hall scoreboards / OBS overlays phase 1 of
[`specs/2026-11-21-display-screens-design.md`](specs/2026-11-21-display-screens-design.md) is built, verified
(all workspaces' tests, typecheck, build, deployment check, smoke, browser check) and committed on `jetbrains-ai`
(not pushed): new `@hema/display-domain`, `apps/display` (`/display/<token>`, dev server `display-live` :5183),
Timeout button at the table, backend screens/views/rules/logos and `GET /api/v1/display/:token`, Displays page in
Event-admin. Dev database at **schema 8** (reset 2026-11-21 with the user's OK; live scoring activated on the seed
tournament during the check). Details, open points and the next step:
[`plans/2026-11-21-display-screens-phase-1.md`](plans/2026-11-21-display-screens-phase-1.md) Status / next.
Next: the user's acceptance of phase 1, then plan phase 2 (OBS director control).

**Resume point (2026-11-21, phase 8 built):** the competition apps' phase 8 (bout chat, board, web push) is
built, verified and committed on `jetbrains-ai` (not pushed), one commit per task:
[`plans/2026-11-21-competition-phase-8-chat-board-push.md`](plans/2026-11-21-competition-phase-8-chat-board-push.md)
has what changed, verification and open points. Follow-up done the same day: objections are a competition
setting, off by default (off: the referee's approval makes a bout final). Dev database at schema 7 (fresh seed 2026-11-21; objections
turned on for `competition-1` in a browser check). To (re)start the dev stack use the `dev-services` skill
(`node .claude/skills/dev-services/scripts/manage.mjs restart [service]`; services come from `.claude/launch.json`).
Deferred: real push delivery on a phone (HTTPS + VAPID keys) with the other end-of-project phone tests.
Next: the user's browser acceptance of phase 8, then roadmap phase 9 (media consent, links, streams; its media
ping notification plugs into `src/notifications/notifications.ts`).

**Resume point (2026-11-21, end of day):** the unified Event-admin plan is complete (Phases 1–5 and 7; Phase 6
cancelled). After Phase 4 the open issues were fixed (skill routes protected, `google.md` untracked, demo
competitions only via the seed, ring rules validated, live bouts follow bracket advancing, Rulesets page with
bracket settings, planner header) and Phase 7's end-to-end journey added; all on `jetbrains-ai`, see the
implementation plan's Status / next. **User actions:** rotate the password from the former `google.md`; browser
acceptance of Phases 4–5. Next: choose the next app/area to work on; end-of-project HTTPS / Web Push / phone tests
and Windows/Alwaysdata re-tests remain deferred.

**Resume point (2026-11-21, earlier):** Phase 4 is complete and committed on `jetbrains-ai` (latest commits
`e1797b9`, `2984dbe`, `b5f6c0b` and the docs commit after them; nothing pushed; local `master` is behind).
See the end of [`plans/2026-11-20-phase-4-stages-and-matches.md`](plans/2026-11-20-phase-4-stages-and-matches.md)
for verification and known limits. Dev database reset to schema 3 on 2026-11-20 (fresh seed). The user works via
Remote Control and wants approved plans carried out autonomously, committing each finished part. Next: the
user's browser acceptance of Phase 4, then Phase 7 of the unified Event-admin plan.

**Earlier resume point (2026-11-20, later):** Phase 5 committed (`36dc17b`, `dba1c78`; master fast-forwarded,
nothing pushed). Since then, uncommitted on `jetbrains-ai`: Phase 4 completion per
[`plans/2026-11-20-phase-4-stages-and-matches.md`](plans/2026-11-20-phase-4-stages-and-matches.md) —
Part A (stage and match screens) and Part B (shared admin look, stage path and stage page) done; Part C
(brackets) task 10 done and task 11 code done but **not finished**: the dev database must be reset to
schema 3 (`npm run backend:db:reset`, approved by the user) and the bracket checked in the browser. Follow
"Resume here" at the end of that plan. Bracket decisions are in the spec, section 11. The user allows
changing dev-database data (2026-11-20).

**Previous resume point (2026-11-20):** local `master` was fast-forwarded to `jetbrains-ai` (`76430b9`, not
pushed). The user chose to continue with **Phase 5** (rating Competition inside Event-admin) while
Phase 4's open items stay open. Phase 5 is implemented and auto-verified, uncommitted on
`jetbrains-ai`; see [`plans/2026-11-20-phase-5-competition-workspace.md`](plans/2026-11-20-phase-5-competition-workspace.md)
for what changed, verification, the user's browser-acceptance steps and open points. Decisions
2026-11-20: attaching a Competition to an Event needs admin rights on both; an Event admin manages
every part of their Event whatever their account role (Phase 5 committed as `36dc17b`, master
fast-forwarded to it; the account-role follow-up is uncommitted). After acceptance: Phase 7 of the
unified Event-admin plan.

**Earlier next (2026-11-19):** Phase 4 is **not complete** (see the 2026-11-19 handoff below): the participant-management plan is now implemented and auto-verified (browser acceptance still with the user), but the remaining tournament-workspace placeholders (officials, access, matches, live) do not preserve all existing management and live-scoring workflows. Resume Phase 4 against its approved plan before starting Phase 5. HTTPS, Web Push and phone tests stay deferred to the end; GitHub Codespaces (HTTPS forwarded ports) is the intended place for them; also re-test the Windows package and Alwaysdata with the new schema then.

The approved design is [`specs/2026-10-25-tournament-mode-design.md`](specs/2026-10-25-tournament-mode-design.md). Phases 1–3 are complete. Phase 4 fighter phones is implemented and committed on `co-pilot`; automated verification passed. Real HTTPS/Web Push checks on a phone are intentionally deferred until the end of the project. Read [`plans/2026-10-28-tournament-fighter-phones.md`](plans/2026-10-28-tournament-fighter-phones.md) and `.superpowers/sdd/2026-10-28-tournament-fighter-phones/progress.md`.

### Product direction and decisions to preserve

- Live tournament play is served from the backend's SQLite database. It must work over the venue's local network without internet.
- The spreadsheet is used to import participants/schedule and as a backup/mirror, not as the live communication layer between apps. The user chose sheet mode first; database mode is later.
- Every exchange is stored on the backend. A different score-keeper must be able to take over during a bout; the scoreboard is a read-only display driven by backend state.
- Tournament planning/bracket advancement remain outside the apps for now. The spreadsheet computes advancement, and a person re-imports it.
- The score-keeper must be signed in. Ring and scoreboard links have different permissions; the scoreboard is public/read-only.
- Wrong scores and holdups are explicit anti-goals. Prioritize recoverability, data integrity, and clear sync/connection status.
- Do not read `apps/backend/src/google-sheets.ts` or `packages/sheets-client` for this tournament work. The user explicitly excluded the legacy Google Sheets integration.

## How to use the Superpowers project artifacts

- `docs/superpowers/specs/`: approved product/design decisions and durable rationale.
- `docs/superpowers/plans/`: phase plans; use the current plan's status/next section as the resume point. Get approval for each substantial phase before building.
- `.superpowers/brainstorm/`: working brainstorm material and mockups; consult only when relevant to the active design.
- `.superpowers/sdd/<phase>/`: detailed task briefs, progress ledger, implementation/review reports, and verification notes. Some of this is git-ignored; it is useful during execution but must not be the only home for important lasting decisions.
- `.superpowers/verify/`: scripts and artifacts for manual or browser verification. Inspect scripts before running them, especially anything that starts/stops services or touches local data.
- Treat the relevant `.superpowers/` files as project working memory, not as disposable noise: read the active phase's ledger and task/review reports when continuing its work. Because some files are ignored or untracked, promote important decisions, results, unresolved risks, and resume points into tracked docs.
- `.claude/skills/`: task-specific workflows and generators. Use relevant skills as guidance, but check their file paths, commands, stack assumptions, and scripts against the current repository. Some instructions are stale or mismatched.

## Capture work continuously

As work proceeds, record:

1. User decisions and changed requirements in the tracked spec (or the relevant tracked design document).
2. Scope, tasks, dependencies, and acceptance checks in the phase plan.
3. Implementation steps, commands/results, review findings, unresolved issues, and the next exact action in the phase's `.superpowers/sdd/<phase>/progress.md`.
4. At phase completion, a concise final status and resume point in the tracked plan's **Status / next** section. Do not leave the only record in chat, an untracked scratch file, or Claude's external memory.

Before any work, inspect `git status`; preserve unrelated user changes. In particular, a modified local database may be user data and must not be overwritten or committed without explicit permission.

## Current resume point (2026-12-09, event lifecycle phase 1 built):

Phase 1 of the event lifecycle spec is implemented on `master` per
[`plans/2026-12-08-event-lifecycle-phase-1.md`](plans/2026-12-08-event-lifecycle-phase-1.md) (commits `4169bbc`..HEAD):
Event status DRAFT → PLANNED → CHECK_IN → LIVE → FINISHED → ARCHIVED via `POST /events/:id/transitions`, a go-live
checklist (warnings only; no scheduled phase blocks), date/venue/address, start/end time (the Event start time is the
planner start), minimum officials per role, a fixed check-in slot that opens every schedule, read-only FINISHED/ARCHIVED
events (`EVENT_READ_ONLY`), fought matches fixed while live (`ALREADY_FOUGHT`), and per-tournament live activation
removed (all tournaments go live with the Event). Event-admin shows status, actions, dialogs and a Details section; the
events list shows status badges and hides archived events unless "Show archived". Schema version 10. Manual and OpenAPI
updated. Final review fixes are in; the dev database is on schema 10 and the browser check passed.
**Next (phase 2, event participants, volunteering, skills, withdrawal):** built 2026-12-10 (plan [`plans/2026-12-09-event-lifecycle-phase-2.md`](plans/2026-12-09-event-lifecycle-phase-2.md), see its Status / next). Dev database reset, browser check and final whole-branch review with its fix pass done 2026-12-11 (Decision 14 added by the user: a withdrawing replacement is replaced by the next in line). Next: the user's acceptance of phase 2, then plan phase 3.

## Previous resume point (2026-12-09, phase 0 tournament structure built):

Phase 0 of the event lifecycle spec is implemented on `master` per
[`plans/2026-12-08-tournament-structure.md`](plans/2026-12-08-tournament-structure.md): bracket
settings live on the ELIMINATION stage (schema version 9), the structure is chosen in the "New
tournament" dialog, elimination-only brackets seed by entry seed with a stored draw, the ruleset
editor no longer has bracket settings; manual and OpenAPI updated. Tests: backend and UI green
except the known pre-existing failures (backend live-store ×2, live-bouts, display-data; UI "asks
before activating live scoring").
The dev database was reset to schema 9 and the browser check passed (details and deferred minors
in the plan's Status / next).
The user reviewed the phase 1 plan on 2026-12-09
([`plans/2026-12-08-event-lifecycle-phase-1.md`](plans/2026-12-08-event-lifecycle-phase-1.md)): all decisions are
settled (see its "Decisions" list and Status / next), including the new Task 1b (event start/end time as the one
planner start, default check-in slot). **Next:** pick an execution approach and implement phase 1.

## Previous resume point (2026-12-08, event lifecycle designed):

The user approved a new design for how Events are managed: spec
[`specs/2026-12-08-event-lifecycle-design.md`](specs/2026-12-08-event-lifecycle-design.md)
(date, venue and explicit status DRAFT → PLANNED → CHECK_IN → LIVE → FINISHED → ARCHIVED; the Event
is the only live switch; event participant with Event-level volunteering; per-Event skill
assessment that participants cannot see; check-in desk with gear check; final ranking; public
event page). Four implementation phases are listed in its section 5. The bracket ring placement
below is committed (`e447fa3`) and the OpenAPI spec too (`bb974d4`); the bracket placement still
awaits the user's browser acceptance on the score-keeper (:5180).
The spec was extended the same day with tournament structure (section 3.5a: structure chosen at
creation, bracket settings move from the ruleset to the ELIMINATION stage), an event-day app
(section 3.5b: phone-first, role-based, score-keeper becomes its locked ring mode) and a wider
go-live checklist (all stages scheduled, minimum officials per role). Phase order is now 0
tournament structure, 1 event lifecycle, 2 event participant, 3 event-day app, 4 check-in desk,
5 results and public. Plans: [`plans/2026-12-08-tournament-structure.md`](plans/2026-12-08-tournament-structure.md)
(phase 0) and [`plans/2026-12-08-event-lifecycle-phase-1.md`](plans/2026-12-08-event-lifecycle-phase-1.md)
(phase 1), both awaiting the user's review.
**Next:** user's browser acceptance of the bracket placement; user reviews the phase 0 plan and
chooses an execution approach; implement phase 0, then phase 1.

Temporary tooling (2026-12-08): Matt Pocock's skills are installed locally in `.agents/skills/`
with symlinks in `.claude/skills/`, excluded from git via `.git/info/exclude`; the repo's own
rules in `AGENTS.md` keep precedence (specs and plans stay in `docs/superpowers/`).

## Previous resume point (2026-12-05, bracket ring placement implemented):

The user reported that in the elimination phase the score-keeper showed no bouts. Cause (verified in
the dev database): the 4 elimination matches existed and the stage had scheduled phases, but no
`ScheduledMatch` rows — bracket matches are only projected once explicitly placed. The user approved
a design change (**spec
[`specs/2026-10-25-tournament-mode-design.md`](specs/2026-10-25-tournament-mode-design.md) section
11.1**) and it is **implemented and verified** (plan:
[`plans/2026-12-05-bracket-auto-ring-placement.md`](plans/2026-12-05-bracket-auto-ring-placement.md),
uncommitted): a bracket match with both fighters known is auto-placed round-robin over its stage's
scheduled phases at bracket generation, at advancement, and as a catch-up during the live projection
(manual placement always wins); Final/Bronze-final stages are pre-created from the ruleset's
separate-final-stages setting so their time slots are plannable before the bracket. One correction
during implementation: no projection guard — a manually placed match with unknown fighters stays a
waiting bout (existing behaviour, tested). Backend suite 466 passed; the 4 remaining failures
(live-store ×2, live-bouts, display-data) are pre-existing (verified via stash). Dev services
restarted and the live tournament re-projected: the two semi-finals now show on Arena A and B.
**Next:** user's browser acceptance on the score-keeper (:5180); nothing further in this phase;
nothing committed (user commits).

**User manual (2026-11-21):** an HTML user manual (per app, per role, complete; search, print, on-device "Ask the manual") lives in `docs/manual/` and is served at `/manual/` by the backend. Status, gaps and next steps: `docs/superpowers/plans/2026-11-21-user-manual.md`; how to build and retake screenshots: `docs/manual/README.md`. Keep it current when app behaviour changes (edit the topic, run `node docs/manual/build.mjs`).

Current branch is `co-pilot`; phase 4 is committed as `aa56d40`, with the local-database ignore/package housekeeping in `a81f0f4`. The repository now ignores `/apps/backend/data/dev.db`; its local file is preserved and untracked. The user wants two deployment options from one codebase: (1) local Windows deployment, started by an executable that serves the built PWAs and backend API behind a Fritz!Box (router only); and (2) Alwaysdata deployment with minimal differences. Prefer fixed same-origin app/API paths and runtime/environment configuration, not code forks. Local core scoring must work without internet. Phone tests and Web Push verification are deferred until the end; Web Push and service-worker/PWA secure-context features require HTTPS.

Deployment feasibility research (2026-11-05): Alwaysdata documents Node.js sites started by a command, with the site-provided `IP`/`HOST` and `PORT`; Node versions are selectable in the account environment. Its docs also offer a user-program HTTP site, SSH npm installation, and persistent account storage (disk quota includes files and databases). The required Node >=22 version still needs confirmation against the account's available versions, and `better-sqlite3` must be installed/built for its Linux runtime. The current backend already starts local-sync and push workers in its server process, so deployment as one long-running Node site process fits its current architecture; check account resource limits before relying on it operationally.

Repository findings before admin-app consolidation: Vite produced separate dist outputs for competition, competition-admin, score-keeper, event-admin, and the Tournament-admin placeholder. The Fastify backend serves the four retained apps from the static deployment configuration. The apps use stable non-overlapping paths, SPA history fallback, and same-origin `/api/v1` configuration. Some admin builds expect explicit participant-app and score-keeper URLs, and score-keeper's local `.env` defaults mock mode on, so production values must be addressed. Store `DATABASE_URL` and `LIVE_DATA_DIR` outside replaceable release files. A Windows executable should initially be scoped as a launcher/installer around a bundled Node runtime and platform-built backend/dependencies rather than assuming a single-file Node executable; `better-sqlite3` is a native addon, so Windows and Linux deployment artifacts need platform-specific dependency builds even when sharing source and application behavior.

Official references: [Alwaysdata Node.js configuration](https://help.alwaysdata.com/en/docs/web-hosting/languages/nodejs/configuration/), [Alwaysdata user-program site](https://help.alwaysdata.com/en/docs/web-hosting/sites/http-servers/user-program/), [Alwaysdata SSH](https://help.alwaysdata.com/en/docs/web-hosting/remote-access/ssh/), [Alwaysdata plan storage limits](https://help.alwaysdata.com/en/docs/admin-billing/billing/public-cloud-prices/), and [MDN secure contexts](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts). On venue phones, an HTTP site on a LAN IP is not treated like `localhost` for service-worker secure-context features; ordinary browser app/API use can still work.

The user selected all five apps for the initial deployment scope and approved the deployment phase. Its implementation and verification were completed on the `co-pilot` worktree; see [`plans/2026-11-05-portable-app-deployment.md`](plans/2026-11-05-portable-app-deployment.md) and `docs/competition-deploy.md`. It introduced fixed same-origin paths, production static serving, persistent data-root configuration, and a Windows x64 package builder. The app-consolidation phase removes the unimplemented Tournament-admin placeholder, so the current deployment has four apps and `/tournament-admin/` must return 404. The previous Windows packaging smoke test covered the original five-app set; rerun the production build/route verification after the consolidation. Do not run `npm run package:windows` unless package installation is authorized because that script installs production dependencies.

Alwaysdata deployment is documented but not yet tested on an account; the user asked to defer that check while proceeding with the local track. When resumed, verify Node >=22 availability, Linux `better-sqlite3` installation, persistent storage, assigned `IP`/`PORT`, and worker resource limits. The Windows launcher and packaged server passed automated startup, app-route, database-persistence and secret-persistence checks; the user also confirmed successful login via the local app. LAN phone, HTTPS and Web Push checks remain deferred until project end. Local data backups are manual; copy the persistent data folder while the server is stopped.

The next feature phase is database-mode tournament scoring, planned in [`plans/2026-11-06-database-mode-tournament-scoring.md`](plans/2026-11-06-database-mode-tournament-scoring.md). The user approved the plan as its basis on 2026-11-06. Its source is the Event-admin `Event → Tournament` model; ring scoring is allowed to `TABLE`, `JUDGE`, `JURY`, tournament admins, and system admins. The Event-admin tournament creator becomes an admin and may assign additional admins. `LiveExchange` is the source of truth for live scoring, with completed results transactionally projected into Event-admin `Match`/`Exchange`. Each ring has explicit per-bout ordering. For corrections, only tournament admins edit the exchanges; keep the prior record as a revision and re-project the corrected result. Existing tournaments without a recorded creator/admin remain unowned until a `SYSTEM_ADMIN` explicitly assigns their first admin. Time-slot order is primary; bouts on the same ring and slot have one explicit order across scheduled phases. Pool matches map from their generated round and arena; bracket matches are explicitly placed in a scheduled phase. This is sequence only, not a guaranteed start time or bout duration. Matches without an arena are excluded from live scoring until assigned. These design choices are now resolved and implementation is in progress with the user's approval. The separate ratings `Competition` entity is not the source. Do not use PowerShell on this machine. Ask before installing npm packages; do not run installation commands without approval.

Implementation update: deployment/admin/bracket planning was committed and pushed to `origin/co-pilot` as `617ded9`; database-mode activation and schedule projection as `be965e1`; ring authorization as `f6e7d14`; transactional result projection/corrections as `d463163`; Event-admin result correction UI and score-keeper mode details as `7565f33`. The Event-admin live tab lists completed results and provides an admin correction form with client-side validation; score-keeper ring details show database versus spreadsheet mode in English and Dutch. Schedule-refresh responses are guarded against tournament switches, and the score-keeper mock fixtures include current schedule data. A fresh isolated backend journey test now exercises creation, schedule, activation, claim, score, finish, result visibility and correction; migration coverage checks a deferred Event-admin migration and preservation of old sheet data. Run both with `npm run test:database-mode:smoke`. Full workspace tests pass (backend 39 files/370 tests, score-keeper 13 files/105 tests, shared UI 42 files/229 tests, plus other workspace suites); workspace typechecks and production builds pass. Interactive local-app acceptance remains deferred until the user can test. `.idea/php.xml` remains local and uncommitted. No packages were installed. Use Bash, DOS `cmd.exe`, Node.js or Python for scripts/checks; do not use PowerShell. See the plan's **Implementation progress** and SDD ledger for details.

The user approved the Tournament-admin placeholder consolidation. Event-admin remains the only administration app at `/event-admin/`; `/tournament-admin/` is removed without redirect. The generic `admin:*` npm scripts target Event-admin. The four-app production build and route verification, all workspace typechecks, and all 1,101 workspace tests pass; the removed path returns 404. No packages were installed. `npm run package:windows` was not run because it installs production dependencies and no package installation was authorized. The Windows package-copy list now includes only the four retained apps. Domain rule for the redesign: an event can have zero or more tournaments; every tournament belongs to exactly one event. The development database may be restructured or discarded if the later design requires it, but the consolidation did not modify database data or schema. It was committed and pushed on `co-pilot` as `f5b5602`; completion notes were pushed as `7a821a5`. `.idea/php.xml` remains local and uncommitted.

The user approved the event-first information architecture for the unified Event-admin UX, then clarified that an event must also be able to contain the existing Competition-admin Competition and later component types such as workshops. A Competition is a distinct domain/workflow from an Event-admin Tournament. The user chose to administer an attached Competition directly inside the Event-admin shell. For an attached Competition, event admins of its parent event and existing Competition admins both retain management rights; `SYSTEM_ADMIN` remains global. Competition may remain standalone or be linked to exactly one Event; the existing `/competition-admin/` remains the standalone entry point. The proposal and detailed screen/interaction concept are in [`plans/2026-11-07-unified-event-admin-ux.md`](plans/2026-11-07-unified-event-admin-ux.md) and [`plans/2026-11-07-unified-event-admin-ux-detail.md`](plans/2026-11-07-unified-event-admin-ux-detail.md). The user approved attach/detach semantics: preserve component data, detach rather than delete these types when an Event is deleted, and remove parent-Event access after detachment. Preserve all existing Event-admin/planner/live-result and Competition-admin capabilities unless a specific removal is approved. No product code/API/database changes are authorized by the UX direction approval.

The user approved proceeding with low-fidelity screen concepts. Those are in
[`plans/2026-11-07-unified-event-admin-wireframes.md`](plans/2026-11-07-unified-event-admin-wireframes.md);
the detailed concept and parent plan also include the expanded component model and combined
permissions. During the capability inventory, a separate spreadsheet-mode `LiveTournament`
workspace was identified in Competition-admin (imports, sync/backup, rules, fighter identity
links, ring links). The user decided to retain it as a separate Event component alongside
database-mode tournaments. It is not the rating Competition or Event-admin database-mode
Tournament, and must not be conflated with either. Updated wireframes now show separate
component choices and workspaces. The user also decided that parent-Event administrators
gain management access to an attached spreadsheet-mode tournament in addition to its current
creator and `SYSTEM_ADMIN`. The user approved the Event-admin bootstrap: a new Event's
creator becomes its first administrator; a `SYSTEM_ADMIN` assigns the first administrator
for existing unowned Events. The low-fi wireframes and implementation plan are approved; the
plan is in
[`plans/2026-11-07-unified-event-admin-implementation.md`](plans/2026-11-07-unified-event-admin-implementation.md).
The user confirmed spreadsheet-mode ring/bout order
stays in its existing workflow and the shared Event planner schedules database-mode Tournament
stages only. The existing Competition-admin spreadsheet-tournament entry remains permanently
alongside the Event-admin entry. The user has also confirmed that an Event may contain multiple
rating Competitions, while each Competition may be linked to only one Event. Phase 1 of the
implementation plan is implemented, verified, committed, and pushed on `co-pilot` as
`1366ee0`: Event creator/bootstrap ownership, membership APIs, Event-versus-Tournament
permission checks, shared planner access, and focused authorization/migration tests. Backend
tests (40 files/374 tests), workspace typechecks, backend build, and Event-admin production
build pass; no packages were installed.
Phase 2 of the implementation plan is implemented and verified (committed):
Competition.eventId nullable FK with ON DELETE SET NULL, authorization union so Event admins
can manage attached Competitions, Event-scoped routes for create/attach/detach, and
competitions in the Event read model. All 336 backend tests pass, TypeScript compiles cleanly.
Plan: `.junie/plans/phase2-competition-event-relationship.md`.

Phase 3 of the implementation plan is implemented and verified:
Event-admin shell with URL routing, deep linking, browser history (popstate), Events index view
(`events-index-view`), Event overview workspace (`event-overview-view`) with zero-component state,
type-aware components hub (database tournaments and rating competitions), event switcher,
breadcrumbs, and full Dutch/English i18n. All 296 UI tests and 336 backend tests pass, production
build succeeds. Plan: `docs/superpowers/plans/2026-11-18-phase-3-event-admin-shell-and-routing.md`.

Phase 4 of the implementation plan has an incomplete implementation:
Dedicated entity-scoped `<tournament-workspace-view>` custom element created in `@hema/ui` and
mounted in `apps/event-admin` at `/events/:eventId/tournaments/:tournamentId`. Preserves all
database-mode tournament tabs: Overview (summary cards), Participants (single/bulk add and
delete), Stages (stage sidebar, stage sub-tabs for arenas/officials/rounds/matches, active stage
advancement, `<pool-results>`), Officials, Access (tournament admins management), and Live results
(live tournament activation, ring links, scoreboard settings, completed results, and admin
corrections). `<event-planner-view>` updated with `event-id` observed attribute for direct loading
at `/events/:eventId/planning`. Plan: `docs/superpowers/plans/2026-11-18-phase-4-database-mode-tournament-workspace.md`.

## Session handoff (2026-11-18 session):
- Participant-management completion plan awaits approval: `docs/superpowers/plans/2026-11-18-complete-participant-management.md`. The old editor changes shared user records through separate requests, and moving entries can leave old tournament references; the plan addresses permissions, safe moves, partial saves and real-backend acceptance. No implementation was added in this step. Next: review the plan with the user, then implement the approved scope.
- Participant editing started: tournament entry role and seed can be changed, with cancellation, retained input and error feedback. UI suite: 322 passed; UI typecheck passed. This is not the full previous editor: name, volunteer preferences/skills and tournament reassignment are not yet available; browser acceptance remains open. Next compare and port the remaining entry editor functionality from `event-view` before continuing Phase 4.
- Fixed user creation in the event-admin API client: the entered username is also sent as the backend-required name, covering bulk and single entry. UI suite: 320 passed; workspace typecheck passed. Edge with an isolated seeded backend verified new-user bulk import, duplicate input, an injected second-entry 503, retained input and retry without duplicate entries. User listing and creation still require system or competition administrator permissions; broader Phase 4 work remains incomplete. Next: continue the remaining Phase 4 workflows in the active plan.
- Earlier browser acceptance exposed a missing `GET /api/v1/events/:id`; added the route and a regression test (initially 404, now passes). Backend suite: 337 passed; backend typecheck and build passed. The subsequently discovered user creation failure is resolved as described above.
- Bulk participant import now accepts one name per line, reuses users, skips existing entries and reloads the event before retrying partial failures. Input survives tab switches, covered by a regression test after independent review. UI suite: 320 passed; workspace typecheck passed. Automated coverage includes cancellation, volunteer policy, double submission and a tournament switch on failure; browser acceptance remains open.
- Single fighter addition now opens a form, reuses a matching user or creates one, and refreshes the tournament; errors are displayed. UI suite: 313 passed; workspace typecheck passed. This is not full participant management: bulk import, editing, volunteer options and other Phase 4 workflows still need implementation and browser acceptance.
- Participant deletion in the new tournament workspace now confirms, deletes via the API, refreshes the event and displays errors. The UI suite passed 312 tests and workspace typecheck passed. Phase 4 remains incomplete: resume with participant creation/editing and the stage, match, officials, access and live workflows, followed by browser acceptance.
- **Correction after verification:** The Phase 4 completion claims below are not supported by the code. The new tournament workspace has placeholder officials, access, live and match panes, and does not yet preserve the corresponding existing workflows. Compare with `event-view` and complete the approved Phase 4 scope before Phase 5; do not rely on its checked task boxes as evidence.
- **Verification:** UI tests 308 passed before the new regression test; backend tests 336 passed; database-mode smoke 12 passed; all-workspace typecheck and build passed after fixing invalid shell API calls, HTML escaping, and nullable stage names. A regression test for a nameless stage failed before the fix and passed afterward (13 targeted tests). Browser acceptance remains open. No packages installed.
- Follow-up: fixed the three Event-admin `main.ts` typecheck errors using the shared `escapeHtml`, `updateTournament` with `currentStageId`, and `activateDatabaseLive`. Event-admin typecheck and the targeted tournament workspace and shell navigation tests passed (15 tests); these tests do not exercise the shell's API calls end-to-end. Continue the Phase 4 verification below.
- **Branch**: `jetbrains-ai`
- **Accomplished**:
  - Phase 4 designed and implemented across `@hema/ui` and `@hema/event-admin`.
  - Added `<tournament-workspace-view>` with 6 primary tabs, full i18n (`en`/`nl`), styles, and unit test suite.
  - Shell router updated in `apps/event-admin/src/main.ts` with deep linking and dynamic tournament breadcrumb titles.
  - Decoupled `<event-planner-view>` with direct `event-id` attribute support.
- **Resume Point**:
  1. Verify Phase 4 unit tests and journey on host:
     `npm test --workspace @hema/ui`
     `npm run test:database-mode:smoke`
  2. Start dev servers to test in browser:
     `npm run backend:dev` (port 3001)
     `npm run event-admin:dev -- --port 5182 --strictPort` (port 5182)
     Browser entry: `http://localhost:5182/event-admin/events` (login `jeroen` or `admin`).
  3. Next feature phase: **Phase 5** (Rating Competition workspace integration inside Event-admin shell) per `docs/superpowers/plans/2026-11-07-unified-event-admin-implementation.md`.

## Session handoff (2026-11-19 session, participant management implemented on resume):

- **State: participant plan implemented and verified on the uncommitted `jetbrains-ai` working tree; no commits.** The user approved implementing `plans/2026-11-18-complete-participant-management.md` (session scoped to that plan only) and it ran, run by Mistral Vibe (the previous uncommitted Phase 4 work was done by Junie/Gemini via the IDE). The user handles commits; committing the tree (old Phase 4 work + participant changes) is a decision for the user.
- **What was implemented (details in the plan's Status/next):** Task 1 — transactional tournament-move guards on `PATCH /api/v1/entries/:id` (`assertEntryCanBeReassigned`: 403 without rights to both tournaments, 409 duplicate destination, 409 on old-tournament `Match`/`StageOfficial` references; `ScheduledAssignment` uses `userId`, so no guard needed). Task 2 — new scoped, transactional `PATCH /api/v1/entries/:id/participant` (one request: username, 4 volunteer flags, JUDGE/JURY skills with clear/validate/keep-unrelated, plus `tournamentId`/`kind`/`seed` with the Task 1 guards; shared `name` column deliberately untouched) and a full person editor in `<tournament-workspace-view>` (en+nl i18n), "also volunteer" option on single/bulk add. Files: `apps/backend/src/server.ts`, `apps/backend/test/entry-reassignment.test.ts` (8 tests), `apps/backend/test/entry-participant.test.ts` (10 tests), `packages/event-admin-api/src/index.ts`, `packages/ui/.../tournament-workspace-view.ts` + test (38) + css, `messages/en.ts`/`nl.ts`.
- **Verification (2026-11-19, after implementation):** automated acceptance journey `node .superpowers/verify/scripts/2026-11-19-participant-journey.mjs` → 18/18 checks (real backend on isolated temp SQLite DB, real HTTP: auth refusals, participant save incl. rollback on duplicate username, safe move, duplicate 409, 403s, deletion). Full suites: `npm test --workspace @hema/ui` → 334 passed; `npm test --workspace @hema/backend` → 355 passed; `npm run test:database-mode:smoke` → 12 passed; `npm run typecheck` → clean.
- **Flagged decision for the user:** the standalone `POST/PATCH/DELETE /api/v1/skills` endpoints in `apps/backend/src/server.ts` are unauthenticated (pre-existing security hole found while comparing the old editor's contracts). The new participant endpoint manages skills with authorization; the user should decide to harden or remove the standalone endpoints.
- **Remaining Phase 4 work (unchanged, not started):** port the remaining placeholder workflows (officials, access, matches, live) from `event-view` — only after the user reports participant-management browser acceptance. Then Phase 5.
- **Browser acceptance (user's manual step, everything else is done):** `npm run backend:dev` (:3001) + `npm run event-admin:dev -- --port 5182` → `http://localhost:5182/event-admin/events`, login `jeroen` or `admin` / password `zwaard`; walk through add / bulk add / also-volunteer, edit person (username, volunteer flags, judge/jury stars), delete, move entry between tournaments.

## Current session (2026-11-20, continued from compaction):

- **Completed:**
  - Fixed 12 typecheck errors in `tournament-workspace-view.test.ts` by simplifying test objects (removed complex spreading that violated strict null checks)
  - All 351 UI tests pass, typecheck clean
  - Implemented officials workflow: tab with stages list, add/delete official buttons, form with entry+role dropdowns, API calls using createStageOfficial/deleteStageOfficial, i18n (en/nl)
  - Implemented access workflow: tournament administrators management with add/remove, candidate selection, confirmation dialogs, i18n (en/nl)
  - Implemented Live workflow: activation, ring management (keeper/scoreboard links with rotation), ring colors/settings forms, live results table, correction modal, i18n (en/nl)
  - Implemented Stages workflow: stage list sidebar, detail panel with sub-tabs (overview, arenas, officials, rounds, matches, pool-results), active stage management, i18n (en/nl)
  - Implemented Matches workflow: matches table with fighters, scores, status per stage/round
  - Fixed CSS theme consistency: dark background on body and content area, improved button/text contrast, scrollbar visibility
  - Fixed translation of participant table headers: hardcoded "Seed", "Naam", "Rol", "Acties" now use translation keys
- **Commits made:**
  1. `3844ac9` - fix(ui): simplify tournament-workspace-view tests and commit officials workflow
  2. `843465d` - fix(ui): improve contrast and theme consistency for tournament workspace
  3. `efa53b9` - fix(ui): translate participant table headers to Dutch/English
  4. `55bccb1` - feat(ui): implement tournament access workflow (admin management)
  5. `a420cc7` - feat(ui): implement tournament Live workflow
  6. `1be4b07` - feat(ui): implement tournament Stages and Matches workflow
- **Current status:**
  - Typecheck: ✅ PASS (0 errors)
  - Tests: ✅ PASS (351 tests)
  - Browser acceptance: ⏳ PENDING user verification
- **Next step:** Browser acceptance testing of all fixes at `http://localhost:5173/event-admin/events/015314f2-190a-4868-a96c-b5d77111bd0c`
  - Navigate to a tournament to see the tournament-workspace-view
  - Verify: All 6 tabs (Overview, Participants, Stages, Officials, Access, Live) work correctly
- **User feedback addressed:**
  - ✅ Officials workflow now visible and functional (can add/delete officials, not just participants)
  - ✅ Access workflow now implemented (can add/remove tournament administrators)
  - ✅ Live workflow now implemented (can activate, manage rings, view results)
  - ✅ Stages workflow now implemented (can view stages, rounds, matches)
  - ✅ Button text contrast improved (changed from light gray to white)
  - ✅ Body theme consistency (dark background throughout)
  - ✅ Scrollbar visibility on laptop (scrollbar styling applied)
  - ✅ Seed field visibility - now properly labeled "Plaatsing" in Dutch, "Seed" in English
- **Remaining Phase 4 work:**
  - Stage management: create/delete stages, edit stage properties
  - Match management: create/delete matches, edit match details
  - Full stage advancement workflow

## Session handoff (2026-12-05, backend OpenAPI spec generated):

- Generated `apps/backend/openapi.json` (OpenAPI 3.0.3): the whole backend HTTP surface — 129 paths / 165 operations / 139 schemas, verified against a route extraction from the source (all 162 registered routes present, plus the three 410 Gone legacy bout routes, and the `/ws/ring/{token}` WebSocket documented as a GET).
- Auth in the spec: `bearerAuth` (JWT access token) and `ringToken` (`X-Ring-Token` header). Shared response types come from `api-types.ts` (`Api*` schemas); all errors share the central `Error` schema.
- Regeneration: per-file partials + merge script live in the git-ignored `.superpowers/openapi-parts/` (`merge.mjs`; partials are throwaway, the tracked deliverable is `apps/backend/openapi.json`). If routes change, update the spec by hand or rerun the same split-and-merge approach.
- Not committed (user commits).

This handoff was created on 2026-10-28. If the repository's plans or commit history have moved on, trust the newer repository evidence and update this file rather than following stale status here.
