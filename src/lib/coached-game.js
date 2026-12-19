// ── Coached-play (陪練) game records ────────────────────────────────────────
// Turns a coached game — the board plus the coach's per-move log (verdicts,
// hints used, take-backs, the student's written thoughts) — into a record
// that is auto-saved for later review, and into an annotated PGN where every
// taken-back mistake survives as a variation.

import { Chess } from "chess.js";

import { VERDICT_LABELS } from "@/lib/critical-moment";

const MISTAKE_VERDICTS = ["inaccuracy", "mistake", "blunder"];
const NAGS = { inaccuracy: "?!", mistake: "?", blunder: "??" };
const GOOD_VERDICTS = ["best", "good"];

/** Moments worth listing in a review: critical positions and real mistakes. */
export const isNotable = (m) =>
  Boolean(m.critical) || MISTAKE_VERDICTS.includes(m.verdict);

/** Did the student find the move at a critical moment on their own, first try? */
export const solvedFirstTry = (m) =>
  Boolean(m.critical) &&
  !m.retried &&
  (m.hintsUsed ?? 0) < 3 &&
  GOOD_VERDICTS.includes(m.verdict);

/** Counts for a coached game's log. */
export const summarizeLog = (log) => {
  const count = (predicate) => log.filter(predicate).length;
  return {
    coachedMoves: log.length,
    critical: count((m) => m.critical),
    solvedFirstTry: count(solvedFirstTry),
    inaccuracies: count((m) => m.verdict === "inaccuracy"),
    mistakes: count((m) => m.verdict === "mistake"),
    blunders: count((m) => m.verdict === "blunder"),
    takebacks: count((m) => m.retried),
    hintsUsed: count((m) => (m.hintsUsed ?? 0) > 0),
    answersRevealed: count((m) => (m.hintsUsed ?? 0) >= 3),
  };
};

/** PGN result token for a game's current state. */
export const gameResult = (game) => {
  if (game.isCheckmate()) return game.turn() === "w" ? "0-1" : "1-0";
  if (game.isDraw() || game.isStalemate()) return "1/2-1/2";
  return "*";
};

// PGN comments end at "}", so it can't appear inside one.
const cleanComment = (text) =>
  String(text).replaceAll("}", ")").replaceAll(/\s+/g, " ").trim();

const pct = (value) =>
  value === null || value === undefined ? "?" : `${Math.round(value)}%`;

/** One coached move as a PGN comment (Chinese, like the coach panel). */
export const momentComment = (m) => {
  const parts = [];
  if (m.verdict) {
    parts.push(
      `${VERDICT_LABELS[m.verdict] ?? m.verdict}（勝率 ${pct(m.winBefore)}→${pct(m.winAfter)}）`,
    );
  }
  if (m.critical) parts.push("關鍵局面");
  if (m.bestSan && m.bestSan !== m.san) {
    parts.push(
      `最佳 ${[m.bestSan, ...(m.bestLineSan ?? []).slice(1)].join(" ")}`,
    );
  }
  if (m.retried) parts.push("悔棋重下");
  const hints = m.hintsUsed ?? 0;
  if (hints >= 3) parts.push("看了答案");
  else if (hints > 0) parts.push(`用了 ${hints} 個提示`);
  else if (m.scanUsed) parts.push("看了局面重點");
  if (m.thoughts?.trim()) parts.push(`想法：「${m.thoughts.trim()}」`);
  return cleanComment(parts.join("；"));
};

const pgnDate = (ts) => {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
};

const uciMove = (uci) => ({
  from: uci.slice(0, 2),
  to: uci.slice(2, 4),
  promotion: uci[4],
});

/**
 * The moves from the game's start to (and including) a logged move. Uses
 * the line recorded with the move; older records without one fall back to
 * the main line, which only works while that position is still on it.
 */
const pathOfMoment = (m, history) => {
  if (Array.isArray(m.line)) return [...m.line, uciMove(m.uci)];
  const index = history.findIndex((h) => h.before === m.fen);
  return index === -1
    ? null
    : [...history.slice(0, index).map((h) => h.san), uciMove(m.uci)];
};

