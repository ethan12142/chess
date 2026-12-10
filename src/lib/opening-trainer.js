// ── Opening trainer: human-like opponents from the Lichess Opening Explorer ──
//
// The opponent's moves are sampled from what real players at a chosen rating
// band actually play (explorer.lichess.ovh), weighted by how often each move
// was played. Stockfish judges the player's moves and the position reached
// when the game leaves "book" (too few games left in the database).
//
// The explorer answers 401 without a Lichess personal API token (no scopes
// needed); CORS allows the Authorization header, so the browser can call it
// directly.

const EXPLORER_URL = "https://explorer.lichess.ovh/lichess";

/** Rating buckets the explorer accepts. */
export const EXPLORER_RATINGS = [
  0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500,
];

/** Rating bands offered in the setup screen (each is a list of buckets). */
// `engineElo`: Stockfish strength for playing on into the middlegame.
export const RATING_BANDS = [
  {
    id: "1200-1600",
    label: "1200–1600",
    ratings: [1200, 1400],
    engineElo: 1400,
  },
  {
    id: "1400-1800",
    label: "1400–1800",
    ratings: [1400, 1600],
    engineElo: 1600,
  },
  {
    id: "1600-2000",
    label: "1600–2000",
    ratings: [1600, 1800],
    engineElo: 1800,
  },
  {
    id: "1800-2200",
    label: "1800–2200",
    ratings: [1800, 2000],
    engineElo: 2000,
  },
  { id: "2000+", label: "2000+", ratings: [2000, 2200, 2500], engineElo: 2200 },
];

/**
 * How the opponent samples moves. `exponent` is applied to each move's game
 * count: 1 follows real frequencies, < 1 flattens them so sidelines and
 * offbeat tries come up more often. Moves under `minShare` of the games are
 * never picked (they are mostly noise).
 */
export const OPPONENT_STYLES = {
  mainline: {
    label: "主流",
    description: "照真人實際的出現比例走，先練最常遇到的變化。",
    exponent: 1,
    minShare: 0.02,
  },
  explore: {
    label: "冷門／支線",
    description: "把機率攤平，支線、騙招、奇怪的嘗試會更常出現。",
    exponent: 0.4,
    minShare: 0.01,
  },
  trap: {
    label: "陷阱／騙招",
    description:
      "專挑「很多人走、但 Stockfish 說很差」的棋，練你懲罰對手；也會提醒你哪裡是大家常掉進去的坑。",
    exponent: 1,
    minShare: 0.03,
    trap: true,
  },
};

/** A move costing its side at least this much (cp) counts as dubious. */
export const TRAP_MIN_LOSS = 60;
/** Explorer moves worth checking with Stockfish in trap mode. */
export const TRAP_CANDIDATES = 6;
/** A player move at least this popular that loses this much is a trap. */
export const TRAP_WARNING_SHARE = 0.05;

/** Book ends when the position has fewer games than this. */
export const MIN_BOOK_GAMES = 30;
/** Hard stop: 15 full moves is well into the middlegame. */
export const MAX_TRAINING_PLY = 30;

/** Player move verdicts by centipawn loss against Stockfish's best move. */
export const MOVE_THRESHOLDS = { good: 35, inaccuracy: 90 };

/** Final position verdicts (eval from the player's side, in centipawns). */
export const RESULT_THRESHOLDS = { advantage: 60, solid: -30, worse: -120 };

/**
 * Starting points. `moves` are played automatically before training starts;
 * the player then plays `side`.
 */
