/**
 * Positional "concept cards" — no engine or LLM required.
 *
 * Turns a FEN into a short list of chess-principle judgements (center
 * control, development, king safety, pawn structure, outposts, …) that a
 * student can read while stepping through a game. Each card says which side
 * the factor favors, how strongly, and why in plain language.
 *
 * Unlike a fixed checklist, cards carry a `relevance` score so the panel can
 * show only what matters in *this* position (no "development" card in a rook
 * endgame), and an optional engine eval lets us explain when the static
 * picture disagrees with Stockfish (e.g. up a rook but the eval is 0.00).
 *
 * Attack maps are computed from board geometry (pseudo-legal attacks) rather
 * than chess.js move generation — ~15 features run on every move scrub, and
 * intelligence.js's isSquareAttackedBy builds a new Chess instance per call.
 */

import { Chess } from "chess.js";

import { PIECE_NAMES, PIECE_NAMES_ZH } from "./intelligence";

const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const COLORS = ["w", "b"];

const otherColor = (color) => (color === "w" ? "b" : "w");
const colorName = (color) => (color === "w" ? "White" : "Black");
const colorNameZh = (color) => (color === "w" ? "白方" : "黑方");
const sqName = (r, c) => `${String.fromCharCode(97 + c)}${8 - r}`;
const fileLetter = (c) => String.fromCharCode(97 + c);
const onBoard = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
// Rank from the given side's point of view (1 = own back rank, 8 = enemy's).
const relativeRank = (color, r) => (color === "w" ? 8 - r : r + 1);
// Row index one step "forward" for the given color.
const forward = (color) => (color === "w" ? -1 : 1);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const joinZh = (items) => items.join("、");
const joinEn = (items) =>
  items.length <= 1
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

// ─── Attack maps ──────────────────────────────────────────────────────────────
const KNIGHT_STEPS = [
  [-2, -1],
  [-2, 1],
  [-1, -2],
  [-1, 2],
  [1, -2],
  [1, 2],
  [2, -1],
  [2, 1],
];
const KING_STEPS = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];
const DIAGONALS = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];
const ORTHOGONALS = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

const pieceTargets = (board, r, c, piece) => {
  const targets = [];
  const slide = (directories) => {
    for (const [dr, dc] of directories) {
      let nr = r + dr;
      let nc = c + dc;
      while (onBoard(nr, nc)) {
        targets.push([nr, nc]);
        if (board[nr][nc]) break;
        nr += dr;
        nc += dc;
      }
    }
  };
  const step = (steps) => {
    for (const [dr, dc] of steps) {
      if (onBoard(r + dr, c + dc)) targets.push([r + dr, c + dc]);
    }
  };

  switch (piece.type) {
    case "p": {
      step([
        [forward(piece.color), -1],
        [forward(piece.color), 1],
      ]);
      break;
    }
    case "n": {
      step(KNIGHT_STEPS);
      break;
    }
    case "k": {
      step(KING_STEPS);
      break;
    }
    case "b": {
      slide(DIAGONALS);
      break;
    }
    case "r": {
      slide(ORTHOGONALS);
      break;
    }
    case "q": {
      slide([...DIAGONALS, ...ORTHOGONALS]);
      break;
    }
    default: {
      break;
    }
  }
  return targets;
};

const emptyGrid = (fill) =>
  Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => fill));

/**
 * For each color: how many pieces attack each square, the cheapest attacker,
 * which squares enemy pawns hit, and every piece's target list.
 */
const buildAttackMaps = (board) => {
  const maps = {};
  for (const color of COLORS) {
    maps[color] = {
      count: emptyGrid(0),
      minAttacker: emptyGrid(Infinity),
      pawnAttacks: emptyGrid(false),
      pieces: [], // { r, c, type, targets }
    };
  }
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = board[r][c];
      if (!piece) continue;
      const map = maps[piece.color];
      const targets = pieceTargets(board, r, c, piece);
      map.pieces.push({ r, c, type: piece.type, targets });
      const value = piece.type === "k" ? 100 : PIECE_VALUES[piece.type];
      for (const [tr, tc] of targets) {
        map.count[tr][tc] += 1;
        map.minAttacker[tr][tc] = Math.min(map.minAttacker[tr][tc], value);
        if (piece.type === "p") map.pawnAttacks[tr][tc] = true;
      }
    }
  }
  return maps;
};

// ─── Shared position context ─────────────────────────────────────────────────
const findPieces = (board, color, type) => {
  const found = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (sq && sq.color === color && sq.type === type) found.push([r, c]);
    }
  }
  return found;
};

const countPieces = (board) => {
  const counts = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 },
  };
  for (const row of board) {
    for (const sq of row) {
      if (sq && sq.type !== "k") counts[sq.color][sq.type] += 1;
    }
  }
  return counts;
};

const materialOf = (counts) =>
  Object.entries(counts).reduce(
    (sum, [type, n]) => sum + PIECE_VALUES[type] * n,
    0,
  );

const nonPawnMaterial = (counts) => materialOf(counts) - counts.p;

const detectPhase = (counts, fullmove) => {
  const npm = nonPawnMaterial(counts.w) + nonPawnMaterial(counts.b);
  if (npm <= 26 || (counts.w.q + counts.b.q === 0 && npm <= 32)) {
    return "endgame";
  }
  if (fullmove <= 12 && npm >= 54) return "opening";
  return "middlegame";
};

/**
 * Game phase of a FEN ("opening" | "middlegame" | "endgame"), without
 * building any cards — cheap enough to run on every ply of a game.
 * @param {string} fen position to classify
 */
export const detectPositionPhase = (fen) => {
  const [placement, , , , , fullmove] = fen.split(" ");
  const counts = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 },
  };
  for (const ch of placement) {
    const type = ch.toLowerCase();
    if (!(type in counts.w)) continue;
    counts[ch === type ? "b" : "w"][type] += 1;
  }
  return detectPhase(counts, Number(fullmove) || 1);
};

export const PHASE_LABELS = {
  opening: { zh: "開局", en: "Opening" },
  middlegame: { zh: "中局", en: "Middlegame" },
  endgame: { zh: "殘局", en: "Endgame" },
};

