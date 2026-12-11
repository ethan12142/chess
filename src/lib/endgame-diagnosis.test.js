import { describe, expect, it } from "vitest";

import {
  diagnoseEndgame,
  endgameType,
  isEndgamePosition,
} from "@/lib/endgame-diagnosis";

const NOW = new Date(2026, 11, 10).getTime();

const MIDDLEGAME_FEN =
  "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 20";
const ROOK_ENDGAME_FEN = "4k3/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 30";
const PAWN_ENDGAME_FEN = "4k3/5ppp/8/8/8/8/5PPP/6K1 w - - 0 40";
// Queenless, but two rooks and two minors each: still a middlegame here.
const QUEENLESS_FEN =
  "r1b1kb1r/pppp1ppp/2n2n2/8/8/2N2N2/PPPP1PPP/R1B1KB1R w - - 0 20";

/**
 * A game where the player is White. `evals` are White's evals in pawns,
 * one per position (plies + 1); `endgameFrom` is the first ply played from
 * an endgame position.
 */
const makeGame = ({
  evals,
  endgameFrom = Infinity,
  endgameFen = ROOK_ENDGAME_FEN,
  result = "1-0",
  termination,
  pgn,
  timeControl,
  white = "Kiddo",
}) => {
  const plies = evals.length - 1;
  const moveSummary = Array.from({ length: plies }, (_, ply) => ({
    san: "x",
    side: ply % 2 === 0 ? "w" : "b",
    moveNum: Math.floor(ply / 2) + 1,
    preFen:
      ply < endgameFrom
        ? MIDDLEGAME_FEN
        : typeof endgameFen === "function"
          ? endgameFen(ply)
          : endgameFen,
  }));
  return {
    id: Math.random().toString(),
    createdAt: NOW,
    headers: {
      White: white,
      Black: white === "Kiddo" ? "Opp" : "Kiddo",
      Date: "2026.12.01",
      Result: result,
      Termination: termination,
      TimeControl: timeControl,
    },
    pgn,
    analysis: {
      moveSummary,
      evalHistory: evals.map((score) => ({ score })),
    },
  };
};

// `n` evals all equal to `value`.
const flat = (n, value) => Array.from({ length: n }, () => value);

describe("isEndgamePosition", () => {
  it("needs four pieces or fewer, not just the queens off", () => {
    expect(isEndgamePosition(ROOK_ENDGAME_FEN)).toBe(true);
    expect(isEndgamePosition("4k3/r7/8/3b4/8/8/2N5/R5K1 w - - 0 40")).toBe(
      true,
    );
    expect(isEndgamePosition(QUEENLESS_FEN)).toBe(false);
    expect(isEndgamePosition(MIDDLEGAME_FEN)).toBe(false);
  });
});

describe("endgameType", () => {
  it("names the endgame from the pieces left", () => {
    expect(endgameType(PAWN_ENDGAME_FEN)).toBe("pawn");
    expect(endgameType(ROOK_ENDGAME_FEN)).toBe("rook");
    expect(endgameType("4k3/8/8/3b4/8/8/2N5/6K1 w - - 0 40")).toBe("minor");
    expect(endgameType("4k3/r7/8/3b4/8/8/2N5/R5K1 w - - 0 40")).toBe(
      "rookMinor",
    );
    expect(endgameType("4k3/q7/8/8/8/8/8/Q5K1 w - - 0 40")).toBe("queen");
    expect(endgameType("4k3/q7/8/8/8/8/8/R5K1 w - - 0 40")).toBe("other");
  });
});

