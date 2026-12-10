/**
 * The AI coach's middlegame plan for the position where an opening drill
 * left book. The model gets only verified facts: the moves played, the
 * opening name, Stockfish's eval and best line, and the rule-based position
 * features. It is told not to invent concrete moves beyond that line, so
 * the chess content comes from the engine and the model explains the ideas.
 */

import { sendChatMessage } from "./ai";
import { languageInstruction } from "./coach-language";
import { generateGoogleText } from "./google-ai";

const numbered = (line) =>
  line
    .map((san, ply) => (ply % 2 === 0 ? `${ply / 2 + 1}.${san}` : san))
    .join(" ");

/**
 * @param {{
 *   openingName: string,
 *   line: string[],
 *   side: "white"|"black",
 *   evalText: string,
 *   bestLineSan: string[],
 *   features: {title: string, text: string}[],
 *   elo?: number,
 * }} context
 */
export const buildPlanPrompt = ({
  openingName,
  line,
  side,
  evalText,
  bestLineSan,
  features,
  elo = 1500,
}) => {
  const sideZh = side === "white" ? "白方" : "黑方";
  const facts = features
    .slice(0, 5)
    .map((feature) => `- ${feature.title}：${feature.text}`)
    .join("\n");
  return `你是一位西洋棋教練，學生約 ${elo} 分，執${sideZh}，剛練完一段開局，現在剛進入中局。

開局：${openingName || "（未知）"}
棋步：${numbered(line)}
Stockfish 評估（從學生的角度）：${evalText}
Stockfish 建議的後續：${bestLineSan.length > 0 ? bestLineSan.join(" ") : "（無）"}
局面特徵（程式判斷，可信）：
${facts || "- （無）"}

請用 4–6 個重點，講解這個局面接下來的中局計畫：
1. 兵型是什麼樣子、這種結構通常的計畫（例如少數兵攻擊、中心突破、王翼進攻）。
2. 學生這方的子力該往哪裡調、要瞄準什麼目標。
3. 對手典型的反擊計畫，學生要小心什麼。
4. 如果評估對學生不利，指出問題出在開局的哪裡。

規則：只能引用上面給的棋步和 Stockfish 的後續，不要自己編造新的具體變化；講想法和計畫即可。內容精簡，適合這個分數的學生。
${languageInstruction()}`;
};

/**
 * @param {{ context: object, provider: 'google'|'openai', apiKey: string, model?: string, fen: string }} options
 * @returns {Promise<string>}
 */
export const explainOpeningPlan = async ({
  context,
  fen,
  provider,
  apiKey,
  model,
}) => {
  const prompt = buildPlanPrompt(context);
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
  if (!trimmed) throw new Error("AI 沒有回覆，請再試一次。");
  return trimmed;
};
