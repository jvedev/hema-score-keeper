# Open acceptance tests (as of 2026-11-21)

Everything that was built but has not been tested by you yet, plus the tests that were deferred to the end of the
project. Tick the boxes as you go and write down what goes wrong under **Findings** at the end of each part (what you
did, what you expected, what happened; a screenshot helps).

Suggested order: part 0, then A → F (newest work first). Part G needs HTTPS / other machines and can wait.

---

## 0. Start the dev stack

- [ ] Fresh data (optional, recommended once at the start):
  ```
  node .claude/skills/dev-services/scripts/manage.mjs stop backend
  npm run backend:db:reset
  ```
  The reset keeps a backup of the old database (`dev.db.bak-<timestamp>`).
- [ ] Start everything: `node .claude/skills/dev-services/scripts/manage.mjs start`
  (`status`, `restart <service>` and `stop` also work).

| App | URL |
|---|---|
| Event-admin | http://localhost:5182/event-admin/events |
| Score-keeper | http://localhost:5180/score-keeper/ |
| Display screens | http://localhost:5183/display/ (opened through a screen link) |
| Competition admin | http://localhost:5181/competition-admin/ |
| Participant app | http://localhost:5173/hema-score-keeper/competition/ |

**Accounts:** `admin` (system admin) and `jeroen` (competition admin, owner of the demo competitions), both with
password `zwaard`. The 8 tournament fighters have no password.

**Seed data:** Event "HEMA Championship 2026", tournament "Open Steel Longsword", arenas "Arena A (Pool 1)" and
"Arena B (Pool 2)"; pool 1 is fully fought, pool 2 has 1 of 6 matches. Competitions `Autumn Longsword Open`
(running), `Winter Sabre Cup` (archived), `Spring Rapier Challenge` (draft); none attached to the Event.

> ⚠️ Known seed issue: pool 1's matches already have results, so their live bouts **cannot be finished**. Use
> **Arena B (pool 2)** bouts for live scoring tests.

---

## A. Display screens — phase 1 (new)

Prerequisite: live scoring is switched on for the tournament (tournament → **Live results** tab) and you can open
Arena B's ring in the score-keeper (the ring link from the Live results tab).

**Screens page**
- [ ] Event overview → **Displays**: the page lists screens (empty at first) and logos.
- [ ] Add a screen: name "Ring B scoreboard", kind **Hall**, ring **Arena B (Pool 2)**. It appears with
  "Open link", the link and a QR code.
- [ ] Add a second screen: "Hall main screen", kind **Hall**, **Free (label only)**.
- [ ] Add a third screen: "OBS ring B", kind **Overlay**, ring Arena B.
- [ ] Upload a PNG (or JPEG/WebP) logo: thumbnail appears. Try an SVG and a file over 2 MB: both refused before
  sending.
- [ ] Rename a screen and move it to another ring: saved.

**Hall scoreboard (open "Ring B scoreboard" via Open link, preferably on a second monitor or a separate window)**
- [ ] Before a bout: the screen shows **on call** (the next match and the one after) and the Event banner with your
  logo. The Event-admin page shows the screen as **Connected**.
- [ ] Start a pool 2 bout in the score-keeper: the screen switches **by itself** to the score view — banner, both
  names in the ring colours, score, warnings, phase ("Pool 2 · …"), clock, on call.
- [ ] Score a few exchanges and give a warning: the screen follows within about a second.
- [ ] The clock **counts down** smoothly (no jumps every second).
- [ ] There is **one** Timeout button: the fight screen's clock button. Press **Timeout** while the clock runs: the
  clock pauses and the screen's clock shows **"Timeout" at once**, no time. Press **Continue**: the timeout ends and
  the clock runs again.
- [ ] The screen keeps the **score view** during the first 5 seconds of a timeout and only then switches to the
  TIMEOUT content. With the default rules that content is the same view, so you see no change on screen; to see the
  switch, open `http://localhost:3001/api/v1/display/<the screen's token>` in a tab and refresh: `"state"` reads
  `"RUNNING"` (with `"timeout": true`) for 5 s, then `"TIMEOUT"`.
- [ ] Press the clock button at 0:00 (time-up or sudden death): no timeout starts.
- [ ] Multi-round bout (if the ruleset has rounds): the break between rounds **counts down**.
- [ ] Let the time run out into **sudden death** (set short ring rules if needed): the screen shows **negative time
  in red** counting on (−0:07, −0:08 …).
- [ ] Finish the bout: the **result** shows for about 15 seconds, then the screen goes back to on call.
- [ ] Long fighter names (over 20 characters) get smaller / cut off with "…", never overlapping.
- [ ] Resize the window to 4:3 and 16:9: everything fits.
- [ ] Stop the backend for 10 seconds (`manage.mjs stop backend`): after 5 s the screen says "connection lost" but
  keeps the last data; after restarting the backend it recovers by itself.

