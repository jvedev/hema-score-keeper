import { describe, expect, it } from "vitest";
import type { ParticipantLink } from "../api-types";
import { ApiError, SessionExpiredError } from "../participant-client";
import { linkedMessage, linkFailure, linkState } from "./link";
import type { Translate } from "./translate";

const translate: Translate = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);

const link: ParticipantLink = {
  eventId: "e1",
  eventName: "Spring Open",
  eventDate: "2026-12-19",
  name: "Eva de Vries",
  username: "eva.devries",
  hasAccount: false,
  used: false,
};

describe("link state", () => {
  it("unknown or replaced code: invalid", () => {
    expect(linkState(new ApiError("Not found.", 404, undefined, { reason: "LINK_NOT_FOUND" }))).toEqual({ kind: "invalid" });
  });

  it("other errors are not hidden", () => {
    const error = new ApiError("Server down", 500, undefined);
    expect(() => linkState(error)).toThrow(error);
  });

  it("used, claimable or has-account", () => {
    expect(linkState({ ...link, used: true, hasAccount: true })).toEqual({ kind: "used", link: { ...link, used: true, hasAccount: true } });
    expect(linkState(link)).toEqual({ kind: "claimable", link });
    expect(linkState({ ...link, hasAccount: true })).toEqual({ kind: "has-account", link: { ...link, hasAccount: true } });
  });
});

describe("link failure", () => {
  it.each([
    ["LINK_NOT_FOUND", 404, "app.link.invalid"],
    ["LINK_USED", 410, "app.link.used"],
    ["HAS_ACCOUNT", 409, "app.link.refused.HAS_ACCOUNT"],
    ["USERNAME_TAKEN", 409, "app.link.refused.USERNAME_TAKEN"],
    ["ALREADY_PARTICIPANT", 409, "app.link.refused.ALREADY_PARTICIPANT"],
    ["LINKED_TO_OTHER_ACCOUNT", 409, "app.link.refused.LINKED_TO_OTHER_ACCOUNT"],
  ] as const)("%s has its own message", (reason, status, message) => {
    expect(linkFailure(new ApiError("Refused.", status, undefined, { reason }), translate)).toEqual({ kind: "refused", reason, message });
  });

  it("reads a reason from details too", () => {
    expect(linkFailure(new ApiError("Refused.", 410, { reason: "LINK_USED" }), translate)).toMatchObject({ reason: "LINK_USED" });
  });

  it("an unknown refusal shows the server's message", () => {
    expect(linkFailure(new ApiError("Something else.", 400, undefined, { reason: "toString" }), translate)).toEqual({
      kind: "refused",
      reason: null,
      message: "Something else.",
    });
  });

  it("an expired login goes back to sign-in", () => {
    expect(linkFailure(new SessionExpiredError(), translate)).toEqual({ kind: "session-expired" });
  });
});

it("says whether a placeholder was merged", () => {
  const result = { eventId: "e1", eventName: "Spring Open", eventParticipantId: "ep1", linkedAt: "2026-12-21T10:00:00Z", merged: false };
  expect(linkedMessage(result, translate)).toBe('app.link.linked {"event":"Spring Open"}');
  expect(linkedMessage({ ...result, merged: true }, translate)).toBe('app.link.merged {"event":"Spring Open"}');
});
