/** The match length used when a ruleset sets no maximum duration (seconds). */
export const DEFAULT_MATCH_DURATION_SECONDS = 180;
/** The pause between matches when a stage sets none (minutes); the Stage column defaults to the same. */
export const DEFAULT_TIME_BETWEEN_MATCHES_MINUTES = 2;

/**
 * The planned minutes one match takes on its arena: the ruleset's maximum duration rounded up to whole minutes
 * (at least 1), plus the stage's time between matches. The event planner and the event-day overviews
 * (planned pace, ETA, ahead/behind) use this one formula.
 */
export function plannedMatchMinutes(
  maxDurationSeconds: number | null | undefined,
  timeBetweenMatchesMinutes: number | null | undefined,
): number {
  const matchMinutes = Math.max(1, Math.ceil((maxDurationSeconds ?? DEFAULT_MATCH_DURATION_SECONDS) / 60));
  return matchMinutes + Math.max(0, timeBetweenMatchesMinutes ?? DEFAULT_TIME_BETWEEN_MATCHES_MINUTES);
}
