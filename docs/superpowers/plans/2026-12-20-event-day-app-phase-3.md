# Event-day App Base (Event lifecycle phase 3) Implementation Plan

> **For agentic workers:** execute task by task; keep **Status / next** at the bottom current after every task so work can stop and resume at any point.

**Goal:** The participant app (`apps/competition`) becomes the event-day app: it knows which Events a signed-in person takes part in today and with which roles, shows a section per role, and lets a participant show their own QR code. Event admins assign the new per-Event roles, and every event participant gets a single-use **linking code** (link, QR, CSV export) that ties an account to the person.

**Spec:** `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` sections 3.5 (roles), 3.5c (linking code, own QR, one app) and section 5 item 3.

**Depends on:** phases 1 and 2 (Event status, `EventParticipant`).

## Current state (verified 2026-12-20)

- `EventAdmin(eventId, userId)` is the only per-Event role; check-in desk / gear checker / head referee / coordinator / director do not exist in code. `User.role` is the account role (`USER | COMPETITION_ADMIN | SYSTEM_ADMIN`).
- A person is a `User` row. People added by an admin are Users with only a username and `passwordHash` NULL ("placeholder"). `EventParticipant.userId` is NOT NULL.
- `EnrollmentToken` (single-use, sets a password on a passwordless User) exists in the backend but has no UI; nothing links an existing account to a placeholder.
- Bulk import is client-side in `apps/event-admin/src/main.ts` (createUser + `POST /events/:id/participants` per name), so every add goes through `ensureEventParticipant` / the POST route.
- `<invite-share>` (`packages/ui`, `qrcode-generator`) gives Copy link + QR. No CSV export exists yet.
- Participant app: static nav (home, competitions, profile), home built from blocks, `/join/:code` landing with join-after-sign-in.
- The FACILITATOR label is "Facilitators" in the catalog and hardcoded "Facilitator" in `event-planner-view.ts`.

## Global constraints

- English in the repo; UI text through `t()` with keys in both `en.ts` and `nl.ts`.
- Schema: edit `apps/backend/src/schema.ts` + `BackendDatabase` in `src/db.ts`, bump `SCHEMA_VERSION` 11 → 12, update `test/schema.test.ts`. The dev database reset needs the user's approval (memory rule); until then the running backend keeps the old build.
- Refusals: `throw new HttpError(status, message, details?, { reason: "<CODE>" })`.
- Do not stage the user's unrelated working-tree changes (they include one line in `packages/event-admin-api/src/index.ts`, `allowAfterBlow`): stage only our hunks.
- Bash, not PowerShell. `npm run dev:restart` after code changes (once the database is reset).

## Decisions made in this plan (agent decisions within the spec; for the user's review)

1. **Roles table.** New `EventRole(id, eventId, userId, role, tournamentId NULL, addedByUserId, createdAt)`, role in `HEAD_REFEREE | VOLUNTEER_COORDINATOR | DIRECTOR | CHECK_IN_DESK | GEAR_CHECKER`. `tournamentId` is allowed only for `HEAD_REFEREE` (NULL = whole Event). Unique per (eventId, userId, role, tournamentId). Event admins stay in `EventAdmin`; tournament admins in `TournamentAdmin`. Ringmaster is not a role here: it is the FACILITATOR official assignment, shown as "Ringmaster".
2. **Who manages roles.** Only Event admins (and system admins) add and remove roles. Candidates are the Event's participants (any status but WITHDRAWN) and the Event admins.
3. **Linking code storage.** `EventParticipant.linkCode` (random 16 characters, unique), `linkCodeCreatedAt`, `linkedAt`. Stored in plain text because the admin must be able to copy the link at any time; it is single-use (after linking the code stays but is "used") and an admin can replace it ("New link"), which makes the old one invalid.
4. **Linking flow.** `GET /api/v1/participant-links/:code` (public) returns Event name, person name, username, whether the person already has a password, and whether it is used.
   - *Choose a password* (`POST .../claim`, signed out): only when the person has no password yet. Sets username (prefilled, changeable), password and ACTIVE status on that User, marks the link used and returns a session, like registration with an enrollment token.
   - *Sign in with an existing account* (`POST .../link`, signed in): if the signed-in user is the participant's user, just mark used. If the participant's user is a placeholder (no password), **merge** the placeholder into the signed-in account in one transaction: every column that references `User.id` (found with `PRAGMA foreign_key_list`, so new tables are covered automatically) is moved to the account; the placeholder's sessions, tokens, push subscriptions and self-assessed skills are dropped; then the placeholder User is deleted. A unique clash (the account already takes part in the same Event or tournament) refuses with 409 `ALREADY_PARTICIPANT` and changes nothing. If the participant's user is a different real account, refuse 409 `LINKED_TO_OTHER_ACCOUNT`.
   - A used or replaced code: 410 `LINK_USED` / 404 `LINK_NOT_FOUND`; the landing says "already linked, sign in in the app".