// Pawn rows per file, for structure checks.
const pawnRowsByFile = (board, color) => {
  const files = Array.from({ length: 8 }, () => []);
  for (const [r, c] of findPieces(board, color, "p")) files[c].push(r);
  return files;
};

const isPassed = (context, color, r, c) => {
  const enemyFiles = context.pawnFiles[otherColor(color)];
  for (const nc of [c - 1, c, c + 1]) {
    if (nc < 0 || nc > 7) continue;
    for (const er of enemyFiles[nc]) {
      if (color === "w" ? er < r : er > r) return false;
    }
  }
  return true;
};

const isCastledSquare = (color, r, c) =>
  r === (color === "w" ? 7 : 0) && (c >= 6 || c <= 2);

// ─── Card helper ──────────────────────────────────────────────────────────────
/**
 * Build a card from per-side scores. `scale` is the score difference that
 * counts as a full-strength advantage; differences below `threshold` are
 * reported as balanced.
 */
const scoredCard = ({
  key,
  title,
  titleEn,
  scores,
  scale,
  threshold = 0,
  relevance,
  text,
  textEn,
}) => {
  const diff = scores.w - scores.b;
  const favors = Math.abs(diff) > threshold ? (diff > 0 ? "w" : "b") : null;
  const strength = favors ? clamp01(Math.abs(diff) / scale) : 0;
  return {
    key,
    title,
    titleEn,
    favors,
    strength,
    relevance: relevance * (favors ? 0.5 + 0.5 * strength : 0.4),
    text,
    textEn,
  };
};

// ─── 1. Material ──────────────────────────────────────────────────────────────
const MATERIAL_ORDER = ["q", "r", "b", "n", "p"];

const describeExtras = (counts, color) => {
  const enemy = otherColor(color);
  const zh = [];
  const en = [];
  for (const type of MATERIAL_ORDER) {
    const extra = counts[color][type] - counts[enemy][type];
    if (extra <= 0) continue;
    zh.push(`${extra} 個${PIECE_NAMES_ZH[type]}`);
    en.push(
      `${extra} ${PIECE_NAMES[type].toLowerCase()}${extra > 1 ? "s" : ""}`,
    );
  }
  return { zh, en };
};

const materialCard = (context) => {
  const { counts, materialDiff } = context;
  const extrasW = describeExtras(counts, "w");
  const extrasB = describeExtras(counts, "b");
  let text;
  let textEn;

  if (extrasW.zh.length === 0 && extrasB.zh.length === 0) {
    text = "雙方子力完全相同。";
    textEn = "Material is identical.";
  } else if (materialDiff === 0) {
    text = `子力分數相等，但組成不同：白方多 ${joinZh(extrasW.zh)}，黑方多 ${joinZh(extrasB.zh)}。`;
    textEn = `Material is level in points but imbalanced: White has an extra ${joinEn(extrasW.en)}, Black an extra ${joinEn(extrasB.en)}.`;
  } else {
    const leader = materialDiff > 0 ? "w" : "b";
    const lead = leader === "w" ? extrasW : extrasB;
    const trail = leader === "w" ? extrasB : extrasW;
    const amount = Math.abs(materialDiff);
    text = `${colorNameZh(leader)}多 ${joinZh(lead.zh)}${trail.zh.length ? `（${colorNameZh(otherColor(leader))}多 ${joinZh(trail.zh)}）` : ""}，淨多 ${amount} 分。`;
    textEn = `${colorName(leader)} has an extra ${joinEn(lead.en)}${trail.en.length ? ` (${colorName(otherColor(leader))} has an extra ${joinEn(trail.en)})` : ""}, net +${amount}.`;
  }

  return scoredCard({
    key: "material",
    title: "子力",
    titleEn: "Material",
    scores: { w: Math.max(materialDiff, 0), b: Math.max(-materialDiff, 0) },
    scale: 6,
    relevance: materialDiff === 0 ? 0.3 : 1,
    text,
    textEn,
  });
};

// ─── 2. Bishop pair ───────────────────────────────────────────────────────────
const bishopPairCard = (context) => {
  const hasPair = (color) => {
    const bishops = findPieces(context.board, color, "b");
    const shades = new Set(bishops.map(([r, c]) => (r + c) % 2));
    return shades.size === 2;
  };
  const w = hasPair("w");
  const b = hasPair("b");
  if (w === b) return null;
  const owner = w ? "w" : "b";
  const openBoost = context.phase === "opening" ? 0.4 : 0.6;
  return scoredCard({
    key: "bishopPair",
    title: "雙象優勢",
    titleEn: "Bishop pair",
    scores: { w: w ? 1 : 0, b: b ? 1 : 0 },
    scale: 1.6,
    relevance: openBoost,
    text: `${colorNameZh(owner)}保有雙象，對方沒有。局面越開放、兵越少，雙象越強。`,
    textEn: `${colorName(owner)} keeps the bishop pair; the opponent doesn't. The more open the position, the stronger two bishops become.`,
  });
};

// ─── 3. Center control ────────────────────────────────────────────────────────
const CENTER = [
  [4, 3], // d4
  [4, 4], // e4
  [3, 3], // d5
  [3, 4], // e5
];

const centerCard = (context) => {
  if (context.phase === "endgame") return null;
  const controlled = { w: [], b: [] };
  const occupants = { w: [], b: [] };

  for (const [r, c] of CENTER) {
    const sq = context.board[r][c];
    if (sq && sq.type === "p") {
      controlled[sq.color].push(sqName(r, c));
      occupants[sq.color].push(sqName(r, c));
      continue;
    }
    const w = context.attacks.w.count[r][c];
    const b = context.attacks.b.count[r][c];
    if (w > b) controlled.w.push(sqName(r, c));
    else if (b > w) controlled.b.push(sqName(r, c));
  }

  const lines = COLORS.map((color) => {
    const pawns = occupants[color].length
      ? `（${joinZh(occupants[color])} 有兵）`
      : "";
    return `${colorNameZh(color)}控制 ${controlled[color].length}/4 個中心格${pawns}`;
  });
  const linesEn = COLORS.map((color) => {
    const pawns = occupants[color].length
      ? ` (pawns on ${joinEn(occupants[color])})`
      : "";
    return `${colorName(color)} controls ${controlled[color].length}/4 center squares${pawns}`;
  });

  return scoredCard({
    key: "center",
    title: "中心控制",
    titleEn: "Center control",
    scores: { w: controlled.w.length, b: controlled.b.length },
    scale: 3,
    relevance: context.phase === "opening" ? 0.85 : 0.6,
    text: `${lines.join("；")}。中心格多，棋子就能更快調到兩翼。`,
    textEn: `${linesEn.join("; ")}. Owning the center lets pieces switch wings quickly.`,
  });
};

