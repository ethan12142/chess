import { Chess } from "chess.js";
import { Target } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  branchCoverage,
  branchLabel,
  daysUntilDue,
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

/**
 * Setup-screen summary of one preset: games, pass rate, which opponent
 * branches have been practiced, and the mistake cards to review.
 */
export default function OpeningProgressPanel({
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
  const [replies, setReplies] = useState(null);
  const canFetch = opponentMovesFirst && Boolean(explorerOptions.token);
  const optionsKey = JSON.stringify(explorerOptions);

  useEffect(() => {
    if (!canFetch) return undefined;
    let cancelled = false;
    const chess = new Chess();
    for (const san of preset.moves) chess.move(san);
    fetchExplorer(chess.fen(), JSON.parse(optionsKey))
      .then((data) => {
        if (cancelled) return;
        setReplies(
          data.moves
            .filter((move) => move.games / data.total >= 0.02)
            .map((move) => ({
              branch: branchLabel(
                [...preset.moves, move.san],
                startPly,
                preset.side,
              ),
              share: move.games / data.total,
            })),
        );
      })
      .catch(() => {
        if (!cancelled) setReplies(null);
      });
    return () => {
      cancelled = true;
    };
  }, [canFetch, optionsKey, preset, startPly]);

  const practiced = new Map(coverage.map((entry) => [entry.branch, entry]));
  const rows =
    canFetch && replies
      ? [
          ...replies.map((reply) => ({
            ...reply,
            ...(practiced.get(reply.branch) ?? { games: 0, passed: 0 }),
          })),
          ...coverage
            .filter((entry) => !replies.some((r) => r.branch === entry.branch))
            .map((entry) => ({ ...entry, share: null })),
        ]
      : coverage.map((entry) => ({ ...entry, share: null }));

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

      {rows.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
            變化覆蓋
          </p>
          {rows.map((row) => (
            <div
              key={row.branch}
              className={`flex items-center gap-2 text-xs ${
                row.games === 0 ? "text-muted-foreground/60" : "text-foreground"
              }`}
            >
              <span className="w-32 font-mono truncate">{row.branch}</span>
              <span className="w-24 text-muted-foreground">
                {row.share === null ? "" : `真人 ${pct(row.share)}`}
              </span>
              <span className="flex-1">
                {row.games === 0
                  ? "還沒練過"
                  : `練過 ${row.games} 盤 · 穩進中局 ${row.passed}/${row.games}`}
              </span>
            </div>
          ))}
        </div>
      )}

      {cards.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
              錯題本
            </p>
            {due.length > 0 && (
              <Button size="sm" onClick={() => onReviewCard(due[0])}>
                <Target className="w-3.5 h-3.5 mr-1.5" />
                複習到期錯題（{due.length}）
              </Button>
            )}
          </div>
          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
            {cards.map((card) => {
              const days = daysUntilDue(card);
              return (
                <div
                  key={card.fen}
                  className="flex items-center gap-2 rounded-lg border border-border/60 bg-background/30 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex-1 min-w-0">
                    <p className="font-mono text-foreground truncate">
                      {lineTail(card.line)}
                    </p>
                    <p className="text-muted-foreground">
                      走過 {card.wrongSans.join("、")}，錯 {card.misses} 次
                      {isMastered(card) && " · ✅ 已掌握"}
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
                    onClick={() => onReviewCard(card)}
                  >
                    練這題
                  </Button>
                </div>
              );
            })}
          </div>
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
