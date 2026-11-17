/**
 * Post-game "story" — turning points and a written game summary, built from
 * analyzer.js's report with templates only (no LLM required).
 *
 * Turning points are ranked by the drop in the mover's *win probability*,
 * not raw centipawns: going from +8 to +5 changes nothing, while 0 → −2
 * decides the game. Each one is explained with mistake-tagger.js's tactical
 * categories, falling back to position-features.js's positional cards.
 *
 * The structured `facts` list doubles as grounding for the optional AI
 * rewrite (game-summary-ai.js), so the model never has to invent moves.
 */

import { Chess } from "chess.js";

import { categorizeMistake } from "./mistake-tagger";
import { detectOpening } from "./openings";
import {
  buildPositionFeatures,
  detectPositionPhase,
} from "./position-features";

const MIN_TURNING_DROP = 12; // win-probability points
const MAX_TURNING_POINTS = 4;

const colorName = (color) => (color === "w" ? "White" : "Black");
const colorNameZh = (color) => (color === "w" ? "白方" : "黑方");
const otherColor = (color) => (color === "w" ? "b" : "w");
const moveLabel = (m) => `${m.moveNum}${m.side === "w" ? "." : "..."} ${m.san}`;

/**
 * White's win probability (0–100) for an eval in pawns from White's side.
 * Same logistic curve Lichess uses for its accuracy and win% charts.
 * @param {number} pawns eval in pawns, White's perspective
 */
export const winProbability = (pawns) =>
  50 + 50 * (2 / (1 + Math.exp(-0.368208 * pawns)) - 1);

const moverWinProbability = (side, pawns) => {
  const white = winProbability(pawns);
  return side === "w" ? white : 100 - white;
};

// Same thresholds as position-features.js's verdict.
const evalPhrase = (pawns) => {
  const abs = Math.abs(pawns);
  const side = pawns > 0 ? "w" : "b";
  if (abs < 0.5) {
    return { zh: "雙方大致均勢", en: "the game was roughly level" };
  }
  if (abs < 1.5) {
    return {
      zh: `${colorNameZh(side)}稍佔上風`,
      en: `${colorName(side)} was slightly better`,
    };
  }
  if (abs < 3) {
    return {
      zh: `${colorNameZh(side)}取得明顯優勢`,
      en: `${colorName(side)} was clearly better`,
    };
  }
  return {
    zh: `${colorNameZh(side)}已經勝勢`,
    en: `${colorName(side)} was winning`,
  };
};

// Category labels look like "中文說明（English text）".
const splitLabel = (label) => {
  const match = /^(.*?)（(.*)）$/.exec(label);
  return match ? { zh: match[1], en: match[2] } : { zh: label, en: label };
};

const THEME_NAMES = {
  "walked-into-mate": {
    zh: "沒看到對方的將殺威脅",
    en: "missing mating threats",
  },
  "hanging-piece": { zh: "留下沒有保護的子", en: "leaving pieces undefended" },
  "walked-into-fork": { zh: "被抓叉", en: "walking into forks" },
  "walked-into-skewer": { zh: "被串擊", en: "walking into skewers" },
  "walked-into-pin": { zh: "被牽制", en: "walking into pins" },
  "missed-mate": { zh: "錯過將殺", en: "missing checkmates" },
  "missed-fork": { zh: "錯過抓叉", en: "missing forks" },
  "missed-skewer": { zh: "錯過串擊", en: "missing skewers" },
  "missed-pin": { zh: "錯過牽制", en: "missing pins" },
  "missed-material": {
    zh: "錯過吃子得分",
    en: "missing chances to win material",
  },
};

const categoriesOf = (entry) => {
  try {
    return entry.categories ?? categorizeMistake(entry);
  } catch {
    return [];
  }
};

// When no tactic explains a swing, name the positional factor that the
// opponent gained — the most relevant card favoring them afterwards.
const positionalReason = (entry, evalAfter) => {
  try {
    const { cards } = buildPositionFeatures(entry.fen, {
      evalScore: evalAfter,
    });
    const card = cards.find(
      (c) =>
        c.favors === otherColor(entry.side) &&
        !["material", "evalGap", "tactics"].includes(c.key),
    );
    if (!card) return null;
    return {
      zh: `之後${colorNameZh(otherColor(entry.side))}在「${card.title}」上佔優`,
      en: `afterwards ${colorName(otherColor(entry.side))} has the edge in ${card.titleEn.toLowerCase()}`,
    };
  } catch {
    return null;
  }
};

/**
 * Find the moves that swung the game, chronologically.
 * @param {object} report analyzeFullGame's result
 * @param {{ max?: number, minDrop?: number }} [options]
 */
