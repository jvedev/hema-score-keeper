import type { ParticipantLink, ParticipantLinkResult } from "../api-types";
import { ApiError, SessionExpiredError } from "../participant-client";
import type { Translate } from "./translate";

/** What the `/link/:code` landing shows (plan phase 3, decision 4). */
export type LinkState =
  /** Unknown code, or replaced by a newer one. */
  | { kind: "invalid" }
  /** Linked already: "sign in in the app". */
  | { kind: "used"; link: ParticipantLink }
  /** The person has no password yet: "Choose a password", or link an existing account. */
  | { kind: "claimable"; link: ParticipantLink }
  /** The person has a password: only "sign in and link". */
  | { kind: "has-account"; link: ParticipantLink };

/** The link preview, or the error reading it gave (404: the link no longer works). */
export function linkState(preview: ParticipantLink | unknown): LinkState {
  if (preview instanceof ApiError && preview.status === 404) {
    return { kind: "invalid" };
  }
  if (preview instanceof Error) {
    throw preview;
  }
  const link = preview as ParticipantLink;
  if (link.used) return { kind: "used", link };
  return link.hasAccount ? { kind: "has-account", link } : { kind: "claimable", link };
}

export type LinkRefusal =
  | "LINK_NOT_FOUND"
  | "LINK_USED"
  | "HAS_ACCOUNT"
  | "USERNAME_TAKEN"
  | "ALREADY_PARTICIPANT"
  | "LINKED_TO_OTHER_ACCOUNT";

const REFUSALS: Record<LinkRefusal, string> = {
  LINK_NOT_FOUND: "app.link.invalid",
  LINK_USED: "app.link.used",
  HAS_ACCOUNT: "app.link.refused.HAS_ACCOUNT",
  USERNAME_TAKEN: "app.link.refused.USERNAME_TAKEN",
  ALREADY_PARTICIPANT: "app.link.refused.ALREADY_PARTICIPANT",
  LINKED_TO_OTHER_ACCOUNT: "app.link.refused.LINKED_TO_OTHER_ACCOUNT",
};

/** Why claiming or linking didn't go through. An expired login goes back to sign-in. */
export type LinkFailure = { kind: "refused"; reason: LinkRefusal | null; message: string } | { kind: "session-expired" };

export function linkFailure(error: unknown, translate: Translate): LinkFailure {
  if (error instanceof SessionExpiredError) {
    return { kind: "session-expired" };
  }
  const reason = refusalReason(error);
  if (reason) {
    return { kind: "refused", reason, message: translate(REFUSALS[reason]) };
  }
  return { kind: "refused", reason: null, message: error instanceof Error ? error.message : String(error) };
}

/** The toast after linking an existing account. */
export function linkedMessage(result: ParticipantLinkResult, translate: Translate): string {
  return translate(result.merged ? "app.link.merged" : "app.link.linked", { event: result.eventName });
}

function refusalReason(error: unknown): LinkRefusal | null {
  if (!(error instanceof ApiError)) {
    return null;
  }
  // The backend sends `reason` as a top-level field of the error body; older refusals put it in `details`.
  const details = typeof error.details === "object" && error.details !== null ? (error.details as { reason?: unknown }) : {};
  const reason = error.body.reason ?? details.reason;
  return typeof reason === "string" && Object.hasOwn(REFUSALS, reason) ? (reason as LinkRefusal) : null;
}
