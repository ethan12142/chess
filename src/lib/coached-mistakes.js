// ── Coached-play (陪練) mistakes for the Game Archive ──────────────────────
// A coached game's archived PGN is its main line, so a move the student
// took back is gone from it — and so would be the very mistake worth
// reviewing. The coach's log still has every one of them, scored by the
// coach's engine at the time. This turns those moments into entries shaped
// like analyzer.js's moveSummary items (with mistake-tagger categories), so
// the Weakness Dashboard and the Tactics Notebook can read them without
// analyzing the positions again.

import { Chess } from "chess.js";

import { categorizeMistake } from "./mistake-tagger";

export const COACHED_ERROR_VERDICTS = ["inaccuracy", "mistake", "blunder"];

// Same labels analyzer.js uses, so tagger text reads the same.
const QUALITY = {
  inaccuracy: "Inaccuracy",
  mistake: "Mistake",
  blunder: "Blunder",
};

/** The student couldn't find the move and looked at the answer. */
export const answerRevealed = (m) => (m.hintsUsed ?? 0) >= 3;

const parseUci = (uci) => ({
  from: uci.slice(0, 2),
  to: uci.slice(2, 4),
  promotion: uci[4],
});

/** SAN line from `fen` → UCI moves (for logs saved before raw PVs were kept). */
const sanLineToUci = (fen, sans = []) => {
  const uci = [];
  try {
    const board = new Chess(fen);
    for (const san of sans) {
      const move = board.move(san);
      uci.push(`${move.from}${move.to}${move.promotion ?? ""}`);
    }
  } catch {
    /* keep what replayed */
  }
  return uci;
};

/** The opponent's move just before `preFen`, replayed from the logged line. */
const lastMoveOf = (line) => {
  if (!Array.isArray(line) || line.length === 0) return null;
  try {
    const board = new Chess();
    let move = null;
    for (const san of line) move = board.move(san);
    return {
      san: move.san,
      from: move.from,
      to: move.to,
      preFen: move.before,
      label: `${move.before.split(" ")[5]}${move.color === "w" ? "." : "..."} ${move.san}`,
    };
  } catch {
    // A game that didn't start from the initial position: no replay.
    return null;
  }
};

const NEEDED_ANSWER = {
  id: "needed-answer",
  label: "關鍵局面沒自己找到，看了答案（Needed the answer）",
  severity: 5,
};

// A revealed answer whose move was fine: the lesson is the idea they
// missed, not anything the move walked into.
const categoriesFor = (entry) =>
  entry.isError
    ? categorizeMistake(entry)
    : [
        ...categorizeMistake(entry).filter((c) => c.id.startsWith("missed-")),
        NEEDED_ANSWER,
      ];

/** A logged moment as an analyzer.js moveSummary item. */
const moveFields = (m, fen) => ({
  san: m.san,
  uci: m.uci,
  fen,
  preFen: m.fen,
  from: m.uci.slice(0, 2),
  to: m.uci.slice(2, 4),
  side: { white: "w", black: "b" }[m.side] ?? m.side,
  moveNum: m.moveNumber ?? Number(m.fen.split(" ")[5]),
  quality: QUALITY[m.verdict] ?? "Needed answer",
  verdict: m.verdict ?? null,
  isError: COACHED_ERROR_VERDICTS.includes(m.verdict),
  winBefore: m.winBefore ?? null,
  winAfter: m.winAfter ?? null,
  winPercentLoss: m.drop ?? null,
  bestSan: m.bestSan ?? null,
  bestPv: m.bestPv?.length ? m.bestPv : sanLineToUci(m.fen, m.bestLineSan),
  bestIsMate: m.bestIsMate ?? false,
  bestMateIn: m.bestMateIn ?? null,
  refutationPv: m.refutationPv?.length
    ? m.refutationPv
    : sanLineToUci(fen, m.refutationSan),
  resultIsMate: m.resultIsMate ?? false,
  resultMateIn: m.resultMateIn ?? null,
});

/** What coached play adds: take-back, hints, the student's own thoughts. */
const coachedFields = (m) => ({
  retried: Boolean(m.retried),
  hintsUsed: m.hintsUsed ?? 0,
  answerRevealed: answerRevealed(m),
  critical: m.critical ?? null,
  thoughts: m.thoughts?.trim() || null,
  line: Array.isArray(m.line) ? m.line : null,
  lastMove: lastMoveOf(m.line),
});

/**
 * The coached moments worth keeping: every inaccuracy, mistake and blunder
 * (taken back or not), and every position where the answer was revealed.
 * One entry per position and move (the last try wins). Moves the full-game
 * analysis already flagged as errors on the main line are left out, so a
 * mistake is never counted twice.
 * @param {object[]} log the coach's log (coached.log)
 * @param {object[]} [mainLineSummary] analyzeFullGame's moveSummary
 * @returns {object[]} moveSummary-shaped entries, plus coached fields
 */
export const coachedMistakeEntries = (log = [], mainLineSummary = []) => {
  const flaggedOnMainLine = new Set(
    mainLineSummary.filter((m) => m.isError).map((m) => `${m.preFen}|${m.san}`),
  );

  const byMove = new Map();
  for (const m of log) {
    if (!m?.fen || !m.uci) continue;
    const isError = COACHED_ERROR_VERDICTS.includes(m.verdict);
    if (!isError && !answerRevealed(m)) continue;
    byMove.set(`${m.fen}|${m.uci}`, m);
  }

  const entries = [];
  for (const m of byMove.values()) {
    if (flaggedOnMainLine.has(`${m.fen}|${m.san}`)) continue;
    let fen;
    try {
      const board = new Chess(m.fen);
      board.move(parseUci(m.uci));
      fen = board.fen();
    } catch {
      continue;
    }
    const entry = { ...moveFields(m, fen), ...coachedFields(m) };
    entries.push({ ...entry, categories: categoriesFor(entry) });
  }
  return entries;
};

/** Re-run tactic tagging on a record's coached mistakes (after tagger fixes). */
export const retagCoachedMistakes = (entries = []) =>
  entries.map((entry) => ({ ...entry, categories: categoriesFor(entry) }));