**Other screens**
- [ ] "Hall main screen" (free): shows on call / banner and schedule, never a running bout.
- [ ] A screen for an arena without bouts: banner with logo + schedule.
- [ ] "OBS ring B" (overlay): transparent background, slim top bar (banner, phase, clock) and bottom score bar;
  the middle is free. Optional: add it in OBS as a Browser source (1920×1080) over a camera or image.
- [ ] Displays page → **New link** on a screen (confirm): the old link now shows "This screen link is no longer
  valid"; the new link works. **Delete** a screen: its link stops working.

**Known / open (no need to report):** the screen language follows the device's browser language; nameplate fitting is
by character count; the score-keeper sometimes left the bout screen when its tab lost focus (not investigated —
report it if you see it).

Findings:

---

## B. Competition phase 8 — bout chat, board, notifications, objections setting

Prerequisites:
- [ ] In the participant app, create two fighter accounts (e.g. `eva` and `tom`) with **Create account**.
- [ ] Competition admin (as `jeroen`) → Autumn Longsword Open → Settings → **Make an invite link**; open the link as
  eva and tom → **Join**; accept them in the admin app if asked.

**Objections setting**
- [ ] Settings → Details: **"Fighters can object to a bout"** is **off** by default. Record a competition bout in
  the score-keeper (**Competition bout**, sign in as jeroen, eva vs tom, a referee, **Start bout**, score, finish,
  approve as referee): the approval screen says the competition has no objections; the bout is **final at once** and
  eva/tom see no **Object** action. *(Only unit-tested so far.)*
- [ ] Turn the setting **on** and record another bout: the note says fighters can object for three days.

**Bout chat**
- [ ] Before any objection: no chat on the bout.
- [ ] As eva: open the bout → **Object** → reason → **Send objection**: the **Bout chat** appears with
  "eva objected: <reason>".
- [ ] Send a message with `@tom`: the mention is highlighted (framed for tom). The member buttons insert
  `@username`; Ctrl+Enter sends.
- [ ] As jeroen: admin app → **Needs you** → the objection: review and chat side by side on a wide window,
  stacked on a narrow one. Reply in the chat.
- [ ] Try **Save correction** (e.g. 5–3 → 4–4): a system line "corrected the score …" appears. On other bouts
  try **Keep the result** and **Void the bout** (reason required). Afterwards the chat is **read-only**.
- [ ] The same objection review inside Event-admin (after attaching the competition, see part D).

**Board**
- [ ] Admin app → competition → **Board** tab: post one message for **Participants** and one for **Public**;
  **Pin** one → it moves to the top with "Pinned". **Delete** asks for confirmation. No edit.
- [ ] The same board inside Event-admin (attached competition).
- [ ] As tom in the participant app → competition page: the board is read-only and shows both posts.

**Notifications**
- [ ] Participant app → profile: a **Notifications** panel; on localhost it says notifications work in the
  installed app over HTTPS. Check at phone width too. Real delivery is tested in part G.

Findings:

---

## C. Fixes after Event-admin phase 4

- [ ] Event page → **Rulesets**: section "Elimination bracket" with Seeding, Pairing, Bronze match and Separate
  final stages; saving works. (Ruleset texts are English only — known.)
- [ ] Turn **Separate final stages** on and fill the bracket (part E): "Final" and "Bronze final" stages are
  created. Turn it off and fill again: they are removed.
- [ ] Tournament → **Live results** → ring rules: enter an invalid value → refused with a message naming it.
- [ ] Event → **Planning**: title "Planning", no double header or Event selector, a **Suggest a schedule**
  button.
- [ ] Live bouts follow the bracket: with live scoring on and bracket matches planned on a ring, finish a
  semi-final → the final's bout shows the winner in the score-keeper without switching live scoring off and on.
- [ ] After `npm run backend:db:reset` there are exactly 3 demo competitions; restarting the backend adds none.

Findings:

---

## D. Event-admin phase 5 — competitions inside Event-admin

Sign in as `admin`; keep the competition admin app (:5181) running.
- [ ] Event page → **Add competition** → create a new one: its card appears on the Event.
- [ ] **Attach an existing competition**: lists only unattached competitions you manage (otherwise a message
  saying there are none). Attach Autumn Longsword Open.
- [ ] Open the card: breadcrumb "Events / HEMA Championship 2026 / <competition>"; participants, fighter, bout and
  settings screens work inside Event-admin; browser **Back** works.
- [ ] Open an unattached competition under the Event's URL: "This competition is not part of this event."
- [ ] Settings → Event → **Detach from event** (confirm): the card disappears; the competition and its admins
  are kept.
