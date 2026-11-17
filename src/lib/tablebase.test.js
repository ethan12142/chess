import { describe, expect, it } from "vitest";

import { countPieces, tablebaseCard } from "@/lib/tablebase";

// Shapes match real responses from tablebase.lichess.ovh/standard.
const KPK = "8/5k2/8/3K4/8/8/4P3/8 w - - 0 1";

describe("countPieces", () => {
  it("counts kings and pawns", () => {
    expect(countPieces(KPK)).toBe(3);
    expect(
      countPieces("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"),
    ).toBe(32);
  });
});

describe("tablebaseCard", () => {
  it("reports a win for the side to move with the winning moves", () => {
    const card = tablebaseCard(
      {
        category: "win",
        dtm: 31,
        moves: [
          { san: "e4", category: "loss" },
          { san: "Ke5", category: "loss" },
          { san: "Kc5", category: "draw" },
        ],
      },
      KPK,
    );
    expect(card.favors).toBe("w");
    expect(card.text).toBe(
      "完美殘局資料庫：輪到白方走，白方必勝（最快約 16 步將死）。正確的走法：e4、Ke5。",
    );
  });

  it("names the only move that holds a draw", () => {
    const card = tablebaseCard(
      {
        category: "draw",
        dtm: null,
        moves: [
          { san: "Kd8", category: "draw" },
          { san: "Kf8", category: "win" },
        ],
      },
      "4k3/8/4K3/4P3/8/8/8/8 b - - 0 1",
    );
    expect(card.favors).toBeNull();
    expect(card.text).toContain("唯一守和的走法是 Kd8");
  });

  it("credits the opponent when the side to move is lost", () => {
    const card = tablebaseCard(
      { category: "loss", dtm: -20, moves: [{ san: "Kf8", category: "win" }] },
      "4k3/8/4K3/4P3/8/8/8/8 b - - 0 1",
    );
    expect(card.favors).toBe("w");
    expect(card.text).toContain("黑方必敗");
    expect(card.text).toContain("最頑強的防守是 Kf8");
  });

  it("ignores unknown or missing results", () => {
    expect(tablebaseCard(null, KPK)).toBeNull();
    expect(tablebaseCard({ category: "unknown", moves: [] }, KPK)).toBeNull();
  });
});
