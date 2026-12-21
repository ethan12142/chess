// ── Tournament report: where one event's points went ──────────────────────
//
// Reads the event's analyzed games from the player's side (ai-export.js's
// inspectGame: win-probability lost per move, its phase, the clock) and
// compares them with the player's usual games of the same time class.
// One event is 5–11 games, too few for rates on their own, so every finding
// points at the games it comes from, and comparisons with the usual games
// are only made when there are enough of those. Pure functions.

import {
  COSTLY_WIN_DROP,
  inspectGame,
  OPENING_CHECK_PLY,
  WINNING_EVAL,
} from "./ai-export";
import { findTurningPoints } from "./game-story";
import { PHASE_LABELS } from "./position-features";

export const PHASES = ["opening", "middlegame", "endgame"];
/** Out of the opening this far behind or ahead (pawns, own side). */
export const OPENING_SWING = 1;
/** Fewer usual games than this and there's nothing fair to compare with. */
export const MIN_BASELINE_GAMES = 5;
/** Fewer of the event's games than this and findings are flagged as thin. */
export const MIN_EVENT_GAMES = 3;
/** Accuracy points the second half must fall by to count as a fade. */
export const FADE_ACCURACY_DROP = 5;
/** A phase worth naming loses at least this much win probability a game. */
export const NOTABLE_PHASE_LOSS = 8;
const BASELINE_LIMIT = 200;

const round1 = (value) => Math.round(value * 10) / 10;
const mean = (values) =>
  values.length
    ? round1(values.reduce((sum, v) => sum + v, 0) / values.length)
    : null;

export const isUsable = (row) =>
  Boolean(
    row?.myColor && row.result && row.game?.analysis?.moveSummary?.length,
  );

const categoryLabel = (label = "") => label.replace(/（.*）$/, "");

// A mistake kind across games, without one game's squares or mate length.
const PATTERN_LABELS = {
  "walked-into-mate": "走進對方的將殺",
  "hanging-piece": "棋子被白吃",
  "walked-into-fork": "走進對方的抓叉",
  "walked-into-skewer": "走進串子",
  "walked-into-pin": "走進牽制",
  "missed-mate": "錯過將殺",
  "missed-fork": "錯過抓叉",
  "missed-skewer": "錯過串子",
  "missed-pin": "錯過牽制",
  "missed-material": "錯過吃子得分的機會",
};

// ── Per game ───────────────────────────────────────────────────────────────

// The eval after Black's 12th move — only for games that got that far (a
// game over by move 10 says nothing about how the opening went).
const openingEvalOf = (fact) =>
  fact.evals.length > OPENING_CHECK_PLY ? fact.evals[OPENING_CHECK_PLY] : null;

/**
 * Behind after the opening without ever having been better in it — a
 * problem with the opening itself. A game that was ahead and then thrown
 * away is a different lesson (see pointsDroppedOf).
 */
const behindOutOfOpening = (fact) => {
  const atCheck = openingEvalOf(fact);
  if (atCheck === null || atCheck > -OPENING_SWING) return false;
  const peak = Math.max(...fact.evals.slice(0, OPENING_CHECK_PLY + 1));
  return peak < OPENING_SWING;
};

/** The player's costliest move of the game, with why it cost (if known). */
const decisiveMomentOf = (fact) => {
  const worst = fact.ownMoves.reduce(
    (best, m) => (m.drop > (best?.drop ?? 0) ? m : best),
    null,
  );
  if (!worst || worst.drop < COSTLY_WIN_DROP) return null;
  const turningPoint = findTurningPoints(fact.row.game.analysis, {
    max: Infinity,
  }).find((tp) => tp.moveIndex === worst.ply);
  const tags = [
    ...new Set(
      (worst.move.categories ?? [])
        .filter((c) => c.id !== "unclassified")
        .map((c) => categoryLabel(c.label)),
    ),
  ];
  const reason = turningPoint?.reason?.zh ?? null;
  return {
    ply: worst.ply,
    moveNum: worst.move.moveNum,
    side: worst.move.side,
    san: worst.move.san,
    bestSan: worst.move.bestSan ?? null,
    phase: worst.phase,
    winLost: Math.round(worst.drop),
    tags,
    // The turning point often names the same tactic as a tag.
    reason: tags.includes(reason) ? null : reason,
    clockLeft: worst.clockLeft,
  };
};

/** Points let slip from a winning position (1 for a loss, ½ for a draw). */
const pointsDroppedOf = (fact) => {
  const best = fact.evals.length ? Math.max(...fact.evals) : -Infinity;
  if (best < WINNING_EVAL || fact.row.result === "win") return 0;
  return fact.row.result === "loss" ? 1 : 0.5;
};

