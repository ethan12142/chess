// ── Tournaments: archived games grouped by the event they were played in ────
//
// Where the event comes from:
//   • Chess.com — every tournament game's PGN has a [Tournament] URL ending
//     in the event's id; the API's game JSON also names it (a URL slug).
//   • Lichess — the PGN's [Event] is only the event's name ("Blitz", shared by
//     many events), so the id is taken from the API's game JSON
//     (swissTour / arenaTour) at import and stored as `record.tournament`.
//   • Over the board — the PGN's own [Event], or games added to an event by
//     hand (also stored as `record.tournament`).
// Neither site fills in [Round] ("-"), so rounds follow the order the games
// were played in, unless a round was set.
//
// Per-event extras the games can't carry — the number of rounds, and rounds
// whose game wasn't recorded, entered as a result only — live in
// localStorage (synced), per profile.

import { fetchChesscomTournament } from "@/lib/chesscom-api";
import { kvChanged, registerSyncedKeys } from "@/lib/cloud-sync";
import { fetchLichessSwiss } from "@/lib/lichess-api";
import { roundOf, tournamentOf } from "@/lib/tournament-sources";

export * from "@/lib/tournament-sources";

// ── Per-event extras (localStorage, synced) ────────────────────────────────

export const TOURNAMENT_META_KEY = "chess-tournaments";
registerSyncedKeys([TOURNAMENT_META_KEY]);

const loadAll = () => {
  try {
    return JSON.parse(localStorage.getItem(TOURNAMENT_META_KEY) || "{}");
  } catch {
    return {};
  }
};

/**
 * Every event's extras for a profile: { [eventKey]: { name?, totalRounds?,
 * entries: [{ round, result, opponent, opponentElo, color }], createdAt } }.
 * @param {string} profileId
 */
export const loadTournamentMeta = (profileId) =>
  loadAll()[profileId ?? "default"] ?? {};

/**
 * Replace one event's extras (null deletes them).
 * @param {string} profileId
 * @param {string} key event key
 * @param {object|null} meta
 */
export const saveTournamentMeta = (profileId, key, meta) => {
  const all = loadAll();
  const mine = { ...all[profileId ?? "default"] };
  if (meta) mine[key] = meta;
  else delete mine[key];
  all[profileId ?? "default"] = mine;
  try {
    localStorage.setItem(TOURNAMENT_META_KEY, JSON.stringify(all));
    kvChanged(TOURNAMENT_META_KEY);
  } catch {
    /* storage full */
  }
};

/**
 * How many rounds an online event had, from the site — or null when the
 * site can't be asked (arenas, over-the-board events, Chess.com games
 * imported before the event's address was kept).
 * @param {object} event a tournament (tournamentOf)
 * @returns {Promise<number|null>}
 */
export const fetchTotalRounds = async (event) => {
  if (event.kind === "arena") return null;
  if (event.platform === "lichess" && event.kind === "swiss" && event.id) {
    return (await fetchLichessSwiss(event.id)).nbRounds ?? null;
  }
  if (event.platform === "chess.com" && event.apiUrl) {
    return (await fetchChesscomTournament(event.apiUrl)).totalRounds ?? null;
  }
  return null;
};

// ── Grouping and standings ──────────────────────────────────────────────────

const POINTS = { win: 1, draw: 0.5, loss: 0 };

/**
 * A performance rating: the opponents' average rating plus 400 × (wins −
 * losses) / games (the linear approximation). Null without ratings.
 * @param {{ result: string, opponentElo: number|null }[]} games
 */
export const performanceRating = (games) => {
  const rated = games.filter(
    (g) => g.result && Number.isFinite(g.opponentElo) && g.opponentElo > 0,
  );
  if (rated.length === 0) return null;
  const average =
    rated.reduce((sum, g) => sum + g.opponentElo, 0) / rated.length;
  const wins = rated.filter((g) => g.result === "win").length;
  const losses = rated.filter((g) => g.result === "loss").length;
  return Math.round(average + (400 * (wins - losses)) / rated.length);
};

// When a game started: its date plus [UTCTime] / [StartTime] — an event's
// games are usually all on one day, so the date alone can't order them.
const playedTime = (row) => {
  const headers = row.game?.headers ?? {};
  const base = new Date(row.playedAt ?? 0).getTime() || 0;
  const time = /^(\d{1,2}):(\d{2}):(\d{2})/.exec(
    headers.UTCTime || headers.StartTime || "",
  );
  if (!time) return base;
  const [, h, m, s] = time.map(Number);
  return base + ((h * 60 + m) * 60 + s) * 1000;
};

const eloNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Lay out one event's rounds. Each round holds the archived game played
 * in it (a row from summarizeArchivedGame) or a result-only entry, or is
 * empty (not recorded). Arenas have no rounds: every game is listed in
 * order.
 * @param {object} event { key, name, platform, kind }
 * @param {object[]} rows the event's archived games (summarizeArchivedGame)
 * @param {object} [meta] the event's extras (loadTournamentMeta)
 */
