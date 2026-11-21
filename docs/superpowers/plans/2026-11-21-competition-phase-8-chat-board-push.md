# Competition apps — Phase 8: bout chat, board, web push

Roadmap: phase 8 of 9 of the competition platform (spec `specs/2026-10-19-competition-admin-design.md`,
sections 4.5 bout chat, 4.7 board, 4.8 notifications, 5.4 board tab, 5.6 objection review). Phases 1–7 are done
(participant app `apps/competition`, admin app `apps/competition-admin`, now also hosted in Event-admin). Phase 9
(media consent, links, streams) follows; its "media ping" notification is left for phase 9.

## Starting point (2026-11-21)

- Bouts, objections (`POST /bouts/:id/objection`, `/objection/withdrawal`) and admin resolution
  (`POST /bouts/:id/resolution`: restore / correct / void) exist in `apps/backend/src/bouts/bout-routes.ts`.
- Web push exists for live tournaments: `LivePushSubscription` (per user and device), `LivePushJob` (tied to a live
  bout), VAPID config, `createPushSender`, a retrying worker (`apps/backend/src/live/push-notifications.ts`); the
  participant app has a service worker (`public/sw.js`) and subscribes in `src/pwa.ts`.

## Rules from the spec (decided)

- **Chat:** one private chat per bout, opened by the first objection. Members: both fighters, referee, jury, table,
  the admins of every competition the bout counts in. Only members can read it, ever. No editing or deleting. The
  app posts its own messages: objection made, objection withdrawn, restored, corrected, voided (with reason).
  @mentions address one member; everyone still sees the message. Read-only once the bout is final or voided.
- **Board:** one per competition; only admins post; each post is for *Participants* or *Public*; posts can be
  pinned; no replies. User-written text is not translated.
- **Notifications:** web push from the installed app; triggers: bout approved (objection window starts),
  objection, chat message or @mention, sign-up approved/declined, new board post (media ping: phase 9).

## Claude's calls (for the user to check)

1. Admins receive their notifications in the participant app (same account; the admin app is not an installed
   app). The admin app keeps "Needs you" as its inbox and gets the chat on the objection screen.
2. Board posts can be deleted and (un)pinned by the competition's admins; not edited (like chat, what was said
   stays as said, but a wrong post can be removed).
3. Notifications go to every device the person subscribed; one notification per event per person (a mention
   replaces the plain chat notification for the mentioned person). No per-type opt-out in this phase: allowing
   notifications in the browser is the switch.
4. "Change proposed" is not a separate step in the current backend (an admin corrects directly), so the system
   message is "corrected" with old and new score.

## Tasks

1. **Chat backend.** Table `BoutChatMessage` (bout, author or null for the app, kind USER/SYSTEM, system event,
   body, mentioned user ids, created at). Membership helper. `GET /api/v1/bouts/:id/chat` (members only, 404 for
   others), `POST /api/v1/bouts/:id/chat` (members, only while open and the bout is not final/voided; @username
   mentions resolved among members). System messages from the objection, withdrawal and resolution routes, in the
   same transaction. Tests: membership, privacy, read-only states, mentions, system messages.
2. **Chat view.** `<bout-chat>` in `packages/ui` (messages, system lines, mentions highlighted, composer, read-only
   state; en/nl). Participant app: on the bout screen for members. Admin app: beside the objection review (5.6),
   also when hosted in Event-admin.
3. **Board backend.** Table `CompetitionBoardPost` (competition, author, audience, body, pinned, created at).
   `GET /api/v1/competitions/:id/board` (public posts to anyone who may see the competition; participant posts to
   its participants and admins), `POST` / `PATCH` (pin) / `DELETE` for its admins. Tests.
4. **Board view.** `<competition-board>` (pinned first, audience label); admin app "Board" sub-tab (spec 5.4) with
   a post form; participant app competition screen shows the board.
5. **Notifications backend.** General `NotificationJob` (subscription, kind, payload, dedupe key, status, attempts,
   next attempt) sent by the existing worker and sender; the live push keeps working. Triggers: bout counted,
   objection, chat message / mention, sign-up decision, board post. Payload: title, text, URL in the participant
   app. Tests for who gets what and deduplication.
6. **Notifications in the participant app.** Subscribe from the profile (reusing `pwa.ts`), the service worker
   opens the notification's URL; en/nl texts.
7. **Verification and docs.** Backend, UI, app tests, typecheck, builds; an API journey (objection → chat →
   resolution → notifications queued); browser check of chat and board; update this plan, the spec's status and
   `agent-session-context.md`. Real push delivery on a phone stays deferred (HTTPS, end of project).

Each task: tests first, then code, verification, one commit; status recorded here.

## Status / next

2026-11-21: plan written and **approved by the user, including Claude's calls 1–4**. Build it task by task (tests first, one commit per task, status recorded here) without asking between tasks. Next: task 1 (chat backend).

