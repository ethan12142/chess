// ── Cross-game weakness aggregation over the analyzed-game archive ────────
// Pure functions only — no engine calls, no I/O. Consumes the archive
// records produced by pgn-import.js/game-archive-db.js.

import { timeClassOf } from "./archive-view";
import { timePressureByPly } from "./clock";

const DAY_MS = 24 * 60 * 60 * 1000;

const normalizeName = (name) => (name || "").trim().toLowerCase();

/**
 * The most frequent username across every archived game's White/Black
 * headers — used as "the tracked player" without asking the parent to
 * configure it explicitly.
 * @param {object[]} archivedGames
 */
export const resolveTrackedUsername = (archivedGames) => {
  const counts = new Map();
  for (const game of archivedGames) {
    for (const raw of [game.headers?.White, game.headers?.Black]) {
      const name = normalizeName(raw);
      if (!name || name === "?") continue;
      counts.set(raw.trim(), (counts.get(raw.trim()) || 0) + 1);
    }
  }
  let best = null;
  let bestCount = 0;
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
};

/**
 * Which side the tracked player was on in this game, or null if the game
 * doesn't mention any of their usernames. Accepts one username or a list
 * (a player can have several accounts: Chess.com, Lichess, alts).
 * @param {object} game
 * @param {string|string[]} usernames
 */
export const mySideForGame = (game, usernames) => {
  const targets = new Set(
    [usernames].flat().map(normalizeName).filter(Boolean),
  );
  if (targets.size === 0) return null;
  if (targets.has(normalizeName(game.headers?.White))) return "w";
  if (targets.has(normalizeName(game.headers?.Black))) return "b";
  return null;
};

/**
 * The date the game was actually played (from the PGN Date header),
 * falling back to when it was imported when the header is missing/blank
 * (chess.com uses "????.??.??" for unknown dates).
 * @param {object} game
 */
