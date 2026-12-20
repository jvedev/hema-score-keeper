# Event Participants and Volunteers (Event lifecycle phase 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the person who attends an Event a first-class record (the **event participant**), with a registration status, Event-level volunteering, per-Event role preferences, two skill levels (self-assessed and assessed per Event, with suggestions from earlier Events), withdrawal that marks a fighter's remaining bouts, and a planner that assigns volunteers from the whole Event.

**Depends on:** phase 1 (`2026-12-08-event-lifecycle-phase-1.md`): Event status, `requireTournamentWritable`, `requireMatchesNotStarted`, the Event minimum officials per role.

**Architecture:** A new `EventParticipant` row (person × Event) owns status, volunteering and role preferences; `Entry` keeps meaning "fights in this tournament" and points at its event participant (`Entry.kind` disappears). Assessed skills live in `EventSkillAssessment` per event participant; the existing `Skill` table becomes the self-assessed level. Withdrawal is one backend module (`apps/backend/src/events/withdrawal.ts`) that, in one transaction, removes not-yet-started pool and official assignments and marks the unfought matches of the withdrawn fighter (`Match.withdrawnEntryId`). A new Event admin page lists the event participants; the tournament workspace only manages fighters; the planner reads volunteers from the event participants.

**Tech Stack:** Fastify + Kysely + better-sqlite3 (backend), Vitest 4 (backend and browser-mode UI tests), custom elements on `BaseComponent` (`@hema/ui`), API client `@hema/event-admin-api`, ranking package `@hema/ranking`.

**Spec:** `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` (sections 3.4, 3.6, 3.7; section 5 item 2; phase 1 plan decision 6).

## Global Constraints

- Everything in the repository is English; UI text goes through `t()` with keys in both `packages/ui/src/i18n/messages/en.ts` and `nl.ts` (`i18n.test.ts` enforces equal key sets and non-empty Dutch).
- Schema change: edit `apps/backend/src/schema.ts` and `BackendDatabase` in `apps/backend/src/db.ts`, bump `SCHEMA_VERSION` from 10 to 11, then `npm run backend:db:reset` with the backend stopped (`dev-services` skill). Ask the user before the reset (memory: approval per reset). No migrations or repair code.
- Registration status values exactly: `REGISTERED`, `CONFIRMED`, `WITHDRAWN`. Skill names managed here: `JUDGE`, `JURY` (as today in `parseParticipantSkills`).
- Refusals use `throw new HttpError(409, message, details?, { reason: "<CODE>" })`; new reason codes are part of the API and get i18n text in `KNOWN_REFUSALS` (`event-overview-view.ts`) when the UI can hit them.
- Skills are never public: no anonymous or participant-facing response contains an assessed level; self-assessed levels appear only to the person themself and to admins of an Event they take part in (and system admins).
- Phase 1 guards stay: every mutating route calls `requireTournamentWritable` / `requireEventWritable`; fought matches stay fixed.
- After code changes run `npm run dev:restart`. Use Bash, not PowerShell. Commit after each task.

## Decisions made in this plan (not in the spec; all confirmed by the user 2026-12-09)

1. *(Confirmed and amended by the user 2026-12-09.)* **What a withdrawal does to the remaining bouts** (spec 3.4 says only "marks them withdrawn"). An unfought match of the withdrawn fighter is marked with `withdrawnEntryId`; what happens next depends on when:
   - **During the pools**: the marked match is void: not fought, not counted in the standings, and counted as finished for "pool complete".
   - **After the pools, before any elimination match has started**: the fighter is left out and the bracket is **re-seeded** from the pool standings without them, so the best-ranked fighter who did not qualify comes in (with the lowest seed). No match is marked. If the bracket has not been filled yet, filling it simply skips the withdrawn fighter.
   - **During the elimination** (any round before the semi-finals are decided): the opponent wins by **walkover** (`winnerEntryId` = opponent, no scores) and the bracket advances as after a normal win.
   - **A gold finalist withdraws before the gold final**: the **bronze final is fought first and its winner takes the place** in the gold final; the bronze loser is 3rd. If the bronze final was already decided, its winner moves up at once. Without a bronze match (stage setting off) the **next in line** fights the gold final: the semi-final loser with the best pool ranking (user decision 2026-12-09).
   - **A bronze finalist withdraws before the bronze final**: the **best quarter-final loser** takes the place: of the fighters who lost in the round before the semi-finals, the one with the best pool ranking (in an elimination-only tournament: the best entry seed, then the stored draw order). If no quarter-final loser is left, the search goes one round earlier (best loser of the round of 16, then of the round of 32, …) (user decision 2026-12-09); only when no earlier loser is left at all does the other bronze finalist win by walkover.
   - A match whose two fighters both withdrew: void in a pool; in the elimination nobody advances (`winnerEntryId` NULL).
   Final places that follow from a replacement (who is 3rd, 4th) are computed in phase 5's final ranking; this phase only keeps the matches right.
