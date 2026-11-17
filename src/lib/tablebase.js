/**
 * Lichess endgame tablebase (Syzygy, ≤7 pieces) — perfect-play verdicts.
 *
 * https://tablebase.lichess.ovh/standard?fen=… is free, needs no key and
 * sends CORS headers. `category` is from the side to move's view; each
 * entry in `moves` is from the *opponent's* view after that move (so a move
 * whose category is "loss" wins for us). Moves come sorted best first.
 */

const ENDPOINT = "https://tablebase.lichess.ovh/standard";
export const TABLEBASE_MAX_PIECES = 7;

const cache = new Map(); // fen → Promise<result|null>

/** Number of pieces (kings included) in a FEN's placement field. */
export const countPieces = (fen) =>
  (fen.split(" ")[0].match(/[prnbqk]/gi) || []).length;

/**
 * Fetch the tablebase entry for a position (cached). Resolves to null when
 * the position has too many pieces or the request fails.
 * @param {string} fen position to look up
 */
export const fetchTablebase = (fen) => {
  if (countPieces(fen) > TABLEBASE_MAX_PIECES) return Promise.resolve(null);
  if (!cache.has(fen)) {
    const request = fetch(
      `${ENDPOINT}?fen=${encodeURIComponent(fen.replaceAll(" ", "_"))}`,
    )
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null)
      .then((result) => {
        // Don't keep failures around — a later retry may succeed.
        if (!result) cache.delete(fen);
        return result;
      });
    cache.set(fen, request);
  }
  return cache.get(fen);
};

const colorName = (color) => (color === "w" ? "White" : "Black");
const colorNameZh = (color) => (color === "w" ? "白方" : "黑方");
const otherColor = (color) => (color === "w" ? "b" : "w");

// Category of a position for the side to move → who it favors.
const VERDICTS = {
  win: { zh: "必勝", en: "wins with best play", forMover: true },
  "maybe-win": { zh: "可能獲勝", en: "may win", forMover: true },
  "cursed-win": {
    zh: "理論上能贏，但會超過 50 步規則，實戰是和棋",
    en: "wins only by ignoring the 50-move rule — a practical draw",
    forMover: null,
  },
  draw: { zh: "和棋", en: "is a draw", forMover: null },
  "blessed-loss": {
    zh: "理論上會輸，但 50 步規則可以救回和棋",
    en: "loses only by ignoring the 50-move rule — a practical draw",
    forMover: null,
  },
  "maybe-loss": { zh: "可能落敗", en: "may lose", forMover: false },
  loss: { zh: "必敗", en: "loses with best play", forMover: false },
};

// A move is "keeping the result" when its category (opponent's view)
// mirrors the position's category (our view).
const MIRROR = {
  win: "loss",
  "maybe-win": "maybe-loss",
  "cursed-win": "blessed-loss",
  draw: "draw",
  "blessed-loss": "cursed-win",
  "maybe-loss": "maybe-win",
  loss: "win",
};

/**
 * Turn a tablebase result into a position-insights card, or null.
 * @param {object|null} result tablebase response
 * @param {string} fen the looked-up position
 */
export const tablebaseCard = (result, fen) => {
  if (!result || result.checkmate || result.stalemate) return null;
  const verdict = VERDICTS[result.category];
  if (!verdict) return null; // "unknown"

  const mover = fen.split(" ")[1];
  const favors =
    verdict.forMover === null
      ? null
      : verdict.forMover
        ? mover
        : otherColor(mover);

  const keeping = (result.moves || [])
    .filter((m) => m.category === MIRROR[result.category])
    .map((m) => m.san);
  const best = keeping.slice(0, 3);

  // DTM is in plies; only shown for decisive results.
  const mateIn =
    favors && Number.isFinite(result.dtm) && result.dtm !== 0
      ? Math.ceil(Math.abs(result.dtm) / 2)
      : null;

  let movesZh = "";
  let movesEn = "";
  if (best.length) {
    const only = keeping.length === 1;
    if (result.category === "draw" || verdict.forMover === null) {
      movesZh = only
        ? `唯一守和的走法是 ${best[0]}。`
        : `守和的走法：${best.join("、")}。`;
      movesEn = only
        ? `${best[0]} is the only move that holds.`
        : `Moves that hold: ${best.join(", ")}.`;
    } else if (verdict.forMover) {
      movesZh = only
        ? `唯一能贏的走法是 ${best[0]}！`
        : `正確的走法：${best.join("、")}。`;
      movesEn = only
        ? `${best[0]} is the only winning move!`
        : `Winning moves: ${best.join(", ")}.`;
    } else {
      movesZh = `最頑強的防守是 ${best[0]}。`;
      movesEn = `The most stubborn defence is ${best[0]}.`;
    }
  }

  const mateZh = mateIn ? `（最快約 ${mateIn} 步將死）` : "";
  const mateEn = mateIn ? ` (mate in about ${mateIn})` : "";

  return {
    key: "tablebase",
    title: "殘局庫",
    titleEn: "Tablebase",
    favors,
    strength: favors ? 1 : 0,
    // Perfect information beats every heuristic card.
    relevance: 2.5,
    text: `完美殘局資料庫：輪到${colorNameZh(mover)}走，${colorNameZh(mover)}${verdict.zh}${mateZh}。${movesZh}`,
    textEn: `Endgame tablebase: ${colorName(mover)} to move ${verdict.en}${mateEn}. ${movesEn}`,
  };
};
