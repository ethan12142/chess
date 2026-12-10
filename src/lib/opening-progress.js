// ── Opening trainer progress: mistake cards, spaced repetition, coverage ─────
//
// Every position where the player made a mistake becomes a card holding the
// line that reaches it. A card is due right after the mistake; each later
// first-try correct answer pushes the next review further out (1, 3, 7, 21,
// 60 days). The trainer steers the opponent back into due cards, and can
// jump straight to one.
//
// Everything lives in one localStorage JSON blob, keyed by profile then by
// trainer preset, and syncs through cloud sync's kv store.

import { kvChanged, registerSyncedKeys } from "@/lib/cloud-sync";
import { pruneExplorerCache } from "@/lib/opening-trainer";

export const OPENING_PROGRESS_KEY = "opening-trainer-progress";

registerSyncedKeys([OPENING_PROGRESS_KEY]);

const DAY_MS = 24 * 60 * 60 * 1000;
/** Days until the next review after 1, 2, 3… first-try correct answers. */
export const REVIEW_INTERVALS_DAYS = [1, 3, 7, 21, 60];
/** A card counts as mastered after this many correct answers in a row. */
export const MASTERED_STREAK = 3;
const MAX_SESSIONS = 100;

/** Position identity without move counters. */
export const positionKey = (fen) => fen.split(" ").slice(0, 4).join(" ");

export const emptyPresetProgress = () => ({ cards: {}, sessions: [] });

// ── Storage ──────────────────────────────────────────────────────────────────

