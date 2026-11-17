import { Lock, Sparkles, Target, TrendingUp, Users, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { ProfileAvatar } from "@/components/profile-switcher";
import TrendChart from "@/components/trend-chart";
import { Button } from "@/components/ui/button";
import { TIME_CLASS_LABELS } from "@/lib/archive-view";
import { accountNames, ownsRecord, PLATFORMS } from "@/lib/profiles";
import {
  aggregateMistakeCategories,
  buildDailyFocus,
  buildParentWeeklySummary,
  gamesInTimeClass,
  lichessTrainingUrl,
  mySideForGame,
  recentGamesForPlayer,
  resolveTrackedUsername,
  studentSummary,
  timeClassBreakdown,
  weeklyTrend,
} from "@/lib/weakness-stats";
import useGameArchiveStore from "@/store/use-game-archive-store";
import useProfileStore from "@/store/use-profile-store";

const RANGE_OPTIONS = [
  { id: "7", label: "7 天", sinceDays: 7 },
  { id: "30", label: "30 天", sinceDays: 30 },
  { id: "all", label: "全部", sinceDays: undefined },
];

// ── One ranked weakness row ──────────────────────────────────────────────
const CategoryRow = ({ id, label, count, maxCount }) => (
  <div className="flex items-center gap-2 text-xs">
    <span className="flex-1 truncate text-foreground">{label}</span>
    {lichessTrainingUrl(id) && (
      <a
        href={lichessTrainingUrl(id)}
        target="_blank"
        rel="noreferrer"
        title="在 Lichess 練這個主題"
        className="shrink-0 text-[10px] text-primary hover:underline"
      >
        Lichess ↗
      </a>
    )}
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
      {row.account && (
        <span className="text-[10px] text-muted-foreground shrink-0">
          {row.account}
        </span>
      )}
      <span className={`font-mono shrink-0 ${accuracyColor}`}>
        {row.accuracy !== null ? `${row.accuracy}%` : "—"}
      </span>
    </div>
  );
};

