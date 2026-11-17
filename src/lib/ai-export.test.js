import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import {
  buildAiExport,
  parseClocks,
  platformOf,
  timeSpentPerPly,
} from "@/lib/ai-export";
import { summarizeArchivedGame } from "@/lib/archive-view";

const SANS = ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "d3", "d6"];

/**
 * An archived record. `evals` are White-perspective pawns after each ply;
 * `clocks` (seconds) become [%clk] comments when given.
 */
const makeGame = (id, options = {}) => {
  const {
    sans = SANS,
    white = "me",
    black = "opp",
    result = "1-0",
    evals = sans.map(() => 0.2),
    clocks = null,
    headers = {},
    source = "chess.com",
    extra = {},
  } = options;
  const game = new Chess();
  const moveHistory = [];
  const moveSummary = sans.map((san, index) => {
    const preFen = game.fen();
    const move = game.move(san);
    moveHistory.push({ san, fen: game.fen(), from: move.from, to: move.to });
    return {
      san,
      fen: game.fen(),
      preFen,
      side: index % 2 === 0 ? "w" : "b",
      moveNum: Math.floor(index / 2) + 1,
      bestSan: san,
      bestPv: [],
      refutationPv: [],
      categories: [],
    };
  });
  const clockText = (ply) => {
    const total = clocks[ply];
    const m = String(Math.floor(total / 60)).padStart(2, "0");
    const s = String(total % 60).padStart(2, "0");
    return ` {[%clk 0:${m}:${s}]}`;
  };
  const pgn = clocks
    ? sans
        .map(
          (san, ply) =>
            `${ply % 2 === 0 ? `${Math.floor(ply / 2) + 1}. ` : ""}${san}${clockText(ply)}`,
        )
        .join(" ")
    : "1. e4 e5";
  return {
    id,
    pgn,
    createdAt: Date.UTC(2026, 9, 1),
    depth: 14,
    source,
    moveHistory,
    headers: {
      White: white,
      Black: black,
      Result: result,
      TimeControl: "600",
      UTCDate: "2026.10.10",
      UTCTime: "10:00:00",
      WhiteElo: "1700",
      BlackElo: "1720",
      ...headers,
    },
    analysis: {
      moveSummary,
      evalHistory: [
        { moveIndex: 0, score: 0 },
        ...evals.map((score, i) => ({ moveIndex: i + 1, score })),
      ],
      white: { accuracy: 90 },
      black: { accuracy: 80 },
    },
    ...extra,
  };
};

const rowsOf = (games, names = ["me"]) =>
  games.map((game) => summarizeArchivedGame(game, names));

describe("parseClocks", () => {
  it("reads every ply's remaining time", () => {
    expect(
      parseClocks("1. e4 {[%clk 0:09:58.1]} e5 {[%clk 1:00:05]}", 2),
    ).toEqual([598.1, 3605]);
  });

  it("reads Lichess's spaced comment format", () => {
    expect(
      parseClocks(
        "20. axb5 { [%clk 0:02:11] } 20... axb5 { [%clk 0:01:59] }",
        2,
      ),
    ).toEqual([131, 119]);
  });

  it("returns null when any ply is missing a clock", () => {
    expect(parseClocks("1. e4 {[%clk 0:09:58]} e5", 2)).toBeNull();
    expect(parseClocks("1. e4 e5", 2)).toBeNull();
  });
});

describe("timeSpentPerPly", () => {
  it("compares each side's own clock and adds the increment back", () => {
    expect(
      timeSpentPerPly([598, 590, 593, 575], { base: 600, increment: 5 }),
    ).toEqual([7, 15, 10, 20]);
  });
});

describe("platformOf", () => {
  it("recovers the site of pasted games from the Site header", () => {
    const pasted = {
      source: "manual",
      game: { headers: { Site: "Chess.com" } },
    };
    expect(platformOf(pasted)).toBe("chess.com");
    expect(platformOf({ source: "manual", game: { headers: {} } })).toBe(
      "manual",
    );
  });
});

