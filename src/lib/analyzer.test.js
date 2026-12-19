import { Chess } from "chess.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { analyzeFullGame } from "@/lib/analyzer";

// Engine results keyed by FEN; filled per test.
const engineScores = new Map();

vi.mock("@/lib/stockfish.js", () => ({
  getStockfishEngine: () => ({
    analyze: async (fen) =>
      engineScores.get(fen) ?? {
        scoreCp: null,
        isMate: false,
        mateIn: null,
        bestMove: null,
        pv: [],
      },
  }),
}));

const cp = (scoreCp, bestMove = null) => ({
  scoreCp,
  isMate: false,
  mateIn: null,
  bestMove,
  pv: bestMove ? [bestMove] : [],
});
const mate = (mateIn, bestMove) => ({
  scoreCp: null,
  isMate: true,
  mateIn,
  bestMove,
  pv: [bestMove],
});

/** Play SANs, registering each resulting position's engine result. */
const playGame = (sans, results) => {
  const game = new Chess();
  engineScores.set(game.fen(), results[0]);
  return sans.map((san, index) => {
    const move = game.move(san);
    engineScores.set(game.fen(), results[index + 1]);
    return { san, fen: game.fen(), from: move.from, to: move.to };
  });
};

beforeEach(() => engineScores.clear());

describe("analyzeFullGame — accuracy", () => {
  it("gives near-perfect accuracy for small cp losses", async () => {
    // Scores are from the side to move. Each move loses ~10–25cp.
    const history = playGame(
      ["e4", "e5", "Nf3", "Nc6"],
      [cp(30), cp(-20), cp(35), cp(-15), cp(30)],
    );
    const report = await analyzeFullGame(history, 1);
    expect(report.white.accuracy).toBeGreaterThan(90);
    expect(report.black.accuracy).toBeGreaterThan(90);
  });

  it("punishes a blunder that swings the game", async () => {
    // 2...Qh4?? hangs the queen: White to move is suddenly +9.
    const history = playGame(
      ["e4", "e5", "Nf3", "Qh4"],
      [cp(30), cp(-30), cp(30), cp(-30), cp(900)],
    );
    const report = await analyzeFullGame(history, 1);
    expect(report.black.accuracy).toBeLessThan(60);
    expect(report.white.accuracy).toBeGreaterThan(90);
    expect(report.moveSummary[3].quality).toBe("Blunder");
  });
});

describe("analyzeFullGame — checkmate", () => {
  it("scores the mating move as best and the move allowing it as a blunder", async () => {
    // Scholar's mate. After 3...Nf6 White (to move) mates in 1. The final
    // position has no engine score at all, like real Stockfish.
    const history = playGame(
      ["e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6", "Qxf7#"],
      [
        cp(30),
        cp(-30),
        cp(30),
        cp(-30),
        cp(30),
        cp(-30),
        mate(1, "h5f7"),
        undefined,
      ],
    );
    const report = await analyzeFullGame(history, 1);
    const [, , , , , nf6, qxf7] = report.moveSummary;
    expect(nf6.quality).toBe("Blunder");
    expect(qxf7.quality).toBe("Brilliant");
    expect(qxf7.winPercentLoss).toBe(0);
    expect(report.white.accuracy).toBeGreaterThan(90);
  });
});

describe("analyzeFullGame — set-up start position", () => {
  it("analyzes from the given position, Black to move first", async () => {
    const start = new Chess();
    start.move("e4");
    const startFen = start.fen();
    engineScores.set(startFen, cp(-30));
    const history = ["e5", "Nf3", "Qh4"].map((san, index) => {
      const move = start.move(san);
      engineScores.set(start.fen(), [cp(30), cp(-30), cp(900)][index]);
      return { san, fen: start.fen(), from: move.from, to: move.to };
    });
    const report = await analyzeFullGame(history, 1, null, { startFen });
    expect(report.moveSummary.map((m) => [m.side, m.moveNum])).toEqual([
      ["b", 1],
      ["w", 2],
      ["b", 2],
    ]);
    expect(report.moveSummary[0].preFen).toBe(startFen);
    expect(report.moveSummary[2].quality).toBe("Blunder");
  });
});
