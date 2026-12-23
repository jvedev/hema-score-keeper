# Volunteers and Messages on the Day (Event lifecycle phase 8) Implementation Plan

> **For agentic workers:** execute task by task; keep **Status / next** at the bottom current after every task so work can stop and resume at any point.

**Goal:** Every duty is confirmed on the day, in the app or in person. The coordinator sees who said yes, who has not answered and who is missing, and gets a replacement proposed. Event admins and the coordinator send messages, also as a yes/no question. People get notified in the app over the local network, with Web Push as an extra.

**Spec:** `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` section 3.5c ("Volunteers on the day", "Messages and notifications", "Ring mode", rights table) and 5 item 8.

**Depends on:** phases 4 (day model, ETA), 6 (rings) and 7 (replace official, shifted time slots).

## Decisions

1. **One mechanism.** `EventMessage` (kind MESSAGE, QUESTION, DUTY_REQUEST or NOTICE) with an `EventMessageRecipient` per person: seen, answer YES/NO, when and by whom. A duty's confirmation is the newest duty request to the person who has the duty now; nothing is stored on the assignment. Another person on the duty therefore starts unasked, and an old request can no longer be answered.
2. **When the request goes out:** as soon as the phase before it on that arena is done; for the first phase of an arena when check-in opens. The coordinator or an Event admin can ask earlier, or again, per duty or for a whole phase. An unfilled phase in between is not done, so what follows it is asked by hand or later.
3. **In person:** the coordinator records yes or no for someone, also without having asked in the app. The app shows who recorded it. People can change their answer until the phase is done.
4. **Nothing blocks.** Without an answer nothing happens by itself. Someone who said no keeps the duty until replaced and keeps access to the ring, but no longer gets the large *Open ring* button.
5. **Replacement proposal** when somebody said no, or is not checked in while the phase starts within 15 minutes or runs (only when check-in is used at all). It is the first free volunteer: checked in, prefers the role, fewest duties, name. Free = no duty, pool or bracket match in that time slot, and has not refused this duty. Approving puts them on the duty and asks them; or records at once that they agreed. The replaced person is told unless they had refused. A refusal in the app is a notice for the coordinators (Event admins when there are none).
6. **Assigning:** the coordinator can add a volunteer to a phase (JUDGE, JURY, TABLE, FACILITATOR), for example where phase 7 made a phase without officials. Taking someone off without a replacement stays in the planner.
7. **Messages** go from Event admins and the coordinator to: everyone, all volunteers, a role (Event role or duty), an arena (officials of its unfinished phases and the fighters of its running or next phase), a tournament's fighters, or one person. At most 500 characters. The sender is left out. No replies except yes/no. The recipients are fixed when it is sent. From PLANNED until the Event is finished.
8. **Automatic notices**, only while LIVE, each once: your pool or bracket phase starts within 15 minutes; your duty starts within 15 minutes; your match is next; the start of your phase is expected 20 minutes or more later than the programme (once per phase, not when the 15-minute notice has gone out). When a time slot is shifted, everyone with a phase in that or a later slot gets one notice with the time of their first one.
9. **Texts of notices** are made by the backend in the person's language, for both the app and push, like the Competition notifications.
10. **Delivery:** the app keeps a WebSocket `/ws/me` open. It signs in with its first message, never in the address. The server only says "something changed"; the app then reads its inbox, also after reconnecting and once a minute. New messages show as a card with sound and vibration, plus a badge on the **Messages** tab. Showing it counts as seen. In ring mode no card and no sound: they come after leaving the ring.
11. **Push** uses the existing `NotificationJob`. "Your match is next" keeps its existing on-deck push, so the notice itself sends none.
12. **Screens:** inbox (`/messages`), *Volunteers* (`/events/:id/volunteers`) and *Messages* (`/events/:id/messages`) for the coordinator and Event admins, yes/no on *My duties*, "2 of 3 confirmed" on the arena cards for those who may replace.
13. Schema version 15; the dev database needs a reset with the user's permission. The browser check runs on a separate database.

## Tasks

- [x] **1. Backend:** schema 15; messages, inbox and answers; duty requests, overview, record, assign, proposal; automatic notices and requests (`day-notifier`); `/ws/me`; push; OpenAPI; tests.
- [x] **2. App:** socket, card, badge, inbox; volunteers and messages screens; my duties; arena cards; i18n en + nl; tests.
- [x] **3. Checks and docs:** suites, typecheck, browser check, manual, spec, status.

## Status / next

- 2026-12-23: plan written; all tasks done. Backend `1873554`, app in the commit after it.
- Tests: backend 745 passed, 4 failed (known before this phase: live-store x2, live-bouts "stores a double", display-data "two running bouts"); competition 275, ui 583 passed; typecheck clean.
- Browser check on a separate database (375 px): card and badge over the socket, answering on the card, in the inbox and in *My duties*, reconnecting after a backend restart, no card in ring mode until leaving it; as admin: overview, replace with agreement, add an official, compose, recipients, recording an answer, arena cards. Automatic notices, the push job and the refusal notice are covered by tests; sound, vibration and real Web Push were not checked on a phone.
- Known limits: a phase that is already running is not asked by itself; "your match is next" stays in the inbox after the match; somebody without an account is "asked" but shown as *Ask in person*.
- `dev.db` is still schema 14: the backend refuses to start on it after a rebuild until it is reset with the user's permission.
- Next: the reset, then phase 9 (screens and director panel) after the user agrees.