// ─── 4. Development ───────────────────────────────────────────────────────────
const MINOR_HOMES = {
  w: [
    ["n", 7, 1],
    ["b", 7, 2],
    ["b", 7, 5],
    ["n", 7, 6],
  ],
  b: [
    ["n", 0, 1],
    ["b", 0, 2],
    ["b", 0, 5],
    ["n", 0, 6],
  ],
};

const developmentCard = (context) => {
  if (context.phase !== "opening") return null;
  const info = {};
  for (const color of COLORS) {
    const undeveloped = MINOR_HOMES[color]
      .filter(([type, r, c]) => {
        const sq = context.board[r][c];
        return sq && sq.color === color && sq.type === type;
      })
      .map(([, r, c]) => sqName(r, c));
    const [king] = findPieces(context.board, color, "k");
    const castled = king ? isCastledSquare(color, ...king) : false;
    info[color] = {
      undeveloped,
      castled,
      score: 4 - undeveloped.length + (castled ? 1.5 : 0),
    };
  }

  const describe = (color) => {
    const { undeveloped, castled } = info[color];
    const pieces =
      undeveloped.length === 0
        ? "輕子全部出動"
        : `還有 ${undeveloped.length} 個輕子在原位（${joinZh(undeveloped)}）`;
    return `${colorNameZh(color)}${pieces}${castled ? "，已易位" : "，尚未易位"}`;
  };
  const describeEn = (color) => {
    const { undeveloped, castled } = info[color];
    const pieces =
      undeveloped.length === 0
        ? "all minor pieces developed"
        : `${undeveloped.length} minor piece${undeveloped.length > 1 ? "s" : ""} still at home (${joinEn(undeveloped)})`;
    return `${colorName(color)}: ${pieces}, ${castled ? "castled" : "not castled yet"}`;
  };

  return scoredCard({
    key: "development",
    title: "出子",
    titleEn: "Development",
    scores: { w: info.w.score, b: info.b.score },
    scale: 3,
    threshold: 1,
    relevance: 0.9,
    text: `${describe("w")}；${describe("b")}。開局領先出子的一方，通常能先發動攻勢。`,
    textEn: `${describeEn("w")}; ${describeEn("b")}. The side ahead in development usually gets to strike first.`,
  });
};

// ─── 5. King safety (middlegame) / king activity (endgame) ───────────────────
const kingZone = (color, kr, kc) => {
  const squares = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (onBoard(kr + dr, kc + dc)) squares.push([kr + dr, kc + dc]);
    }
  }
  // Plus the rank two steps in front of the king.
  const fr = kr + 2 * forward(color);
  for (const dc of [-1, 0, 1]) {
    if (onBoard(fr, kc + dc)) squares.push([fr, kc + dc]);
  }
  return squares;
};

const assessKingDanger = (context, color) => {
  const [king] = findPieces(context.board, color, "k");
  if (!king) return null;
  const [kr, kc] = king;
  const enemy = otherColor(color);
  const reasonsZh = [];
  const reasonsEn = [];
  let danger = 0;

  // Pawn shield: own pawns directly in front (one or two ranks).
  if (kc <= 2 || kc >= 5) {
    let missing = 0;
    for (const dc of [-1, 0, 1]) {
      const c = kc + dc;
      if (c < 0 || c > 7) continue;
      const near = [kr + forward(color), kr + 2 * forward(color)].some(
        (r) =>
          onBoard(r, c) &&
          context.board[r][c]?.type === "p" &&
          context.board[r][c]?.color === color,
      );
      if (!near) missing += 1;
    }
    if (missing > 0) {
      danger += missing * 1.2;
      reasonsZh.push(`王前少了 ${missing} 個掩護兵`);
      reasonsEn.push(
        `${missing} pawn${missing > 1 ? "s" : ""} missing from the shield`,
      );
    }
  }

  // Open / half-open files next to the king.
  const openFiles = [];
  for (const dc of [-1, 0, 1]) {
    const c = kc + dc;
    if (c < 0 || c > 7) continue;
    if (context.pawnFiles[color][c].length === 0) openFiles.push(fileLetter(c));
  }
  if (openFiles.length) {
    danger += openFiles.length;
    reasonsZh.push(`${joinZh(openFiles)} 線沒有己方兵`);
    reasonsEn.push(`no own pawn on the ${joinEn(openFiles)}-file`);
  }

  // Enemy pieces aiming at the king zone.
  const zone = kingZone(color, kr, kc);
  const attackers = context.attacks[enemy].pieces.filter(
    (p) =>
      p.type !== "k" &&
      p.type !== "p" &&
      p.targets.some(([tr, tc]) =>
        zone.some(([zr, zc]) => zr === tr && zc === tc),
      ),
  );
  if (attackers.length >= 2) {
    danger += (attackers.length - 1) * 1.5;
    reasonsZh.push(
      `${colorNameZh(enemy)}有 ${attackers.length} 個子瞄準王的周圍`,
    );
    reasonsEn.push(
      `${attackers.length} ${colorName(enemy)} pieces aim at the king's zone`,
    );
  }

  // Stuck in the center without castling rights.
  const castling = context.fen.split(" ")[2] || "";
  const canCastle =
    color === "w" ? /[KQ]/.test(castling) : /[kq]/.test(castling);
  if (kc >= 3 && kc <= 4 && !canCastle && context.phase !== "endgame") {
    danger += 2;
    reasonsZh.push("王留在中央且已失去易位權");
    reasonsEn.push("king stuck in the center without castling rights");
  }

  if (context.inCheck && context.turn === color) {
    danger += 1;
    reasonsZh.push("正被將軍");
    reasonsEn.push("currently in check");
  }

  // Without the enemy queen, most attacks run out of steam.
  if (context.counts[enemy].q === 0) danger *= 0.5;

  return { square: sqName(kr, kc), danger, reasonsZh, reasonsEn };
};

