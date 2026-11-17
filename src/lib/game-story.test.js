import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import {
  buildGameStory,
  findTurningPoints,
  winProbability,
} from "@/lib/game-story";

/**
 * Build a minimal analyzeFullGame-shaped report from SAN moves and the
 * White-perspective eval (pawns) after each move.
 */
const makeReport = (sans, evalsAfter, overrides = {}) => {
  const game = new Chess();
  const moveHistory = [];
  const moveSummary = sans.map((san, index) => {
    const preFen = game.fen();
    const move = game.move(san);
    moveHistory.push({ san, fen: game.fen(), from: move.from, to: move.to });
    const side = index % 2 === 0 ? "w" : "b";
    return {
      san,
      fen: game.fen(),
      preFen,
      from: move.from,
      to: move.to,
      side,
      moveNum: Math.floor(index / 2) + 1,
      quality: "Good",
      qualityEmoji: "👍",
      cpLost: 0,
      bestSan: null,
      isError: false,
      bestPv: [],
      bestIsMate: false,
      bestMateIn: null,
      refutationPv: [],
      resultIsMate: false,
      resultMateIn: null,
      ...overrides[index],
    };
  });
  const evalHistory = [
    { moveIndex: 0, score: 0.2 },
    ...evalsAfter.map((score, index) => ({ moveIndex: index + 1, score })),
  ];
  return {
    report: {
      moveSummary,
      evalHistory,
      white: { accuracy: 90 },
      black: { accuracy: 40 },
    },
    moveHistory,
  };
};

describe("winProbability", () => {
  it("is 50% at equality and symmetric", () => {
    expect(winProbability(0)).toBeCloseTo(50);
    expect(winProbability(3) + winProbability(-3)).toBeCloseTo(100);
    expect(winProbability(10)).toBeGreaterThan(95);
  });
});

describe("findTurningPoints", () => {
  it("ignores swings that don't change the likely result", () => {
    // +8 → +5 for White is still completely winning.
    const { report } = makeReport(["e4", "e5", "Nf3"], [8, 8, 5]);
    expect(findTurningPoints(report)).toHaveLength(0);
  });

  it("keeps the biggest swings, in move order", () => {
    const { report } = makeReport(
      ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6"],
      // 2.Nf3 drops White to −2; 3...Nf6 throws Black's edge away (+4).
      [0.3, 0.3, -2, -2, -2, 4],
    );
    const tps = findTurningPoints(report);
    expect(tps.map((t) => t.san)).toEqual(["Nf3", "Nf6"]);
    expect(tps[1].side).toBe("b");
    expect(tps[1].winBefore).toBeGreaterThan(tps[1].winAfter);
    // With room for one, the bigger swing wins.
    expect(findTurningPoints(report, { max: 1 })[0].san).toBe("Nf6");
  });
});

describe("buildGameStory", () => {
  const SCHOLARS = ["e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6", "Qxf7#"];
  const { report, moveHistory } = makeReport(
    SCHOLARS,
    [0.3, 0.3, 0.2, 0.3, 0.1, 10, 10],
    {
      5: { quality: "Blunder", isError: true, bestSan: "g6", cpLost: 1000 },
    },
  );
  const story = buildGameStory(report, moveHistory);

  it("finds the blunder as the turning point", () => {
    expect(story.turningPoints).toHaveLength(1);
    const [tp] = story.turningPoints;
    expect(tp.label).toBe("3... Nf6");
    expect(tp.bestSan).toBe("g6");
    expect(tp.outcome.zh).toBe("白方已經勝勢");
  });

  it("writes a summary covering the turning point, result and accuracy", () => {
    expect(story.summary.zh).toContain("轉折出現在第 3 回合，黑方走 Nf6");
    expect(story.summary.zh).toContain("更好的是 g6");
    expect(story.summary.zh).toContain("白方在第 4 回合以 Qxf7# 將死對手");
    expect(story.summary.zh).toContain("準確率：白方 90%，黑方 40%");
    expect(story.result.kind).toBe("checkmate");
    expect(story.summary.en).toContain("checkmate on move 4");
  });

  it("produces grounding facts for the AI rewrite", () => {
    expect(
      story.facts.some((f) => f.startsWith("轉折點：第 3 回合黑方走 Nf6")),
    ).toBe(true);
    expect(story.facts.some((f) => f.startsWith("結果："))).toBe(true);
  });

  it("names the most common mistake theme when a piece was left hanging", () => {
    // 2...Qh4?? walks the queen into Nxh4.
    const hung = makeReport(["e4", "e5", "Nf3", "Qh4"], [0.3, 0.3, 0.3, 9], {
      3: { quality: "Blunder", isError: true },
    });
    const s = buildGameStory(hung.report, hung.moveHistory);
    expect(s.summary.zh).toContain("黑方最常見的失誤是「留下沒有保護的子」");
    expect(s.turningPoints[0].reason.zh).toContain("后");
  });

  it("says so when the game had no swings", () => {
    const quiet = makeReport(["e4", "e5", "Nf3", "Nc6"], [0.3, 0.3, 0.3, 0.3]);
    const s = buildGameStory(quiet.report, quiet.moveHistory);
    expect(s.turningPoints).toHaveLength(0);
    expect(s.summary.zh).toContain("沒有出現大的勝負轉折");
    expect(s.result.kind).toBe("unfinished");
  });

  it("returns null without analysis", () => {
    expect(buildGameStory(null)).toBeNull();
  });
});
