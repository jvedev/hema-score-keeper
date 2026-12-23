import { describe, expect, it } from "vitest";
import { boutsCsv, csvFileName } from "./csv.js";

describe("bout export", () => {
  it("writes one quoted line per bout under fixed English columns", () => {
    const [head, first, end] = boutsCsv([{
      date: "2026-12-21", event: "Open", tournament: 'Long "sword"', stage: "Pools", ruleset: null, fighterAId: "u1", fighterA: "Zoë", clubA: null,
      fighterBId: "u2", fighterB: "Bram", clubB: "Club, B", scoreA: 0, scoreB: 3, result: "B", decidedBy: "SCORE", finishedAt: null,
    }]).split("\r\n");
    expect(head).toBe('\uFEFF"date","event","tournament","stage","ruleset","fighterAId","fighterA","clubA","fighterBId","fighterB","clubB","scoreA","scoreB","result","decidedBy","finishedAt"');
    expect(first).toBe('"2026-12-21","Open","Long ""sword""","Pools","","u1","Zoë","","u2","Bram","Club, B","0","3","B","SCORE",""');
    expect(end).toBe("");
  });

  it("names the file after the Event", () => {
    expect(csvFileName("Open: 2026/27", "bouts")).toBe("Open-2026-27-bouts.csv");
  });
});
