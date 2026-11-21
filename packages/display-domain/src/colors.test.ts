import { describe, expect, it } from "vitest";
import { textColorFor } from "./colors.js";

describe("textColorFor", () => {
  it("picks dark text on light colours and white on dark ones", () => {
    expect(textColorFor("#ffffff")).toBe("#0b0d10");
    expect(textColorFor("#1e4fb3")).toBe("#ffffff");
    expect(textColorFor("red")).toBe("#ffffff");
  });
});