const kingSafetyCard = (context) => {
  if (context.phase === "endgame") return kingActivityCard(context);
  const w = assessKingDanger(context, "w");
  const b = assessKingDanger(context, "b");
  if (!w || !b) return null;

  const describe = (color, k) =>
    k.reasonsZh.length
      ? `${colorNameZh(color)}王（${k.square}）：${joinZh(k.reasonsZh)}`
      : `${colorNameZh(color)}王（${k.square}）很安全`;
  const describeEn = (color, k) =>
    k.reasonsEn.length
      ? `${colorName(color)} king (${k.square}): ${k.reasonsEn.join(", ")}`
      : `${colorName(color)} king (${k.square}) is safe`;

  // Lower danger = better, so each side's score is the *opponent's* danger.
  const card = scoredCard({
    key: "kingSafety",
    title: "王的安全",
    titleEn: "King safety",
    scores: { w: b.danger, b: w.danger },
    scale: 5,
    threshold: 1,
    relevance: 0.9,
    text: `${describe("w", w)}；${describe("b", b)}。`,
    textEn: `${describeEn("w", w)}; ${describeEn("b", b)}.`,
  });
  // An exposed king matters even if both are bad.
  card.relevance *= 0.6 + 0.4 * clamp01(Math.max(w.danger, b.danger) / 5);
  return card;
};

const centralization = (r, c) => {
  const dr = Math.max(3 - r, r - 4, 0);
  const dc = Math.max(3 - c, c - 4, 0);
  return 3 - Math.max(dr, dc); // 3 = center, 0 = corner
};

const kingActivityCard = (context) => {
  const [wk] = findPieces(context.board, "w", "k");
  const [bk] = findPieces(context.board, "b", "k");
  if (!wk || !bk) return null;
  const scores = { w: centralization(...wk), b: centralization(...bk) };
  return scoredCard({
    key: "kingActivity",
    title: "王的活躍度",
    titleEn: "King activity",
    scores,
    scale: 2,
    relevance: 0.75,
    text: `殘局中王是戰鬥子力。白王在 ${sqName(...wk)}，黑王在 ${sqName(...bk)}——越靠近中央、越能支援兵或攔截通路兵。`,
    textEn: `In the endgame the king is a fighting piece. White king on ${sqName(...wk)}, Black king on ${sqName(...bk)} — the more central, the better it supports or stops pawns.`,
  });
};

// ─── 6. Pawn structure: isolated / doubled / backward ────────────────────────
const pawnWeaknesses = (context, color) => {
  const files = context.pawnFiles[color];
  const enemy = otherColor(color);
  const isolated = [];
  const doubled = [];
  const backward = [];

  for (let c = 0; c < 8; c++) {
    const rows = files[c];
    if (!rows.length) continue;
    const neighbors = [
      ...(c > 0 ? files[c - 1] : []),
      ...(c < 7 ? files[c + 1] : []),
    ];
    if (rows.length > 1) doubled.push(fileLetter(c));
    for (const r of rows) {
      if (neighbors.length === 0) {
        isolated.push(sqName(r, c));
        continue;
      }
      // Backward: every neighbor pawn is already ahead, and the stop square
      // is covered by an enemy pawn.
      const allAhead = neighbors.every((nr) =>
        color === "w" ? nr < r : nr > r,
      );
      const stop = r + forward(color);
      if (
        allAhead &&
        onBoard(stop, c) &&
        context.attacks[enemy].pawnAttacks[stop][c]
      ) {
        backward.push(sqName(r, c));
      }
    }
  }
  return {
    isolated,
    doubled,
    backward,
    penalty: isolated.length + doubled.length * 0.8 + backward.length * 0.8,
  };
};

const pawnStructureCard = (context) => {
  const ws = {
    w: pawnWeaknesses(context, "w"),
    b: pawnWeaknesses(context, "b"),
  };
  if (ws.w.penalty === 0 && ws.b.penalty === 0) return null;

  const describe = (color) => {
    const s = ws[color];
    const parts = [];
    if (s.isolated.length) parts.push(`孤兵 ${joinZh(s.isolated)}`);
    if (s.doubled.length) parts.push(`${joinZh(s.doubled)} 線疊兵`);
    if (s.backward.length) parts.push(`落後兵 ${joinZh(s.backward)}`);
    return parts.length
      ? `${colorNameZh(color)}：${parts.join("，")}`
      : `${colorNameZh(color)}兵型健康`;
  };
  const describeEn = (color) => {
    const s = ws[color];
    const parts = [];
    if (s.isolated.length) parts.push(`isolated ${joinEn(s.isolated)}`);
    if (s.doubled.length) parts.push(`doubled on ${joinEn(s.doubled)}`);
    if (s.backward.length) parts.push(`backward ${joinEn(s.backward)}`);
    return parts.length
      ? `${colorName(color)}: ${parts.join(", ")}`
      : `${colorName(color)}'s pawns are healthy`;
  };

  return scoredCard({
    key: "pawnStructure",
    title: "兵型弱點",
    titleEn: "Pawn weaknesses",
    scores: { w: ws.b.penalty, b: ws.w.penalty },
    scale: 3,
    threshold: 0.5,
    relevance: context.phase === "endgame" ? 0.8 : 0.6,
    text: `${describe("w")}；${describe("b")}。弱兵沒有其他兵能保護，是對手長期的攻擊目標。`,
    textEn: `${describeEn("w")}; ${describeEn("b")}. Weak pawns can't be guarded by other pawns and become long-term targets.`,
  });
};

