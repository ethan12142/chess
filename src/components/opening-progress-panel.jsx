import { Chess } from "chess.js";
import { ChevronDown, ChevronRight, Target } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  branchCoverage,
  branchLabel,
  cardBranch,
  daysUntilDue,
  FIRST_MOVES_BRANCH,
  isMastered,
  progressSummary,
  sortedCards,
} from "@/lib/opening-progress";
import { fetchExplorer } from "@/lib/opening-trainer";

const pct = (value) => `${Math.round(value * 100)}%`;

/** The last few moves of a line, numbered, e.g. "3.Nc3 Nf6 4.Bg5". */
const lineTail = (line, count = 6) => {
  const start = Math.max(0, line.length - count);
  return line
    .slice(start)
    .map((san, offset) => {
      const ply = start + offset;
      const number = Math.floor(ply / 2) + 1;
      if (ply % 2 === 0) return `${number}.${san}`;
      return offset === 0 ? `${number}...${san}` : san;
    })
    .join(" ");
};

const CardRow = ({ card, canReview, onReviewCard }) => {
  const days = daysUntilDue(card);
  const mastered = isMastered(card);
  return (
    <div
      className={`flex items-center gap-2 rounded-lg border border-border/60 bg-background/30 px-2.5 py-1.5 text-xs ${
        mastered ? "opacity-60" : ""
      }`}
    >
      <div className="flex-1 min-w-0">
        <p className="font-mono text-foreground truncate">
          {lineTail(card.line)}
        </p>
        <p className="text-muted-foreground">
          走過 {card.wrongSans.join("、")}，錯 {card.misses} 次
          {mastered && " · ✅ 已掌握"}
        </p>
      </div>
      <span
        className={`shrink-0 ${days === 0 ? "text-yellow-300" : "text-muted-foreground"}`}
      >
        {days === 0 ? "待複習" : `${days} 天後`}
      </span>
      <Button
        size="sm"
        variant="ghost"
        disabled={!canReview}
        onClick={() => onReviewCard(card)}
      >
        練這題
      </Button>
    </div>
  );
};

/**
 * Setup-screen summary of one preset: games, pass rate, which opponent
 * branches have been practiced, and the mistake cards to review.
 */
