# Display screens — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hall screen tied to an Event's arena opens from its own link and shows the live scoreboard of that ring
(banner with logos, names, scores, warnings, phase, clock, on call), switching by itself with the ring's state; the
table gets a Timeout button; an Event admin can create screens and upload logos.

**Architecture:** A new pure package `@hema/display-domain` holds the view model (versioned layouts in fixed regions,
block ids, defaults, ring states, clock face) shared by backend and frontend. The backend stores screens, views,
collections, state rules and logos per Event and answers one display-data endpoint per screen token (arena-based,
data providers per block need). `packages/ui` gets a block registry and the phase 1 blocks in `hall` and `overlay`
styles plus a region renderer; the new `apps/display` polls every second and renders what the backend says.

**Tech Stack:** TypeScript, Fastify 5 + Kysely + better-sqlite3, web components in `packages/ui`, Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-21-display-screens-design.md` (phase 1 of section 6).

## Global Constraints

- Start after competition phase 8 has landed (it changes the schema too): take its `SCHEMA_VERSION` + 1, edit the
  baseline `apps/backend/src/schema.ts` and `BackendDatabase` in `src/db.ts`, then `npm run backend:db:reset`
  (no migrations).
- No new external npm packages. The two new workspaces need one `npm install` to link them — **ask the user first**.
- Bash / Node / Python only, never PowerShell. Tests first, one commit per task, status recorded in this plan.
- Values poll every **1 second**; "connection lost" after **5 s**, last data stays on screen; clock ticks locally.
- Clocks: a bout counts **down**; the break between rounds counts **down**; overtime shows **negative time in red**
  (−0:07); a timeout shows **only "Timeout"**, no time.
- A screen shows **one view at a time**; a scoreboard is never side by side with another view.
- When a bout starts on its ring, a ring screen whose content has a scoreboard view shows the score view at once.
- Logos: PNG, JPEG or WebP, at most **2 MB**, no SVG; files under the app data dir (`APP_DATA_DIR`, see
  `apps/backend/src/app-root.ts`); served without sign-in.
- Screen links only read; tokens are secret per screen and can be regenerated.
- The old `/scoreboard/<token>` and the `LiveRing.scoreboard*` columns stay untouched in this phase.
- UI texts in `packages/ui/src/i18n/messages/en.ts` and `nl.ts`; shared admin palette (`--admin-*`) in Event-admin;
  competition fonts (Big Shoulders Display, Atkinson Hyperlegible, IBM Plex Mono) on screens.

## Review Focus

1. A screen whose arena has no live ring yet, or an Event with no tournaments: state `IDLE`, banner + schedule
   default, no error. → Task 4 test `idle when the arena has no live ring`.
2. A deleted screen or regenerated token: the display shows "This screen link is no longer valid" and keeps polling
   slowly, no crash. → Task 6 test `shows invalid link on 404`.
3. A stored view with an unknown block id or a newer layout version: the known blocks render, the unknown region
   stays empty. → Task 1 test `parseView keeps known regions of an unknown block` and Task 5 test
   `renders nothing for an unregistered block`.
4. Two bouts running at once on one arena (two tournaments): the most recently started one is current. → Task 4
   test `two running bouts: the latest started is current`.
5. A logo that is deleted while a view still names it, or an upload of the wrong type / too big: banner renders
   without it; upload answers 415 / 413. → Task 3 tests `rejects svg`, `rejects over 2 MB`, Task 4 test
   `banner skips a deleted logo`.

---

### Task 1: `@hema/display-domain` — view model, defaults, state, clock face

**Files:**
- Create: `packages/display-domain/package.json`, `tsconfig.json`, `tsconfig.build.json` (copy the pattern of
  `packages/ranking`), `src/index.ts`, `src/views.ts`, `src/defaults.ts`, `src/state.ts`, `src/clock.ts`
- Test: `packages/display-domain/src/views.test.ts`, `state.test.ts`, `clock.test.ts`
- Modify: root `package.json` workspaces if they are listed explicitly; dependency on `@hema/competition-domain`
  (for `BoutDisplay`, `SideScore`); `apps/backend/package.json` (dependency
  `@hema/display-domain` and add its build to the `build` script before `tsc`)

**Interfaces — Produces:**
```ts
export const VIEW_VERSION = 1;
export type ScreenKind = "HALL" | "OVERLAY";
export type LayoutType = "FULL" | "BARS";               // FULL: top, left, centre, right, bottom; BARS (overlay): top, bottom
export const REGIONS: Record<LayoutType, readonly RegionName[]>;
export type RegionName = "top" | "left" | "centre" | "right" | "bottom";
export type BlockId = string;                           // open list; phase 1 ids below
export const PHASE1_BLOCKS: readonly BlockId[];         // "banner","nameplate-left","nameplate-right","score","warnings","clock","phase","on-call","result","schedule"
export interface BlockPlacement { block: BlockId; style: "hall" | "overlay"; size?: "S" | "M" | "L"; options?: Record<string, unknown> }
export interface ViewLayout { version: number; type: LayoutType; regions: Partial<Record<RegionName, BlockPlacement[]>> }
export function parseView(json: unknown): ViewLayout;   // throws on structural errors; keeps unknown block ids and unknown options (forward compatible)
export function viewProblems(layout: ViewLayout, kind: ScreenKind): string[]; // e.g. region not in its type, more than one scoreboard
export function isScoreboardView(layout: ViewLayout): boolean;                // has a "score" block
export type RingState = "RUNNING" | "TIMEOUT" | "ENDED" | "BETWEEN" | "IDLE"; // open: stored as text
export type ContentRef = { type: "VIEW" | "COLLECTION"; key: string };     // key = default template key or stored id
export interface DefaultTemplates { views: Record<string, { name: string; kind: ScreenKind; layout: ViewLayout }>; collections: Record<string, { name: string; items: { view: string; seconds: number }[] }>; rules: Record<ScreenKind, Record<RingState, ContentRef>> }
export const DEFAULTS: DefaultTemplates;               // spec 5.2 table; free hall screens use rules.HALL.BETWEEN
export function contentFor(rules: Partial<Record<RingState, ContentRef>>, state: RingState, fallback: Record<RingState, ContentRef>): ContentRef;
export interface ClockFace { text: string; negative: boolean; red: boolean; label: "TIMEOUT" | null }
export function clockFace(input: { period: "REGULAR" | "BREAK" | "EXTENSION" | "SUDDEN_DEATH"; remainingSeconds: number; overtimeSeconds: number | null; timeout: boolean }): ClockFace;
```

- [ ] **Step 1: Write the failing tests**
  - `views.test.ts`: `parseView round-trips a FULL layout`; `parseView keeps known regions of an unknown block`
    (unknown block id kept as-is, version 2 accepted); `parseView throws on a missing type`;
    `viewProblems flags a region that BARS does not have`; `viewProblems flags two score blocks`;
    `isScoreboardView is true only with a score block`.
  - `state.test.ts`: `DEFAULTS has a rule for every state and both kinds`; `every default rule points to an existing
    template`; `no default collection contains a scoreboard view`; `contentFor falls back per state`.
  - `clock.test.ts`: `clockFace({period:"REGULAR",remainingSeconds:83,overtimeSeconds:null,timeout:false})` →
    `{text:"1:23",negative:false,red:false,label:null}`; break 45 s → `"0:45"`, not red; sudden death with
    `overtimeSeconds: 7` → `{text:"−0:07",negative:true,red:true}` (U+2212 minus); extension with
    `remainingSeconds: 30` → `"0:30"`, `red:true`; `timeout:true` → `{text:"",label:"TIMEOUT"}`.
- [ ] **Step 2: Run** `npm test --workspace @hema/display-domain` — expected: FAIL (module not found).
- [ ] **Step 3: Implement** the interfaces above. `DEFAULTS` follows spec 5.2: HALL — RUNNING/TIMEOUT
  `scoreboard` view (FULL: banner top, nameplates left/right, score+warnings centre, clock+phase bottom, on-call
  bottom), ENDED `result`, BETWEEN collection `between` (on-call view; phase 3 adds standings/bracket/schedule),
  IDLE `idle` (banner + schedule); OVERLAY — RUNNING `live-bars` (BARS: banner+phase+clock top, score bar bottom,
  no on call), TIMEOUT/BETWEEN `live-bars` for now (overview views arrive in phase 2–3), ENDED `result-bar`,
  IDLE `banner-only`.
- [ ] **Step 4: Ask the user** for the one `npm install` that links the new workspace, run it, then run the tests —
  expected: PASS; `npm run typecheck --workspace @hema/display-domain` clean.
- [ ] **Step 5: Commit** `feat(display-domain): view model, defaults, ring states, clock face`.

### Task 2: Timeout at the table and overtime time

**Files:**
- Modify: `apps/backend/src/schema.ts` (LiveBout `"timeoutStartedAt" TEXT`), `src/db.ts`,
  `src/live/bout-routes.ts` (new route), `src/live/bout-display.ts` (overtime seconds),
  `packages/competition-domain/src/ring-rules.ts` (`BoutDisplay.overtimeSeconds`)
- Modify: `apps/score-keeper/src/ring/live-client.ts` (`setTimeout`), `ring-controller.ts`, `ring-mode.ts`
  (button in the bout bar next to undo, `ring-mode.ts:457-481`), `ring-texts.ts` + `packages/ui` i18n
- Test: `apps/backend/test/live-timeout.test.ts`, `packages/competition-domain/src/ring-rules.test.ts`,
  `apps/score-keeper/src/ring/ring-controller.test.ts`

**Interfaces — Produces:** `POST /api/v1/live-bouts/:id/timeout` body `{ active: boolean }` (keeper only, same
checks as `/clock`) → `{ timeout: { active: boolean, startedAt: string | null } }`; starting pauses the bout clock
(`clockRunning = 0`, `clockSeconds` kept); ending clears `timeoutStartedAt` and leaves the clock paused; starting a
new bout, finishing, or the next exchange clears it. `BoutDisplay.overtimeSeconds: number | null` — seconds into
sudden death, else null (derive from the keeper's clock if it runs in sudden death, otherwise from
`periodStartedAt`; check `ring-controller.ts:503` and pin the choice in the test).

- [ ] **Step 1: Failing tests** — backend: `timeout pauses the clock`, `ending a timeout keeps the clock paused`,
  `only the keeper may call a timeout` (403), `an exchange clears the timeout`; domain:
  `overtimeSeconds counts in sudden death`, `overtimeSeconds is null in regular time`; score-keeper:
  `timeout button toggles and reports`.
- [ ] **Step 2: Run** backend, competition-domain and score-keeper tests — FAIL.
- [ ] **Step 3: Implement**; rebuild `@hema/competition-domain`; label "Timeout" / "Time-out" (nl "Time-out"),
  active state clearly highlighted.
- [ ] **Step 4: Run** the three suites and `npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat: timeout at the table; overtime seconds for screens`.

### Task 3: Backend — screens, views, collections, rules, logos

**Files:**
- Modify: `apps/backend/src/schema.ts`, `src/db.ts`, `src/server.ts` (register routes)
- Create: `apps/backend/src/displays/display-routes.ts`, `display-store.ts` (defaults seeding, validation),
  `logo-files.ts`
- Test: `apps/backend/test/display-admin.test.ts`

**Tables** (names fixed; columns the builder may extend): `DisplayScreen` (id, eventId → Event cascade, name,
kind `HALL|OVERLAY`, arenaId → Arena set null, token unique, settingsJson, lastSeenAt, createdAt);
`DisplayView` (id, eventId, templateKey nullable, name, kind, layoutJson); `DisplayCollection` (id, eventId,
templateKey nullable, name, itemsJson `[{viewId, seconds}]`); `DisplayScreenRule` (screenId cascade, state TEXT —
no CHECK, open list, contentType `VIEW|COLLECTION`, contentId; PK screenId+state); `EventLogo` (id, eventId
cascade, fileName, contentType, bytes, createdAt). Names unique per Event for screens, views and collections.

**Interfaces — Produces (all Event admin, `requireEventAdmin` from `src/events/access.ts`):**
- `GET /api/v1/events/:id/displays` → `{ screens, views, collections, logos }`; the first call for an Event
  seeds the views/collections from `DEFAULTS` (marked by `templateKey`).
- `POST /api/v1/events/:id/display-screens` `{ name, kind, arenaId | null }` → screen incl. `token` and rules
  (rules seeded from `DEFAULTS.rules[kind]`); `PATCH /api/v1/display-screens/:id` (name, arenaId, rules);
  `DELETE`; `POST /api/v1/display-screens/:id/rotate-token`.
- `POST /api/v1/events/:id/logos` raw body with `Content-Type: image/png|image/jpeg|image/webp` (register a
  buffer content-type parser with `bodyLimit` 2 MB; 413 above, 415 for any other type); `DELETE
  /api/v1/logos/:id`; public `GET /api/v1/logos/:id` (no sign-in, `Cache-Control: public, max-age=3600`).
- Views/collections editing routes come with the editor (phase 4); phase 1 only seeds and reads them.

- [ ] **Step 1: Failing tests** — `outsider gets 403 on every route`; `first read seeds the default views`;
  `create screen seeds its rules`; `screen names are unique per Event` (409); `rotate-token invalidates the old
  token`; `rejects svg` (415); `rejects over 2 MB` (413); `logo is served without sign-in`; `deleting the Event
  removes screens, views and logo files`.
- [ ] **Step 2: Run** `npm test --workspace @hema/backend -- display-admin` — FAIL.
- [ ] **Step 3: Implement**; logo files in `<app data dir>/logos/<id>`; schema version bump; `npm run
  backend:db:reset` for the dev database.
- [ ] **Step 4: Run** the backend suite, `schema.test.ts` (version) and typecheck — PASS.
- [ ] **Step 5: Commit** `feat(backend): display screens, views, collections, rules and logos`.

### Task 4: Backend — display data per screen

**Files:**
- Create: `apps/backend/src/displays/display-data.ts` (providers), `display-data-routes.ts`,
  `packages/display-domain/src/data.ts` (the `DisplayData` type below, exported from the package)
- Test: `apps/backend/test/display-data.test.ts`

**Interfaces — Produces:** `GET /api/v1/display/:token` (no sign-in; 404 `"This screen link is no longer valid."`;
updates `lastSeenAt` at most every 30 s) →
```ts
interface DisplayData {
  serverTime: string;
  screen: { id: string; name: string; kind: ScreenKind; arenaName: string | null; settings: Record<string, unknown> };
  state: RingState;
  content: { type: "VIEW"; view: { id: string; name: string; layout: ViewLayout } }
         | { type: "COLLECTION"; items: { view: { id: string; name: string; layout: ViewLayout }; seconds: number }[] };
  ready: { id: string; layout: ViewLayout }[];          // every view this screen may switch to (instant switch later)
  values: {
    event: { name: string; logos: { id: string; url: string }[] };
    ring: { leftColor: string; rightColor: string } | null;
    current: { label: string; phaseLabel: string; fighterLeft: string; fighterRight: string; display: BoutDisplay; timeout: boolean } | null;
    onCall: { label: string; fighterLeft: string; fighterRight: string }[];   // up to 2
    lastResult: { fighterLeft: string; fighterRight: string; score: SideScore } | null;
    schedule: { time: string | null; label: string; arenaName: string }[] | null;
  };
}
```
State: running bout with `timeoutStartedAt` → TIMEOUT; running → RUNNING; a bout finished in the last 15 s and
none running → ENDED; pending bouts → BETWEEN; else IDLE. Arena resolution per spec 5.1 (all `LiveRing`s with
`sourceArenaId` = screen's arena; latest `startedAt` wins; on call by time slot then order). Free screens (no
arena): state `BETWEEN` when the Event has pending bouts, else `IDLE`. A provider runs only when a block in
`ready` needs it (e.g. `schedule` only when a `schedule` block is present). `phaseLabel` from the stage and pool
(reuse `poolNamesOf` / stage names; "Semi-final", "Bronze final", "Final").

- [ ] **Step 1: Failing tests** — `idle when the arena has no live ring`; `running bout shows score, warnings and
  on call`; `two running bouts: the latest started is current`; `timeout state`; `ended for 15 s then between`;
  `rules of the screen decide the content`; `banner skips a deleted logo`; `schedule provider only runs when
  needed` (spy or query count); `unknown token gives 404`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** backend suite + typecheck — PASS.
- [ ] **Step 5: Commit** `feat(backend): display data per screen, arena based`.

### Task 5: `packages/ui` — block registry, phase 1 blocks, region view

**Files:**
- Create: `packages/ui/src/components/display-blocks/registry.ts`, `blocks.ts` (phase 1 blocks), `display-blocks.css`,
  `packages/ui/src/components/display-view/display-view.ts`, `display-view.css`
- Test: `display-blocks/registry.test.ts`, `display-view/display-view.test.ts`
- Modify: `packages/ui/src/index.ts`, i18n `en.ts` / `nl.ts`, `packages/ui/package.json` (dependency
  `@hema/display-domain`)

**Interfaces — Produces:**
```ts
export interface DisplayBlock { id: BlockId; needs: readonly string[]; styles: readonly ("hall" | "overlay")[]; render(values: DisplayValues, placement: BlockPlacement, t: Translate): string }
export function registerBlock(block: DisplayBlock): void;
export function blockFor(id: BlockId): DisplayBlock | undefined;
export type DisplayValues = DisplayData["values"];      // DisplayData from @hema/display-domain (Task 4)
// <display-view>: properties `layout: ViewLayout`, `values: DisplayValues`, `kind: ScreenKind`; re-renders only changed regions.
```
Clock block uses `clockFace` (red negative overtime, "Timeout" label); score/nameplates use ring colours and
`textColorFor` (move it from `apps/score-keeper/src/scoreboard/scoreboard-view.ts` into display-domain and import
it back). Overlay style: slim, translucent, edge-anchored; hall style: large, high contrast. Long names shrink to
fit, then ellipsis.

- [ ] **Step 1: Failing tests** — `every phase 1 block is registered with both styles`; `renders nothing for an
  unregistered block`; `clock shows negative overtime in red`; `clock shows Timeout without time`; `banner
  renders each logo url`; `long names get the fit class`; `display-view renders regions of a FULL layout in order`.
- [ ] **Step 2: Run** `npm test --workspace @hema/ui` — FAIL. **Step 3: Implement.** **Step 4: Run** ui tests,
  typecheck — PASS (screenshot tests per the package's existing pattern if `__screenshots__` is used for new views).
- [ ] **Step 5: Commit** `feat(ui): display block registry, phase 1 blocks and region view`.

### Task 6: `apps/display` — the screen app

**Files:**
- Create: `apps/display/package.json`, `index.html`, `vite.config.ts`, `tsconfig.json` (pattern of
  `apps/score-keeper`), `src/main.ts`, `src/display-client.ts`, `src/display-screen.ts`, `src/display.css`
- Modify: `deployment/apps.json` (`{ "id": "display", "base": "/display/", "directory": "display" }`),
  `apps/backend/src/server.ts` (label "Display screens" on the index page), `scripts/package-windows.mjs` (copy
  list), root `package.json` (`display:dev`, `display:build`)
- Test: `apps/display/src/display-client.test.ts`, `display-screen.test.ts`

**Interfaces — Consumes:** `GET /api/v1/display/:token` (Task 4), `<display-view>` and the block registry (Task 5).
Route: `/display/<token>`. `DisplayClient` polls every 1000 ms with a 4000 ms request timeout; `connection lost`
after 5000 ms keeps the last data; the clock ticks locally every 250 ms (as `apps/score-keeper/src/scoreboard/scoreboard.ts`).
A collection shows its first view in this phase (rotation is phase 3). Overlay screens: transparent `body`, fixed
1920×1080 canvas scaled to the window. Fonts as in Global Constraints. No controls on screen.

- [ ] **Step 1: Failing tests** — `polls every second`; `keeps last data and shows lost after 5 s`; `shows invalid
  link on 404` (then polls every 10 s); `switches to the score view when the state becomes RUNNING`; `clock ticks
  between polls`; `overlay has a transparent background`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** app tests, typecheck, `npm run build` for
  the app and the deployment route check used by the other apps — PASS.
- [ ] **Step 5: Commit** `feat(display): screen app with the hall scoreboard`.

### Task 7: Event-admin — Displays page (screens and logos)

**Files:**
- Create: `packages/ui/src/components/displays-view/` (view + css + test), client calls in
  `packages/event-admin-api/src/index.ts`
- Modify: `apps/event-admin/src/main.ts` (route `event-displays`, menu entry "Displays" in the Event's
  navigation), i18n

**Interfaces — Consumes:** Task 3 routes. Page lists screens (name, ring or label, kind, link + QR code, connected
when `lastSeenAt` < 60 s, last seen), add/rename/delete screen, choose arena or "free (label only)", regenerate
link (confirm), logo upload (type and size checked before sending) and delete. No view editing (phase 4).

- [ ] **Step 1: Failing tests** — `lists screens with connected state`; `add screen sends name, kind and arena`;
  `regenerate asks for confirmation`; `logo upload refuses svg before sending`; api client tests for each route.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** in the shared admin palette. **Step 4: Run** ui,
  event-admin-api, event-admin tests and typecheck — PASS.
- [ ] **Step 5: Commit** `feat(event-admin): Displays page for screens and logos`.

### Task 8: Verification and docs

- [ ] `npm run typecheck`, `npm test` (all workspaces), `npm run build`, `npm run test:database-mode:smoke`,
  `git diff --check`.
- [ ] Browser check with the dev stack (dev-services skill): create a screen for an arena, open its link, start a
  bout in the score-keeper → score view with names, score, warnings, clock; Timeout → "Timeout"; sudden death →
  red negative time; finish → result then on call; no bouts → banner. Screenshot as proof.
- [ ] Update this plan's Status / next, the spec's status line, `docs/superpowers/agent-session-context.md`.
- [ ] Commit `docs: display screens phase 1 verified`.

## Status / next

2026-11-21: plan written and **approved by the user**. Build it in a fresh session once competition phase 8 has landed, autonomously, one commit per task (ask before the one `npm install` that links the new workspaces; no push without asking). Next: Task 1.

**Build log (2026-11-21, session started from the phase 8 session, branch `jetbrains-ai`, nothing pushed):**

- **Task 1 done.** `packages/display-domain` (views, state, defaults, clock; exports from `src/index.ts`, consumed
  via `dist`). Choices: `parseView` drops region names it does not know, keeps unknown block ids/options, turns an
  unknown style into `hall`; `viewProblems` also refuses a `live-video` block on HALL (spec 5.6); `blocksOf`
  lists a view's block ids (used by the providers). Default between-collection holds only the `on-call` view (20 s).
  The one `npm install` (approved by the user) also linked `apps/display` (its `package.json` was created first) and
  added `@hema/display-domain` to backend and ui (ui also lists `@hema/competition-domain` now); the backend build
  builds display-domain. Verified: 18 tests, typecheck clean.
- **Task 2 done.** `LiveBout.timeoutStartedAt` (schema version **8**; the dev-database reset is done once after
  Task 3). `POST /api/v1/live-bouts/:id/timeout {active}` (ring access + keeper, 409 on a finished bout); start
  pauses the clock (`clockRunning = 0`, seconds kept), end leaves it paused; the next exchange and finishing clear
  it; `GET /live-bouts/:id` returns `timeout`. **Overtime choice (pinned in `ring-rules.test.ts`):** the keeper's
  clock stops at 0, so `BoutDisplay.overtimeSeconds` counts wall time since sudden death began
  (`periodStartedAt`); `BoutDisplayInput.breakElapsedSeconds` was renamed `periodElapsedSeconds`. Score-keeper:
  outbox op `timeout` (sent in order after the paused clock), `LiveWriter.setBoutTimeout` (named so, not
  `setTimeout`, to avoid confusion with the global), `RingController.toggleTimeout()`, `state.timeout`; restarting
  the clock or scoring ends a timeout; button "Timeout"/"End timeout" (nl "Time-out"/"Time-out beëindigen") in the
  bout bar next to Undo, amber while active. `apps/display` got a placeholder skeleton (tsconfig, vite config,
  index.html, `src/main.ts`, `test --passWithNoTests`) and its `deployment/apps.json` entry so workspace scripts
  pass until Task 6. Verified: backend 430 tests, competition-domain 96, score-keeper 122, `npm run typecheck`.
- **Task 3 done.** Tables `EventLogo`, `DisplayView`, `DisplayCollection`, `DisplayScreen`, `DisplayScreenRule`
  (schema 8; templates unique per Event by `templateKey`). `src/displays/`: `display-store.ts` (template seeding,
  rule checks: known ring states only, content of the same Event, `viewProblems` for the screen's kind),
  `logo-files.ts` (`<data dir>/logos/<id>`, signature check so a PNG/JPEG/WebP label must match the bytes → 415),
  `display-routes.ts` (all routes of the plan; screen JSON = id, name, kind, arenaId, arenaName, token, settings,
  lastSeenAt, createdAt, `rules: {STATE: {type, id}}`; logo upload takes `?fileName=`). `AppOptions.dataDir`
  (tests use a temp dir); the error handler now answers Fastify's own 413/415 instead of 500; deleting an Event
  removes its logo files. Dev database reset to schema 8 with the user's OK (backup kept); the backend only starts
  when every `deployment/apps.json` app has a build, so the display placeholder was built. Verified: 12 new tests,
  backend 442, typecheck.
- **Task 4 done.** `GET /api/v1/display/:token` (`src/displays/display-data.ts`, `display-data-routes.ts`;
  `Cache-Control: no-store`, `lastSeenAt` at most every 30 s). `DisplayData` lives in
  `packages/display-domain/src/data.ts` with two additions to the plan's shape: `current.phaseKind`
  (`POOL | BRACKET | QUARTER_FINAL | SEMI_FINAL | FINAL | BRONZE_FINAL`, so finals are translated on screen) next to
  `phaseLabel` (pool name from `poolNamesOf`, or "stage · bracket round"), and `BLOCK_NEEDS`/`needsOf` (which data
  each block reads; the backend runs a provider only when a block of a `ready` view needs it — `schedule` is the
  only separate query, spied in the test). A rule whose view/collection is gone falls back to the default for the
  state; a free screen is BETWEEN/IDLE from the whole Event and never shows a current bout. `ready` = the views of
  every state's rule (collections expanded), each once. `lastResult.score` = rounds won for multi-round bouts,
  else the score. Verified: 13 new tests, backend 455, display-domain 18.
- **Task 5 done.** `packages/ui/src/components/display-blocks/` (`registry.ts`: `registerBlock`, `blockFor`,
  `registeredBlocks`, `renderPlacement`; `blocks.ts`: the 10 phase 1 blocks, each `hall` + `overlay`;
  `display-blocks.css`) and `display-view/` (`<display-view>` with `kind`, `layout`, `values`; redraws only regions
  whose HTML changed; re-renders on a locale change). Sizes use container units (`.display` is a size container),
  so the same CSS fits any window and the 1920×1080 overlay canvas. Banner `options.logoIds` (if set) picks and
  orders logos; missing ones are skipped. Names longer than 20 characters get `fit` (smaller, then ellipsis, full name
  in `title`). `textColorFor` moved to `@hema/display-domain` (`colors.ts`); score-keeper re-exports it from
  `scoreboard-view.ts` and now depends on display-domain (added to its `package.json` and, by hand, the same line in
  `package-lock.json`; no install). i18n `display.*` (en/nl). No screenshot tests (the package does not keep
  `__screenshots__` for new views). Verified: ui 472 tests (15 new), ui typecheck, score-keeper 122.
- **Task 6 done.** `apps/display`: `display-client.ts` (polls 1 s, 4 s request timeout, lost after 5 s keeps the
  data, 404 → invalid and polls every 10 s, recovers by itself), `display-screen.ts` (pure `screenModel`,
  `tickValues`, `layoutOf`, `pageStyleFor`, `canvasScale`, `tokenFromPath`, plus the `DisplayScreen` page: ticks
  every 250 ms, sets the layout only when it changed, overlay = transparent page with a 1920×1080 canvas scaled to
  the window, wake lock), `main.ts` (language from the browser; imports `@hema/ui/i18n` and the new
  `@hema/ui/display-view` subpath only), `display.css`, `index.html` (competition fonts). The app's tests run in
  Node (no DOM imports in the tested modules). Wiring: `deployment/apps.json` (from Task 2), backend index label
  "Display screens", root scripts `display:dev` / `display:build`, `scripts/package-windows.mjs` (copies the app and
  the `display-domain` workspace), `scripts/verify-deployment-build.mjs` now expects five apps,
  `docs/competition-deploy.md` "five apps", `.claude/launch.json` `display-live` (:5183) and
  `VITE_DISPLAY_URL` for `event-admin-live`. Verified: 13 app tests, typecheck, app build, deployment route check
  (5 apps). `npm run package:windows` not run (it installs packages).
- **Task 7 done.** `<displays-view>` (`packages/ui/src/components/displays-view/`, subpath `@hema/ui/displays-view`):
  screens with ring or "Free (label only)", kind tag, connected (seen < 60 s) and last seen, Open link, link + QR
  (reuses `<invite-share>`), edit (name and ring), new link and delete (both `window.confirm`), add form (name, kind,
  ring), logos with thumbnails, upload (type and 2 MB checked before sending) and delete; refreshes every 15 s; takes
  an injectable `api` (`DisplaysApi`) and `now`. Event-admin: route `event-displays` (`/events/:id/displays`),
  "Displays" button on the Event overview (`displays-requested`), breadcrumb, `VITE_DISPLAY_URL` for the screen
  links in dev (default `<origin>/display`). `@hema/event-admin-api`: display types and 7 calls (logo upload sends
  the raw file with its own `Content-Type`); the package got a `test` script and `vitest` devDependency (lockfile
  line added by hand, no install). `@hema/api-session`: a raw body now keeps a `Content-Type` the caller gives
  (test added). Verified: ui 483 (11 new), event-admin-api 3, api-session 31, ui/event-admin/event-admin-api
  typechecks.
- **Task 8 done (phase 1 complete).** Commits on `jetbrains-ai` (not pushed): `34a8535` (task 1), `696dd0c` (2),
  `c4110ad` (3), `0338d11` (4), `1a0b574` (5), `8b3c29c` (6), `c25604c` (7), `b15ef16` (fix: two test logo files
  had been committed with task 4 — removed, the test now uses a temp folder, `/apps/backend/data/logos/` is
  git-ignored), `3ffc84e` (layout fixes from the browser check), then this docs commit.
  - Automated: `npm run typecheck` clean; `npm test` all workspaces green (backend 455, ui 483 → 485 after the
    layout fix, score-keeper 122, competition-domain 96, display-domain 19, display 13, api-session 31,
    event-admin-api 3, others unchanged); `npm run build` green; `node scripts/verify-deployment-build.mjs` 5 apps;
    `npm run test:database-mode:smoke` 12; `git diff --check` clean.
  - Browser check (dev stack: backend, `event-admin-live`, `display-live` :5183, `score-keeper-live`; seed admin;
    live scoring activated via the API, ring rules set to a 10 s bout with sudden death): created a hall screen in
    Event-admin → its link showed on call (BETWEEN); starting the bout in the score-keeper switched it to the score
    view by itself (names, score, clock, phase, on call); the new Timeout button → "Timeout" with no time, button
    amber "End timeout"; sudden death → red −0:07 counting on; a hit 3–0 and End match → result flash with on call,
    back to on call after 15 s; renamed/moved the screen in Event-admin (shown Connected); an arena without live
    ring → banner (with an uploaded PNG logo) + schedule; an SVG upload → 415; an overlay screen → transparent page
    with slim top/bottom bars on the scaled 1920×1080 canvas; hall at 4:3 and 16:9. Screenshots are in the session
    group's notes folder (not in the repo).
  - Fixed during the check (`3ffc84e`): score digits and the bottom row overflowed on 4:3; a FULL view without side
    blocks now gives the centre the full width; long names in on-call pairs no longer shrink; the overlay drops an
    empty warnings plate.
  - **Open points:** (1) the dev seed gives Pool 1's matches results already, so finishing their live bouts is
    refused ("The Event-admin match already has a result outside live scoring"); in the dev database Arena A bout 1
    therefore stays RUNNING — pre-existing seed issue, not display work. (2) In ring mode the fight screen's own
    clock-pause button is also labelled "Timeout" (toggles to "Continue") next to the new Timeout button — the user
    should decide whether to rename the pause button (e.g. "Stop"). (3) The score-keeper left the bout screen when
    its browser tab lost focus during the check (seen with several tabs in one pane; not investigated). (4) The
    nameplate `fit` rule is by character count (20); a measured fit could come with the editor. (5) The screen's
    language follows the device's browser language; a screen setting can come with the editor.
    (6) `npm run package:windows` not run (it installs packages).

- **Follow-up 2026-11-21 (user decision on the two "Timeout" buttons): one button.** The separate Timeout button in
  the bout bar is gone (also `RingController.toggleTimeout`, `BoutScreen.pauseClock`, i18n `ring.timeout*`). The fight
  screen's clock button ("Timeout" / "Continue") is the timeout: `clockToggled` reports the paused clock, then
  `timeout {active:true}`; "Continue" sends `timeout {active:false}`, then the running clock. A press on a clock at
  time-up or in the break starts no timeout (open point 2 above is resolved). Screens: `TIMEOUT_SWITCH_AFTER_MS`
  (5000, in `@hema/display-domain`, later a per-screen setting) — the backend keeps the state RUNNING with
  `current.timeout = true` until the timeout has lasted longer than 5 s, then TIMEOUT; the clock block shows
  "Timeout" at once either way. Spec 5.2/5.7 and `docs/acceptance-tests-2026-11-21.md` part A updated. Verified:
  score-keeper 123 (timeout test rewritten + "no timeout at 0:00"), backend display-data/live-timeout 21 (5 s
  boundary: RUNNING at exactly 5 s, TIMEOUT at 6 s), display-domain 19, typecheck.

**Next:** the user's browser acceptance of phase 1; then plan phase 2 (OBS overlay control: command stream,
director panel, all-screens control) per the spec, section 6.
