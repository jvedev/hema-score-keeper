# Screens and Director Panel (Event lifecycle phase 9) Implementation Plan

> **For agentic workers:** execute task by task; keep **Status / next** at the bottom current after every task so work can stop and resume at any point.

**Goal:** The director and the Event admins control the screens from the event-day app: back to live, overview on or off, another layout, back to automatic; for one screen, several or all. A screen reacts at once.

**Specs:** `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` section 3.5c ("Screens", rights table) and 5 item 9; `docs/superpowers/specs/2026-11-21-display-screens-design.md` sections 5.1, 5.2, 5.4, 5.5 (its phase 2).

**Depends on:** display screens phase 1.

## Decisions

1. **Who:** the Director role and Event admins, for all screens of the Event. Not once the Event is finished or archived. The app never shows a screen's secret link; that stays in the Event admin.
2. **A manual choice is one view on one screen** (`DisplayScreen.overrideViewId`, with when and by whom). No choice = automatic (the state rules). Deleting the view brings the screen back to automatic.
3. **Buttons on an overlay:** *Live* puts up the live bars, *Overview* puts up the overview and, pressed again, goes back to Live; *Other layout*; *Automatic*. The choice stays until somebody changes it, also through the start of a match.
4. **Hall screens** have *Overview*, *Other layout* and *Automatic*. A match on the ring always wins: while one runs nothing else can be put up, and the start of a match ends the manual choice for good. A free screen (no arena) has no such limit.
5. **One, several or all** is one request with a list of screens. Screens that cannot take the choice (a match is running, or the layout is for the other kind of screen) are skipped and named; the others change.
6. **Overview** is a new block and data provider: the standings of the pool the ring is in, or in an elimination phase the matches of the current round and the next. New default views: overview (hall and overlay) and *Next match and overview* (overlay). New overlay screens show the overview in a timeout (after 5 s) and next match + overview between matches, as the screens spec 5.2 asks. Screens that already exist keep their stored rules.
7. **Instant delivery over a WebSocket** (`/ws/display/:token`), not the server-sent events the screens spec named: a browser allows only six open HTTP connections to a server, so a computer or OBS with six screens would stop polling. The socket needs no new package. The server sends the screen's complete data, so layout and values change together. The one-second poll stays and carries the same choice, so a missed message is repaired within a second. A poll that was already under way when a message came in is ignored.
8. Deleting a screen or making a new link closes its sockets.
9. **Panel** `/events/:id/screens` refreshes every 3 seconds: per screen its kind, arena, connected or not, what the ring is doing, what it shows and whether that is automatic or chosen (by whom).
10. Out of scope (screens spec phases 3 and 4): rotation of collections, hall wall, ratings, a full bracket drawing, live video, the layout editor.
11. Schema version 16; the dev database needs a reset with the user's permission. The browser check runs on a separate database.

## Tasks

- [x] **1. Backend and domain:** schema 16; override; overview data; control routes; WebSocket; OpenAPI; tests.
- [x] **2. Display app and blocks:** overview block (hall + overlay), socket in the display client; tests.
- [x] **3. Director panel** in the event-day app; i18n en + nl; tests.
- [x] **4. Checks and docs:** suites, typecheck, browser check, manual, specs, status.

## Status / next

- 2026-12-23: plan written; all tasks done.
- Tests: backend 755 passed, 4 failed (known before this phase: live-store x2, live-bouts "stores a double", display-data "two running bouts"); competition 281, ui 584, display 14, display-domain 19, event-admin-api 3 passed; typecheck clean.
- Browser check on a separate database: panel at 375 px and 1024 px as Director; overview on a running overlay (on screen 53 ms after the press); several screens with one skipped; another layout; a hall screen giving way to a starting match; the socket coming back by itself after a backend restart. OBS itself, the elimination overview on a real screen and the timeout switch to the overview were not looked at in a browser; the last two are covered by tests of the data and of the block.
- Known limits: *Automatic* on an overlay can itself show the overview (timeout, between matches); then *Show overview* only pins it and *Live* takes it away. Overlay screens made before this phase keep their stored rules. In an elimination round of more than eight matches only the eight around the ring's match are shown.
- **The dev database still has schema 15:** it needs a reset with the user's permission before the backend on 3001 is restarted.
- Next: phase 10 (results and public) after the user agrees.
