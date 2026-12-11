// ── Endgame diagnosis: does the player lose points once the pieces are off? ─
// Pure functions over the analyzed-game archive (no engine calls). Answers
// three questions before any endgame study is scheduled:
//   1. When a game reaches an endgame, does the result match the eval at the
//      moment it began (winning endgames won, losing ones saved)?
//   2. Are the player's endgame moves costlier than their earlier ones, and
//      how many of those are played in time trouble?
//   3. In games where a +2 lead was not won, was it lost before or during
//      the endgame?
// "Costly" uses the AI export's definition (a drop of at least 12 points of
// win probability), so the numbers compare with the exported baseline.

import {
  clockBeforePly,
  isTimePressure,
  parseClocks,
  parseTimeControl,
} from "./clock";
import { winProbability } from "./game-story";
import { gameDate, mySideForGame } from "./weakness-stats";

// Same thresholds as ai-export.js.
export const WINNING_EVAL = 2; // pawns
export const COSTLY_WIN_DROP = 12; // win-probability points

// An endgame here is at most this many pieces (queens, rooks, bishops,
// knights) on the board, both sides together: R+B vs R+N, R vs R, Q vs Q.
// position-features' phase detector also counts queenless middlegames with
// two rooks and two minors each, which are not what endgame study fixes.
export const ENDGAME_MAX_PIECES = 4;

// Only positions still in the balance count in the costly-move rates: from
// +6 even a bad move barely moves the win probability, and endgames are
// often already decided, which would flatter them.
export const CONTESTED_EVAL = 4; // pawns

// A +2 lead counts as thrown away only by a move made while still at least
// this far ahead; a blunder after the lead had already gone isn't where it went.
export const LEAD_EVAL = 1; // pawns

// Moves 1–10 are mostly book, so they don't count as "before the endgame".
export const BOOK_MOVES = 10;

// Fewer endgame games than this and the verdict would be noise.
export const MIN_ENDGAME_GAMES = 5;

// Endgame costly-move rate this many times the earlier rate is a weakness.
export const WEAK_RATE_RATIO = 1.3;

// Winning endgames converted below this share is a weakness.
export const MIN_CONVERSION_PCT = 75;

// A costly move played this fast with plenty of time left was rushed.
export const QUICK_MOVE_SECONDS = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

export const ENDGAME_TYPES = [
  { id: "pawn", label: "兵殘局" },
  { id: "rook", label: "車殘局" },
  { id: "minor", label: "輕子殘局" },
  { id: "rookMinor", label: "車＋輕子" },
  { id: "queen", label: "后殘局" },
  { id: "other", label: "后＋其他子" },
];

const resultFor = (tag, side) => {
  if (tag === "1/2-1/2") return "draw";
  if (tag === "1-0") return side === "w" ? "win" : "loss";
  if (tag === "0-1") return side === "b" ? "win" : "loss";
  return null;
};

const SCORE = { win: 1, draw: 0.5, loss: 0 };

// How a game without one decisive move ended, from the Termination header:
// Chess.com "won on time" / "drawn by timeout vs insufficient material",
// Lichess "Time forfeit", "drawn by stalemate", "drawn by repetition".
const quietEnding = (game) => {
  const text = (game.headers?.Termination || "").toLowerCase();
  if (/time|forfeit/.test(text)) return "clock";
  if (/stalemate/.test(text)) return "stalemate";
  if (/repetition/.test(text)) return "repetition";
  return "drift";
};

const pieceCount = (fen) => (fen.split(" ")[0].match(/[qrbn]/gi) || []).length;

/**
 * Whether a position is an endgame for this diagnosis.
 * @param {string} fen position to classify
 */
export const isEndgamePosition = (fen) => pieceCount(fen) <= ENDGAME_MAX_PIECES;

/**
 * Endgame type from the pieces on the board (both sides together).
 * @param {string} fen an endgame position
 */
export const endgameType = (fen) => {
  const placement = fen.split(" ")[0].toLowerCase();
  const count = (piece) => placement.split(piece).length - 1;
  const queens = count("q");
  const rooks = count("r");
  const minors = count("n") + count("b");
  if (queens + rooks + minors === 0) return "pawn";
  if (queens > 0) return queens + rooks + minors === queens ? "queen" : "other";
  if (rooks > 0 && minors === 0) return "rook";
  if (rooks === 0) return "minor";
  return "rookMinor";
};

