// ── Auto-extract tactical puzzles from mistakes in the user's own games ──────
//
// Chess.com's public API has no endpoint for a player's puzzle/tactics
// attempt history (verified: /pub/player/{u}/stats only exposes aggregate
// tactics.{highest,lowest} and puzzle_rush.best). Every archived game
// already carries per-move Stockfish data and rule-based mistake categories
// (see analyzer.js, mistake-tagger.js) — this reuses that to build puzzles
// out of the player's own real blunders instead.

import { timeClassOf } from "./archive-view";
import { pvToSan } from "./chess-helpers";
import { timeControlLabel, timePressureByPly } from "./clock";
import { localDateKey } from "./dates";
import {
  CATEGORY_TO_PUZZLE_THEME,
  gameDate,
  mySideForGame,
} from "./weakness-stats";

const gameLabelFor = (game) =>
  `${game.headers?.White || "White"} vs ${game.headers?.Black || "Black"}`;

/** cpLost > 300 matches analyzer.js's own Blunder cutoff (Mistake is ≤300). */
export const difficultyForCpLost = (cpLost) =>
  (cpLost ?? 0) > 300 ? "hard" : "medium";

// ── Spaced repetition (Leitner-style boxes) ──────────────────────────────
// Box 0 is "due now" (new or just-missed cards); each solve without
// revealing the answer promotes a card to the next box and pushes its next
// review out further. Revealing the solution (i.e. failing to recall it)
// drops the card straight back to box 0 instead of just holding it, since
// a solution they had to look up isn't something they've actually learned.
const DAY_MS = 24 * 60 * 60 * 1000;
export const BOX_INTERVAL_DAYS = [0, 1, 3, 7, 16, 30];

/** Default scheduling state for a freshly extracted card — due immediately. */
export const initialScheduleState = (createdAt) => ({
  box: 0,
  reviewCount: 0,
  lastReviewedAt: null,
  nextReviewAt: createdAt,
});

/**
 * Carry an existing card's review progress onto its freshly re-extracted
 * replacement (same id) so "Re-extract All" doesn't wipe out spaced-
 * repetition progress just because the archive was re-scanned.
 * @param {object} freshCard just-extracted card (no review history)
 * @param {object|undefined} existingCard previous card with the same id, if any
 */
export const carryOverSchedule = (freshCard, existingCard) =>
  existingCard
    ? {
        ...freshCard,
        box: existingCard.box ?? 0,
        reviewCount: existingCard.reviewCount ?? 0,
        lastReviewedAt: existingCard.lastReviewedAt ?? null,
        nextReviewAt: existingCard.nextReviewAt ?? freshCard.createdAt,
      }
    : freshCard;

/** True when a card is due for review (never reviewed counts as due). */
export const isDue = (card, now = Date.now()) =>
  (card.nextReviewAt ?? 0) <= now;

/**
 * Advance a card's spaced-repetition schedule after a practice attempt.
 * @param {object} card
 * @param {"correct"|"failed"} result "correct" = solved without revealing
 *   the solution; "failed" = gave up / revealed the answer.
 * @param {number} [now]
 */
export const applyReviewResult = (card, result, now = Date.now()) => {
  const nextBox =
    result === "correct"
      ? Math.min((card.box ?? 0) + 1, BOX_INTERVAL_DAYS.length - 1)
      : 0;
  return {
    ...card,
    box: nextBox,
    reviewCount: (card.reviewCount ?? 0) + 1,
    lastReviewedAt: now,
    nextReviewAt: now + BOX_INTERVAL_DAYS[nextBox] * DAY_MS,
  };
};

/**
 * Extract one tactic card per taggable mistake in an archived game.
 * Skips mistakes whose top category has no clean theme (unclassified,
 * missed-material) and mistakes with no corrective move to quiz on.
 * @param {object} game an archived game record (from game-archive-db.js)
 * @param {string[]} [usernames] the player's accounts
 */
export const extractTacticCards = (game, usernames = []) => {
  const label = gameLabelFor(game);
  const moveSummary = game.analysis?.moveSummary ?? [];
  // Only the player's own mistakes are worth drilling — opponents' errors
  // are never extracted. A game that doesn't name any of the player's
  // accounts (e.g. a pasted PGN) yields nothing, since we can't tell which
  // side they were.
  const mySide = mySideForGame(game, usernames);
  if (!mySide) return [];

  // A blunder with 10 seconds left in a 3+2 is a different lesson from one
  // made with time to think — tag each card so they can be told apart.
  const timeClass = timeClassOf(game.headers?.TimeControl);
  const timeControl = timeControlLabel(game.headers?.TimeControl);
  const pressureByPly = timePressureByPly(game);

  // The opponent's move just before ply `index`, so the puzzle can replay
  // it (like Lichess) — without it the player can't tell what just changed.
  const opponentMoveBefore = (index) => {
    const previous = moveSummary[index - 1];
    if (!previous?.from || !previous?.to) return null;
    return {
      san: previous.san,
      from: previous.from,
      to: previous.to,
      preFen: previous.preFen ?? null,
      label: `${previous.moveNum}${previous.side === "w" ? "." : "..."} ${previous.san}`,
    };
  };

  const mainLineCards = moveSummary
    .map((m, index) => ({ m, index }))
    .filter(({ m }) => m.side === mySide)
    .filter(({ m }) => m.isError && m.categories?.length && m.bestPv?.[0])
    .map(({ m, index }) => {
      const top = m.categories[0];
      const puzzleTheme = CATEGORY_TO_PUZZLE_THEME[top.id];
      if (!puzzleTheme) return null;

      const createdAt = Date.now();
      return {
        id: `${game.id}-${m.moveNum}-${m.side}`,
        gameId: game.id,
        profileId: game.profileId ?? null,
        gameLabel: label,
        playedAt: gameDate(game).getTime(),
        moveNum: m.moveNum,
        side: m.side,
        preFen: m.preFen,
        playedSan: m.san,
        bestSan: m.bestSan,
        bestUci: m.bestPv[0],
        // What actually punished the blunder in the real game — shown
        // on request so the player can see concretely why it was wrong,
        // not just be told "it was a fork".
        refutationSan: pvToSan(m.fen, m.refutationPv).slice(0, 4),
        categoryId: top.id,
        categoryLabel: top.label,
        puzzleTheme,
        cpLost: m.cpLost ?? 0,
        opponentLastMove: opponentMoveBefore(index),
        timeClass,
        timeControl,
        // true / false, or null when the game has no clock data.
        timePressure: pressureByPly ? pressureByPly[index] : null,
        createdAt,
        ...initialScheduleState(createdAt),
      };
    })
    .filter(Boolean);

  return [...mainLineCards, ...coachedCards(game, mySide, label)];
};

