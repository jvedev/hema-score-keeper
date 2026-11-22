---
title: Rulesets
part: event
manuals: organiser, event-admin, referee
summary: Rulesets with scoring, penalties and elimination-bracket settings; versions and locking.
---
A **ruleset** describes how bouts are scored and how the tournament advances. The Event has a default ruleset; a tournament and each stage can use another one.

![The Rulesets page of an Event.](screenshots/ea-rulesets.png)

- **+** creates a ruleset, **✎** edits one, **Refresh** reloads the list.
- A ruleset has **versions**. Once matches use a version it is **Locked**: changing it makes a new version, so finished results never change underneath you.
- The penalty rules list the warnings a table can give and how many points each may deduct (see [Scoring a bout](topic:score-keeper-bout)).

## Edit a ruleset

The editor has the **Name** and **Weapon class**, the **Match parameters** (maximum duration, maximum points cap, point spread victory, max doubles, the scores a hit can give, and whether after-blows count, doubles count, net score is used and the clock stops on a timeout) and the **Penalty rules**: a description, the penalty values a table may give, and whether it **Disqualifies fighter**. Add a penalty rule with **+** and remove one with **−**.

A version that matches already use says "This version is already used in a match and cannot be changed."; press **Create new version** to change it.

![Editing a ruleset: match parameters and penalty rules.](screenshots/ea-ruleset-edit.png)

## Elimination bracket settings

The section **Elimination bracket** sets how a bracket is filled from the pools:

- **Seeding** and **Pairing**: who meets whom (by default 1 v 4, 2 v 3, keeping fighters from the same pool apart).
- **Bronze match**: whether the semi-final losers fight for third place.
- **Separate final stages**: when on, filling the bracket also creates the stages **Final** and **Bronze final**, so they can be planned in their own time slots. Turned off again, the next fill removes them.

> **Note:** The live ring rules (round time, points per hit, doubles, rounds, extensions, sudden death) belong to the live tournament; see [Live scoring and ring links](topic:live-results-and-ring-links). Ruleset texts are in English only for now.
