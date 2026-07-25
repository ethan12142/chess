import { Sparkles, Target, TrendingUp, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  aggregateMistakeCategories,
  buildDailyFocus,
  buildParentWeeklySummary,
  recentGamesForPlayer,
  resolveTrackedUsername,
} from "@/lib/weakness-stats";
import useGameArchiveStore from "@/store/use-game-archive-store";

const RANGE_OPTIONS = [
  { id: "7", label: "7 天", sinceDays: 7 },
  { id: "30", label: "30 天", sinceDays: 30 },
  { id: "all", label: "全部", sinceDays: undefined },
];

// ── One ranked weakness row ──────────────────────────────────────────────
const CategoryRow = ({ label, count, maxCount }) => (
  <div className="flex items-center gap-2 text-xs">
    <span className="flex-1 truncate text-foreground">{label}</span>
    <div className="w-24 h-1.5 bg-white/5 rounded-full overflow-hidden shrink-0">
      <div
        className="h-full rounded-full bg-orange-400 transition-all duration-500"
        style={{ width: `${(count / maxCount) * 100}%` }}
      />
    </div>
    <span className="w-6 text-right font-mono text-muted-foreground shrink-0">
      {count}
    </span>
  </div>
);

// ── One recent-game row ───────────────────────────────────────────────────
const RecentGameRow = ({ row }) => {
  const accuracyColor =
    row.accuracy === null
      ? "text-muted-foreground"
      : row.accuracy >= 80
        ? "text-emerald-400"
        : row.accuracy >= 60
          ? "text-green-400"
          : row.accuracy >= 45
            ? "text-yellow-400"
            : "text-red-400";

  return (
    <div className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-secondary/30 text-xs">
      <span className="text-muted-foreground shrink-0">
        {row.date.toLocaleDateString()}
      </span>
      <span className="flex-1 truncate text-foreground">
        vs {row.opponent || "?"} ({row.side === "w" ? "White" : "Black"})
      </span>
      <span className={`font-mono shrink-0 ${accuracyColor}`}>
        {row.accuracy !== null ? `${row.accuracy}%` : "—"}
      </span>
    </div>
  );
};

// ── WeaknessDashboardDialog ───────────────────────────────────────────────
/**
 *
 */
export default function WeaknessDashboardDialog({
  open,
  onClose,
  onPracticeTheme,
}) {
  const { archivedGames, fetchArchivedGames } = useGameArchiveStore();
  const [rangeId, setRangeId] = useState("30");

  useEffect(() => {
    if (!open) return;
    fetchArchivedGames();
  }, [open, fetchArchivedGames]);

  const username = useMemo(
    () => resolveTrackedUsername(archivedGames),
    [archivedGames],
  );

  const sinceDays = RANGE_OPTIONS.find((r) => r.id === rangeId)?.sinceDays;

  const categories = useMemo(
    () =>
      username
        ? aggregateMistakeCategories(archivedGames, username, { sinceDays })
        : [],
    [archivedGames, username, sinceDays],
  );

  const focus = useMemo(() => buildDailyFocus(categories), [categories]);

  const recentGames = useMemo(
    () => (username ? recentGamesForPlayer(archivedGames, username, 8) : []),
    [archivedGames, username],
  );

  const parentSummary = useMemo(
    () => (username ? buildParentWeeklySummary(archivedGames, username) : []),
    [archivedGames, username],
  );

  const maxCount = categories[0]?.count || 1;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-lg bg-card border border-border rounded-xl shadow-2xl flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-primary" />
            <span className="font-semibold text-sm">Weakness Dashboard</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {!username ? (
            <div className="text-center py-10 text-sm text-muted-foreground">
              還沒有足夠的棋局資料。
              <br />
              先匯入幾盤棋（Game Archive）再回來看看。
            </div>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                追蹤對象：
                <span className="text-foreground font-medium">{username}</span>
              </p>

              {/* Time range toggle */}
              <div className="flex gap-1 p-1 bg-secondary rounded-md">
                {RANGE_OPTIONS.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => setRangeId(r.id)}
                    className={`flex-1 py-1.5 rounded text-xs font-semibold transition-colors ${
                      rangeId === r.id
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>

              {/* Today's Focus */}
              {focus && (
                <section className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-primary flex items-center gap-1">
                    <Target className="h-3 w-3" />
                    Today&apos;s Focus
                  </p>
                  <p className="text-sm text-foreground">
                    {focus.label} — 最近發生 {focus.count} 次
                  </p>
                  {focus.puzzleTheme && (
                    <Button
                      size="sm"
                      onClick={() => onPracticeTheme(focus.puzzleTheme)}
                      className="gap-1.5"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      去做「{focus.label}」主題的 Puzzle
                    </Button>
                  )}
                </section>
              )}

              {/* Top weaknesses */}
              <section>
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                  Top Weaknesses
                </h3>
                {categories.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    這個區間沒有明顯重複的錯誤。
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {categories.slice(0, 8).map((c) => (
                      <CategoryRow
                        key={c.id}
                        label={c.label}
                        count={c.count}
                        maxCount={maxCount}
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* Recent games */}
              <section>
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                  Recent Games
                </h3>
                {recentGames.length === 0 ? (
                  <p className="text-sm text-muted-foreground">尚無棋局。</p>
                ) : (
                  <div className="space-y-1">
                    {recentGames.map((row) => (
                      <RecentGameRow key={row.id} row={row} />
                    ))}
                  </div>
                )}
              </section>

              {/* Parent weekly summary */}
              <section className="rounded-lg border border-border bg-secondary/20 p-3">
                <h3 className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">
                  給家長的本週摘要
                </h3>
                <ul className="space-y-1 text-sm text-foreground">
                  {parentSummary.map((bullet, index) => (
                    <li key={index}>· {bullet}</li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
