# Tournament Structure (Phase 0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Choose a tournament's stage structure when creating it, create all its stages at once, and move the four bracket settings from the ruleset to the ELIMINATION stage so the ruleset is about bouts only; support elimination-only brackets seeded by entry seed plus a stored draw.

**Architecture:** The four settings become columns on `Stage` (only used for ELIMINATION). `packages/ranking` gets a pure `by-entry-seed` seeding with a stored-draw helper. The backend reads bracket settings from the elimination stage instead of the ruleset; `POST /api/v1/tournaments` takes a `structure` and creates the stages; the stage routes validate and lock the settings once the stage has started. The UI loses the ruleset's bracket section and gains structure fields in the create dialog (prefilled from the Event's previous tournament) and in the stage form.

**Tech Stack:** Fastify + Kysely + better-sqlite3, Vitest 4 (node and browser mode), `@hema/ranking`, `@hema/ui` custom elements on `BaseComponent`, `@hema/event-admin-api`.

**Spec:** `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` section 3.5a (phase 0 in section 5).

## Global Constraints

- Everything in the repository is English; UI text goes through `t()` with keys in both `packages/ui/src/i18n/messages/en.ts` and `nl.ts`.
- Schema change: edit `apps/backend/src/schema.ts` and `StageTable` in `apps/backend/src/db.ts`, bump `SCHEMA_VERSION` (currently 8) by one, then `npm run backend:db:reset` with the backend stopped (`dev-services` skill). No migrations. If phase 1 lands first, bump from its version instead.
- Structure values exactly: `POOLS_ELIMINATION_FINALS`, `POOLS_ELIMINATION`, `POOLS_ONLY`, `ELIMINATION_ONLY`.
- Seeding values: `by-pool-place` (existing), `by-entry-seed` (new). Pairing values: `standard`, `standard-pools-apart` (existing).
- Creation defaults (spec 3.5a): structure `POOLS_ELIMINATION_FINALS`, `eliminationParticipantCount` 16 (`null` = everyone), seeding `by-pool-place` (`by-entry-seed` for `ELIMINATION_ONLY`), pairing `standard-pools-apart` (`standard` for `ELIMINATION_ONLY`), `bronzeMatch` true, `separateFinalStages` true for `POOLS_ELIMINATION_FINALS` and `ELIMINATION_ONLY`, false for `POOLS_ELIMINATION`.
- Refusals: `throw new HttpError(409, message, undefined, { reason: "<CODE>" })`.
- Use Bash, not PowerShell. After code changes run `npm run dev:restart`. Commit after each task.

## Decisions made in this plan (not in the spec; confirm during review)

1. `by-entry-seed` always pairs with `standard` (pool-mates do not exist); the API refuses `standard-pools-apart` with it (400). `by-pool-place` is refused on an ELIMINATION stage that has no POOL stage before it (409 `NO_POOL_STAGE`).
2. The stored draw is a list of the unseeded entry ids on the ELIMINATION stage (`drawOrderJson`). It is created at the first bracket fill; a refill keeps the order, drops entries that left and appends new ones in random order.
3. Switching `separateFinalStages` off on an elimination stage deletes its FINAL and BRONZE_FINAL stages (including their scheduled phases) when nothing in them has been fought; otherwise 409 `STAGE_STARTED`. Switching `bronzeMatch` off deletes only BRONZE_FINAL under the same rule. The UI asks for confirmation when such a stage has scheduled phases.
4. A new ELIMINATION stage created without a count gets `null` (everyone), replacing today's fallback to the pool size (`resolveEliminationParticipantCount`, server.ts:2402-2417, removed).
5. Existing rulesets: the `bracket` block is dropped from `ApiRulesetDefinition` and ignored if present in stored JSON (the dev database is reset anyway; `docs/manual/demo-data.mjs` is updated).
6. Prefill "previous tournament" = the Event's tournament with the highest `order`; its structure is derived from its stages on the client.

## Review Focus

