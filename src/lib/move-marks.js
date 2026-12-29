/**
 * Review marks for analysed moves, shared by the move list and the board so
 * both always show the same symbol and colour for a move.
 *
 * Chess.com Game Review-style: only errors get a mark. Good moves stay
 * unmarked so the errors stand out.
 */
export const ERROR_MARKS = {
  Blunder: {
    symbol: "??",
    label: "大失誤",
    // Move list
    text: "text-red-400",
    cell: "bg-red-500/20 text-red-200",
    chip: "bg-red-500/20 text-red-300",
    // Board
    badge: "#dc2626",
    square: "rgba(239, 68, 68, 0.45)",
  },
  Mistake: {
    symbol: "?",
    label: "失誤",
    text: "text-orange-400",
    cell: "bg-orange-500/20 text-orange-200",
    chip: "bg-orange-500/20 text-orange-300",
    badge: "#f0883e",
    square: "rgba(249, 115, 22, 0.4)",
  },
  Inaccuracy: {
    symbol: "?!",
    label: "不精確",
    // Inaccuracies only get the symbol in the list, to keep it calm.
    text: "text-yellow-400",
    cell: "",
    chip: "bg-yellow-500/15 text-yellow-300",
    badge: "#e0b000",
    square: "rgba(234, 179, 8, 0.35)",
  },
};

/**
 * The report's quality for the move at `index`, or null. An entry only
 * counts while its SAN still matches the move played there (the report goes
 * stale if more moves are played after analysis).
 */
export const reportQualityAt = (gameReport, moveHistory, index) => {
  const entry = gameReport?.moveSummary?.[index];
  const san = moveHistory[index]?.san ?? moveHistory[index];
  return entry && entry.san === san ? entry.quality : null;
};

/**
 * The board mark for the move at `index`: { square, quality } when that move
 * is an analysed error, else null.
 */
export const boardMarkAt = (gameReport, moveHistory, index) => {
  if (index === null || index < 0) return null;
  const quality = reportQualityAt(gameReport, moveHistory, index);
  const square = moveHistory[index]?.to;
  if (!ERROR_MARKS[quality] || !square) return null;
  return { square, quality };
};

/**
 * Where a square sits on screen: column 0 is the left edge, row 0 the top,
 * for the given board orientation.
 */
export const squareGridPosition = (square, orientation = "white") => {
  const file = square.charCodeAt(0) - 97; // a → 0
  const rank = Number(square[1]) - 1; // 1 → 0
  return orientation === "white"
    ? { col: file, row: 7 - rank }
    : { col: 7 - file, row: rank };
};
