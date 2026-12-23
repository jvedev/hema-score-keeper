import { describe, expect, it } from "vitest";
import { href, navItemFor, parseRoute, type Route } from "./router";

const BASE = "/hema-score-keeper/competition/";

const cases: Array<[string, Route]> = [
  ["/hema-score-keeper/competition/", { name: "home" }],
  ["/hema-score-keeper/competition/competitions", { name: "competitions" }],
  ["/hema-score-keeper/competition/competitions/c1", { name: "competition", competitionId: "c1" }],
  ["/hema-score-keeper/competition/competitions/c1/standings", { name: "standings", competitionId: "c1" }],
  ["/hema-score-keeper/competition/competitions/c1/fighters/p1", { name: "fighter", competitionId: "c1", participantId: "p1" }],
  ["/hema-score-keeper/competition/competitions/c1/bouts/b1", { name: "bout", competitionId: "c1", boutId: "b1" }],
  ["/hema-score-keeper/competition/profile", { name: "profile" }],
  ["/hema-score-keeper/competition/tournaments/t1", { name: "live-tournament", tournamentId: "t1" }],
  ["/hema-score-keeper/competition/join/AbC123", { name: "join", code: "AbC123" }],
  ["/hema-score-keeper/competition/link/Xy_-9z", { name: "link", code: "Xy_-9z" }],
  ["/hema-score-keeper/competition/events/e1", { name: "event-day", eventId: "e1" }],
  ["/hema-score-keeper/competition/events/e1/my-code", { name: "my-code", eventId: "e1" }],
  ["/hema-score-keeper/competition/events/e1/desk", { name: "desk", eventId: "e1", mode: "check-in" }],
  ["/hema-score-keeper/competition/events/e1/gear", { name: "desk", eventId: "e1", mode: "checks" }],
  ["/hema-score-keeper/competition/events/e1/arenas", { name: "day-arenas", eventId: "e1" }],
  ["/hema-score-keeper/competition/events/e1/arenas/a1", { name: "day-arena", eventId: "e1", arenaId: "a1" }],
  ["/hema-score-keeper/competition/events/e1/timeline", { name: "day-timeline", eventId: "e1" }],
  ["/hema-score-keeper/competition/events/e1/manage", { name: "day-manage", eventId: "e1" }],
  ["/hema-score-keeper/competition/messages", { name: "messages" }],
  ["/hema-score-keeper/competition/events/e1/volunteers", { name: "day-volunteers", eventId: "e1" }],
  ["/hema-score-keeper/competition/events/e1/messages", { name: "day-messages", eventId: "e1" }],
  ["/hema-score-keeper/competition/events/e1/me/matches", { name: "day-my-matches", eventId: "e1" }],
  ["/hema-score-keeper/competition/events/e1/me/duties", { name: "day-my-duties", eventId: "e1" }],
  ["/hema-score-keeper/competition/events/e1/matches/m1", { name: "day-match", eventId: "e1", matchId: "m1" }],
  ["/hema-score-keeper/competition/events/e1/brackets/t1", { name: "day-bracket", eventId: "e1", tournamentId: "t1" }],
];

describe("router", () => {
  it.each(cases)("parses %s", (path, route) => {
    expect(parseRoute(path, BASE)).toEqual(route);
  });

  it.each(cases)("writes %s back", (path, route) => {
    expect(href(route, BASE)).toBe(path);
  });

  it("works without a base too", () => {
    expect(parseRoute("/join/x", "/")).toEqual({ name: "join", code: "x" });
    expect(href({ name: "profile" }, "/")).toBe("/profile");
    expect(href({ name: "home" }, "/")).toBe("/");
  });

  it("accepts the base without its trailing slash", () => {
    expect(parseRoute("/hema-score-keeper/competition", BASE)).toEqual({ name: "home" });
  });

  it("ignores a trailing slash", () => {
    expect(parseRoute("/hema-score-keeper/competition/join/abc/", BASE)).toEqual({ name: "join", code: "abc" });
  });

  it("encodes ids and codes", () => {
    expect(href({ name: "competition", competitionId: "a b/c" }, BASE)).toBe("/hema-score-keeper/competition/competitions/a%20b%2Fc");
    expect(parseRoute("/hema-score-keeper/competition/competitions/a%20b%2Fc", BASE)).toEqual({ name: "competition", competitionId: "a b/c" });
    expect(parseRoute("/hema-score-keeper/competition/join/a%2Fb", BASE)).toEqual({ name: "join", code: "a/b" });
  });

  it("sends anything unknown home", () => {
    expect(parseRoute("/hema-score-keeper/competition/nonsense/here", BASE)).toEqual({ name: "home" });
    expect(parseRoute("/hema-score-keeper/competition/join", BASE)).toEqual({ name: "home" });
    expect(parseRoute("/hema-score-keeper/competition/competitions/c1/fighters", BASE)).toEqual({ name: "home" });
    expect(parseRoute("/hema-score-keeper/competition/competitions/c1/bouts/b1/extra", BASE)).toEqual({ name: "home" });
    expect(parseRoute("/somewhere-else/join/abc", BASE)).toEqual({ name: "home" });
    expect(parseRoute("/hema-score-keeper/competition/link", BASE)).toEqual({ name: "home" });
    expect(parseRoute("/hema-score-keeper/competition/events", BASE)).toEqual({ name: "home" });
    expect(parseRoute("/hema-score-keeper/competition/events/e1/other", BASE)).toEqual({ name: "home" });
  });

  it("survives a broken escape", () => {
    expect(parseRoute("/hema-score-keeper/competition/join/%E0%A4%A", BASE)).toEqual({ name: "home" });
  });
});

describe("navItemFor", () => {
  it("lights up the tab each page belongs to", () => {
    expect(navItemFor({ name: "home" })).toBe("home");
    expect(navItemFor({ name: "competitions" })).toBe("competitions");
    expect(navItemFor({ name: "competition", competitionId: "c1" })).toBe("competitions");
    expect(navItemFor({ name: "standings", competitionId: "c1" })).toBe("competitions");
    expect(navItemFor({ name: "fighter", competitionId: "c1", participantId: "p1" })).toBe("competitions");
    expect(navItemFor({ name: "bout", competitionId: "c1", boutId: "b1" })).toBe("competitions");
    expect(navItemFor({ name: "join", code: "abc" })).toBe("competitions");
    expect(navItemFor({ name: "profile" })).toBe("profile");
    expect(navItemFor({ name: "link", code: "abc" })).toBe("home");
    expect(navItemFor({ name: "event-day", eventId: "e1" })).toBe("home");
    expect(navItemFor({ name: "my-code", eventId: "e1" })).toBe("home");
    expect(navItemFor({ name: "day-match", eventId: "e1", matchId: "m1" })).toBe("home");
    expect(navItemFor({ name: "day-bracket", eventId: "e1", tournamentId: "t1" })).toBe("home");
  });

  it("reads and writes a ring link", () => {
    const route = { name: "ring", token: "a-_b" } as const;
    expect(href(route, "/app/")).toBe("/app/ring/a-_b");
    expect(parseRoute("/app/ring/a-_b", "/app/")).toEqual(route);
    expect(parseRoute("/app/ring", "/app/")).toEqual({ name: "home" });
    expect(navItemFor(route)).toBe("home");
  });
});