export const gameDate = (game) => {
  const raw = game.headers?.Date;
  if (raw && /^\d{4}\.\d{2}\.\d{2}$/.test(raw)) {
    const [y, m, d] = raw.split(".").map(Number);
    const parsed = new Date(y, m - 1, d);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date(game.createdAt);
};

const withinWindow = (date, sinceDays) => {
  if (!sinceDays) return true;
  return Date.now() - date.getTime() <= sinceDays * DAY_MS;
};

/**
 * Tally every tactical-mistake category across the tracked player's own
 * moves, within an optional recency window.
 * @param {object[]} archivedGames
 * @param {string|string[]} username one username or all of a player's
 *   accounts
 * @param {{sinceDays?: number}} [options]
 * @returns {{id: string, label: string, count: number}[]} sorted, most frequent first
 */
export const aggregateMistakeCategories = (
  archivedGames,
  username,
  { sinceDays } = {},
) => {
  const counts = new Map(); // id -> { label, count }

  for (const game of archivedGames) {
    const side = mySideForGame(game, username);
    if (!side) continue;
    if (!withinWindow(gameDate(game), sinceDays)) continue;

    // Coached games also carry the mistakes that were taken back (and so
    // aren't on the analyzed main line) — see coached-mistakes.js.
    for (const move of [
      ...(game.analysis?.moveSummary || []),
      ...(game.coachedMistakes || []),
    ]) {
      if (move.side !== side || !move.isError) continue;
      for (const category of move.categories || []) {
        const existing = counts.get(category.id);
        if (existing) existing.count += 1;
        else counts.set(category.id, { label: category.label, count: 1 });
      }
    }
  }

  return [...counts.entries()]
    .map(([id, { label, count }]) => ({ id, label, count }))
    .sort((a, b) => b.count - a.count);
};

/**
 * The tracked player's own recent games, newest first, with their own-side
 * accuracy for that game.
 * @param {object[]} archivedGames
 * @param {string|string[]} username one username or all of a player's
 *   accounts
 * @param {number} [limit]
 */
export const recentGamesForPlayer = (archivedGames, username, limit = 10) => {
  const rows = [];
  for (const game of archivedGames) {
    const side = mySideForGame(game, username);
    if (!side) continue;
    const opponent = side === "w" ? game.headers?.Black : game.headers?.White;
    const accuracy =
      game.analysis?.[side === "w" ? "white" : "black"]?.accuracy ?? null;
    rows.push({ id: game.id, date: gameDate(game), opponent, side, accuracy });
  }
  return rows.sort((a, b) => b.date - a.date).slice(0, limit);
};

// Only categories with a clean, unambiguous puzzle-theme match — the rest
// (missed-material, unclassified) fall back to a text-only suggestion
// rather than a misleading "practice" link.
export const CATEGORY_TO_PUZZLE_THEME = {
  "hanging-piece": "hanging",
  "walked-into-fork": "fork",
  "missed-fork": "fork",
  "walked-into-pin": "pin",
  "missed-pin": "pin",
  "walked-into-skewer": "skewer",
  "missed-skewer": "skewer",
  "walked-into-mate": "checkmate",
  "missed-mate": "checkmate",
};

/**
 * Turn the top weakness category into a single actionable suggestion.
 * @param {{id: string, label: string, count: number}[]} categoryCounts
 */
export const buildDailyFocus = (categoryCounts) => {
  if (categoryCounts.length === 0) return null;
  const top = categoryCounts[0];
  return {
    categoryId: top.id,
    label: top.label,
    count: top.count,
    puzzleTheme: CATEGORY_TO_PUZZLE_THEME[top.id] || null,
  };
};

/**
 * A plain-language weekly summary for a non-chess-playing parent — no
 * LLM, template strings only (same approach as buildCoachInsights in
 * position-coach.js).
 * @param {object[]} archivedGames
 * @param {string|string[]} username one username or all of a player's
 *   accounts
 */
export const buildParentWeeklySummary = (archivedGames, username) => {
  const thisWeek = recentGamesForPlayer(archivedGames, username, 1000).filter(
    (g) => withinWindow(g.date, 7),
  );
  const lastWeek = recentGamesForPlayer(archivedGames, username, 1000).filter(
    (g) => !withinWindow(g.date, 7) && withinWindow(g.date, 14),
  );

  const avg = (rows) => {
    const withAccuracy = rows.filter((r) => r.accuracy !== null);
    if (withAccuracy.length === 0) return null;
    return Math.round(
      withAccuracy.reduce((sum, r) => sum + r.accuracy, 0) /
        withAccuracy.length,
    );
  };

  const bullets = [];
  bullets.push(
    thisWeek.length > 0
      ? `這星期下了 ${thisWeek.length} 局。（${thisWeek.length} games played this week.）`
      : "這星期還沒有下棋紀錄。（No games played this week yet.）",
  );

  const thisAvg = avg(thisWeek);
  const lastAvg = avg(lastWeek);
  if (thisAvg !== null && lastAvg !== null) {
    const delta = thisAvg - lastAvg;
    const trendZh =
      delta > 3 ? "進步中 📈" : delta < -3 ? "下滑，可以多留意 📉" : "維持穩定";
    const trendEn =
      delta > 3 ? "improving 📈" : delta < -3 ? "declining 📉" : "stable";
    bullets.push(
      `平均正確率 ${thisAvg}%（上星期 ${lastAvg}%）— ${trendZh}（Average accuracy ${thisAvg}% vs. ${lastAvg}% last week — ${trendEn}）`,
    );
  } else if (thisAvg !== null) {
    bullets.push(
      `這星期平均正確率 ${thisAvg}%。（This week's average accuracy: ${thisAvg}%.）`,
    );
  }

  const topCategories = aggregateMistakeCategories(archivedGames, username, {
    sinceDays: 7,
  }).slice(0, 2);
  if (topCategories.length > 0) {
    bullets.push(
      `最常見的問題：${topCategories.map((c) => `${c.label}（${c.count} 次）`).join("、")}。`,
    );
    const focus = buildDailyFocus(topCategories);
    if (focus?.puzzleTheme) {
      bullets.push(
        `建議：找時間做幾題「${focus.label}」相關的戰術題。（Suggestion: spend some time on puzzles related to this theme.）`,
      );
    }
  } else if (thisWeek.length > 0) {
    bullets.push(
      "這星期沒有明顯重複的錯誤，狀態不錯！（No clear recurring mistakes this week — nice!）",
    );
  }

  return bullets;
};

const ownErrors = (game, side) =>
  (game.analysis?.moveSummary || []).filter((m) => m.side === side && m.isError)
    .length;

const average = (values) =>
  values.length
    ? Math.round(values.reduce((sum, v) => sum + v, 0) / values.length)
    : null;

const TIME_CLASS_ORDER = ["bullet", "blitz", "rapid", "classical", "other"];

/**
 * Only the games of one time class ("blitz", "rapid", …); "all" or a
 * missing value keeps every game. Games without a TimeControl header count
 * as "other".
 * @param {object[]} archivedGames
 * @param {string} [timeClass]
 */
export const gamesInTimeClass = (archivedGames, timeClass) =>
  !timeClass || timeClass === "all"
    ? archivedGames
    : archivedGames.filter(
        (game) =>
          (timeClassOf(game.headers?.TimeControl) ?? "other") === timeClass,
      );

/**
 * The tracked player's games split by time class, so blitz habits (rushed
 * moves, flagging) can be told apart from their slower games. For each time
 * class: games, average own accuracy, own errors per game, and how many of
 * those errors came in time trouble (null when no game had clock data).
 * @param {object[]} archivedGames
 * @param {string|string[]} usernames
 * @param {{ sinceDays?: number }} [options]
 * @returns {{ timeClass: string, games: number, accuracy: number|null, errorsPerGame: number|null, timePressureErrors: number|null, clockedErrors: number }[]}
 */
export const timeClassBreakdown = (
  archivedGames,
  usernames,
  { sinceDays } = {},
) => {
  const buckets = new Map();

  for (const game of archivedGames) {
    const side = mySideForGame(game, usernames);
    if (!side) continue;
    if (!withinWindow(gameDate(game), sinceDays)) continue;

    const timeClass = timeClassOf(game.headers?.TimeControl) ?? "other";
    if (!buckets.has(timeClass)) {
      buckets.set(timeClass, {
        games: 0,
        accuracies: [],
        errors: 0,
        pressureErrors: 0,
        clockedErrors: 0,
      });
    }
    const bucket = buckets.get(timeClass);
    bucket.games += 1;
    const accuracy =
      game.analysis?.[side === "w" ? "white" : "black"]?.accuracy;
    if (typeof accuracy === "number") bucket.accuracies.push(accuracy);

    const pressure = timePressureByPly(game);
    (game.analysis?.moveSummary || []).forEach((move, ply) => {
      if (move.side !== side || !move.isError) return;
      bucket.errors += 1;
      if (!pressure) return;
      bucket.clockedErrors += 1;
      if (pressure[ply]) bucket.pressureErrors += 1;
    });
  }

  return [...buckets.entries()]
    .sort(
      ([a], [b]) => TIME_CLASS_ORDER.indexOf(a) - TIME_CLASS_ORDER.indexOf(b),
    )
    .map(([timeClass, b]) => ({
      timeClass,
      games: b.games,
      accuracy: average(b.accuracies),
      errorsPerGame: b.games
        ? Math.round((b.errors / b.games) * 10) / 10
        : null,
      timePressureErrors: b.clockedErrors ? b.pressureErrors : null,
      clockedErrors: b.clockedErrors,
    }));
};

/**
 * Week-by-week trend for the tracked player: games played, average own
 * accuracy, and own mistakes+blunders per game. Weeks are rolling 7-day
 * windows ending at `now`, oldest first, so "this week" is always last.
 * @param {object[]} archivedGames
 * @param {string|string[]} usernames
 * @param {{ weeks?: number, now?: number }} [options]
 * @returns {{ start: Date, end: Date, games: number, accuracy: number|null, errorsPerGame: number|null }[]}
 */
export const weeklyTrend = (
  archivedGames,
  usernames,
  { weeks = 8, now = Date.now() } = {},
) => {
  const buckets = Array.from({ length: weeks }, (_, index) => {
    const end = now - (weeks - 1 - index) * 7 * DAY_MS;
    return {
      start: new Date(end - 7 * DAY_MS),
      end: new Date(end),
      accuracies: [],
      errors: 0,
      games: 0,
    };
  });

  for (const game of archivedGames) {
    const side = mySideForGame(game, usernames);
    if (!side) continue;
    const time = gameDate(game).getTime();
    const bucket = buckets.find(
      (b) => time > b.start.getTime() && time <= b.end.getTime(),
    );
    if (!bucket) continue;
    bucket.games += 1;
    bucket.errors += ownErrors(game, side);
    const accuracy =
      game.analysis?.[side === "w" ? "white" : "black"]?.accuracy;
    if (typeof accuracy === "number") bucket.accuracies.push(accuracy);
  }

  return buckets.map(({ start, end, accuracies, errors, games }) => ({
    start,
    end,
    games,
    accuracy: average(accuracies),
    errorsPerGame: games ? Math.round((errors / games) * 10) / 10 : null,
  }));
};

/**
 * One student's headline numbers for the coach overview: this week vs.
 * last week, the most common mistake over the last 30 days, last game.
 * @param {object[]} archivedGames that student's games
 * @param {string|string[]} usernames that student's accounts
 * @param {{ now?: number }} [options]
 */
export const studentSummary = (
  archivedGames,
  usernames,
  { now = Date.now() } = {},
) => {
  const [lastWeek, thisWeek] = weeklyTrend(archivedGames, usernames, {
    weeks: 2,
    now,
  });
  const [topCategory] = aggregateMistakeCategories(archivedGames, usernames, {
    sinceDays: 30,
  });
  const [latest] = recentGamesForPlayer(archivedGames, usernames, 1);
  return {
    gamesThisWeek: thisWeek.games,
    accuracyThisWeek: thisWeek.accuracy,
    accuracyLastWeek: lastWeek.accuracy,
    errorsPerGame: thisWeek.errorsPerGame,
    topCategory: topCategory ?? null,
    lastPlayed: latest?.date ?? null,
  };
};

// Our puzzle themes → Lichess's theme training pages (free, no account
// needed; Lichess adapts the difficulty and replays misses on its own).
const LICHESS_TRAINING_THEMES = {
  hanging: "hangingPiece",
  fork: "fork",
  pin: "pin",
  skewer: "skewer",
  checkmate: "mate",
};

/**
 * Lichess theme-training URL for a mistake category, or null.
 * @param {string} categoryId a mistake-tagger category id
 */
// Categories with no in-app puzzle theme that still have a Lichess one:
// "hangingPiece" there means winning an undefended piece — exactly the
// missed chance to win material.
const LICHESS_ONLY_THEMES = {
  "missed-material": "hangingPiece",
};

export const lichessTrainingUrl = (categoryId) => {
  const theme =
    LICHESS_ONLY_THEMES[categoryId] ??
    LICHESS_TRAINING_THEMES[CATEGORY_TO_PUZZLE_THEME[categoryId]];
  return theme ? `https://lichess.org/training/${theme}` : null;
};

/** Was this archived game played in coached play (陪練)? */
export const isCoachedGame = (game) => game?.source === "coached";

/**
 * The archive with or without coached-play games — self-played games
 * shouldn't skew real-game results unless the player wants them counted.
 * @param {object[]} archivedGames
 * @param {boolean} includeCoached
 */
export const withCoachedGames = (archivedGames, includeCoached) =>
  includeCoached
    ? archivedGames
    : archivedGames.filter((game) => !isCoachedGame(game));
