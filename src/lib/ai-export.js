/**
 * "AI analysis" export: the archive boiled down to one JSON file a coach-style
 * LLM can read. Everything countable is computed here, so the model interprets
 * statistics instead of tallying (or inventing) them, and only the costliest
 * positions are included move-by-move. Pure functions — no engine calls, no I/O.
 *
 * A move counts as "costly" by the drop in the player's win probability, not
 * by centipawns: +8 → +6 changes nothing, while 0 → −2 decides the game.
 */

import { TIME_CLASS_LABELS } from "./archive-view";
import { pvToSan } from "./chess-helpers";
import { parseClocks, parseTimeControl } from "./clock";
import { localDateKey } from "./dates";
import { findTurningPoints, winProbability } from "./game-story";
import { detectPositionPhase } from "./position-features";

export { parseClocks } from "./clock";

const TARGET_RATING = 2000;
export const COSTLY_WIN_DROP = 12; // win-probability points, same as turning points
const MAX_MOMENTS = 100;
const MOMENTS_PER_GAME = 6;
const MAX_OPENINGS = 12;
const LINE_LENGTH = 6;
export const WINNING_EVAL = 2; // pawns
export const OPENING_CHECK_PLY = 24; // the position after Black's 12th move
const BOOK_MOVES = 10; // too automatic to say anything about time use
const SESSION_GAP_MS = 60 * 60 * 1000;

export const ANALYSIS_REQUEST = `你是一位嚴格、務實的西洋棋教練。請根據這份資料，幫我從目前分數提升到 player.targetRating。

規則：
- 只引用檔案裡的數字與棋局（用 ref 標明，例如 g12）；棋步與評估以 criticalMoments 的引擎資料為準，不要自己推算。
- 樣本少於 10 局的結論要標示「樣本不足」，推測要標示「推測」。
- 不要給「多做戰術、多學殘局」這種泛泛建議；每項建議都要指向我的資料中的具體模式。

請依序輸出：
1. 診斷：最影響分數的 3 個問題，由大到小，每個附數據、2–3 個棋局例子，以及你判斷的根本原因（沒看見威脅、算錯、評估錯、時間管理，或心態）。
2. 主攻項目：接下來 4 週只選 1–2 項，並說明為什麼其他問題可以先放著。
3. 四週訓練計畫：我每週可練約 5 小時；列出每週內容、題目主題、題數或時長、該下幾局哪種時制。
4. 落子前檢查：最多 3 條，專門針對我最常犯的錯，要短到比賽中記得住。
5. 開局決定：每個主要開局標明「保留／修補／更換」，附數據與修補方向。
6. 我的錯題：從 criticalMoments 挑 5 個最有代表性的局面，先給 FEN 和問題，答案放在最後。
7. 驗收指標：3–5 個數字（例如時間不足時的失誤率、優勢轉化率），列出目前值與四週後目標，下次匯出時可直接比較。

如果我同時提供上次的分析結果，請先比較指標變化，再調整計畫。`;

export const READING_GUIDE = {
  evals: "evalBefore、evalAfter 以兵為單位，以我方視角為正，上限 ±10。",
  costlyMove: `單手讓我方勝率下降至少 ${COSTLY_WIN_DROP} 個百分點。`,
  accuracy: "每手準確率的簡單平均，容易偏高，不可與 Chess.com 的數字比較。",
  moves: "每局的 moves 不含時鐘；用時資料在 clock 統計與 criticalMoments。",
  scope: `各平台分開比較，等級分不可互通；每個平台最多列出 ${MAX_MOMENTS} 個關鍵局面。`,
};

const round = (value, digits = 1) => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

const percent = (part, whole) =>
  whole ? Math.round((part / whole) * 100) : null;

const mean = (values, digits = 1) =>
  values.length
    ? round(values.reduce((sum, v) => sum + v, 0) / values.length, digits)
    : null;

const ownEval = (side, pawns) => (side === "w" ? pawns : -pawns);