// ─── 7. Passed pawns ──────────────────────────────────────────────────────────
const passedPawnsCard = (context) => {
  const info = {};
  for (const color of COLORS) {
    const pawns = [];
    for (const [r, c] of findPieces(context.board, color, "p")) {
      if (!isPassed(context, color, r, c)) continue;
      const rank = relativeRank(color, r);
      const protectedByPawn = [-1, 1].some((dc) => {
        const br = r - forward(color);
        return (
          onBoard(br, c + dc) &&
          context.board[br][c + dc]?.type === "p" &&
          context.board[br][c + dc]?.color === color
        );
      });
      // Advanced passers are worth much more (rank 7 ≈ about to queen).
      const value = (rank - 1) ** 2 / 12 + (protectedByPawn ? 0.5 : 0);
      pawns.push({ square: sqName(r, c), rank, protectedByPawn, value });
    }
    pawns.sort((a, b) => b.value - a.value);
    info[color] = {
      pawns,
      score: pawns.reduce((sum, p) => sum + p.value, 0),
    };
  }
  if (!info.w.pawns.length && !info.b.pawns.length) return null;

  const describe = (color) => {
    const { pawns } = info[color];
    if (!pawns.length) return `${colorNameZh(color)}沒有通路兵`;
    const best = pawns[0];
    return `${colorNameZh(color)}有 ${pawns.length} 個通路兵，最遠的在 ${best.square}（第 ${best.rank} 橫排${best.protectedByPawn ? "，有兵保護" : ""}）`;
  };
  const describeEn = (color) => {
    const { pawns } = info[color];
    if (!pawns.length) return `${colorName(color)} has no passed pawn`;
    const best = pawns[0];
    return `${colorName(color)} has ${pawns.length} passed pawn${pawns.length > 1 ? "s" : ""}, the most advanced on ${best.square} (rank ${best.rank}${best.protectedByPawn ? ", pawn-protected" : ""})`;
  };

  const maxRank = Math.max(
    ...COLORS.flatMap((color) => info[color].pawns.map((p) => p.rank)),
  );
  return scoredCard({
    key: "passedPawns",
    title: "通路兵",
    titleEn: "Passed pawns",
    scores: { w: info.w.score, b: info.b.score },
    scale: 3,
    threshold: 0.3,
    relevance:
      (context.phase === "endgame" ? 0.85 : 0.55) + (maxRank >= 6 ? 0.15 : 0),
    text: `${describe("w")}；${describe("b")}。前方沒有敵兵阻擋的兵，越往前推越危險。`,
    textEn: `${describeEn("w")}; ${describeEn("b")}. A pawn with no enemy pawns in its way grows more dangerous with every step.`,
  });
};

// ─── 8. Piece activity (safe mobility) ───────────────────────────────────────
const activityCard = (context) => {
  const mobility = {};
  for (const color of COLORS) {
    const enemy = otherColor(color);
    let squares = 0;
    let pieces = 0;
    for (const p of context.attacks[color].pieces) {
      if (!["n", "b", "r", "q"].includes(p.type)) continue;
      pieces += 1;
      for (const [tr, tc] of p.targets) {
        const occupant = context.board[tr][tc];
        if (occupant && occupant.color === color) continue;
        if (context.attacks[enemy].pawnAttacks[tr][tc]) continue;
        squares += 1;
      }
    }
    mobility[color] = { squares, pieces };
  }
  if (!mobility.w.pieces && !mobility.b.pieces) return null;

  const diff = mobility.w.squares - mobility.b.squares;
  const total = Math.max(mobility.w.squares + mobility.b.squares, 1);
  return scoredCard({
    key: "activity",
    title: "子力活躍度",
    titleEn: "Piece activity",
    scores: { w: mobility.w.squares, b: mobility.b.squares },
    scale: total * 0.35,
    threshold: Math.max(4, total * 0.08),
    relevance: 0.55 + clamp01(Math.abs(diff) / total) * 0.3,
    text: `白方的子可安全走到 ${mobility.w.squares} 格，黑方 ${mobility.b.squares} 格（不計對方兵控制的格子）。活動空間大的一方，比較容易找到好計畫。`,
    textEn: `White's pieces reach ${mobility.w.squares} safe squares, Black's ${mobility.b.squares} (excluding squares covered by enemy pawns). The side with more scope finds plans more easily.`,
  });
};

// ─── 9. Open files & rooks ────────────────────────────────────────────────────
const fileControlCard = (context) => {
  const info = {};
  for (const color of COLORS) {
    const enemy = otherColor(color);
    const notesZh = [];
    const notesEn = [];
    let score = 0;
    for (const [r, c] of [
      ...findPieces(context.board, color, "r"),
      ...findPieces(context.board, color, "q"),
    ]) {
      const isRook = context.board[r][c].type === "r";
      const name = isRook ? "車" : "后";
      const nameEn = isRook ? "rook" : "queen";
      const own = context.pawnFiles[color][c].length;
      const theirs = context.pawnFiles[enemy][c].length;
      if (own === 0 && theirs === 0) {
        score += isRook ? 1.2 : 0.6;
        notesZh.push(`${name}佔據開放的 ${fileLetter(c)} 線`);
        notesEn.push(`${nameEn} on the open ${fileLetter(c)}-file`);
      } else if (own === 0) {
        score += isRook ? 0.7 : 0.3;
        notesZh.push(`${name}在半開放的 ${fileLetter(c)} 線`);
        notesEn.push(`${nameEn} on the half-open ${fileLetter(c)}-file`);
      }
      if (isRook && relativeRank(color, r) === 7) {
        score += 1;
        notesZh.push(`車已打入第 7 橫排（${sqName(r, c)}）`);
        notesEn.push(`rook on the 7th rank (${sqName(r, c)})`);
      }
    }
    info[color] = { notesZh, notesEn, score };
  }
  if (!info.w.score && !info.b.score) return null;

  const describe = (color) =>
    info[color].notesZh.length
      ? `${colorNameZh(color)}：${joinZh(info[color].notesZh)}`
      : `${colorNameZh(color)}還沒有重子控制開放線`;
  const describeEn = (color) =>
    info[color].notesEn.length
      ? `${colorName(color)}: ${info[color].notesEn.join(", ")}`
      : `${colorName(color)} has no heavy piece on an open file yet`;

  return scoredCard({
    key: "files",
    title: "開放線",
    titleEn: "Open files",
    scores: { w: info.w.score, b: info.b.score },
    scale: 2.5,
    threshold: 0.4,
    relevance: context.phase === "opening" ? 0.4 : 0.65,
    text: `${describe("w")}；${describe("b")}。車要放在沒有兵擋路的直線上，才能打進對方陣地。`,
    textEn: `${describeEn("w")}; ${describeEn("b")}. Rooks belong on files without pawns in the way, so they can break into the enemy camp.`,
  });
};