/** Points saved from a losing position. */
const pointsSavedOf = (fact) => {
  const worst = fact.evals.length ? Math.min(...fact.evals) : Infinity;
  if (worst > -WINNING_EVAL || fact.row.result === "loss") return 0;
  return fact.row.result === "win" ? 1 : 0.5;
};

const summarizeGame = (fact, roundNumber) => {
  const { row } = fact;
  return {
    round: roundNumber,
    id: row.id,
    game: row.game,
    opponent: row.opponent,
    opponentElo: row.opponentElo,
    color: row.myColor,
    result: row.result,
    accuracy: row.myAccuracy,
    openingEval:
      openingEvalOf(fact) === null ? null : round1(openingEvalOf(fact)),
    costly: fact.costlyMoves,
    decisive: decisiveMomentOf(fact),
    behindOutOfOpening: behindOutOfOpening(fact),
    pointsDropped: pointsDroppedOf(fact),
    pointsSaved: pointsSavedOf(fact),
  };
};

// ── Across games ───────────────────────────────────────────────────────────

/** Win probability lost (and costly moves) per game, by phase. */
const phaseRates = (facts) =>
  Object.fromEntries(
    PHASES.map((phase) => {
      const moves = facts.flatMap((f) =>
        f.ownMoves.filter((m) => m.phase === phase),
      );
      const lost = moves.reduce((sum, m) => sum + Math.max(0, m.drop), 0);
      return [
        phase,
        {
          winLostPerGame: facts.length ? round1(lost / facts.length) : null,
          costlyPerGame: facts.length
            ? round1(moves.filter((m) => m.costly).length / facts.length)
            : null,
        },
      ];
    }),
  );

/**
 * The main tactic category of each costly move (the tagger lists the most
 * severe first; one move shouldn't count as three kinds of mistake),
 * counted by the games it occurs in.
 */
const categoriesByGame = (facts) => {
  const byId = new Map();
  for (const fact of facts) {
    for (const m of fact.ownMoves) {
      if (!m.costly) continue;
      const main = (m.move.categories ?? []).find(
        (c) => c.id !== "unclassified",
      );
      if (main) {
        const { id, label } = main;
        const entry = byId.get(id) ?? {
          id,
          label: PATTERN_LABELS[id] ?? categoryLabel(label),
          games: new Set(),
          moves: [],
        };
        entry.games.add(fact);
        entry.moves.push({
          fact,
          ply: m.ply,
          moveNum: m.move.moveNum,
          side: m.move.side,
          san: m.move.san,
        });
        byId.set(id, entry);
      }
    }
  }
  return byId;
};

const conversion = (facts) => {
  const winning = facts.filter(
    (f) => f.evals.length && Math.max(...f.evals) >= WINNING_EVAL,
  );
  const won = winning.filter((f) => f.row.result === "win").length;
  return {
    reachedWinning: winning.length,
    converted: won,
    pct: winning.length ? Math.round((won / winning.length) * 100) : null,
  };
};

const timeTrouble = (facts) => {
  const costly = facts.flatMap((f) =>
    f.ownMoves
      .filter((m) => m.costly && m.clockLeft !== null && f.control?.base)
      .map((m) => ({ ...m, base: f.control.base })),
  );
  return {
    costlyWithClock: costly.length,
    inTimeTrouble: costly.filter((m) => m.clockLeft < m.base * 0.1).length,
  };
};

