/**
 * Offline "coach" layer — no LLM required.
 *
 * Turns the raw tactical primitives in intelligence.js (hanging pieces,
 * pins/skewers, forks) plus some static positional checks (king safety,
 * pawn structure, material) into human-readable coaching notes:
 * • What to attack (opponent's weaknesses)
 * • What to watch out for (our own weaknesses)
 * • What tactic explains a given engine line
 */

import { Chess } from "chess.js";

import {
  detectFork,
  detectPinsAndSkewers,
  findHangingPieces,
  isSquareAttackedBy,
  PIECE_NAMES,
} from "./intelligence";

const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

const otherColor = (color) => (color === "w" ? "b" : "w");
const colorName = (color) => (color === "w" ? "White" : "Black");
const sqName = (r, c) => `${String.fromCharCode(97 + c)}${8 - r}`;
const fileLetter = (c) => String.fromCharCode(97 + c);

// ─── Material ────────────────────────────────────────────────────────────────
const computeMaterial = (game) => {
  let white = 0;
  let black = 0;
  for (const row of game.board()) {
    for (const sq of row) {
      if (!sq) continue;
      const value = PIECE_VALUES[sq.type] || 0;
      if (sq.color === "w") white += value;
      else black += value;
    }
  }
  return { white, black, diff: white - black };
};

// ─── Pawn structure: isolated / doubled / passed ──────────────────────────────
const collectPawnFiles = (board, color) => {
  const filesWithPawns = Array.from({ length: 8 }, () => []);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (sq && sq.type === "p" && sq.color === color) {
        filesWithPawns[c].push(r);
      }
    }
  }
  return filesWithPawns;
};

const isPawnPassed = (board, color, enemy, r, c) => {
  for (const nc of [c - 1, c, c + 1]) {
    if (nc < 0 || nc > 7) continue;
    for (let er = 0; er < 8; er++) {
      const esq = board[er][nc];
      if (!esq || esq.type !== "p" || esq.color !== enemy) continue;
      const isAhead = color === "w" ? er < r : er > r;
      if (isAhead) return false;
    }
  }
  return true;
};

const analyzePawnStructure = (game, color) => {
  const board = game.board();
  const filesWithPawns = collectPawnFiles(board, color);
  const enemy = otherColor(color);
  const isolated = [];
  const doubled = [];
  const passed = [];

  for (let c = 0; c < 8; c++) {
    const rows = filesWithPawns[c];
    if (rows.length === 0) continue;

    const hasNeighborFile =
      (c > 0 && filesWithPawns[c - 1].length > 0) ||
      (c < 7 && filesWithPawns[c + 1].length > 0);
    if (!hasNeighborFile) rows.forEach((r) => isolated.push(sqName(r, c)));
    if (rows.length > 1) doubled.push(fileLetter(c));

    for (const r of rows) {
      if (isPawnPassed(board, color, enemy, r, c)) passed.push(sqName(r, c));
    }
  }

  return { isolated, doubled, passed };
};

// ─── King safety: pawn shield, open file, attackers nearby ────────────────────
const findKingSquare = (board, color) => {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (sq && sq.type === "k" && sq.color === color) return [r, c];
    }
  }
  return null;
};

const countPawnShield = (board, color, kr, kc) => {
  const shieldRank = color === "w" ? kr - 1 : kr + 1;
  if (shieldRank < 0 || shieldRank > 7) return 0;
  let count = 0;
  for (const nc of [kc - 1, kc, kc + 1]) {
    if (nc < 0 || nc > 7) continue;
    const sq = board[shieldRank][nc];
    if (sq && sq.type === "p" && sq.color === color) count++;
  }
  return count;
};

const countKingZoneAttackers = (game, enemy, kr, kc) => {
  let count = 0;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const r = kr + dr;
      const c = kc + dc;
      if (r < 0 || r > 7 || c < 0 || c > 7) continue;
      if (isSquareAttackedBy(game, sqName(r, c), enemy)) count++;
    }
  }
  return count;
};