const readAll = () => {
  try {
    const value = JSON.parse(localStorage.getItem(OPENING_PROGRESS_KEY));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
};

/**
 * Progress of one preset for one profile.
 * @param {string} profileId
 * @param {string} presetId
 */
export const loadPresetProgress = (profileId, presetId) => {
  const stored = readAll()[profileId ?? "default"]?.[presetId];
  return {
    ...emptyPresetProgress(),
    ...stored,
  };
};

/**
 * Save one preset's progress and queue it for sync.
 * @param {string} profileId
 * @param {string} presetId
 * @param {object} progress
 */
export const savePresetProgress = (profileId, presetId, progress) => {
  const all = readAll();
  const key = profileId ?? "default";
  all[key] = { ...all[key], [presetId]: progress };
  const value = JSON.stringify(all);
  try {
    localStorage.setItem(OPENING_PROGRESS_KEY, value);
  } catch {
    // Storage full: the explorer cache can be refetched, progress can't.
    try {
      pruneExplorerCache(localStorage, 0);
      localStorage.setItem(OPENING_PROGRESS_KEY, value);
    } catch {
      return;
    }
  }
  kvChanged(OPENING_PROGRESS_KEY);
};

// ── Cards ────────────────────────────────────────────────────────────────────

/**
 * The player went wrong at `fen` (reached by `line`): create or reset its card.
 * @param {object} progress
 * @param {{fen: string, line: string[], wrongSan: string, bestSan: string, now?: number}} mistake
 * @returns {object} new progress
 */
export const recordMistake = (
  progress,
  { fen, line, wrongSan, bestSan, now = Date.now() },
) => {
  const key = positionKey(fen);
  const old = progress.cards[key];
  const wrongSans = [...new Set([...(old?.wrongSans ?? []), wrongSan])];
  return {
    ...progress,
    cards: {
      ...progress.cards,
      [key]: {
        fen,
        line,
        bestSan,
        wrongSans,
        misses: (old?.misses ?? 0) + 1,
        streak: 0,
        due: now,
        createdAt: old?.createdAt ?? now,
        lastSeen: now,
      },
    },
  };
};

/**
 * The player answered a card's position correctly on the first try.
 * Positions without a card are left alone.
 * @param {object} progress
 * @param {{fen: string, now?: number}} answer
 * @returns {{progress: object, card: object|null}} the updated card, if any
 */
export const recordCorrect = (progress, { fen, now = Date.now() }) => {
  const key = positionKey(fen);
  const old = progress.cards[key];
  if (!old) return { progress, card: null };
  const streak = old.streak + 1;
  const days =
    REVIEW_INTERVALS_DAYS[Math.min(streak, REVIEW_INTERVALS_DAYS.length) - 1];
  const card = { ...old, streak, due: now + days * DAY_MS, lastSeen: now };
  return {
    progress: { ...progress, cards: { ...progress.cards, [key]: card } },
    card,
  };
};

/**
 * @param {object} progress
 * @param {string} fen
 */
export const cardAt = (progress, fen) =>
  progress.cards[positionKey(fen)] ?? null;

/**
 * Due cards, most overdue first.
 * @param {object} progress
 * @param {number} [now]
 */
export const dueCards = (progress, now = Date.now()) =>
  Object.values(progress.cards)
    .filter((card) => card.due <= now)
    .toSorted((a, b) => a.due - b.due);

/**
 * All cards, due ones first, then by next review.
 * @param {object} progress
 */
export const sortedCards = (progress) =>
  Object.values(progress.cards).toSorted((a, b) => a.due - b.due);

export const isMastered = (card) => card.streak >= MASTERED_STREAK;

/**
 * Days (rounded up) until a card is due; 0 when due now.
 * @param {{due: number}} card
 * @param {number} [now]
 */
export const daysUntilDue = (card, now = Date.now()) =>
  Math.max(0, Math.ceil((card.due - now) / DAY_MS));

// ── Steering ─────────────────────────────────────────────────────────────────

/**
 * If the game so far follows `target.line`, the opponent move that keeps it
 * on course; otherwise null.
 * @param {{line: string[]}|null} target
 * @param {string[]} played SAN moves of the game so far
 */
export const steerMove = (target, played) => {
  if (!target || played.length >= target.line.length) return null;
  for (const [index, san] of played.entries()) {
    if (target.line[index] !== san) return null;
  }
  return target.line[played.length];
};

/**
 * Pick a due card to steer the next game toward, or null.
 * @param {object} progress
 * @param {string[]} startLine the preset's opening moves (cards must extend it)
 * @param {{now?: number, random?: () => number, chance?: number}} [options]
 */
export const pickReviewTarget = (
  progress,
  startLine,
  { now = Date.now(), random = Math.random, chance = 0.6 } = {},
) => {
  const due = dueCards(progress, now).filter((card) =>
    startLine.every((san, index) => card.line[index] === san),
  );
  if (due.length === 0 || random() >= chance) return null;
  // Any due card, so one unreachable card can't block the others.
  return due[Math.min(due.length - 1, Math.floor(random() * due.length))];
};

/**
 * Whether the game so far is still on `target.line` (up to and including
 * the card's position).
 * @param {{line: string[]}|null} target
 * @param {string[]} played
 */
export const onTargetPath = (target, played) =>
  Boolean(target) &&
  played.length <= target.line.length &&
  played.every((san, index) => target.line[index] === san);

// ── Sessions & coverage ──────────────────────────────────────────────────────

/**
 * @param {object} progress
 * @param {{at: number, branch: string, playerCp: number, passed: boolean, mistakes: number, review: boolean}} session
 */
export const recordSession = (progress, session) => ({
  ...progress,
  sessions: [...progress.sessions, session].slice(-MAX_SESSIONS),
});

/**
 * Record a game's session, replacing the one recorded at `previousAt` (the
 * same game finished again after a take-back) when it is still there.
 * @param {object} progress
 * @param {number|null} previousAt
 * @param {{at: number}} session
 */
export const upsertSession = (progress, previousAt, session) => {
  const index =
    previousAt === null
      ? -1
      : progress.sessions.findIndex((entry) => entry.at === previousAt);
  if (index === -1) return recordSession(progress, session);
  return {
    ...progress,
    sessions: progress.sessions.with(index, session),
  };
};

/**
 * Label of the branch a game took: the first opponent reply after the
 * preset's moves, preceded by the player's own move when the player moves
 * first (e.g. "e6" or "c4 → e6"). Uses move numbers from the full line.
 * @param {string[]} line all SAN moves of the game
 * @param {number} startPly length of the preset's move list
 * @param {"white"|"black"} side the player's side
 */
export const branchLabel = (line, startPly, side) => {
  const playerParity = side === "white" ? 0 : 1;
  const parts = [];
  for (let ply = startPly; ply < line.length; ply += 1) {
    const number = Math.floor(ply / 2) + 1;
    const label =
      ply % 2 === 0 ? `${number}.${line[ply]}` : `${number}...${line[ply]}`;
    parts.push(label);
    if (ply % 2 !== playerParity) break;
  }
  return parts.join(" ");
};

/** Label for cards before the opponent's first reply (no branch yet). */
export const FIRST_MOVES_BRANCH = "開局前幾步";

/**
 * The opponent branch a mistake card belongs to, matching the coverage rows.
 * @param {{line: string[]}} card
 * @param {number} startPly the preset's length
 * @param {"white"|"black"} side
 */
export const cardBranch = (card, startPly, side) => {
  const label = branchLabel(card.line, startPly, side);
  // A partial label (the player's own move, no opponent reply yet) isn't a branch.
  const playerParity = side === "white" ? 0 : 1;
  const firstReply = startPly % 2 === playerParity ? startPly + 1 : startPly;
  return card.line.length > firstReply ? label : FIRST_MOVES_BRANCH;
};

/**
 * Per-branch practice counts, most practiced first.
 * @param {object} progress
 */
export const branchCoverage = (progress) => {
  const map = new Map();
  for (const session of progress.sessions) {
    if (!session.branch) continue;
    const entry = map.get(session.branch) ?? {
      branch: session.branch,
      games: 0,
      passed: 0,
    };
    entry.games += 1;
    if (session.passed) entry.passed += 1;
    map.set(session.branch, entry);
  }
  return [...map.values()].toSorted((a, b) => b.games - a.games);
};

/**
 * Headline numbers for the setup screen.
 * @param {object} progress
 * @param {number} [now]
 */
export const progressSummary = (progress, now = Date.now()) => {
  const cards = Object.values(progress.cards);
  const games = progress.sessions.length;
  const passed = progress.sessions.filter((session) => session.passed).length;
  return {
    games,
    passRate: games ? passed / games : null,
    cards: cards.length,
    due: cards.filter((card) => card.due <= now).length,
    mastered: cards.filter(isMastered).length,
  };
};
