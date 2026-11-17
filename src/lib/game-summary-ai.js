/**
 * Optional AI rewrite of the template game summary (game-story.js).
 *
 * The model only gets the verified facts list plus the template draft, and
 * is told not to add moves or evaluations of its own — so the polish is in
 * the prose, never in the chess content.
 */

import { sendChatMessage } from "./ai";
import { generateGoogleText } from "./google-ai";

/**
 * @param {{ facts: string[], summary: { zh: string } }} story buildGameStory's result
 */
export const buildSummaryPrompt = (story) =>
  [
    "你是一位國際象棋教練，要為學生和家長寫一段本局總結。",
    "",
    "要求：",
    "- 繁體中文，一段，120–180 字。",
    "- 依時間順序：開局 → 關鍵轉折 → 結果，最後一句給一個具體的學習重點。",
    "- 只能使用下面「事實」裡的內容。不可以加入任何事實裡沒有的著法、回合數、評估或勝率。",
    "- 著法用原本的代數記譜（例如 Bxf6），回合數照抄。",
    "- 語氣精闢、具體，像教練講評，不要條列、不要標題、不要客套話。",
    "",
    "事實：",
    ...story.facts.map((fact) => `- ${fact}`),
    "",
    "草稿（可以改寫，但不能增加新事實）：",
    story.summary.zh,
  ].join("\n");

/**
 * Rewrite the summary with the user's configured AI provider.
 * @param {{ story: object, provider: 'google'|'openai', apiKey: string, model?: string, fen?: string }} options
 * @returns {Promise<string>} the rewritten summary
 */
export const polishGameSummary = async ({
  story,
  provider,
  apiKey,
  model,
  fen = "",
}) => {
  const prompt = buildSummaryPrompt(story);
  const text =
    provider === "google"
      ? await generateGoogleText({ prompt, apiKey, model })
      : await sendChatMessage({
          messages: [{ role: "user", content: prompt }],
          fen,
          apiKey,
          model,
        });
  const trimmed = (text || "").trim();
  if (!trimmed) throw new Error("AI returned an empty summary.");
  return trimmed;
};