export const TRAINER_PRESETS = [
  {
    id: "qg-white",
    title: "後翼棄兵（執白）",
    eco: "D06",
    side: "white",
    moves: ["d4", "d5", "c4"],
    summary: "對手會用 QGD、QGA、斯拉夫、Albin 反棄兵等真人常見應法回應。",
  },
  {
    id: "qg-black",
    title: "應對後翼棄兵（執黑）",
    eco: "D06",
    side: "black",
    moves: ["d4", "d5", "c4"],
    summary: "你選擇怎麼應付 2.c4，對手照真人的白方走法繼續。",
  },
  {
    id: "london-white",
    title: "倫敦系統（執白）",
    eco: "D02",
    side: "white",
    moves: ["d4"],
    summary: "從 1.d4 開始，自己把倫敦架好，面對各種黑方設置。",
  },
  {
    id: "italian-white",
    title: "義大利開局（執白）",
    eco: "C50",
    side: "white",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4"],
    summary: "雙馬防禦、Giuoco Piano、還有各種 Fried Liver 相關的陷阱。",
  },
  {
    id: "ruy-white",
    title: "西班牙開局（執白）",
    eco: "C60",
    side: "white",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bb5"],
    summary: "柏林、Morphy 防禦、Schliemann 等黑方選擇。",
  },
  {
    id: "sicilian-black",
    title: "西西里防禦（執黑）",
    eco: "B20",
    side: "black",
    moves: ["e4", "c5"],
    summary: "面對開放西西里、Alapin、Smith-Morra 棄兵、大中心等。",
  },
  {
    id: "caro-black",
    title: "卡羅康防禦（執黑）",
    eco: "B10",
    side: "black",
    moves: ["e4", "c6"],
    summary: "推進變化、交換變化、Panov 攻擊、兩馬變化。",
  },
  {
    id: "french-black",
    title: "法蘭西防禦（執黑）",
    eco: "C00",
    side: "black",
    moves: ["e4", "e6"],
    summary: "推進、Winawer／古典、Tarrasch、交換變化。",
  },
  {
    id: "dutch-black",
    title: "荷蘭防禦（執黑）",
    eco: "A80",
    side: "black",
    moves: ["d4", "f5"],
    summary:
      "Staunton 棄兵（2.e4）、2.Bg5、2.Nc3，以及 c4＋g3 主線；你可以自選石牆、列寧格勒或古典架構。",
  },
  {
    id: "benoni-black",
    title: "現代別諾尼（執黑）",
    eco: "A60",
    side: "black",
    moves: ["d4", "Nf6", "c4", "c5", "d5", "e6"],
    summary: "四兵攻擊、Taimanov（f4＋Bb5+）、菲安切托、古典（Nf3＋h3）變化。",
  },
  {
    id: "free-white",
    title: "自由練習（執白）",
    eco: "",
    side: "white",
    moves: [],
    summary: "從初始局面開始，練你自己的白方棋譜。",
  },
  {
    id: "free-black",
    title: "自由練習（執黑）",
    eco: "",
    side: "black",
    moves: [],
    summary: "從初始局面開始，練你自己的黑方棋譜。",
  },
];

// ── Explorer client ──────────────────────────────────────────────────────────

/**
 * Explorer query string for a position.
 * @param {string} fen
 * @param {{ratings: number[], speeds: string[]}} options
 */
export const explorerQuery = (fen, { ratings, speeds }) => {
  const parameters = new globalThis.URLSearchParams({
    variant: "standard",
    fen,
    ratings: ratings.join(","),
    speeds: speeds.join(","),
    moves: "15",
    topGames: "0",
    recentGames: "0",
  });
  return parameters.toString();
};

/**
 * Keep only what the trainer uses from an explorer response.
 * @param {object} data raw explorer JSON
 */
export const normalizeExplorer = (data) => {
  const moves = (Array.isArray(data?.moves) ? data.moves : []).map((move) => {
    const games = (move.white ?? 0) + (move.draws ?? 0) + (move.black ?? 0);
    return {
      uci: String(move.uci ?? ""),
      san: String(move.san ?? ""),
      white: move.white ?? 0,
      draws: move.draws ?? 0,
      black: move.black ?? 0,
      games,
      averageRating: move.averageRating ?? null,
    };
  });
  const total = (data?.white ?? 0) + (data?.draws ?? 0) + (data?.black ?? 0);
  return {
    total,
    moves: moves.filter((move) => move.uci && move.games > 0),
    opening: data?.opening
      ? { eco: data.opening.eco ?? "", name: data.opening.name ?? "" }
      : null,
  };
};

