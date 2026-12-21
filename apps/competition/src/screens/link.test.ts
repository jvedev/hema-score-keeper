import { describe, expect, it, vi } from "vitest";
import { escapeHtml } from "../../../../packages/ui/src/utils/escape-html";
import type { ParticipantLink } from "../api-types";

// The real @hema/ui defines custom elements, which need a browser; the landing only needs these.
vi.mock("@hema/ui", () => ({
  escapeHtml,
  currentLocale: () => "en-GB",
  t: (key: string, params?: Record<string, string>) => (params ? `${key} ${JSON.stringify(params)}` : key),
}));

const { linkLandingHtml } = await import("./link");

const link: ParticipantLink = {
  eventId: "e1",
  eventName: "Spring Open",
  eventDate: "2026-12-19",
  name: "Eva de Vries",
  username: "eva.devries",
  hasAccount: false,
  used: false,
};

describe("link landing", () => {
  it("shows the Event and the person", () => {
    const html = linkLandingHtml({ kind: "claimable", link }, null);
    expect(html).toContain("Spring Open");
    expect(html).toContain("Sat 19 December");
    expect(html).toContain("Eva de Vries");
  });

  it("signed out, no password yet: choose a password (username prefilled) or sign in and link", () => {
    const html = linkLandingHtml({ kind: "claimable", link }, null);
    expect(html).toContain('<form class="auth-form claim">');
    expect(html).toContain('value="eva.devries"');
    expect(html).toContain('name="repeat"');
    expect(html).toContain("app.link.haveAccount");
    expect(html).not.toContain("link-account");
  });

  it("signed out, has a password: only sign in and link", () => {
    const html = linkLandingHtml({ kind: "has-account", link: { ...link, hasAccount: true } }, null);
    expect(html).not.toContain("form class=\"auth-form claim\"");
    expect(html).toContain("app.link.hasAccountInfo");
    expect(html).toContain('<div class="auth"></div>');
  });

  it("signed in: link to my account, never choose a password", () => {
    for (const state of [{ kind: "claimable", link }, { kind: "has-account", link: { ...link, hasAccount: true } }] as const) {
      const html = linkLandingHtml(state, "Eva");
      expect(html).toContain("app.link.linkTo {&quot;name&quot;:&quot;Eva&quot;}");
      expect(html).toContain("not-you");
      expect(html).not.toContain("claim");
    }
  });

  it("used: already linked, sign in in the app", () => {
    const signedOut = linkLandingHtml({ kind: "used", link: { ...link, used: true } }, null);
    expect(signedOut).toContain("app.link.used");
    expect(signedOut).toContain("sign-in");
    expect(signedOut).not.toContain("claim");
    const signedIn = linkLandingHtml({ kind: "used", link: { ...link, used: true } }, "Eva");
    expect(signedIn).toContain("app.link.used");
    expect(signedIn).not.toContain("link-account");
  });

  it("invalid: the link no longer works", () => {
    const html = linkLandingHtml({ kind: "invalid" }, null);
    expect(html).toContain("app.link.invalid");
    expect(html).not.toContain("form");
  });

  it("escapes names from the server", () => {
    const html = linkLandingHtml({ kind: "claimable", link: { ...link, eventName: "<img src=x>", username: '"><script>' } }, null);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
  });
});
