import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import {
  coachedMistakeEntries,
  retagCoachedMistakes,
} from "@/lib/coached-mistakes";

// 1. e4 d5 — White to move. 2. Qg4?? hangs the queen to ...Bxg4.
const afterE4D5 = () => {
  const g = new Chess();
  g.move("e4");
  g.move("d5");
  return g.fen();
};

const blunder = (overrides = {}) => ({
  fen: afterE4D5(),
  moveNumber: 2,
  side: "w",
  san: "Qg4",
  uci: "d1g4",
  verdict: "blunder",
  winBefore: 55,
  winAfter: 5,
  drop: 50,
  bestSan: "exd5",
  bestLineSan: ["exd5", "Qxd5"],
  refutationSan: ["Bxg4"],
  bestPv: ["e4d5", "d8d5"],
  refutationPv: ["c8g4"],
  hintsUsed: 0,
  retried: true,
  line: ["e4", "d5"],
  thoughts: "  想把后出動  ",
  ...overrides,
});

describe("coachedMistakeEntries", () => {
  it("keeps a taken-back blunder, tagged like an analyzed move", () => {
    const [entry] = coachedMistakeEntries([blunder()]);
    expect(entry).toMatchObject({
      san: "Qg4",
      side: "w",
      moveNum: 2,
      preFen: afterE4D5(),
      isError: true,
      verdict: "blunder",
      quality: "Blunder",
      retried: true,
      answerRevealed: false,
      thoughts: "想把后出動",
      winPercentLoss: 50,
    });
    expect(entry.categories.map((c) => c.id)).toContain("hanging-piece");
    expect(entry.lastMove).toMatchObject({ san: "d5", label: "1... d5" });
  });

  it("keeps inaccuracies, skips good moves played without help", () => {
    const entries = coachedMistakeEntries([
      blunder({ verdict: "inaccuracy" }),
      blunder({ san: "exd5", uci: "e4d5", verdict: "best" }),
    ]);
    expect(entries.map((e) => e.verdict)).toEqual(["inaccuracy"]);
  });

  it("keeps a revealed answer as a non-error card, not a weakness", () => {
    const [entry] = coachedMistakeEntries([
      blunder({ san: "exd5", uci: "e4d5", verdict: "best", hintsUsed: 3 }),
    ]);
    expect(entry.isError).toBe(false);
    expect(entry.answerRevealed).toBe(true);
    expect(entry.categories.at(-1).id).toBe("needed-answer");
    expect(entry.categories.some((c) => c.id === "hanging-piece")).toBe(false);
  });

  it("keeps one entry per position and move — the last try", () => {
    const entries = coachedMistakeEntries([
      blunder({ verdict: "mistake" }),
      blunder({ verdict: "blunder", retried: false }),
    ]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ verdict: "blunder", retried: false });
  });

  it("leaves out moves the main-line analysis already flagged", () => {
    const mainLine = [{ preFen: afterE4D5(), san: "Qg4", isError: true }];
    expect(coachedMistakeEntries([blunder()], mainLine)).toEqual([]);
  });

  it("rebuilds engine lines from SAN for logs saved before raw PVs", () => {
    const [entry] = coachedMistakeEntries([
      blunder({ bestPv: undefined, refutationPv: undefined }),
    ]);
    expect(entry.bestPv).toEqual(["e4d5", "d8d5"]);
    expect(entry.refutationPv).toEqual(["c8g4"]);
  });

  it("names black's side as 'b'", () => {
    const g = new Chess();
    g.move("e4");
    const [entry] = coachedMistakeEntries([
      blunder({
        fen: g.fen(),
        moveNumber: 1,
        side: "b",
        san: "f6",
        uci: "f7f6",
        bestPv: ["e7e5"],
        refutationPv: ["d2d4"],
        line: ["e4"],
      }),
    ]);
    expect(entry.side).toBe("b");
    expect(entry.lastMove.label).toBe("1. e4");
  });

  it("skips moments that don't replay", () => {
    expect(coachedMistakeEntries([blunder({ uci: "a1a8" })])).toEqual([]);
  });
});

describe("retagCoachedMistakes", () => {
  it("re-runs tagging on stored entries", () => {
    const entries = coachedMistakeEntries([blunder()]).map((e) => ({
      ...e,
      categories: [],
    }));
    const [retagged] = retagCoachedMistakes(entries);
    expect(retagged.categories.map((c) => c.id)).toContain("hanging-piece");
  });
});
