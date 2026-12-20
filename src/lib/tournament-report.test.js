import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import {
  baselineRowsFor,
  buildTournamentReport,
} from "@/lib/tournament-report";

// 1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.c3 Nf6 5.d4 exd4 6.cxd4 Bb4+ 7.Nc3 Nxe4
// 8.O-O Bxc3 9.d5 Bf6 10.Re1 Ne7 11.Rxe4 d6 12.Bg5 Bxg5 13.Nxg5 h6
const LINE =
  "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Nc3 Nxe4 O-O Bxc3 d5 Bf6 Re1 Ne7 Rxe4 d6 Bg5 Bxg5 Nxg5 h6".split(
    " ",
  );

/**
 * An archived-game row where the player is White. `evals` (White's view,
 * pawns) are given from ply `from` on; before that the game is level.
 */
const makeRow = (
  id,
  {
    result,
    accuracy = 80,
    shifts = [],
    tags = {},
    timeClass = "blitz",
    source = "lichess",
  },
) => {
  const board = new Chess();
  const moves = LINE.map((san) => board.move(san));
  const evals = Array.from({ length: moves.length + 1 }, () => 0.2);
  for (const [from, value] of shifts) {
    for (let i = from; i < evals.length; i++) evals[i] = value;
  }
  const moveSummary = moves.map((m, ply) => ({
    san: m.san,
    fen: m.after,
    preFen: m.before,
    side: m.color,
    moveNum: Number(m.before.split(" ")[5]),
    bestSan: "a3",
    categories: tags[ply]
      ? [{ id: tags[ply], label: `${tags[ply]}（en）` }]
      : [],
  }));
  return {
    id,
    source,
    timeClass,
    myColor: "w",
    result,
    myAccuracy: accuracy,
    opponent: `opp-${id}`,
    opponentElo: "1500",
    playedAt: new Date(2026, 11, 20),
    game: {
      id,
      headers: { TimeControl: "180+2" },
      analysis: {
        moveSummary,
        evalHistory: evals.map((score) => ({ score })),
      },
    },
  };
};

const tournamentOf = (rows) => ({
  rounds: rows.map((row, index) => ({
    round: index + 1,
    games: [row],
    entry: null,
    status: "game",
  })),
});

// Round 1: winning (+3 from move 6), thrown away on move 11 (ply 20).
const thrown = makeRow("a", {
  result: "loss",
  accuracy: 90,
  shifts: [
    [10, 3],
    [21, -3],
  ],
  tags: { 20: "hanging-piece" },
});
// Round 2: blunder on move 8 (ply 14), behind out of the opening.
const behind = makeRow("b", {
  result: "loss",
  accuracy: 88,
  shifts: [[15, -1.5]],
  tags: { 14: "hanging-piece" },
});
// Round 3: slip on move 9 (ply 16), behind; a draw.
const slipped = makeRow("c", {
  result: "draw",
  accuracy: 70,
  shifts: [[17, -1.2]],
  tags: { 16: "missed-fork" },
});
// Round 4: clean win.
const clean = makeRow("d", { result: "win", accuracy: 72 });

describe("buildTournamentReport", () => {
  const report = buildTournamentReport(
    tournamentOf([thrown, behind, slipped, clean]),
  );

  it("summarizes each round's game", () => {
    expect(report.analyzedGames).toBe(4);
    expect(report.games.map((g) => [g.round, g.result])).toEqual([
      [1, "loss"],
      [2, "loss"],
      [3, "draw"],
      [4, "win"],
    ]);
    expect(report.games[0].decisive).toMatchObject({
      moveNum: 11,
      san: "Rxe4",
    });
    expect(report.games[0].pointsDropped).toBe(1);
    expect(report.games[3].decisive).toBeNull();
  });

  it("counts points let slip and games behind out of the opening", () => {
    expect(report.conversion).toMatchObject({
      reachedWinning: 1,
      converted: 0,
      pointsDropped: 1,
    });
    expect(report.opening).toMatchObject({ behind: 2, ahead: 0 });
  });

  it("finds the mistake repeated across games", () => {
    expect(report.patterns[0]).toMatchObject({
      id: "hanging-piece",
      label: "棋子被白吃",
      gameCount: 2,
    });
  });

  it("ranks findings, each pointing at its games", () => {
    const ids = report.findings.map((f) => f.id);
    expect(ids[0]).toBe("dropped-points");
    expect(ids).toEqual(
      expect.arrayContaining(["pattern-hanging-piece", "opening", "fade"]),
    );
    expect(ids).not.toContain("pattern-missed-fork");
    const pattern = report.findings.find(
      (f) => f.id === "pattern-hanging-piece",
    );
    expect(pattern.evidence.map((e) => [e.round, e.san])).toEqual([
      [1, "Rxe4"],
      [2, "O-O"],
    ]);
    expect(report.halves).toEqual({
      first: { accuracy: 89, costly: 1 },
      second: { accuracy: 71, costly: 0.5 },
    });
  });

  it("compares with the usual games only when there are enough", () => {
    expect(report.baseline).toBeNull();
    const usual = Array.from({ length: 5 }, (_, i) =>
      makeRow(`u${i}`, { result: "win" }),
    );
    const compared = buildTournamentReport(
      tournamentOf([thrown, behind, slipped, clean]),
      usual,
    );
    expect(compared.baseline).toMatchObject({ games: 5, costlyPerGame: 0 });
    expect(compared.patterns[0].baselinePerGame).toBe(0);
  });

  it("flags a thin sample, and handles events with no analyzed game", () => {
    expect(buildTournamentReport(tournamentOf([thrown])).thin).toBe(true);
    expect(
      buildTournamentReport({
        rounds: [
          { round: 1, games: [], entry: { result: "win" }, status: "result" },
        ],
      }),
    ).toEqual({ analyzedGames: 0 });
  });
});

describe("baselineRowsFor", () => {
  it("takes usual games of the event's time class, not coached ones", () => {
    const event = tournamentOf([thrown]);
    const rows = [
      thrown,
      makeRow("x", { result: "win" }),
      makeRow("y", { result: "win", timeClass: "rapid" }),
      makeRow("z", { result: "win", source: "coached" }),
    ];
    expect(baselineRowsFor(rows, event).map((r) => r.id)).toEqual(["x"]);
  });
});