- **Task 1 done (2026-11-21):** schema 4 adds `BoutChatMessage` (integer id for order, author null for the app's
  own lines, `systemEvent`, `body` = user text or the reason, `detailsJson` = side / who / old and new score,
  mentioned user ids). `src/bouts/bout-chat.ts`: members = fighters, referee, jury, table, owners / co-admins /
  parent-Event admins of every competition the bout counts in; system admins may also read (they can resolve any
  objection) but are not members. `GET/POST /api/v1/bouts/:id/chat` (404 for non-members; POST 409
  `CHAT_NOT_OPEN` before the first objection, `CHAT_READ_ONLY` once final/voided; max 2000 characters;
  `@username` mentions resolved among members). System lines OBJECTION (reason), OBJECTION_WITHDRAWN, RESTORED,
  CORRECTED (from/to score), VOIDED (reason; a referee void only once the chat is open) in the same transaction.
  Note: table officials don't see the objection reason on the bout itself, but as chat members they read it in
  the chat. Verified: `test/bout-chat.test.ts` (15), backend suite (397) and typecheck green. Next: task 2.
- **Task 2 done (2026-11-21):** `<bout-chat>` in `packages/ui` (system lines in words, en/nl; messages with author
  and time, own messages right, `@username` of mentioned members highlighted, a mention of the reader framed in
  brass; member list whose buttons insert `@username`; composer with Ctrl/Cmd+Enter; read-only note saying why:
  not open yet / final / voided). `connectBoutChat()` is the shared glue (load, post → clear and reload, refresh
  every 15 s, stops once the element left the page). The chat API now also returns `boutStatus`. Admin app:
  objection review and chat side by side from 1000 px, stacked below (same screen when hosted in Event-admin);
  the admin bout page shows the chat once open. Participant app: the bout screen shows the chat to members once
  open (a 404 just means no chat). Verified: ui 446, competition 105, competition-admin 91 tests; typechecks; in
  the browser (fresh dev DB, test accounts `eva` / `tom`, password as the seed's): objection → mention of Jeroen
  highlighted → admin reply → correction 5–3 → 4–4 shown as a system line, in the admin app and on a phone-size
  participant screen. Open point: the seed's fighters have usernames with spaces (e.g. "Daan Bakker"), which
  `@username` can't address; real sign-ups may also contain spaces (registration doesn't restrict usernames).
  Also: the `dev-services` skill now manages the `.claude/launch.json` services in one command (`adfb2fc`).
  Next: task 3.
- **Task 3 done (2026-11-21):** schema 5 adds `CompetitionBoardPost` (audience PARTICIPANTS / PUBLIC, pinned,
  author kept as null if the account goes). `src/competitions/board-routes.ts`: `GET /competitions/:id/board`
  → `{ canPost, posts }`, pinned first then newest; public posts for anyone who may see the competition (also
  without an account), participant posts only for its ACTIVE participants and its admins (owner, co-admin,
  parent-Event admin, system admin); 404 when the competition can't be seen. `POST` (admins; max 4000
  characters, trimmed), `PATCH /board/:postId` with only `{ pinned }` (anything else 400: posts are not edited),
  `DELETE /board/:postId`; another competition's post id is 404. Verified: `test/competition-board.test.ts` (8),
  backend suite (405) and typecheck green. Next: task 4.
- **Task 4 done (2026-11-21):** `<competition-board>` in `packages/ui` (posts in the backend's order, "Pinned"
  and audience labels, text escaped with line breaks kept; with the `manage` attribute and `canPost` a post form
  — Participants (default) / Public — plus Pin/Unpin and Delete; en/nl). Admin app: "Board" sub-tab between
  Participants and Settings (`/competitions/:id/board`; hosted in Event-admin as
  `/events/:e/competitions/:c/board`), toasts, delete asks for confirmation. Participant app: the board (when it
  has posts) on the competition's landing page (`competition` / `standings` routes), read-only. Dev DB reset to
  schema 5. Verified: ui 456, competition 106, competition-admin 95 tests, typechecks; in the browser: Jeroen
  posted a participants and a public post and pinned the first (it moved to the top); fighter `tom` sees both on
  the competition page without admin buttons. Not browser-checked: the board inside the Event-admin shell (same
  screen code; route mapping is unit-tested). Next: task 5.
