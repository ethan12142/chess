import { describe, expect, it } from "vitest";

import {
  filterRows,
  groupByMonth,
  summarizeArchivedGame,
  summarizeRows,
  timeClassOf,
} from "@/lib/archive-view";

const record = (id, headers, extra = {}) => ({
  id,
  headers,
  createdAt: Date.UTC(2026, 0, 1),
  moveHistory: Array.from({ length: 40 }, () => ({ san: "e4" })),
  analysis: {
    white: { accuracy: 90 },
    black: { accuracy: 70 },
    moveSummary: [
      { side: "w", isError: true },
      { side: "b", isError: true },
      { side: "b", isError: true },
    ],
  },
  source: "chess.com",
  ...extra,
});

const GAMES = [
  record("a", {
    White: "me",
    Black: "Bob",
    Result: "1-0",
    Date: "2026.09.14",
    TimeControl: "600",
    BlackElo: "1500",
    ECOUrl:
      "https://www.chess.com/openings/Italian-Game-Two-Knights-Defense-4.d3",
  }),
  record(
    "b",
    {
      White: "Carol",
      Black: "Me",
      Result: "1-0",
      Date: "2026.09.02",
      TimeControl: "180+2",
      Opening: "Sicilian Defense",
    },
    { source: "lichess" },
  ),
  record("c", {
    White: "Dan",
    Black: "me",
    Result: "1/2-1/2",
    Date: "2026.08.20",
    TimeControl: "60",
  }),
  record(
    "d",
    { White: "X", Black: "Y", Result: "0-1", Date: "2026.08.01" },
    {
      source: "manual",
    },
  ),
];
const rows = GAMES.map((g) => summarizeArchivedGame(g, ["me"]));

describe("timeClassOf", () => {
  it("uses Lichess's base + 40×increment buckets", () => {
    expect(timeClassOf("60")).toBe("bullet");
    expect(timeClassOf("180+2")).toBe("blitz");
    expect(timeClassOf("600")).toBe("rapid");
    expect(timeClassOf("1800+30")).toBe("classical");
    expect(timeClassOf("-")).toBeNull();
  });
});

describe("summarizeArchivedGame", () => {
  it("reads the game from the player's side", () => {
    const [a, b, c] = rows;
    expect(a).toMatchObject({
      myColor: "w",
      opponent: "Bob",
      opponentElo: "1500",
      result: "win",
      myAccuracy: 90,
      errors: 1,
    });
    expect(b).toMatchObject({
      myColor: "b",
      result: "loss",
      myAccuracy: 70,
      errors: 2,
    });
    expect(c.result).toBe("draw");
  });

  it("takes the opening from headers or the Chess.com ECO URL", () => {
    expect(rows[0].opening).toBe("Italian Game Two Knights Defense");
    expect(rows[1].opening).toBe("Sicilian Defense");
  });

  it("leaves unknown players neutral", () => {
    expect(rows[3]).toMatchObject({ myColor: null, result: null, errors: 3 });
  });

  it("uses the PGN date for grouping", () => {
    expect(rows[0].monthKey).toBe("2026-09");
    expect(rows[3].monthKey).toBe("2026-08");
  });
});

describe("filterRows / groupByMonth / summarizeRows", () => {
  it("filters by result, time class, source and search text", () => {
    expect(filterRows(rows, { result: "win" }).map((r) => r.id)).toEqual(["a"]);
    expect(filterRows(rows, { timeClass: "bullet" }).map((r) => r.id)).toEqual([
      "c",
    ]);
    expect(filterRows(rows, { source: "lichess" }).map((r) => r.id)).toEqual([
      "b",
    ]);
    expect(filterRows(rows, { query: "sicilian" }).map((r) => r.id)).toEqual([
      "b",
    ]);
    expect(filterRows(rows, { query: "BOB" }).map((r) => r.id)).toEqual(["a"]);
  });

  it("sorts newest first by default and groups consecutive months", () => {
    const groups = groupByMonth(filterRows(rows));
    expect(groups.map((g) => [g.label, g.rows.length])).toEqual([
      ["2026 年 9 月", 2],
      ["2026 年 8 月", 2],
    ]);
  });

  it("puts the games most worth reviewing first", () => {
    // Lowest accuracy first (unidentified games use the worse side), then
    // most errors: d (70, 3 errors), b and c (70, 2), a (90).
    expect(filterRows(rows, { sort: "review" }).map((r) => r.id)).toEqual([
      "d",
      "b",
      "c",
      "a",
    ]);
  });

  it("totals the record and average accuracy for identified games", () => {
    expect(summarizeRows(rows)).toEqual({
      total: 4,
      record: { win: 1, draw: 1, loss: 1 },
      identified: 3,
      avgAccuracy: 77,
    });
  });
});
