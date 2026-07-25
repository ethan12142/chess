import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import { categorizeMistake, tagGame } from "@/lib/mistake-tagger";

describe("categorizeMistake — walked into ...", () => {
  it("flags a newly hanging piece left by the move", () => {
    // White knight b1 walks into c3, attacked (undefended) by the black queen on a5.
    const preFen = "4k3/8/8/q7/8/8/8/1N2K3 w - - 0 1";
    const g = new Chess(preFen);
    g.move({ from: "b1", to: "c3" });
    const fen = g.fen();

    const entry = {
      side: "w",
      preFen,
      fen,
      refutationPv: ["a5c3"],
      resultIsMate: false,
      resultMateIn: null,
      bestPv: [],
      bestIsMate: false,
      bestMateIn: null,
      quality: "Blunder",
    };

    const categories = categorizeMistake(entry);
    expect(categories.some((c) => c.id === "hanging-piece")).toBe(true);
    expect(categories[0].id).toBe("hanging-piece");
  });

  it("flags walking a rook into a knight fork", () => {
    // White rook steps from a2 to a1, walking into a fork: ...Nc2+ hits the
    // king on e1 and the rook on a1 at once.
    const preFen = "4k3/8/8/8/1n6/8/R7/4K3 w - - 0 1";
    const g = new Chess(preFen);
    g.move({ from: "a2", to: "a1" });
    const fen = g.fen();

    const entry = {
      side: "w",
      preFen,
      fen,
      refutationPv: ["b4c2"],
      resultIsMate: false,
      resultMateIn: null,
      bestPv: [],
      bestIsMate: false,
      bestMateIn: null,
      quality: "Blunder",
    };

    const categories = categorizeMistake(entry);
    expect(categories.some((c) => c.id === "walked-into-fork")).toBe(true);
  });
});

describe("categorizeMistake — missed ...", () => {
  it("flags a missed royal knight fork", () => {
    const preFen = "r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1";

    const entry = {
      side: "w",
      preFen,
      fen: preFen,
      refutationPv: [],
      resultIsMate: false,
      resultMateIn: null,
      bestPv: ["b5c7"],
      bestIsMate: false,
      bestMateIn: null,
      quality: "Mistake",
    };

    const categories = categorizeMistake(entry);
    expect(categories.some((c) => c.id === "missed-fork")).toBe(true);
  });

  it("falls back to unclassified when no rule matches", () => {
    const fen = "4k3/8/8/8/8/8/8/4K3 w - - 0 1";
    const entry = {
      side: "w",
      preFen: fen,
      fen,
      refutationPv: [],
      resultIsMate: false,
      resultMateIn: null,
      bestPv: [],
      bestIsMate: false,
      bestMateIn: null,
      quality: "Mistake",
    };

    const categories = categorizeMistake(entry);
    expect(categories).toHaveLength(1);
    expect(categories[0].id).toBe("unclassified");
  });
});

describe("tagGame", () => {
  it("only tags entries where isError is true", () => {
    const fen = "4k3/8/8/8/8/8/8/4K3 w - - 0 1";
    const moveSummary = [
      { isError: false, san: "e4" },
      {
        isError: true,
        side: "w",
        preFen: fen,
        fen,
        refutationPv: [],
        resultIsMate: false,
        resultMateIn: null,
        bestPv: [],
        bestIsMate: false,
        bestMateIn: null,
        quality: "Blunder",
        san: "Qxh7??",
      },
    ];

    const tagged = tagGame(moveSummary);
    expect(tagged[0].categories).toBeUndefined();
    expect(tagged[1].categories).toBeDefined();
    expect(tagged[1].categories.length).toBeGreaterThan(0);
  });
});
