// ── Thin client for Lichess's public API ───────────────────────────────────
// https://lichess.org/api — CORS is open (access-control-allow-origin: *).
//
// The per-user game export (/api/games/user/{name}) has been answering
// anonymous requests with 404, while single-game export still works, so an
// optional personal API token (no scopes needed) is sent when the player
// provides one. Lichess also allows only one export request at a time per
// client — callers must not run these in parallel.

import { lichessTournament } from "@/lib/tournament-sources";

const BASE = "https://lichess.org";

export const LICHESS_TOKEN_KEY = "chess-coach-lichess-token";

const authHeaders = (token) =>
  token ? { Authorization: `Bearer ${token.trim()}` } : {};

/**
 * Look up a Lichess account (validates the name, gives the creation date).
 * @param {string} username
 * @returns {Promise<{username: string, createdAt: number}>}
 */
export const fetchLichessUser = async (username) => {
  const response = await fetch(
    `${BASE}/api/user/${encodeURIComponent(username)}`,
  );
  if (response.status === 404) {
    throw new Error("找不到這個 Lichess 帳號，請確認使用者名稱。");
  }
  if (!response.ok) {
    throw new Error(`Lichess API 錯誤（${response.status}）`);
  }
  const data = await response.json();
  if (data.disabled) throw new Error("這個 Lichess 帳號已關閉。");
  return { username: data.username, createdAt: data.createdAt };
};

/**
 * Months from the account's creation to now, most recent first (capped so
 * a very old account doesn't produce a huge list).
 * @param {number} createdAt account creation timestamp (ms)
 * @param {{ now?: Date, cap?: number }} [options]
 */
export const monthsSince = (createdAt, { now = new Date(), cap = 36 } = {}) => {
  const months = [];
  const start = new Date(createdAt);
  let year = now.getFullYear();
  let month = now.getMonth() + 1;
  while (
    months.length < cap &&
    (year > start.getFullYear() ||
      (year === start.getFullYear() && month >= start.getMonth() + 1))
  ) {
    months.push({ year, month, key: `${year}-${month}` });
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  return months;
};

/**
 * A Lichess Swiss event's name and number of rounds.
 * @param {string} id the event's id (game JSON's swissTour.id)
 * @returns {Promise<{name: string, nbRounds: number}>}
 */
export const fetchLichessSwiss = async (id) => {
  const response = await fetch(`${BASE}/api/swiss/${encodeURIComponent(id)}`);
  if (!response.ok) {
    throw new Error(`Lichess API 錯誤（${response.status}）`);
  }
  const data = await response.json();
  return { name: data.name, nbRounds: data.nbRounds };
};

const resultTag = (game) => {
  if (game.winner === "white") return "1-0";
  if (game.winner === "black") return "0-1";
  return game.status === "started" ? "*" : "1/2-1/2";
};

const playerName = (player) =>
  player?.user?.name ||
  (player?.aiLevel ? `Stockfish level ${player.aiLevel}` : "Anonymous");

/**
 * Normalize a Lichess ndjson game into the shape the import dialog lists.
 * @param {object} game Lichess game JSON (with pgnInJson)
 */
export const normalizeLichessGame = (game) => ({
  sourceId: `${BASE}/${game.id}`,
  tournament: lichessTournament(game),
  source: "lichess",
  white: playerName(game.players?.white),
  black: playerName(game.players?.black),
  whiteElo: game.players?.white?.rating ?? null,
  blackElo: game.players?.black?.rating ?? null,
  result: resultTag(game),
  playedAt: game.createdAt,
  speed: game.speed ?? null,
  pgn: game.pgn,
});

/**
 * Fetch one month's finished standard games for a player.
 * @param {string} username
 * @param {number} year
 * @param {number} month 1-12
 * @param {string} [token] optional personal API token
 */
export const fetchLichessMonthGames = async (username, year, month, token) => {
  const since = new Date(year, month - 1, 1).getTime();
  const until = new Date(year, month, 1).getTime();
  const parameters = Object.entries({
    since,
    until,
    max: 300,
    pgnInJson: true,
    clocks: true,
    evals: false,
    opening: true,
    finished: true,
  })
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  const response = await fetch(
    `${BASE}/api/games/user/${encodeURIComponent(username)}?${parameters}`,
    { headers: { Accept: "application/x-ndjson", ...authHeaders(token) } },
  );
  if (response.status === 404 || response.status === 401) {
    const error = new Error(
      token
        ? "Lichess 拒絕了這個 token，請確認 token 是否正確、未過期。"
        : "Lichess 目前需要個人 API token 才能匯出整個帳號的棋局。",
    );
    error.needsToken = true;
    throw error;
  }
  if (response.status === 429) {
    throw new Error("Lichess 請求太頻繁，請等一分鐘再試。");
  }
  if (!response.ok) {
    throw new Error(`Lichess API 錯誤（${response.status}）`);
  }
  const text = await response.text();
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
    .filter((game) => game.variant === "standard" && game.pgn)
    .map(normalizeLichessGame);
};