export default function OpeningProgressPanel({
  canReview = true,
  preset,
  progress,
  explorerOptions,
  onReviewCard,
}) {
  const summary = progressSummary(progress);
  const coverage = branchCoverage(progress);
  const cards = sortedCards(progress);
  const due = cards.filter((card) => daysUntilDue(card) === 0);

  // When the opponent moves first after the preset's line, show every common
  // reply — the ones never practiced are the gaps.
  const startPly = preset.moves.length;
  const opponentMovesFirst = startPly % 2 === (preset.side === "white" ? 1 : 0);
  // Replies are stored with the query they answer, so another preset's
  // replies never show while a new fetch is in flight.
  const [fetched, setFetched] = useState({ key: "", replies: null });
  const canFetch = opponentMovesFirst && Boolean(explorerOptions.token);
  const optionsKey = JSON.stringify(explorerOptions);
  const fetchKey = `${preset.id}|${optionsKey}`;
  const replies = fetched.key === fetchKey ? fetched.replies : null;

  useEffect(() => {
    if (!canFetch) return undefined;
    let cancelled = false;
    const chess = new Chess();
    for (const san of preset.moves) chess.move(san);
    fetchExplorer(chess.fen(), JSON.parse(optionsKey))
      .then((data) => {
        if (cancelled) return;
        setFetched({
          key: fetchKey,
          replies: data.moves
            .filter((move) => move.games / data.total >= 0.02)
            .map((move) => ({
              branch: branchLabel(
                [...preset.moves, move.san],
                startPly,
                preset.side,
              ),
              share: move.games / data.total,
            })),
        });
      })
      .catch(() => {
        if (!cancelled) setFetched({ key: fetchKey, replies: null });
      });
    return () => {
      cancelled = true;
    };
  }, [canFetch, fetchKey, optionsKey, preset, startPly]);

  const [openBranch, setOpenBranch] = useState(null);

  // Cards grouped by the opponent branch they came from.
  const cardsByBranch = new Map();
  for (const card of cards) {
    const branch = cardBranch(card, startPly, preset.side);
    cardsByBranch.set(branch, [...(cardsByBranch.get(branch) ?? []), card]);
  }

  // One row per branch: the common human replies, then any branch that was
  // practiced or has cards but isn't among them.
  const practiced = new Map(coverage.map((entry) => [entry.branch, entry]));
  const baseRows =
    canFetch && replies
      ? replies
      : coverage.map((entry) => ({ branch: entry.branch, share: null }));
  const extraBranches = [
    ...coverage.map((entry) => entry.branch),
    ...cardsByBranch.keys(),
  ].filter(
    (branch, index, all) =>
      all.indexOf(branch) === index &&
      !baseRows.some((row) => row.branch === branch),
  );
  const rows = [
    ...baseRows,
    ...extraBranches.map((branch) => ({ branch, share: null })),
  ]
    .map((row) => {
      const branchCards = cardsByBranch.get(row.branch) ?? [];
      return {
        ...row,
        ...(practiced.get(row.branch) ?? { games: 0, passed: 0 }),
        cards: branchCards,
        dueCount: branchCards.filter((card) => daysUntilDue(card) === 0).length,
      };
    })
    // The opening moves (before any reply) go first.
    .toSorted(
      (a, b) =>
        Number(b.branch === FIRST_MOVES_BRANCH) -
        Number(a.branch === FIRST_MOVES_BRANCH),
    );

  return (
    <div className="rounded-xl border border-border bg-secondary/20 p-4 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs font-semibold text-foreground">
          {preset.title} 的練習紀錄
        </p>
        <p className="text-xs text-muted-foreground">
          練過 {summary.games} 盤
          {summary.passRate !== null && ` · 穩進中局 ${pct(summary.passRate)}`}
          {` · 錯題 ${summary.cards}（已掌握 ${summary.mastered}）`}
        </p>
      </div>

      {due.length > 0 && (
        <Button
          size="sm"
          disabled={!canReview}
          title={canReview ? undefined : "先設定 Lichess token"}
          onClick={() => onReviewCard(due[0])}
        >
          <Target className="w-3.5 h-3.5 mr-1.5" />
          複習到期錯題（{due.length}）
        </Button>
      )}

      {rows.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
            對手的變化與錯題
          </p>
          {rows.map((row) => {
            const open = openBranch === row.branch;
            const hasCards = row.cards.length > 0;
            const Chevron = open ? ChevronDown : ChevronRight;
            return (
              <div key={row.branch}>
                <button
                  type="button"
                  disabled={!hasCards}
                  onClick={() => setOpenBranch(open ? null : row.branch)}
                  className={`w-full flex items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs ${
                    hasCards ? "hover:bg-secondary/60" : "cursor-default"
                  } ${
                    row.games === 0 && !hasCards
                      ? "text-muted-foreground/60"
                      : "text-foreground"
                  }`}
                >
                  <Chevron
                    className={`w-3.5 h-3.5 shrink-0 ${hasCards ? "" : "invisible"}`}
                  />
                  <span className="w-28 font-mono truncate">{row.branch}</span>
                  <span className="w-20 text-muted-foreground">
                    {row.share === null ? "" : `真人 ${pct(row.share)}`}
                  </span>
                  <span className="flex-1 truncate">
                    {row.games === 0
                      ? row.branch === FIRST_MOVES_BRANCH
                        ? ""
                        : "還沒練過"
                      : `練過 ${row.games} 盤 · 穩進中局 ${row.passed}/${row.games}`}
                  </span>
                  {hasCards && (
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] ${
                        row.dueCount > 0
                          ? "border-yellow-500/40 text-yellow-300"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      錯題 {row.cards.length}
                      {row.dueCount > 0 ? ` · ${row.dueCount} 待複習` : ""}
                    </span>
                  )}
                </button>
                {open && (
                  <div className="ml-5 mt-1 mb-2 space-y-1.5">
                    {row.cards
                      .toSorted(
                        (a, b) =>
                          Number(isMastered(a)) - Number(isMastered(b)) ||
                          a.due - b.due,
                      )
                      .map((card) => (
                        <CardRow
                          key={card.fen}
                          card={card}
                          canReview={canReview}
                          onReviewCard={onReviewCard}
                        />
                      ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {summary.games === 0 && cards.length === 0 && (
        <p className="text-xs text-muted-foreground">
          還沒練過。走錯的局面會自動記進錯題本，之後的對局會刻意把你帶回去。
        </p>
      )}
    </div>
  );
}