2. **Withdrawal is Event-wide** (status lives on the event participant): it applies to all of the person's tournaments and volunteer assignments. Taking someone out of one tournament stays "delete the entry" (allowed while they have not fought, as today).
3. **Before anything is fought**, withdrawing removes the person's `ScheduledAssignment` rows in phases that have not started (pool places and official duties); the pool's matches regenerate through `syncStageArtifacts`. Their entries stay (so the record shows what they had registered for) but are ignored by pool assignment, elimination seeding and the go-live checklist's fighter count.
4. **A running bout blocks withdrawal** (409 `BOUT_RUNNING`): the table finishes or corrects it first.
5. **Undo a withdrawal** (WITHDRAWN → CONFIRMED) is allowed only while none of their matches carries the withdrawal mark (409 `WITHDRAWAL_APPLIED`); removed assignments are not restored.
6. Admin-added participants start as `CONFIRMED`; `REGISTERED` is reserved for self-registration (later phase). An admin can switch between the two freely.
7. `Entry.userId` stays (many joins use it); the routes keep it equal to the event participant's `userId` (test in Task 1).
8. **Self-assessed** level = the existing `Skill` row on the person. The person sets it through new `GET/PUT /api/v1/me/skills` (no person-facing screen in this phase; it comes with the event-day app or self-registration). Event and tournament admins set only the **assessed** level; they see the self-assessed level read-only. System and competition admins keep `/api/v1/skills`.
9. **Rights:** listing participants and editing preferences, volunteering and assessed skills: an Event admin, or a tournament admin of a tournament the participant has an entry in. Changing the registration status (including withdrawal) and deleting a participant: Event admin only (403 otherwise).
10. The event payload (`GET /api/v1/events/:id`, used by public screens) no longer carries `user.skills`; skills come only from the participants route. `PATCH /api/v1/entries/:id/participant` is removed (its fields move to `PATCH /api/v1/event-participants/:id`).
11. The planner's auto-assign counts start at the Event's minimum officials (phase 1) instead of the hard-coded 1/1/2/1; the admin can still change them per run.
12. `packages/ui/src/components/event-view/event-view-controller.ts` is mounted by no app; it only gets the type changes needed to compile (no new behaviour).
13. *(Task 7 ruling.)* The fighter-volunteer auto-assign rule now applies per tournament the person fights in: a volunteer keeps at least one unblocked pool phase in each of their tournaments; a tournament without pool phases does not block them.
14. *(User decision 2026-12-10, after the final review.)* **A replacement in the gold or bronze final who withdraws too** is replaced by the **next in line**, by the same rule that brought them in (next bronze-final outcome / next best semi-final loser for gold; next best quarter-final or earlier loser for bronze); only when nobody is left does the opponent win by walkover. "Both withdrew" (nobody advances) is decided only by the two fighters currently in the match.

## Review Focus

1. **Anonymous visitor on a public Event** reads the event payload: no `skills`, no assessed level anywhere. Test in Task 2.
2. **Withdrawing a fighter halfway through their pool**: fought matches keep their scores, unfought ones become void, the pool standings rank the others as if those bouts never existed, and the pool still counts as complete so the bracket can fill. Test in Task 4.
3. **Withdrawal in the elimination while the opponent's next match is already planned**: the opponent advances into the next match exactly as after a normal win; and a gold finalist withdrawing **before** the bronze final is fought: the gold final waits for the bronze winner instead of giving a walkover. Tests in Task 4.
4. **A tournament admin of tournament A** tries to withdraw (status change) a participant who also fights in B: 403; editing their preferences works. Test in Task 2.
5. **Adding a fighter whose event participant is WITHDRAWN** through the tournament workspace: 409 `PARTICIPANT_WITHDRAWN`, no entry created. Test in Task 1.

---

### Task 1: EventParticipant table; entries hang under it

