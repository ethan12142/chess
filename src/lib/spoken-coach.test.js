import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import { buildHints } from "@/lib/critical-moment";
import {
  feedbackLine,
  gameOverLine,
  hintLine,
  resultLine,
  sanToSpeech,
  speakableText,
  turnLine,
} from "@/lib/spoken-coach";

describe("sanToSpeech", () => {
  it.each([
    ["Nf3", "馬走到 f3"],
    ["exd5", "兵吃 d5"],
    ["Qxf7#", "后吃 f7，將死！"],
    ["Bb5+", "象走到 b5，將軍"],
    ["O-O", "王車短易位"],
    ["O-O-O", "王車長易位"],
    ["e8=Q", "兵走到 e8，升變成后"],
    ["Nbd2", "馬走到 d2"],
    ["e4", "兵走到 e4"],
  ])("%s → %s", (san, spoken) => {
    expect(sanToSpeech(san)).toBe(spoken);
  });
});

describe("speakableText", () => {
  it("turns notation in a sentence into words and drops move numbers", () => {
    expect(speakableText("答案是 Nf3。對手上一步 1... exd5 很強")).toBe(
      "答案是 馬走到 f3。對手上一步 兵吃 d5 很強",
    );
  });

  it("leaves bare squares and markdown-free text alone", () => {
    expect(speakableText("**動 e2 的兵**")).toBe("動 e2 的兵");
  });
});

const moment = (overrides) => ({
  san: "Qh5",
  verdict: "mistake",
  winBefore: 55,
  winAfter: 30,
  critical: null,
  bestSan: "Nf3",
  hintsUsed: 0,
  ...overrides,
});

describe("coach lines", () => {
  it("keeps the simple register free of percentages", () => {
    const simple = feedbackLine({ moment: moment(), simple: true });
    expect(simple).not.toMatch(/%/);
    expect(simple).toContain("左邊的按鈕");
    expect(feedbackLine({ moment: moment(), simple: false })).toContain("55%");
  });

  it("keeps the best move back after a mistake until revealed, praises a solved critical move", () => {
    expect(resultLine({ moment: moment(), simple: true })).toBe(
      "這步不太好。想想看，對手下一步想做什麼？",
    );
    expect(resultLine({ moment: moment(), simple: false })).not.toContain(
      "馬走到 f3",
    );
    expect(resultLine({ moment: moment(), simple: true, reveal: true })).toBe(
      "這步不太好。最好的下法是馬走到 f3。",
    );
    expect(
      resultLine({
        moment: moment({ verdict: "best", critical: "clear-best", san: "Nf3" }),
        simple: true,
      }),
    ).toBe("太棒了！你找到好棋了！");
    expect(
      resultLine({ moment: moment({ verdict: "good" }), simple: true }),
    ).toBe("");
  });

  it("says whose turn it is only in the simple register", () => {
    expect(turnLine({ phase: "your-turn", simple: true })).toBe("換你了。");
    expect(turnLine({ phase: "your-turn", simple: false })).toBe("");
    expect(
      turnLine({
        phase: "critical",
        critical: { kind: "only-move" },
        simple: false,
      }),
    ).toContain("只有一步好棋");
  });

  it("announces the result for the student's side", () => {
    const mate = new Chess();
    for (const san of ["f3", "e5", "g4", "Qh4#"]) mate.move(san);
    expect(
      gameOverLine({ game: mate, playerColor: "black", simple: true }),
    ).toBe("你贏了！好厲害！");
    expect(
      gameOverLine({ game: mate, playerColor: "white", simple: false }),
    ).toContain("這盤輸了");
  });

  it("gives shorter hints in the simple register", () => {
    const fen = new Chess().fen();
    const hints = buildHints(fen, "g1f3");
    const say = (level, simple) =>
      hintLine({ level, hints, fen, bestUci: "g1f3", simple });
    expect(say(2, true)).toBe("動 g1 的馬。");
    expect(say(3, true)).toBe("照著棋盤上的黃色箭頭走。");
    expect(say(3, false)).toContain("馬走到 f3");
  });
});
