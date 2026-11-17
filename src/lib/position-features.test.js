import { describe, expect, it } from "vitest";

import { buildPositionFeatures } from "@/lib/position-features";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const cardOf = (result, key) => result.cards.find((c) => c.key === key);

describe("buildPositionFeatures — phases", () => {
  it("treats the starting position as an opening with balanced cards", () => {
    const result = buildPositionFeatures(START);
    expect(result.phase).toBe("opening");
    expect(cardOf(result, "material").favors).toBeNull();
    expect(cardOf(result, "development").favors).toBeNull();
    expect(cardOf(result, "tactics")).toBeUndefined();
  });

  it("detects an endgame and swaps king safety for king activity", () => {
    const fen = "8/5k2/8/3K4/8/8/4P3/8 w - - 0 50";
    const result = buildPositionFeatures(fen);
    expect(result.phase).toBe("endgame");
    expect(cardOf(result, "kingSafety")).toBeUndefined();
    expect(cardOf(result, "kingActivity").favors).toBe("w");
    expect(cardOf(result, "center")).toBeUndefined();
  });

  it("reports checkmate instead of cards", () => {
    const fen = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3";
    const result = buildPositionFeatures(fen);
    expect(result.gameOver.textEn).toMatch(/Black wins/);
    expect(result.cards).toHaveLength(0);
  });
});

describe("buildPositionFeatures — individual concepts", () => {
  it("credits the side ahead in development", () => {
    // White: Nf3, Bc4, Nc3, castled; Black has only played pawn moves.
    const fen =
      "rnbqkbnr/ppp2ppp/3p4/4p3/2B1P3/2N2N2/PPPP1PPP/R1BQ1RK1 b kq - 1 5";
    const card = cardOf(buildPositionFeatures(fen), "development");
    expect(card.favors).toBe("w");
    expect(card.text).toContain("已易位");
  });

  it("credits center control to the side with central pawns", () => {
    const fen = "rnbqkbnr/ppp2ppp/3p4/8/3PP3/8/PPP2PPP/RNBQKBNR b KQkq - 0 3";
    const card = cardOf(buildPositionFeatures(fen), "center");
    expect(card.favors).toBe("w");
    expect(card.textEn).toContain("pawns on d4 and e4");
  });

  it("finds isolated and doubled pawns", () => {
    const fen = "4k3/pp3ppp/8/8/3P4/8/PP3PPP/4K3 w - - 0 30";
    const card = cardOf(buildPositionFeatures(fen), "pawnStructure");
    expect(card.favors).toBe("b");
    expect(card.textEn).toContain("isolated d4");
  });

  it("values an advanced passed pawn", () => {
    const fen = "6k1/5ppp/3P4/8/8/8/5PPP/6K1 w - - 0 40";
    const card = cardOf(buildPositionFeatures(fen), "passedPawns");
    expect(card.favors).toBe("w");
    expect(card.text).toContain("d6");
  });

  it("notices the bishop pair", () => {
    const fen = "r3k2r/ppp2ppp/2n5/8/8/2B2B2/PPP2PPP/R3K2R w KQkq - 0 15";
    const card = cardOf(buildPositionFeatures(fen), "bishopPair");
    expect(card.favors).toBe("w");
  });

  it("recognises a knight outpost", () => {
    // Nd5 supported by e4, no black c/e pawns left to kick it.
    const fen = "r4rk1/pp3ppp/3p4/3N4/4P3/8/PPP2PPP/R4RK1 w - - 0 20";
    const card = cardOf(buildPositionFeatures(fen), "outposts");
    expect(card.favors).toBe("w");
    expect(card.textEn).toContain("knight on d5");
  });

  it("rewards rooks on open files and the 7th rank", () => {
    const fen = "6k1/1R3ppp/8/8/8/8/5PPP/6K1 w - - 0 30";
    const card = cardOf(buildPositionFeatures(fen), "files");
    expect(card.favors).toBe("w");
    expect(card.text).toContain("第 7 橫排");
  });

  it("flags a piece that can be captured right now", () => {
    // White to move; the black knight on d5 is undefended and attacked.
    const fen = "4k3/8/8/3n4/8/8/8/3QK3 w - - 0 1";
    const result = buildPositionFeatures(fen);
    const card = cardOf(result, "tactics");
    expect(card.favors).toBe("w");
    expect(card.textEn).toContain("White can take");
    expect(result.cards[0].key).toBe("tactics");
  });

  it("flags an exposed king with missing shield pawns", () => {
    const fen = "r1bq1rk1/ppp2p2/2n4p/3p4/3P4/2NB1Q2/PPP2PPP/R4RK1 w - - 0 14";
    const card = cardOf(buildPositionFeatures(fen), "kingSafety");
    expect(card.favors).toBe("w");
    expect(card.text).toContain("黑方王（g8）");
  });
});

