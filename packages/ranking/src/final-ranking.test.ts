import { describe, expect, it } from "vitest";
import { finalRanking, type FinalRankingInput, type FinalRankingMatch } from "./final-ranking.js";

const main = (round: number, entryAId: string | null, entryBId: string | null, winnerEntryId: string | null = null): FinalRankingMatch => ({ round, kind: "MAIN", entryAId, entryBId, winnerEntryId });
const bronze = (entryAId: string | null, entryBId: string | null, winnerEntryId: string | null = null): FinalRankingMatch => ({ round: 2, kind: "BRONZE", entryAId, entryBId, winnerEntryId });
const quarters = [main(0, "a", "h", "a"), main(0, "d", "e", "d"), main(0, "b", "g", "b"), main(0, "c", "f", "c")];
const semis = [main(1, "a", "d", "a"), main(1, "b", "c", "b")];
const pools = [{ finished: true, order: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"] }];

function ranking(input: Partial<FinalRankingInput>) {
  const result = finalRanking({ hasBracket: true, bracket: [], pools, gone: new Set(), unplaced: new Set(), ...input });
  return { complete: result.complete, places: result.rows.map((row) => `${row.place}${row.entryId}`).join(" ") };
}

describe("final ranking", () => {
  it("places the finalists, the bronze finalists, each round's losers and then the pool fighters", () => {
    expect(ranking({ bracket: [...quarters, ...semis, main(2, "a", "b", "b"), bronze("d", "c", "c")] })).toEqual({
      complete: true,
      places: "1b 2a 3c 4d 5h 5e 5g 5f 9i 10j",
    });
  });

  it("shares 3rd place without a bronze final", () => {
    expect(ranking({ bracket: [...quarters, ...semis, main(2, "a", "b", "b")] }).places).toBe("1b 2a 3d 3c 5h 5e 5g 5f 9i 10j");
  });

  it("gives a place as soon as it is certain", () => {
    expect(ranking({})).toEqual({ complete: false, places: "" });
    const openQuarter = [main(0, "a", "h", "a"), main(0, "d", "e"), main(0, "b", "g", "b"), main(0, "c", "f", "c")];
    expect(ranking({ bracket: [...openQuarter, main(1, "a", null), main(1, "b", "c"), main(2, null, null), bronze(null, null)] })).toEqual({ complete: false, places: "9i 10j" });
    expect(ranking({ bracket: [...quarters, main(1, "a", "d", "a"), main(1, "b", "c"), main(2, "a", null), bronze("d", null)] })).toEqual({ complete: false, places: "5h 5e 5g 5f 9i 10j" });
    expect(ranking({ bracket: [...quarters, ...semis, main(2, "a", "b"), bronze("d", "c", "c")] })).toEqual({ complete: false, places: "3c 4d 5h 5e 5g 5f 9i 10j" });
  });

  it("closes the places up behind a fighter without one", () => {
    expect(ranking({ bracket: [...quarters, ...semis, main(2, "a", "b", "b"), bronze("d", "c", "c")], gone: new Set(["a"]), unplaced: new Set(["a"]) }).places)
      .toBe("1b 2c 3d 4h 4e 4g 4f 8i 9j");
  });

  it("keeps the semi-final place of a finalist who left and was replaced by the bronze winner", () => {
    expect(ranking({ bracket: [...quarters, ...semis, main(2, "c", "b", "b"), bronze("d", "c", "c")], gone: new Set(["a"]) }))
      .toEqual({ complete: true, places: "1b 2c 3d 4a 5h 5e 5g 5f 9i 10j" });
  });

  it("starts at the right place after byes", () => {
    const bracket = [main(0, "d", "e", "d"), main(0, "c", "f", "c"), main(1, "a", "d", "a"), main(1, "b", "c", "b"), main(2, "a", "b", "a")];
    expect(ranking({ bracket, pools: [{ finished: true, order: ["a", "b", "c", "d", "e", "f", "g"] }] }).places).toBe("1a 2b 3d 3c 5e 5f 7g");
  });

  it("places the only semi-final loser of three fighters 3rd, without a bronze final", () => {
    const three = [{ finished: true, order: ["a", "b", "c"] }];
    const bracket = (winner: string | null) => [main(0, "b", "c", winner), main(1, "a", winner, winner && "a"), { ...bronze(null, winner && "c"), round: 1 }];
    expect(ranking({ bracket: bracket("b"), pools: three })).toEqual({ complete: true, places: "1a 2b 3c" });
    expect(ranking({ bracket: bracket(null), pools: three })).toEqual({ complete: false, places: "" });
  });

  it("ranks by the pools without a bracket, once they are done", () => {
    expect(ranking({ hasBracket: false, pools: [{ finished: false, order: ["a", "b"] }] })).toEqual({ complete: false, places: "" });
    expect(ranking({ hasBracket: false, pools: [{ finished: true, order: ["a", "b"] }] })).toEqual({ complete: true, places: "1a 2b" });
    // Two pool stages: who did not reach the second comes after those who did.
    expect(ranking({ hasBracket: false, pools: [{ finished: true, order: ["b", "a"] }, { finished: true, order: ["a", "b", "c"] }] }).places).toBe("1b 2a 3c");
  });
});
