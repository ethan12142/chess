import { describe, expect, it } from "vitest";

import {
  diagnoseMiddlegame,
  tagMiddlegameMoves,
  untaggedMiddlegameMoves,
} from "@/lib/middlegame-diagnosis";

const DATE = "2026.12.01";
const NOW = new Date(2026, 11, 10).getTime();

// One full move = White ply + Black ply. Moves 1..n, the player is White.
const move = (moveNum, side, extra = {}) => ({
  moveNum,
  side,
  cpLost: 10,
  winPercentLoss: 1,
  categories: undefined,
  ...extra,
});

const losing = (extra = {}) => ({
  cpLost: 200,
  winPercentLoss: 20,
  isError: true,
  categories: [{ id: "unclassified" }],
  ...extra,
});

// Builds a game of `fullMoves` moves where `whiteMoves[n]` overrides White's
// move n; Black's moves are harmless.
const makeGame = ({ fullMoves = 30, whiteMoves = {}, pgn, timeControl }) => {
  const moveSummary = [];
  for (let n = 1; n <= fullMoves; n++) {
    moveSummary.push(move(n, "w", whiteMoves[n]));
    moveSummary.push(move(n, "b"));
  }
  return {
    id: Math.random().toString(),
    createdAt: NOW,
    headers: {
      White: "Kiddo",
      Black: "Opp",
      Date: DATE,
      TimeControl: timeControl,
    },
    pgn,
    analysis: { moveSummary },
  };
};

// PGN clock comments for every ply: White's clock per move from `white`,
// Black always on 10:00.
const clockPgn = (white) =>
  white
    .map(
      (s, i) =>
        `${i + 1}. x {[%clk 0:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}]} y {[%clk 0:10:00]}`,
    )
    .join(" ");

describe("diagnoseMiddlegame", () => {
  it("counts only the player's own moves 15–25 and splits causes", () => {
    const game = makeGame({
      whiteMoves: {
        10: losing(), // outside the window
        15: losing({ categories: [{ id: "hanging-piece" }] }),
        16: losing({ categories: [{ id: "missed-fork" }] }),
        18: losing(),
        20: losing(),
        22: losing(),
        26: losing(), // outside the window
      },
    });
    const result = diagnoseMiddlegame([game], "kiddo", { now: NOW });

    expect(result.games).toBe(1);
    expect(result.movesInRange).toBe(11);
    expect(result.losingMoves).toBe(5);
    expect(result.causes).toEqual({
      timePressure: 0,
      tactical: 2,
      positional: 3,
    });
    expect(result.verdict).toBe("positional");
    expect(result.themes.map((t) => t.id).sort()).toEqual([
      "hanging-piece",
      "missed-fork",
    ]);
    expect(result.themes[0].label).not.toMatch(/[a-h][1-8]/);
  });

  it("ignores moves in already-decided positions and small slips", () => {
    const game = makeGame({
      whiteMoves: {
        15: losing({ winPercentLoss: 1 }), // +9 → +7
        16: { cpLost: 50, winPercentLoss: 4 }, // only "Good"
      },
    });
    const result = diagnoseMiddlegame([game], "kiddo", { now: NOW });
    expect(result.losingMoves).toBe(0);
    expect(result.verdict).toBeNull();
  });

  it("puts time pressure first and spots rushed moves with time left", () => {
    // 15+10: pressure below 90 s. White's clock after each move.
    const white = Array.from({ length: 30 }, (_, i) => 900 - i * 10);
    white[19] = 60; // move 20 started at 890-…; ends low → move 21 in pressure
    white[20] = 50;
    white[16] = white[15] + 10 - 2; // move 17 played in 2 s
    const game = makeGame({
      timeControl: "900+10",
      pgn: clockPgn(white),
      whiteMoves: {
        17: losing({ categories: [{ id: "walked-into-pin" }] }),
        21: losing({ categories: [{ id: "hanging-piece" }] }),
      },
    });
    const result = diagnoseMiddlegame([game], "kiddo", { now: NOW });

    expect(result.clockedLosingMoves).toBe(2);
    expect(result.causes.timePressure).toBe(1);
    expect(result.causes.tactical).toBe(1);
    expect(result.rushedLosingMoves).toBe(1);
  });

  it("tags untagged inaccuracies itself and compares phases", () => {
    const game = makeGame({
      fullMoves: 25,
      whiteMoves: {
        // An inaccuracy with no stored categories and no PVs → positional.
        15: {
          cpLost: 100,
          winPercentLoss: 8,
          preFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
          fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
          bestPv: [],
          refutationPv: [],
          quality: "Inaccuracy",
        },
      },
    });
    const result = diagnoseMiddlegame([game], "kiddo", { now: NOW });
    expect(result.causes.positional).toBe(1);
    const middle = result.phases.find((p) => p.id === "middlegame");
    expect(middle).toMatchObject({ moves: 11, losingMoves: 1, rate: 9 });
    expect(result.phases.find((p) => p.id === "late").moves).toBe(0);
  });

  it("respects the recency window and skips other players' games", () => {
    const old = makeGame({ whiteMoves: { 15: losing() } });
    old.headers.Date = "2025.01.01";
    const other = makeGame({ whiteMoves: { 15: losing() } });
    other.headers.White = "Someone";
    const result = diagnoseMiddlegame([old, other], "kiddo", {
      sinceDays: 30,
      now: NOW,
    });
    expect(result.games).toBe(0);
    expect(result.losingMoves).toBe(0);
  });
});

describe("batch tagging", () => {
  it("lists untagged losing moves once, then serves them from the cache", () => {
    const inaccuracy = {
      cpLost: 100,
      winPercentLoss: 8,
      preFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      bestPv: [],
      refutationPv: [],
      quality: "Inaccuracy",
    };
    const game = makeGame({
      whiteMoves: { 10: inaccuracy, 16: inaccuracy, 17: losing() },
    });
    game.id = "batch-test-game";

    const pending = untaggedMiddlegameMoves([game], "kiddo", { now: NOW });
    expect(pending.map((p) => p.key)).toEqual(["batch-test-game:30"]);

    tagMiddlegameMoves(pending);
    expect(untaggedMiddlegameMoves([game], "kiddo", { now: NOW })).toEqual([]);
    expect(diagnoseMiddlegame([game], "kiddo", { now: NOW }).losingMoves).toBe(
      2,
    );
  });
});
