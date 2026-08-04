// ── Auto-extract tactical puzzles from mistakes in the user's own games ──────
//
// Chess.com's public API has no endpoint for a player's puzzle/tactics
// attempt history (verified: /pub/player/{u}/stats only exposes aggregate
// tactics.{highest,lowest} and puzzle_rush.best). Every archived game
// already carries per-move Stockfish data and rule-based mistake categories
// (see analyzer.js, mistake-tagger.js) — this reuses that to build puzzles
// out of the player's own real blunders instead.

import { pvToSan } from "./chess-helpers";
import { CATEGORY_TO_PUZZLE_THEME } from "./weakness-stats";

const gameLabelFor = (game) =>
  `${game.headers?.White || "White"} vs ${game.headers?.Black || "Black"}`;

/** cpLost > 300 matches analyzer.js's own Blunder cutoff (Mistake is ≤300). */
export const difficultyForCpLost = (cpLost) =>
  (cpLost ?? 0) > 300 ? "hard" : "medium";

/**
 * Extract one tactic card per taggable mistake in an archived game.
 * Skips mistakes whose top category has no clean theme (unclassified,
 * missed-material) and mistakes with no corrective move to quiz on.
 * @param {object} game an archived game record (from game-archive-db.js)
 */
export const extractTacticCards = (game) => {
  const label = gameLabelFor(game);
  const moveSummary = game.analysis?.moveSummary ?? [];

  return moveSummary
    .filter((m) => m.isError && m.categories?.length && m.bestPv?.[0])
    .map((m) => {
      const top = m.categories[0];
      const puzzleTheme = CATEGORY_TO_PUZZLE_THEME[top.id];
      if (!puzzleTheme) return null;

      return {
        id: `${game.id}-${m.moveNum}-${m.side}`,
        gameId: game.id,
        gameLabel: label,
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
        createdAt: Date.now(),
      };
    })
    .filter(Boolean);
};

/**
 * Extract tactic cards across every archived game.
 * @param {object[]} archivedGames
 */
export const extractTacticsFromArchive = (archivedGames) =>
  archivedGames.flatMap(extractTacticCards);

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
  difficulty: difficultyForCpLost(card.cpLost),
  description: card.categoryLabel,
  // Extra fields (ignored by the static-catalog puzzle path, only present
  // for Tactics Notebook quizzes) — let puzzle-mode.jsx show what was
  // actually played in the real game and what punished it.
  playedSan: card.playedSan,
  refutationSan: card.refutationSan,
});
