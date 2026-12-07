/**
 * Coached play ("陪練"): decide which positions deserve the coach's
 * interruption, and how much a move cost. A real coach stays quiet most of
 * the game and only steps in when the choice actually matters — so a
 * position is "critical" when the best move is clearly better than the
 * alternatives (only one good move), or when a won-ish position needs the
 * right move to stay won. Everything is in win probability (0–100), not
 * centipawns: +8 → +6 changes nothing, 0 → −2 decides the game.
 * Pure functions — Stockfish output in, verdicts out.
 */

import { Chess } from "chess.js";

import { winProbability } from "./game-story";

/** Gap (percentage points) between best and second-best that makes a position critical. */
export const ONLY_MOVE_GAP = 15;
/** Smaller gap that still counts when the player is clearly better. */
export const KEEP_ADVANTAGE_GAP = 8;
const ADVANTAGE_WIN = 65;
/** Positions this decided aren't worth interrupting for. */
const DECIDED_HIGH = 97;
const DECIDED_LOW = 3;

/** Win-probability drops that earn feedback after a move. */
export const DROP_THRESHOLDS = { inaccuracy: 6, mistake: 12, blunder: 25 };

/**
 * Win probability (0–100) for the side to move, from one Stockfish line
 * (scores are side-to-move relative). Mate scores map to 100 / 0.
 * @param {{ scoreCp: number|null, isMate?: boolean, mateIn?: number|null }} line
 */
export const lineWin = (line) => {
  if (!line) return null;
  if (line.isMate) return line.mateIn > 0 ? 100 : 0;
  if (line.scoreCp === null || line.scoreCp === undefined) return null;
  return winProbability(line.scoreCp / 100);
};

/**
 * Is this position (the player to move) worth a coach's interruption?
 * @param {object[]} lines Stockfish MultiPV lines, best first
 * @returns {{ critical: boolean, kind: 'only-move'|'keep-advantage'|null, bestWin: number|null, secondWin: number|null, gap: number }}
 */
export const assessCriticalMoment = (lines = []) => {
  const [best, second] = lines;
  const bestWin = lineWin(best);
  const secondWin = lineWin(second);
  const none = { critical: false, kind: null, bestWin, secondWin, gap: 0 };

  // One legal move, or no data: nothing to decide.
  if (bestWin === null || secondWin === null) return none;
  // Already decided either way — every move wins (or loses).
  if (secondWin >= DECIDED_HIGH || bestWin <= DECIDED_LOW) return none;

  const gap = bestWin - secondWin;
  if (gap >= ONLY_MOVE_GAP) {
    return { critical: true, kind: "only-move", bestWin, secondWin, gap };
  }
  if (bestWin >= ADVANTAGE_WIN && gap >= KEEP_ADVANTAGE_GAP) {
    return { critical: true, kind: "keep-advantage", bestWin, secondWin, gap };
  }
  return { ...none, gap };
};

/**
 * How much the player's move cost.
 * @param {object} options
 * @param {object[]} options.beforeLines MultiPV lines for the position the
 *   player moved from (player to move)
 * @param {object|null} options.afterLine best line after the move (the
 *   opponent to move — so its score is from the opponent's side)
 * @param {string} options.playedUci the move played
 * @returns {{ winBefore: number|null, winAfter: number|null, drop: number, verdict: 'best'|'good'|'inaccuracy'|'mistake'|'blunder'|null }}
 */
export const assessPlayedMove = ({
  beforeLines = [],
  afterLine,
  playedUci,
}) => {
  const winBefore = lineWin(beforeLines[0]);
  const opponentWin = lineWin(afterLine);
  // Checkmate delivered: the opponent has no line at all.
  const winAfter = opponentWin === null ? null : 100 - opponentWin;
  if (winBefore === null) {
    return { winBefore, winAfter, drop: 0, verdict: null };
  }

  if (beforeLines[0]?.pv?.[0] === playedUci) {
    return {
      winBefore,
      winAfter: winAfter ?? winBefore,
      drop: 0,
      verdict: "best",
    };
  }
  if (winAfter === null) {
    return { winBefore, winAfter, drop: 0, verdict: null };
  }

  const drop = Math.max(0, winBefore - winAfter);
  const verdict =
    drop >= DROP_THRESHOLDS.blunder
      ? "blunder"
      : drop >= DROP_THRESHOLDS.mistake
        ? "mistake"
        : drop >= DROP_THRESHOLDS.inaccuracy
          ? "inaccuracy"
          : "good";
  return { winBefore, winAfter, drop, verdict };
};

export const VERDICT_LABELS = {
  best: "最佳著",
  good: "好棋",
  inaccuracy: "不精確",
  mistake: "失誤",
  blunder: "大失誤",
};

/** Should the coach stop and offer a take-back after this move? */
export const shouldOfferTakeback = (assessment) =>
  assessment.verdict === "mistake" || assessment.verdict === "blunder";

/**
 * Where to start coached play from a real game: a few full moves before the
 * mistake, with the same side to move, so the player has to steer into the
 * critical moment instead of being dropped on it like a puzzle.
 * @param {number} mistakePly index of the mistake in the game's move list
 * @param {number} [movesBefore] full moves of run-up
 */
export const startPlyBefore = (mistakePly, movesBefore = 2) =>
  Math.max(mistakePly % 2, mistakePly - movesBefore * 2);

export const PIECE_ZH = {
  p: "兵",
  n: "馬",
  b: "象",
  r: "車",
  q: "后",
  k: "王",
};

/**
 * Three escalating hints toward the engine's best move, all derived from the
 * move itself (never guessed): 1) what kind of move it is, 2) which piece,
 * 3) the move.
 * @param {string} fen position, the student to move
 * @param {string} bestUci engine's best move
 * @returns {{ text: string, arrow?: { startSquare: string, endSquare: string } }[]}
 */
export const buildHints = (fen, bestUci) => {
  if (!bestUci) return [];
  let move;
  try {
    move = new Chess(fen).move({
      from: bestUci.slice(0, 2),
      to: bestUci.slice(2, 4),
      promotion: bestUci[4],
    });
  } catch {
    return [];
  }
  if (!move) return [];

  const kind = move.san.includes("#")
    ? "這裡有一步可以直接將死對手！看看對手的王還能往哪裡逃。"
    : move.captured
      ? `最好的那步會吃掉對手的${PIECE_ZH[move.captured]}。找找看：對手有哪顆棋子沒被保護，或正被你攻擊？`
      : move.san.includes("+")
        ? "最好的那步是將軍。先列出你所有能將軍的著法，一個一個檢查。"
        : move.promotion
          ? "最好的那步是兵升變。"
          : "最好的那步不是吃子也不是將軍，是一步安靜的棋。先想：對手下一步想做什麼？你要怎麼防，或怎麼搶先？";

  return [
    { text: kind },
    {
      text: `動 ${move.from} 的${PIECE_ZH[move.piece]}。這顆棋子可以去哪些格子？哪一格最好？`,
    },
    {
      text: `答案是 ${move.san}。自己在棋盤上走一次，走完教練會解釋為什麼。`,
      arrow: { startSquare: move.from, endSquare: move.to },
    },
  ];
};