const ratingOf = (value) => (/^\d+$/.test(value ?? "") ? Number(value) : null);

/**
 * Seconds spent on every ply: the mover's previous clock, plus increment,
 * minus their clock after the move.
 * @param {number[]} clocks parseClocks output
 * @param {{ base: number, increment: number }} control
 */
export const timeSpentPerPly = (clocks, { base, increment }) =>
  clocks.map((clock, ply) => {
    const previous = ply >= 2 ? clocks[ply - 2] : base;
    return round(Math.max(0, previous + increment - clock));
  });

const startedAtOf = (headers = {}) => {
  const date = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(headers.UTCDate || "");
  const time = /^(\d{2}):(\d{2}):(\d{2})$/.exec(headers.UTCTime || "");
  if (!date || !time) return null;
  const [, y, mo, d] = date.map(Number);
  const [, h, mi, s] = time.map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, s);
};

const terminationOf = (headers = {}) => {
  const text = (headers.Termination || "").toLowerCase();
  if (!text) return null;
  // Draws first: "drawn by timeout vs insufficient material" mentions time.
  if (/draw|stalemate|repetition|agreement|insufficient/.test(text)) {
    return "draw";
  }
  if (/time/.test(text)) return "time";
  if (/checkmate/.test(text)) return "checkmate";
  if (/resign/.test(text)) return "resignation";
  if (/abandon/.test(text)) return "abandoned";
  return "other";
};

/**
 * Which site a game was played on. Pasted PGNs are stored as "manual", so
 * fall back to the Site header — otherwise they'd leave their rating pool.
 * @param {object} row summarizeArchivedGame output
 */
export const platformOf = ({ source, game }) => {
  if (source !== "manual") return source;
  const site = (game.headers?.Site || "").toLowerCase();
  if (site.includes("chess.com")) return "chess.com";
  if (site.includes("lichess.org")) return "lichess";
  return "manual";
};

const moveText = (moveHistory = []) =>
  moveHistory
    .map((m, ply) =>
      ply % 2 === 0 ? `${Math.floor(ply / 2) + 1}. ${m.san}` : m.san,
    )
    .join(" ");

// Everything the statistics need from one record, from the player's side.
export const inspectGame = (row) => {
  const { game, myColor } = row;
  const { moveSummary = [], evalHistory = [] } = game.analysis ?? {};
  const control = parseTimeControl(game.headers?.TimeControl);
  const clocks = parseClocks(game.pgn, moveSummary.length);
  const spent = clocks && control ? timeSpentPerPly(clocks, control) : null;
  const evals = evalHistory.map((e) => ownEval(myColor, e.score));

  const ownMoves = moveSummary.flatMap((move, ply) => {
    if (move.side !== myColor) return [];
    const before = evals[ply];
    const after = evals[ply + 1];
    const drop =
      before === undefined || after === undefined
        ? 0
        : winProbability(before) - winProbability(after);
    return [
      {
        move,
        ply,
        drop,
        costly: drop >= COSTLY_WIN_DROP,
        phase: detectPositionPhase(move.preFen ?? move.fen),
        clockLeft: clocks?.[ply] ?? null,
        spent: spent?.[ply] ?? null,
      },
    ];
  });

  return {
    row,
    control,
    ownMoves,
    evals,
    platform: platformOf(row),
    timeClass: row.timeClass ?? "other",
    myRating: ratingOf(myColor === "w" ? row.whiteElo : row.blackElo),
    opponentRating: ratingOf(myColor === "w" ? row.blackElo : row.whiteElo),
    startedAt: startedAtOf(game.headers),
    termination: terminationOf(game.headers),
    costlyMoves: ownMoves.filter((m) => m.costly).length,
    session: null,
  };
};