const entryBucket = (evalPawns) => {
  if (evalPawns >= WINNING_EVAL) return "winning";
  if (evalPawns <= -WINNING_EVAL) return "losing";
  return "balanced";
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

const percent = (n, total) => (total ? Math.round((n / total) * 100) : null);

// Everything the diagnosis needs from one game, from the player's side.
const inspectGame = (game, side) => {
  const summary = game.analysis?.moveSummary;
  const history = game.analysis?.evalHistory;
  if (!summary?.length || history?.length !== summary.length + 1) return null;

  // evals[ply] = the player's eval (pawns) before ply was played.
  const evals = history.map((e) => (side === "w" ? e.score : -e.score));
  const clocks = clockFacts(game, summary.length);

  let entryPly = -1;
  const ownMoves = [];
  summary.forEach((move, ply) => {
    const fen = move.preFen ?? move.fen;
    if (entryPly < 0 && isEndgamePosition(fen)) entryPly = ply;
    if (move.side !== side) return;
    const drop = winProbability(evals[ply]) - winProbability(evals[ply + 1]);
    // Once an endgame, always an endgame: a promotion doesn't undo it.
    const endgame = entryPly >= 0;
    ownMoves.push({
      move,
      ply,
      drop,
      costly: drop >= COSTLY_WIN_DROP,
      contested: Math.abs(evals[ply]) < CONTESTED_EVAL,
      endgame,
      type: endgame ? endgameType(fen) : null,
      clock: clocks?.[ply] ?? null,
    });
  });

  return {
    game,
    side,
    result: resultFor(game.headers?.Result, side),
    evals,
    entryPly,
    ownMoves,
    hasClock: clocks !== null,
  };
};

// Where a +2 lead that wasn't won went: the player's costliest move after
// first reaching +2 while still at least LEAD_EVAL ahead, or no single move
// (drifted away / flagged).
const leadLostAt = (facts) => {
  const firstWinning = facts.evals.findIndex((e) => e >= WINNING_EVAL);
  const candidates = facts.ownMoves.filter(
    (m) => m.ply >= firstWinning && facts.evals[m.ply] >= LEAD_EVAL,
  );
  const worst = candidates.reduce(
    (best, m) => (!best || m.drop > best.drop ? m : best),
    null,
  );
  const base = {
    gameId: facts.game.id ?? null,
    date: gameDate(facts.game),
    opponent:
      (facts.side === "w"
        ? facts.game.headers?.Black
        : facts.game.headers?.White) || "?",
    side: facts.side,
    result: facts.result,
    peakEval: Math.max(...facts.evals),
  };
  if (!worst || worst.drop < COSTLY_WIN_DROP) {
    return {
      ...base,
      moveNum: null,
      phase: quietEnding(facts.game),
      pressure: false,
    };
  }
  return {
    ...base,
    moveNum: worst.move.moveNum,
    san: worst.move.san,
    phase: worst.endgame ? "endgame" : "before",
    pressure: Boolean(worst.clock?.pressure),
    evalBefore: facts.evals[worst.ply],
    evalAfter: facts.evals[worst.ply + 1],
  };
};

const verdictOf = ({
  endgameGames,
  rates,
  winningEntries,
  costly,
  leadsLost,
}) => {
  if (endgameGames < MIN_ENDGAME_GAMES) return "insufficient";
  const lostInEndgame = leadsLost.filter((l) => l.phase === "endgame").length;
  const weakRate =
    rates.endgame.rate !== null &&
    rates.before.rate !== null &&
    rates.endgame.costly >= 3 &&
    rates.endgame.rate >= rates.before.rate * WEAK_RATE_RATIO;
  const weakConversion =
    winningEntries.games >= 3 &&
    winningEntries.convertedPct < MIN_CONVERSION_PCT;
  if (!weakRate && !weakConversion && lostInEndgame < 2) return "fine";
  if (costly.clocked >= 3 && costly.pressure * 2 >= costly.clocked) {
    return "time";
  }
  return "technique";
};

/**
 * Diagnose the tracked player's endgames.
 * @param {object[]} archivedGames analyzed archive records
 * @param {string|string[]} usernames all of the player's account names
 * @param {{ sinceDays?: number, now?: number }} [options] recency window
 */
export const diagnoseEndgame = (
  archivedGames,
  usernames,
  { sinceDays, now = Date.now() } = {},
) => {
  const allFacts = [];
  for (const game of archivedGames) {
    const side = mySideForGame(game, usernames);
    if (!side) continue;
    if (sinceDays && now - gameDate(game).getTime() > sinceDays * DAY_MS) {
      continue;
    }
    const facts = inspectGame(game, side);
    if (facts?.result) allFacts.push(facts);
  }

  // A game "reaches" the endgame only if the player moves in it at least once.
  const endgameFacts = allFacts.filter((f) =>
    f.ownMoves.some((m) => m.endgame),
  );

  // ── 1. Result against the eval when the endgame began ──
  const entries = { winning: [], balanced: [], losing: [] };
  for (const f of endgameFacts) {
    entries[entryBucket(f.evals[f.entryPly])].push(f);
  }
  const record = (list) => {
    const r = { win: 0, draw: 0, loss: 0 };
    for (const f of list) r[f.result] += 1;
    return r;
  };
  const winningRecord = record(entries.winning);
  const losingRecord = record(entries.losing);
  const winningEntries = {
    games: entries.winning.length,
    record: winningRecord,
    convertedPct: percent(winningRecord.win, entries.winning.length),
    // Points given away against a win.
    pointsDropped: entries.winning.reduce((s, f) => s + 1 - SCORE[f.result], 0),
  };
  const balancedEntries = {
    games: entries.balanced.length,
    record: record(entries.balanced),
  };
  const losingEntries = {
    games: entries.losing.length,
    record: losingRecord,
    savedPct: percent(
      losingRecord.win + losingRecord.draw,
      entries.losing.length,
    ),
  };

  // ── 2. Costly-move rate before vs in the endgame (contested positions) ──
  const rateOf = (moves) => {
    const costlyCount = moves.filter((m) => m.costly).length;
    return {
      moves: moves.length,
      costly: costlyCount,
      rate: percent(costlyCount, moves.length),
    };
  };
  const ownAll = allFacts.flatMap((f) => f.ownMoves);
  const contested = ownAll.filter((m) => m.contested);
  const rates = {
    before: rateOf(
      contested.filter((m) => !m.endgame && m.move.moveNum > BOOK_MOVES),
    ),
    endgame: rateOf(contested.filter((m) => m.endgame)),
  };

  const endgameCostly = ownAll.filter((m) => m.endgame && m.costly);
  const clocked = endgameCostly.filter((m) => m.clock);
  const costly = {
    total: endgameCostly.length,
    clocked: clocked.length,
    pressure: clocked.filter((m) => m.clock.pressure).length,
    rushed: clocked.filter(
      (m) => !m.clock.pressure && m.clock.spent < QUICK_MOVE_SECONDS,
    ).length,
  };

  // A game counts under every endgame type the player made a move in
  // (R+B vs R+N → R vs R → K+P), so the types show where moves went wrong.
  const byType = ENDGAME_TYPES.map(({ id, label }) => {
    const list = endgameFacts.filter((f) =>
      f.ownMoves.some((m) => m.type === id),
    );
    const moves = list.flatMap((f) => f.ownMoves.filter((m) => m.type === id));
    const r = record(list);
    return {
      id,
      label,
      games: list.length,
      record: r,
      scorePct: percent(r.win + r.draw / 2, list.length),
      ...rateOf(moves),
    };
  }).filter((t) => t.games > 0);

  // ── 3. +2 leads that were not won ──
  const leadsLost = allFacts
    .filter((f) => f.result !== "win" && Math.max(...f.evals) >= WINNING_EVAL)
    .map(leadLostAt)
    .sort((a, b) => b.date - a.date);
  const leadGames = allFacts.filter(
    (f) => Math.max(...f.evals) >= WINNING_EVAL,
  ).length;

  const verdict = verdictOf({
    endgameGames: endgameFacts.length,
    rates,
    winningEntries,
    costly,
    leadsLost,
  });

  return {
    games: allFacts.length,
    endgameGames: endgameFacts.length,
    endgameSharePct: percent(endgameFacts.length, allFacts.length),
    winningEntries,
    balancedEntries,
    losingEntries,
    rates,
    costly,
    byType,
    leadGames,
    leadsLost,
    verdict,
  };
};