5. **Link URL** is `<participant app>/link/<code>`; the Event admin builds it with the same `participantAppUrl()` logic as the competition admin (`VITE_PARTICIPANT_APP_URL`, dev port 5173).
6. **CSV export** is generated in the browser from the participants list: columns `name, username, club, status, link`, UTF-8 with BOM, comma separated, every field quoted, file name `<event-name>-participants.csv`. Withdrawn participants are included with their status.
7. **Event-day endpoint.** `GET /api/v1/me/event-day` returns the Events in status PLANNED, CHECK_IN or LIVE in which the signed-in user is a participant, has an Event role or is Event admin: Event id, name, date, status, participant id (or null), whether they fight / volunteer, roles (with tournament for head referee), `isEventAdmin`, and today's official duties count is left to phase 4.
8. **App sections.** Home gets an "Event day" block per such Event with the person's role chips and one card per role section: *My code* (participants), and for each role a section card with a one-line description; sections whose content comes in a later phase say so ("Available in a later update"). No new nav tab yet: the Event block on Home is the entry. Route `/events/:id` shows the Event-day page with all sections; `/events/:id/my-code` shows the own QR.
9. **Own QR content** is `hema-ep:<eventParticipantId>`: opaque, useless without desk rights; scanning arrives in phase 5.
10. **Ringmaster label**: the catalog label for FACILITATOR becomes "Ringmasters" (nl "Ringmeesters"), and the planner's hardcoded "Facilitator" strings go through the catalog as "Ringmaster". The OTHER preference label stays "Other".

## Tasks

### Task 1: Schema (EventRole, linking code columns)
- Modify `apps/backend/src/schema.ts`, `src/db.ts`, `test/schema.test.ts`.
- `EventRole` table with indexes; `EventParticipant.linkCode TEXT UNIQUE`, `linkCodeCreatedAt TEXT`, `linkedAt TEXT`; `SCHEMA_VERSION = 12`.
- [x] Tests green (`schema.test.ts`), typecheck clean.

### Task 2: Backend roles
- New `apps/backend/src/events/event-roles.ts`: routes `GET /api/v1/events/:id/roles`, `POST /api/v1/events/:id/roles` `{userId, role, tournamentId?}`, `DELETE /api/v1/event-roles/:roleId`; Event admin only; validation (tournament belongs to Event, only HEAD_REFEREE has a tournament, user is participant or admin of the Event; duplicate → 409 `ROLE_EXISTS`).
- Helper `loadEventRoles(db, eventId, userId)` and `hasEventRole(db, eventId, userId, roles, tournamentId?)` for later phases (head referee with NULL tournament covers all tournaments).
- API client (`@hema/event-admin-api`): types `EventRoleName`, `ApiEventRole`, methods `eventRoles`, `addEventRole`, `removeEventRole`. OpenAPI entries.
- [x] Backend tests `test/event-roles.test.ts` (RED → GREEN).