// Number games within a sitting and record the losing streak going into each.
const annotateSessions = (facts) => {
  const timed = facts
    .filter((f) => f.startedAt !== null)
    .sort((a, b) => a.startedAt - b.startedAt);
  let previous = null;
  let game = 0;
  let lossesBefore = 0;
  for (const f of timed) {
    if (!previous || f.startedAt - previous.startedAt > SESSION_GAP_MS) {
      game = 0;
      lossesBefore = 0;
    }
    game += 1;
    f.session = { game, lossesBefore };
    lossesBefore = f.row.result === "loss" ? lossesBefore + 1 : 0;
    previous = f;
  }
};

const tally = (facts) => {
  const record = { win: 0, draw: 0, loss: 0 };
  for (const f of facts) record[f.row.result] += 1;
  return {
    games: facts.length,
    record,
    scorePct: percent(record.win + record.draw / 2, facts.length),
  };
};

const tallyBy = (facts, keyOf, order) => {
  const groups = {};
  for (const f of facts) {
    const key = keyOf(f);
    if (key === null) continue;
    (groups[key] ??= []).push(f);
  }
  return Object.fromEntries(
    (order ?? Object.keys(groups))
      .filter((key) => groups[key])
      .map((key) => [
        key,
        {
          ...tally(groups[key]),
          costlyMovesPerGame: mean(groups[key].map((f) => f.costlyMoves)),
        },
      ]),
  );
};

const rateBy = (moves, keyOf, order) => {
  const groups = {};
  for (const m of moves) (groups[keyOf(m)] ??= []).push(m);
  return Object.fromEntries(
    order
      .filter((key) => groups[key])
      .map((key) => {
        const costly = groups[key].filter((m) => m.costly).length;
        return [
          key,
          {
            moves: groups[key].length,
            costly,
            costlyPct: percent(costly, groups[key].length),
          },
        ];
      }),
  );
};

const gapBucket = ({ myRating, opponentRating }) => {
  if (myRating === null || opponentRating === null) return null;
  const gap = opponentRating - myRating;
  if (gap <= -100) return "opponentLower100Plus";
  if (gap >= 100) return "opponentHigher100Plus";
  return "within100";
};

const clockStats = (facts) => {
  const moves = facts
    .flatMap((f) =>
      f.ownMoves.map((m) => ({ ...m, base: f.control?.base ?? null })),
    )
    .filter((m) => m.spent !== null && m.base && m.move.moveNum > BOOK_MOVES);
  return {
    gamesWithClock: facts.filter((f) =>
      f.ownMoves.some((m) => m.spent !== null),
    ).length,
    byTimeLeft: rateBy(
      moves,
      ({ clockLeft, base }) =>
        clockLeft < base * 0.1
          ? "under10Pct"
          : clockLeft < base * 0.25
            ? "under25Pct"
            : "plenty",
      ["under10Pct", "under25Pct", "plenty"],
    ),
    byTimeSpent: rateBy(
      moves,
      ({ spent, base }) =>
        spent < base * 0.01
          ? "instant"
          : spent > base * 0.05
            ? "longThink"
            : "normal",
      ["instant", "normal", "longThink"],
    ),
  };
};

const conversionStats = (facts) => {
  const winning = facts.filter(
    (f) => f.evals.length && Math.max(...f.evals) >= WINNING_EVAL,
  );
  const losing = facts.filter(
    (f) => f.evals.length && Math.min(...f.evals) <= -WINNING_EVAL,
  );
  const won = winning.filter((f) => f.row.result === "win").length;
  const saved = losing.filter((f) => f.row.result !== "loss").length;
  return {
    reachedWinning: winning.length,
    converted: won,
    conversionPct: percent(won, winning.length),
    wasLosing: losing.length,
    saved,
    savePct: percent(saved, losing.length),
  };
};

