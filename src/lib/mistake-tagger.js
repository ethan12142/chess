/**
 * Rule-based tactical mistake tagging for analyzed games (no LLM/API).
 *
 * Each moveSummary entry from analyzer.js's analyzeFullGame carries the raw
 * Stockfish PVs for both "what was played" and "what should have been
 * played". We replay those PVs and re-run the same tactic detectors used
 * for live threat/GM-coaching (position-coach.js, intelligence.js) to name
 * why* a mistake was a mistake, instead of just showing a cp-loss number.
 */

import { Chess } from "chess.js";

import {
  detectFork,
  findHangingPieces,
  PIECE_NAMES,
  PIECE_NAMES_ZH,
} from "./intelligence";
import { classifyLineMotifs } from "./position-coach";

// Pieces of `entry.side` that became hanging as a direct result of this
// move (present after, absent before) — excludes pre-existing weaknesses
// this move didn't cause.
const newlyHangingPieces = (entry) => {
  const before = findHangingPieces(new Chess(entry.preFen), entry.side);
  const after = findHangingPieces(new Chess(entry.fen), entry.side);
  const beforeSquares = new Set(before.map((p) => p.square));
  return after
    .filter((p) => !beforeSquares.has(p.square))
    .sort((a, b) => b.value - a.value);
};

// Which specific pieces the opponent's refutation forks — reuses the same
// detectFork used by classifyLineMotifs, so the label can name the actual
// targets instead of just saying "a fork" with no detail.
const describeRefutationFork = (entry) => {
  try {
    const game = new Chess(entry.fen);
    const uci = entry.refutationPv[0];
    const move = game.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4],
    });
    if (!move) return null;
    const fork = detectFork(game, move.color, move.to);
    if (!fork) return null;
    return {
      zh: fork.targets.map((t) => PIECE_NAMES_ZH[t.piece]).join("和"),
      en: fork.targets.map((t) => PIECE_NAMES[t.piece]).join(" and "),
    };
  } catch {
    return null;
  }
};

// "Walked into ..." — evaluated on the position AFTER the blunder, using
// the engine's best reply there (the opponent's punishment).
const walkedIntoCategories = (entry) => {
  const categories = [];

  if (entry.resultIsMate && entry.resultMateIn > 0) {
    const n = Math.abs(entry.resultMateIn);
    categories.push({
      id: "walked-into-mate",
      label: `走進了 ${n} 步內必輸的將殺（Walked into a forced mate in ${n}）`,
      severity: 100,
    });
  }

  const hanging = newlyHangingPieces(entry);
  if (hanging.length > 0) {
    const top = hanging[0];
    categories.push({
      id: "hanging-piece",
      label: `讓${PIECE_NAMES_ZH[top.piece]}在 ${top.square} 被白吃（Left the ${PIECE_NAMES[top.piece]} on ${top.square} hanging）`,
      severity: 80 + top.value,
    });
  }

  const motifs = classifyLineMotifs(entry.fen, entry.refutationPv);
  if (motifs.some((m) => m.startsWith("forks"))) {
    const detail = describeRefutationFork(entry);
    categories.push({
      id: "walked-into-fork",
      label: detail
        ? `走進了對方的抓叉，同時威脅${detail.zh}（Walked into a fork on the ${detail.en}）`
        : "走進了對方的抓叉（Walked into a fork）",
      severity: 90,
    });
  }
  if (motifs.includes("creates a skewer")) {
    categories.push({
      id: "walked-into-skewer",
      label: "走進了串子（Walked into a skewer）",
      severity: 70,
    });
  }
  if (motifs.includes("creates a pin")) {
    categories.push({
      id: "walked-into-pin",
      label: "走進了牽制（Walked into a pin）",
      severity: 60,
    });
  }

  return categories;
};

// "Missed ..." — evaluated on the position BEFORE the blunder, using the
// engine's best line there (what the mover could have played instead).
const missedCategories = (entry) => {
  if (entry.bestIsMate && entry.bestMateIn > 0) {
    const n = Math.abs(entry.bestMateIn);
    return [
      {
        id: "missed-mate",
        label: `錯過了 ${n} 步內的必勝將殺（Missed a forced mate in ${n}）`,
        severity: 100,
      },
    ];
  }

  const categories = [];
  const motifs = classifyLineMotifs(entry.preFen, entry.bestPv);
  let tacticalMotifFound = false;

  if (motifs.some((m) => m.startsWith("forks"))) {
    categories.push({
      id: "missed-fork",
      label: "錯過了抓叉的機會（Missed a fork）",
      severity: 55,
    });
    tacticalMotifFound = true;
  }
  if (motifs.includes("creates a skewer")) {
    categories.push({
      id: "missed-skewer",
      label: "錯過了串子的機會（Missed a skewer）",
      severity: 45,
    });
    tacticalMotifFound = true;
  }
  if (motifs.includes("creates a pin")) {
    categories.push({
      id: "missed-pin",
      label: "錯過了牽制的機會（Missed a pin）",
      severity: 40,
    });
    tacticalMotifFound = true;
  }
  if (!tacticalMotifFound && motifs.some((m) => m.startsWith("captures the"))) {
    categories.push({
      id: "missed-material",
      label: "錯過了吃子得分的機會（Missed a chance to win material）",
      severity: 35,
    });
  }

  return categories;
};

/**
 * Categorize a single mistake/blunder entry from analyzeFullGame's
 * moveSummary into rule-based tactical categories, most severe first.
 * @param {object} entry a moveSummary item where isError is true
 */
export const categorizeMistake = (entry) => {
  const categories = [
    ...walkedIntoCategories(entry),
    ...missedCategories(entry),
  ];

  if (categories.length === 0) {
    categories.push({
      id: "unclassified",
      label: `${entry.quality} — 沒有偵測到明確的戰術模式（no specific tactic detected）`,
      severity: 10,
    });
  }

  return categories.sort((a, b) => b.severity - a.severity);
};

/**
 * Tag every mistake/blunder in a moveSummary array with its tactical
 * categories. Non-error moves pass through unchanged.
 * @param {object[]} moveSummary analyzeFullGame's moveSummary array
 */
export const tagGame = (moveSummary) =>
  moveSummary.map((m) =>
    m.isError ? { ...m, categories: categorizeMistake(m) } : m,
  );