### Task 3: Backend linking code
- `ensureEventParticipant` and the POST route create a link code; `GET /events/:id/participants` returns `linkCode` and `linkedAt` to Event admins only.
- `POST /api/v1/event-participants/:id/link-code` (Event admin): replaces the code; `linkedAt` is cleared so the new link can be used once more; the old code stops working.
- Public `GET /api/v1/participant-links/:code`, `POST /api/v1/participant-links/:code/claim`, `POST /api/v1/participant-links/:code/link` (Decision 4), with the merge in `apps/backend/src/users/merge-placeholder.ts`.
- API client methods + participant app client methods; OpenAPI.
- [x] Tests `test/participant-links.test.ts`: code on single add and on entry-created participant, admin-only visibility, new code invalidates old, claim sets password and returns a session, claim refused when the person has a password, link with same user, merge moves EventParticipant/Entry/ScheduledAssignment and deletes the placeholder, merge conflict 409 leaves everything unchanged, used code 410.

### Task 4: Backend event-day endpoint
- `GET /api/v1/me/event-day` (Decision 7) in `apps/backend/src/events/event-day-routes.ts`; participant app client method and type.
- [x] Tests `test/event-day.test.ts`.

### Task 5: Event-admin screens
- Participants view: per row a **Link** action opening a dialog with `<invite-share>` (link + QR), status "Linked on …" / "Not linked yet", and **New link**; header button **Export CSV** (Decision 6, pure helper with unit test).
- New `event-roles-view` component and route `/events/:eventId/roles` (event-admin router + nav entry next to Participants): list per role, add (person, role, tournament for head referee), remove.
- Ringmaster label (Decision 10).
- [x] UI tests (browser mode) for both components; event-admin typecheck.