/** Puzzle theme for coached moments with no clean tactic match. */
export const COACHED_THEME = "coached";

/**
 * Cards for a coached (陪練) game's logged mistakes that aren't on its main
 * line — taken back, or not flagged by the full-game analysis — and for
 * positions where the student had to look at the answer.
 */
const coachedCards = (game, mySide, label) =>
  (game.coachedMistakes ?? [])
    .filter((m) => m.side === mySide && m.bestPv?.[0] && m.categories?.length)
    .map((m) => {
      const top = m.categories[0];
      const themed = m.categories.find((c) => CATEGORY_TO_PUZZLE_THEME[c.id]);
      const createdAt = Date.now();
      return {
        id: `${game.id}-coached-${m.moveNum}${m.side}-${m.uci}`,
        gameId: game.id,
        profileId: game.profileId ?? null,
        gameLabel: label,
        playedAt: gameDate(game).getTime(),
        moveNum: m.moveNum,
        side: m.side,
        preFen: m.preFen,
        playedSan: m.san,
        bestSan: m.bestSan,
        bestUci: m.bestPv[0],
        refutationSan: m.isError
          ? pvToSan(m.fen, m.refutationPv).slice(0, 4)
          : [],
        categoryId: top.id,
        categoryLabel: top.label,
        puzzleTheme: themed
          ? CATEGORY_TO_PUZZLE_THEME[themed.id]
          : COACHED_THEME,
        cpLost: null,
        difficulty: m.verdict === "blunder" ? "hard" : "medium",
        opponentLastMove: m.lastMove ?? null,
        timeClass: null,
        timeControl: null,
        timePressure: null,
        // Where it came from in coached play, shown on the card.
        coached: {
          verdict: m.verdict,
          retried: m.retried,
          answerRevealed: m.answerRevealed,
          thoughts: m.thoughts,
        },
        // The moves to this position, for sparring from it again (it may
        // be off the archived main line).
        line: m.line,
        createdAt,
        ...initialScheduleState(createdAt),
      };
    });

/**
 * Extract tactic cards across every archived game.
 * @param {object[]} archivedGames
 * @param {string[]} [usernames] the player's accounts — limits cards to
 *   their own side of each game
 */
export const extractTacticsFromArchive = (archivedGames, usernames = []) =>
  archivedGames.flatMap((game) => extractTacticCards(game, usernames));

/**
 * The games a set of cards came from, most recently played first, for
 * picking out a single game. Two games against the same opponent on the same
 * day would read identically, so repeats get a "(2)", "(3)"… suffix.
 * @param {object[]} cards
 * @returns {{ id: string, label: string, count: number }[]}
 */
export const gamesFromCards = (cards) => {
  const byId = new Map();
  for (const card of cards) {
    const game = byId.get(card.gameId);
    if (game) game.count += 1;
    else {
      byId.set(card.gameId, {
        id: card.gameId,
        playedAt: card.playedAt || 0,
        name: card.gameLabel,
        count: 1,
      });
    }
  }
  const seen = new Map();
  return [...byId.values()]
    .sort((a, b) => b.playedAt - a.playedAt)
    .map(({ id, playedAt, name, count }) => {
      const base = playedAt ? `${localDateKey(playedAt)} ${name}` : name;
      const nth = (seen.get(base) ?? 0) + 1;
      seen.set(base, nth);
      return { id, label: nth > 1 ? `${base} (${nth})` : base, count };
    });
};

/** Cards in the order their positions came up in the game. */
export const inGameOrder = (cards) => {
  const ply = (c) => c.moveNum * 2 + (c.side === "b" ? 1 : 0);
  return [...cards].sort((a, b) => ply(a) - ply(b));
};

/**
 * Map a tactic card into the exact quiz shape puzzle-mode.jsx consumes
 * (see puzzle-quizzes.js's normalizeQuiz). Solution is a single move —
 * only the corrective move itself is verified; Stockfish's continuation
 * past that isn't uniquely forced, so requiring it would unfairly reject
 * other good replies.
 * @param {object} card a tactic card from extractTacticCards
 */
export const toQuiz = (card) => ({
  id: card.id,
  kind: "quiz",
  title: `${card.gameLabel} · #${card.moveNum}`,
  fen: card.preFen,
  solution: [card.bestUci],
  theme: card.puzzleTheme,
  difficulty: card.difficulty ?? difficultyForCpLost(card.cpLost),
  description: card.categoryLabel,
  // Extra fields (ignored by the static-catalog puzzle path, only present
  // for Tactics Notebook quizzes) — let puzzle-mode.jsx show what was
  // actually played in the real game and what punished it.
  playedSan: card.playedSan,
  refutationSan: card.refutationSan,
  lastMove: card.opponentLastMove ?? null,
});
