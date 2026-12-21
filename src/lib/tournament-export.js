// ── "AI analysis" export for one tournament ────────────────────────────────
// Like ai-export.js (whose per-game pieces it reuses), but scoped to one
// event: the event and its rounds — including rounds known only by their
// result — the tournament report's findings and numbers, the player's
// usual games as a baseline, and the event's games move by move. Game refs
// name the round ("r3"; "r3b" for a second game in round 3), so the
// model's answer can be read against the round table. Pure functions.

import {
  inspectGame,
  momentsOf,
  READING_GUIDE,
  summarizeForGameList,
} from "./ai-export";
import { localDateKey } from "./dates";
import { isUsable } from "./tournament-report";
import { coverageWarning } from "./tournaments";

export const TOURNAMENT_ANALYSIS_REQUEST = `你是一位嚴格、務實的西洋棋教練。這份資料是我一場比賽的完整紀錄，請幫我檢討這場比賽，並準備下一場。

規則：
- 只引用檔案裡的數字與棋局（用 ref 標明，r3 代表第 3 輪）；棋步與評估以 criticalMoments 的引擎資料為準，不要自己推算。
- 先看 tournament.coverage：沒有棋譜的輪次（尤其是勝局）不在分析裡，結論可能因此偏向輸棋，請明確指出哪些結論受影響。
- 一場比賽的局數很少：判斷一個問題是「這次特有」還是「一貫的弱點」時，要對照 report.baseline（我平常同節奏的對局）；沒有 baseline 就標示「無法比較」。
- 不要給「多做戰術、多學殘局」這種泛泛建議；每項建議都要指向這場比賽的具體局面。

請依序輸出：
1. 賽事總結：得分、表現分，分數主要丟在哪幾輪、哪個階段。
2. 逐輪檢討：每一輪有棋譜的局，關鍵的一步、你判斷的根本原因（沒看見威脅、算錯、評估錯、時間管理、心態或體力）。
3. 這場比賽最主要的 3 個問題，由大到小，每個附 ref 與數據。
4. 這次特有 vs 一貫弱點：哪些是準備、狀態或疲勞造成的，哪些平常就有。
5. 下一場比賽前兩週的準備：每天的內容、題目主題與數量、要修補的開局路線。
6. 賽中策略：最多 3 條，短到比賽中記得住（例如時間分配、輪與輪之間怎麼休息）。
7. 錯題：從 criticalMoments 挑最多 5 個局面，先給 FEN 和問題，答案放在最後。`;

const TOURNAMENT_READING_GUIDE = {
  ...READING_GUIDE,
  refs: "ref r3 代表第 3 輪；同一輪有第二局時為 r3b。只有結果的輪次沒有 ref。",
  report:
    "report 是程式算好的統計：findings 依丟分多寡排序；phases 為每局損失的勝率百分點與嚴重失誤數；baseline 是我平常同節奏的對局。",
};

const roundReference = (round, index) =>
  `r${round}${index > 0 ? String.fromCharCode(97 + index) : ""}`;

const moveLabel = ({ moveNum, side, san }) =>
  san ? `${moveNum}${side === "b" ? "..." : "."} ${san}` : null;

// The report without the archived records it points at.
const plainReport = (report, referenceOfGame) => {
  if (report.analyzedGames === 0) return report;
  return {
    analyzedGames: report.analyzedGames,
    thin: report.thin,
    accuracy: report.accuracy,
    costlyPerGame: report.costlyPerGame,
    phases: report.phases,
    opening: report.opening,
    conversion: report.conversion,
    halves: report.halves,
    clock: report.clock,
    patterns: report.patterns,
    baseline: report.baseline,
    findings: report.findings.map((f) => ({
      title: f.title,
      detail: f.detail,
      evidence: f.evidence.map((e) => ({
        ref: referenceOfGame.get(e.game?.id) ?? null,
        move: moveLabel(e),
        note: e.detail ?? null,
      })),
    })),
    decisiveMoves: report.games.map((g) => ({
      ref: referenceOfGame.get(g.id) ?? null,
      move: g.decisive ? moveLabel(g.decisive) : null,
      best: g.decisive?.bestSan ?? null,
      phase: g.decisive?.phase ?? null,
      winPctLost: g.decisive?.winLost ?? 0,
      tags: g.decisive?.tags ?? [],
      reason: g.decisive?.reason ?? null,
      evalAfterMove12: g.openingEval,
      pointsDropped: g.pointsDropped,
      pointsSaved: g.pointsSaved,
    })),
  };
};

/**
 * Build the export for one event.
 * @param {object} tournament buildTournament output
 * @param {object} report buildTournamentReport output
 * @param {{ profile?: object|null, now?: number }} [options]
 * @returns {object} JSON-serializable export
 */
export const buildTournamentExport = (
  tournament,
  report,
  { profile = null, now = Date.now() } = {},
) => {
  const referenceOfGame = new Map();
  const facts = [];
  for (const round of tournament.rounds) {
    for (const [index, row] of round.games.entries()) {
      const reference = roundReference(round.round, index);
      referenceOfGame.set(row.id, reference);
      if (isUsable(row)) {
        facts.push({
          ref: reference,
          round: round.round,
          fact: inspectGame(row),
        });
      }
    }
  }

  return {
    kind: "chess-coach-tournament-export",
    schemaVersion: 1,
    exportedAt: new Date(now).toISOString(),
    analysisRequest: TOURNAMENT_ANALYSIS_REQUEST,
    readingGuide: TOURNAMENT_READING_GUIDE,
    player: {
      name: profile?.name ?? null,
      accounts: (profile?.accounts ?? []).map((a) => a.username),
    },
    tournament: {
      name: tournament.name,
      platform: tournament.platform,
      kind: tournament.kind,
      startedAt: tournament.startedAt
        ? localDateKey(tournament.startedAt)
        : null,
      totalRounds: tournament.totalRounds,
      score: tournament.score,
      played: tournament.played,
      record: tournament.record,
      performanceRating: tournament.performance,
      avgAccuracy: tournament.avgAccuracy,
      coverage: {
        ...tournament.coverage,
        warning: coverageWarning(tournament),
      },
    },
    rounds: tournament.rounds.map((r) => {
      const [row] = r.games;
      const source = row ?? r.entry;
      return {
        round: r.round,
        status: r.status,
        ref: row ? referenceOfGame.get(row.id) : null,
        result: row ? row.result : (r.entry?.result ?? null),
        color: row ? row.myColor : (r.entry?.color ?? null),
        opponentRating: source
          ? Number(row ? row.opponentElo : source.opponentElo) || null
          : null,
        accuracy: row?.myAccuracy ?? null,
      };
    }),
    report: plainReport(report, referenceOfGame),
    games: facts.map(({ ref, round, fact }) => ({
      round,
      ...summarizeForGameList(fact, ref),
    })),
    criticalMoments: facts
      .flatMap(({ ref, fact }) => momentsOf(fact, ref))
      .sort((a, b) => b.winPctLost - a.winPctLost),
  };
};
