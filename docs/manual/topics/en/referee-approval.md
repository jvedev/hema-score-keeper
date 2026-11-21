---
title: Approving a competition bout
part: scoring
manuals: table, referee, fighter, score-keeper, competition-admin, competition-manager
summary: The Bout finished screen of a rating-competition bout: referee approval, fighters agreeing, objections and when a bout becomes final.
---
A **rating-competition** bout must be approved by its referee before it counts. (Tournament bouts are final as soon as the table ends them.)

When a competition bout ends, the score-keeper shows **Bout finished** with the winner (or **Draw**):

1. The referee confirms with **{name} approves as referee**.
2. Fighters who are at the table can tick **{name} agrees now**.
3. Press **Save bout**.

![Bout finished: the referee approves and both fighters agree at the table.](screenshots/sk-approval.png){phone}

What happens next depends on the competition's setting **Fighters can object to a bout**:

| Setting | After the referee's approval |
|---|---|
| **Off** (default) | "This competition has no objections: the referee's approval makes the bout final." |
| **On** | The bout counts, and fighters who didn't agree at the table can object in their own app for three days. |

If saving works but the approval doesn't get through, the app says so: press **Save** again to retry the approval.

A referee who wasn't at the table can approve later in the participant app: the bout appears under **To do** with **Approve as referee**.

## The state of a bout

Bouts carry a seal that tells where they stand:

| Seal | Meaning |
|---|---|
| Scored, waiting for the referee | Saved, not approved yet. |
| Counts; waiting for fighters | Approved; fighters can still object. |
| Objected — not counted | A fighter objected; the organiser reviews it. |
| Final | Counts for good. |
| Voided | Removed from the ranking, with a reason. |