describe("buildPositionFeatures — engine eval", () => {
  // From the reference screenshot: White is up a rook and a pawn, but Black
  // has perpetual check, so Stockfish says 0.00.
  const PERPETUAL =
    "r6k/p1p1Qp1p/2pp4/4P3/6q1/2PB2Pb/P1P2P1P/R3R1K1 w - - 0 19";

  it("explains when the eval disagrees with material", () => {
    const result = buildPositionFeatures(PERPETUAL, {
      evalScore: { cp: 0, mate: null },
    });
    const gap = cardOf(result, "evalGap");
    expect(gap.favors).toBe("b");
    expect(gap.text).toContain("白方多 6 分");
    expect(gap.text).toContain("評估是 0.0");
    expect(result.cards[0].key).toBe("evalGap");
    expect(result.verdict.text).toBe("局面大致均勢。");
  });

  it("omits the gap card when there is no eval", () => {
    const result = buildPositionFeatures(PERPETUAL);
    expect(cardOf(result, "evalGap")).toBeUndefined();
    expect(result.verdict).toBeNull();
  });

  it("announces a forced mate and names the winner in the verdict", () => {
    const result = buildPositionFeatures(PERPETUAL, {
      evalScore: { cp: null, mate: -3 },
    });
    expect(cardOf(result, "evalGap").title).toBe("強制殺棋");
    expect(result.verdict.favors).toBe("b");
  });

  it("gives reasons in the verdict", () => {
    const fen = "6k1/1R3ppp/8/8/8/8/5PPP/6K1 w - - 0 30";
    const result = buildPositionFeatures(fen, {
      evalScore: { cp: 450, mate: null },
    });
    expect(result.verdict.favors).toBe("w");
    expect(result.verdict.text).toMatch(/^白方勝勢，主要來自/);
  });
});

describe("buildPositionFeatures — mate in one", () => {
  // After 1.e4 e5 2.Bc4 Nc6 3.Qh5 — Black to move, Qxf7# is threatened.
  const AFTER_QH5 =
    "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3";

  it("warns about a mate threat and puts it first", () => {
    const result = buildPositionFeatures(AFTER_QH5);
    const card = cardOf(result, "mateThreat");
    expect(card.favors).toBe("w");
    expect(card.text).toContain("白方威脅下一步走 Qxf7# 將死");
    expect(result.cards[0].key).toBe("mateThreat");
  });

  it("flags the outnumbered f7 pawn", () => {
    const card = cardOf(buildPositionFeatures(AFTER_QH5), "tactics");
    expect(card.text).toContain("兵（f7）");
  });

  it("points out a mate the side to move can deliver", () => {
    // ...after 3...Nf6?? it's White's move.
    const fen =
      "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";
    const card = cardOf(buildPositionFeatures(fen), "mateThreat");
    expect(card.title).toBe("一步將殺");
    expect(card.text).toContain("Qxf7#");
  });

  it("stays quiet in normal positions", () => {
    expect(cardOf(buildPositionFeatures(START), "mateThreat")).toBeUndefined();
  });
});