/**
 * A move tree from `startFen`: the main line first (so it stays first at
 * every branch), then every other path. Paths that don't replay are skipped.
 */
const buildMoveTree = (startFen, paths) => {
  const root = { children: [] };
  for (const path of paths) {
    const board = new Chess(startFen);
    const moves = [];
    try {
      for (const step of path) moves.push(board.move(step));
    } catch {
      continue;
    }
    let node = root;
    for (const move of moves) {
      let child = node.children.find((c) => c.move.lan === move.lan);
      if (!child) {
        child = { move, children: [] };
        node.children.push(child);
      }
      node = child;
    }
  }
  return root;
};

/**
 * PGN of a coached game with the coach's notes: NAGs and comments on coached
 * moves, and every move that was taken back — by the coach's take-back or by
 * undoing several moves — as a variation where it left the game's line.
 * @param {{ game: import("chess.js").Chess, log: object[], white?: string, black?: string, date?: number }} options
 */
export const buildAnnotatedPgn = ({
  game,
  log,
  white = "?",
  black = "?",
  date = Date.now(),
}) => {
  const history = game.history({ verbose: true });
  const startFen = history[0]?.before ?? game.fen();
  const result = gameResult(game);
  const headers = {
    Event: "陪練",
    Site: "Chess Coach",
    Date: pgnDate(date),
    White: white,
    Black: black,
    Result: result,
  };
  if (startFen !== new Chess().fen()) {
    headers.SetUp = "1";
    headers.FEN = startFen;
  }

  const tokens = [];
  const summary = summarizeLog(log);
  if (log.length > 0) {
    tokens.push(
      `{${cleanComment(
        `陪練紀錄：關鍵局面 ${summary.critical} 個，第一次就下對 ${summary.solvedFirstTry} 個；` +
          `不精確 ${summary.inaccuracies}、失誤 ${summary.mistakes}、大失誤 ${summary.blunders}；悔棋 ${summary.takebacks} 次`,
      )}}`,
    );
  }

  const tree = buildMoveTree(startFen, [
    history.map((h) => h.san),
    ...log.map((m) => pathOfMoment(m, history)).filter(Boolean),
  ]);

  // The coach's note for a move: the one that stood, else the last try.
  const noteFor = (move) => {
    const notes = log.filter(
      (m) => m.fen === move.before && m.uci === move.lan,
    );
    return notes.findLast((m) => !m.retried) ?? notes.at(-1) ?? null;
  };

  // A black move right after a comment or variation needs "N...".
  const moveText = (move, needsNumber) => {
    const moveNumber = Number(move.before.split(" ")[5]);
    let text =
      move.color === "w"
        ? `${moveNumber}. ${move.san}`
        : needsNumber
          ? `${moveNumber}... ${move.san}`
          : move.san;
    const note = noteFor(move);
    if (!note) return { text, commented: false };
    text += NAGS[note.verdict] ?? "";
    const comment = momentComment(note);
    if (comment) text += ` {${comment}}`;
    return { text, commented: Boolean(comment) };
  };

  // Main continuation from `parent`, with each sibling as a (variation).
  const writeFrom = (parent, needsNumber) => {
    const out = [];
    let need = needsNumber;
    let node = parent;
    while (node.children.length > 0) {
      const [main, ...alternatives] = node.children;
      const { text, commented } = moveText(main.move, need);
      out.push(text);
      need = commented;
      for (const alternative of alternatives) {
        const first = moveText(alternative.move, true);
        const rest = writeFrom(alternative, first.commented);
        out.push(`(${[first.text, ...rest].join(" ")})`);
        need = true;
      }
      node = main;
    }
    return out;
  };

  tokens.push(...writeFrom(tree, true), result);

  const headerText = Object.entries(headers)
    .map(([key, value]) => `[${key} "${String(value).replaceAll('"', "'")}"]`)
    .join("\n");
  return `${headerText}\n\n${tokens.join(" ")}\n`;
};

/**
 * The record auto-saved for a coached game (stored with the Saved Games, so
 * it syncs to the cloud like them). Same id on every save: one record per
 * game, updated as it goes.
 */