const mostCommon = (values) => {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

/**
 * The player's usual games to compare an event with: same time class,
 * not in the event, not coached play, most recent first.
 * @param {object[]} rows every summarizeArchivedGame row of the profile
 * @param {object} tournament buildTournament output
 */
export const baselineRowsFor = (rows, tournament) => {
  const eventRows = tournament.rounds.flatMap((r) => r.games);
  const ids = new Set(eventRows.map((r) => r.id));
  const timeClass = mostCommon(eventRows.map((r) => r.timeClass));
  return rows
    .filter(
      (r) =>
        !ids.has(r.id) &&
        r.timeClass === timeClass &&
        r.source !== "coached" &&
        isUsable(r),
    )
    .sort((a, b) => b.playedAt - a.playedAt)
    .slice(0, BASELINE_LIMIT);
};

// ── Findings ───────────────────────────────────────────────────────────────

const evidence = (game, extra = {}) => ({
  round: game.round,
  game: game.game,
  ...extra,
});

const ratio = (value, base) =>
  base && base > 0 ? Math.round((value / base) * 10) / 10 : null;

const findingsOf = ({ games, phases, baseline, patterns, halves, clock }) => {
  const findings = [];
  const byFact = (fact) => games.find((g) => g.id === fact.row.id);

  // 1. Points let slip from winning positions.
  const dropped = games.filter((g) => g.pointsDropped > 0);
  const droppedPoints = dropped.reduce((s, g) => s + g.pointsDropped, 0);
  if (droppedPoints > 0) {
    findings.push({
      id: "dropped-points",
      severity: 100 + droppedPoints * 20,
      title: `從勝勢丟了 ${droppedPoints} 分`,
      detail: `有 ${dropped.length} 局曾經取得明顯優勢（+${WINNING_EVAL} 以上）卻沒贏下來。先看這幾局優勢是在哪一步、為什麼丟掉的。`,
      evidence: dropped.map((g) =>
        evidence(
          g,
          g.decisive
            ? {
                moveNum: g.decisive.moveNum,
                side: g.decisive.side,
                san: g.decisive.san,
              }
            : {},
        ),
      ),
    });
  }

  // 2. The phase that cost the most, against the usual games.
  const worstPhase = PHASES.map((phase) => ({
    phase,
    ...phases[phase],
  })).sort((a, b) => (b.winLostPerGame ?? 0) - (a.winLostPerGame ?? 0))[0];
  if (worstPhase && (worstPhase.winLostPerGame ?? 0) >= NOTABLE_PHASE_LOSS) {
    const usual = baseline?.phases[worstPhase.phase]?.winLostPerGame ?? null;
    const times = ratio(worstPhase.winLostPerGame, usual);
    const label = PHASE_LABELS[worstPhase.phase].zh;
    const phaseGames = games.filter(
      (g) => g.decisive?.phase === worstPhase.phase,
    );
    findings.push({
      id: `phase-${worstPhase.phase}`,
      severity: worstPhase.winLostPerGame * (times && times > 1 ? times : 1),
      title: `${label}丟最多：每局損失 ${worstPhase.winLostPerGame}% 勝率`,
      detail:
        usual === null
          ? `這次比賽在${label}平均每局損失 ${worstPhase.winLostPerGame}% 勝率，是三個階段中最多的。`
          : times !== null && times >= 1.3
            ? `平常每局只損失 ${usual}%，這次是平常的 ${times} 倍。`
            : `平常每局也損失 ${usual}%，這是你一貫的弱點，不只是這次比賽。`,
      evidence: phaseGames.map((g) =>
        evidence(g, {
          moveNum: g.decisive.moveNum,
          side: g.decisive.side,
          san: g.decisive.san,
        }),
      ),
    });
  }

  // 3. The same kind of mistake in more than one game.
  for (const entry of patterns) {
    if (entry.games.size < 2) continue;
    findings.push({
      id: `pattern-${entry.id}`,
      severity: 30 * entry.games.size,
      title: `同一種錯誤出現在 ${entry.games.size} 局：${entry.label}`,
      detail:
        entry.baselinePerGame === null
          ? "在不同對手、不同局面下重複出現，代表是習慣，不是偶然。"
          : `平常每局 ${entry.baselinePerGame} 次，這次每局 ${entry.perGame} 次。`,
      evidence: entry.moves.map((m) =>
        evidence(byFact(m.fact), {
          moveNum: m.moveNum,
          side: m.side,
          san: m.san,
        }),
      ),
    });
  }

  // 4. Behind straight out of the opening.
  const badOpenings = games.filter((g) => g.behindOutOfOpening);
  if (badOpenings.length >= 2) {
    findings.push({
      id: "opening",
      severity: 25 * badOpenings.length,
      title: `${badOpenings.length} 局一出開局就落後`,
      detail: `第 12 步左右已經落後 ${OPENING_SWING} 兵以上。檢查這幾局是在哪一步離開準備的。`,
      evidence: badOpenings.map((g) =>
        evidence(g, {
          detail: `第 12 步 ${g.openingEval > 0 ? "+" : ""}${g.openingEval}`,
        }),
      ),
    });
  }

  // 5. Fading in the later rounds.
  if (
    halves &&
    halves.first.accuracy !== null &&
    halves.second.accuracy !== null
  ) {
    const fall = round1(halves.first.accuracy - halves.second.accuracy);
    if (fall >= FADE_ACCURACY_DROP) {
      findings.push({
        id: "fade",
        severity: 20 + fall * 2,
        title: `後半段準確率下滑 ${fall} 分`,
        detail: `前半段平均 ${halves.first.accuracy}%，後半段 ${halves.second.accuracy}%；每局嚴重失誤 ${halves.first.costly} → ${halves.second.costly} 次。可能是體力或專注力，賽中休息和飲食要列入準備。`,
        evidence: [],
      });
    }
  }

  // 6. Mistakes that came with the clock running out.
  if (
    clock.inTimeTrouble >= 2 &&
    clock.inTimeTrouble >= clock.costlyWithClock * 0.4
  ) {
    findings.push({
      id: "time-trouble",
      severity: 20 * clock.inTimeTrouble,
      title: `${clock.inTimeTrouble} 個嚴重失誤發生在時間不足時`,
      detail: `有時鐘紀錄的嚴重失誤共 ${clock.costlyWithClock} 個，其中 ${clock.inTimeTrouble} 個是剩不到 10% 時間時下的。先處理時間分配，再談計算。`,
      evidence: [],
    });
  }

  return findings.sort((a, b) => b.severity - a.severity);
};

/**
 * The report for one event.
 * @param {object} tournament buildTournament output
 * @param {object[]} [baselineRows] the player's usual games (baselineRowsFor)
 * @returns {object} games, phases, opening, conversion, halves, patterns,
 *   findings — or { analyzedGames: 0 } when no game of the event is usable
 */
export const buildTournamentReport = (tournament, baselineRows = []) => {
  const placed = tournament.rounds
    .flatMap((r) => r.games.map((row) => ({ round: r.round, row })))
    .filter(({ row }) => isUsable(row));
  if (placed.length === 0) return { analyzedGames: 0 };

  const facts = placed.map(({ row }) => inspectGame(row));
  const games = facts.map((fact, index) =>
    summarizeGame(fact, placed[index].round),
  );

  const baselineFacts = baselineRows.filter(isUsable).map(inspectGame);
  const hasBaseline = baselineFacts.length >= MIN_BASELINE_GAMES;
  const baselineCategories = hasBaseline
    ? categoriesByGame(baselineFacts)
    : null;
  const baseline = hasBaseline
    ? {
        games: baselineFacts.length,
        phases: phaseRates(baselineFacts),
        accuracy: mean(
          baselineFacts.map((f) => f.row.myAccuracy).filter((a) => a !== null),
        ),
        costlyPerGame: mean(baselineFacts.map((f) => f.costlyMoves)),
        openingEval: mean(
          baselineFacts.map(openingEvalOf).filter((e) => e !== null),
        ),
        conversion: conversion(baselineFacts),
      }
    : null;

  const patterns = [...categoriesByGame(facts).values()]
    .map((entry) => ({
      ...entry,
      perGame: round1(entry.moves.length / facts.length),
      baselinePerGame: baselineCategories
        ? round1(
            (baselineCategories.get(entry.id)?.moves.length ?? 0) /
              baselineFacts.length,
          )
        : null,
    }))
    .sort(
      (a, b) => b.games.size - a.games.size || b.moves.length - a.moves.length,
    );

  // Halves by round, only with enough games to split.
  const byRound = [...games].sort((a, b) => a.round - b.round);
  const half = Math.ceil(byRound.length / 2);
  const halfStats = (list) => ({
    accuracy: mean(list.map((g) => g.accuracy).filter((a) => a !== null)),
    costly: mean(list.map((g) => g.costly)),
  });
  const halves =
    byRound.length >= 4
      ? {
          first: halfStats(byRound.slice(0, half)),
          second: halfStats(byRound.slice(half)),
        }
      : null;

  const phases = phaseRates(facts);
  const clock = timeTrouble(facts);
  const accuracies = games.map((g) => g.accuracy).filter((a) => a !== null);

  return {
    analyzedGames: facts.length,
    thin: facts.length < MIN_EVENT_GAMES,
    games: byRound,
    accuracy: mean(accuracies),
    costlyPerGame: mean(facts.map((f) => f.costlyMoves)),
    phases,
    opening: {
      avgEval: mean(games.map((g) => g.openingEval).filter((e) => e !== null)),
      behind: games.filter((g) => g.behindOutOfOpening).length,
      ahead: games.filter(
        (g) => g.openingEval !== null && g.openingEval >= OPENING_SWING,
      ).length,
    },
    conversion: {
      ...conversion(facts),
      pointsDropped: games.reduce((s, g) => s + g.pointsDropped, 0),
      pointsSaved: games.reduce((s, g) => s + g.pointsSaved, 0),
    },
    halves,
    clock,
    patterns: patterns.map(({ games: inGames, moves, ...rest }) => ({
      ...rest,
      gameCount: inGames.size,
      moveCount: moves.length,
    })),
    baseline,
    findings: findingsOf({ games, phases, baseline, patterns, halves, clock }),
  };
};
