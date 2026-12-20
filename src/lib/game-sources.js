// ── Normalizers that turn every import source into one listable shape ──────
// { sourceId, source, white, black, whiteElo, blackElo, result, playedAt, pgn }
// so the import dialog's pick-and-analyze steps don't care where games came
// from (Chess.com API, Lichess API, or a multi-game PGN file). API games
// also carry the event they were played in (`tournament`, or null).

import { chesscomTournament } from "@/lib/tournament-sources";

const headerValue = (pgn, name) =>
  new RegExp(String.raw`\[${name}\s+"([^"]*)"\]`).exec(pgn)?.[1] ?? null;

const parseHeaderDate = (pgn) => {
  const date = headerValue(pgn, "UTCDate") || headerValue(pgn, "Date");
  const match = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(date || "");
  return match
    ? new Date(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
      ).getTime()
    : null;
};

const eloOf = (pgn, name) => {
  const value = headerValue(pgn, name);
  return value && /^\d+$/.test(value) ? Number(value) : null;
};

/**
 * An archived game with its PGN swapped for a freshly fetched copy that has
 * clock comments, or null if there's nothing to gain. Keeps the analysis, so
 * games imported without clocks gain them with no Stockfish rerun.
 * @param {object} record archived game
 * @param {string} pgn the same game's newly fetched PGN
 */
export const withBackfilledClocks = (record, pgn) =>
  !record.pgn?.includes("[%clk") && pgn?.includes("[%clk")
    ? { ...record, pgn }
    : null;

/**
 * An archived game given the event a freshly fetched copy names, or null if
 * there's nothing to add. Like withBackfilledClocks, for games imported
 * before the event was kept. A game taken out of its event by hand
 * (`tournament: null`) stays out.
 * @param {object} record archived game
 * @param {object|null} tournament the fetched game's event
 */
export const withBackfilledTournament = (record, tournament) =>
  tournament && !("tournament" in record) ? { ...record, tournament } : null;

/**
 * Normalize a Chess.com archive game.
 * @param {object} game raw Chess.com game ({url, pgn, white, black, end_time})
 */
export const normalizeChesscomGame = (game) => ({
  sourceId: game.url,
  tournament: chesscomTournament(
    game.tournament,
    headerValue(game.pgn || "", "Tournament"),
  ),
  source: "chess.com",
  white: game.white?.username || "White",
  black: game.black?.username || "Black",
  whiteElo: game.white?.rating ?? null,
  blackElo: game.black?.rating ?? null,
  result: headerValue(game.pgn || "", "Result") || "*",
  playedAt: game.end_time ? game.end_time * 1000 : null,
  pgn: game.pgn,
});

/**
 * Split a PGN file holding many games into one PGN string per game.
 * Games start at an "[Event" tag (or, for tagless files, any first tag
 * following a blank line after movetext).
 * @param {string} text PGN file contents
 */
export const splitPgnGames = (text) => {
  const normalized = text.replaceAll("\r\n", "\n").trim();
  if (!normalized) return [];
  return normalized
    .split(/\n\s*\n(?=\[Event\s)/)
    .map((chunk) => chunk.trim())
    .filter((chunk) => /\d+\.\s*\S/.test(chunk)); // has movetext
};

/**
 * Normalize one game from a PGN file. Lichess files carry the game URL in
 * [Site], Chess.com files in [Link]; that URL becomes `sourceId` so the same
 * game imported via the API and via a file is recognized as a duplicate.
 * Other files get null and are deduplicated by move-sequence hash.
 * @param {string} pgn single-game PGN
 */
export const normalizePgnGame = (pgn) => {
  const site = headerValue(pgn, "Site") || "";
  const link = headerValue(pgn, "Link") || "";
  let source = "manual";
  let sourceId = null;
  if (/^https:\/\/lichess\.org\/\w{8}/.test(site)) {
    source = "lichess";
    sourceId = site.slice(0, "https://lichess.org/".length + 8);
  } else if (/chess\.com\/game\//.test(link)) {
    source = "chess.com";
    sourceId = link;
  }
  return {
    ...describePgn(pgn),
    sourceId,
    source,
  };
};

const describePgn = (pgn) => ({
  white: headerValue(pgn, "White") || "White",
  black: headerValue(pgn, "Black") || "Black",
  whiteElo: eloOf(pgn, "WhiteElo"),
  blackElo: eloOf(pgn, "BlackElo"),
  result: headerValue(pgn, "Result") || "*",
  playedAt: parseHeaderDate(pgn),
  pgn,
});