export const buildTournament = (event, rows, meta = {}) => {
  const ordered = [...rows].sort((a, b) => playedTime(a) - playedTime(b));
  const isArena = event.kind === "arena";

  // Rounds set explicitly keep their number; the rest fill the remaining
  // round numbers in the order they were played.
  const taken = new Set(
    isArena ? [] : ordered.map((r) => roundOf(r.game)).filter(Boolean),
  );
  const entries = isArena ? [] : (meta.entries ?? []);
  for (const entry of entries) taken.add(entry.round);
  let next = 1;
  const placed = ordered.map((row) => {
    let round = isArena ? null : roundOf(row.game);
    if (!round) {
      while (taken.has(next)) next += 1;
      round = next;
      taken.add(next);
      next += 1;
    }
    return { round, row };
  });

  const lastRound = Math.max(0, ...placed.map((p) => p.round), ...taken);
  const totalRounds = isArena
    ? placed.length
    : Math.max(meta.totalRounds ?? 0, lastRound);

  const rounds = [];
  for (let round = 1; round <= totalRounds; round++) {
    const games = placed.filter((p) => p.round === round).map((p) => p.row);
    const entry = entries.find((e) => e.round === round) ?? null;
    rounds.push({
      round,
      games,
      entry: games.length ? null : entry,
      status: games.length ? "game" : entry ? "result" : "missing",
    });
  }

  // Every known result: games where the player is identified, plus
  // result-only entries.
  const results = [
    ...rounds.flatMap((r) =>
      r.games
        .filter((g) => g.result)
        .map((g) => ({
          result: g.result,
          opponentElo: eloNumber(g.opponentElo),
          color: g.myColor,
          withMoves: true,
        })),
    ),
    ...rounds
      .filter((r) => r.status === "result")
      .map((r) => ({
        result: r.entry.result,
        opponentElo: eloNumber(r.entry.opponentElo),
        color: r.entry.color ?? null,
        withMoves: false,
      })),
  ];
  const count = (predicate) => results.filter(predicate).length;
  const accuracies = rows
    .map((r) => r.myAccuracy)
    .filter((a) => a !== null && a !== undefined);
  const dates = ordered.map(playedTime);

  return {
    ...event,
    name: meta.name || event.name,
    rounds,
    totalRounds,
    isArena,
    gameCount: rows.length,
    score: results.reduce((sum, r) => sum + POINTS[r.result], 0),
    played: results.length,
    record: {
      win: count((r) => r.result === "win"),
      draw: count((r) => r.result === "draw"),
      loss: count((r) => r.result === "loss"),
    },
    performance: performanceRating(results),
    avgAccuracy: accuracies.length
      ? Math.round(accuracies.reduce((s, a) => s + a, 0) / accuracies.length)
      : null,
    coverage: {
      rounds: totalRounds,
      withMoves: rounds.filter((r) => r.status === "game").length,
      resultOnly: rounds.filter((r) => r.status === "result").length,
      missing: rounds.filter((r) => r.status === "missing").length,
      wins: count((r) => r.result === "win"),
      winsWithMoves: count((r) => r.result === "win" && r.withMoves),
    },
    startedAt: dates.length ? Math.min(...dates) : (meta.createdAt ?? null),
    endedAt: dates.length ? Math.max(...dates) : (meta.createdAt ?? null),
  };
};

/**
 * Every event in the archive (plus events that exist only as extras, e.g.
 * an over-the-board event with no game recorded yet), newest first.
 * @param {object[]} rows summarizeArchivedGame output for the profile
 * @param {object} [metaByKey] loadTournamentMeta(profileId)
 */
export const groupTournaments = (rows, metaByKey = {}) => {
  const byKey = new Map();
  for (const row of rows) {
    const event = tournamentOf(row.game);
    if (!event?.key) continue;
    if (!byKey.has(event.key)) byKey.set(event.key, { event, rows: [] });
    const group = byKey.get(event.key);
    group.rows.push(row);
    // A name from the API beats one guessed from headers.
    if (row.game.tournament?.name) group.event = row.game.tournament;
  }
  for (const [key, meta] of Object.entries(metaByKey)) {
    if (byKey.has(key)) continue;
    byKey.set(key, {
      event: {
        key,
        platform: "manual",
        id: null,
        name: meta.name || key,
        kind: "event",
      },
      rows: [],
    });
  }
  return [...byKey.values()]
    .map(({ event, rows: eventRows }) =>
      buildTournament(event, eventRows, metaByKey[event.key]),
    )
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
};

/**
 * A plain-language warning when the recorded games may not represent the
 * event — e.g. only the losses were written down. Null when coverage is fine.
 * @param {object} tournament buildTournament output
 */
export const coverageWarning = ({ coverage, isArena }) => {
  if (isArena) return null;
  const notes = [];
  const recorded = coverage.withMoves;
  if (coverage.rounds > 0 && recorded < coverage.rounds) {
    notes.push(`${coverage.rounds} 輪裡有 ${recorded} 局有棋譜`);
  }
  if (coverage.wins > coverage.winsWithMoves) {
    notes.push(
      `${coverage.wins} 場勝局只有 ${coverage.winsWithMoves} 局有棋譜`,
    );
  }
  if (notes.length === 0) return null;
  return `${notes.join("，")}。缺的局越多，弱點越容易被高估（尤其只記了輸棋時）。`;
};
