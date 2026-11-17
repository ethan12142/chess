import { describe, expect, it } from "vitest";

import { buildGuidePrompt, buildMomentPrompt } from "@/lib/sparring-ai";

const moment = {
  fen: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
  moveNumber: 3,
  side: "w",
  san: "a3",
  verdict: "inaccuracy",
  winBefore: 55,
  winAfter: 48,
  critical: "only-move",
  bestSan: "Bb5",
  bestLineSan: ["Bb5", "a6", "Ba4"],
  refutationSan: ["Nf6", "Nc3"],
  thoughts: "我想防止 Bb4",
};

describe("buildMomentPrompt", () => {
  it("passes only engine facts plus the student's thoughts", () => {
    const prompt = buildMomentPrompt(moment, 1500);
    expect(prompt).toContain("Bb5 a6 Ba4");
    expect(prompt).toContain("Nf6 Nc3");
    expect(prompt).toContain("我想防止 Bb4");
    expect(prompt).toContain("不可以自己加入");
    expect(prompt).toContain("55% → 48%");
    expect(prompt).toContain("絕對不要換算");
  });

  it("asks a guiding question when the student wrote nothing", () => {
    expect(buildMomentPrompt({ ...moment, thoughts: "" })).toContain(
      "先問一句引導的問題",
    );
  });
});

describe("buildGuidePrompt", () => {
  it("gives the model the engine line but forbids revealing it", () => {
    const prompt = buildGuidePrompt({
      fen: moment.fen,
      side: "b",
      kind: "keep-advantage",
      lastOpponentSan: "Bxf6",
      bestLineSan: ["exd3", "Bxe8"],
      thoughts: "",
    });
    expect(prompt).toContain("絕對不可以說出最佳著");
    expect(prompt).toContain("對手上一步：Bxf6");
    expect(prompt).toContain("exd3 Bxe8");
    expect(prompt).toContain("執黑方");
  });
});
