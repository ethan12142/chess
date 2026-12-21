import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildTournamentExport } from "@/lib/tournament-export";
import { buildTournamentReport } from "@/lib/tournament-report";
import { buildTournament } from "@/lib/tournaments";

import { makeRow } from "./test-fixtures/tournament-rows";

beforeEach(() => {
  const storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

const EVENT = {
  key: "event:club open",
  platform: "manual",
  id: null,
  name: "Club Open",
  kind: "event",
};

// Round 1 thrown away from +3 on move 11; round 2 a clean win; round 3
// known only by its result.
const withRound = (row, round) => ({
  ...row,
  game: { ...row.game, round },
});
const rows = [
  withRound(
    makeRow("a", {
      result: "loss",
      shifts: [
        [10, 3],
        [21, -3],
      ],
      tags: { 20: "hanging-piece" },
    }),
    1,
  ),
  withRound(makeRow("b", { result: "win" }), 2),
];
const tournament = buildTournament(EVENT, rows, {
  totalRounds: 3,
  entries: [{ round: 3, result: "win", color: "b", opponentElo: 1700 }],
});
const report = buildTournamentReport(tournament);
const data = buildTournamentExport(tournament, report, {
  profile: { name: "Kid", accounts: [{ username: "kid123" }] },
  now: Date.UTC(2026, 11, 21),
});

describe("buildTournamentExport", () => {
  it("carries the event, its rounds and how complete they are", () => {
    expect(data.kind).toBe("chess-coach-tournament-export");
    expect(data.analysisRequest).toContain("r3 代表第 3 輪");
    expect(data.player).toEqual({ name: "Kid", accounts: ["kid123"] });
    expect(data.tournament).toMatchObject({
      name: "Club Open",
      totalRounds: 3,
      score: 2,
      played: 3,
      coverage: { withMoves: 2, resultOnly: 1, wins: 2, winsWithMoves: 1 },
    });
    expect(data.tournament.coverage.warning).toContain("3 輪裡有 2 局有棋譜");
    expect(data.rounds).toEqual([
      expect.objectContaining({
        round: 1,
        status: "game",
        ref: "r1",
        result: "loss",
      }),
      expect.objectContaining({
        round: 2,
        status: "game",
        ref: "r2",
        result: "win",
      }),
      expect.objectContaining({
        round: 3,
        status: "result",
        ref: null,
        result: "win",
        color: "b",
        opponentRating: 1700,
      }),
    ]);
  });

  it("names games by round in the games, moments and findings", () => {
    expect(data.games.map((g) => [g.round, g.ref])).toEqual([
      [1, "r1"],
      [2, "r2"],
    ]);
    expect(data.criticalMoments[0]).toMatchObject({
      ref: "r1",
      played: "Rxe4",
    });
    const dropped = data.report.findings.find((f) =>
      f.title.startsWith("從勝勢丟了"),
    );
    expect(dropped.evidence).toEqual([
      { ref: "r1", move: "11. Rxe4", note: null },
    ]);
    expect(data.report.decisiveMoves[0]).toMatchObject({
      ref: "r1",
      move: "11. Rxe4",
      pointsDropped: 1,
    });
  });

  it("is plain data, without the archived records", () => {
    const json = JSON.stringify(data);
    expect(json).not.toContain('"moveSummary"');
    expect(JSON.parse(json)).toEqual(data);
  });
});