// ── Account filter chip ───────────────────────────────────────────────────
const AccountChip = ({ active, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
      active
        ? "border-primary bg-primary/15 text-primary"
        : "border-border text-muted-foreground hover:text-foreground"
    }`}
  >
    {children}
  </button>
);

// ── Coach overview: one row per student ─────────────────────────────────
const daysAgoLabel = (date) => {
  if (!date) return "—";
  const days = Math.floor(
    (Date.now() - date.getTime()) / (24 * 60 * 60 * 1000),
  );
  if (days <= 0) return "今天";
  if (days === 1) return "昨天";
  return `${days} 天前`;
};

// Category labels are "中文（English）" — the overview only has room for
// the Chinese part.
const shortLabel = (label) => label.split("（")[0];

const AccuracyDelta = ({ current, previous }) => {
  if (current === null) return <span className="text-muted-foreground">—</span>;
  const delta = previous === null ? null : current - previous;
  return (
    <span className="tabular-nums">
      <span className="text-foreground font-semibold">{current}%</span>
      {delta !== null && delta !== 0 && (
        <span
          className={`ml-1 text-[11px] ${delta > 0 ? "text-emerald-400" : "text-rose-400"}`}
          title={`上週 ${previous}%`}
        >
          {delta > 0 ? "▲" : "▼"}
          {Math.abs(delta)}
        </span>
      )}
    </span>
  );
};

const CoachOverview = ({ rows, activeId, onOpen }) => (
  <div className="space-y-2">
    <p className="text-xs text-muted-foreground flex items-center gap-1.5">
      <Users className="h-3.5 w-3.5" />
      本週（最近 7 天）每位學生的狀況。點一下進入那位學生的分析。
    </p>
    {rows.map((row) => {
      const locked =
        Boolean(row.profile.pinHash) && row.profile.id !== activeId;
      return (
        <button
          key={row.profile.id}
          disabled={locked}
          onClick={() => onOpen(row.profile)}
          title={locked ? "這位學生有設 PIN，請用左上角切換" : undefined}
          className="w-full text-left rounded-lg border border-border bg-secondary/20 hover:bg-secondary/50 disabled:hover:bg-secondary/20 disabled:cursor-not-allowed px-3 py-2.5 transition-colors"
        >
          <div className="flex items-center gap-2">
            <ProfileAvatar profile={row.profile} />
            <span className="font-semibold text-sm text-foreground truncate">
              {row.profile.name}
            </span>
            {locked && <Lock className="h-3 w-3 text-muted-foreground" />}
            {row.profile.id === activeId && (
              <span className="text-[10px] text-primary">目前</span>
            )}
            <span className="ml-auto text-[11px] text-muted-foreground">
              最後下棋：{daysAgoLabel(row.lastPlayed)}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2 mt-2 text-xs">
            <div>
              <p className="text-[10px] text-muted-foreground">本週局數</p>
              <p className="font-semibold tabular-nums text-foreground">
                {row.gamesThisWeek}
                <span className="text-[10px] font-normal text-muted-foreground">
                  {" "}
                  / 共 {row.totalGames}
                </span>
              </p>
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">準確率</p>
              <AccuracyDelta
                current={row.accuracyThisWeek}
                previous={row.accuracyLastWeek}
              />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">每局失誤</p>
              <p className="font-semibold tabular-nums text-foreground">
                {row.errorsPerGame ?? "—"}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] text-muted-foreground">
                主要弱點（30 天）
              </p>
              <p
                className="truncate text-foreground"
                title={row.topCategory?.label}
              >
                {row.topCategory
                  ? `${shortLabel(row.topCategory.label)} ×${row.topCategory.count}`
                  : "—"}
              </p>
            </div>
          </div>
        </button>
      );
    })}
  </div>
);

// ── One row of the time-control comparison ──────────────────────────────
const TimeClassRow = ({ row }) => (
  <>
    <span className="text-foreground">
      {TIME_CLASS_LABELS[row.timeClass] ?? "其他"}
      <span className="text-muted-foreground"> · {row.games} 局</span>
    </span>
    <span className="text-right text-foreground">
      {row.accuracy !== null ? `${row.accuracy}%` : "—"}
    </span>
    <span className="text-right text-foreground">
      {row.errorsPerGame ?? "—"}
    </span>
    <span
      className="text-right text-foreground"
      title={
        row.timePressureErrors === null
          ? "這些棋局沒有時鐘資料"
          : `${row.clockedErrors} 個有時鐘資料的失誤中，${row.timePressureErrors} 個在時間不足時`
      }
    >
      {row.timePressureErrors === null
        ? "—"
        : `${Math.round((row.timePressureErrors / row.clockedErrors) * 100)}%`}
    </span>
  </>
);

// ── WeaknessDashboardDialog ───────────────────────────────────────────────
/**
 *
 */
export default function WeaknessDashboardDialog({
  open,
  onClose,
  onPracticeTheme,
  onManageProfiles,
}) {
  const { archivedGames, fetchArchivedGames } = useGameArchiveStore();
  const profile = useProfileStore((s) => s.activeProfile());
  const [rangeId, setRangeId] = useState("30");
  // null = all of this player's accounts combined.
  const [accountIndex, setAccountIndex] = useState(null);
  // "all" or one time class — blitz games are full of clock-driven mistakes
  // that would otherwise drown out the slower games' real weaknesses.
  const [timeClassId, setTimeClassId] = useState("all");

  useEffect(() => {
    if (!open) return;
    fetchArchivedGames();
  }, [open, fetchArchivedGames]);

  const accounts = useMemo(() => profile?.accounts ?? [], [profile]);
  // A switched profile may have fewer accounts than the selected index.
  const selectedIndex =
    accountIndex !== null && accountIndex < accounts.length
      ? accountIndex
      : null;

  // Without any tracked accounts, fall back to guessing the most frequent
  // name in the archive (the pre-profile behavior).
  const guessedName = useMemo(
    () => (accounts.length ? null : resolveTrackedUsername(archivedGames)),
    [accounts, archivedGames],
  );
  const username = useMemo(() => {
    if (guessedName) return [guessedName];
    const names = accountNames(profile, selectedIndex);
    return names.length ? names : null;
  }, [guessedName, profile, selectedIndex]);

  const gamesPerAccount = useMemo(
    () =>
      accounts.map(
        (a) => archivedGames.filter((g) => mySideForGame(g, a.username)).length,
      ),
    [accounts, archivedGames],
  );

  const sinceDays = RANGE_OPTIONS.find((r) => r.id === rangeId)?.sinceDays;

  // Per-time-class comparison (always over every time class, so the
  // contrast stays visible while one is selected below).
  const breakdown = useMemo(
    () =>
      username
        ? timeClassBreakdown(archivedGames, username, { sinceDays })
        : [],
    [archivedGames, username, sinceDays],
  );
  const timeClassesPresent = useMemo(
    () =>
      username
        ? timeClassBreakdown(archivedGames, username).map((b) => b.timeClass)
        : [],
    [archivedGames, username],
  );
  // A time class that disappeared (profile switch) falls back to "all".
  const activeTimeClass = timeClassesPresent.includes(timeClassId)
    ? timeClassId
    : "all";
  const scopedGames = useMemo(
    () => gamesInTimeClass(archivedGames, activeTimeClass),
    [archivedGames, activeTimeClass],
  );

  const categories = useMemo(
    () =>
      username
        ? aggregateMistakeCategories(scopedGames, username, { sinceDays })
        : [],
    [scopedGames, username, sinceDays],
  );

  const focus = useMemo(() => buildDailyFocus(categories), [categories]);

  // With several accounts, tag each recent game with the one that played it.
  const recentGames = useMemo(() => {
    if (!username) return [];
    const label = (gameId) => {
      if (accounts.length < 2) return null;
      const game = scopedGames.find((g) => g.id === gameId);
      const account = accounts.find((a) => mySideForGame(game, a.username));
      return account
        ? `${PLATFORMS[account.platform]?.label} · ${account.username}`
        : null;
    };
    return recentGamesForPlayer(scopedGames, username, 8).map((row) => ({
      ...row,
      account: label(row.id),
    }));
  }, [scopedGames, username, accounts]);

  const parentSummary = useMemo(
    () => (username ? buildParentWeeklySummary(scopedGames, username) : []),
    [scopedGames, username],
  );

  const maxCount = categories[0]?.count || 1;

  // ── Progress trend (last 8 weeks, independent of the range toggle) ──
  const trend = useMemo(
    () => (username ? weeklyTrend(scopedGames, username, { weeks: 8 }) : []),
    [scopedGames, username],
  );
  const accuracyValues = trend.map((w) => w.accuracy);
  const errorValues = trend.map((w) => w.errorsPerGame);
  const knownAccuracies = accuracyValues.filter((v) => v !== null);
  // Zoom the accuracy axis to the data so week-to-week changes are visible.
  const accuracyFloor = knownAccuracies.length
    ? Math.max(
        0,
        Math.min(70, Math.floor((Math.min(...knownAccuracies) - 5) / 10) * 10),
      )
    : 0;
  const errorCeiling = Math.max(
    2,
    Math.ceil(Math.max(0, ...errorValues.filter((v) => v !== null))),
  );

  // ── Coach overview: every profile at a glance ──
  const profiles = useProfileStore((s) => s.profiles);
  const allArchivedGames = useGameArchiveStore((s) => s.allArchivedGames);
  const switchProfile = useProfileStore((s) => s.switchProfile);
  const [view, setView] = useState("student"); // student | overview
  const overviewRows = useMemo(
    () =>
      profiles.map((p) => {
        const games = allArchivedGames.filter((g) => ownsRecord(g, p));
        const names = accountNames(p);
        const fallback = names.length ? null : resolveTrackedUsername(games);
        const tracked = names.length ? names : fallback ? [fallback] : [];
        return {
          profile: p,
          totalGames: games.length,
          ...studentSummary(games, tracked),
        };
      }),
    [profiles, allArchivedGames],
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-2xl bg-card border border-border rounded-xl shadow-2xl flex flex-col max-h-[85vh]">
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
          {profiles.length > 1 && (
            <div className="flex gap-1 p-1 bg-secondary rounded-md">
              {[
                ["student", `這位學生：${profile?.name ?? ""}`],
                ["overview", `全部學生（${profiles.length}）`],
              ].map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setView(id)}
                  className={`flex-1 py-1.5 rounded text-xs font-semibold transition-colors ${
                    view === id
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {view === "overview" && profiles.length > 1 ? (
            <CoachOverview
              rows={overviewRows}
              activeId={profile?.id}
              onOpen={(p) => {
                switchProfile(p.id);
                setView("student");
              }}
            />
          ) : !username ? (
            <div className="text-center py-10 text-sm text-muted-foreground">
              還沒有足夠的棋局資料。
              <br />
              先匯入幾盤棋（Game Archive）再回來看看。
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  追蹤對象：
                  <span className="text-foreground font-medium">
                    {profile?.name}
                  </span>
                  {guessedName && (
                    <>
                      {"（自動猜測為 "}
                      <span className="text-foreground">{guessedName}</span>）
                    </>
                  )}
                </p>
                {guessedName ? (
                  <button
                    onClick={onManageProfiles}
                    className="text-[11px] text-primary underline underline-offset-2"
                  >
                    在個人檔案加入 Chess.com / Lichess 帳號，統計會更準確 →
                  </button>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    <AccountChip
                      active={selectedIndex === null}
                      onClick={() => setAccountIndex(null)}
                    >
                      全部帳號
                      <span className="opacity-70">
                        {gamesPerAccount.reduce((s, n) => s + n, 0)} 局
                      </span>
                    </AccountChip>
                    {accounts.map((a, index) => (
                      <AccountChip
                        key={`${a.platform}-${a.username}`}
                        active={selectedIndex === index}
                        onClick={() => setAccountIndex(index)}
                      >
                        <span className="opacity-70">
                          {PLATFORMS[a.platform]?.label}
                        </span>
                        {a.username}
                        <span className="opacity-70">
                          {gamesPerAccount[index]} 局
                        </span>
                      </AccountChip>
                    ))}
                  </div>
                )}
              </div>

              {/* Time-control filter — everything below follows it */}
              {timeClassesPresent.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-muted-foreground mr-0.5">
                    時制
                  </span>
                  <AccountChip
                    active={activeTimeClass === "all"}
                    onClick={() => setTimeClassId("all")}
                  >
                    全部
                  </AccountChip>
                  {timeClassesPresent.map((tc) => (
                    <AccountChip
                      key={tc}
                      active={activeTimeClass === tc}
                      onClick={() => setTimeClassId(tc)}
                    >
                      {TIME_CLASS_LABELS[tc] ?? "其他"}
                    </AccountChip>
                  ))}
                </div>
              )}

              {/* Progress trend */}
              <section className="rounded-lg border border-border bg-secondary/10 p-3 space-y-3">
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  進步趨勢 · 最近 8 週
                </h3>
                <TrendChart
                  title="平均準確率"
                  weeks={trend}
                  values={accuracyValues}
                  domain={[accuracyFloor, 100]}
                  format={(v) => `${Math.round(v)}%`}
                />
                <TrendChart
                  title="每局失誤（失誤 + 大失誤）"
                  kind="bar"
                  weeks={trend}
                  values={errorValues}
                  domain={[0, errorCeiling]}
                  format={(v) => (Number.isInteger(v) ? `${v}` : v.toFixed(1))}
                  hint="越低越好"
                />
              </section>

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

              {/* Time-control comparison */}
              {breakdown.length > 1 && (
                <section className="rounded-lg border border-border bg-secondary/10 p-3 space-y-2">
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    不同時制比較
                  </h3>
                  <div className="grid grid-cols-[auto_1fr_1fr_1fr] gap-x-3 gap-y-1 text-xs tabular-nums">
                    <span className="text-muted-foreground">時制</span>
                    <span className="text-muted-foreground text-right">
                      準確率
                    </span>
                    <span className="text-muted-foreground text-right">
                      每局失誤
                    </span>
                    <span className="text-muted-foreground text-right">
                      時間不足時
                    </span>
                    {breakdown.map((b) => (
                      <TimeClassRow key={b.timeClass} row={b} />
                    ))}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    「時間不足時」＝剩不到 10% 基本時間（至少 30 秒）時犯的失誤。快棋的失誤很多是時間造成的，找真正的弱點以快速／慢棋為主。
                  </p>
                </section>
              )}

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
                  {lichessTrainingUrl(focus.categoryId) && (
                    <Button
                      size="sm"
                      variant="secondary"
                      asChild
                      className="gap-1.5 ml-2"
                    >
                      <a
                        href={lichessTrainingUrl(focus.categoryId)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        到 Lichess 練這個主題 ↗
                      </a>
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
                        id={c.id}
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
