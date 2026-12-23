# Ring Mode in the Event-day App (Event lifecycle phase 6) Implementation Plan

> **For agentic workers:** execute task by task; keep **Status / next** at the bottom current after every task so work can stop and resume at any point.

**Goal:** Whoever scores a ring opens it from the participant app: a large "Open ring <arena>" button for people assigned to it, any ring for Event admins and head referees. Ring mode fills the screen and is only left on purpose. Old ring links keep working.

**Spec:** `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` sections 3.5b, 3.5c "Ring mode" and 5 item 6.

**Depends on:** phases 3–5 (Event-day page, day overviews).

## Decisions

1. **The code stays in `apps/score-keeper/src/ring`** and gets a hosted entry (`@hema/score-keeper/ring`), as Competition-admin has for Event-admin. The participant app loads it with a dynamic `import()` when a ring opens. No files move.
2. **One sign-in:** the hosted ring uses the participant app's `ApiSession`. When the session runs out in ring mode, ring mode's own sign-in form shows, so the table is not thrown out.
3. **Route** `<participant app>/ring/<keeper token>`. Signed out: the normal sign-in page first, then the ring.
4. **Redirect:** the score-keeper's `/ring/<token>` replaces itself with that route (`VITE_PARTICIPANT_APP_URL`, default `<origin>/hema-score-keeper/competition`). Both apps share an origin when deployed, so the device ID, claims and unsent scores (localStorage `hema-score-keeper.*`) carry over. Generated links and QR codes keep the score-keeper address. Standalone, Event and Competition modes and the scoreboard stay in the score-keeper.
5. **`GET /events/:id/rings`** lists only the rings the person may open, with the keeper token: an arena × tournament ring with a scheduled phase, while the Event is LIVE. Allowed: Event and tournament admins, head referees (their tournaments), and TABLE/JUDGE/JURY assignments. Volunteer confirmation arrives in phase 8; until then the assignment counts.
6. `requireLiveRingAccess` also lets head referees in (every phase of the ring), for the same tournaments.
7. **Lock:** full screen from the first action until leaving (where the browser supports it). While this device keeps the ring, *Leave ring*, the back button and closing the tab ask first. Nothing is lost by leaving: unsent scores stay stored and are sent when the ring is opened again.

## Tasks

- [x] **1. Backend:** head referee ring access; `GET /events/:id/rings`; OpenAPI; tests (rights per role, tournament scope, status, no token for others).
- [x] **2. Hosted ring:** shared session in `LiveClient`/`RingMode`; `ring/hosted.ts`; `ring/ring.css` split from `styles.css`; score-keeper redirect, its own ring screen removed.
- [x] **3. Participant app:** route, screen with leave guard, *Open ring* section on the Event-day page, i18n en + nl, `/ws` proxy, tests.
- [x] **4. Checks and docs:** suites, typecheck, build, browser check (assigned table, head referee, old link, scoring a bout, back button), manual, spec, status.

## Status / next

- 2026-12-23: **phase 6 complete.** All four tasks done; no schema change, no new external package.
- Suites: competition 245, score-keeper 128, UI 583 passed; backend 713 passed with the 4 failures known since before this phase (live-store ×2, live-bouts double, display-data two running bouts). Typecheck and production builds of both apps pass; the ring code is a separate chunk of the participant app.
- Browser (phone size, Petra = TABLE on Arena A): *Open ring*, takeover, scoring a hit, colour swap, refusing and accepting to leave by button, refusing by back button, redirect of an old ring link.
- Not tried: full screen, portrait lock and wake lock on a real phone; the sign-in form after an expired session; the head referee and admin list in the browser (covered by backend and markup tests).
- Fixed on the way: ring mode listened twice to the colour swap, so the server got it twice.
- Open: ring mode does not reconnect its WebSocket after a lost connection (existing behaviour): the bout list then only refreshes when the ring is opened again. Manual screenshots of ring mode still show the old address and no *Leave ring* button.
- Next: phase 7 (match control) needs its own plan and the user's agreement.