1. **Fewer fighters than the elimination count** (count 16, 11 fighters): bracket of 16 with 5 byes to seeds 1–5, no error. Test in Task 3.
2. **Elimination only, nobody seeded**: the whole bracket comes from the draw; regenerating before anything is fought gives the identical bracket. Test in Task 3.
3. **Editing the structure after the bracket has started**: changing seeding, pairing, count, bronze or separate finals → 409 `STAGE_STARTED`; the stage name and time between matches stay editable. Test in Task 2.
4. **Switching separate finals off after the final stage was scheduled**: the final stages and their scheduled phases go, after confirmation; nothing else in the planning changes. Test in Task 2 (backend) and Task 5 (confirmation).
5. **An Event's first tournament** (nothing to prefill from): the dialog shows the spec defaults. Test in Task 5.

---

### Task 1: Ranking package — settings validation and entry-seed seeding

**Files:**
- Modify: `packages/ranking/src/bracket.ts` (`BracketSettings` :123-128, `DEFAULT_BRACKET_SETTINGS` :130-135, `SEEDING_RULES` :120, `bracketSettings` :138-150)
- Test: `packages/ranking/src/bracket.test.ts`

**Interfaces:**
- Produces:
  - `export type SeedingRuleName = "by-pool-place" | "by-entry-seed"`; `export type PairingRuleName = "standard" | "standard-pools-apart"`; `BracketSettings` fields typed with these.
  - `export function validateBracketSettings(input: BracketSettings): BracketSettings` — throws `Error("Unknown seeding rule \"x\".")`, `Error("Unknown pairing rule \"x\".")`, `Error("Entry-seed brackets use standard pairing.")`. Replaces `bracketSettings(definition)` (removed).
  - `export function seedsByEntrySeed(entries: readonly { entryId: string; seed: number | null }[], drawOrder: readonly string[]): Seed[]` — seeded entries ascending by seed first, then unseeded in `drawOrder`; returns `Seed { seed: 1..n, entryId, poolNumber: 0, place: 0 }`.
  - `export function extendDraw(existing: readonly string[], unseededIds: readonly string[], random: () => number): string[]` — keeps `existing` ids still in `unseededIds` in order, appends the missing ones shuffled with `random` (Fisher–Yates).

- [ ] **Step 1: Write failing tests**: `validateBracketSettings` accepts the defaults and each combination, rejects unknown names and `by-entry-seed` + `standard-pools-apart`; `seedsByEntrySeed([{a,2},{b,null},{c,1},{d,null}], ["d","b"])` → entry order `c, a, d, b` with seeds 1–4; seeds with gaps (1, 5) still come first in ascending order; `extendDraw(["x","y"], ["y","z","w"], () => 0)` keeps `y` first and contains exactly `y, z, w`.
- [ ] **Step 2: Run** `npm run test --workspace @hema/ranking -- src/bracket.test.ts` → FAIL.
- [ ] **Step 3: Implement** in `bracket.ts`; update the tests that used `bracketSettings(definition)`.
- [ ] **Step 4: Run** → PASS; `npm run typecheck` (backend callers break until Task 2; fix them there, or keep a temporary local adapter only if typecheck must pass for this commit).
- [ ] **Step 5: Commit** `feat(ranking): entry-seed seeding with a stored draw`.

### Task 2: Bracket settings on the ELIMINATION stage

**Files:**
- Modify: `apps/backend/src/schema.ts` (`Stage` :254-265), `apps/backend/src/db.ts` (`StageTable` :147-158), `apps/backend/scripts/seed-database.mjs` (:79), `apps/backend/db-strutuur.md` (:82)
- Modify: `apps/backend/src/api-types.ts` (`ApiStage` :183-197; remove `bracket` from `ApiRulesetDefinition` :36-52), `apps/backend/src/read-model.ts` (stage mapping :632-646)
- Modify: `apps/backend/src/server.ts` (POST /api/v1/stages :1806-1855, PATCH :1857-1937, remove `resolveEliminationParticipantCount` :2402-2417)
- Modify: `apps/backend/src/tournaments/bracket-routes.ts` (`fillBracket` :39-158 reads the stage; replace `bracketSettingsFor` :160-173 and `ensureFinalStages` :200-217)
- Modify: `packages/event-admin-api/src/index.ts` (`ApiStage` :167, `ApiBracketSettings` :38-44 removed from the ruleset definition, `createStage`/`updateStage` :655-679)
- Modify: tests that set `definition.bracket` or insert full Stage rows (`bracket-fill.test.ts`, `bracket-auto-placement.test.ts`, `live-fixtures.ts`, `scheduled-matches` tests; `grep -rln "bracket\|INSERT INTO \"Stage\"\|insertInto(\"Stage\")" apps/backend/test`)
- Test: `apps/backend/test/stage-structure.test.ts` (new)

