// ── Middlegame diagnosis: why do the player's moves 15–25 go wrong? ───────
// Pure functions over the analyzed-game archive (no engine calls). Splits the
// player's own losing moves in the move-number window into three causes that
// call for different training: time pressure, a tactic, or neither (a plan /
// positional problem that puzzles won't fix).

import {
  clockBeforePly,
  isTimePressure,
  parseClocks,
  parseTimeControl,
} from "./clock";
import { categorizeMistake } from "./mistake-tagger";
import { gameDate, mySideForGame } from "./weakness-stats";

export const MIDDLEGAME_RANGE = { from: 15, to: 25 };

// Inaccuracy or worse (analyzer.js QUALITY_LEVELS: "Good" ends at 70cp).
export const LOSING_MOVE_CP = 70;

// Below this drop in win percentage the game was already decided (e.g. +9
// to +8), so the move doesn't say anything about the player's middlegame.
export const MIN_WIN_PERCENT_LOSS = 5;

// A losing move played this fast with plenty of time left was rushed.
export const QUICK_MOVE_SECONDS = 5;

// Too few losing moves and the shares are noise.
export const MIN_LOSING_MOVES = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

const PHASES = [
  { id: "opening", label: "1–14 步", from: 1, to: MIDDLEGAME_RANGE.from - 1 },
  {
    id: "middlegame",
    label: `${MIDDLEGAME_RANGE.from}–${MIDDLEGAME_RANGE.to} 步`,
    from: MIDDLEGAME_RANGE.from,
    to: MIDDLEGAME_RANGE.to,
  },
  {
    id: "late",
    label: `${MIDDLEGAME_RANGE.to + 1} 步以後`,
    from: MIDDLEGAME_RANGE.to + 1,
    to: Infinity,
  },
];

// Generic per-theme labels: mistake-tagger's own labels name squares and
// pieces of one game, which would mislead when counted across games.
export const THEME_LABELS = {
  "hanging-piece": "讓子被白吃",
  "walked-into-fork": "走進對方的抓叉",
  "walked-into-skewer": "走進串子",
  "walked-into-pin": "走進牽制",
  "walked-into-mate": "走進必輸的將殺",
  "missed-fork": "錯過抓叉",
  "missed-skewer": "錯過串子",
  "missed-pin": "錯過牽制",
  "missed-mate": "錯過將殺",
  "missed-material": "錯過吃子得分",
};

const isLosingMove = (move) =>
  typeof move.cpLost === "number" &&
  move.cpLost > LOSING_MOVE_CP &&
  (typeof move.winPercentLoss !== "number" ||
    move.winPercentLoss >= MIN_WIN_PERCENT_LOSS);

// Archived mistakes/blunders are tagged at import; inaccuracies are not, so
// they are tagged here. That replays the stored PVs through the tactic
// detectors (~60 ms a move), so results are cached per game id and ply for
// the session: reopening the dashboard or changing a filter is then instant.
const themeCache = new Map();

const cacheKey = (game, ply) => (game.id ? `${game.id}:${ply}` : null);

const tagMove = (move) => {
  try {
    return categorizeMistake(move)
      .map((c) => c.id)
      .filter((id) => id in THEME_LABELS);
  } catch {
    return [];
  }
};

const tacticalThemes = (game, move, ply) => {
  if (move.categories) {
    return move.categories.map((c) => c.id).filter((id) => id in THEME_LABELS);
  }
  const key = cacheKey(game, ply);
  if (key && themeCache.has(key)) return themeCache.get(key);
  const themes = tagMove(move);
  if (key) themeCache.set(key, themes);
  return themes;
};

const inWindow = (game, sinceDays, now) =>
  !sinceDays || now - gameDate(game).getTime() <= sinceDays * DAY_MS;

const inRange = (move) =>
  move.moveNum >= MIDDLEGAME_RANGE.from && move.moveNum <= MIDDLEGAME_RANGE.to;

/**
 * The losing moves diagnoseMiddlegame would have to tag itself (no stored
 * categories, not cached yet), so a caller can tag them in small batches
 * off the main render instead of freezing the page.
 * @param {object[]} archivedGames analyzed archive records
 * @param {string|string[]} usernames all of the player's account names
 * @param {{ sinceDays?: number, now?: number }} [options] recency window
 * @returns {{ key: string, move: object }[]} moves to tag, with cache keys
 */
