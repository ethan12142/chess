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
 * Socratic hint after a wrong move in the opening trainer. The model sees the
 * engine's best line and the reply that punishes the student's move so it
 * points the right way, but must not reveal the move, the piece or the square.
 * @param {{
 *   openingName: string,
 *   line: string[],
 *   side: "white"|"black",
 *   san: string,
 *   lossCp: number,
 *   humanShare: number|null,
 *   bestLineSan: string[],
 *   refutationSan: string[],
 *   fen: string,
 *   elo?: number,
 * }} context
 */
export const buildMoveHintPrompt = ({
  openingName,
  line,
  side,
  san,
  lossCp,
  humanShare,
  bestLineSan,
  refutationSan,
  fen,
  elo = 1500,
}) => {
  const sideZh = side === "white" ? "白方" : "黑方";
  const share =
    humanShare === null || humanShare === undefined
      ? "資料庫裡幾乎沒人這樣走"
      : `這個分數段有 ${Math.round(humanShare * 100)}% 的人這樣走`;
  return [
    `你是一位西洋棋開局教練，學生約 ${elo} 分，執${sideZh}，正在練「${openingName || "開局"}」。`,
    languageInstruction(),
    "",
    `學生在 ${numbered(line) || "開局第一步"} 之後走了 ${san}，Stockfish 認為這步吃虧約 ${(lossCp / 100).toFixed(1)} 兵（${share}）。學生還沒看答案，想自己再想一次。`,
    "",
    "要求：",
    "- 絕對不可以說出最佳著、要動哪一顆棋子、要走到哪一格，也不可以說出對手的應對著法。",
    `- 先用一句話點出 ${san} 的問題方向（例如忽略了對手的威脅、違反了這個開局的典型原則、太早動某類子），但不要講出具體著法。`,
    "- 再用 1–2 個引導問題，帶學生想這個開局在這裡的典型想法（例如：中心誰在控制？哪個子還沒出動？對手下一步想做什麼？）。",
    "- 不要條列、不要標題，像坐在旁邊說話，總共不超過 4 句。",
    "- 只能依據下面的事實，不可以自己加入任何著法或評估分數。",
    "",
    "事實（只給你參考，不能透露給學生）：",
    `- 走這步之前的局面 FEN：${fen}`,
    bestLineSan.length > 0
      ? `- Stockfish 最佳變化：${bestLineSan.join(" ")}`
      : null,
    refutationSan.length > 0
      ? `- 學生這步之後，對手最好的應對：${refutationSan.join(" ")}`
      : null,
  ]
    .filter((entry) => entry !== null)
    .join("\n");
};

/**
 * @param {{ context: object, provider: 'google'|'openai', apiKey: string, model?: string }} options
 * @returns {Promise<string>}
 */
export const hintOpeningMove = async ({ context, provider, apiKey, model }) =>
  generate({
    prompt: buildMoveHintPrompt(context),
    fen: context.fen,
    provider,
    apiKey,
    model,
    maxTokens: 400,
  });

// The default OpenAI teacher prompt asks for candidate moves inline, which
// would leak hidden answers; these prompts carry their own rules instead.
const COACH_SYSTEM_PROMPT =
  "You are a chess coach. Follow the user's instructions exactly, including any rule about what not to reveal.";

const generate = async ({
  prompt,
  fen,
  provider,
  apiKey,
  model,
  maxTokens = 1200,
}) => {
  const text =
    provider === "google"
      ? await generateGoogleText({ prompt, apiKey, model })
      : await sendChatMessage({
          messages: [{ role: "user", content: prompt }],
          fen,
          apiKey,
          model,
          systemPrompt: COACH_SYSTEM_PROMPT,
          maxTokens,
        });
  const trimmed = (text || "").trim();
  if (!trimmed) throw new Error("AI 沒有回覆，請再試一次。");
  return trimmed;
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
}) =>
  generate({ prompt: buildPlanPrompt(context), fen, provider, apiKey, model });
