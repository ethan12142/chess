import { describe, expect, it, vi } from "vitest";

vi.mock("./ai", () => ({ sendChatMessage: vi.fn(async () => " plan ") }));
vi.mock("./google-ai", () => ({ generateGoogleText: vi.fn(async () => "") }));
vi.mock("./coach-language", () => ({
  languageInstruction: () => "用繁體中文回答。",
}));

const { buildPlanPrompt, explainOpeningPlan } =
  await import("./opening-plan-ai");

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