// ─── 10. Outposts ─────────────────────────────────────────────────────────────
const isOutpostSquare = (context, color, r, c) => {
  const rank = relativeRank(color, r);
  if (rank < 4 || rank > 6) return false;
  // Protected by an own pawn …
  if (!context.attacks[color].pawnAttacks[r][c]) return false;
  // … and no enemy pawn can ever challenge it.
  const enemy = otherColor(color);
  for (const nc of [c - 1, c + 1]) {
    if (nc < 0 || nc > 7) continue;
    for (const er of context.pawnFiles[enemy][nc]) {
      if (color === "w" ? er < r : er > r) return false;
    }
  }
  return true;
};

const outpostCard = (context) => {
  const info = {};
  for (const color of COLORS) {
    const occupied = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const sq = context.board[r][c];
        if (!sq || sq.color !== color || !["n", "b"].includes(sq.type)) {
          continue;
        }
        if (isOutpostSquare(context, color, r, c)) {
          occupied.push({ square: sqName(r, c), piece: sq.type });
        }
      }
    }
    info[color] = { occupied, score: occupied.length * 1.5 };
  }
  if (!info.w.score && !info.b.score) return null;

  const describe = (color) =>
    info[color].occupied.length
      ? `${colorNameZh(color)}的${joinZh(info[color].occupied.map((o) => `${PIECE_NAMES_ZH[o.piece]}（${o.square}）`))}站在前哨點上`
      : null;
  const describeEn = (color) =>
    info[color].occupied.length
      ? `${colorName(color)}'s ${joinEn(info[color].occupied.map((o) => `${PIECE_NAMES[o.piece].toLowerCase()} on ${o.square}`))} sits on an outpost`
      : null;

  return scoredCard({
    key: "outposts",
    title: "前哨據點",
    titleEn: "Outposts",
    scores: { w: info.w.score, b: info.b.score },
    scale: 2,
    relevance: 0.65,
    text: `${COLORS.map(describe).filter(Boolean).join("；")}。前哨點有己方兵保護、對方兵又趕不走，馬或象在這裡非常穩固。`,
    textEn: `${COLORS.map(describeEn).filter(Boolean).join("; ")}. An outpost is guarded by your pawn and can't be chased by enemy pawns — a rock-solid post for a knight or bishop.`,
  });
};

// ─── 11. Space ────────────────────────────────────────────────────────────────
const spaceCard = (context) => {
  if (context.phase === "endgame") return null;
  const space = {};
  for (const color of COLORS) {
    const enemy = otherColor(color);
    let count = 0;
    for (let c = 2; c <= 5; c++) {
      const own = context.pawnFiles[color][c];
      if (!own.length) continue;
      // Most advanced own pawn on this file.
      const front = color === "w" ? Math.min(...own) : Math.max(...own);
      for (let r = 0; r < 8; r++) {
        const rank = relativeRank(color, r);
        if (rank < 2 || rank > 5) continue;
        const behind = color === "w" ? r > front : r < front;
        if (!behind) continue;
        if (context.attacks[enemy].pawnAttacks[r][c]) continue;
        count += 1;
      }
    }
    space[color] = count;
  }
  return scoredCard({
    key: "space",
    title: "空間",
    titleEn: "Space",
    scores: space,
    scale: 6,
    threshold: 1,
    relevance: 0.5,
    text: `中央四線上，白方兵鏈後方有 ${space.w} 個安全格，黑方 ${space.b} 個。空間大的一方，棋子調動更自由；空間小的一方要找機會兌子或衝兵反擊。`,
    textEn: `Behind their pawns on the c–f files, White has ${space.w} safe squares and Black ${space.b}. More space means freer piece play; the cramped side should trade pieces or strike with a pawn break.`,
  });
};

// ─── 12. Tactics alert: loose / attacked pieces ──────────────────────────────
const tacticsCard = (context) => {
  const threatened = { w: [], b: [] };
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = context.board[r][c];
      if (!sq || sq.type === "k") continue;
      const enemy = otherColor(sq.color);
      const attackers = context.attacks[enemy].count[r][c];
      if (!attackers) continue;
      const defenders = context.attacks[sq.color].count[r][c];
      const value = PIECE_VALUES[sq.type];
      const cheaperAttacker = context.attacks[enemy].minAttacker[r][c] < value;
      if (defenders === 0 || cheaperAttacker || attackers > defenders) {
        threatened[sq.color].push({
          square: sqName(r, c),
          piece: sq.type,
          value,
        });
      }
    }
  }
  for (const color of COLORS) {
    threatened[color].sort((a, b) => b.value - a.value);
  }
  if (!threatened.w.length && !threatened.b.length) return null;

  // A threat against the side NOT to move can be cashed in right now.
  const describe = (victim) => {
    const list = threatened[victim];
    if (!list.length) return null;
    const pieces = joinZh(
      list.slice(0, 3).map((t) => `${PIECE_NAMES_ZH[t.piece]}（${t.square}）`),
    );
    return context.turn === victim
      ? `${colorNameZh(victim)}的${pieces}正受到威脅，這步要先處理`
      : `${colorNameZh(otherColor(victim))}這步可以吃${colorNameZh(victim)}的${pieces}`;
  };
  const describeEn = (victim) => {
    const list = threatened[victim];
    if (!list.length) return null;
    const pieces = joinEn(
      list
        .slice(0, 3)
        .map((t) => `${PIECE_NAMES[t.piece].toLowerCase()} on ${t.square}`),
    );
    return context.turn === victim
      ? `${colorName(victim)}'s ${pieces} ${list.length > 1 ? "are" : "is"} under attack — deal with it this move`
      : `${colorName(otherColor(victim))} can take ${colorName(victim)}'s ${pieces} right now`;
  };

  const loss = (victim) =>
    threatened[victim].reduce((max, t) => Math.max(max, t.value), 0) *
    (context.turn === victim ? 0.5 : 1);
  return scoredCard({
    key: "tactics",
    title: "戰術警報",
    titleEn: "Tactical alert",
    scores: { w: loss("b"), b: loss("w") },
    scale: 5,
    // A capture that's available right now outranks every long-term factor.
    relevance: 1.3,
    text: `${COLORS.map(describe).filter(Boolean).join("；")}。（沒有保護、攻擊者比保護者多、或被更便宜的子攻擊的棋子）`,
    textEn: `${COLORS.map(describeEn).filter(Boolean).join("; ")}. (Pieces that are undefended, outnumbered, or attacked by a cheaper piece.)`,
  });
};

