import { describe, expect, it } from "vitest";
import {
  formatEventAdminRoute,
  parseEventAdminRoute,
  type EventAdminRoute,
} from "./event-admin-router.js";

describe("event-admin-router", () => {
  describe("parseEventAdminRoute", () => {
    it("parses root path as events-index", () => {
      expect(parseEventAdminRoute("/")).toEqual({ kind: "events-index" });
      expect(parseEventAdminRoute("")).toEqual({ kind: "events-index" });
    });

    it("parses /events as events-index", () => {
      expect(parseEventAdminRoute("/events")).toEqual({ kind: "events-index" });
      expect(parseEventAdminRoute("/events/")).toEqual({ kind: "events-index" });
    });

    it("parses /events/:eventId as event-overview", () => {
      expect(parseEventAdminRoute("/events/evt-123")).toEqual({
        kind: "event-overview",
        eventId: "evt-123",
      });
    });

    it("parses /events/:eventId/tournaments/:tournamentId as tournament-workspace", () => {
      expect(
        parseEventAdminRoute("/events/evt-123/tournaments/trn-456"),
      ).toEqual({
        kind: "tournament-workspace",
        eventId: "evt-123",
        tournamentId: "trn-456",
      });
    });

    it("parses /events/:eventId/competitions/:competitionId as competition-workspace", () => {
      expect(
        parseEventAdminRoute("/events/evt-123/competitions/cmp-789"),
      ).toEqual({
        kind: "competition-workspace",
        eventId: "evt-123",
        competitionId: "cmp-789",
      });
    });

    it("parses /events/:eventId/planning as event-planning", () => {
      expect(parseEventAdminRoute("/events/evt-123/planning")).toEqual({
        kind: "event-planning",
        eventId: "evt-123",
      });
    });

    it("handles legacy /planning with search params as event-planning or events-index", () => {
      expect(parseEventAdminRoute("/planning")).toEqual({
        kind: "event-planning",
        eventId: "",
      });
    });

    it("strips custom baseUrl correctly", () => {
      const baseUrl = "/event-admin/";
      expect(parseEventAdminRoute("/event-admin/events/evt-1", baseUrl)).toEqual({
        kind: "event-overview",
        eventId: "evt-1",
      });
      expect(parseEventAdminRoute("/event-admin", baseUrl)).toEqual({
        kind: "events-index",
      });
    });

    it("returns not-found for unsupported deep paths", () => {
      expect(parseEventAdminRoute("/unknown/sub/path")).toEqual({
        kind: "not-found",
        path: "/unknown/sub/path",
      });
    });
  });

  describe("formatEventAdminRoute", () => {
    it("formats events-index", () => {
      expect(formatEventAdminRoute({ kind: "events-index" })).toBe("/events");
      expect(formatEventAdminRoute({ kind: "events-index" }, "/event-admin/")).toBe(
        "/event-admin/events",
      );
    });

    it("formats event-overview", () => {
      expect(
        formatEventAdminRoute({ kind: "event-overview", eventId: "evt-1" }),
      ).toBe("/events/evt-1");
      expect(
        formatEventAdminRoute(
          { kind: "event-overview", eventId: "evt-1" },
          "/event-admin/",
        ),
      ).toBe("/event-admin/events/evt-1");
    });

    it("formats tournament-workspace", () => {
      expect(
        formatEventAdminRoute({
          kind: "tournament-workspace",
          eventId: "evt-1",
          tournamentId: "trn-2",
        }),
      ).toBe("/events/evt-1/tournaments/trn-2");
    });

    it("formats competition-workspace", () => {
      expect(
        formatEventAdminRoute({
          kind: "competition-workspace",
          eventId: "evt-1",
          competitionId: "cmp-3",
        }),
      ).toBe("/events/evt-1/competitions/cmp-3");
    });

    it.each<[string, EventAdminRoute]>([
      ["/events/e1/competitions/c1", { kind: "competition-workspace", eventId: "e1", competitionId: "c1" }],
      ["/events/e1/competitions/c1/settings", { kind: "competition-workspace", eventId: "e1", competitionId: "c1", view: { name: "settings" } }],
      ["/events/e1/competitions/c1/board", { kind: "competition-workspace", eventId: "e1", competitionId: "c1", view: { name: "board" } }],
      ["/events/e1/competitions/c1/fighters/p1", { kind: "competition-workspace", eventId: "e1", competitionId: "c1", view: { name: "fighter", participantId: "p1" } }],
      ["/events/e1/competitions/c1/bouts/b1", { kind: "competition-workspace", eventId: "e1", competitionId: "c1", view: { name: "bout", boutId: "b1" } }],
      ["/events/e1/competitions/c1/objections/b1", { kind: "competition-workspace", eventId: "e1", competitionId: "c1", view: { name: "objection", boutId: "b1" } }],
      ["/events/e%201/competitions/c%2F1/bouts/b%201", { kind: "competition-workspace", eventId: "e 1", competitionId: "c/1", view: { name: "bout", boutId: "b 1" } }],
    ])("round-trips competition workspace path %s", (path, route) => {
      expect(parseEventAdminRoute(`/event-admin${path}`, "/event-admin/")).toEqual(route);
      expect(formatEventAdminRoute(route, "/event-admin/")).toBe(`/event-admin${path}`);
    });

    it("rejects unknown competition workspace pages", () => {
      for (const path of ["/events/e1/competitions/c1/unknown", "/events/e1/competitions/c1/fighters", "/events/e1/competitions/c1/settings/x"]) {
        expect(parseEventAdminRoute(path)).toEqual({ kind: "not-found", path });
      }
    });

    it("round-trips the event displays page", () => {
      expect(parseEventAdminRoute("/event-admin/events/e%201/displays", "/event-admin/")).toEqual({ kind: "event-displays", eventId: "e 1" });
      expect(formatEventAdminRoute({ kind: "event-displays", eventId: "e 1" }, "/event-admin/")).toBe("/event-admin/events/e%201/displays");
    });

    it("round-trips the event rulesets page", () => {
      expect(parseEventAdminRoute("/event-admin/events/e%201/rulesets", "/event-admin/")).toEqual({ kind: "event-rulesets", eventId: "e 1" });
      expect(formatEventAdminRoute({ kind: "event-rulesets", eventId: "e 1" }, "/event-admin/")).toBe("/event-admin/events/e%201/rulesets");
    });

    it("round-trips the event participants page", () => {
      expect(parseEventAdminRoute("/events/e1/participants")).toEqual({ kind: "event-participants", eventId: "e1" });
      expect(formatEventAdminRoute({ kind: "event-participants", eventId: "e1" })).toBe("/events/e1/participants");
      expect(parseEventAdminRoute("/event-admin/events/e%201/participants", "/event-admin/")).toEqual({ kind: "event-participants", eventId: "e 1" });
    });

    it("round-trips the event roles page", () => {
      expect(parseEventAdminRoute("/events/e1/roles")).toEqual({ kind: "event-roles", eventId: "e1" });
      expect(formatEventAdminRoute({ kind: "event-roles", eventId: "e1" })).toBe("/events/e1/roles");
      expect(parseEventAdminRoute("/event-admin/events/e%201/roles", "/event-admin/")).toEqual({ kind: "event-roles", eventId: "e 1" });
    });

    it("formats event-planning", () => {
      expect(
        formatEventAdminRoute({ kind: "event-planning", eventId: "evt-1" }),
      ).toBe("/events/evt-1/planning");
    });
  });
});