const rateKingSafety = ({
  castled,
  canStillCastle,
  attackerSquares,
  shieldCount,
  openFile,
}) => {
  if (!castled && !canStillCastle) return "exposed";
  if (attackerSquares >= 2) return "shaky";
  if (castled && shieldCount < 2) return "shaky";
  if (!castled && openFile) return "shaky";
  return "solid";
};

const analyzeKingSafety = (game, color, fen) => {
  const board = game.board();
  const kingSquare = findKingSquare(board, color);
  if (!kingSquare) return null;
  const [kr, kc] = kingSquare;

  const castled =
    color === "w"
      ? kr === 7 && (kc === 6 || kc === 2)
      : kr === 0 && (kc === 6 || kc === 2);
  const castlingRights = fen.split(" ")[2] || "";
  const canStillCastle =
    color === "w"
      ? castlingRights.includes("K") || castlingRights.includes("Q")
      : castlingRights.includes("k") || castlingRights.includes("q");

  const shieldCount = countPawnShield(board, color, kr, kc);
  const openFile = !board.some((row) => {
    const sq = row[kc];
    return sq && sq.type === "p" && sq.color === color;
  });
  const attackerSquares = countKingZoneAttackers(
    game,
    otherColor(color),
    kr,
    kc,
  );

  return {
    square: sqName(kr, kc),
    castled,
    canStillCastle,
    shieldCount,
    openFile,
    attackerSquares,
    rating: rateKingSafety({
      castled,
      canStillCastle,
      attackerSquares,
      shieldCount,
      openFile,
    }),
  };
};

// ─── Full static position report ──────────────────────────────────────────────
/**
 * Analyze the current position for both sides — no engine call needed.
 * @param {string} fen
 */
export const analyzePosition = (fen) => {
  const game = new Chess(fen);

  const pinsOnWhite = detectPinsAndSkewers(game, "b");
  const pinsOnBlack = detectPinsAndSkewers(game, "w");

  return {
    sideToMove: game.turn(),
    material: computeMaterial(game),
    pawnStructure: {
      w: analyzePawnStructure(game, "w"),
      b: analyzePawnStructure(game, "b"),
    },
    king: {
      w: analyzeKingSafety(game, "w", fen),
      b: analyzeKingSafety(game, "b", fen),
    },
    hanging: {
      w: findHangingPieces(game, "w"),
      b: findHangingPieces(game, "b"),
    },
    pins: { w: pinsOnWhite.pins, b: pinsOnBlack.pins },
    skewers: { w: pinsOnWhite.skewers, b: pinsOnBlack.skewers },
  };
};

// ─── Turn the static report into coaching bullets ─────────────────────────────

const describeMaterial = (material) => {
  if (material.diff === 0) return "Material is even.";
  const leader = material.diff > 0 ? "White" : "Black";
  const amount = Math.abs(material.diff);
  return `${leader} is up ${amount} point${amount === 1 ? "" : "s"} of material.`;
};

const describeKingSafety = (king) => {
  const notes = [];
  for (const color of ["w", "b"]) {
    const k = king[color];
    if (!k) continue;
    if (k.rating === "exposed") {
      notes.push(`${colorName(color)}'s king on ${k.square} is exposed.`);
    } else if (k.rating === "shaky") {
      notes.push(`${colorName(color)}'s king on ${k.square} could be safer.`);
    }
  }
  return notes.length ? notes.join(" ") : "Both kings are reasonably safe.";
};

const describePawnStructure = (pawnStructure) => {
  const notes = [];
  for (const color of ["w", "b"]) {
    const ps = pawnStructure[color];
    if (ps.isolated.length) {
      notes.push(
        `${colorName(color)} has an isolated pawn on ${ps.isolated[0]}`,
      );
    }
    if (ps.passed.length) {
      notes.push(`${colorName(color)} has a passed pawn on ${ps.passed[0]}`);
    }
  }
  return notes.length ? `${notes.join("; ")}.` : null;
};

