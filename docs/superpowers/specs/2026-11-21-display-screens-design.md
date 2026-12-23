# Display screens: hall scoreboards, OBS overlays, overviews

Status: **approved by the user (2026-11-21)**, including Claude's marked calls; reviewed by a builder check. Brainstormed with the user in the session of 2026-11-21. **Phase 1 built and verified 2026-11-21** (`plans/2026-11-21-display-screens-phase-1.md`, Status / next); **Phase 2 built and verified 2026-12-23** as phase 9 of the event-day app (`plans/2026-12-23-event-day-app-phase-9.md`): the director panel and all-screens control are in the participant app, for the Director role and Event admins. Next: phase 3.

## 1. Intent

An Event needs screens beyond the table's scoring app:

- **in the hall**: a scoreboard per ring (banner with the Event's logo(s), names, scores, warnings, phase, remaining
  time, who is on call), a hall-wide overview (pool standings, elimination bracket, official schedule), and whatever
  the Event admin wants to show when a ring is idle;
- **on the livestream**: an OBS overlay that leaves the camera image as free as possible (thin top banner, score bar
  at the bottom), a translucent overview for timeouts and between matches, controlled by the stream director;
- **later, for the public**: a spectator site with all of these views, and in the end the livestream itself built
  into a public Event site. Whether that site is discoverable is decided later.

Why: the viewer in the hall and on the stream must always see what is happening on the ring, and an organiser must
be able to set the screens up quickly per Event, with good defaults and without technical work.