**Interfaces:**
- Consumes: `validateBracketSettings`, `SeedingRuleName`, `PairingRuleName` (Task 1).
- Produces:
  - Stage columns: `"seeding" TEXT`, `"pairing" TEXT`, `"bronzeMatch" INTEGER`, `"separateFinalStages" INTEGER`, `"drawOrderJson" TEXT` (all NULL for non-ELIMINATION stages; set for ELIMINATION).
  - `ApiStage` gains `seeding: SeedingRuleName | null; pairing: PairingRuleName | null; bronzeMatch: boolean | null; separateFinalStages: boolean | null` (draw not exposed).
  - In `bracket-routes.ts`: `export function bracketSettingsOfStage(stage: StageRow): BracketSettings` (defaults per Global Constraints when a column is NULL) and `export async function syncFinalStages(executor: DbExecutor, eliminationStageId: string): Promise<void>` — creates FINAL / BRONZE_FINAL as the stage's settings require and deletes the ones no longer required (decision 3; 409 `STAGE_STARTED` when a stage to delete has a started match).
  - Stage POST/PATCH accept `seeding`, `pairing`, `bronzeMatch`, `separateFinalStages` for ELIMINATION (400 for other types); after any change call `syncFinalStages`. A change to these four or `eliminationParticipantCount` on a stage with a started match → 409 `STAGE_STARTED` (reuse the "started" notion of `requireBracketUntouched` :176-191).

- [ ] **Step 1: Write failing tests** (`stage-structure.test.ts`): new ELIMINATION stage without fields → defaults and `eliminationParticipantCount: null`; PATCH `{pairing:"standard"}` stored; `{seeding:"by-pool-place"}` on an elimination stage without a pool stage → 409 `NO_POOL_STAGE`; `{seeding:"by-entry-seed", pairing:"standard-pools-apart"}` → 400; `{seeding:"x"}` → 400; settings on a POOL stage → 400; `separateFinalStages` true → FINAL and BRONZE_FINAL exist, then false → both gone together with a scheduled phase on FINAL (Review Focus 4); `bronzeMatch` false → only BRONZE_FINAL gone; after one fought bracket match, PATCH `{pairing:"standard"}` → 409 `STAGE_STARTED` and PATCH `{name:"Top 16"}` → 200 (Review Focus 3).
- [ ] **Step 2: Run** `npm run test --workspace @hema/backend -- test/stage-structure.test.ts` → FAIL.
- [ ] **Step 3: Implement** the schema, types, routes, `bracketSettingsOfStage`, `syncFinalStages`; `fillBracket` uses `bracketSettingsOfStage(stage)` instead of the ruleset chain.
- [ ] **Step 4: Move existing bracket tests** from `definition.bracket` to stage fields; run the full backend suite (only the 4 known pre-existing failures: live-store ×2, live-bouts, display-data) and `npm run typecheck`.
- [ ] **Step 5: Reset the dev database** and commit `feat(backend): bracket settings live on the elimination stage`.

### Task 3: Elimination-only brackets

**Files:**
- Modify: `apps/backend/src/tournaments/bracket-routes.ts` (`fillBracket` :39-66, seeds :98-117)
- Test: `apps/backend/test/bracket-fill.test.ts` (extend)

**Interfaces:**
- Consumes: `seedsByEntrySeed`, `extendDraw` (Task 1); `bracketSettingsOfStage` (Task 2).
- Produces: `fillBracket` with `seeding === "by-entry-seed"` takes the tournament's fighter entries (kind FIGHTER or BOTH), builds/extends `drawOrderJson` with `Math.random`, stores it, then `seedsByEntrySeed(...).slice(0, eliminationParticipantCount ?? all)`. No pool-stage or pools-finished checks on this path.

