import { describe, expect, it } from "vitest";

import {
  boardMarkAt,
  reportQualityAt,
  squareGridPosition,
} from "@/lib/move-marks";

const history = [
  { san: "e4", from: "e2", to: "e4" },
  { san: "f6", from: "f7", to: "f6" },
  { san: "d4", from: "d2", to: "d4" },
];
const report = {
  moveSummary: [
    { san: "e4", quality: "Best" },
    { san: "f6", quality: "Mistake" },
    { san: "d4", quality: "Inaccuracy" },
  ],
};

describe("reportQualityAt", () => {
  it("reads the quality while the SAN still matches", () => {
    expect(reportQualityAt(report, history, 1)).toBe("Mistake");
  });

  it("ignores a stale report entry", () => {
    const changed = [...history.slice(0, 2), { san: "Nf3", to: "f3" }];
    expect(reportQualityAt(report, changed, 2)).toBeNull();
  });

  it("is null without a report", () => {
    expect(reportQualityAt(null, history, 0)).toBeNull();
  });
});

describe("boardMarkAt", () => {
  it("marks an error on its destination square", () => {
    expect(boardMarkAt(report, history, 1)).toEqual({
      square: "f6",
      quality: "Mistake",
    });
    expect(boardMarkAt(report, history, 2)).toEqual({
      square: "d4",
      quality: "Inaccuracy",
    });
  });

  it("leaves good moves unmarked", () => {
    expect(boardMarkAt(report, history, 0)).toBeNull();
  });

  it("is null at the start position or in live play", () => {
    expect(boardMarkAt(report, history, -1)).toBeNull();
    expect(boardMarkAt(report, history, null)).toBeNull();
  });
});

describe("squareGridPosition", () => {
  it("puts a1 bottom-left for white", () => {
    expect(squareGridPosition("a1", "white")).toEqual({ col: 0, row: 7 });
    expect(squareGridPosition("h8", "white")).toEqual({ col: 7, row: 0 });
  });

  it("flips for black", () => {
    expect(squareGridPosition("a1", "black")).toEqual({ col: 7, row: 0 });
    expect(squareGridPosition("h7", "black")).toEqual({ col: 0, row: 6 });
  });
});
