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

import { findHangingPieces, PIECE_NAMES } from "./intelligence";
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

// "Walked into ..." — evaluated on the position AFTER the blunder, using
// the engine's best reply there (the opponent's punishment).
const walkedIntoCategories = (entry) => {
  const categories = [];

  if (entry.resultIsMate && entry.resultMateIn > 0) {
    categories.push({
      id: "walked-into-mate",
      label: `Walked into a forced mate in ${Math.abs(entry.resultMateIn)}`,
      severity: 100,
    });
  }

  const hanging = newlyHangingPieces(entry);
  if (hanging.length > 0) {
    const top = hanging[0];
    categories.push({
      id: "hanging-piece",
      label: `Left the ${PIECE_NAMES[top.piece]} on ${top.square} hanging`,
      severity: 80 + top.value,
    });
  }

  const motifs = classifyLineMotifs(entry.fen, entry.refutationPv);
  if (motifs.some((m) => m.startsWith("forks"))) {
    categories.push({
      id: "walked-into-fork",
      label: "Walked into a fork",
      severity: 90,
    });
  }
  if (motifs.includes("creates a skewer")) {
    categories.push({
      id: "walked-into-skewer",
      label: "Walked into a skewer",
      severity: 70,
    });
  }
  if (motifs.includes("creates a pin")) {
    categories.push({
      id: "walked-into-pin",
      label: "Walked into a pin",
      severity: 60,
    });
  }

  return categories;
};

// "Missed ..." — evaluated on the position BEFORE the blunder, using the
// engine's best line there (what the mover could have played instead).
const missedCategories = (entry) => {
  if (entry.bestIsMate && entry.bestMateIn > 0) {
    return [
      {
        id: "missed-mate",
        label: `Missed a forced mate in ${Math.abs(entry.bestMateIn)}`,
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
      label: "Missed a fork",
      severity: 55,
    });
    tacticalMotifFound = true;
  }
  if (motifs.includes("creates a skewer")) {
    categories.push({
      id: "missed-skewer",
      label: "Missed a skewer",
      severity: 45,
    });
    tacticalMotifFound = true;
  }
  if (motifs.includes("creates a pin")) {
    categories.push({ id: "missed-pin", label: "Missed a pin", severity: 40 });
    tacticalMotifFound = true;
  }
  if (!tacticalMotifFound && motifs.some((m) => m.startsWith("captures the"))) {
    categories.push({
      id: "missed-material",
      label: "Missed a chance to win material",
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
      label: `${entry.quality} — no specific tactic detected`,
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
