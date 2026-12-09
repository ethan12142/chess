/**
 * The AI coach's explanation of one coached-play moment. The model gets only
 * engine-verified facts (the move played, the best move and its line, the
 * line that punishes the played move, win probabilities) plus what the
 * student said they were thinking — and is told not to add moves of its
 * own, so the chess content always comes from Stockfish, never the model.
 */

import { sendChatMessage } from "./ai";
import { languageInstruction } from "./coach-language";
import { VERDICT_LABELS } from "./critical-moment";
import { generateGoogleText } from "./google-ai";

const pct = (value) => (value === null ? "?" : `${Math.round(value)}%`);

/**
 * @param {object} moment the sparring hook's result for one move
 * @param {number} [elo] the student's approximate rating
 */
export const buildMomentPrompt = (moment, elo = 1500) => {
  const side = moment.side === "w" ? "白方" : "黑方";
  const facts = [
    `學生執${side}，第 ${moment.moveNumber} 回合。局面 FEN：${moment.fen}`,
    moment.critical
      ? moment.critical === "only-move"
        ? "這是關鍵局面：最佳著明顯比其他著法好（幾乎只有一步好棋）。"
        : "這是關鍵局面：學生佔優，需要下對才能保持優勢。"
      : null,
    `學生下了 ${moment.san}（${VERDICT_LABELS[moment.verdict] ?? "?"}），勝率 ${pct(moment.winBefore)} → ${pct(moment.winAfter)}。`,
    moment.san === moment.bestSan
      ? null
      : `引擎最佳著：${moment.bestSan}，主要變化：${moment.bestLineSan.join(" ")}`,
    moment.refutationSan.length
      ? `學生這步之後，對手最好的應對：${moment.refutationSan.join(" ")}`
      : null,
  ].filter(Boolean);

  const thoughts = (moment.thoughts || "").trim();

  return [
    `你是一位一對一陪練的西洋棋教練，學生大約 ${elo} 分。`,
    languageInstruction(),
    "",
    "要求：",
    "- 3–5 句，像教練坐在旁邊講話，不要標題、不要條列。",
    thoughts
      ? "- 先回應學生自己說的想法：哪裡想對了、漏看了什麼。"
      : "- 學生沒有寫下想法，先問一句引導的問題，再解釋。",
    "- 說明為什麼最佳著好、學生那步的問題在哪（具體的威脅、棋子、格子）。",
    "- 只能使用下面「事實」裡的著法與變化，不可以自己加入任何其他著法、變化或評估數字。",
    "- 局面好壞只用事實裡的勝率百分比描述（例如「勝率從 63% 掉到 52%」），絕對不要換算或寫成 +0.63 這類評估分數。",
    "- 最後一句給一個這類局面可以帶走的思考習慣。",
    "",
    "事實：",
    ...facts.map((fact) => `- ${fact}`),
    "",
    thoughts ? `學生下這步前寫下的想法：「${thoughts}」` : "學生沒有寫下想法。",
  ].join("\n");
};

/**
 * @param {{ moment: object, elo?: number, provider: 'google'|'openai', apiKey: string, model?: string }} options
 * @returns {Promise<string>}
 */
export const explainMoment = async ({
  moment,
  elo,
  provider,
  apiKey,
  model,
}) => {
  const prompt = buildMomentPrompt(moment, elo);
  const text =
    provider === "google"
      ? await generateGoogleText({ prompt, apiKey, model })
      : await sendChatMessage({
          messages: [{ role: "user", content: prompt }],
          fen: moment.fen,
          apiKey,
          model,
        });
  const trimmed = (text || "").trim();
  if (!trimmed) throw new Error("AI 沒有回覆，請再試一次。");
  return trimmed;
};

/**
 * Guiding questions *before* the student moves in a critical position. The
 * model sees the engine's line so its questions point the right way, but
 * must not reveal the move or the piece — the student still finds it.
 * @param {{ fen: string, side: 'w'|'b', kind: string, lastOpponentSan: string|null, bestLineSan: string[], thoughts?: string }} context
 * @param {number} [elo]
 */