### Task 6: Participant app
- Route `/link/:code` with landing (Decision 4): shows Event and person; "Choose a password" form when the person has none; "Sign in and link" (sign in first when signed out, then link); used/unknown code states.
- `/me/event-day` on Home: Event-day block per Event (Decision 8); routes `/events/:id` (sections) and `/events/:id/my-code` (QR via `<invite-share>`-like QR rendering, large, with the person's name).
- [x] Mapper and router tests (vitest), typecheck.

### Task 7: Docs, database reset, browser check
- Manual topics: participant account (linking), participants (link, CSV), new topic or section for Event roles; OpenAPI already done per task.
- Ask the user for the dev database reset; then reset, seed, `npm run dev:restart`; browser check: add a participant, copy link, open it in the participant app, choose a password, see the Event block and own QR; assign a head referee role and see the role chip.
- Update spec section 5 item 3, this plan's status, `agent-session-context.md`.

## Status / next

- 2026-12-20: plan written. Next: Task 1.
- 2026-12-21: Tasks 1–4 (backend) built, test-first; not committed yet; the dev database still needs the reset (schema 12, user approval).
  - Task 1: `schema.ts` version 12: `EventRole` table (role CHECK, tournament only for HEAD_REFEREE, two partial unique indexes so a whole-Event role (tournament NULL) is unique too); `EventParticipant.linkCode` (**NOT NULL** UNIQUE, a deviation from "TEXT UNIQUE" so every participant always has one), `linkCodeCreatedAt` NOT NULL, `linkedAt`. `db.ts`, `api-types.ts` (`EventRoleName`, `EVENT_ROLE_NAMES`, `ApiEventRole`; `ApiEventParticipant.linkCode/linkedAt/hasAccount`). Seed script gives its participants codes.
  - Task 2: `src/events/event-roles.ts`: `GET/POST /api/v1/events/:id/roles`, `DELETE /api/v1/event-roles/:roleId` (Event admin; FINISHED/ARCHIVED → EVENT_READ_ONLY; person not a non-withdrawn participant nor Event admin → 409 `NOT_IN_EVENT`; duplicate → 409 `ROLE_EXISTS`); helpers `loadEventRoles`, `hasEventRole`. POST returns the role; GET returns `{ roles }` with user name/username, tournament name and addedBy.
  - Task 3: code made in `ensureEventParticipant` (`src/events/link-codes.ts`, 16 base64url chars); participants list/POST/PATCH return `linkCode`, `linkedAt`, `hasAccount` to Event admins only (null otherwise). `POST /api/v1/event-participants/:id/link-code`; `src/events/participant-links.ts`: `GET /api/v1/participant-links/:code` (public; `{ eventId, eventName, eventDate, name, username, hasAccount, used }`, a used code answers 200 with `used: true`), `POST .../claim` (signed out; 409 `HAS_ACCOUNT`, 409 `USERNAME_TAKEN`; returns the login shape plus `eventId`, `eventParticipantId`), `POST .../link` (signed in; returns `{ eventId, eventName, eventParticipantId, linkedAt, merged }`; 409 `ALREADY_PARTICIPANT` / `LINKED_TO_OTHER_ACCOUNT`); 404 `LINK_NOT_FOUND`, 410 `LINK_USED`. Merge in `src/users/merge-placeholder.ts` (`pragma_foreign_key_list` over all tables). Clients: event-admin-api `eventRoles`/`addEventRole`/`removeEventRole`/`newParticipantLinkCode` (+ types; link fields optional on its `ApiEventParticipant`), participant app `participantLink`/`claimParticipantLink`/`linkParticipant`.
  - Task 4: `src/events/event-day-routes.ts`: `GET /api/v1/me/event-day` per decision 7 (`startTime` as `HH:MM`, sorted by date); participant app `eventDay()` + `EventDayEvent` type.
  - OpenAPI (`apps/backend/openapi.json`): the 7 new operations, schemas `EventRoleName`, `ApiEventRole`, `ParticipantLinkCode`, `ParticipantLink`, `ParticipantLinkClaimResponse`, `ParticipantLinkResult`, `EventDayEvent`, the new participant fields and refusal reasons.
  - Tests: new `event-roles.test.ts` (6), `participant-links.test.ts` (12), `event-day.test.ts` (4), `schema.test.ts` (+1), participant client (+3) green. Full backend suite 655/659: the 4 failures are the known ones (live-store x2, live-bouts, display-data). Typecheck clean for backend, event-admin-api, competition. Competition suite 118/118.
  - Next: Task 5 (event-admin screens).
- 2026-12-21: Task 6 (participant app) built; not committed yet; not browser-checked (needs the database reset, Task 7).
  - Routes `/link/:code` (`link`), `/events/:id` (`event-day`), `/events/:id/my-code` (`my-code`), all under the Home tab.
  - `/link/:code` (`screens/link.ts`, state + refusal messages in `mappers/link.ts`): Event name/date and person. Signed out: no password yet → "Choose a password" (username prefilled, password + repeat) → claim → signed in → Event page; "I already have an account: sign in and link" → sign-in panel → link → Event page (toast says when a placeholder was merged). Person has a password → only the sign-in panel (username prefilled) and link. Signed in → "Link to my account (<name>)" plus "Not <name>? Sign out" (stays on the link). Used code → "already linked, sign in in the app" + Sign in (then Home). Unknown code → "no longer works". Each refusal reason has its own text.
  - Home: "Event day" block first (`eventDayHomeBlock` in `screens/event-day.ts`), one card per Event from `eventDay()` with status, date/time and role chips; hidden when there are none; a failing `eventDay()` leaves Home working.
  - `/events/:id`: section cards from the pure mapper `mappers/event-day.ts` (`eventDaySections`, `eventRoleChips`, `eventDaySummary`); only *My code* has content, all others say "Available in a later update". An Event not in `eventDay()` shows "not on your event day".
  - `/events/:id/my-code`: large QR of `hema-ep:<participantId>` via the new `qrSvg(text, label)` in `packages/ui/src/utils/qr-svg.ts` (exported from `@hema/ui`; same drawing as `<invite-share>`, which was left unchanged).
  - i18n: `app.eventDay.*` and `app.link.*` in en and nl. Styles appended to `apps/competition/src/styles.css`.
  - Tests: `mappers/event-day.test.ts`, `mappers/link.test.ts`, `screens/link.test.ts` (landing states, `@hema/ui` mocked), router cases. Competition 153/153, typecheck clean; `@hema/ui` typecheck clean, i18n tests 11/11.
  - Open: `<invite-share>` could reuse `qrSvg` (left alone to avoid clashing with parallel Task 5 work). Next: finish Task 5 if still open, then Task 7.
- 2026-12-21: Task 5 (event-admin screens) built; not committed yet.
  - Participants view: per row a **Link** button (only when the row has a `linkCode`, i.e. for Event admins) opens a dialog with `<invite-share>` (link `<linkBase>/link/<code>` + QR), "Linked on <date>" / "Not linked yet" and **New link** (event `participant-new-link`; `main.ts` calls `newParticipantLinkCode` and reloads; the dialog stays open and shows the new link). Header **Export CSV**: pure helper `event-participants-view/participants-csv.ts` (`participantsCsv`, `participantLinkUrl`, `participantsCsvFileName`; Decision 6) and a Blob + anchor download. New property `linkBase`; `main.ts` sets it from a new `participantAppUrl()` (`VITE_PARTICIPANT_APP_URL`, dev default `http://localhost:5173/hema-score-keeper/competition`, typed in `apps/event-admin/src/vite-env.d.ts`).
  - New `event-roles-view` (registered in `packages/ui/src/index.ts` and `package.json` exports, story + test): roles grouped in spec order with a one-line description each (spec 3.5), head referee shows its tournament or "Whole event", add form (person from `eventRoleCandidates(participants, admins)`: non-withdrawn participants + Event admins; role; tournament select only for head referee, default "Whole event"), remove. `eventRoleRefusalMessage` turns ROLE_EXISTS / NOT_IN_EVENT into `eventRoles.refusal.*` and falls back to `refusalMessage` (EVENT_READ_ONLY etc.). Route `event-roles` (`/events/:eventId/roles`) in `event-admin-router.ts`, breadcrumb and `renderEventRoles` in `main.ts`; nav: a **Roles** button next to Participants in the event overview header (`roles-requested`). Non-admins get the roles API's refusal as the page error.
  - Ringmaster (Decision 10): `events.officialRole.FACILITATOR` is "Ringmasters" / "Ringmeesters"; the planner's two hardcoded FACILITATOR labels use `eventRoles.ringmaster` ("Ringmaster" / "Ringmeester"). The planner's wish label `["OTHER", "Facilitator"]` (`renderVolunteerWishes`) was left as is: it labels the OTHER preference, not the FACILITATOR role — open point for the user (the participants page calls OTHER "Other").
  - Tests: `participants-csv.test.ts` (6), participants view +3 (link dialog, linked status, CSV download), `event-roles-view.test.ts` (9), router +1, overview +1. Full UI suite 64 files / 573 tests green; typecheck clean for `@hema/ui`, `@hema/event-admin`, `@hema/competition-admin`. Not checked in a browser yet (dev database still needs the schema-12 reset; Task 7).
  - Next: Task 6 (participant app).
- 2026-12-21: committed: backend `93756ce`, screens `136d712` (Dutch role texts aligned to "evenement" like the rest of the nl catalog), manual `3383df9` (participants: linking link + CSV; participant account: linking + Event day; new topic `event-roles`). UI 573/573, competition 153/153, typechecks clean.
  - **Next:** Task 7 — the user approves the dev database reset (schema 12); then stop backend, `npm run backend:db:reset`, `npm run dev:restart`, browser check (link → choose password → Event-day block and own QR; Roles page; CSV), then spec section 5 item 3 and `agent-session-context.md`.
  - Open for the user: the planner labels the OTHER preference "Facilitator" while the participants page says "Other"; claiming a link for a DRAFT Event lands on "not on your event day" (event-day lists PLANNED/CHECK_IN/LIVE only).
- 2026-12-21: Task 7 done. Dev database reset (user approved), seeded, all dev services restarted. Browser check: Participants page shows **Link** per row, dialog with link + QR, **New link** replaces the code (API and dialog agree); Roles page: added Beatrix de Ruiter as Head referee (whole Event); participant app (mobile): `/link/<code>` → Choose a password → signed in on the Event page with chips Fighter, Volunteer, Head referee: whole Event; Home shows the Event-day card; My code shows the QR; reopening the link says "already used". No console errors. Not clicked in the browser: CSV download and the merge path (both covered by tests).
  - **Phase 3 complete.** Next: phase 4 (overviews for everyone), which gets its own plan and needs the user's go-ahead per AGENTS.md ("do not continue into later phases without agreement").
