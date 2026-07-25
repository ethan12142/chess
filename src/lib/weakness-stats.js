// ── Cross-game weakness aggregation over the analyzed-game archive ────────
// Pure functions only — no engine calls, no I/O. Consumes the archive
// records produced by pgn-import.js/game-archive-db.js.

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
 * doesn't mention that username at all.
 * @param {object} game
 * @param {string} username
 */
export const mySideForGame = (game, username) => {
  const target = normalizeName(username);
  if (!target) return null;
  if (normalizeName(game.headers?.White) === target) return "w";
  if (normalizeName(game.headers?.Black) === target) return "b";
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
 * @param {string} username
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

    for (const move of game.analysis?.moveSummary || []) {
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
 * @param {string} username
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
 * @param {string} username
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