// ─── 12b. Mate in one: available now, or threatened next move ───────────────
/**
 * First move (SAN) that mates immediately if `color` were to move, or null.
 * The threat check flips the side to move — "if it were your turn" — so
 * it's skipped when the side actually on move is in check (the flipped
 * position would be illegal).
 */
const findMateInOne = (fen, color) => {
  const parts = fen.split(" ");
  parts[1] = color;
  parts[3] = "-";
  let game;
  try {
    game = new Chess(parts.join(" "));
  } catch {
    return null;
  }
  for (const move of game.moves()) {
    game.move(move);
    const mates = game.isCheckmate();
    game.undo();
    if (mates) return move;
  }
  return null;
};

const mateThreatCard = (context) => {
  const me = context.turn;
  const enemy = otherColor(me);

  const mateNow = findMateInOne(context.fen, me);
  if (mateNow) {
    return {
      key: "mateThreat",
      title: "一步將殺",
      titleEn: "Mate in one",
      favors: me,
      strength: 1,
      relevance: 1.8,
      text: `${colorNameZh(me)}這步可以走 ${mateNow} 直接將死！每一步都先檢查有沒有將軍、吃子。`,
      textEn: `${colorName(me)} can mate right now with ${mateNow}! Always check checks and captures first.`,
    };
  }

  if (context.inCheck) return null;
  const threat = findMateInOne(context.fen, enemy);
  if (!threat) return null;
  return {
    key: "mateThreat",
    title: "將殺威脅",
    titleEn: "Mate threat",
    favors: enemy,
    strength: 1,
    relevance: 1.8,
    text: `${colorNameZh(enemy)}威脅下一步走 ${threat} 將死！${colorNameZh(me)}這步必須先防守。`,
    textEn: `${colorName(enemy)} threatens ${threat} mate next move! ${colorName(me)} must defend first.`,
  };
};

// ─── 13. Endgame transition ──────────────────────────────────────────────────
const endgameCard = (context) => {
  if (context.phase !== "endgame") return null;
  const { counts, materialDiff } = context;
  const pieces = nonPawnPieceCount(counts.w) + nonPawnPieceCount(counts.b);
  const onlyBishops =
    counts.w.b === 1 &&
    counts.b.b === 1 &&
    nonPawnPieceCount(counts.w) === 1 &&
    nonPawnPieceCount(counts.b) === 1;
  const oppositeBishops =
    onlyBishops &&
    (() => {
      const [[wr, wc]] = findPieces(context.board, "w", "b");
      const [[br, bc]] = findPieces(context.board, "b", "b");
      return (wr + wc) % 2 !== (br + bc) % 2;
    })();

  let advice;
  let adviceEn;
  if (oppositeBishops) {
    advice = "只剩異色格象，就算多一兩個兵也常常是和棋。";
    adviceEn =
      "Only opposite-colored bishops remain — often a draw even a pawn or two up.";
  } else if (materialDiff !== 0) {
    const leader = materialDiff > 0 ? "w" : "b";
    advice = `${colorNameZh(leader)}子力領先，應該兌子簡化、推進兵；${colorNameZh(otherColor(leader))}要避免兌子，製造複雜局面。`;
    adviceEn = `${colorName(leader)} is ahead: trade pieces and push pawns. ${colorName(otherColor(leader))} should avoid trades and keep it messy.`;
  } else {
    advice = "子力相等，王的位置和通路兵往往決定結果。";
    adviceEn =
      "Material is level — king activity and passed pawns usually decide the result.";
  }

  return scoredCard({
    key: "endgame",
    title: "殘局轉換",
    titleEn: "Endgame",
    scores: {
      w: oppositeBishops ? 0 : Math.max(materialDiff, 0),
      b: oppositeBishops ? 0 : Math.max(-materialDiff, 0),
    },
    scale: 4,
    relevance: 0.7,
    text: `盤面剩 ${pieces} 個非兵子力，已進入殘局。${advice}`,
    textEn: `${pieces} non-pawn piece${pieces === 1 ? "" : "s"} left — this is an endgame. ${adviceEn}`,
  });
};

const nonPawnPieceCount = (c) => c.n + c.b + c.r + c.q;

// ─── 14. Engine vs. static picture ───────────────────────────────────────────
/**
 * Normalise an eval (White's perspective) to { pawns, mate }.
 * Accepts { cp, mate } (eval bar) or a plain number of pawns.
 */
const normalizeEval = (evalScore) => {
  if (evalScore === null || evalScore === undefined) return null;
  if (typeof evalScore === "number") return { pawns: evalScore, mate: null };
  if (evalScore.mate !== null && evalScore.mate !== undefined) {
    return { pawns: evalScore.mate > 0 ? 100 : -100, mate: evalScore.mate };
  }
  if (evalScore.cp !== null && evalScore.cp !== undefined) {
    return { pawns: evalScore.cp / 100, mate: null };
  }
  return null;
};

const fmtPawns = (p) => `${p > 0 ? "+" : ""}${p.toFixed(1)}`;