export const findTurningPoints = (
  report,
  { max = MAX_TURNING_POINTS, minDrop = MIN_TURNING_DROP } = {},
) => {
  const { moveSummary = [], evalHistory = [] } = report || {};
  const swings = [];

  moveSummary.forEach((entry, index) => {
    const before = evalHistory[index]?.score;
    const after = evalHistory[index + 1]?.score;
    if (before === undefined || after === undefined) return;
    const winBefore = moverWinProbability(entry.side, before);
    const winAfter = moverWinProbability(entry.side, after);
    const drop = winBefore - winAfter;
    if (drop >= minDrop) {
      swings.push({ index, entry, before, after, winBefore, winAfter, drop });
    }
  });

  return swings
    .sort((a, b) => b.drop - a.drop)
    .slice(0, max)
    .sort((a, b) => a.index - b.index)
    .map(({ index, entry, before, after, winBefore, winAfter, drop }) => {
      const tactic = categoriesOf(entry).find((c) => c.id !== "unclassified");
      const reason = tactic
        ? splitLabel(tactic.label)
        : positionalReason(entry, after);
      return {
        moveIndex: index,
        moveNum: entry.moveNum,
        side: entry.side,
        san: entry.san,
        label: moveLabel(entry),
        quality: entry.quality,
        qualityEmoji: entry.qualityEmoji,
        bestSan:
          entry.bestSan && entry.bestSan !== entry.san ? entry.bestSan : null,
        evalBefore: before,
        evalAfter: after,
        winBefore: Math.round(winBefore),
        winAfter: Math.round(winAfter),
        drop: Math.round(drop),
        reason,
        outcome: evalPhrase(after),
      };
    });
};

const describeTurningPoint = (tp, order) => {
  const sideZh = colorNameZh(tp.side);
  const sideEn = colorName(tp.side);
  const threw = tp.winBefore >= 60 && tp.winAfter <= 45;
  const leadZh = order === 0 ? "轉折出現在" : "接著";
  const leadEn = order === 0 ? "The game turned on" : "Then came";
  const reasonZh = tp.reason ? `（${tp.reason.zh}）` : "";
  const reasonEn = tp.reason ? ` (${tp.reason.en})` : "";
  const betterZh = tp.bestSan ? `，更好的是 ${tp.bestSan}` : "";
  const betterEn = tp.bestSan ? `; ${tp.bestSan} was better` : "";
  return {
    zh: `${leadZh}第 ${tp.moveNum} 回合，${sideZh}走 ${tp.san}${reasonZh}${betterZh}，${threw ? "讓原本的優勢化為烏有，" : ""}局面變成${tp.outcome.zh}。`,
    en: `${leadEn} move ${tp.moveNum}: ${sideEn} played ${tp.san}${reasonEn}${betterEn}${threw ? ", throwing away the advantage" : ""} — after it, ${tp.outcome.en}.`,
  };
};

const describeResult = (moveSummary, finalEval) => {
  const last = moveSummary.at(-1);
  let game;
  try {
    game = new Chess(last.fen);
  } catch {
    game = null;
  }
  if (game?.isCheckmate()) {
    return {
      kind: "checkmate",
      winner: last.side,
      zh: `最終${colorNameZh(last.side)}在第 ${last.moveNum} 回合以 ${last.san} 將死對手。`,
      en: `${colorName(last.side)} finished with checkmate on move ${last.moveNum} (${last.san}).`,
    };
  }
  if (game?.isDraw()) {
    let reasonZh = "和棋";
    let reasonEn = "a draw";
    if (game.isStalemate()) {
      reasonZh = "逼和";
      reasonEn = "stalemate";
    } else if (game.isThreefoldRepetition()) {
      reasonZh = "三次重複局面";
      reasonEn = "threefold repetition";
    } else if (game.isInsufficientMaterial()) {
      reasonZh = "子力不足";
      reasonEn = "insufficient material";
    }
    return {
      kind: "draw",
      winner: null,
      zh: `最終以和棋收場（${reasonZh}）。`,
      en: `The game ended in a draw (${reasonEn}).`,
    };
  }
  const phrase = evalPhrase(finalEval);
  return {
    kind: "unfinished",
    winner: null,
    zh: `棋局在第 ${last.moveNum} 回合結束，最後的局面${phrase.zh}。`,
    en: `The game stopped on move ${last.moveNum}, where ${phrase.en}.`,
  };
};

// Most frequent mistake theme for one side, across all its errors.
const mainTheme = (moveSummary, side) => {
  const tally = {};
  for (const entry of moveSummary) {
    if (entry.side !== side || !entry.isError) continue;
    const top = categoriesOf(entry).find((c) => THEME_NAMES[c.id]);
    if (top) tally[top.id] = (tally[top.id] || 0) + 1;
  }
  const [id, count] =
    Object.entries(tally).sort((a, b) => b[1] - a[1])[0] || [];
  return id ? { id, count, ...THEME_NAMES[id] } : null;
};