- [ ] **Step 1: Write failing tests**: an ELIMINATION-only tournament with 11 fighters, count 16, seeds on 3 of them → 16-bracket, the 3 seeded entries get seeds 1–3 and byes go to seeds 1–5 (Review Focus 1); nobody seeded → refill before any bout gives identical first-round pairs (Review Focus 2); after deleting one entry and adding two, a refill keeps the relative draw order of the remaining ones; fewer than 2 fighters → existing 409.
- [ ] **Step 2: Run** `npm run test --workspace @hema/backend -- test/bracket-fill.test.ts` → FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** → PASS; full backend suite.
- [ ] **Step 5: Commit** `feat(backend): elimination-only brackets from entry seeds and a stored draw`.

### Task 4: Create a tournament with a structure

**Files:**
- Modify: `apps/backend/src/server.ts` (POST /api/v1/tournaments :1342-1412; PATCH tournament :1560 no longer calls final-stage creation on ruleset change)
- Modify: `apps/backend/src/api-types.ts` (`TournamentStructure` type), `packages/event-admin-api/src/index.ts` (`createTournament` :567-572)
- Test: `apps/backend/test/tournament-structure.test.ts` (new); adjust `bracket-auto-placement.test.ts:263-315`, `tournament-admin.test.ts:28`, `event-admin-journey.test.ts`, `database-mode-journey.test.ts`, `arenas.test.ts` where they assume the old stage set

**Interfaces:**
- Consumes: Stage columns and `syncFinalStages` (Task 2).
- Produces: `export type TournamentStructure = "POOLS_ELIMINATION_FINALS" | "POOLS_ELIMINATION" | "POOLS_ONLY" | "ELIMINATION_ONLY"`; POST body `{eventId, name, rulesetId?, order?, structure?: TournamentStructure, eliminationParticipantCount?: number | null, bronzeMatch?: boolean, separateFinalStages?: boolean}`; client `createTournament(body)` with the same optional fields. `currentStageId` = the first stage (POOL, or ELIMINATION for `ELIMINATION_ONLY`).

- [ ] **Step 1: Write failing tests**: no structure → stages `[POOL, ELIMINATION(16, by-pool-place, standard-pools-apart, bronze true, separate true), BRONZE_FINAL, FINAL]` in `stageTypeOrder`; `POOLS_ELIMINATION` → `[POOL, ELIMINATION(separate false)]`; `POOLS_ONLY` → `[POOL]`; `ELIMINATION_ONLY` → `[ELIMINATION(by-entry-seed, standard), BRONZE_FINAL, FINAL]` and `currentStageId` is the elimination stage; `{structure:"POOLS_ELIMINATION", bronzeMatch:false, eliminationParticipantCount:null}` stored; `eliminationParticipantCount: 1` → 400; unknown structure → 400; everything in one transaction (a failing insert leaves no tournament).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; full backend suite; typecheck.
- [ ] **Step 5: Commit** `feat(backend): choose the tournament structure at creation`.

### Task 5: UI — create dialog, structure block, ruleset without bracket

**Files:**
- Modify: `packages/ui/src/components/event-overview-view/event-overview-view.ts` (create dialog :701-713, submit :838-851) and `apps/event-admin/src/main.ts` (:319-331 passes the new fields)
- Create: `packages/ui/src/components/event-overview-view/tournament-structure-defaults.ts`
- Modify: `packages/ui/src/components/tournament-workspace-view/tournament-workspace-view.ts` (`STAGE_FORM_FIELDS` :50, state :31, `stageFormBody` :1421-1455, `renderStageForm` :1543-1546, `renderStageSummary` :2222-2246)
- Modify: `packages/ui/src/components/ruleset-view/ruleset-view.ts` (remove `BracketDraft` :22-27, options :29-33, `renderBracketSection` :536-568, draft handling :618-622/:646/:671-675)
- Modify: `packages/ui/src/i18n/messages/en.ts`, `nl.ts`
- Test: `event-overview-view.test.ts` (:165-166 and new), `tournament-structure-defaults.test.ts` (new), `tournament-workspace-view.test.ts` (~:950-1066), `ruleset-view.test.ts` (:46-64 removed/replaced)

