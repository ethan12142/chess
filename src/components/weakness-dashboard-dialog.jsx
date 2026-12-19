import {
  Loader2,
  Lock,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { ProfileAvatar } from "@/components/profile-switcher";
import TrendChart from "@/components/trend-chart";
import { Button } from "@/components/ui/button";
import { TIME_CLASS_LABELS } from "@/lib/archive-view";
import {
  diagnoseEndgame,
  MIN_ENDGAME_GAMES,
  CONTESTED_EVAL,
  ENDGAME_MAX_PIECES,
  QUICK_MOVE_SECONDS as ENDGAME_QUICK_SECONDS,
  WINNING_EVAL,
} from "@/lib/endgame-diagnosis";
import {
  diagnoseMiddlegame,
  MIDDLEGAME_RANGE,
  MIN_LOSING_MOVES,
  QUICK_MOVE_SECONDS,
  tagMiddlegameMoves,
  untaggedMiddlegameMoves,
} from "@/lib/middlegame-diagnosis";
import { accountNames, ownsRecord, PLATFORMS } from "@/lib/profiles";
import {
  aggregateMistakeCategories,
  buildDailyFocus,
  buildParentWeeklySummary,
  gamesInTimeClass,
  isCoachedGame,
  lichessTrainingUrl,
  mySideForGame,
  recentGamesForPlayer,
  resolveTrackedUsername,
  studentSummary,
  timeClassBreakdown,
  weeklyTrend,
  withCoachedGames,
} from "@/lib/weakness-stats";
import useGameArchiveStore from "@/store/use-game-archive-store";
import useProfileStore from "@/store/use-profile-store";

const INCLUDE_COACHED_KEY = "weakness.includeCoached";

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

// ── Middlegame diagnosis (moves 15–25) ──────────────────────────────────
const CAUSES = [
  {
    id: "tactical",
    label: "戰術類",
    hint: "漏看抓叉、讓子被吃、錯過得子",
    color: "bg-orange-400",
    advice:
      "主要是戰術問題：刷戰術題有效。先練下面最常出現的主題，Lichess 會依程度調整難度。",
  },
  {
    id: "timePressure",
    label: "時間不足",
    hint: "剩不到 10% 基本時間（至少 30 秒）",
    color: "bg-sky-400",
    advice:
      "主要是時間問題：多刷題幫助不大。開局下快一點、把時間留給中局，並在第 15 步左右檢查剩餘時間。",
  },
  {
    id: "positional",
    label: "局面判斷",
    hint: "沒有偵測到戰術：計畫或子力位置出問題",
    color: "bg-violet-400",
    advice:
      "主要是局面判斷問題：刷戰術題幫助有限。複盤時在評分開始下滑的那步停下來，想想「這裡的計畫是什麼」，再和引擎的建議比較。",
  },
];

const percent = (n, total) => (total ? Math.round((n / total) * 100) : 0);

// Moves tagged per tick: each takes ~60 ms, so the page stays responsive.
const TAG_BATCH = 2;

const MiddlegameDiagnosis = ({ games: archivedGames, username, sinceDays }) => {
  // Inaccuracies have no stored tactic tags; tag them in small batches
  // (cached for the session) instead of freezing the dialog while it opens.
  const pending = useMemo(
    () => untaggedMiddlegameMoves(archivedGames, username, { sinceDays }),
    [archivedGames, username, sinceDays],
  );
  const [progress, setProgress] = useState({ pending: null, done: 0 });

  useEffect(() => {
    if (pending.length === 0) return undefined;
    let index = 0;
    let timer;
    const step = () => {
      tagMiddlegameMoves(pending.slice(index, index + TAG_BATCH));
      index += TAG_BATCH;
      setProgress({ pending, done: Math.min(index, pending.length) });
      if (index < pending.length) timer = setTimeout(step, 0);
    };
    timer = setTimeout(step, 0);
    return () => clearTimeout(timer);
  }, [pending]);

  const ready =
    pending.length === 0 ||
    (progress.pending === pending && progress.done >= pending.length);
  const done = progress.pending === pending ? progress.done : 0;

  const diagnosis = useMemo(
    () =>
      ready ? diagnoseMiddlegame(archivedGames, username, { sinceDays }) : null,
    [ready, archivedGames, username, sinceDays],
  );

  if (!diagnosis) {
    return (
      <section className="rounded-lg border border-border bg-secondary/10 p-3 space-y-2">
        <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
          中局失誤診斷 · 第 {MIDDLEGAME_RANGE.from}–{MIDDLEGAME_RANGE.to} 步
        </h3>
        <p className="text-xs text-muted-foreground flex items-center gap-1.5">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          正在分析失分步的戰術（{done} / {pending.length}）…
          第一次比較久，之後會記住。
        </p>
        <div className="h-1.5 bg-white/5 rounded-full overflow-hidden">
          <div
            className="h-full rounded-full bg-primary transition-all"
            style={{ width: `${percent(done, pending.length)}%` }}
          />
        </div>
      </section>
    );
  }
  if (diagnosis.games === 0) return null;
  return <MiddlegameDiagnosisView diagnosis={diagnosis} />;
};

const MiddlegameDiagnosisView = ({ diagnosis }) => {
  const {
    games,
    losingMoves,
    causes,
    clockedLosingMoves,
    rushedLosingMoves,
    themes,
    phases,
    verdict,
  } = diagnosis;
  const verdictCause = CAUSES.find((c) => c.id === verdict);
  const calmClocked = clockedLosingMoves - causes.timePressure;
  const worstRate = Math.max(1, ...phases.map((p) => p.rate ?? 0));

  return (
    <section className="rounded-lg border border-border bg-secondary/10 p-3 space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
          中局失誤診斷 · 第 {MIDDLEGAME_RANGE.from}–{MIDDLEGAME_RANGE.to} 步
        </h3>
        <span className="text-[11px] text-muted-foreground">
          {games} 局 · {losingMoves} 步失分
        </span>
      </div>

      {/* Error rate by phase: is the middlegame really the weak spot? */}
      <div className="space-y-1">
        <p className="text-[11px] text-muted-foreground">
          各階段失分率（不精確以上的步數 ÷ 自己走的步數）
        </p>
        {phases.map((p) => (
          <div key={p.id} className="flex items-center gap-2 text-xs">
            <span
              className={`w-20 shrink-0 ${p.id === "middlegame" ? "text-foreground font-medium" : "text-muted-foreground"}`}
            >
              {p.label}
            </span>
            <div className="flex-1 h-1.5 bg-white/5 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full ${p.id === "middlegame" ? "bg-primary" : "bg-muted-foreground/50"}`}
                style={{ width: `${((p.rate ?? 0) / worstRate) * 100}%` }}
              />
            </div>
            <span className="w-24 text-right font-mono text-muted-foreground shrink-0">
              {p.rate === null ? "—" : `${p.rate}%`}
              <span className="text-[10px]"> / {p.moves} 步</span>
            </span>
          </div>
        ))}
      </div>

      {losingMoves < MIN_LOSING_MOVES ? (
        <p className="text-sm text-muted-foreground">
          這個區間第 {MIDDLEGAME_RANGE.from}–{MIDDLEGAME_RANGE.to} 步只有{" "}
          {losingMoves} 步失分，樣本太少。換成「全部」或多匯入幾盤再看。
        </p>
      ) : (
        <>
          {/* Cause split */}
          <div className="space-y-1.5">
            <div className="flex h-2.5 rounded-full overflow-hidden bg-white/5">
              {CAUSES.map((c) => (
                <div
                  key={c.id}
                  className={c.color}
                  style={{ width: `${percent(causes[c.id], losingMoves)}%` }}
                  title={`${c.label} ${causes[c.id]} 步`}
                />
              ))}
            </div>
            {CAUSES.map((c) => (
              <div key={c.id} className="flex items-center gap-2 text-xs">
                <span className={`h-2 w-2 rounded-full shrink-0 ${c.color}`} />
                <span className="text-foreground shrink-0">{c.label}</span>
                <span className="flex-1 truncate text-[11px] text-muted-foreground">
                  {c.hint}
                </span>
                <span className="font-mono text-foreground shrink-0">
                  {c.id === "timePressure" && clockedLosingMoves === 0
                    ? "—"
                    : `${percent(causes[c.id], losingMoves)}%`}
                </span>
                <span className="w-10 text-right font-mono text-muted-foreground shrink-0">
                  {causes[c.id]}
                </span>
              </div>
            ))}
          </div>

          {clockedLosingMoves === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              這些棋局沒有時鐘資料，無法判斷時間不足的部分。
            </p>
          ) : (
            calmClocked > 0 && (
              <p className="text-[11px] text-muted-foreground">
                時間還夠的失分步中，有 {rushedLosingMoves} 步（
                {percent(rushedLosingMoves, calmClocked)}%）是{" "}
                {QUICK_MOVE_SECONDS} 秒內就下的。
                {percent(rushedLosingMoves, calmClocked) >= 30 &&
                  "下之前先花幾秒檢查對方的威脅，可以省掉不少失誤。"}
              </p>
            )
          )}

          {verdictCause && (
            <p className="text-sm text-foreground rounded-md border border-primary/30 bg-primary/5 px-3 py-2">
              {verdictCause.advice}
            </p>
          )}

          {themes.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] text-muted-foreground">
                這一段最常出現的戰術主題
              </p>
              {themes.slice(0, 4).map((t) => (
                <CategoryRow
                  key={t.id}
                  id={t.id}
                  label={t.label}
                  count={t.count}
                  maxCount={themes[0].count}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
};

// ── Endgame diagnosis ───────────────────────────────────────────────────
const ENDGAME_VERDICTS = {
  insufficient: null,
  fine: "殘局目前不是主要的失分來源：結果大致符合進殘局時的評估。每週少量練習就好，主力時間留給中局。",
  technique:
    "殘局在失分，而且大多不是時間造成的：問題在技術。優先練下面失分最多的殘局類型，用「對引擎下完局面」的方式練，不要只解題。",
  time: "殘局失分多半發生在時間不足的時候：先調整時間分配，在進殘局前留下至少 25% 的時間，比多學理論更有效。",
};

const ENDGAME_TYPE_ADVICE = {
  pawn: "對王、關鍵格、外側通路兵；兌換進兵殘局前先算清楚",
  rook: "車在通路兵後方、主動車、同側 3 對 3／4 對 3、Vancura",
  minor: "好象對壞象、異色格象、馬對兵",
  rookMinor: "主動出王、簡化成可贏的單一類型殘局",
  queen: "長將防守、后掩護兵升變",
  other: "簡化方向：領先時換子，落後時保留子力",
};

const LEAD_PHASES = {
  before: { label: "進殘局前", color: "text-violet-400" },
  endgame: { label: "殘局中", color: "text-orange-400" },
  clock: { label: "超時", color: "text-sky-400" },
  stalemate: { label: "被逼和", color: "text-sky-400" },
  repetition: { label: "重複局面", color: "text-sky-400" },
  drift: { label: "逐步流失", color: "text-muted-foreground" },
};

const RESULT_LABELS = { win: "勝", draw: "和", loss: "負" };

const recordText = ({ win, draw, loss }) => `${win}勝 ${draw}和 ${loss}負`;

const formatEval = (pawns) =>
  `${pawns > 0 ? "+" : ""}${Math.round(pawns * 10) / 10}`;

const EndgameDiagnosis = ({ games, username, sinceDays }) => {
  const diagnosis = useMemo(
    () => diagnoseEndgame(games, username, { sinceDays }),
    [games, username, sinceDays],
  );
  if (diagnosis.games === 0) return null;
  return <EndgameDiagnosisView diagnosis={diagnosis} />;
};

const EndgameDiagnosisView = ({ diagnosis }) => {
  const {
    games,
    endgameGames,
    endgameSharePct,
    winningEntries,
    balancedEntries,
    losingEntries,
    rates,
    costly,
    byType,
    leadGames,
    leadsLost,
    verdict,
  } = diagnosis;
  const advice = ENDGAME_VERDICTS[verdict];
  const worstRate = Math.max(
    1,
    rates.before.rate ?? 0,
    rates.endgame.rate ?? 0,
  );
  const lostInEndgame = leadsLost.filter((l) => l.phase === "endgame").length;
  const calmCostly = costly.clocked - costly.pressure;

  return (
    <section className="rounded-lg border border-border bg-secondary/10 p-3 space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
          殘局診斷
        </h3>
        <span className="text-[11px] text-muted-foreground">
          {endgameGames} / {games} 局進入殘局（{endgameSharePct}%）
        </span>
      </div>
      <p className="text-[11px] text-muted-foreground">
        殘局＝盤面上雙方合計不超過 {ENDGAME_MAX_PIECES}{" "}
        個子（后、車、象、馬），例如車象對車馬、車對車。
      </p>

      {endgameGames < MIN_ENDGAME_GAMES ? (
        <p className="text-sm text-muted-foreground">
          只有 {endgameGames}{" "}
          局下到殘局，樣本太少。換成「全部」或多匯入幾盤再看。
        </p>
      ) : (
        <>
          {/* Result against the eval when the endgame began */}
          <div className="space-y-1">
            <p className="text-[11px] text-muted-foreground">
              進殘局時的評估 → 最後結果
            </p>
            {[
              {
                id: "winning",
                label: `領先 +${WINNING_EVAL} 以上`,
                entry: winningEntries,
                note:
                  winningEntries.games > 0 &&
                  `贏下 ${winningEntries.convertedPct}%，丟了 ${winningEntries.pointsDropped} 分`,
              },
              {
                id: "balanced",
                label: "均勢",
                entry: balancedEntries,
                note: null,
              },
              {
                id: "losing",
                label: `落後 −${WINNING_EVAL} 以上`,
                entry: losingEntries,
                note:
                  losingEntries.games > 0 && `守住 ${losingEntries.savedPct}%`,
              },
            ].map(({ id, label, entry, note }) => (
              <div key={id} className="flex items-center gap-2 text-xs">
                <span className="w-24 shrink-0 text-foreground">{label}</span>
                <span className="w-10 shrink-0 font-mono text-muted-foreground">
                  {entry.games} 局
                </span>
                <span className="flex-1 font-mono text-muted-foreground">
                  {entry.games > 0 ? recordText(entry.record) : "—"}
                </span>
                {note && (
                  <span className="shrink-0 text-[11px] text-foreground">
                    {note}
                  </span>
                )}
              </div>
            ))}
          </div>

          {/* Costly-move rate before vs in the endgame */}
          <div className="space-y-1">
            <p className="text-[11px] text-muted-foreground">
              代價步比率（勝率掉 12 點以上的步數 ÷ 自己走的步數，只算 ±
              {CONTESTED_EVAL} 以內、勝負未定的局面）
            </p>
            {[
              { id: "before", label: "第 11 步到殘局前", r: rates.before },
              { id: "endgame", label: "殘局", r: rates.endgame },
            ].map(({ id, label, r }) => (
              <div key={id} className="flex items-center gap-2 text-xs">
                <span
                  className={`w-28 shrink-0 ${id === "endgame" ? "text-foreground font-medium" : "text-muted-foreground"}`}
                >
                  {label}
                </span>
                <div className="flex-1 h-1.5 bg-white/5 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${id === "endgame" ? "bg-primary" : "bg-muted-foreground/50"}`}
                    style={{ width: `${((r.rate ?? 0) / worstRate) * 100}%` }}
                  />
                </div>
                <span className="w-24 text-right font-mono text-muted-foreground shrink-0">
                  {r.rate === null ? "—" : `${r.rate}%`}
                  <span className="text-[10px]"> / {r.moves} 步</span>
                </span>
              </div>
            ))}
            {costly.total > 0 &&
              (costly.clocked === 0 ? (
                <p className="text-[11px] text-muted-foreground">
                  這些棋局沒有時鐘資料，無法判斷殘局失分和時間的關係。
                </p>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  殘局 {costly.clocked} 步代價步中，{costly.pressure}{" "}
                  步在時間不足時下
                  {calmCostly > 0 &&
                    `；時間還夠的 ${calmCostly} 步裡，${costly.rushed} 步是 ${ENDGAME_QUICK_SECONDS} 秒內下的`}
                  。
                </p>
              ))}
          </div>

          {advice && (
            <p className="text-sm text-foreground rounded-md border border-primary/30 bg-primary/5 px-3 py-2">
              {advice}
              {verdict === "fine" &&
                costly.clocked >= 3 &&
                costly.pressure * 2 >= costly.clocked &&
                "不過殘局的代價步多半在時間不足時發生，進殘局前要留時間。"}
            </p>
          )}

          {/* By endgame type */}
          <div className="space-y-1">
            <p className="text-[11px] text-muted-foreground">
              依殘局類型（一局會依序經過幾種類型，每種都算一次）
            </p>
            {byType.map((t) => (
              <div key={t.id} className="text-xs">
                <div className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-foreground">
                    {t.label}
                  </span>
                  <span className="w-10 shrink-0 font-mono text-muted-foreground">
                    {t.games} 局
                  </span>
                  <span className="flex-1 font-mono text-muted-foreground">
                    {recordText(t.record)}
                  </span>
                  <span className="shrink-0 font-mono text-muted-foreground">
                    代價步 {t.costly}
                  </span>
                </div>
                {verdict === "technique" && t.costly > 0 && (
                  <p className="pl-[5.5rem] text-[11px] text-muted-foreground">
                    練：{ENDGAME_TYPE_ADVICE[t.id]}
                  </p>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {/* +2 leads that were not won */}
      {leadGames > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] text-muted-foreground">
            曾領先 +{WINNING_EVAL} 以上的 {leadGames} 局中，{leadsLost.length}{" "}
            局沒贏
            {leadsLost.length > 0 && `，其中 ${lostInEndgame} 局是在殘局丟掉的`}
          </p>
          {leadsLost.slice(0, 8).map((l) => {
            const phase = LEAD_PHASES[l.phase];
            return (
              <div
                key={l.gameId ?? `${l.date.getTime()}-${l.opponent}`}
                className="flex items-center gap-2 px-2 py-1 rounded-md bg-secondary/30 text-xs"
              >
                <span className="text-muted-foreground shrink-0">
                  {l.date.toLocaleDateString()}
                </span>
                <span className="flex-1 truncate text-foreground">
                  vs {l.opponent}（{l.side === "w" ? "白" : "黑"}）·{" "}
                  {RESULT_LABELS[l.result]}
                </span>
                <span className={`shrink-0 ${phase.color}`}>{phase.label}</span>
                <span className="w-32 text-right font-mono text-muted-foreground shrink-0">
                  {l.moveNum
                    ? `${l.moveNum}${l.side === "w" ? "." : "…"} ${l.san} ${formatEval(l.evalBefore)}→${formatEval(l.evalAfter)}`
                    : `最高 ${formatEval(l.peakEval)}`}
                  {l.pressure && " ⏱"}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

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
  const { archivedGames: profileGames, fetchArchivedGames } =
    useGameArchiveStore();
  const profile = useProfileStore((s) => s.activeProfile());
  // Coached-play (陪練) games — often against oneself — count only when
  // the player wants them to; remembered between visits.
  const [includeCoached, setIncludeCoached] = useState(
    () => localStorage.getItem(INCLUDE_COACHED_KEY) !== "false",
  );
  const toggleIncludeCoached = () => {
    const next = !includeCoached;
    localStorage.setItem(INCLUDE_COACHED_KEY, String(next));
    setIncludeCoached(next);
  };
  const coachedGameCount = useMemo(
    () => profileGames.filter(isCoachedGame).length,
    [profileGames],
  );
  const archivedGames = useMemo(
    () => withCoachedGames(profileGames, includeCoached),
    [profileGames, includeCoached],
  );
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

              {/* Coached-play filter — everything below follows it */}
              {coachedGameCount > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-muted-foreground mr-0.5">
                    陪練
                  </span>
                  <AccountChip
                    active={includeCoached}
                    onClick={toggleIncludeCoached}
                  >
                    {includeCoached ? "包含陪練" : "不含陪練"}
                    <span className="opacity-70">{coachedGameCount} 局</span>
                  </AccountChip>
                  <span className="text-[11px] text-muted-foreground">
                    {includeCoached
                      ? "陪練的錯著（含悔棋前的）會算進弱點分類；準確率和趨勢也會算進陪練對局"
                      : "只看實戰對局"}
                  </span>
                </div>
              )}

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
                    「時間不足時」＝剩不到 10% 基本時間（至少 30
                    秒）時犯的失誤。快棋的失誤很多是時間造成的，找真正的弱點以快速／慢棋為主。
                  </p>
                </section>
              )}

              <MiddlegameDiagnosis
                games={scopedGames}
                username={username}
                sinceDays={sinceDays}
              />

              <EndgameDiagnosis
                games={scopedGames}
                username={username}
                sinceDays={sinceDays}
              />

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
