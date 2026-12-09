import { describe, expect, it } from "vitest";
import { allowedEventActions, EventTransitionError, transitionEvent, type EventAction, type EventFacts } from "../src/events/event-lifecycle.js";
import type { EventStatus } from "../src/db.js";

const ready: EventFacts = { hasDateAndVenue: true, scheduledPhaseCount: 1, boutsStarted: false, boutRunning: false };

function reasonOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof EventTransitionError) return error.reason;
    throw error;
  }
  return undefined;
}

describe("event lifecycle transitions", () => {
  it.each<[EventStatus, EventAction, EventStatus]>([
    ["DRAFT", "PUBLISH", "PLANNED"],
    ["PLANNED", "UNPUBLISH", "DRAFT"],
    ["PLANNED", "OPEN_CHECK_IN", "CHECK_IN"],
    ["CHECK_IN", "CLOSE_CHECK_IN", "PLANNED"],
    ["CHECK_IN", "GO_LIVE", "LIVE"],
    ["LIVE", "BACK_TO_CHECK_IN", "CHECK_IN"],
    ["LIVE", "FINISH", "FINISHED"],
    ["FINISHED", "REOPEN", "LIVE"],
    ["FINISHED", "ARCHIVE", "ARCHIVED"],
    ["ARCHIVED", "RESTORE", "FINISHED"],
  ])("%s --%s--> %s", (from, action, to) => {
    expect(transitionEvent(from, action, ready)).toBe(to);
  });

  it.each<[EventStatus, EventAction, Partial<EventFacts>, string]>([
    ["DRAFT", "PUBLISH", { hasDateAndVenue: false }, "PLACE_AND_DATE_REQUIRED"],
    ["CHECK_IN", "GO_LIVE", { scheduledPhaseCount: 0 }, "NO_SCHEDULED_PHASE"],
    ["LIVE", "BACK_TO_CHECK_IN", { boutsStarted: true }, "BOUTS_STARTED"],
    ["LIVE", "FINISH", { boutRunning: true, boutsStarted: true }, "BOUT_RUNNING"],
  ])("%s --%s--> refused when the condition fails", (from, action, facts, reason) => {
    expect(reasonOf(() => transitionEvent(from, action, { ...ready, ...facts }))).toBe(reason);
  });

  it("refuses pairs outside the table", () => {
    expect(reasonOf(() => transitionEvent("DRAFT", "GO_LIVE", ready))).toBe("TRANSITION_NOT_ALLOWED");
    expect(reasonOf(() => transitionEvent("ARCHIVED", "REOPEN", ready))).toBe("TRANSITION_NOT_ALLOWED");
  });

  it("lists only the actions that would succeed", () => {
    expect(allowedEventActions("LIVE", { ...ready, boutsStarted: true, boutRunning: false })).toEqual(["FINISH"]);
    expect(allowedEventActions("DRAFT", { ...ready, hasDateAndVenue: false })).toEqual([]);
    expect(allowedEventActions("FINISHED", ready)).toEqual(["REOPEN", "ARCHIVE"]);
  });
});
