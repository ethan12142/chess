import { describe, expect, it } from "vitest";

import {
  analyzePosition,
  buildCoachInsights,
  classifyLineMotifs,
} from "@/lib/position-coach";

describe("analyzePosition — material", () => {
  it("reports even material in the starting position", () => {
    const fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const report = analyzePosition(fen);
    expect(report.material.diff).toBe(0);
  });
});

describe("analyzePosition — hanging pieces", () => {
  it("flags an undefended knight attacked by the queen", () => {
    const fen = "4k3/8/8/3n4/8/8/4K3/3Q4 b - - 0 1";
    const report = analyzePosition(fen);
    expect(report.hanging.b).toHaveLength(1);
    expect(report.hanging.b[0]).toMatchObject({ square: "d5", piece: "n" });
  });
});

describe("analyzePosition — king safety", () => {
  it("rates a king with no castling rights stuck in the center as exposed", () => {
    const fen = "r3k2r/8/8/8/8/8/8/4K3 w - - 0 1";
    const report = analyzePosition(fen);
    expect(report.king.w.castled).toBe(false);
    expect(report.king.w.canStillCastle).toBe(false);
    expect(report.king.w.rating).toBe("exposed");
  });

  it("rates a castled king with a full pawn shield as solid", () => {
    const fen =
      "rnbqk2r/pppp1ppp/5n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 w kq - 6 5";
    const report = analyzePosition(fen);
    expect(report.king.w.castled).toBe(true);
    expect(report.king.w.shieldCount).toBe(3);
    expect(report.king.w.rating).toBe("solid");
  });
});

describe("analyzePosition — pawn structure", () => {
  it("detects an isolated pawn with no neighbors", () => {
    const fen = "4k3/8/8/8/3P4/8/8/4K3 w - - 0 1";
    const report = analyzePosition(fen);
    expect(report.pawnStructure.w.isolated).toEqual(["d4"]);
    expect(report.pawnStructure.w.passed).toEqual(["d4"]);
  });

  it("detects doubled pawns on the same file", () => {
    const fen = "4k3/8/8/8/3P4/8/3P4/4K3 w - - 0 1";
    const report = analyzePosition(fen);
    expect(report.pawnStructure.w.doubled).toEqual(["d"]);
  });
});

describe("classifyLineMotifs", () => {
  it("returns an empty list when there is no PV", () => {
    expect(classifyLineMotifs("4k3/8/8/8/8/8/4K3/8 w - - 0 1", [])).toEqual([]);
  });

  it("labels a simple capture", () => {
    const fen = "4k3/8/8/3n4/4P3/8/8/4K3 w - - 0 1";
    const motifs = classifyLineMotifs(fen, ["e4d5"]);
    expect(motifs).toContain("captures the Knight");
  });

  it("labels a royal knight fork with check", () => {
    const fen = "r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1";
    const motifs = classifyLineMotifs(fen, ["b5c7"]);
    expect(motifs).toContain("delivers check");
    expect(
      motifs.some(
        (m) => m.startsWith("forks the") && m.includes("King") && m.includes("Rook"),
      ),
    ).toBe(true);
  });
});

describe("buildCoachInsights", () => {
  it("surfaces the opponent's hanging piece as an attack target", () => {
    // Black to move; White's knight on d5 is undefended and attacked by the queen.
    const fen = "4k3/8/8/3N4/8/8/4K3/3q4 b - - 0 1";
    const { attackTargets } = buildCoachInsights(fen);
    expect(attackTargets.some((t) => t.includes("d5"))).toBe(true);
  });

  it("surfaces our own hanging piece as something to watch out for", () => {
    // White to move; White's own knight on d5 is hanging to the black queen.
    const fen = "4k3/8/8/3N4/8/8/4K3/3q4 w - - 0 1";
    const { watchOutFor } = buildCoachInsights(fen);
    expect(watchOutFor.some((t) => t.includes("d5"))).toBe(true);
  });
});
