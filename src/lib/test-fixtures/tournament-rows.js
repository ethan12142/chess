// Shared fixture for the tournament report and export tests: an archived-
// game row (summarizeArchivedGame shape) with a real move list and made-up
// evals.

import { Chess } from "chess.js";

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
export const makeRow = (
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
    for (let index = from; index < evals.length; index++) evals[index] = value;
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