const evalGapCard = (context, evalInfo, otherCards) => {
  if (!evalInfo) return null;
  const { materialDiff } = context;

  if (evalInfo.mate !== null) {
    const winner = evalInfo.mate > 0 ? "w" : "b";
    const n = Math.abs(evalInfo.mate);
    return {
      key: "evalGap",
      title: "強制殺棋",
      titleEn: "Forced mate",
      favors: winner,
      strength: 1,
      relevance: 2,
      text: `引擎看到${colorNameZh(winner)} ${n} 步內強制將死——這時子力多少已經不重要。試著找出連續將軍或吃子的手段。`,
      textEn: `The engine sees a forced mate in ${n} for ${colorName(winner)} — material no longer matters. Look for the sequence of checks and captures.`,
    };
  }

  const gap = evalInfo.pawns - materialDiff;
  if (Math.abs(gap) < 1.5) return null;
  // Engine thinks the position is better for `beneficiary` than material says.
  const beneficiary = gap > 0 ? "w" : "b";
  const reasons = otherCards
    .filter((c) => c.favors === beneficiary && c.key !== "material")
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, 2);

  const reasonZh = reasons.length
    ? `可能的補償：${joinZh(reasons.map((r) => r.title))}。`
    : "靜態特徵看不出原因，補償多半是戰術性的（強制將軍、長將、閃擊等），看一下最佳著法。";
  const reasonEn = reasons.length
    ? `Likely compensation: ${joinEn(reasons.map((r) => r.titleEn.toLowerCase()))}.`
    : "The static features don't show why — the compensation is probably tactical (forcing checks, perpetual, discovered attacks). Check the best line.";

  const materialText =
    materialDiff === 0
      ? "子力相等"
      : `子力上${colorNameZh(materialDiff > 0 ? "w" : "b")}多 ${Math.abs(materialDiff)} 分`;
  const materialTextEn =
    materialDiff === 0
      ? "Material is level"
      : `${colorName(materialDiff > 0 ? "w" : "b")} is up ${Math.abs(materialDiff)} in material`;

  return {
    key: "evalGap",
    title: "子力 vs 引擎評估",
    titleEn: "Material vs engine",
    favors: beneficiary,
    strength: clamp01(Math.abs(gap) / 5),
    relevance: 1.5,
    text: `${materialText}，但引擎評估是 ${fmtPawns(evalInfo.pawns)}——${colorNameZh(beneficiary)}的局面比子力看起來好。${reasonZh}`,
    textEn: `${materialTextEn}, yet the engine says ${fmtPawns(evalInfo.pawns)} — ${colorName(beneficiary)} is doing better than the material count suggests. ${reasonEn}`,
  };
};

// ─── Verdict ──────────────────────────────────────────────────────────────────
const verdictFromEval = (evalInfo, cards) => {
  if (!evalInfo) return null;
  const { pawns, mate } = evalInfo;
  const side = pawns > 0 ? "w" : "b";
  const abs = Math.abs(pawns);
  let level;
  let levelEn;
  if (mate !== null) {
    level = "可以強制將死";
    levelEn = "has a forced mate";
  } else if (abs < 0.5) {
    return {
      favors: null,
      text: "局面大致均勢。",
      textEn: "The position is roughly equal.",
    };
  } else if (abs < 1.5) {
    level = "稍優";
    levelEn = "is slightly better";
  } else if (abs < 3) {
    level = "明顯優勢";
    levelEn = "is clearly better";
  } else {
    level = "勝勢";
    levelEn = "is winning";
  }

  const reasons = cards
    .filter((c) => c.favors === side && c.key !== "evalGap")
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, 2);
  return {
    favors: side,
    text: `${colorNameZh(side)}${level}${reasons.length ? `，主要來自${joinZh(reasons.map((r) => r.title))}` : ""}。`,
    textEn: `${colorName(side)} ${levelEn}${reasons.length ? `, mainly thanks to ${joinEn(reasons.map((r) => r.titleEn.toLowerCase()))}` : ""}.`,
  };
};

// ─── Public API ───────────────────────────────────────────────────────────────
const FEATURES = [
  mateThreatCard,
  tacticsCard,
  materialCard,
  developmentCard,
  centerCard,
  kingSafetyCard,
  pawnStructureCard,
  passedPawnsCard,
  activityCard,
  fileControlCard,
  outpostCard,
  bishopPairCard,
  spaceCard,
  endgameCard,
];

/**
 * Build positional concept cards for a position.
 * @param {string} fen
 * @param {{ evalScore?: {cp: number|null, mate: number|null} | number | null }} [options]
 *   evalScore is from White's perspective (cp object like the eval bar, or pawns).
 * @returns {{ phase: string, cards: object[], verdict: object|null, gameOver: object|null }}
 *   cards are sorted most-relevant first; each is
 *   { key, title, titleEn, favors: 'w'|'b'|null, strength: 0–1, relevance, text, textEn }.
 */
export const buildPositionFeatures = (fen, { evalScore = null } = {}) => {
  const game = new Chess(fen);
  const board = game.board();
  const counts = countPieces(board);
  const fullmove = Number(fen.split(" ")[5]) || 1;
  const phase = detectPhase(counts, fullmove);

  if (game.isCheckmate()) {
    const winner = otherColor(game.turn());
    return {
      phase,
      cards: [],
      verdict: null,
      gameOver: {
        text: `將死！${colorNameZh(winner)}獲勝。`,
        textEn: `Checkmate — ${colorName(winner)} wins.`,
      },
    };
  }
  if (game.isDraw()) {
    return {
      phase,
      cards: [],
      verdict: null,
      gameOver: { text: "和棋。", textEn: "Draw." },
    };
  }

  const context = {
    fen,
    board,
    counts,
    phase,
    turn: game.turn(),
    inCheck: game.inCheck(),
    materialDiff: materialOf(counts.w) - materialOf(counts.b),
    attacks: buildAttackMaps(board),
    pawnFiles: { w: pawnRowsByFile(board, "w"), b: pawnRowsByFile(board, "b") },
  };

  const cards = FEATURES.map((feature) => feature(context)).filter(Boolean);
  const evalInfo = normalizeEval(evalScore);
  const gapCard = evalGapCard(context, evalInfo, cards);
  if (gapCard) cards.push(gapCard);
  cards.sort((a, b) => b.relevance - a.relevance);

  return {
    phase,
    cards,
    verdict: verdictFromEval(evalInfo, cards),
    gameOver: null,
  };
};
