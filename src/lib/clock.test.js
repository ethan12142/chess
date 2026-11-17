import { describe, expect, it } from "vitest";

import {
  isTimePressure,
  parseTimeControl,
  timeControlLabel,
  timePressureByPly,
} from "@/lib/clock";

describe("parseTimeControl / timeControlLabel", () => {
  it("parses base+increment seconds", () => {
    expect(parseTimeControl("180+2")).toEqual({ base: 180, increment: 2 });
    expect(parseTimeControl("600")).toEqual({ base: 600, increment: 0 });
    expect(parseTimeControl("-")).toBeNull();
  });

  it("labels in minutes+increment", () => {
    expect(timeControlLabel("180+2")).toBe("3+2");
    expect(timeControlLabel("900+10")).toBe("15+10");
    expect(timeControlLabel("90+1")).toBe("1.5+1");
    expect(timeControlLabel(undefined)).toBeNull();
  });
});

describe("isTimePressure", () => {
  it("uses 10% of base with a 30-second floor", () => {
    // 3+2 → 30 s threshold
    expect(isTimePressure(29, { base: 180 })).toBe(true);
    expect(isTimePressure(31, { base: 180 })).toBe(false);
    // 15+10 → 90 s threshold
    expect(isTimePressure(80, { base: 900 })).toBe(true);
    expect(isTimePressure(100, { base: 900 })).toBe(false);
  });
});

describe("timePressureByPly", () => {
  const game = (pgn) => ({
    headers: { TimeControl: "180+2" },
    pgn,
    analysis: { moveSummary: [{}, {}, {}, {}] },
  });

  it("judges each ply by the mover's clock before it", () => {
    // White: 180 → 100 (after ply 0) → ply 2 starts with 100 s.
    // Black: 180 → 20  (after ply 1) → ply 3 starts with 20 s.
    const pgn =
      "1. e4 {[%clk 0:01:40]} e5 {[%clk 0:00:20]} 2. Nf3 {[%clk 0:01:35]} Nc6 {[%clk 0:00:15]}";
    expect(timePressureByPly(game(pgn))).toEqual([false, false, false, true]);
  });

  it("is null without complete clock data", () => {
    expect(timePressureByPly(game("1. e4 e5 2. Nf3 Nc6"))).toBeNull();
  });
});