export const buildCoachedRecord = ({
  id,
  startedAt,
  game,
  moveHistory,
  log,
  opponentMode,
  opponentLabel,
  playerColor,
  difficulty,
  boardOrientation,
  white,
  black,
  profileId = null,
}) => {
  const summary = summarizeLog(log);
  const result = gameResult(game);
  return {
    id,
    kind: "coached",
    name: `陪練 · vs ${opponentLabel} · ${moveHistory.length} 步`,
    startedAt,
    profileId,
    fen: game.fen(),
    pgn: game.pgn(),
    annotatedPgn: buildAnnotatedPgn({
      game,
      log,
      white,
      black,
      date: startedAt,
    }),
    moveHistory,
    opponent: opponentMode === "self" ? "manual" : "engine",
    difficulty,
    boardOrientation,
    playerColor,
    coached: {
      opponentMode,
      coachedSide: playerColor,
      result,
      summary,
      log,
    },
  };
};

/**
 * The game replayed up to the position `fen` (so the moves before it are
 * kept), or just that position if it isn't on the game's main line.
 */
export const gameUpToFen = (pgn, fen) => {
  const full = new Chess();
  try {
    full.loadPgn(pgn);
  } catch {
    return new Chess(fen);
  }
  const history = full.history({ verbose: true });
  const index = history.findIndex((m) => m.before === fen);
  if (index === -1) return new Chess(fen);
  const g = new Chess(history[0].before);
  for (const move of history.slice(0, index)) g.move(move.san);
  return g;
};

/**
 * Plain PGN of a coached game for the Game Archive: the main line only, with
 * the coached side named `myName` (the student's account) so weakness stats
 * and the Tactics Notebook know which side's mistakes are theirs.
 * @param {object} record a coached record (buildCoachedRecord)
 * @param {string|null} myName
 */
export const archivePgnFor = (record, myName) => {
  const source = new Chess();
  source.loadPgn(record.annotatedPgn || record.pgn);
  const headers = source.getHeaders();
  const history = source.history({ verbose: true });
  const game = new Chess(history[0]?.before ?? source.fen());
  for (const move of history) game.move(move.san);
  const coachedKey = record.playerColor === "black" ? "Black" : "White";
  const otherKey = coachedKey === "White" ? "Black" : "White";
  const otherName =
    record.coached?.opponentMode === "self"
      ? "對手（自己下）"
      : headers[otherKey] || "?";
  game.setHeader("Event", "陪練");
  game.setHeader("Date", pgnDate(record.startedAt ?? record.timestamp));
  game.setHeader(coachedKey, myName || headers[coachedKey] || "?");
  game.setHeader(otherKey, otherName);
  game.setHeader("Result", gameResult(game));
  return game.pgn();
};

/**
 * Has the coached game gone on (or been retried) since it was archived?
 * @param {object} record a coached record (buildCoachedRecord)
 * @param {object|undefined} archived its Game Archive copy
 */
export const isArchiveStale = (record, archived) =>
  Boolean(archived) &&
  ((archived.moveHistory?.length ?? 0) !== (record.moveHistory?.length ?? 0) ||
    (archived.coachedLogLength ?? 0) !== (record.coached?.log?.length ?? 0));

// Shorter games are only worth filing if something went wrong in them.
const AUTO_ARCHIVE_MIN_PLIES = 10;

/**
 * Should a finished coached game be filed in the Game Archive on its own?
 * Yes once it's long enough to say something about the player, or when the
 * coach logged a mistake or a revealed answer (the full analysis needs at
 * least two moves either way).
 * @param {object} record a coached record (buildCoachedRecord)
 */
export const shouldAutoArchive = (record) => {
  const plies = record?.moveHistory?.length ?? 0;
  if (plies < 2) return false;
  if (plies >= AUTO_ARCHIVE_MIN_PLIES) return true;
  return (record.coached?.log ?? []).some(
    (m) =>
      ["inaccuracy", "mistake", "blunder"].includes(m.verdict) ||
      (m.hintsUsed ?? 0) >= 3,
  );
};

/** What an archived copy reflects: changes when the game goes on or is retried. */
export const archiveKeyOf = (record) =>
  `${record.moveHistory?.length ?? 0}:${record.coached?.log?.length ?? 0}`;