All views are built from small reusable **blocks** (the user's "atomic" view elements) so new screens and the
spectator site come together quickly.

## 2. Goals, non-goals, anti-goals

Goals
- Screens follow the state of their ring automatically; every screen works without any setup (sensible defaults).
- Layouts are composed of blocks in **fixed regions**, edited in a WYSIWYG editor that shows the real screen.
- OBS overlays use slim, translucent styles of the same blocks so most of the image stays free.
- The OBS director can take manual control; returning to the live view is **instant**.
- The Event admin can name screens and layouts, see all connected screens and change any or all of them at once.

Non-goals (this design)
- The public spectator site and the livestream embedding (later phases; they reuse the blocks).
- Discoverability / privacy of public pages (brainstorm later).
- A free-form canvas editor (option B; possible later for OBS if regions prove too limiting).
- Controlling OBS itself (scenes, sources); the overlay is a browser source the director adds once.

Anti-goals (failure even if it "works")
- A viewer misses a touch because the overlay was still showing an overview: the switch back to live must not wait
  for a poll.
- A screen that is blank or broken when nobody configured it.
- Hall screens playing live video and overloading the venue network.
- The table at the ring having to manage screens.

## 3. What exists today

- `apps/score-keeper/src/scoreboard/`: a view-only ring scoreboard at `/scoreboard/<token>` (no sign-in; the
  `LiveRing.scoreboardToken`). It polls `GET /api/v1/scoreboard/:token` every second, ticks the clock locally,
  shows "connection lost" after 5 s while keeping the last data. Data: tournament name, ring name and colours,
  current bout (`BoutDisplay` from `@hema/competition-domain`: score, warnings, round, period, remaining time, tone),
  on deck, after that, the pool's bouts. The table sets mirrored / show next / text size / theme
  (`LiveRing.scoreboard*` columns).
- Pool standings and brackets: `@hema/ranking` (`poolStandings`, `groupPools`, bracket plan) and the UI views in
  `packages/ui` (pool results, bracket view in the tournament workspace).
- Arenas belong to an Event (`Arena`); live rings link to arenas (`LiveRing.sourceArenaId`).
- There is no explicit "timeout" state: the bout clock is simply paused (`BoutPeriod` = REGULAR / BREAK /
  EXTENSION / SUDDEN_DEATH).

## 4. Approaches considered

1. **New display app + shared blocks + editor in Event-admin** (chosen by the user). `apps/display` only shows;
   blocks and region layouts in `packages/ui`, used by the display app, the editor preview and later the spectator
   site; the backend stores screens, layouts, state rules and manual overrides per Event; screens poll every second;
   instant commands as below.
2. Same, but all data pushed to screens instantly. More to build and test; one second is fine for values (user).
   Only the director's commands need instant delivery.
3. Build it into the score-keeper app. Fast to start, but mixes the table's tool with editor, director control,
   overlays and the public site. Rejected.

## 5. Design

### 5.1 Concepts

- **Block**: one view element with typed data and a set of **styles** (at least `hall` and `overlay`; overlay
  styles are slim and translucent). Blocks: Event banner (logo(s), name, colours, optional rotating sponsor logos),
  fighter nameplate (name, club, side colour), score, warnings, clock (see 5.10), phase label
  ("Pool 3 · Round 2", "Semi-final", "Bronze final"), on call (next match and the one after), pool table, bracket,
  schedule, ring status tile (who fights, who is next), result flash, **competition ratings** (the leaderboard of a
  rating Competition attached to the Event, for Events that mix tournaments and competitions), QR code (to the
  participant app / later the spectator site), live video (later phase; see 5.6).
- **View**: a named layout: blocks in fixed **regions** (top bar, left, centre, right, bottom; each layout type
  defines which regions it has), with per-block style, size, colours and visibility.
- **Collection**: a named, rotating set of views, each with a dwell time. Scoreboard-like views are never put in a
  collection.
- **Screen content**: a screen is configured with **one or more fixed views and/or rotating collections**, but it
  shows **one view at a time** (user): its state rules (5.2) and the controls (5.4) decide which of them is on
  screen. A scoreboard is never shown side by side with another view; e.g. a ring screen has the scoreboard as its
  fixed view and a collection of standings / bracket / ratings for between matches.
- **Automatic switch to the score view (must have):** on a screen tied to a ring whose content includes a
  scoreboard-like view, the moment a bout starts on that ring the score view comes up, interrupting any rotation and
  any idle-time choice of the Event admin. Only the OBS director's explicit manual override can keep something else
  on an overlay (and the director's **Live** button returns to it at once).
- **Screen**: a named display device ("Ring 1 scoreboard", "Hall main screen", "OBS ring 1"). It is either
  **tied to a ring** (follows that ring's state) or **free** (a label only, shows what the admin assigns). Each
  screen has a kind: **hall** or **overlay** (OBS; transparent background, fixed 1920×1080 canvas, no on call by
  default). Each screen has its own secret link (token) and opens without sign-in.
- **Ring = the Event's Arena.** A screen tied to a ring follows an `Arena`, not one tournament's `LiveRing`, so it
  keeps working all day while several tournaments use that arena. The backend looks at every `LiveRing` linked to
  the arena (`sourceArenaId`): the current bout is the running one (if two run at once, the most recently started);
  on call is the next pending bouts of all those rings in schedule order (time slot, then order). Idle = none of
  them has a running or pending bout. *(Claude's call.)*
- **Ring state**: running, timeout, match ended (result flash), between matches, idle (no bouts). Finals are
  recognised from the stage type (FINAL / BRONZE_FINAL / last bracket round).
- **State rules**: per screen (with defaults per screen kind), which content (fixed views and/or collections) to show in each ring state.
- **Manual override**: an admin or director puts a layout on a screen now; it wins until "back to automatic".

### 5.2 Defaults (every screen works without setup)

| Ring state | Hall screen | Overlay |
|---|---|---|
| Running | Scoreboard + on call | Top banner + bottom score bar; centre free |
| Timeout (after 5 s, see 5.7) | Scoreboard with a "Timeout" label | Translucent pool standings or bracket |
| Match ended | Result flash, then on call | Result bar |
| Between matches | On call + rotation of standings / bracket / schedule | Next match + standings |
| Idle | Event banner + schedule | Banner only |

During finals the hall scoreboard stays on screen (no rotation). A free screen defaults to the hall overview
(rotation of standings, bracket, schedule).

### 5.3 Editor (Event-admin)

- A "Displays" area per Event in Event-admin: **Screens** (list, name, ring or label, kind, link / QR to open it,
  connected or not, last seen), **Layouts** (named; built-in defaults are read-only templates to copy from), and the
  per-screen **state rules**.
- WYSIWYG: the editor renders the real blocks (same code as the display app) in a scaled preview with the Event's
  live data, or sample data when nothing is running. Pick a region → choose a block → style, size, colours,
  visibility. Preview per screen kind (hall 16:9, overlay 1920×1080 over a checkerboard / sample camera image).
- Layouts belong to an Event. A new Event starts from the built-in defaults; layouts can be copied from another
  Event the admin manages.
- Logos: uploaded per Event (banner logos, sponsor logos).

### 5.4 Control

- **Director panel** (Event-admin, works on a tablet/phone): per overlay screen, big buttons: **Live** (back to the
  live view), show/hide overview, put up a chosen layout, back to automatic.
- **Event admin**: sees all connected screens; can change the layout of one, several or **all** screens at once;
  when a ring is idle, can show any layout on its screens, **except layouts with live video** on hall screens
  (network load).
- Who may control: the Event's admins. *(Claude's call: a separate "director" role per Event without full admin
  rights may be added later if needed.)*
- The table at the ring never manages screens. The existing table settings (mirrored, text size, theme) move to the
  screen's settings in the editor once the old scoreboard is replaced. *(Claude's call.)*

### 5.5 Data flow and timing

- **Values** (scores, clock, standings): screens poll the backend every second, as today; the clock ticks locally
  between polls; "connection lost" shows after 5 s while the last data stays.
- *Changed when built (2026-12-23): a WebSocket per screen instead of server-sent events, because a browser allows
  only six open HTTP connections to a server and one computer may show more screens. It sends the complete data.*
- **Commands** (manual override, Live, show/hide): delivered **instantly** over a server-sent events stream per
  screen (no new packages; a plain streaming HTTP response from Fastify). The poll also carries the current command
  state, so a screen that missed the stream catches up within a second.
- **Instant switch**: a screen keeps the layouts it may need (its state rules and the Live layout) loaded and
  rendered with the latest values, so switching does not wait for data. The Live view's values may then lag by up
  to one poll (acceptable per user).
- Screen tokens are secret per screen and can be regenerated; a screen link only reads.

### 5.6 Live video (later)

A live video block exists in the model now but is built with the livestream phase. Layouts containing it are
refused on hall screens (the API refuses; the editor hides them). *(Claude's call: allowed on the public site
only.)*

### 5.7 Timeout

**One button, whoever asks for the timeout (user, 2026-11-21):** the score-keeper's clock button ("Timeout" /
"Continue") is the timeout. Every pause by the keeper is a timeout (it is the only way to stop the clock): pressing it
pauses the clock and starts the timeout; "Continue" ends the timeout and restarts the clock. A press on a clock at
time-up (or in the break) starts none. The next exchange and finishing the bout end a timeout too. A timeout has no set
length and screens show no timeout time, only "Timeout" (user). Stored on the live bout (`timeoutStartedAt`).

**Screens (user, 2026-11-21):** the clock shows "Timeout" **at once**; the screen switches to its TIMEOUT content only
once the timeout has lasted **longer than 5 seconds** (`TIMEOUT_SWITCH_AFTER_MS`, a default that becomes a per-screen
setting with the editor). Before that the state stays RUNNING with the current bout marked as in timeout, so short
pauses between exchanges never change the view. The backend decides this, so all screens agree.

### 5.8 Replacing the old scoreboard

`/scoreboard/<token>` keeps working unchanged until the display app covers it; then a ring's scoreboard is simply a
hall screen tied to that ring, and the old route and the `LiveRing.scoreboard*` columns are removed (nothing is in
production). The new screens never read the table's scoreboard settings: they use their own screen settings
(defaults until the editor exists). *(Claude's call.)*

### 5.9 Storage of layouts and logos

- Layouts, state rules and screens are stored as data from phase 1 on, in their final editable form; the built-in
  defaults are seeded templates. So the editor phase adds only the editing screens. *(Claude's call.)*
- Logos are files under the persistent data directory (beside the database, outside replaceable release files), with
  a row per logo in the database; PNG, JPEG or WebP, at most 2 MB each (no SVG, to keep scripts out). They are served
  without sign-in, because screens open without sign-in. *(Claude's call.)*

### 5.10 Clocks

- During a bout the clock **counts down**.
- Between rounds (bouts with several rounds) the break is shown as a **countdown** too.
- **Overtime** is shown as **negative time** counting on (−0:07), **in red** (user).
- During a timeout: no time, only "Timeout".

### 5.11 Built to grow

New blocks, data sources and screen states must be addable without changing the rest:
- a **block registry** in `packages/ui` (each block declares its name, data it needs, its styles and its editor
  options); the editor and the display app list whatever is registered;
- **data providers** in the backend per kind of data (tournament bouts, pool standings, bracket, schedule,
  competition ratings, later competition bouts and video), each feeding the screen's display data only when a block
  on the screen needs it;
- screen **states** and their rules as an open list, so e.g. "competition bout running" can be added later;
- versioned stored layouts, so a later block option does not break saved views.

Competition **bouts** on ring screens are out of scope for now (their ring is free text, no on-call order); the
provider model leaves room to add them. *(Claude's call.)*

## 6. Phasing (proposal)

1. Blocks (hall + overlay styles) and region layouts in `packages/ui`; backend screens / layouts / state rules /
   display data; `apps/display` with the hall scoreboard and the Timeout button.
2. OBS overlay, command stream, director panel, all-screens control.
3. Tournament overview, collections / rotation, competition ratings, hall wall, idle-screen choice.
4. WYSIWYG editor (could move before 3 if the user prefers editing early; storage is ready for it either way).
5. Spectator site (reuses blocks; discoverability brainstorm first).
6. Livestream embedding and the public Event site.

Each phase gets its own plan in `docs/superpowers/plans/` and is agreed before it starts.

## 7. Left to the builder

Exact block list per phase, region sets per layout type, table/column design, API shapes, the SSE implementation
details, styling within the shared admin palette and the competition fonts, test strategy (tests first, as in the
other phases).
