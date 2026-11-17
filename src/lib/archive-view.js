/**
 * View-model helpers for the Game Archive list: turn stored records into
 * display rows (result from the player's side, opponent, opening, time
 * control, accuracy, error count), then filter, sort and group them by
 * month. Pure functions — the dialog only renders what comes out.
 */

import { timeControlLabel } from "./clock";
import { detectOpening } from "./openings";

/**
 * Lichess's speed buckets, from the TimeControl header ("600+5"):
 * estimated duration = base + 40 × increment.
 * @param {string|undefined} timeControl PGN TimeControl header
 */
export const timeClassOf = (timeControl) => {
  const match = /^(\d+)(?:\+(\d+))?$/.exec(timeControl || "");
  if (!match) return null;
  const estimate = Number(match[1]) + 40 * Number(match[2] || 0);
  if (estimate < 180) return "bullet";
  if (estimate < 480) return "blitz";
  if (estimate < 1500) return "rapid";
  return "classical";
};

export const TIME_CLASS_LABELS = {
  bullet: "子彈",
  blitz: "快棋",
  rapid: "快速",
  classical: "慢棋",
};

// "https://www.chess.com/openings/Italian-Game-Two-Knights-Defense-4.d3"
//   → "Italian Game Two Knights Defense"
const openingFromEcoUrl = (url) => {
  const slug = (url || "").split("/openings/")[1];
  if (!slug) return null;
  const words = [];
  for (const word of decodeURIComponent(slug).split("-")) {
    if (/^\d/.test(word)) break;
    words.push(word);
  }
  return words.join(" ") || null;
};

// PGN dates look like "2026.09.14" ("??" for unknown parts).
const parsePgnDate = (date) => {
  const match = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(date || "");
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};

const resultFor = (result, color) => {
  if (result === "1/2-1/2") return "draw";
  if (result === "1-0") return color === "w" ? "win" : "loss";
  if (result === "0-1") return color === "b" ? "win" : "loss";
  return null;
};

const errorCount = (moveSummary, color) =>
  (moveSummary || []).filter((m) => m.isError && (!color || m.side === color))
    .length;

/**
 * Display row for one archived record.
 * @param {object} game archived record (see pgn-import.js)
 * @param {string[]} myNames lowercase usernames that belong to the player
 */
export const summarizeArchivedGame = (game, myNames = []) => {
  const h = game.headers || {};
  const white = h.White || "White";
  const black = h.Black || "Black";
  let myColor = null;
  if (myNames.includes(white.toLowerCase())) myColor = "w";
  else if (myNames.includes(black.toLowerCase())) myColor = "b";

  const playedAt =
    parsePgnDate(h.UTCDate || h.Date) || new Date(game.createdAt);
  const accuracy = {
    w: game.analysis?.white?.accuracy ?? null,
    b: game.analysis?.black?.accuracy ?? null,
  };
  const opening =
    h.Opening ||
    openingFromEcoUrl(h.ECOUrl) ||
    detectOpening((game.moveHistory || []).map((m) => m.san))?.name ||
    null;

  return {
    id: game.id,
    game,
    white,
    black,
    whiteElo: h.WhiteElo && h.WhiteElo !== "?" ? h.WhiteElo : null,
    blackElo: h.BlackElo && h.BlackElo !== "?" ? h.BlackElo : null,
    myColor,
    opponent: myColor === "w" ? black : myColor === "b" ? white : null,
    opponentElo:
      myColor === "w"
        ? h.BlackElo || null
        : myColor === "b"
          ? h.WhiteElo || null
          : null,
    resultTag: h.Result || "*",
    result: myColor ? resultFor(h.Result, myColor) : null,
    opening,
    eco: h.ECO || null,
    timeClass: timeClassOf(h.TimeControl),
    timeControl: timeControlLabel(h.TimeControl),
    source: game.source || "manual",
    playedAt,
    monthKey: `${playedAt.getFullYear()}-${String(playedAt.getMonth() + 1).padStart(2, "0")}`,
    moves: Math.ceil((game.moveHistory?.length ?? 0) / 2),
    accuracy,
    myAccuracy: myColor ? accuracy[myColor] : null,
    errors: errorCount(game.analysis?.moveSummary, myColor),
  };
};

export const SORTS = {
  newest: { label: "最新", compare: (a, b) => b.playedAt - a.playedAt },
  oldest: { label: "最舊", compare: (a, b) => a.playedAt - b.playedAt },
  // Most to learn from first: lowest accuracy, then most errors.
  review: {
    label: "最需要複習",
    compare: (a, b) =>
      (a.myAccuracy ?? Math.min(a.accuracy.w ?? 100, a.accuracy.b ?? 100)) -
        (b.myAccuracy ?? Math.min(b.accuracy.w ?? 100, b.accuracy.b ?? 100)) ||
      b.errors - a.errors,
  },
};

/**
 * Filter + sort rows. `query` matches player names and the opening.
 * @param {object[]} rows summarizeArchivedGame output
 * @param {{ query?: string, source?: string, result?: string, timeClass?: string, sort?: string }} filters
 */
export const filterRows = (rows, filters = {}) => {
  const {
    query = "",
    source = "all",
    result = "all",
    timeClass = "all",
  } = filters;
  const q = query.trim().toLowerCase();
  const sort = SORTS[filters.sort] || SORTS.newest;
  return rows
    .filter((r) => source === "all" || r.source === source)
    .filter((r) => result === "all" || r.result === result)
    .filter((r) => timeClass === "all" || r.timeClass === timeClass)
    .filter(
      (r) =>
        !q ||
        r.white.toLowerCase().includes(q) ||
        r.black.toLowerCase().includes(q) ||
        (r.opening || "").toLowerCase().includes(q),
    )
    .sort(sort.compare);
};

/**
 * Group rows (already sorted) into consecutive month sections.
 * @param {object[]} rows filterRows output
 */
export const groupByMonth = (rows) => {
  const groups = [];
  for (const row of rows) {
    const last = groups.at(-1);
    if (last && last.key === row.monthKey) last.rows.push(row);
    else {
      const [year, month] = row.monthKey.split("-");
      groups.push({
        key: row.monthKey,
        label: `${year} 年 ${Number(month)} 月`,
        rows: [row],
      });
    }
  }
  return groups;
};

/**
 * Headline numbers for the rows on screen: W/D/L (games where the player
 * is identified) and average accuracy of the player.
 * @param {object[]} rows filterRows output
 */
export const summarizeRows = (rows) => {
  const record = { win: 0, draw: 0, loss: 0 };
  const accuracies = [];
  for (const r of rows) {
    if (r.result) record[r.result] += 1;
    if (r.myAccuracy !== null) accuracies.push(r.myAccuracy);
  }
  return {
    total: rows.length,
    record,
    identified: record.win + record.draw + record.loss,
    avgAccuracy: accuracies.length
      ? Math.round(accuracies.reduce((s, a) => s + a, 0) / accuracies.length)
      : null,
  };
};
