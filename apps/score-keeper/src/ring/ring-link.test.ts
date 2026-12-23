import { describe, expect, it } from "vitest";
import { participantRingUrl, ringTokenFromPath } from "./ring-link";

describe("ring links", () => {
  it("reads the token of a ring path only", () => {
    expect(ringTokenFromPath("/ring/abc-_1")).toBe("abc-_1");
    expect(ringTokenFromPath("/ring/abc/")).toBe("abc");
    expect(ringTokenFromPath("/ring/")).toBeNull();
    expect(ringTokenFromPath("/ring/a/b")).toBeNull();
    expect(ringTokenFromPath("/ring/%E0%A4%A")).toBeNull();
    expect(ringTokenFromPath("/scoreboard/abc")).toBeNull();
  });

  it("points an old ring link at the participant app", () => {
    expect(participantRingUrl("abc", undefined, "http://hall:3001")).toBe("http://hall:3001/hema-score-keeper/competition/ring/abc");
    expect(participantRingUrl("a/b", "http://localhost:5173/hema-score-keeper/competition/", "http://localhost:5180")).toBe(
      "http://localhost:5173/hema-score-keeper/competition/ring/a%2Fb",
    );
    expect(participantRingUrl("abc", " ", "http://hall")).toBe("http://hall/hema-score-keeper/competition/ring/abc");
  });
});
