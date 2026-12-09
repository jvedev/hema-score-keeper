import type { EventStatus } from "../db.js";

/** The actions that move an Event through its lifecycle (spec 2026-12-08 section 3.2). */
export type EventAction =
  | "PUBLISH"
  | "UNPUBLISH"
  | "OPEN_CHECK_IN"
  | "CLOSE_CHECK_IN"
  | "GO_LIVE"
  | "BACK_TO_CHECK_IN"
  | "FINISH"
  | "REOPEN"
  | "ARCHIVE"
  | "RESTORE";

export const EVENT_ACTIONS: readonly EventAction[] = [
  "PUBLISH", "UNPUBLISH", "OPEN_CHECK_IN", "CLOSE_CHECK_IN", "GO_LIVE", "BACK_TO_CHECK_IN", "FINISH", "REOPEN", "ARCHIVE", "RESTORE",
];

/** What the transition conditions depend on; loaded from the database by `loadEventFacts`. */
export interface EventFacts {
  /** Date, venue name and address are all set. */
  hasDateAndVenue: boolean;
  scheduledPhaseCount: number;
  /** Any bout or match of the Event has been fought, even partly. */
  boutsStarted: boolean;
  /** Any live bout of the Event is running right now. */
  boutRunning: boolean;
}

export type EventTransitionReason =
  | "TRANSITION_NOT_ALLOWED"
  | "PLACE_AND_DATE_REQUIRED"
  | "NO_SCHEDULED_PHASE"
  | "BOUTS_STARTED"
  | "BOUT_RUNNING";

export class EventTransitionError extends Error {
  constructor(readonly reason: EventTransitionReason, message: string) {
    super(message);
    this.name = "EventTransitionError";
  }
}

interface Transition {
  from: EventStatus;
  action: EventAction;
  to: EventStatus;
  /** Returns the refusal when the facts do not allow the transition. */
  refuse?: (facts: EventFacts) => EventTransitionError | undefined;
}

const TRANSITIONS: readonly Transition[] = [
  {
    from: "DRAFT", action: "PUBLISH", to: "PLANNED",
    refuse: (facts) => facts.hasDateAndVenue ? undefined
      : new EventTransitionError("PLACE_AND_DATE_REQUIRED", "Set the date, venue and address before publishing the Event."),
  },
  { from: "PLANNED", action: "UNPUBLISH", to: "DRAFT" },
  { from: "PLANNED", action: "OPEN_CHECK_IN", to: "CHECK_IN" },
  { from: "CHECK_IN", action: "CLOSE_CHECK_IN", to: "PLANNED" },
  {
    from: "CHECK_IN", action: "GO_LIVE", to: "LIVE",
    refuse: (facts) => facts.scheduledPhaseCount > 0 ? undefined
      : new EventTransitionError("NO_SCHEDULED_PHASE", "Schedule at least one phase before going live."),
  },
  {
    from: "LIVE", action: "BACK_TO_CHECK_IN", to: "CHECK_IN",
    refuse: (facts) => facts.boutsStarted
      ? new EventTransitionError("BOUTS_STARTED", "Bouts have already been fought; the Event cannot go back to check-in.")
      : undefined,
  },
  {
    from: "LIVE", action: "FINISH", to: "FINISHED",
    refuse: (facts) => facts.boutRunning
      ? new EventTransitionError("BOUT_RUNNING", "A bout is still running; finish it before finishing the Event.")
      : undefined,
  },
  { from: "FINISHED", action: "REOPEN", to: "LIVE" },
  { from: "FINISHED", action: "ARCHIVE", to: "ARCHIVED" },
  { from: "ARCHIVED", action: "RESTORE", to: "FINISHED" },
];

/** The status after `action`, or an `EventTransitionError` explaining why it is refused. */
export function transitionEvent(status: EventStatus, action: EventAction, facts: EventFacts): EventStatus {
  const transition = TRANSITIONS.find((candidate) => candidate.from === status && candidate.action === action);
  if (!transition) {
    throw new EventTransitionError("TRANSITION_NOT_ALLOWED", `An Event in status ${status} cannot ${action}.`);
  }
  const refusal = transition.refuse?.(facts);
  if (refusal) throw refusal;
  return transition.to;
}

/** The actions that would succeed now, in table order. */
export function allowedEventActions(status: EventStatus, facts: EventFacts): EventAction[] {
  return TRANSITIONS
    .filter((transition) => transition.from === status && transition.refuse?.(facts) === undefined)
    .map((transition) => transition.action);
}
