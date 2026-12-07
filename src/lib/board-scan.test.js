import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import { describeScan, scanPosition } from "./board-scan";

const after = (moves) => {
  const chess = new Chess();
  let last = null;
  for (const m of moves) last = chess.move(m);
  return { fen: chess.fen(), last: { to: last.to, san: last.san } };
};

describe("scanPosition", () => {
  it("names what the opponent's last move attacks", () => {
    // 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4?? 4.Nxe5 Qg5: queen hits e5 knight and g2.
    const { fen, last } = after([
      "e4",
      "e5",
      "Nf3",
      "Nc6",
      "Bc4",
      "Nd4",
      "Nxe5",
      "Qg5",
    ]);
    const scan = scanPosition(fen, last);
    expect(scan.lastMove).toEqual({ san: "Qg5", piece: "q" });
    expect(scan.lastMoveHits.map((h) => h.square)).toEqual(
      expect.arrayContaining(["e5", "g2"]),
    );
    expect(scan.threatened.map((t) => t.square)).toContain("e5");
  });

  it("finds an undefended enemy piece and counts checks and captures", () => {
    const { fen, last } = after(["e4", "e5", "Nf3", "Qh4"]);
    const scan = scanPosition(fen, last);
    expect(scan.targets).toContainEqual({
      square: "h4",
      piece: "q",
      reason: "undefended",
    });
    expect(scan.captures).toBeGreaterThan(0);
  });

  it("reports cheaper attackers even when defended", () => {
    // White bishop on d3 defended by queen, attacked by pawn from e4.
    const fen = "rnbqkbnr/pppp1ppp/8/8/4p3/3B4/PPPP1PPP/RNBQK1NR w KQkq - 0 3";
    const scan = scanPosition(fen);
    expect(scan.threatened).toContainEqual({
      square: "d3",
      piece: "b",
      reason: "cheaper-attacker",
      attacker: "p",
    });
  });

  it("suggests the least active piece in a quiet position", () => {
    const { fen, last } = after(["d4", "d5"]);
    const scan = scanPosition(fen, last);
    expect(scan.threatened).toEqual([]);
    expect(scan.targets).toEqual([]);
    const lines = describeScan(scan);
    expect(lines.some((l) => l.text.includes("計畫棋"))).toBe(true);
    expect(scan.passive.moves).toBe(0);
  });

  it("flags check first", () => {
    const { fen, last } = after(["e4", "f5", "Qh5"]);
    const lines = describeScan(scanPosition(fen, last));
    expect(lines[0].text).toContain("將軍");
  });

  it("never mentions a move to play", () => {
    const { fen, last } = after(["e4", "e5", "Nf3", "Qh4"]);
    const text = describeScan(scanPosition(fen, last))
      .map((l) => l.text)
      .join("\n");
    expect(text).not.toMatch(/Nxh4/);
  });
});