- [ ] Standalone admin app: an attached competition shows "Part of <Event> ›"; the chip opens it in Event-admin
  (you may have to sign in again — separate sessions, known).
- [ ] Optional: an Event admin with a plain user account can manage an attached competition (needs a third
  account).

Findings:

---

## E. Event-admin phase 4 — stages, matches, brackets

Open the tournament (`/event-admin/events/<event>/tournaments/<tournament>`).
- [ ] **Edit tournament**: change name and ruleset; the breadcrumb follows.
- [ ] **Overview**: a "Next step" line such as "7 of 12 matches fought in Pool Phase"; no technical words.
- [ ] **Stages**: a stage path (Pools → Elimination) with done / current / next, and a page per stage.
- [ ] **New stage**, edit, delete: the form checks min ≤ preferred ≤ max and keeps your input on an error.
  "Next stage: <name>" asks for confirmation; the last stage shows "Last stage".
- [ ] Stage arenas are shown with **Open Event planning**.
- [ ] Matches grouped per ring with names, scores and draws. **Plan** on an unplayed match: a pool match only
  changes order (a duplicate order is refused); a bracket match gets a time slot and ring, or **Remove from the
  schedule**.
- [ ] Pool results: **Full screen** opens them, Esc closes.
- [ ] On the Elimination stage, **Fill bracket from the pools** is refused while pool 2 is unfinished. Finish
  pool 2, fill again: a bracket tree (1 v 4, 2 v 3, pools kept apart, byes where needed); the button becomes
  **Fill bracket again** (with confirmation).
- [ ] Plan and play the semi-finals: winners go to the final, losers to the bronze match.
- [ ] With separate final stages on: plan Bronze final and Final in their own time slots in Planning.
- [ ] A new tournament starts with only Pools + Elimination.
- [ ] At phone width (375 px) the page does not scroll sideways.

Known limits: one bracket per tournament; bracket matches need a ring and time slot before they go live.

Findings:

---

## F. Participant management (never browser-tested)

Tournament → **Participants** tab, as `jeroen` or `admin`.
- [ ] **Add participant**, with and without "Also register as volunteer".
- [ ] **Bulk import** (one name per line): existing entries are skipped; your input survives switching tabs.
- [ ] **Edit**: username, the volunteer options, judge/jury stars (also clear one); a duplicate username is
  refused and nothing changes.
- [ ] Move an entry to another tournament (create a second tournament first): refused when the person is already
  there or has matches / official roles in the old one.
- [ ] **Delete** asks "Remove {name} from this tournament?".
- [ ] **Officials** tab: add and remove an official. **Access** tab: add an admin.

Findings:

---

## G. Deferred to the end of the project

**HTTPS, web push and phones** (planned in GitHub Codespaces, which gives HTTPS addresses)
- [ ] Generate push keys (`npx web-push generate-vapid-keys`) and set `WEB_PUSH_PUBLIC_KEY`,
  `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_SUBJECT` in `apps/backend/.env`.
- [ ] Install the participant app on a phone, switch on **Notifications** on the profile, then trigger each:
  bout counted, objection, chat message and @mention, sign-up accepted/declined, board post, live "on deck".
  Tapping a notification opens the right page.
- [ ] Score-keeper ring links and the display screens on phones/tablets.

**Windows package** (installs packages — run it yourself or tell me to)
- [ ] `npm run package:windows` (Node ≥ 22 and .NET 10 SDK) → `artifacts/windows/`.
- [ ] With a throwaway data folder (cmd: `set "HEMASCORE_DATA_DIR=%TEMP%\HemaScoreKeeper-desktop-check"`) start the
  launcher, run `CreateAdmin.cmd --username desktop-test --name "Desktop Test"`, sign in, and check that all
  **five** apps load (now including Display screens) with the current schema.
- [ ] LAN check from a phone (firewall: allow TCP 3001 on the private network). Note: plain HTTP on the LAN means
  no push and no installed app.

**Alwaysdata**
- [ ] Node ≥ 22; `npm ci && npm run build:deployment && npm prune --omit=dev`; start command
  `npm run start --workspace @hema/backend`; set `APP_DATA_DIR`, `DATABASE_URL=file:./dev.db`, `AUTH_SECRET`;
  `npm run create-admin --workspace @hema/backend -- --username … --name "…"`.
- [ ] Check: `better-sqlite3` installs, data survives a restart, the assigned address/port works, background work
  (push worker) is allowed; all apps open from the HTTPS root.

**Real devices**
- [ ] Event-admin, score-keeper, admin apps and display screens on a real tablet and a large monitor / TV.

Findings:

---

## H. Your own actions

- [ ] **Change the password** that was in the former `google.md`: the file is gone from the repo but the password is
  still in the git history on GitHub.
- [ ] Tell me which pushes you want (nothing has been pushed since `7b06092`).