- **Task 5 done (2026-11-21):** schema 6 adds `NotificationJob` (subscription, kind, dedupe key unique per
  subscription, payload `{ title, body, tag, url }`, status / attempts / next attempt like `LivePushJob`).
  `src/notifications/notifications.ts`: `queueNotification` (one job per device of each person, in the person's
  language en/nl, body shortened to 180 characters, URLs into the participant app via
  `COMPETITION_PWA_BASE_PATH`) and the triggers: **BOUT_COUNTED** on referee approval for the fighters who didn't
  approve on the spot (dedupe `counted:<bout>:<revision>`); every chat line for all chat members except its
  author or the deciding person (dedupe `chat:<message>`): the objection line as **OBJECTION** (reason as text),
  the app's other lines as **BOUT_UPDATE**, a member's message as **CHAT_MENTION** for the people it names and
  **CHAT_MESSAGE** for the rest; **SIGNUP_APPROVED / SIGNUP_DECLINED** to the fighter; **BOARD_POST** to the
  competition's ACTIVE participants except the author (public posts too: there are no other followers).
  Bout URLs use the competition the bout was fought for. The push worker (`runPushOnce`) now also sends
  `NotificationJob`s with the same sender, retry/back-off and expired-subscription cleanup (shared `deliver` /
  `settleJob`); live on-deck jobs work as before. Verified: `test/notifications.test.ts` (11), live push tests,
  backend suite (416) and typecheck green. Next: task 6.
- **Task 6 done (2026-11-21):** `apps/competition/src/push.ts` holds the device's push logic (state, enable,
  disable, VAPID key decoding) with the browser APIs injected, and `pushSettingsPanel()`; the profile has a
  "Notifications" panel (one switch per device; allowing notifications is the only setting, as decided) and the
  live-tournament screen uses the same panel (its on-deck wording kept). One subscription per device serves both
  the competition and the live on-deck notifications; an existing subscription is reused. A browser without a
  service worker (dev, or not over HTTPS) says "Notifications work in the installed app, opened over HTTPS"
  instead of "not supported". The service worker already showed pushes and opens the notification's URL
  (unchanged). Dev DB reset to schema 6. Verified: competition tests 115 (`push.test.ts` 9), typecheck; profile
  panel seen in the browser (dev, so the no-worker state). Not verifiable locally: a real subscription and
  delivery (needs HTTPS and VAPID keys) — stays deferred to the end-of-project phone tests. Next: task 7.
- **Task 7 done (2026-11-21) — phase 8 complete.** `test/competition-phase8-journey.test.ts`: devices subscribe
  over the API, referee approval (BOUT_COUNTED), objection opens the chat, a fighter's message with a mention,
  a public board post, a correction; checks the chat lines, who got which notification, and that the worker
  sends each once. Full run: `npm test` (all workspaces green, backend 417), `npm run typecheck`,
  `npm run build` and `npm run test:database-mode:smoke` (12) pass. Browser (dev stack, schema 6): chat and
  objection review in the standalone admin app and inside the Event-admin shell (competition-1 attached to the
  seeded Event for this), board tab standalone and hosted, participant chat (desktop and phone width), board on
  the participant competition page, profile notifications panel. Spec status and decisions (4.5, 4.7, 4.8) and
  `agent-session-context.md` updated.
  **Not verified / deferred:** real push subscription and delivery on a phone (HTTPS + VAPID keys) — with the
  end-of-project phone tests. **Open points:** seed fighters have usernames with spaces, which `@username`
  can't address (registration doesn't restrict usernames); public board posts are not yet on a public website
  (there is none yet); `NotificationJob` rows are never cleaned up (like `LivePushJob`).
  **Next:** the user's browser acceptance of phase 8; then plan roadmap phase 9 (media consent, links, streams).

## Follow-up: objections as a competition setting (user request 2026-11-21)

Decided with the user: a per-competition setting "Fighters can object" (`objectionsEnabled`), **off by
default**. Off: referee approval makes the bout FINAL at once (no window, no fighter approval, no objection,
no chat). The competition the bout was fought for decides. Claude's call: copied onto the bout when recorded
(`Bout.objectionsEnabled`), so a later change only affects new bouts. Steps: domain `approveByReferee` option;
schema 7 (`Competition.objectionsEnabled`, `Bout.objectionsEnabled`, both default 0); `POST /bouts` copies it;
objection route refuses (409 `OBJECTIONS_DISABLED`); competition PATCH/detail carry it; admin Settings toggle;
tests; dev DB reset; browser check.

Status (done, 2026-11-21): domain `approveByReferee(..., objectionsAllowed)`; schema 7 (`Competition.objectionsEnabled`,
`Bout.objectionsEnabled`, default 0); `POST /bouts` copies the fought-for competition's setting; referee approval
→ FINAL when off; objection 409 `OBJECTIONS_DISABLED`; `GET /bouts/competition-options` returns
`startedIn.objectionsEnabled`; competition detail/PATCH carry it. Score-keeper approval screen: without objections
only the referee toggle and the note "the referee's approval makes the bout final". Admin Settings → Details:
checkbox "Fighters can object to a bout" with an explanation. Test helper `insertCompetition` turns objections
on by default (most bout tests use the flow); the product default is off. Verified: `test/bout-objection-setting
.test.ts` (5), domain, ui, score-keeper, admin, competition suites; full `npm test`, `npm run typecheck`,
`npm run build`, smoke; dev DB reset to schema 7; in the browser the toggle saves (API shows it on). Not
browser-checked: the score-keeper approval screen without objections (unit-tested). Note: the seed's competitions
now have objections off, so the demo objection flow needs the toggle turned on first.
