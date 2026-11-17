import { describe, expect, it } from "vitest";

import {
  applyHeaderEdits,
  inputDateToPgn,
  normalizeTimeControlInput,
  pgnDateToInput,
  setPgnHeader,
} from "@/lib/game-info-edit";

const PGN = `[Event "?"]
[White "Player 1"]
[Black "?"]

1. e4 e5 *`;

describe("setPgnHeader", () => {
  it("replaces an existing tag", () => {
    expect(setPgnHeader(PGN, "White", "Kid123")).toContain('[White "Kid123"]');
  });

  it("adds a missing tag after the last one, keeping the movetext gap", () => {
    const out = setPgnHeader(PGN, "TimeControl", "900+10");
    expect(out).toBe(`[Event "?"]
[White "Player 1"]
[Black "?"]
[TimeControl "900+10"]

1. e4 e5 *`);
  });

  it("adds a header block to bare movetext", () => {
    expect(setPgnHeader("1. e4 e5 *", "White", "A")).toBe(
      '[White "A"]\n\n1. e4 e5 *',
    );
  });

  it("removes a tag on empty value", () => {
    expect(setPgnHeader(PGN, "Black", "")).not.toContain("[Black");
  });

  it("escapes quotes and keeps $ literally", () => {
    expect(setPgnHeader(PGN, "White", 'A "B" $1')).toContain(
      '[White "A \\"B\\" $1"]',
    );
  });
});

describe("normalizeTimeControlInput", () => {
  it("reads minutes+increment", () => {
    expect(normalizeTimeControlInput("15+10")).toBe("900+10");
    expect(normalizeTimeControlInput(" 3 + 2 ")).toBe("180+2");
    expect(normalizeTimeControlInput("90+30")).toBe("5400+30");
    expect(normalizeTimeControlInput("1.5+1")).toBe("90+1");
    expect(normalizeTimeControlInput("10")).toBe("600+0");
  });

  it("empty is unknown, junk is invalid", () => {
    expect(normalizeTimeControlInput("")).toBe("");
    expect(normalizeTimeControlInput("fast")).toBeNull();
    expect(normalizeTimeControlInput("0+5")).toBeNull();
  });
});

describe("dates", () => {
  it("converts between PGN and date-input formats", () => {
    expect(pgnDateToInput("2026.11.02")).toBe("2026-11-02");
    expect(pgnDateToInput("????.??.??")).toBe("");
    expect(inputDateToPgn("2026-11-02")).toBe("2026.11.02");
  });
});

describe("applyHeaderEdits", () => {
  const record = {
    id: "g1",
    pgn: PGN,
    headers: { White: "Player 1", Black: "?", Event: "?" },
    name: "Player 1 vs ?",
  };

  it("updates headers, PGN text and display name together", () => {
    const out = applyHeaderEdits(record, {
      White: "Kid123",
      Black: "Coach",
      TimeControl: "900+10",
    });
    expect(out.id).toBe("g1");
    expect(out.headers).toMatchObject({
      White: "Kid123",
      Black: "Coach",
      TimeControl: "900+10",
    });
    expect(out.pgn).toContain('[TimeControl "900+10"]');
    expect(out.name).toBe("Kid123 vs Coach");
  });

  it("removes headers set to empty", () => {
    const out = applyHeaderEdits(record, { Black: "" });
    expect(out.headers.Black).toBeUndefined();
  });

  it("keeps UTCDate in step with Date when present", () => {
    const out = applyHeaderEdits(
      { ...record, headers: { ...record.headers, UTCDate: "2020.01.01" } },
      { Date: "2026.11.02" },
    );
    expect(out.headers.UTCDate).toBe("2026.11.02");
  });
});
