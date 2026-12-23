import type { ApiPoolNotices } from "@hema/event-admin-api";
import { t } from "../../i18n/i18n.js";

/**
 * The fighters of the "new fighters are not in a pool yet" notice as "A, B (Longsword); C (Sabre)", or "" when no
 * checked-in fighter waits for a pool. Shown on the Event page and in the planner.
 */
export function poolNoticeFighters(notices: ApiPoolNotices | null | undefined): string {
  return (notices?.tournaments ?? [])
    .filter((tournament) => tournament.fighters.length > 0)
    .map((tournament) => t("events.poolNotice.tournament", {
      names: tournament.fighters.map((fighter) => fighter.name).join(", "),
      tournament: tournament.tournamentName,
    }))
    .join("; ");
}
