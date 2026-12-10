import { describe, expect, it, vi } from "vitest";

vi.mock("./ai", () => ({ sendChatMessage: vi.fn(async () => " plan ") }));
vi.mock("./google-ai", () => ({ generateGoogleText: vi.fn(async () => "") }));
vi.mock("./coach-language", () => ({
  languageInstruction: () => "用繁體中文回答。",
}));

const {
  buildMoveHintPrompt,
  buildPlanPrompt,
  explainOpeningPlan,
  hintOpeningMove,
} = await import("./opening-plan-ai");

const context = {
  openingName: "D37 Queen's Gambit Declined",
  line: ["d4", "d5", "c4", "e6", "Nc3", "Nf6"],
  side: "white",
  evalText: "+0.30",
  bestLineSan: ["Bg5", "Be7"],
  features: [{ title: "中心控制", text: "白方多控制兩格中心。" }],
  elo: 1700,
};

describe("buildPlanPrompt", () => {
  it("includes the verified facts and the no-invention rule", () => {
    const prompt = buildPlanPrompt(context);
    expect(prompt).toContain("1.d4 d5 2.c4 e6 3.Nc3 Nf6");
    expect(prompt).toContain("執白方");
    expect(prompt).toContain("+0.30");
    expect(prompt).toContain("Bg5 Be7");
    expect(prompt).toContain("中心控制：白方多控制兩格中心。");
    expect(prompt).toContain("不要自己編造");
    expect(prompt).toContain("用繁體中文回答。");
  });
});

describe("explainOpeningPlan", () => {
  it("trims the reply and rejects an empty one", async () => {
    await expect(
      explainOpeningPlan({
        context,
        fen: "x",
        provider: "openai",
        apiKey: "k",
      }),
    ).resolves.toBe("plan");
    await expect(
      explainOpeningPlan({
        context,
        fen: "x",
        provider: "google",
        apiKey: "k",
      }),
    ).rejects.toThrow("AI 沒有回覆");
  });
});

const hintContext = {
  openingName: "D08 Albin Countergambit",
  line: ["d4", "d5", "c4", "e5", "dxe5", "d4"],
  side: "white",
  san: "e3",
  lossCp: 52,
  humanShare: 0.12,
  bestLineSan: ["Nf3", "Nc6"],
  refutationSan: ["Bb4+"],
  fen: "rnbqkbnr/ppp2ppp/8/4P3/2Pp4/8/PP2PPPP/RNBQKBNR w KQkq - 0 4",
  elo: 1700,
};

describe("buildMoveHintPrompt", () => {
  it("gives the hidden facts and forbids revealing the move", () => {
    const prompt = buildMoveHintPrompt(hintContext);
    expect(prompt).toContain("1.d4 d5 2.c4 e5 3.dxe5 d4");
    expect(prompt).toContain("走了 e3");
    expect(prompt).toContain("0.5 兵");
    expect(prompt).toContain("12%");
    expect(prompt).toContain("Nf3 Nc6");
    expect(prompt).toContain("Bb4+");
    expect(prompt).toContain("絕對不可以說出最佳著");
  });

  it("handles an unknown move share and empty lines", () => {
    const prompt = buildMoveHintPrompt({
      ...hintContext,
      humanShare: null,
      bestLineSan: [],
      refutationSan: [],
    });
    expect(prompt).toContain("幾乎沒人這樣走");
    expect(prompt).not.toContain("Stockfish 最佳變化");
  });
});

describe("hintOpeningMove", () => {
  it("returns the trimmed reply", async () => {
    await expect(
      hintOpeningMove({ context: hintContext, provider: "openai", apiKey: "k" }),
    ).resolves.toBe("plan");
  });
});
