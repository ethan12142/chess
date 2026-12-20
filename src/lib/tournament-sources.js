// ── Which event an archived game belongs to ─────────────────────────────────
// Pure functions shared by the importers (lichess-api.js, game-sources.js)
// and the tournament view (tournaments.js). See tournaments.js for where
// each site keeps the event.

const titleCase = (slug) =>
  slug
    .split("-")
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");

/**
 * The event of a Chess.com API game, from its `tournament` URL
 * (".../pub/tournament/bullet-brawl-3897819") — or null.
 * @param {string|undefined} url the game JSON's `tournament`
 * @param {string|undefined} [headerUrl] the PGN's [Tournament] header
 */
export const chesscomTournament = (url, headerUrl) => {
  if (!url) return null;
  const slug = url.split("/").findLast(Boolean) ?? "";
  const id =
    /-(\d+)$/.exec(slug)?.[1] ?? /(\d+)\/?$/.exec(headerUrl ?? "")?.[1];
  if (!id) return null;
  const name = titleCase(slug.replace(/-\d+$/, "")) || `Chess.com 賽事 #${id}`;
  return {
    key: `chess.com:${id}`,
    platform: "chess.com",
    id,
    name,
    // Arena games' [Tournament] reads ".../live/arena/redirect-to/<id>".
    kind: /\/arena\//.test(headerUrl ?? "") ? "arena" : "swiss",
    apiUrl: url,
  };
};

/**
 * The event of a Lichess API game (swissTour / arenaTour) — or null.
 * @param {object} game Lichess game JSON
 */
export const lichessTournament = (game) => {
  const swiss = game?.swissTour?.id;
  const arena = game?.arenaTour?.id ?? game?.tournament;
  if (!swiss && !arena) return null;
  const event = /\[Event\s+"([^"]*)"\]/.exec(game.pgn ?? "")?.[1];
  return {
    key: `lichess:${swiss ? "swiss" : "arena"}:${swiss ?? arena}`,
    platform: "lichess",
    id: swiss ?? arena,
    name: (swiss ? event : game.arenaTour?.name) || event || "Lichess 賽事",
    kind: swiss ? "swiss" : "arena",
  };
};

// [Event] values sites write for ordinary (non-tournament) games.
const GENERIC_EVENTS = [
  /^\s*\??\s*$/,
  /^live chess$/i,
  /^daily chess$/i,
  /^let'?s play!?$/i,
  /^(rated|casual)\b.*\bgame$/i,
  /^casual\b/i,
  /^(computer|engine|analysis|training|online)\b/i,
  /^陪練$/,
];

export const isGenericEvent = (event) =>
  GENERIC_EVENTS.some((pattern) => pattern.test(event ?? ""));

const normalizeName = (name) =>
  name.trim().replaceAll(/\s+/g, " ").toLowerCase();

/** An event key for an event known only by name (over the board, a PGN file). */
export const eventKey = (name) => `event:${normalizeName(name)}`;

/**
 * The event a game's PGN headers point to — or null.
 * @param {object} headers the archived game's headers
 * @param {string} [source] "chess.com" | "lichess" | "manual" | …
 */
export const tournamentFromHeaders = (headers, source) => {
  headers ??= {};
  const chesscomId = /(\d+)\/?$/.exec(headers.Tournament ?? "")?.[1];
  if (chesscomId) {
    return {
      key: `chess.com:${chesscomId}`,
      platform: "chess.com",
      id: chesscomId,
      name: `Chess.com 賽事 #${chesscomId}`,
      kind: /\/arena\//.test(headers.Tournament) ? "arena" : "swiss",
    };
  }
  const event = headers.Event?.trim();
  if (!event || isGenericEvent(event)) return null;
  if (source === "lichess") {
    // Same-named Lichess events run every day: without the event's id
    // (games imported before it was kept), tell them apart by date.
    const date = headers.UTCDate || headers.Date || "";
    return {
      key: `lichess-event:${normalizeName(event)}|${date}`,
      platform: "lichess",
      id: null,
      name: event,
      kind: /arena/i.test(event) ? "arena" : "swiss",
    };
  }
  return {
    key: eventKey(event),
    platform: "manual",
    id: null,
    name: event,
    kind: "event",
  };
};

/**
 * The event an archived game belongs to, or null. A game's own
 * `tournament` (from the API, or set by hand) wins; `tournament: null`
 * means it was taken out of its event on purpose.
 * @param {object} game archived game record
 */
export const tournamentOf = (game) =>
  game && "tournament" in game
    ? game.tournament
    : tournamentFromHeaders(game?.headers, game?.source);

/** The round set for a game (by hand, or a numeric [Round]), else null. */
export const roundOf = (game) => {
  if (Number.isInteger(game?.round) && game.round > 0) return game.round;
  const round = Number.parseInt(game?.headers?.Round ?? "", 10);
  return Number.isInteger(round) && round > 0 ? round : null;
};
