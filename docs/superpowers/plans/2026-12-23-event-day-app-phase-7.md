# Match Control in the Event-day App (Event lifecycle phase 7) Implementation Plan

> **For agentic workers:** execute task by task; keep **Status / next** at the bottom current after every task so work can stop and resume at any point.

**Goal:** On the day, head referees and admins put things right from their phone: correct a result, disqualify, let a match be fought again, put another fighter in a bracket match, move a match to another arena, withdraw a no-show and replace an official. The Event admin moves the time slots and the Event status.

**Spec:** `docs/superpowers/specs/2026-12-08-event-lifecycle-design.md` sections 3.5b, 3.5c ("Results, corrections and disqualification", "Time slots", rights table) and 5 item 7.

**Depends on:** phases 4 (match detail, day model), 5 (desk) and 6 (ring access).

## Decisions

1. **Who controls a match:** Event admins, admins of its tournament (they could already correct in the Event admin) and head referees within their scope. Time slots and Event status: Event admins. Replace an official: Event admins and the volunteer coordinator. Withdraw a no-show: Event admins, and head referees whose scope covers every tournament the person is in.
2. **Every action needs a reason and is logged** in one new table `EventDayChange` (who, when, what, why); the match detail shows its changes to people with full detail. The Event must be LIVE.
3. **Correcting** replaces the whole list of scores and deductions plus the warning counts of a match, also when it was never fought live or its result came from the Event admin. A running match is corrected at the table (409 BOUT_RUNNING). The replaced version stays in `LiveBoutRevision`.
4. **Fight again** clears a match's result and offers it on its ring again.
5. **A change is never refused because of what follows.** Within the bracket the new winner (and bronze fighter) moves on while the next match has not started; a started one is left alone. The response and the match page name what already depends on the result: `NEXT_MATCH_STARTED` (with the match) and `BRACKET_FILLED` (pool match, bracket already filled).
6. **Disqualified for the match** (`Match.disqualifiedEntryId`): the opponent wins, the score stays. A running match ends at once. Undo recomputes the winner from the score, or reopens a match without one.
7. **Disqualified for the tournament** (`Entry.disqualifiedAt`, `...ByUserId`, `disqualificationReason`): the match it was given in is lost as in 6, then the withdrawal rules apply to this tournament only: unfought pool matches are void, bracket matches a walkover, finals filled by the next in line, left out of a bracket filled later. Volunteer duties and other tournaments stay. Undo only while it has not changed any match, as for a withdrawal.
8. **Another fighter** in a bracket match: any fighter of the tournament who is still in it. If the match was fought it has to be fought again. Pool line-ups belong to the planner.
9. **Another arena:** a bracket match moves alone, to the end of the list there (the phase on that arena is made when missing). A pool moves as a whole and only before its first match, because its table and matches belong together.
10. **Time slots:** `ScheduleTimeSlot.shiftMinutes` moves that slot and all later ones. *Next time slot* makes the next one current and changes no times; *Start in N minutes* sets the next slot's start to now + N; *Planned time* removes its shift. Everything that shows times follows. Notifications come with phase 8.
11. **Replacing an official** is a direct swap for another volunteer who is free in that slot, also while the phase runs. Asking and confirming comes with phase 8.
12. Schema version 14. The dev database needs a reset (the user's permission first); the browser check runs on a separate database.

## Tasks

- [ ] **1. Backend:** schema 14; slot shift in every time calculation; correction, fight again, disqualify and undo, swap fighter, move; next slot and shift; replace official; no-show rights; dependents and change log in the match detail; OpenAPI; tests.
- [ ] **2. App:** match page actions and editor; time slot and status page for the Event admin; replace official in the arena detail; withdraw in the desk; i18n en + nl; tests.
- [ ] **3. Checks and docs:** suites, typecheck, browser check, manual, spec, status.

## Status / next

- 2026-12-23: plan written. Next: task 1.