const targetsFromWeaknesses = (report, victimColor, into) => {
  for (const h of report.hanging[victimColor]) {
    into.push(
      `The ${colorName(victimColor)} ${PIECE_NAMES[h.piece]} on ${h.square} is undefended — worth ${h.value} point${h.value === 1 ? "" : "s"} if you can win it.`,
    );
  }
  for (const p of report.pins[victimColor]) {
    const isAbsolute = p.pinnedAgainst === "k";
    into.push(
      `The ${colorName(victimColor)} ${PIECE_NAMES[p.pinnedPiece]} on ${p.pinnedSquare} is pinned${isAbsolute ? " to the king" : ""} — add another attacker to win it.`,
    );
  }
  for (const s of report.skewers[victimColor]) {
    into.push(
      `The ${colorName(victimColor)} ${PIECE_NAMES[s.skeweredPiece]} on ${s.skeweredSquare} is skewered — it must move, exposing the ${PIECE_NAMES[s.collateralPiece]} behind it.`,
    );
  }
  const kingInfo = report.king[victimColor];
  if (kingInfo && kingInfo.rating !== "solid") {
    into.push(
      `The ${colorName(victimColor)} king on ${kingInfo.square} looks ${kingInfo.rating}${kingInfo.openFile ? ` (open ${kingInfo.square[0]}-file)` : ""} — look for ways to open lines toward it.`,
    );
  }
  const ps = report.pawnStructure[victimColor];
  if (ps.isolated.length) {
    into.push(
      `${colorName(victimColor)} has an isolated pawn on ${ps.isolated[0]} — a long-term target to blockade and win.`,
    );
  }
};

/**
 * Build coaching notes for whoever is on the move: where to attack (the
 * opponent's weaknesses) and what to watch out for (our own weaknesses).
 * @param {string} fen
 */
export const buildCoachInsights = (fen) => {
  const report = analyzePosition(fen);
  const me = report.sideToMove;
  const opponent = otherColor(me);

  const attackTargets = [];
  const watchOutFor = [];
  targetsFromWeaknesses(report, opponent, attackTargets);
  targetsFromWeaknesses(report, me, watchOutFor);

  const assessment = [
    describeMaterial(report.material),
    describeKingSafety(report.king),
    describePawnStructure(report.pawnStructure),
  ].filter(Boolean);

  return { report, assessment, attackTargets, watchOutFor };
};

// ─── Explain the tactic behind an engine line's first move ────────────────────
/**
 * Classify the tactical motif(s) behind the first move of a PV line, by
 * playing it out and re-running the same detectors used for live threats.
 * @param {string} fen
 * @param {string[]} pvUci UCI moves, e.g. ["e2e4", "e7e5"]
 */
export const classifyLineMotifs = (fen, pvUci = []) => {
  if (!pvUci.length) return [];

  const game = new Chess(fen);
  const uci = pvUci[0];
  let move;
  try {
    move = game.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4],
    });
  } catch {
    return [];
  }
  if (!move) return [];

  const motifs = [];
  if (move.captured) motifs.push(`captures the ${PIECE_NAMES[move.captured]}`);
  if (game.inCheck()) motifs.push("delivers check");

  const fork = detectFork(game, move.color, move.to);
  if (fork) {
    const names = fork.targets.map((t) => PIECE_NAMES[t.piece]).join(" and ");
    motifs.push(`forks the ${names}`);
  }

  const { pins, skewers } = detectPinsAndSkewers(game, move.color);
  if (pins.some((p) => p.attackerSquare === move.to)) {
    motifs.push("creates a pin");
  }
  if (skewers.some((s) => s.attackerSquare === move.to)) {
    motifs.push("creates a skewer");
  }

  if (!move.captured) {
    const leftHanging = findHangingPieces(game, otherColor(move.color));
    if (leftHanging.length > 0) {
      motifs.push(
        `leaves the ${PIECE_NAMES[leftHanging[0].piece]} on ${leftHanging[0].square} hanging`,
      );
    }
  }

  return motifs;
};
