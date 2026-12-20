// ── Thin client for Chess.com's public, unauthenticated game-archive API ───
// https://www.chess.com/news/view/published-data-api
// CORS is open (access-control-allow-origin: *), so this is fetched
// directly from the browser — no proxy/backend needed.

const BASE = "https://api.chess.com/pub/player";

const MONTH_URL_RE = /\/games\/(\d{4})\/(\d{2})$/;

const fetchJson = async (url, notFoundMessage) => {
  const response = await fetch(url);
  if (response.status === 404) {
    throw new Error(notFoundMessage);
  }
  if (!response.ok) {
    throw new Error(`Chess.com API 錯誤（${response.status}）`);
  }
  return response.json();
};

/**
 * List a player's monthly game archives, most recent first.
 * @param {string} username
 * @returns {Promise<{year: number, month: number, url: string}[]>}
 */
export const fetchArchiveMonths = async (username) => {
  const data = await fetchJson(
    `${BASE}/${encodeURIComponent(username)}/games/archives`,
    "找不到這個 Chess.com 帳號，請確認使用者名稱。",
  );
  const months = (data.archives || [])
    .map((url) => {
      const match = url.match(MONTH_URL_RE);
      if (!match) return null;
      return { year: Number(match[1]), month: Number(match[2]), url };
    })
    .filter(Boolean);
  return months.reverse();
};

/**
 * Fetch one month's games for a player.
 * @param {string} username
 * @param {number} year
 * @param {number} month 1-12
 * @returns {Promise<object[]>} raw Chess.com game objects ({url, pgn, white, black, ...})
 */
export const fetchMonthGames = async (username, year, month) => {
  const monthPadded = String(month).padStart(2, "0");
  const data = await fetchJson(
    `${BASE}/${encodeURIComponent(username)}/games/${year}/${monthPadded}`,
    "找不到這個 Chess.com 帳號，請確認使用者名稱。",
  );
  return data.games || [];
};

/**
 * A Chess.com tournament's name, type and number of rounds.
 * @param {string} apiUrl the game JSON's `tournament`
 *   (https://api.chess.com/pub/tournament/<slug>)
 * @returns {Promise<{name: string, type: string|null, totalRounds: number|null}>}
 */
export const fetchChesscomTournament = async (apiUrl) => {
  if (!apiUrl.startsWith("https://api.chess.com/pub/tournament/")) {
    throw new Error("不是 Chess.com 賽事網址。");
  }
  const data = await fetchJson(apiUrl, "找不到這個 Chess.com 賽事。");
  return {
    name: data.name ?? null,
    type: data.settings?.type ?? null,
    totalRounds: data.settings?.total_rounds ?? null,
  };
};