describe("buildAiExport", () => {
  it("reports unidentified games instead of silently dropping them", () => {
    const rows = rowsOf([
      makeGame("mine"),
      makeGame("old", { white: "oldname", black: "opp" }),
    ]);
    const { coverage } = buildAiExport(rows);
    expect(coverage).toMatchObject({
      rowsConsidered: 2,
      exported: 1,
      unidentified: 1,
      notUsable: 0,
    });
  });

  it("includes games once their old username is on the profile", () => {
    const games = [makeGame("old", { white: "CCKPOP2017" })];
    const { coverage } = buildAiExport(rowsOf(games, ["cckpop2017"]));
    expect(coverage.exported).toBe(1);
  });

  it("counts costly moves by win-probability drop, not centipawns", () => {
    // +8 → +6 at ply 3 (hopeless for Black anyway) vs. a real collapse.
    const stillWinning = [8, 8, 6, 6, 6, 6, 6, 6];
    const collapse = [0.2, 0.2, -3, -3, -3, -3, -3, -3];
    const rows = rowsOf([
      makeGame("a", { evals: stillWinning }),
      makeGame("b", { evals: collapse, result: "0-1" }),
    ]);
    const { games, criticalMoments } = buildAiExport(rows);
    const byResult = Object.fromEntries(games.map((g) => [g.result, g]));
    expect(byResult.win.costlyMoves).toBe(0);
    expect(byResult.loss.costlyMoves).toBe(1);
    expect(criticalMoments).toHaveLength(1);
    expect(criticalMoments[0]).toMatchObject({
      played: "Nf3",
      evalBefore: 0.2,
      evalAfter: -3,
    });
  });

  it("only lists moves the player made, from the player's perspective", () => {
    const evals = [0.2, 3, 3, 3, 3, 3, 3, 3]; // Black's 1...e5 throws it away
    const rows = rowsOf([makeGame("a", { white: "opp", black: "me", evals })]);
    const { criticalMoments } = buildAiExport(rows);
    expect(criticalMoments[0]).toMatchObject({
      played: "e5",
      evalBefore: -0.2,
      evalAfter: -3,
    });
  });

  it("details every platform, keeping the primary one's refs first", () => {
    const collapse = [0.2, 0.2, -3, -3, -3, -3, -3, -3];
    const rows = rowsOf([
      makeGame("li", {
        source: "lichess",
        evals: collapse,
        headers: { TimeControl: "180+2", UTCDate: "2026.10.20" },
      }),
      makeGame("cc", { evals: collapse }),
    ]);
    const result = buildAiExport(rows);
    expect(result.games.map((g) => [g.ref, g.platform])).toEqual([
      ["g1", "chess.com"],
      ["g2", "lichess"],
    ]);
    expect(result.criticalMoments.map((m) => m.ref)).toEqual(["g1", "g2"]);
    expect(result.pools.map((p) => [p.platform, p.timeClass])).toEqual([
      ["chess.com", "rapid"],
      ["lichess", "blitz"],
    ]);
  });

  it("tracks losing streaks within a session, reset by a long break", () => {
    const at = (time) => ({ headers: { UTCTime: time } });
    const rows = rowsOf([
      makeGame("a", { result: "0-1", ...at("10:00:00") }),
      makeGame("b", { result: "0-1", ...at("10:30:00") }),
      makeGame("c", { result: "1-0", ...at("11:00:00") }),
      makeGame("d", { result: "1-0", ...at("15:00:00") }),
    ]);
    const [pool] = buildAiExport(rows).pools;
    expect(pool.byLossesBefore["0"].games).toBe(2);
    expect(pool.byLossesBefore["1"].games).toBe(1);
    expect(pool.byLossesBefore["2+"]).toMatchObject({
      games: 1,
      scorePct: 100,
    });
  });

  it("measures conversion from the player's best and worst evals", () => {
    const threw = [0.2, 3, 3, 3, 3, -5, -5, -5];
    const rows = rowsOf([makeGame("a", { evals: threw, result: "0-1" })]);
    const [pool] = buildAiExport(rows).pools;
    expect(pool.conversion).toMatchObject({
      reachedWinning: 1,
      converted: 0,
      conversionPct: 0,
      wasLosing: 1,
      saved: 0,
    });
  });

  it("splits error rate by remaining time, skipping book moves", () => {
    // 13 moves of knight shuffling: only moves 11–13 are past the book cut.
    const shuffle = ["Nf3", "Nf6", "Ng1", "Ng8"];
    const sans = Array.from({ length: 26 }, (_, i) => shuffle[i % 4]);
    // White's clock (even plies): 500s until 40s left on move 12, then 30s.
    const clocks = sans.map((_, ply) => {
      if (ply % 2 === 1) return 500;
      if (ply === 20) return 400;
      return ply === 22 ? 40 : ply === 24 ? 30 : 500;
    });
    const evals = sans.map((_, ply) => (ply >= 22 ? -3 : 0.2));
    const rows = rowsOf([makeGame("a", { sans, clocks, evals })]);
    const { clock } = buildAiExport(rows).pools[0];
    expect(clock.gamesWithClock).toBe(1);
    expect(clock.byTimeLeft).toEqual({
      under10Pct: { moves: 2, costly: 1, costlyPct: 50 },
      plenty: { moves: 1, costly: 0, costlyPct: 0 },
    });
    // Move 11 spent 100s, move 12 spent 360s and was the costly one.
    expect(clock.byTimeSpent.longThink).toMatchObject({ moves: 2, costly: 1 });
  });

  it("carries the request and a depth breakdown, and is serializable", () => {
    const result = buildAiExport(rowsOf([makeGame("a")]), {
      profile: {
        name: "我",
        accounts: [{ username: "me" }],
        pinHash: "secret",
      },
    });
    const text = JSON.stringify(result);
    expect(text).not.toContain("secret");
    expect(result.analysisRequest).toContain("驗收指標");
    expect(result.coverage.analysisDepths).toEqual({ 14: 1 });
    expect(result.player).toMatchObject({
      latestRating: 1700,
      targetRating: 2000,
    });
  });
});