export const buildGuidePrompt = (context, elo = 1500) => {
  const side = context.side === "w" ? "白方" : "黑方";
  const thoughts = (context.thoughts || "").trim();
  return [
    `你是一位一對一陪練的西洋棋教練，學生大約 ${elo} 分，執${side}，現在輪到學生走。`,
    languageInstruction(),
    "",
    "這是一個關鍵局面。你的任務是引導學生自己找到好棋，而不是告訴答案。",
    "",
    "要求：",
    "- 絕對不可以說出最佳著、要動哪一顆棋子、或要走到哪一格。",
    "- 用 2–3 個具體的引導問題，帶學生注意局面裡的重點（例如：對手上一步之後，哪些棋子被攻擊了？哪顆棋子沒有保護？對手在威脅什麼？）。",
    thoughts
      ? "- 先回應學生寫下的想法：方向對就鼓勵，漏看了什麼就用問題提醒，不要直接糾正成答案。"
      : "- 學生還沒寫想法，問題要從最基本的「先看對手上一步」開始。",
    "- 不要條列、不要標題，像坐在旁邊說話，總共不超過 5 句。",
    "- 只能依據下面的事實，不可以自己加入任何著法或評估，也不要寫 +0.63 這類評估分數。",
    "",
    "事實（只給你參考，不能透露給學生）：",
    `- 局面 FEN：${context.fen}`,
    context.lastOpponentSan ? `- 對手上一步：${context.lastOpponentSan}` : null,
    context.kind === "only-move"
      ? "- 這個局面幾乎只有一步好棋。"
      : "- 下對可以取得或保持明顯優勢。",
    `- 引擎最佳變化：${context.bestLineSan.join(" ")}`,
    "",
    thoughts ? `學生目前的想法：「${thoughts}」` : "學生還沒寫下想法。",
  ]
    .filter((line) => line !== null)
    .join("\n");
};

/**
 * @param {{ context: object, elo?: number, provider: 'google'|'openai', apiKey: string, model?: string }} options
 * @returns {Promise<string>}
 */
export const guideCriticalMoment = async ({
  context,
  elo,
  provider,
  apiKey,
  model,
}) => {
  const prompt = buildGuidePrompt(context, elo);
  const text =
    provider === "google"
      ? await generateGoogleText({ prompt, apiKey, model })
      : await sendChatMessage({
          messages: [{ role: "user", content: prompt }],
          fen: context.fen,
          apiKey,
          model,
        });
  const trimmed = (text || "").trim();
  if (!trimmed) throw new Error("AI 沒有回覆，請再試一次。");
  return trimmed;
};

/**
 * Guiding questions *after* a mistake, before the student has asked for the
 * answer: the model sees the best move and the punishing reply so it points
 * the right way, but must not reveal the move — the student goes back and
 * finds it (or presses "看答案").
 * @param {object} moment the sparring hook's result for one move
 * @param {number} [elo]
 */
export const buildMistakeGuidePrompt = (moment, elo = 1500) => {
  const side = moment.side === "w" ? "白方" : "黑方";
  const thoughts = (moment.thoughts || "").trim();
  return [
    `你是一位一對一陪練的西洋棋教練，學生大約 ${elo} 分，執${side}。`,
    languageInstruction(),
    "",
    `學生剛下了 ${moment.san}，這步是${VERDICT_LABELS[moment.verdict] ?? "不好的一步"}。學生還沒看答案。你的任務是找出學生的思考方向哪裡偏了，引導他自己找到更好的棋。`,
    "",
    "要求：",
    "- 絕對不可以說出最佳著、要動哪一顆棋子、或要走到哪一格，也不可以說出對手的應對著法。",
    thoughts
      ? "- 先回應學生寫下的想法：哪個判斷方向偏了（例如只看自己的計畫、沒看對手的威脅、太急著吃子），不要直接糾正成答案。"
      : "- 學生沒寫想法，先點出這類錯誤常見的思考盲點（例如只看自己的計畫、沒看對手的威脅）。",
    "- 接著用 1–2 個具體的引導問題，帶學生回到下這步之前的局面重新看（例如：對手哪顆子在攻擊你？你這步之後哪裡空了？）。",
    "- 不要條列、不要標題，像坐在旁邊說話，總共不超過 5 句。",
    "- 只能依據下面的事實，不可以自己加入任何著法或評估，也不要寫 +0.63 這類評估分數。",
    "",
    "事實（只給你參考，不能透露給學生）：",
    `- 下這步之前的局面 FEN：${moment.fen}`,
    `- 勝率 ${pct(moment.winBefore)} → ${pct(moment.winAfter)}`,
    moment.bestSan ? `- 引擎最佳變化：${moment.bestLineSan.join(" ")}` : null,
    moment.refutationSan.length
      ? `- 學生這步之後，對手最好的應對：${moment.refutationSan.join(" ")}`
      : null,
    "",
    thoughts ? `學生下這步前寫下的想法：「${thoughts}」` : "學生沒有寫下想法。",
  ]
    .filter((line) => line !== null)
    .join("\n");
};

/**
 * @param {{ moment: object, elo?: number, provider: 'google'|'openai', apiKey: string, model?: string }} options
 * @returns {Promise<string>}
 */
export const guideMistake = async ({
  moment,
  elo,
  provider,
  apiKey,
  model,
}) => {
  const prompt = buildMistakeGuidePrompt(moment, elo);
  const text =
    provider === "google"
      ? await generateGoogleText({ prompt, apiKey, model })
      : await sendChatMessage({
          messages: [{ role: "user", content: prompt }],
          fen: moment.fen,
          apiKey,
          model,
        });
  const trimmed = (text || "").trim();
  if (!trimmed) throw new Error("AI 沒有回覆，請再試一次。");
  return trimmed;
};
