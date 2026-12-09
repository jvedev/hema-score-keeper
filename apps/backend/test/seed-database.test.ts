import { describe, expect, it } from "vitest";
import { openNativeDatabase } from "../src/native-database.js";
import { BACKEND_TABLES } from "../src/schema.js";
// @ts-expect-error -- plain .mjs script without type declarations
import { seedDatabase } from "../scripts/seed-database.mjs";

describe("development seed", () => {
  it("puts every pool match in a round that a scheduled phase of its arena covers", () => {
    const database = openNativeDatabase(":memory:");
    try {
      seedDatabase(database, BACKEND_TABLES);
      // A pool round maps to the time slot with the same order (the check-in slot is order 0), so a match without
      // such a phase cannot go live (spec 2026-12-08 section 3.3: GO_LIVE projects every tournament).
      const orphans = database.prepare(`
        SELECT Match.id FROM Match
        JOIN Round ON Round.id = Match.roundId
        JOIN Stage ON Stage.id = Round.stageId
        WHERE Stage.type = 'POOL' AND Match.arenaId IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM ScheduledPhase
          JOIN ScheduleTimeSlot ON ScheduleTimeSlot.id = ScheduledPhase.timeSlotId
          WHERE ScheduledPhase.stageId = Stage.id
            AND ScheduledPhase.arenaId = Match.arenaId
            AND ScheduleTimeSlot."order" = Round.roundNumber
        )
      `).all();
      expect(orphans).toEqual([]);
    } finally {
      database.close();
    }
  });
});
