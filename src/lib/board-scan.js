/**
 * "Where do I start?" — a thinking-direction hint for coached play. It points
 * at facts on the board (what the opponent's last move attacks, which pieces
 * are hanging, how many checks and captures exist) and never names a move,
 * so the student still has to find it. This is the scan a coach asks a
 * student to do every move: threats first, then checks, captures, attacks.
 * Pure chess.js, no engine.
 */

import { Chess } from "chess.js";

import { PIECE_ZH } from "./critical-moment";

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

const pieceSquares = (chess, color) =>
  chess
    .board()
    .flat()
    .filter((cell) => cell && cell.color === color);

/**
 * Pieces of `color` that are in trouble: attacked and undefended, or
 * attacked by something cheaper (defending doesn't help then).
 */
const loosePieces = (chess, color) => {
  const enemy = color === "w" ? "b" : "w";
  const result = [];
  for (const { square, type } of pieceSquares(chess, color)) {
    if (type === "k") continue;
    const attackers = chess.attackers(square, enemy);
    if (attackers.length === 0) continue;
    const cheapest = Math.min(
      ...attackers.map((s) => VALUE[chess.get(s).type]),
    );
    const defended = chess.attackers(square, color).length > 0;
    if (!defended) {
      result.push({ square, piece: type, reason: "undefended" });
    } else if (cheapest < VALUE[type]) {
      const by = attackers.find((s) => VALUE[chess.get(s).type] === cheapest);
      result.push({
        square,
        piece: type,
        reason: "cheaper-attacker",
        attacker: chess.get(by).type,
      });
    }
  }
  // Most valuable first.
  return result.sort((a, b) => VALUE[b.piece] - VALUE[a.piece]);
};

/**
 * @param {string} fen the student to move
 * @param {{ to: string, san: string }|null} [lastMove] the opponent's last move
 */
export const scanPosition = (fen, lastMove = null) => {
  const chess = new Chess(fen);
  const me = chess.turn();
  const enemy = me === "w" ? "b" : "w";
  const moves = chess.moves({ verbose: true });

  // Which of my pieces the piece that just moved now hits.
  let lastMoveHits = [];
  const moved = lastMove ? chess.get(lastMove.to) : null;
  if (moved && moved.color === enemy) {
    lastMoveHits = pieceSquares(chess, me)
      .filter(({ square }) =>
        chess.attackers(square, enemy).includes(lastMove.to),
      )
      .map(({ square, type }) => ({ square, piece: type }))
      .sort((a, b) => VALUE[b.piece] - VALUE[a.piece]);
  }

  // My least active piece (by legal moves), for quiet positions.
  let passive = null;
  // Minor pieces first: a rook stuck on a1 early on is normal.
  if (!chess.inCheck()) {
    const candidates = pieceSquares(chess, me).filter(({ type }) =>
      ["n", "b"].includes(type),
    );
    const pool = candidates.some(
      ({ square }) => moves.filter((m) => m.from === square).length < 2,
    )
      ? candidates
      : pieceSquares(chess, me).filter(({ type }) =>
          ["n", "b", "r", "q"].includes(type),
        );
    for (const { square, type } of pool) {
      const count = moves.filter((m) => m.from === square).length;
      if (!passive || count < passive.moves) {
        passive = { square, piece: type, moves: count };
      }
    }
  }

  return {
    inCheck: chess.inCheck(),
    lastMove:
      lastMove && moved ? { san: lastMove.san, piece: moved.type } : null,
    lastMoveHits,
    threatened: loosePieces(chess, me),
    targets: loosePieces(chess, enemy),
    checks: moves.filter((m) => m.san.includes("+") || m.san.includes("#"))
      .length,
    captures: moves.filter((m) => m.captured).length,
    passive,
  };
};

const name = ({ square, piece }) => `${square} ${PIECE_ZH[piece]}`;

/**
 * The scan as short coaching lines.
 * @returns {{ tone: 'danger'|'chance'|'tip', text: string }[]}
 */
export const describeScan = (scan) => {
  const lines = [];
  if (scan.inCheck) {
    lines.push({
      tone: "danger",
      text: "你被將軍了。先處理將軍：王逃開、擋住，或吃掉將軍的子，三種都想一下。",
    });
  }
  if (scan.lastMove && scan.lastMoveHits.length > 0) {
    lines.push({
      tone: "danger",
      text: `對手上一步走了 ${scan.lastMove.san}，這顆${PIECE_ZH[scan.lastMove.piece]}現在攻擊你的 ${scan.lastMoveHits.slice(0, 3).map(name).join("、")}。這是威脅，還是陷阱？`,
    });
  } else if (scan.lastMove && !scan.inCheck) {
    lines.push({
      tone: "tip",
      text: `對手上一步 ${scan.lastMove.san} 沒有直接攻擊你的子。想想他走這步是為了什麼：準備什麼計畫？讓哪顆子能動？`,
    });
  }
  for (const t of scan.threatened.slice(0, 2)) {
    lines.push({
      tone: "danger",
      text:
        t.reason === "undefended"
          ? `你的 ${name(t)} 被攻擊，而且沒人保護。`
          : `你的 ${name(t)} 被對手的${PIECE_ZH[t.attacker]}攻擊。便宜的子攻擊貴的子，有人保護也沒用。`,
    });
  }
  for (const t of scan.targets.slice(0, 2)) {
    lines.push({
      tone: "chance",
      text:
        t.reason === "undefended"
          ? `對手的 ${name(t)} 沒人保護，你攻擊得到。能不能吃，先算對手怎麼回。`
          : `對手的 ${name(t)} 被你的${PIECE_ZH[t.attacker]}攻擊，用便宜的子換貴的子。值不值得？先算一下。`,
    });
  }
  if (scan.checks + scan.captures > 0) {
    const parts = [
      scan.checks > 0 ? `${scan.checks} 步將軍` : null,
      scan.captures > 0 ? `${scan.captures} 步吃子` : null,
    ].filter(Boolean);
    lines.push({
      tone: "tip",
      text: `你有 ${parts.join("、")}。不一定要下，但每一步都先看過、算到對手的回應。`,
    });
  }
  const quiet =
    !scan.inCheck &&
    scan.threatened.length === 0 &&
    scan.targets.length === 0 &&
    scan.lastMoveHits.length === 0;
  if (quiet) {
    lines.push({
      tone: "tip",
      text: "沒有子被威脅，也沒有懸著的子，這是一步「計畫棋」。",
    });
    if (scan.passive) {
      lines.push({
        tone: "tip",
        text: `你最不活躍的子是 ${name(scan.passive)}（現在只能走 ${scan.passive.moves} 步）。想想怎麼讓它動起來，或讓別的子變得更好。`,
      });
    }
  }
  return lines;
};