export const untaggedMiddlegameMoves = (
  archivedGames,
  usernames,
  { sinceDays, now = Date.now() } = {},
) => {
  const pending = [];
  for (const game of archivedGames) {
    const side = mySideForGame(game, usernames);
    if (!side || !inWindow(game, sinceDays, now)) continue;
    (game.analysis?.moveSummary || []).forEach((move, ply) => {
      const key = cacheKey(game, ply);
      if (
        key &&
        move.side === side &&
        !move.categories &&
        inRange(move) &&
        isLosingMove(move) &&
        !themeCache.has(key)
      ) {
        pending.push({ key, move });
      }
    });
  }
  return pending;
};

/**
 * Tag a batch from untaggedMiddlegameMoves into the session cache.
 * @param {{ key: string, move: object }[]} batch items to tag
 */
export const tagMiddlegameMoves = (batch) => {
  for (const { key, move } of batch) themeCache.set(key, tagMove(move));
};

// Per ply: { pressure, spent } from the PGN clocks, or null without them.
const clockFacts = (game, plyCount) => {
  const control = parseTimeControl(game.headers?.TimeControl);
  const clocks = control ? parseClocks(game.pgn, plyCount) : null;
  if (!clocks) return null;
  return clocks.map((clock, ply) => {
    const before = clockBeforePly(clocks, ply, control);
    return {
      pressure: isTimePressure(before, control),
      spent: Math.max(0, before + control.increment - clock),
    };
  });
};

/**
 * Diagnose the tracked player's losing moves in moves 15–25.
 *
 * Each losing move (inaccuracy or worse, in a position not already decided)
 * gets one cause, in this order: time pressure (clock data needed), a
 * tactic the mistake tagger recognizes, otherwise positional. `verdict` is
 * the biggest cause, or null when there are fewer than MIN_LOSING_MOVES.
 * @param {object[]} archivedGames analyzed archive records
 * @param {string|string[]} usernames all of the player's account names
 * @param {{ sinceDays?: number, now?: number }} [options] recency window
 */
export const diagnoseMiddlegame = (
  archivedGames,
  usernames,
  { sinceDays, now = Date.now() } = {},
) => {
  const causes = { timePressure: 0, tactical: 0, positional: 0 };
  const themeCounts = new Map();
  const phaseStats = PHASES.map((p) => ({ ...p, moves: 0, losingMoves: 0 }));
  let games = 0;
  let movesInRange = 0;
  let losingMoves = 0;
  let clockedLosingMoves = 0;
  let rushedLosingMoves = 0;

  for (const game of archivedGames) {
    const side = mySideForGame(game, usernames);
    const summary = game.analysis?.moveSummary;
    if (!side || !summary?.length) continue;
    if (!inWindow(game, sinceDays, now)) continue;

    const clocks = clockFacts(game, summary.length);
    let reachedRange = false;

    summary.forEach((move, ply) => {
      if (move.side !== side || typeof move.cpLost !== "number") return;
      const losing = isLosingMove(move);
      const phase = phaseStats.find(
        (p) => move.moveNum >= p.from && move.moveNum <= p.to,
      );
      if (phase) {
        phase.moves += 1;
        if (losing) phase.losingMoves += 1;
      }

      if (!inRange(move)) return;
      reachedRange = true;
      movesInRange += 1;
      if (!losing) return;
      losingMoves += 1;

      const clock = clocks?.[ply];
      if (clock) clockedLosingMoves += 1;
      if (clock?.pressure) {
        causes.timePressure += 1;
        return;
      }
      if (clock && clock.spent < QUICK_MOVE_SECONDS) rushedLosingMoves += 1;

      const themes = tacticalThemes(game, move, ply);
      if (themes.length === 0) {
        causes.positional += 1;
        return;
      }
      causes.tactical += 1;
      for (const id of new Set(themes)) {
        themeCounts.set(id, (themeCounts.get(id) || 0) + 1);
      }
    });

    if (reachedRange) games += 1;
  }

  const themes = [...themeCounts.entries()]
    .map(([id, count]) => ({ id, label: THEME_LABELS[id], count }))
    .sort((a, b) => b.count - a.count);

  const phases = phaseStats.map(({ id, label, moves, losingMoves: n }) => ({
    id,
    label,
    moves,
    losingMoves: n,
    rate: moves ? Math.round((n / moves) * 100) : null,
  }));

  const verdict =
    losingMoves < MIN_LOSING_MOVES
      ? null
      : Object.entries(causes).sort(([, a], [, b]) => b - a)[0][0];

  return {
    games,
    movesInRange,
    losingMoves,
    causes,
    clockedLosingMoves,
    rushedLosingMoves,
    themes,
    phases,
    verdict,
  };
};
