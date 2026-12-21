import { Dumbbell, Info, Loader2, Sparkles, Target } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { downloadJson } from "@/lib/download";
import { PHASE_LABELS } from "@/lib/position-features";
import { accountNames } from "@/lib/profiles";
import { extractTacticCards, toQuiz } from "@/lib/tactics-notebook";
import { buildTournamentExport } from "@/lib/tournament-export";
import {
  baselineRowsFor,
  buildTournamentReport,
  PHASES,
} from "@/lib/tournament-report";
import { resolveTrackedUsername } from "@/lib/weakness-stats";
import useProfileStore from "@/store/use-profile-store";
import useTacticsNotebookStore from "@/store/use-tactics-notebook-store";

const RESULT_META = {
  win: { label: "勝", tone: "bg-emerald-500/15 text-emerald-400" },
  draw: { label: "和", tone: "bg-slate-400/15 text-slate-300" },
  loss: { label: "負", tone: "bg-rose-500/15 text-rose-400" },
};

const moveLabel = ({ moveNum, side, san }) =>
  `${moveNum}${side === "b" ? "..." : "."} ${san}`;

const signed = (value) =>
  value === null || value === undefined
    ? "—"
    : `${value > 0 ? "+" : ""}${value}`;

const orDash = (value, suffix = "") =>
  value === null || value === undefined ? "—" : `${value}${suffix}`;

const Section = ({ title, children }) => (
  <section className="rounded-lg border border-border bg-secondary/10 p-3 space-y-2">
    <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
      {title}
    </h4>
    {children}
  </section>
);

// "This event vs usual" cell pair, the event's value toned against the usual.
const Compare = ({ value, usual, suffix = "", lowerIsBetter = true }) => {
  const worse =
    value !== null &&
    usual !== null &&
    usual !== undefined &&
    (lowerIsBetter ? value > usual * 1.3 + 0.5 : value < usual - 5);
  return (
    <>
      <span
        className={`text-right tabular-nums ${worse ? "text-rose-400 font-semibold" : ""}`}
      >
        {orDash(value, suffix)}
      </span>
      <span className="text-right tabular-nums text-muted-foreground">
        {orDash(usual, suffix)}
      </span>
    </>
  );
};

const EvidenceChip = ({ item, onView }) => (
  <button
    type="button"
    onClick={() => onView(item.game)}
    className="text-[11px] px-2 py-0.5 rounded-full border border-border hover:border-primary hover:text-primary transition-colors"
    title="打開這局棋"
  >
    第 {item.round} 輪{item.san && ` · ${moveLabel(item)}`}
    {item.detail && ` · ${item.detail}`}
  </button>
);

/**
 * Where an event's points went: findings ranked by cost, each pointing at
 * its games, then phase-by-phase numbers against the player's usual games
 * of the same time class, and the decisive move of every round.
 * @param {object} props
 * @param {object} props.tournament buildTournament output
 * @param {object[]} props.rows every summarizeArchivedGame row (for the usual games)
 * @param {(game: object) => void} props.onView open a game
 * @param {(quizzes: object[]) => void} [props.onPractice] practice puzzles
 */