/**
 * Build turning points and a written summary for an analyzed game.
 * @param {object} report analyzeFullGame's result
 * @param {{ san: string }[]} moveHistory the game's moves
 * @returns {{ opening: object|null, turningPoints: object[], summary: {zh: string, en: string}, facts: string[], result: object } | null}
 */
export const buildGameStory = (report, moveHistory = []) => {
  const { moveSummary = [], evalHistory = [], white, black } = report || {};
  if (!moveSummary.length || !evalHistory.length) return null;

  const opening = detectOpening(moveHistory.map((m) => m.san));
  const turningPoints = findTurningPoints(report);
  const finalEval = evalHistory.at(-1).score;
  const result = describeResult(moveSummary, finalEval);

  const zh = [];
  const en = [];
  const facts = [];

  // ── Opening ──
  const openingEndIndex = moveSummary.findIndex(
    (m) => detectPositionPhase(m.fen) !== "opening",
  );
  const openingName = opening
    ? {
        zh: `${opening.name}（${opening.eco}）`,
        en: `the ${opening.name} (${opening.eco})`,
      }
    : {
        zh: `1.${moveSummary[0].san}`,
        en: `1.${moveSummary[0].san}`,
      };
  if (openingEndIndex > 0) {
    const phrase = evalPhrase(evalHistory[openingEndIndex + 1].score);
    const endMove = moveSummary[openingEndIndex].moveNum;
    zh.push(
      `本局以 ${openingName.zh} 開局，到第 ${endMove} 回合開局階段結束時，${phrase.zh}。`,
    );
    en.push(
      `The game opened with ${openingName.en}; by move ${endMove}, as the opening ended, ${phrase.en}.`,
    );
    facts.push(
      `開局：${openingName.zh}；第 ${endMove} 回合開局結束時${phrase.zh}`,
    );
  } else {
    zh.push(`本局以 ${openingName.zh} 開局。`);
    en.push(`The game opened with ${openingName.en}.`);
    facts.push(`開局：${openingName.zh}`);
  }

  // ── Turning points ──
  if (turningPoints.length === 0) {
    zh.push("整盤棋沒有出現大的勝負轉折，雙方都下得相當穩健。");
    en.push("There were no big swings — both sides played solidly.");
    facts.push("沒有明顯的轉折點");
  }
  turningPoints.forEach((tp, order) => {
    const sentence = describeTurningPoint(tp, order);
    zh.push(sentence.zh);
    en.push(sentence.en);
    facts.push(
      `轉折點：第 ${tp.moveNum} 回合${colorNameZh(tp.side)}走 ${tp.san}（${tp.quality}），${colorNameZh(tp.side)}勝率 ${tp.winBefore}% → ${tp.winAfter}%` +
        `${tp.reason ? `；原因：${tp.reason.zh}` : ""}` +
        `${tp.bestSan ? `；更好的是 ${tp.bestSan}` : ""}` +
        `；之後${tp.outcome.zh}`,
    );
  });

  // ── Endgame ──
  const endgameIndex = moveSummary.findIndex(
    (m) => detectPositionPhase(m.fen) === "endgame",
  );
  if (endgameIndex >= 0 && endgameIndex < moveSummary.length - 2) {
    const phrase = evalPhrase(evalHistory[endgameIndex + 1].score);
    const n = moveSummary[endgameIndex].moveNum;
    zh.push(`第 ${n} 回合進入殘局，此時${phrase.zh}。`);
    en.push(`The endgame began around move ${n}, where ${phrase.en}.`);
    facts.push(`第 ${n} 回合進入殘局，此時${phrase.zh}`);
  }

  // ── Result & accuracy ──
  zh.push(result.zh);
  en.push(result.en);
  facts.push(`結果：${result.zh}`);
  if (white && black) {
    zh.push(`準確率：白方 ${white.accuracy}%，黑方 ${black.accuracy}%。`);
    en.push(`Accuracy: White ${white.accuracy}%, Black ${black.accuracy}%.`);
    facts.push(`準確率：白方 ${white.accuracy}%，黑方 ${black.accuracy}%`);
  }

  // ── Lesson ──
  const themes = ["w", "b"]
    .map((side) => ({ side, theme: mainTheme(moveSummary, side) }))
    .filter((t) => t.theme)
    .sort((a, b) => b.theme.count - a.theme.count);
  if (themes.length) {
    const { side, theme } = themes[0];
    zh.push(
      `${colorNameZh(side)}最常見的失誤是「${theme.zh}」（${theme.count} 次），複習時可以優先練習這一類題目。`,
    );
    en.push(
      `${colorName(side)}'s most common mistake was ${theme.en} (${theme.count}×) — a good theme to drill next.`,
    );
    facts.push(
      `${colorNameZh(side)}最常見的失誤：${theme.zh}（${theme.count} 次）`,
    );
  }

  return {
    opening,
    turningPoints,
    result,
    summary: { zh: zh.join(""), en: en.join(" ") },
    facts,
  };
};
