# Event planner improvements design

Status: Implemented (2026-11-23)
Date: 2026-11-23
Owner: Event planning UI (`packages/ui/src/components/event-planner-view`) plus backend scheduled assignment support

## 1. Goal

Improve the Event planner so volunteers and fighters can be filtered, selected by time slot, sorted, and auto-assigned more intelligently, while adding a facilitator role, allowing multiple officials per scheduled phase, and preserving scroll position across re-renders.

## 2. Scope and non-goals

In scope:
- Volunteer sidebar filtering by skill/role.
- Selecting a time slot to filter available (unbooked) participants.
- Auto-assign volunteers with role/skill/preference priority and fighter-volunteer slot protection.
- Auto-assign fighters using seed/rank (snake seeding).
- Allow more than one Judge/Jury/Table assignment per scheduled phase (no fixed limit).
- Add `FACILITATOR` as a scheduled assignment role.
- Make start time editing clearer.
- Sort fighters by seed (rank), jury skill, judge skill, or name.
- Preserve scroll positions across re-renders.
- Keep break time slot stripes.

Out of scope for this phase:
- Per-tournament start times.
- Changing slot durations cascading (not requested beyond start time).
- New persistent database fields for facilitator preferences (facilitator uses `otherVolunteer`).
- Phone/tablet specific layouts.

## 3. Current behaviour summary

- `EventPlannerView` renders a grid of arenas x time slots. Stages are dragged onto cells to create scheduled phases.
- Volunteers/fighters are dragged from a sidebar onto assignment dropzones on a scheduled phase.
- Roles supported: `JUDGE`, `JURY`, `TABLE`, `FIGHTER`. Limits: JURY 4, others 1.
- `handleRandomAssignFighters` balances fighters across pool phases without considering rank.
- No auto-assign volunteers button exists.
- Start time is edited through a form in the controls bar.
- Break slots/cells already use a striped background.
- Re-render replaces the shadow DOM, losing scroll positions.

## 4. Requirements and design

### 4.1 Volunteer filtering by skills

UI:
- In Volunteers mode, add a skill/role filter dropdown above the volunteer list.
- Options: All, Judge, Jury, Table, Facilitator.
- Filtering uses the volunteer's preference flags and skill levels:
  - Judge: `judgeVolunteer` or JUDGE skill level > 0.
  - Jury: `juryVolunteer` or JURY skill level > 0.
  - Table: `tableVolunteer`.
  - Facilitator: `otherVolunteer`.
- The dropdown filters the displayed volunteer list only; it does not change data.

### 4.2 Select a time slot to see available participants

UI:
- Clicking a time slot header selects/deselects that slot.
- When a slot is selected, the volunteer and fighter sidebars show only participants not already assigned in that time slot.
- Selected slot is visually marked.
- A "Clear" affordance resets the selection.
- Filtering is client-side using `getParticipantDropState`/blocked slot logic.

### 4.3 Auto-assign volunteers

UI:
- Add an "Auto-assign volunteers" button in Volunteers mode.
- Add small numeric inputs for role counts with defaults:
  - Judge: 1
  - Jury: 1
  - Table: 2
  - Facilitator: 1
- Assigns only pool scheduled phases.

Algorithm:
1. Collect unique volunteers (`VOLUNTEER` or `BOTH`) for the event.
2. Build pool scheduled phases sorted by time slot order, then arena order.
3. Track blocked time slots per user.
4. For each role in priority order `JUDGE`, `JURY`, `TABLE`, `FACILITATOR`:
   - For each pool phase:
     - Assign up to the configured count.
     - Candidates must:
       - Be eligible for the role (preference flag or relevant skill).
       - Not already be assigned in that phase or its time slot.
       - Not be assigned twice in the same phase.
       - If the volunteer is `BOTH`, ensure at least one other unblocked pool phase in their tournament remains available for them to fight.
     - Sort candidates by relevant skill level descending, then username.
     - Create assignments via API, update local schedule, mark blocked slots.
5. Reload schedule at the end.

### 4.4 Auto-assign fighters uses ranking

Replace the shuffled assignment with seed-aware snake seeding:
- Sort fighters by seed ascending (nulls last), then username.
- For each tournament, sort its pool phases by time slot, then arena.
- Distribute fighters in snake order across those phases, respecting each phase's limit and the fighter's blocked time slots.
- Prefer phases with fewer assigned fighters when ties occur.

### 4.5 Multiple officials per phase

Backend:
- Remove the fixed role limits for `JUDGE`, `JURY`, `TABLE`, `FACILITATOR` in `POST /api/v1/scheduled-phases/:id/assignments`.
- Keep the per-user/per-time-slot conflict check.
- Keep the unique `(scheduledPhaseId, userId)` constraint.

Frontend:
- Assignment dropzones no longer enforce a maximum for volunteer roles.
- Fighter dropzones keep the pool size limit.

### 4.6 Facilitator role

Backend:
- Add `FACILITATOR` to `ScheduleRole` and `parseScheduleRole`.
- Treat `FACILITATOR` like other volunteer roles for eligibility (`VOLUNTEER`/`BOTH`).
- No fixed limit.

Frontend:
- Add `FACILITATOR` to volunteer roles list.
- Add facilitator assignment dropzone.
- Use `otherVolunteer` as the preference flag for filtering/auto-assign.

### 4.7 Horizontal scrolling

Already fixed in commit `70f859d`. Verify no regression.

### 4.8 Sort fighters:


UI:
- Add a sort dropdown in the Fighters sidebar.
- Options: Rank (seed), Jury skill, Judge skill, Name.
- Sorting applies to the displayed fighter list within each tournament section.

### 4.9 Break time slot stripes

Already implemented via `.break-slot`/`.break-cell` CSS. Verify no regression after other changes.

### 4.10 Scroll preservation

- Before `renderPlanner()` replaces content, capture:
  - `.timeline-scroll` `scrollLeft`/`scrollTop`
  - `.phase-sidebar-content` `scrollTop`
- After render, restore those values (using `requestAnimationFrame`).
- If a filter removes the selected participant, restoring approximate positions is acceptable.
- The left column scroll position follows the timeline vertical scroll when not filtering; when filtering, restore independently.

## 5. Data model and API changes

- `ScheduleRole` (backend `api-types.ts`, frontend `event-admin-api`) gains `FACILITATOR`.
- `parseScheduleRole` accepts `FACILITATOR`.
- Backend assignment endpoint removes fixed limits for volunteer roles.
- No database schema changes (role is a string already constrained by parsing).

## 6. Testing plan

- Backend: add tests for `FACILITATOR` assignment and multiple officials per phase.
- Frontend: update `event-planner-view.test.ts` for new filters, sorting, auto-assign, scroll restoration.
- Manual: verify stripes, horizontal scroll, start time, drag/drop with multiple officials.

## 7. Acceptance criteria

- Volunteer list can be filtered by skill/role.
- Clicking a time slot filters available participants.
- Auto-assign volunteers button fills pool phases according to configured counts and priorities.
- Auto-assign fighters balances by seed (snake seeding).
- More than one Judge/Jury/Table can be assigned manually.
- Facilitator can be assigned manually and via auto-assign.
- Fighters can be sorted by seed, jury skill, judge skill, or name.
- Break slots remain striped.
- Scroll positions are preserved across edits and assignment changes.