describe("diagnoseEndgame", () => {
  it("compares results with the eval at the start of the endgame", () => {
    const games = [
      // Entered +3, won.
      makeGame({ evals: flat(41, 3), endgameFrom: 30 }),
      // Entered +3, drawn.
      makeGame({
        evals: [...flat(31, 3), ...flat(10, 0)],
        endgameFrom: 30,
        result: "1/2-1/2",
      }),
      // Entered −3, saved.
      makeGame({ evals: flat(41, -3), endgameFrom: 30, result: "1/2-1/2" }),
      // Never reached an endgame.
      makeGame({ evals: flat(41, 0), result: "0-1" }),
    ];
    const result = diagnoseEndgame(games, "kiddo", { now: NOW });

    expect(result.games).toBe(4);
    expect(result.endgameGames).toBe(3);
    expect(result.winningEntries).toMatchObject({
      games: 2,
      convertedPct: 50,
      pointsDropped: 0.5,
    });
    expect(result.losingEntries).toMatchObject({ games: 1, savedPct: 100 });
    expect(result.byType).toEqual([
      expect.objectContaining({ id: "rook", games: 3 }),
    ]);
  });

  it("works from Black's side", () => {
    const game = makeGame({
      evals: flat(41, -3),
      endgameFrom: 30,
      result: "0-1",
      white: "Opp",
    });
    const result = diagnoseEndgame([game], "kiddo", { now: NOW });
    expect(result.winningEntries).toMatchObject({
      games: 1,
      convertedPct: 100,
    });
  });

  it("rates costly moves before and in the endgame", () => {
    // White's move at ply 34 (move 18, endgame) drops +3 → −1.
    const evals = [...flat(35, 3), ...flat(6, -1)];
    const game = makeGame({ evals, endgameFrom: 30, result: "0-1" });
    const result = diagnoseEndgame([game], "kiddo", { now: NOW });

    expect(result.rates.endgame).toMatchObject({ moves: 5, costly: 1 });
    expect(result.rates.before).toMatchObject({ moves: 5, costly: 0 });
    expect(result.leadsLost).toEqual([
      expect.objectContaining({
        phase: "endgame",
        moveNum: 18,
        result: "loss",
      }),
    ]);
  });

  it("places a lead lost before the endgame and a flagged win", () => {
    const thrown = makeGame({
      evals: [...flat(25, 3), ...flat(16, 0)], // drop at ply 24 (move 13)
      endgameFrom: 30,
      result: "1/2-1/2",
    });
    const flagged = makeGame({
      evals: flat(41, 4),
      endgameFrom: 30,
      result: "0-1",
      termination: "Opp won on time",
    });
    const { leadsLost, leadGames } = diagnoseEndgame(
      [thrown, flagged],
      "kiddo",
      { now: NOW },
    );
    expect(leadGames).toBe(2);
    expect(leadsLost.map((l) => l.phase).sort()).toEqual(["before", "clock"]);
  });

  it("names how a won position was drawn without one bad move", () => {
    const drawn = (termination) =>
      makeGame({
        evals: flat(41, 6),
        endgameFrom: 30,
        result: "1/2-1/2",
        termination,
      });
    const { leadsLost } = diagnoseEndgame(
      [
        drawn("Game drawn by timeout vs insufficient material"),
        drawn("Game drawn by stalemate"),
        drawn("Game drawn by repetition"),
        drawn("Game drawn by agreement"),
      ],
      "kiddo",
      { now: NOW },
    );
    expect(leadsLost.map((l) => l.phase).sort()).toEqual([
      "clock",
      "drift",
      "repetition",
      "stalemate",
    ]);
  });

  it("doesn't blame an endgame blunder for a lead already gone", () => {
    // +3 drifts to 0 over moves 13–15 (no single costly move), then White
    // blunders in the endgame from 0 to −4.
    const evals = [
      ...flat(25, 3),
      2.4,
      2.4,
      1.6,
      1.6,
      0.8,
      0.8,
      ...flat(6, 0),
      ...flat(4, -4), // White's move at ply 36
    ];
    const game = makeGame({ evals, endgameFrom: 30, result: "0-1" });
    const { leadsLost, rates } = diagnoseEndgame([game], "kiddo", {
      now: NOW,
    });
    expect(leadsLost[0].phase).toBe("drift");
    expect(rates.endgame.costly).toBe(1);
  });

  it("leaves decided positions out of the costly-move rates", () => {
    const game = makeGame({
      evals: [...flat(35, 8), ...flat(6, 5)],
      endgameFrom: 30,
    });
    const { rates } = diagnoseEndgame([game], "kiddo", { now: NOW });
    expect(rates.endgame.moves).toBe(0);
    expect(rates.before.moves).toBe(0);
  });

  it("counts a game under every endgame type it passed through", () => {
    const game = makeGame({
      evals: [...flat(37, 3), ...flat(4, -1)], // costly at ply 36
      endgameFrom: 30,
      endgameFen: (ply) => (ply < 34 ? ROOK_ENDGAME_FEN : PAWN_ENDGAME_FEN),
      result: "0-1",
    });
    const { byType } = diagnoseEndgame([game], "kiddo", { now: NOW });
    expect(byType).toEqual([
      expect.objectContaining({ id: "pawn", games: 1, moves: 3, costly: 1 }),
      expect.objectContaining({ id: "rook", games: 1, moves: 2, costly: 0 }),
    ]);
  });

  it("calls the endgame fine when it isn't worse than the rest", () => {
    const games = Array.from({ length: 5 }, () =>
      makeGame({ evals: flat(41, 3), endgameFrom: 30 }),
    );
    expect(diagnoseEndgame(games, "kiddo", { now: NOW }).verdict).toBe("fine");
    expect(
      diagnoseEndgame(games.slice(0, 2), "kiddo", { now: NOW }).verdict,
    ).toBe("insufficient");
  });

  it("blames technique or the clock when endgame leads slip", () => {
    const slip = (extra) =>
      makeGame({
        evals: [...flat(35, 3), ...flat(6, -1)],
        endgameFrom: 30,
        result: "0-1",
        ...extra,
      });
    const calm = Array.from({ length: 5 }, () => slip());
    expect(diagnoseEndgame(calm, "kiddo", { now: NOW }).verdict).toBe(
      "technique",
    );

    // 15+10, White's clock 20 s from move 15 on: every endgame move is in
    // time trouble.
    const pgn = Array.from(
      { length: 20 },
      (_, i) =>
        `${i + 1}. x {[%clk 0:${i < 14 ? "10:00" : "00:20"}]} y {[%clk 0:10:00]}`,
    ).join(" ");
    const rushed = Array.from({ length: 5 }, () =>
      slip({ pgn, timeControl: "900+10" }),
    );
    const result = diagnoseEndgame(rushed, "kiddo", { now: NOW });
    expect(result.costly).toMatchObject({ clocked: 5, pressure: 5 });
    expect(result.verdict).toBe("time");
  });

  it("skips games outside the window or without eval history", () => {
    const old = makeGame({ evals: flat(41, 3), endgameFrom: 30 });
    old.headers.Date = "2026.01.01";
    const broken = makeGame({ evals: flat(41, 3), endgameFrom: 30 });
    broken.analysis.evalHistory = [];
    const result = diagnoseEndgame([old, broken], "kiddo", {
      now: NOW,
      sinceDays: 30,
    });
    expect(result.games).toBe(0);
  });
});