export default function TournamentReportView({
  tournament,
  rows,
  onView,
  onPractice,
}) {
  const report = useMemo(
    () => buildTournamentReport(tournament, baselineRowsFor(rows, tournament)),
    [tournament, rows],
  );
  const profile = useProfileStore((s) => s.activeProfile());
  const [preparing, setPreparing] = useState(false);
  const [notice, setNotice] = useState("");

  const eventGames = useMemo(
    () => tournament.rounds.flatMap((r) => r.games.map((row) => row.game)),
    [tournament],
  );
  // Same "who am I" rule as the Tactics Notebook.
  const cardCount = useMemo(() => {
    const names = accountNames(profile);
    const usernames = names.length
      ? names
      : [resolveTrackedUsername(rows.map((r) => r.game))].filter(Boolean);
    return eventGames.flatMap((game) => extractTacticCards(game, usernames))
      .length;
  }, [eventGames, profile, rows]);

  const handleExport = () => {
    const data = buildTournamentExport(tournament, report, { profile });
    downloadJson(JSON.stringify(data, null, 2), "chess-tournament-analysis");
    setNotice(
      `已匯出「${tournament.name}」：${data.games.length} 局棋譜、${data.criticalMoments.length} 個關鍵局面。把檔案交給 AI，它會照檔案裡的提問來檢討。`,
    );
  };

  // The event's mistakes as Tactics Notebook cards (rebuilt first, so new
  // games count), practiced like the Notebook's own sets — the results
  // advance each card's review schedule.
  const handlePractice = async () => {
    setPreparing(true);
    try {
      await useTacticsNotebookStore.getState().rebuildFromArchive();
      const ids = new Set(eventGames.map((g) => g.id));
      const cards = useTacticsNotebookStore
        .getState()
        .tacticCards.filter((c) => ids.has(c.gameId));
      if (cards.length === 0) {
        setNotice("這場比賽沒有可以做成題目的錯著。");
        return;
      }
      onPractice?.(cards.map(toQuiz));
    } finally {
      setPreparing(false);
    }
  };

  if (report.analyzedGames === 0) {
    return (
      <p className="text-xs text-muted-foreground py-6 text-center">
        這場比賽還沒有分析過的棋譜。至少要有一局棋譜，才能做報告；只填結果的局只會算進得分。
      </p>
    );
  }

  const { baseline } = report;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {onPractice && (
          <Button
            size="sm"
            className="h-8 text-xs gap-1.5"
            disabled={preparing || cardCount === 0}
            onClick={handlePractice}
            title="這場比賽的錯著做成題目（Tactics Notebook 的卡片，練習結果會算進複習排程）"
          >
            {preparing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Dumbbell className="h-3.5 w-3.5" />
            )}
            練習這場的錯題（{cardCount}）
          </Button>
        )}
        <Button
          size="sm"
          variant="secondary"
          className="h-8 text-xs gap-1.5"
          onClick={handleExport}
          title="下載這場比賽的資料和檢討提問，交給 ChatGPT、Claude 等 AI 分析"
        >
          <Sparkles className="h-3.5 w-3.5" />
          匯出給 AI 檢討
        </Button>
      </div>
      {notice && <p className="text-[11px] text-primary">{notice}</p>}
      {report.thin && (
        <p className="flex gap-1.5 text-[11px] text-muted-foreground">
          <Info className="h-3.5 w-3.5 shrink-0 mt-px" />
          只有 {report.analyzedGames}{" "}
          局有棋譜，以下結論僅供參考，請以每一局的實際內容為準。
        </p>
      )}

      <Section title="這場比賽的重點">
        {report.findings.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            沒有找到明顯的問題：沒有從勝勢丟分，也沒有重複出現的錯誤。
          </p>
        ) : (
          <ol className="space-y-2.5">
            {report.findings.map((finding, index) => (
              <li key={finding.id} className="space-y-1">
                <p className="text-sm font-semibold">
                  {index + 1}. {finding.title}
                </p>
                <p className="text-xs text-muted-foreground">
                  {finding.detail}
                </p>
                {finding.evidence.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {finding.evidence.map((item, itemIndex) => (
                      <EvidenceChip
                        key={`${item.round}-${item.san ?? itemIndex}`}
                        item={item}
                        onView={onView}
                      />
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section
        title={
          baseline
            ? `分階段：這次 vs 平常（同節奏最近 ${baseline.games} 局）`
            : "分階段"
        }
      >
        <div className="grid grid-cols-[auto_1fr_1fr_1fr_1fr] gap-x-3 gap-y-1 text-xs">
          <span />
          <span className="text-right text-muted-foreground col-span-2">
            每局損失勝率（這次／平常）
          </span>
          <span className="text-right text-muted-foreground col-span-2">
            每局嚴重失誤（這次／平常）
          </span>
          {PHASES.map((phase) => (
            <div key={phase} className="contents">
              <span>{PHASE_LABELS[phase].zh}</span>
              <Compare
                value={report.phases[phase].winLostPerGame}
                usual={baseline?.phases[phase].winLostPerGame ?? null}
                suffix="%"
              />
              <Compare
                value={report.phases[phase].costlyPerGame}
                usual={baseline?.phases[phase].costlyPerGame ?? null}
              />
            </div>
          ))}
        </div>
        {!baseline && (
          <p className="text-[11px] text-muted-foreground">
            同節奏的平常對局不到 5 局，先不做比較。
          </p>
        )}
      </Section>

      <div className="grid grid-cols-2 gap-3">
        <Section title="開局">
          <p className="text-xs">
            第 12 步平均評估{" "}
            <span className="font-semibold tabular-nums">
              {signed(report.opening.avgEval)}
            </span>
            {baseline && (
              <span className="text-muted-foreground">
                （平常 {signed(baseline.openingEval)}）
              </span>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            開局就落後 {report.opening.behind} 局，開局取得優勢{" "}
            {report.opening.ahead} 局
          </p>
        </Section>
        <Section title="優勢轉換">
          <p className="text-xs">
            取得勝勢 {report.conversion.reachedWinning} 局，贏下{" "}
            {report.conversion.converted} 局
            {baseline?.conversion.pct !== null &&
              baseline?.conversion.pct !== undefined && (
                <span className="text-muted-foreground">
                  （平常 {baseline.conversion.pct}%）
                </span>
              )}
          </p>
          <p className="text-xs text-muted-foreground">
            從勝勢丟了 {report.conversion.pointsDropped} 分，從劣勢救回{" "}
            {report.conversion.pointsSaved} 分
          </p>
        </Section>
      </div>

      {report.halves && (
        <Section title="體力：前半段 vs 後半段">
          <p className="text-xs">
            準確率 {orDash(report.halves.first.accuracy, "%")} →{" "}
            {orDash(report.halves.second.accuracy, "%")}；每局嚴重失誤{" "}
            {orDash(report.halves.first.costly)} →{" "}
            {orDash(report.halves.second.costly)}
          </p>
        </Section>
      )}

      <Section title="每一輪決定勝負的那一步">
        <div className="space-y-1.5">
          {report.games.map((g) => (
            <div key={g.id} className="flex items-start gap-2 text-xs">
              <span className="w-12 shrink-0 text-muted-foreground tabular-nums pt-0.5">
                第 {g.round} 輪
              </span>
              <span
                className={`w-6 shrink-0 text-center font-bold rounded py-0.5 ${RESULT_META[g.result].tone}`}
              >
                {RESULT_META[g.result].label}
              </span>
              <div className="flex-1 min-w-0">
                {g.decisive ? (
                  <>
                    <p>
                      <span className="font-semibold">
                        {moveLabel(g.decisive)}
                      </span>
                      {g.decisive.bestSan &&
                        g.decisive.bestSan !== g.decisive.san && (
                          <span className="text-muted-foreground">
                            （最佳 {g.decisive.bestSan}）
                          </span>
                        )}
                      <span className="text-muted-foreground">
                        {" · "}
                        {PHASE_LABELS[g.decisive.phase]?.zh} · 勝率 −
                        {g.decisive.winLost}%
                      </span>
                    </p>
                    {(g.decisive.tags.length > 0 || g.decisive.reason) && (
                      <p className="text-muted-foreground">
                        {[...g.decisive.tags, g.decisive.reason]
                          .filter(Boolean)
                          .join("；")}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-muted-foreground">
                    沒有嚴重失誤（單步勝率損失都不到 12%）
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onView(g.game)}
                className="shrink-0 flex items-center gap-1 text-primary hover:underline"
              >
                <Target className="h-3 w-3" />
                查看
              </button>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
