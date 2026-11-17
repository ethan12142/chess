import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import { buildMyMoveCard, detectFork } from "@/lib/intelligence";

describe("detectFork", () => {
  it("does not flag a fork when the only extra target is a defended piece (check + defended piece)", () => {
    // White knight on c7 checks the king on e8 and also attacks the rook on
    // a8 — but the rook is defended by the queen on a4 along the a-file, so
    // capturing it after the king moves just trades the knight for nothing.
    const fen = "r3k3/2N5/8/8/q7/8/8/4K3 w - - 0 1";
    expect(detectFork(new Chess(fen), "w", "c7")).toBeNull();
  });

  it("does not flag a fork when both attacked pieces are defended", () => {
    const fen = "4k3/8/4p3/1p1b4/n7/8/8/3Q2K1 w - - 0 1";
    expect(detectFork(new Chess(fen), "w", "d1")).toBeNull();
  });

  it("flags a genuine fork when both attacked pieces are undefended", () => {
    const fen = "4k3/8/8/3b4/n7/8/8/3Q2K1 w - - 0 1";
    const fork = detectFork(new Chess(fen), "w", "d1");
    expect(fork).not.toBeNull();
    expect(fork.targets.map((t) => t.piece).sort()).toEqual(["b", "n"]);
  });

  it("still flags a royal fork (check + undefended piece)", () => {
    const fen = "r3k3/2N5/8/8/8/8/8/4K3 w - - 0 1";
    const fork = detectFork(new Chess(fen), "w", "c7");
    expect(fork).not.toBeNull();
    expect(fork.targets.map((t) => t.piece).sort()).toEqual(["k", "r"]);
  });
});

describe("buildMyMoveCard — mate scores", () => {
  // 1.e4 e5 2.Bc4 Nc6 3.Qh5, Black to move.
  const AFTER_QH5 =
    "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3";
  const AFTER_NF6 =
    "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";

  it("calls walking into a mate in one a blunder, not 'Good'", () => {
    const card = buildMyMoveCard(
      AFTER_QH5,
      "Nf6",
      {
        scoreCp: -30,
        isMate: false,
        mateIn: null,
        bestMove: "g7g6",
        pv: ["g7g6"],
      },
      {
        scoreCp: null,
        isMate: true,
        mateIn: 1,
        bestMove: "h5f7",
        pv: ["h5f7"],
      },
    );
    expect(card.quality).toBe("Blunder");
    expect(card.suggestion.bestMove).toBe("g6");
  });

  it("calls delivering checkmate the best move even with no engine score", () => {
    const card = buildMyMoveCard(
      AFTER_NF6,
      "Qxf7#",
      {
        scoreCp: null,
        isMate: true,
        mateIn: 1,
        bestMove: "h5f7",
        pv: ["h5f7"],
      },
      { scoreCp: null, isMate: false, mateIn: null, bestMove: null, pv: [] },
    );
    expect(card.quality).toBe("Brilliant");
  });
});