const openingStats = (facts) => {
  const groups = new Map();
  for (const f of facts) {
    const name = (f.row.opening || "未知開局").split(":")[0].trim();
    const key = `${name}|${f.row.myColor}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  return [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, MAX_OPENINGS)
    .map(([key, games]) => {
      const [name, color] = key.split("|");
      return {
        name,
        color,
        ...tally(games),
        avgEvalAfterMove12: mean(
          games
            .map((f) => f.evals[OPENING_CHECK_PLY])
            .filter((e) => e !== undefined),
        ),
      };
    });
};

const topCategories = (facts) => {
  const counts = new Map();
  for (const f of facts) {
    for (const { move, costly } of f.ownMoves) {
      if (!costly) continue;
      for (const { id, label } of move.categories ?? []) {
        if (id === "unclassified") continue;
        const entry = counts.get(id) ?? { id, label, count: 0 };
        entry.count += 1;
        counts.set(id, entry);
      }
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
};

const ratingByMonth = (facts) =>
  Object.fromEntries(
    [...facts]
      .sort((a, b) => a.row.playedAt - b.row.playedAt)
      .filter((f) => f.myRating !== null)
      .map((f) => [f.row.monthKey, f.myRating]),
  );

const poolStats = (platform, timeClass, facts) => {
  const costlyMoves = facts.flatMap((f) => f.ownMoves.filter((m) => m.costly));
  const phases = {};
  for (const m of costlyMoves) phases[m.phase] = (phases[m.phase] ?? 0) + 1;
  const accuracies = facts
    .map((f) => f.row.myAccuracy)
    .filter((a) => a !== null);

  return {
    platform,
    timeClass,
    timeClassLabel: TIME_CLASS_LABELS[timeClass] ?? "其他",
    ...tally(facts),
    avgAccuracy: mean(accuracies, 0),
    costlyMovesPerGame: mean(facts.map((f) => f.costlyMoves)),
    ratingByMonth: ratingByMonth(facts),
    byColor: tallyBy(facts, (f) => f.row.myColor, ["w", "b"]),
    byOpponentGap: tallyBy(facts, gapBucket, [
      "opponentLower100Plus",
      "within100",
      "opponentHigher100Plus",
    ]),
    byLossesBefore: tallyBy(
      facts,
      (f) =>
        f.session
          ? f.session.lossesBefore >= 2
            ? "2+"
            : String(f.session.lossesBefore)
          : null,
      ["0", "1", "2+"],
    ),
    lossesBy: Object.fromEntries(
      Object.entries(
        tallyBy(
          facts.filter((f) => f.row.result === "loss"),
          (f) => f.termination ?? "unknown",
        ),
      ).map(([key, value]) => [key, value.games]),
    ),
    costlyByPhase: phases,
    topCategories: topCategories(facts),
    clock: clockStats(facts),
    conversion: conversionStats(facts),
    openings: openingStats(facts),
  };
};

export const summarizeForGameList = (f, reference) => ({
  ref: reference,
  platform: f.platform,
  date: localDateKey(f.row.playedAt),
  color: f.row.myColor,
  result: f.row.result,
  termination: f.termination,
  myRating: f.myRating,
  opponentRating: f.opponentRating,
  timeClass: f.timeClass,
  opening: f.row.opening,
  eco: f.row.eco,
  accuracy: f.row.myAccuracy,
  costlyMoves: f.costlyMoves,
  session: f.session,
  depth: f.row.game.depth ?? null,
  moves: moveText(f.row.game.moveHistory),
});

export const momentsOf = (f, reference) => {
  const { moveSummary = [] } = f.row.game.analysis ?? {};
  const own = new Map(f.ownMoves.map((m) => [m.ply, m]));
  return findTurningPoints(f.row.game.analysis, { max: Infinity })
    .filter((tp) => tp.side === f.row.myColor)
    .sort((a, b) => b.drop - a.drop)
    .slice(0, MOMENTS_PER_GAME)
    .map((tp) => {
      const entry = moveSummary[tp.moveIndex];
      const detail = own.get(tp.moveIndex);
      return {
        ref: reference,
        moveNum: tp.moveNum,
        played: tp.san,
        best: entry.bestSan,
        fen: entry.preFen,
        phase: detail.phase,
        evalBefore: round(ownEval(tp.side, tp.evalBefore)),
        evalAfter: round(ownEval(tp.side, tp.evalAfter)),
        winPctBefore: tp.winBefore,
        winPctAfter: tp.winAfter,
        winPctLost: tp.drop,
        bestLine: pvToSan(entry.preFen, entry.bestPv ?? []).slice(
          0,
          LINE_LENGTH,
        ),
        refutation: pvToSan(entry.fen, entry.refutationPv ?? []).slice(
          0,
          LINE_LENGTH,
        ),
        tags: (entry.categories ?? [])
          .map((c) => c.id)
          .filter((id) => id !== "unclassified"),
        reason: tp.reason?.zh ?? null,
        clockLeftSec:
          detail.clockLeft === null ? null : round(detail.clockLeft),
        spentSec: detail.spent,
      };
    });
};

/**
 * Build the export from Game Archive rows.
 * @param {object[]} rows summarizeArchivedGame output (typically what's filtered on screen)
 * @param {{ profile?: object|null, primaryPlatform?: string, now?: number }} [options]
 * @returns {object} JSON-serializable export
 */
export const buildAiExport = (
  rows,
  { profile = null, primaryPlatform = "chess.com", now = Date.now() } = {},
) => {
  const usable = rows.filter(
    (r) => r.myColor && r.result && r.game.analysis?.moveSummary?.length,
  );
  const facts = usable.map(inspectGame);
  annotateSessions(facts);

  const pools = new Map();
  for (const f of facts) {
    const key = `${f.platform}|${f.timeClass}`;
    if (!pools.has(key)) pools.set(key, []);
    pools.get(key).push(f);
  }

  // Primary platform first, so its refs don't shift as other games come in.
  const isPrimary = (f) => f.platform === primaryPlatform;
  const detailed = [...facts].sort(
    (a, b) =>
      Number(isPrimary(b)) - Number(isPrimary(a)) ||
      b.row.playedAt - a.row.playedAt,
  );
  const references = new Map(detailed.map((f, index) => [f, `g${index + 1}`]));
  const latest = detailed.find(isPrimary)?.myRating ?? null;

  const depths = {};
  for (const f of facts) {
    const depth = f.row.game.depth ?? "unknown";
    depths[depth] = (depths[depth] ?? 0) + 1;
  }

  return {
    kind: "chess-coach-ai-export",
    schemaVersion: 1,
    exportedAt: new Date(now).toISOString(),
    analysisRequest: ANALYSIS_REQUEST,
    readingGuide: READING_GUIDE,
    player: {
      name: profile?.name ?? null,
      accounts: (profile?.accounts ?? []).map((a) => a.username),
      primaryPlatform,
      latestRating: latest,
      targetRating: TARGET_RATING,
    },
    coverage: {
      rowsConsidered: rows.length,
      exported: facts.length,
      unidentified: rows.filter((r) => !r.myColor).length,
      notUsable: rows.filter((r) => r.myColor).length - facts.length,
      analysisDepths: depths,
    },
    pools: [...pools.entries()]
      .sort(
        ([keyA, a], [keyB, b]) =>
          Number(keyB.startsWith(`${primaryPlatform}|`)) -
            Number(keyA.startsWith(`${primaryPlatform}|`)) ||
          b.length - a.length,
      )
      .map(([key, games]) => {
        const [platform, timeClass] = key.split("|");
        return poolStats(platform, timeClass, games);
      }),
    games: detailed.map((f) => summarizeForGameList(f, references.get(f))),
    criticalMoments: [...new Set(detailed.map((f) => f.platform))].flatMap(
      (platform) =>
        detailed
          .filter((f) => f.platform === platform)
          .flatMap((f) => momentsOf(f, references.get(f)))
          .sort((a, b) => b.winPctLost - a.winPctLost)
          .slice(0, MAX_MOMENTS),
    ),
  };
};
