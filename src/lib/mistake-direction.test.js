import { describe, expect, it } from "vitest";

import { mistakeDirection } from "@/lib/mistake-direction";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("mistakeDirection", () => {
  it("says nothing after a good move", () => {
    expect(
      mistakeDirection({
        fen: START,
        san: "e4",
        bestSan: "e4",
        refutationSan: [],
        verdict: "best",
      }),
    ).toEqual([]);
  });

  it("points at the hole and the kind of move, never the move itself", () => {
    // White to move; the black knight on e5 hangs to d4xe5.
    const fen = "rnbqkb1r/pppppppp/8/4n3/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 3";
    const lines = mistakeDirection({
      fen,
      san: "Nf3",
      bestSan: "dxe5",
      refutationSan: ["Nxf3+"],
      verdict: "mistake",
    });
    const text = lines.map((l) => l.text).join("");
    expect(text).toContain("可以吃掉你在 f3 的馬");
    expect(text).toContain("值得吃的子");
    expect(text).not.toContain("dxe5");
    expect(text).not.toContain("e5");
  });

  it("notices the right piece on the wrong square", () => {
    const lines = mistakeDirection({
      fen: START,
      san: "Na3",
      bestSan: "Nc3",
      refutationSan: ["e5"],
      verdict: "inaccuracy",
    });
    expect(lines.at(-1).text).toContain("你動的那顆馬是對的");
  });
});