// In-memory cache, backed by localStorage so repeated drills of the same
// opening don't hit the explorer's rate limit. Each entry is ~2K characters.
const CACHE_PREFIX = "opening-explorer:";
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const memoryCache = new Map();

const readCache = (key) => {
  if (memoryCache.has(key)) return memoryCache.get(key);
  try {
    const raw = globalThis.localStorage?.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    if (!entry || Date.now() - entry.at > CACHE_TTL_MS) return null;
    memoryCache.set(key, entry.data);
    return entry.data;
  } catch {
    return null;
  }
};

// About 2K characters per entry: ~400 entries stay under 1M characters,
// well inside even Safari's localStorage quota.
const MAX_CACHE_ENTRIES = 400;

/**
 * Drop expired explorer entries, then the oldest ones beyond `keep`, so the
 * cache can't crowd out the app's other localStorage data.
 * @param {Storage} storage
 * @param {number} keep
 * @param {number} [now]
 */
export const pruneExplorerCache = (storage, keep, now = Date.now()) => {
  const entries = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key?.startsWith(CACHE_PREFIX)) continue;
    let at = 0;
    try {
      at = JSON.parse(storage.getItem(key))?.at ?? 0;
    } catch {
      at = 0;
    }
    entries.push({ key, at });
  }
  const stale = entries.filter((entry) => now - entry.at > CACHE_TTL_MS);
  const fresh = entries
    .filter((entry) => now - entry.at <= CACHE_TTL_MS)
    .toSorted((a, b) => b.at - a.at);
  for (const entry of [...stale, ...fresh.slice(keep)]) {
    storage.removeItem(entry.key);
  }
};

// Count of writes since the last prune; pruning scans all of localStorage.
let writesSincePrune = Infinity;

const writeCache = (key, data) => {
  memoryCache.set(key, data);
  const storage = globalThis.localStorage;
  if (!storage) return;
  const value = JSON.stringify({ at: Date.now(), data });
  try {
    if (writesSincePrune >= 100) {
      pruneExplorerCache(storage, MAX_CACHE_ENTRIES);
      writesSincePrune = 0;
    }
    writesSincePrune += 1;
    storage.setItem(CACHE_PREFIX + key, value);
  } catch {
    // Storage full: make room by halving the cache, then try once more.
    try {
      pruneExplorerCache(storage, Math.floor(MAX_CACHE_ENTRIES / 2));
      storage.setItem(CACHE_PREFIX + key, value);
    } catch {
      // Still no room or unavailable: the memory cache still helps.
    }
  }
};

/**
 * Explorer data for a position, cached.
 * @param {string} fen
 * @param {{ratings: number[], speeds: string[], token: string, fetchImpl?: typeof fetch}} options
 */
export const fetchExplorer = async (
  fen,
  { ratings, speeds, token, fetchImpl = globalThis.fetch },
) => {
  // Move counters don't change the explorer's answer; drop them from the key.
  const positionKey = fen.split(" ").slice(0, 4).join(" ");
  const query = explorerQuery(positionKey, { ratings, speeds });
  const cached = readCache(query);
  if (cached) return cached;

  const response = await fetchImpl(`${EXPLORER_URL}?${query}`, {
    headers: token ? { Authorization: `Bearer ${token.trim()}` } : {},
  });
  if (response.status === 401) {
    throw new Error(
      "Lichess Opening Explorer 需要 API token，請確認 token 是否正確。",
    );
  }
  if (response.status === 429) {
    throw new Error("Lichess 請求太頻繁，請等一分鐘再試。");
  }
  if (!response.ok) {
    throw new Error(`Lichess Explorer 錯誤（${response.status}）`);
  }
  const data = normalizeExplorer(await response.json());
  writeCache(query, data);
  return data;
};

// ── Opponent move choice ─────────────────────────────────────────────────────