**Interfaces:**
- Consumes: `createTournament` body (Task 4); `ApiStage` structure fields (Task 2).
- Produces: `export interface TournamentStructureChoice { structure: TournamentStructure; eliminationParticipantCount: number | null; bronzeMatch: boolean; separateFinalStages: boolean }`, `export const DEFAULT_STRUCTURE_CHOICE: TournamentStructureChoice` (spec defaults), `export function structureChoiceFrom(previous: ApiTournament | undefined): TournamentStructureChoice` (derives the structure from the previous tournament's stages; `undefined` → defaults). The `tournament-create-requested` event detail becomes `{eventId, name, ...TournamentStructureChoice}`.
- i18n keys (en / nl): `tournament.structure` "Structure" / "Opbouw"; `tournament.structure.POOLS_ELIMINATION_FINALS` "Pools → Elimination → Finals" / "Poules → eliminatie → finales"; `…POOLS_ELIMINATION` "Pools → Elimination" / "Poules → eliminatie"; `…POOLS_ONLY` "Pools only" / "Alleen poules"; `…ELIMINATION_ONLY` "Elimination only" / "Alleen eliminatie"; `tournament.eliminationCount` "Number to the elimination" / "Aantal naar de eliminatie"; `tournament.eliminationEveryone` "Everyone" / "Iedereen"; `tournament.bronzeMatch` "Bronze match" / "Bronzen finale"; `tournament.separateFinalStages` "Finals as separate stages" / "Finales als aparte fase"; `stage.seeding.by-pool-place` "By pool result" / "Op poule-uitslag"; `stage.seeding.by-entry-seed` "By seed, others drawn" / "Op seed, rest geloot"; `stage.pairing.standard` / `stage.pairing.standard-pools-apart` (move the existing ruleset-view texts); `stage.refusal.STAGE_STARTED`, `stage.refusal.NO_POOL_STAGE`; `stage.removeFinalStagesConfirm` "This removes the final stages and their planning. Continue?" / "Hiermee verdwijnen de finalefases en hun planning. Doorgaan?".

- [ ] **Step 1: Write failing tests**: `structureChoiceFrom(undefined)` equals the spec defaults (Review Focus 5); from a tournament with `[POOL, ELIMINATION(separate false, bronze false, count 8)]` → `POOLS_ELIMINATION`, false, false, 8; the dialog shows the fields, hides the count for `POOLS_ONLY` and the finals options for `POOLS_ONLY`, and dispatches the full detail; the stage form for ELIMINATION shows seeding, pairing, bronze and separate finals, disables them when the stage has started, and asks for confirmation before switching separate finals off when a final stage has scheduled phases (Review Focus 4); a 409 `STAGE_STARTED` shows `stage.refusal.STAGE_STARTED`; the ruleset view has no bracket fields.
- [ ] **Step 2: Run** `npm run test --workspace @hema/ui -- src/components/event-overview-view src/components/tournament-workspace-view src/components/ruleset-view` → FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** → PASS; `npm run test --workspace @hema/ui`; `npm run typecheck`.
- [ ] **Step 5: Browser check**: `npm run dev:restart`; create one tournament per structure in the event admin, check the Stages tab, switch separate finals off on one, fill an elimination-only bracket twice and compare. Screenshot the create dialog.
- [ ] **Step 6: Commit** `feat(event-admin): tournament structure at creation and per stage`.

### Task 6: Documentation and status

**Files:**
- Modify: `docs/manual/demo-data.mjs` (:168 drop the ruleset `bracket` block; give demo stages the new fields), the manual topics on creating tournaments, stages and rulesets; run `node docs/manual/build.mjs`
- Modify: `apps/backend/openapi.json` (hand-maintained: `ApiStage`, ruleset definition :13504-13516, POST tournaments, stage POST/PATCH)
- Modify: `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` (phase 0 status), `docs/superpowers/agent-session-context.md` (resume point), this plan's Status / next

- [ ] **Step 1:** Update the manual and build it; open `/manual/` and check the changed pages.
- [ ] **Step 2:** Update `openapi.json`; check it is valid JSON (`node -e "JSON.parse(require('fs').readFileSync('apps/backend/openapi.json','utf8'))"`).
- [ ] **Step 3:** Update statuses and the resume point. **Step 4: Commit** `docs: tournament structure status, manual and OpenAPI`.

---

## Status / next

- 2026-12-08: plan written; user chose native (inline) execution on `master`.
- 2026-12-09: Tasks 1–4 done and committed: `77d6fc4` (ranking: entry-seed seeding, stored draw), `0f8e0bc`
  (bracket settings on the ELIMINATION stage, final stages follow them, structure locked once started; schema
  version 9), `bf62339` (elimination-only brackets), `dae559c` (structure at tournament creation). Backend suite:
  only the 4 known pre-existing failures (live-store ×2, live-bouts, display-data).
- Rulings made during execution (also in the local ledger):
  - a new ELIMINATION stage defaults to separate final stages (spec default); stages with NULL columns fall back to
    `DEFAULT_BRACKET_SETTINGS` (separate finals off);
  - an ELIMINATION stage in a tournament without pools defaults to by-entry-seed + standard;
  - the client keeps the ruleset `bracket` type until Task 5 removes the ruleset-view section;
  - `@hema/ranking` must be built (`npm run build --workspace @hema/ranking`) before backend tests see new exports.
- Open: the dev database still has schema version 8, so the backend refuses to start until
  `npm run backend:db:reset` (the user is asked first; the reset makes a backup).
- 2026-12-09: Task 5 done: `ae7cfbb` (create dialog with structure, prefilled from the Event's previous
  tournament) and `8a87e2e` (bracket settings on the stage form, locked once the bracket has results,
  confirm before removing final stages; ruleset editor without bracket settings). UI suite: only the
  pre-existing failure "asks before activating live scoring". Task 6: manual topics (tournaments, stages,
  brackets, rulesets), demo data, `openapi.json`, `db-strutuur.md`, spec and resume point updated.
- 2026-12-09: dev database reset to schema 9 (user's OK; backup `apps/backend/data/dev.db.bak-2026-12-09T07-13-17-576Z`).
  Browser check in the Event-admin (:5182) passed: the create dialog prefills from the previous tournament;
  "Pools → Elimination → Finals" with 8 gives POOL, ELIMINATION (by-pool-place, pools apart, bronze, separate),
  FINAL and BRONZE_FINAL; "Elimination only" gives ELIMINATION (by-entry-seed, standard) as the current stage plus
  the final stages; filling it with 6 fighters (2 seeded) gave the seeds the byes, put the final and bronze match in
  their own stages, and a second fill gave the identical bracket and draw; switching separate finals off asked for
  confirmation and removed both final stages. Polish from the check committed in `1d65178` (dialog labels, previous
  tournament tie-break, "Fill bracket"/"Everyone" for entry-seed brackets, checkbox layout).
- Final review (self-review of `77d6fc4~1..1d65178`): no blocking issues. Deferred minors:
  - changing a stage's type away from ELIMINATION clears its bracket columns but leaves existing FINAL /
    BRONZE_FINAL stages in place;
  - auto-created stages have no name, so the UI shows "Unnamed stage" (pre-existing behaviour; showing the
    type label as fallback would read better);
  - the seed's admin `jeroen` is not an Event admin of the seeded Event, so creating a tournament is refused
    until an EventAdmin row is added (phase 1's Event-admin rights fix covers this).
- Phase 0 is complete. Next: the user reviews the phase 1 plan
  (`plans/2026-12-08-event-lifecycle-phase-1.md`).
- 2026-12-20: two extra tournament structures added to the create dialog and backend: `POOLS_FINALS`
  (pools → bronze → gold; top four pool seeds directly into FINAL/BRONZE_FINAL) and `POOLS_SEMI_FINALS`
  (pools → semi-finals → bronze → gold; top four into SEMI_FINAL, winners to FINAL, losers to
  BRONZE_FINAL). Backend bracket fill now roots on ELIMINATION, SEMI_FINAL, or a FINAL stage without
  elimination/semi-final; withdrawal/advancement follow the root stage. UI fill buttons/labels, i18n,
  tests, spec 3.5a, OpenAPI and manual updated. Verified: backend targeted tests (36 passed), UI targeted
  tests (155 passed), backend/UI typecheck.