**Files:**
- Modify: `apps/backend/src/schema.ts` (`SCHEMA_VERSION`, new `EventParticipant` after `Tournament`'s admin table, `Entry`, `Match`, `BACKEND_TABLES`)
- Modify: `apps/backend/src/db.ts` (`EventParticipantTable`, `EntryTable` without `kind`, `MatchTable.withdrawnEntryId`; remove `EntryKind` import if unused)
- Modify: `apps/backend/src/api-types.ts` (`EntryKind` removed, `ApiEntry`)
- Modify: `apps/backend/src/server.ts` (`POST/PATCH/DELETE /api/v1/entries`, `POST /api/v1/scheduled-phases/:id/assignments` eligibility, `parseEntryKind` removed)
- Modify: `apps/backend/src/read-model.ts` (entry mapping), `apps/backend/src/live/database-mode.ts` (`loadSourceMatches`, `validateMatchEntries`), `apps/backend/src/events/event-facts.ts:125`, `apps/backend/src/tournaments/bracket-routes.ts:95`
- Modify: `apps/backend/scripts/seed-database.mjs` (one event participant per seeded person; the seed's `BOTH` entries become fighters whose participant `isVolunteer = 1`)
- Modify: every backend test that inserts `Entry` (`grep -rln 'insertInto("Entry")' apps/backend/test`: 10 files incl. `live-fixtures.ts`) via a new helper
- Test: `apps/backend/test/event-participants.test.ts` (new), `apps/backend/test/helpers.ts`

**Interfaces:**
- Produces (schema): `EventParticipant ("id" PK, "eventId" → Event CASCADE, "userId" → User CASCADE, "status" TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK IN ('REGISTERED','CONFIRMED','WITHDRAWN'), "isVolunteer" INTEGER NOT NULL DEFAULT 0, "judgeVolunteer"/"juryVolunteer"/"tableVolunteer"/"otherVolunteer" INTEGER NOT NULL DEFAULT 0, "createdAt" TEXT NOT NULL, "withdrawnAt" TEXT, "withdrawnByUserId" → User SET NULL)`, unique `("eventId","userId")`. `Entry` gains `"eventParticipantId" TEXT NOT NULL → EventParticipant CASCADE` and loses `"kind"`. `Match` gains `"withdrawnEntryId" TEXT → Entry SET NULL`.
- Produces (backend): `ensureEventParticipant(executor, eventId: string, userId: string, now: string): Promise<EventParticipantRow>` in new `apps/backend/src/events/event-participants.ts` — returns the existing row or creates one with role preferences copied from `User` and `isVolunteer = Event.allFightersAreVolunteers`.
- Produces (API): `ApiEntry = { id; tournamentId; userId; eventParticipantId: string; participantStatus: RegistrationStatus; isVolunteer: boolean; seed: number | null; user: ApiUser }`; `export type RegistrationStatus = "REGISTERED" | "CONFIRMED" | "WITHDRAWN"`.
- Produces (test helper): `insertEntry(database, { id?, tournamentId, userId, seed? }): Promise<string>` in `apps/backend/test/helpers.ts` (creates the event participant when missing).

- [ ] **Step 1: Write failing tests** in `event-participants.test.ts`:
  - `adding a fighter creates the event participant once`: POST `/api/v1/entries` for the same user in two tournaments of one Event → two entries with the same `eventParticipantId`; participant `status === "CONFIRMED"`; its preferences equal the user's `judgeVolunteer` etc.
  - `allFightersAreVolunteers makes a new participant a volunteer`: Event with the flag on → `isVolunteer === true` on the returned entry; off → `false`.
  - `entry user always matches its participant`: PATCH `/api/v1/entries/:id` with another `userId` → the entry's `eventParticipantId` points at that user's participant (created if needed) and `entry.userId === participant.userId` in the DB.
  - `refuses a fighter whose participant is withdrawn`: set the participant to `WITHDRAWN` in the DB, POST `/api/v1/entries` for another tournament → 409 reason `PARTICIPANT_WITHDRAWN`, entry count unchanged.
  - `official assignment needs an Event volunteer`: POST assignment role `JUDGE` for a fighter whose participant has `isVolunteer = 0` → 400; after setting `isVolunteer = 1` → 200; for a `WITHDRAWN` volunteer → 400.
  - `rejects kind on entries`: POST `/api/v1/entries` with `kind:"VOLUNTEER"` → 400 (volunteering is Event-level now).
- [ ] **Step 2: Run** `npm run test --workspace @hema/backend -- test/event-participants.test.ts` → FAIL.
- [ ] **Step 3: Implement** the schema, `ensureEventParticipant`, the entry routes (`POST` uses `ensureEventParticipant` inside the insert transaction), assignment eligibility (FIGHTER: an entry in this tournament whose participant is not `WITHDRAWN`; other roles: the Event's participant with `isVolunteer = 1`, not `WITHDRAWN`), and replace every `kind IN ('FIGHTER','BOTH')` filter with "participant not WITHDRAWN" (`event-facts`, `bracket-routes`) or drop it (`database-mode` validation). Switch the tests and `live-fixtures.ts` to `insertEntry`. Update the seed.
- [ ] **Step 4: Run** the new file → PASS; then `npm run test --workspace @hema/backend` (only the 4 known pre-existing failures: live-store ×2, live-bouts, display-data) and `npm run typecheck` (only the known `mock/fixtures` errors; UI type errors from `kind` are fixed in Tasks 6–7 — until then, `packages/ui` may fail typecheck: record it in the ledger).
- [ ] **Step 5: Commit** `feat(backend): event participants own entries and volunteering` (do not reset the dev database yet; Task 8 does it once).

### Task 2: Event participant routes and rights

**Files:**
- Modify: `apps/backend/src/events/event-participants.ts` (route registration `registerEventParticipantRoutes(app, database)`), `apps/backend/src/server.ts` (register; delete `PATCH /api/v1/entries/:id/participant`, `parseParticipantSkills` stays for Task 3)
- Modify: `apps/backend/src/api-types.ts`, `apps/backend/src/read-model.ts` (event payload without `user.skills`)
- Test: `apps/backend/test/event-participants.test.ts`; delete or rewrite `apps/backend/test/entry-participant.test.ts` (its behaviour moves here)

**Interfaces:**
- Consumes: `ensureEventParticipant` (Task 1); `requireEventAdmin`, `isEventAdmin` (`events/access.ts`); `requireEventWritable`.
- Produces (API):
  - `GET /api/v1/events/:id/participants` → `ApiEventParticipant[]` sorted by user name.
  - `POST /api/v1/events/:id/participants` `{ userId, isVolunteer?: boolean, tournamentIds?: string[] }` → `ApiEventParticipant`; 409 `PARTICIPANT_EXISTS` when the person is already in the Event.
  - `PATCH /api/v1/event-participants/:id` `{ status?, isVolunteer?, preferences?: Partial<Record<"JUDGE"|"JURY"|"TABLE"|"OTHER", boolean>> }` → `ApiEventParticipant` (Task 3 adds `assessedSkills`, Task 4 makes `WITHDRAWN` do the withdrawal; until Task 4, `status: "WITHDRAWN"` → 400).
  - `DELETE /api/v1/event-participants/:id` → 204, deletes entries too; 409 `ALREADY_FOUGHT` when any of their matches has started.
  - `ApiEventParticipant = { id; eventId; userId; user: { id; name; username; clubId }; status: RegistrationStatus; isVolunteer: boolean; preferences: { JUDGE: boolean; JURY: boolean; TABLE: boolean; OTHER: boolean }; entries: Array<{ id; tournamentId; seed: number | null }>; skills: ApiParticipantSkills; withdrawnAt: string | null; withdrawnBy: { id; name } | null }`; `ApiParticipantSkills` is defined in Task 3 — in this task `skills` holds only `{ JUDGE: { self: number | null }, JURY: { self: number | null } }`.
  - Rights helper: `requireParticipantEditor(executor, participant, user): Promise<{ isEventAdmin: boolean }>` — Event admin, or tournament admin of a tournament with one of the participant's entries; else 403.

- [ ] **Step 1: Write failing tests:**
  - `lists participants with entries and preferences` (Event admin): two fighters, one volunteer-only → three rows, the volunteer has `entries: []`.
  - `adds a volunteer-only participant`: POST `{userId, isVolunteer:true}` → `entries: []`, `isVolunteer: true`; again → 409 `PARTICIPANT_EXISTS`.
  - `adds a participant with tournaments`: `tournamentIds:[A,B]` → two entries; a tournament of another Event → 400.
  - `tournament admin edits preferences but not status` (Review Focus 4): admin of A, participant in A and B → PATCH `{preferences:{TABLE:true}}` 200; PATCH `{status:"REGISTERED"}` 403; a participant with no entry in A → 403 on any field.
  - `editing preferences does not change the person's default`: PATCH `{preferences:{JUDGE:false}}` → `User.judgeVolunteer` unchanged.
  - `public event payload has no skills` (Review Focus 1): public PLANNED Event, a fighter with a `Skill` row → anonymous GET `/api/v1/events/:id` → JSON text contains no `"skills"` and no `"skillLevel"`.
  - `read-only Event refuses participant changes`: Event FINISHED → POST and PATCH → 409 `EVENT_READ_ONLY`.
  - `delete refuses after fighting`: participant with a started match → 409 `ALREADY_FOUGHT`; without → 204 and entries gone.
- [ ] **Step 2: Run** the file → FAIL.
- [ ] **Step 3: Implement** the routes and the helper; remove `skills` from the event read-model's users and the `/entries/:id/participant` route.
- [ ] **Step 4: Run** the file → PASS; full backend suite (4 known failures) and backend typecheck.
- [ ] **Step 5: Commit** `feat(backend): event participant routes with per-Event preferences`.

### Task 3: Self-assessed and assessed skills with suggestions

**Files:**
- Modify: `apps/backend/src/schema.ts`, `apps/backend/src/db.ts` (new `EventSkillAssessment`)
- Modify: `apps/backend/src/events/event-participants.ts` (`assessedSkills` in PATCH, skills in `ApiEventParticipant`), `apps/backend/src/people-routes.ts` (`GET/PUT /api/v1/me/skills`), `apps/backend/src/api-types.ts`
- Test: `apps/backend/test/event-skills.test.ts` (new); `apps/backend/test/skills-access.test.ts` stays green

**Interfaces:**
- Produces (schema): `EventSkillAssessment ("id" PK, "eventParticipantId" → EventParticipant CASCADE, "skillName" TEXT NOT NULL CHECK IN ('JUDGE','JURY'), "skillLevel" INTEGER NOT NULL CHECK ("skillLevel" > 0), "assessedByUserId" → User SET NULL, "assessedAt" TEXT NOT NULL)`, unique `("eventParticipantId","skillName")`.
- Produces (API): `ApiParticipantSkills = Record<"JUDGE" | "JURY", { self: number | null; assessed: { level: number; by: { id; name } | null; at: string } | null; suggestion: { level: number; eventId: string; eventName: string; eventDate: string | null; assessedAt: string } | null }>`. PATCH body `assessedSkills?: Array<{ skillName: "JUDGE" | "JURY"; skillLevel: number | null }>` (null removes). `GET /api/v1/me/skills` → `Array<{ skillName; skillLevel }>`; `PUT /api/v1/me/skills` same shape, replaces the caller's JUDGE/JURY self-assessed rows.
- Suggestion rule: the latest assessment of the same user and skill in **another** Event, ordered by `Event.date` DESC (NULL last), then `assessedAt` DESC; `null` when this Event already has an assessment for that skill.

- [ ] **Step 1: Write failing tests:**
  - `admin assesses a skill per Event with who and when`: PATCH `assessedSkills:[{skillName:"JUDGE",skillLevel:3}]` → `skills.JUDGE.assessed.level === 3`, `by.id` = the admin, `at` = the test clock; the user's `Skill` rows unchanged.
  - `suggests the latest assessment from an earlier Event`: assessments JUDGE 2 at Event X (2026-05-01) and 4 at Event Y (2026-10-12) → in Event Z `skills.JUDGE.suggestion` = `{level:4, eventName:"Y", eventDate:"2026-10-12"}`; after assessing in Z the suggestion is `null`.
  - `person sets their own self-assessed level`: PUT `/api/v1/me/skills` `[{skillName:"JURY",skillLevel:2}]` → GET returns it; the participant row shows `JURY.self === 2`.
  - `a person never sees their assessment`: after an admin assessment, `GET /api/v1/me/skills` and `GET /api/v1/auth/me` and `GET /api/v1/me/home` contain no assessed level (search the JSON text for the assessed value's `assessedAt`).
  - `assessed levels stay inside their Event's admins`: an admin of another Event GETs their own participants → no `assessed` from this Event (only as `suggestion` when the person is also in their Event — record this as accepted: suggestions show other Events' assessments to admins of the current Event, as the spec's 3.7 suggestion requires).
  - `rejects bad levels`: `skillLevel: 0`, `"TABLE"` → 400.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the file, `skills-access.test.ts`, full backend suite, typecheck.
- [ ] **Step 5: Commit** `feat(backend): assessed skills per Event with suggestions; self-assessed via /me/skills`.

### Task 4: Withdrawal

**Files:**
- Create: `apps/backend/src/events/withdrawal.ts`
- Modify: `apps/backend/src/events/event-participants.ts` (status transitions), `packages/ranking/src/pool-standings.ts` (withdrawn matches), `apps/backend/src/tournaments/bracket-advance.ts` (walkover; bronze winner into a gold final slot), `apps/backend/src/tournaments/bracket-routes.ts` (`fillBracket` skips withdrawn fighters; re-seed reuses it), `apps/backend/src/live/database-mode.ts` (projection: withdrawn bouts), `apps/backend/src/schema.ts` + `db.ts` (`LiveBout."withdrawnSide" TEXT CHECK IN ('LEFT','RIGHT')`), the live bout mutation routes (start/score refuse)
- Test: `apps/backend/test/event-withdrawal.test.ts` (new), `packages/ranking/src/pool-standings.test.ts`

**Interfaces:**
- Consumes: `matchIdsOfEntry`, `requireMatchesNotStarted`, `syncStageArtifacts`, `advanceBracket(executor, matchId)`, `fillBracket` / `stagesHaveStarted` / `syncFinalStages` (`bracket-routes.ts`; export `fillBracket`).
- Produces: `withdrawParticipant(executor, participantId: string, byUserId: string, now: string): Promise<void>` and `undoWithdrawal(executor, participantId: string): Promise<void>` in `withdrawal.ts`. `PoolMatchInput` gains `withdrawn: boolean`; `poolMatchFinished` returns `true` for a withdrawn match; `poolStandings` skips withdrawn matches. `ApiLiveBout.withdrawnSide: "LEFT" | "RIGHT" | null`. `Match` gains `"awaitsBronzeWinner" INTEGER NOT NULL DEFAULT 0` (set on the gold final when a finalist withdrew before the bronze final was decided; `advanceBracket` on the bronze final puts its winner into the withdrawn side and clears the flag). Helper `bestLoserFrom(executor, stageId: string, bracketRound: number, exclude: string[]): Promise<string | null>` (entry id) in `withdrawal.ts`: the best-ranked loser of that main-bracket round who has not withdrawn, else of the round before it, and so on; `null` when none is left. Used for the bronze final (starting at the quarter-final round) and for the gold final without a bronze match (starting at the semi-final round). Reasons: `BOUT_RUNNING`, `WITHDRAWAL_APPLIED`, `FIGHTER_WITHDRAWN` (live start/score on a withdrawn bout).

- [ ] **Step 1: Write failing tests:**
  - pool-standings unit: `a withdrawn match counts as finished and does not count`: three fighters, A–B 5:3 fought, B–C withdrawn (C) → standings equal those of only A–B; `poolMatchFinished({...withdrawn:true})` is `true`.
  - `withdrawing before the pool starts removes pool and official places` (Event PLANNED): fighter assigned to a pool phase and as JUDGE in another phase → PATCH `{status:"WITHDRAWN"}` → both `ScheduledAssignment` rows gone, pool matches regenerated without them, entry still there, `withdrawnAt`/`withdrawnBy` set.
  - `halfway through the pool` (Review Focus 2): Event LIVE, two of the fighter's four pool matches fought → the two fought keep scores; the other two have `withdrawnEntryId` = their entry and no winner; their live bouts have `withdrawnSide`; the pool standings route ranks the rest as if those bouts did not exist; filling the bracket (`bracket-fill` path) succeeds.
  - `elimination walkover advances the opponent` (Review Focus 3): quarter-final not fought, fighter withdraws → opponent is `winnerEntryId`, no scores, the semi-final has the opponent in the right slot (same as `advanceBracket` after a win).
  - `after the pools the bracket is re-seeded`: 17 fighters, 16 to the elimination, bracket filled, nothing fought → a qualified fighter withdraws → the bracket is filled again from the standings without them; the 17th-ranked fighter is in it with seed 16; no match is marked.
  - `gold finalist withdraws before the bronze final`: semi-finals decided, bronze and gold not fought → finalist A withdraws → gold final has `awaitsBronzeWinner = 1` and no winner; deciding the bronze final (C beats D) puts C in A's slot of the gold final, flag cleared.
  - `gold finalist withdraws after the bronze final`: bronze already won by C → C moves into the gold final at once.
  - `gold finalist withdraws without a bronze match`: semi-final losers C (pool rank 2) and D (pool rank 5) → C takes the place in the gold final.
  - `bronze finalist withdraws`: quarter-final losers E (pool rank 3) and F (pool rank 7) → E replaces C in the bronze final; with every quarter-final loser withdrawn → the best round-of-16 loser replaces C; with no loser left in any round → walkover for D.
  - `both sides withdrawn in elimination`: winner stays NULL, nothing advances, no error.
  - `running bout blocks withdrawal`: live bout RUNNING → 409 `BOUT_RUNNING`, nothing changed.
  - `live scoring refuses a withdrawn bout`: start → 409 `FIGHTER_WITHDRAWN`.
  - `undo only before any mark`: withdrawn in PLANNED (no marks) → PATCH `{status:"CONFIRMED"}` 200; withdrawn with a marked match → 409 `WITHDRAWAL_APPLIED`.
- [ ] **Step 2: Run** `npm run test --workspace @hema/backend -- test/event-withdrawal.test.ts` and `npm run test --workspace @hema/ranking` → FAIL.
- [ ] **Step 3: Implement** `withdrawal.ts` (one transaction: guard running bouts → delete unstarted-phase assignments → `syncStageArtifacts` for touched stages → for each tournament pick the case of Decision 1 (pool running / bracket not started → `fillBracket` again / elimination running → walkover + `advanceBracket` / gold final → `awaitsBronzeWinner`, immediate move-up, or `bestLoserFrom` the semi-finals without a bronze match / bronze final → `bestLoserFrom` the quarter-finals) and mark unfought matches → refresh live bouts with `refreshLiveBoutForMatch` → set status/`withdrawnAt`/`withdrawnByUserId`), the ranking change, the projection column, the live guards.
- [ ] **Step 4: Run** both test commands → PASS; full backend suite (4 known failures); `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(backend): withdrawal voids pool bouts, re-seeds or walks over in the bracket, replaces finalists`.

### Task 5: API client and OpenAPI

**Files:**
- Modify: `packages/event-admin-api/src/index.ts`, its tests if any, `apps/backend/openapi.json`

**Interfaces:**
- Produces (client): `listEventParticipants(eventId): Promise<ApiEventParticipant[]>`, `addEventParticipant(eventId, body: { userId; isVolunteer?; tournamentIds? })`, `updateEventParticipant(id, body: { status?; isVolunteer?; preferences?; assessedSkills? })`, `deleteEventParticipant(id)`, `getMySkills()`, `setMySkills(skills)`; `createEntry` without `kind`; `updateEntryParticipant` removed; types `ApiEventParticipant`, `ApiParticipantSkills`, `RegistrationStatus` exported; `ApiEntry` and `ApiLiveBout` as in Tasks 1 and 4.

- [ ] **Step 1:** Make the client changes; run `npm run typecheck` and record which UI files now fail (they are fixed in Tasks 6–7).
- [ ] **Step 2:** OpenAPI: the six routes, the three schemas, the new reason codes, `kind` removed from Entry, `/entries/{id}/participant` removed. Run the backend's OpenAPI test if one exists (`grep -rl openapi apps/backend/test`).
- [ ] **Step 3: Commit** `feat(event-admin-api): event participant, skills and withdrawal client`.

### Task 6: Event participants page

**Files:**
- Create (with the `ui-component` skill): `packages/ui/src/components/event-participants-view/` (`.ts`, `.css`, `.html` if the generator makes one, `.test.ts`, `.stories.ts`)
- Modify: `packages/ui/src/routing/event-admin-router.ts` (+ test: route `event-participants` = `/events/:eventId/participants`), `apps/event-admin/src/main.ts` (render, breadcrumbs, load/save handlers), `packages/ui/src/components/event-overview-view/event-overview-view.ts` (a "Participants" link next to planning/rulesets, `KNOWN_REFUSALS` + new codes), `packages/ui/src/i18n/messages/en.ts`, `nl.ts`, `packages/ui/src/index.ts`

**Interfaces:**
- Consumes: the Task 5 client.
- Produces: `<event-participants-view>` with `set data({ event: ApiEvent; participants: ApiEventParticipant[]; canChangeStatus: boolean })` and events `participant-add` `{userId, isVolunteer, tournamentIds}`, `participant-update` `{id, changes}`, `participant-withdraw` `{id}`, `participant-delete` `{id}`; main.ts calls the client and re-sets `data`; refusals shown through `refusalMessage()`.

Page content: a table with name, club, status badge (`REGISTERED`/`CONFIRMED`/`WITHDRAWN`), tournaments, volunteer checkbox, the four role preferences, Judge and Jury skills as "self ★★ · assessed ★★★ (by, date)" with a level select for the assessed level and an **Adopt** button showing the suggestion ("Judge 3, assessed at Event X, 2026-10-12"); filter buttons All / Fighters / Volunteers / Withdrawn; an **Add participant** form (person search as in the tournament workspace's add form, tournament checkboxes, volunteer checkbox); **Withdraw** opens a confirm dialog that says what happens (Decision 1) and, for an undo, the status select. Status controls are hidden when `canChangeStatus` is false.

- [ ] **Step 1: Write failing UI tests** (browser mode, like `event-overview-view.test.ts`):
  - renders one row per participant with status badge and "Volunteer" checked for volunteers;
  - the filter Volunteers shows only `isVolunteer` rows;
  - changing the assessed Judge level dispatches `participant-update` with `{assessedSkills:[{skillName:"JUDGE",skillLevel:3}]}`;
  - **Adopt** dispatches the suggestion's level and the suggestion text shows event name and date;
  - Withdraw → dialog → confirm dispatches `participant-withdraw`; cancel dispatches nothing;
  - with `canChangeStatus: false` no withdraw or status control is rendered;
  - router test: `/events/e1/participants` parses to `{kind:"event-participants", eventId:"e1"}` and formats back.
- [ ] **Step 2: Run** `npm run test --workspace @hema/ui -- event-participants-view event-admin-router` → FAIL.
- [ ] **Step 3: Implement**; i18n keys in both catalogs.
- [ ] **Step 4: Run** the UI tests, `i18n.test.ts`, `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(event-admin): event participants page with volunteering, skills and withdrawal`.

### Task 7: Tournament workspace, planner and score-keeper follow the event participant

**Files:**
- Modify: `packages/ui/src/components/tournament-workspace-view/tournament-workspace-view.ts` (+ test): the participants tab adds and lists **fighters** only (no kind choice), shows a "Volunteer" and a "Withdrawn" badge from `ApiEntry`, drops the volunteer preference and skill fields from the edit-entry form and links to the participants page instead; the facts card counts fighters and links to the participants page for volunteers.
- Create: `packages/ui/src/components/event-planner-view/volunteer-picking.ts` (+ `.test.ts`)
- Modify: `packages/ui/src/components/event-planner-view/event-planner-view.ts` (+ test): volunteers come from `ApiEventParticipant[]` (`isVolunteer`, not `WITHDRAWN`); the volunteer list shows self and assessed level; auto-assign uses `pickVolunteer`; the auto counts start at `event.minimumOfficials`; withdrawn fighters are left out of random pool assignment.
- Modify: `apps/event-admin/src/main.ts` (planner also loads `listEventParticipants`)
- Modify: `apps/score-keeper/src/ring/ring-mode.ts` / `ring-controller.ts` (a bout with `withdrawnSide` shows "Withdrawn" and cannot be started), score-keeper i18n if it has its own catalog
- Modify: `packages/ui/src/components/event-view/event-view-controller.ts` (types only, Decision 12)

**Interfaces:**
- Produces: `pickVolunteer(candidates: readonly VolunteerCandidate[], role: "JUDGE" | "JURY" | "TABLE" | "FACILITATOR", blocked: (userId: string) => boolean): VolunteerCandidate | undefined` with `VolunteerCandidate = { userId; username; preferences: ApiEventParticipant["preferences"]; judgeLevel: number; juryLevel: number; fightsInTournamentIds: string[] }`; level = assessed ?? self ?? 0; ordering: preference for the role (+100) plus level, then username. Role → preference: JUDGE→JUDGE, JURY→JURY, TABLE→TABLE, FACILITATOR→OTHER.

- [ ] **Step 1: Write failing tests:**
  - `volunteer-picking.test.ts`: assessed level beats self level (self 4, assessed 1 vs. other self 2 → the other); preference beats level; blocked users are skipped; ties by username.
  - planner test: a participant with `isVolunteer:false` is not in the volunteer list; a `WITHDRAWN` volunteer is not; the auto-count inputs start at the Event minimums (e.g. `TABLE: 2` → input value 2).
  - tournament workspace test: the add form has no kind select; an entry with `participantStatus:"WITHDRAWN"` shows the Withdrawn badge.
  - score-keeper ring test (where ring bouts are tested today): a bout with `withdrawnSide:"LEFT"` renders "Withdrawn" and its start control is disabled.
- [ ] **Step 2: Run** the named UI and score-keeper tests → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run test --workspace @hema/ui`, the score-keeper tests, `npm run typecheck` (only the known `mock/fixtures` errors remain).
- [ ] **Step 5: Commit** `feat(event-admin): planner and tournament workspace use event participants`.

### Task 8: Seed, docs, reset and browser check

**Files:**
- Modify: `apps/backend/scripts/seed-database.mjs` (a FINISHED earlier Event with the same people and a few JUDGE/JURY assessments, so suggestions show; some self-assessed `Skill` rows; two volunteer-only participants), `apps/backend/test/seed-database.test.ts` (the seed has at least one suggestion)
- Modify: `docs/manual/topics/en/participants.md`, `event-planning.md`, `event-overview.md` (and the `nl` topics if they exist), rebuild the manual site as in phase 1 Task 8
- Modify: spec status line and section 5 item 2, this plan's **Status / next**, `docs/superpowers/agent-session-context.md`

- [ ] **Step 1:** Seed test first (fails), then the seed change (passes).
- [ ] **Step 2:** Ask the user for the dev database reset; then stop the backend, `npm run backend:db:reset`, `npm run dev:restart`.
- [ ] **Step 3: Browser check** (event-admin :5182, seeded admin): participants page lists fighters and volunteers; add a volunteer-only person; change preferences; assess a Judge level and adopt a suggestion; planner shows the volunteer with both levels and auto-assign fills the Event minimums; go live, withdraw a fighter halfway through a pool and check the pool results and the ring (score-keeper :5180) show the bouts as withdrawn; withdraw a fighter in the elimination and see the opponent advance.
- [ ] **Step 4:** Docs and status; commit `docs: event lifecycle phase 2 status and manual`.

## Status / next

Implemented 2026-12-10 (Tasks 1-7 and the seed of Task 8; commits `c322649`, `2377377`, `66ba79b`, `481a8ad`, `c884678`, `fc41b5a`, `57cd07c`, `3ef4ca9`, `b1f6b25`, `8c8c677`, `a2176fc`, `e949590`). Each task was reviewed; Tasks 4 and 7 needed one fix round each.

Built: event participants (Registered / Confirmed / Withdrawn, volunteer flag, role preferences per Event, entries = "fights in this tournament"); the Participants page `/events/:eventId/participants` (filters, add, volunteer, preferences, Judge/Jury skills with own level, assessed level and Adopt suggestion, rename, withdraw and undo, remove); withdrawal rules of Decision 1 in the backend; tournament workspace adds fighters only (badges, rename); planner with volunteers from the Event's participants, both levels, auto-assign by preference then assessed level, counts from the Event's minimums; score-keeper ring shows withdrawn bouts and skips them; privacy (levels never public, person never sees the assessed level); `GET/PUT /api/v1/me/skills` (no screen yet); OpenAPI and manual (Participants, Event planning, Events topics) updated; seed has an earlier FINISHED Event with assessments (suggestions), self-assessed skills and two volunteer-only participants.

Final-review fix pass 2026-12-11 (commits `7e70dca`, `0ec5251`, `a8d8c92`, `90ab264`): a withdrawn fighter who lands in or stays in the gold or bronze final always gets the mark and is replaced (C1); Decision 14 (a withdrawing replacement is replaced by the next in line; "both withdrew" only by the two fighters currently in the match; undo refused for anyone in a bracket whose finals carry a mark, since the mark moves to the latest withdrawn fighter); deleting a participant removes their unstarted phase places and regenerates the pools; `POST /matches/:id/complete` refuses 409 FIGHTER_WITHDRAWN for a marked match, a gold final awaiting the bronze winner, or a withdrawn fighter; a pool fought by hand before going live counts as started for the withdrawal; LIVE re-seed covered by a test. The scoped re-review approved C1, I2, I3 and I5 and found that the new complete guard also refused a final that had already received a replacement (the mark stays as a record); fixed in `c788b55` (the guard refuses only while the mark names a fighter still in the match). Backend suite 622/4 (the 4 known pre-existing failures: live-store x2, live-bouts, display-data), typecheck clean.

Tests at the last task review: UI 540/0, score-keeper 125, typecheck clean, seed test 4/4.

Done 2026-12-10/11: dev database reset (user approved) and browser check on the reset database: Participants page (counts, suggestions, Adopt), planner auto-assign from the Event's minimums with both levels, go live, withdrawal after the pools (re-seed brought in the next best fighter), withdrawal before the first elimination bout (re-seed again), a semi-final fought on the ring, then a withdrawal during the elimination (opponent walkover; bronze walkover because a 4-fighter bracket has no earlier losers), "3 of 4 matches fought" counts walkovers, the final appears on the ring. Final whole-branch review (With fixes) and its fix pass are done.

Follow-up 2026-12-11 (user request: "in the eliminations the next bracket fights should be available right away"; commits `74aed8b`, `5b863bd`): while an Event is live, a result (ring finish, correction, hand-entered), a withdrawal, a bracket fill or planning a match by hand now projects the tournament's live bouts after the change commits and tells its rings to reload (`apps/backend/src/live/live-sync.ts`); a failing projection never undoes the change and "Refresh live bouts" stays the fallback. The ring's WebSocket never joined its ring (it connected before the token was known) and the score-keeper dev server did not proxy `/ws`; both fixed. Tests: two new in `bracket-auto-placement.test.ts` (RED then GREEN), backend 624/4 known, score-keeper 125, typecheck clean; browser: changing the final's ring order in the admin updated the open ring at once.

Follow-up 2026-12-20 (user request: "when creating the event i mis the bulk import with defaults to add multiple participants"): the Participants page has a **Bulk import** button next to **Add participant**. The form takes names one per line and the same defaults as the single add form (tournaments to fight in, volunteer), emits `participant-bulk-add` with the deduplicated names and defaults, and `main.ts` creates unknown people and adds each participant sequentially, skipping `PARTICIPANT_EXISTS` so a retry after a partial failure is safe; input and defaults stay open after an error with a note that already-added people are skipped. Tests in `event-participants-view.test.ts`; manual Participants topic updated. Follow-up the same day (user request: defaults for volunteer roles and assessment): the bulk form also has the four role checkboxes (only ticked roles are sent; unticked roles keep the person's own defaults) and assessed Judge/Jury level selects (this Event's assessed level, per user decision; not the self-assessed level). `POST /api/v1/events/:id/participants` now accepts optional `preferences` and `assessedSkills` in the same transaction, so retry-by-skipping-existing stays safe; API client and OpenAPI updated; new backend test in `event-participants.test.ts`. Browser acceptance pending; the working tree also carries the user's uncommitted skill-star redesign in the same component.

Pending: the user's acceptance; manual screenshots for the new Participants page.

Open points (deferred minors, none blocking):
- A slot that can never be filled (both withdrew upstream) makes a replacement wait forever; ask the user whether the next-round fighter then gets a walkover.
- A bronze result corrected after a move-up does not update the final.
- `new Date()` instead of the app clock in `withdrawal.ts` and `bracket-advance.ts`; the "match started" logic and `loadBracket` are duplicated; the username-taken check runs before the transaction (a race gives 500 not 409).
- UI: `main.ts` `listUsers`/`listClubs` `.catch(() => [])` can turn adding an existing person into creating a duplicate; every event-admins error turns `canChangeStatus` off (only 403 should); tournament admins see the Add form but POST participants is Event-admin only; the `nl` texts say "evenement" where the catalog says "Event"; stale next-bout button when the offered bout becomes withdrawn on refresh; the planner fails entirely when `listEventParticipants` fails; the planner rename guard returns silently on missing ids; bulk import of the old 3-column format sends seed NaN without a line-level message.
- Tests missing: status select change, add with null userId, planner with a partial participant list; weak pool-results assertion.
- Withdrawn fighters cannot be renamed in the planner (rename went through a removed route; restored through `PATCH /event-participants/:id` `username`).
- The POOL "started" check counts every match of the stage on the phase's ring, so a later pool phase on the same ring counts as started once an earlier one has begun (safe: the place is kept and its unfought matches are voided).
- Deleting a participant while their pool phase has started leaves their unfought pool matches with an empty side (pre-existing).
- After the withdrawal mark moves to a later withdrawn finalist, only `EventParticipant` records the originally withdrawn finalist (phase 5 final ranking may need it).
- The assessed-level select offers 1-5 while the backend accepts any level of 1 or more.
