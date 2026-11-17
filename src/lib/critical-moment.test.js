import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import {
  assessCriticalMoment,
  assessPlayedMove,
  buildHints,
  lineWin,
  shouldOfferTakeback,
  startPlyBefore,
} from "@/lib/critical-moment";

const line = (scoreCp, pv = ["e2e4"], extra = {}) => ({
  scoreCp,
  isMate: false,
  mateIn: null,
  pv,
  ...extra,
});

describe("lineWin", () => {
  it("maps cp and mates to the side to move's win %", () => {
    expect(lineWin(line(0))).toBeCloseTo(50);
    expect(lineWin(line(300))).toBeGreaterThan(70);
    expect(lineWin({ isMate: true, mateIn: 2 })).toBe(100);
    expect(lineWin({ isMate: true, mateIn: -3 })).toBe(0);
    expect(lineWin(undefined)).toBeNull();
  });
});

describe("assessCriticalMoment", () => {
  it("flags an only-move position", () => {
    const result = assessCriticalMoment([line(50), line(-250), line(-300)]);
    expect(result).toMatchObject({ critical: true, kind: "only-move" });
  });

  it("flags a smaller gap when the player is clearly better", () => {
    const result = assessCriticalMoment([line(250), line(130)]);
    expect(result).toMatchObject({ critical: true, kind: "keep-advantage" });
  });

  it("stays quiet when several moves are about equal", () => {
    expect(assessCriticalMoment([line(30), line(20), line(10)]).critical).toBe(
      false,
    );
  });

  it("stays quiet in decided positions and with a single move", () => {
    expect(assessCriticalMoment([line(1500), line(1000)]).critical).toBe(false);
    expect(assessCriticalMoment([line(-1500), line(-2500)]).critical).toBe(
      false,
    );
    expect(assessCriticalMoment([line(50)]).critical).toBe(false);
  });
});

describe("assessPlayedMove", () => {
  const beforeLines = [line(100, ["g1f3"]), line(0, ["b1c3"])];

  it("the engine's top move is best", () => {
    expect(
      assessPlayedMove({ beforeLines, afterLine: line(-90), playedUci: "g1f3" })
        .verdict,
    ).toBe("best");
  });

  it("grades by win-probability drop, flipping the opponent's score", () => {
    // +1.00 for us before; opponent at +2.00 after → we're at −2.00.
    const result = assessPlayedMove({
      beforeLines,
      afterLine: line(200),
      playedUci: "a2a3",
    });
    expect(result.drop).toBeGreaterThan(25);
    expect(result.verdict).toBe("blunder");
    expect(shouldOfferTakeback(result)).toBe(true);
  });

  it("small losses are just good moves", () => {
    const result = assessPlayedMove({
      beforeLines,
      afterLine: line(-80),
      playedUci: "b1c3",
    });
    expect(result.verdict).toBe("good");
    expect(shouldOfferTakeback(result)).toBe(false);
  });
});

describe("startPlyBefore", () => {
  it("backs up two full moves, keeping the same side to move", () => {
    expect(startPlyBefore(35)).toBe(31);
    expect(startPlyBefore(36)).toBe(32);
    expect(startPlyBefore(2)).toBe(0);
    expect(startPlyBefore(3)).toBe(1);
  });
});

describe("buildHints", () => {
  // A real coached game: 19.Bxf6 left White's queen on d3 en prise.
  const fen = (() => {
    const g = new Chess();
    g.loadPgn(
      "1. d4 f5 2. Bf4 Nf6 3. e3 g6 4. Nf3 Bg7 5. Bd3 O-O 6. O-O Nc6 7. Nbd2 b6 8. c4 e6 9. Bg5 h6 10. Bh4 g5 11. Nxg5 hxg5 12. Bxg5 Bb7 13. h4 Nb4 14. Qe2 Nxd3 15. Qxd3 c5 16. h5 Qe8 17. h6 Bh8 18. e4 fxe4 19. Bxf6",
    );
    return g.fen();
  })();

  it("escalates: kind of move → which piece → the move with an arrow", () => {
    const hints = buildHints(fen, "e4d3");
    expect(hints).toHaveLength(3);
    expect(hints[0].text).toContain("吃掉對手的后");
    expect(hints[1].text).toContain("e4 的兵");
    expect(hints[2].text).toContain("exd3");
    expect(hints[2].arrow).toEqual({ startSquare: "e4", endSquare: "d3" });
  });

  it("describes quiet moves and checks", () => {
    const start = new Chess().fen();
    expect(buildHints(start, "e2e4")[0].text).toContain("安靜");
    expect(
      buildHints("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", "a1a8")[0].text,
    ).toContain("將");
  });

  it("returns nothing for a missing or illegal move", () => {
    expect(buildHints(new Chess().fen(), null)).toEqual([]);
    expect(buildHints(new Chess().fen(), "e2e5")).toEqual([]);
  });
});