/**
 * Pick a move weighted by games^exponent, ignoring rare moves.
 * @param {{total: number, moves: {games: number}[]}} explorer
 * @param {{exponent: number, minShare: number}} style
 * @param {() => number} [random] returns [0, 1)
 * @returns {object|null} the chosen explorer move
 */
export const pickOpponentMove = (explorer, style, random = Math.random) => {
  const total =
    explorer.total || explorer.moves.reduce((sum, move) => sum + move.games, 0);
  if (!total) return null;

  const candidates = explorer.moves.filter(
    (move) => move.games / total >= style.minShare,
  );
  if (candidates.length === 0) return null;

  const weights = candidates.map((move) => move.games ** style.exponent);
  const sum = weights.reduce((a, b) => a + b, 0);
  let roll = random() * sum;
  for (const [index, candidate] of candidates.entries()) {
    roll -= weights[index];
    if (roll < 0) return candidate;
  }
  return candidates.at(-1);
};

/**
 * Whether training should stop at this position.
 * @param {{total: number}|null} explorer
 * @param {number} ply half-moves played so far
 */
export const isOutOfBook = (explorer, ply) =>
  ply >= MAX_TRAINING_PLY || !explorer || explorer.total < MIN_BOOK_GAMES;

/** SAN without check/annotation marks, for comparing moves. */
export const stripSan = (san) => String(san ?? "").replace(/[+#?!]+$/g, "");

// ── Scoring ──────────────────────────────────────────────────────────────────

/**
 * One centipawn number for a Stockfish result (side to move's view), with
 * mates mapped far beyond any material score.
 * @param {{scoreCp: number|null, isMate: boolean, mateIn: number|null}} analysis
 */
export const scoreToCp = (analysis) => {
  if (!analysis) return 0;
  if (analysis.isMate && analysis.mateIn !== null) {
    if (analysis.mateIn === 0) return -10_000;
    return Math.sign(analysis.mateIn) * (10_000 - Math.abs(analysis.mateIn));
  }
  return analysis.scoreCp ?? 0;
};

/**
 * Centipawns the mover gave up versus the best move.
 * @param {number} bestCp eval before the move, mover's view
 * @param {number} afterCp eval after the move, opponent's (side to move) view
 */
export const centipawnLoss = (bestCp, afterCp) => {
  // Mate scores (±~10000) would turn "mate in 6" → "+7.00" into a 90-pawn
  // loss: cap both sides, and count staying clearly winning as no loss.
  const best = clampCp(bestCp);
  const after = clampCp(-afterCp);
  if (best >= WINNING_CP && after >= WINNING_CP) return 0;
  return Math.max(0, best - after);
};

/** Above this, the mover is clearly winning and the exact margin hardly matters. */
export const WINNING_CP = 500;
const CP_CAP = 1000;
const clampCp = (cp) => Math.max(-CP_CAP, Math.min(CP_CAP, cp));

/**
 * The result of a game that ended in the opening (mate or a draw).
 * @param {import("chess.js").Chess} chess the final position
 * @param {"white"|"black"} playerColor
 */
export const gameOverVerdict = (chess, playerColor) => {
  if (chess.isCheckmate()) {
    return chess.turn() === playerColor[0]
      ? { level: "lost", passed: false, label: "被將死了" }
      : { level: "advantage", passed: true, label: "將死對手！" };
  }
  const reason = chess.isStalemate()
    ? "逼和"
    : chess.isThreefoldRepetition()
      ? "三次重複"
      : chess.isInsufficientMaterial()
        ? "子力不足"
        : "和棋";
  return { level: "worse", passed: false, label: `和棋（${reason}）` };
};

/**
 * @param {number} cpLoss
 * @returns {"good"|"inaccuracy"|"mistake"}
 */
export const classifyPlayerMove = (cpLoss) => {
  if (cpLoss <= MOVE_THRESHOLDS.good) return "good";
  if (cpLoss <= MOVE_THRESHOLDS.inaccuracy) return "inaccuracy";
  return "mistake";
};

/**
 * Verdict for the position where book ended.
 * @param {number} playerCp eval from the player's side
 */
export const resultVerdict = (playerCp) => {
  if (playerCp >= RESULT_THRESHOLDS.advantage) {
    return { level: "advantage", passed: true, label: "取得優勢進入中局" };
  }
  if (playerCp >= RESULT_THRESHOLDS.solid) {
    return { level: "solid", passed: true, label: "穩穩進入中局" };
  }
  if (playerCp >= RESULT_THRESHOLDS.worse) {
    return { level: "worse", passed: false, label: "略差進入中局" };
  }
  return { level: "lost", passed: false, label: "開局失利" };
};

/**
 * Human-readable eval from the player's side, e.g. "+0.35" or "#3".
 * @param {number} playerCp
 */
export const formatEval = (playerCp) => {
  if (Math.abs(playerCp) >= 9000) {
    const mateIn = 10_000 - Math.abs(playerCp);
    return `${playerCp > 0 ? "" : "-"}#${mateIn}`;
  }
  const pawns = playerCp / 100;
  return `${pawns >= 0 ? "+" : ""}${pawns.toFixed(2)}`;
};

/**
 * Share and score of a move among the explorer's games, from the mover's side.
 * Matched by SAN: the explorer writes castling in UCI as king-takes-rook
 * (e1h1), which chess.js doesn't.
 * @param {{total: number, moves: object[]}|null} explorer position before the move
 * @param {string} san
 * @param {"white"|"black"} moverColor
 */
export const moveStats = (explorer, san, moverColor) => {
  const key = stripSan(san);
  const move = explorer?.moves.find(
    (candidate) => stripSan(candidate.san) === key,
  );
  if (!move || !explorer.total) return null;
  const wins = moverColor === "white" ? move.white : move.black;
  return {
    games: move.games,
    share: move.games / explorer.total,
    score: (wins + move.draws / 2) / move.games,
  };
};

// ── Trap mode ────────────────────────────────────────────────────────────────

/**
 * The explorer moves worth evaluating: the most played ones above a share.
 * @param {{total: number, moves: object[]}} explorer
 * @param {number} [minShare]
 */
export const trapCandidates = (explorer, minShare = 0.03) =>
  explorer.total
    ? explorer.moves
        .filter((move) => move.games / explorer.total >= minShare)
        .slice(0, TRAP_CANDIDATES)
    : [];

/**
 * Pick among dubious moves (losing at least TRAP_MIN_LOSS for their side),
 * weighted by how often humans play them; null if there are none.
 * @param {{move: {games: number}, loss: number}[]} evaluated
 * @param {() => number} [random]
 * @returns {{move: object, loss: number}|null}
 */
export const pickTrapMove = (evaluated, random = Math.random) => {
  const dubious = evaluated.filter((entry) => entry.loss >= TRAP_MIN_LOSS);
  if (dubious.length === 0) return null;
  const sum = dubious.reduce((total, entry) => total + entry.move.games, 0);
  let roll = random() * sum;
  for (const entry of dubious) {
    roll -= entry.move.games;
    if (roll < 0) return entry;
  }
  return dubious.at(-1);
};

/**
 * In the player's position: how many people at this level fall for a
 * popular losing move. Null when nothing popular loses much.
 * @param {{move: {games: number, san: string}, loss: number}[]} evaluated
 * @param {number} total games in the position
 * @returns {{share: number, count: number}|null}
 */
export const trapWarning = (evaluated, total) => {
  if (!total) return null;
  const traps = evaluated.filter(
    (entry) =>
      entry.loss > MOVE_THRESHOLDS.inaccuracy &&
      entry.move.games / total >= TRAP_WARNING_SHARE,
  );
  if (traps.length === 0) return null;
  return {
    share: traps.reduce((sum, entry) => sum + entry.move.games, 0) / total,
    count: traps.length,
  };
};
