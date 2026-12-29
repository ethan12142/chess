import { X, Swords, RefreshCw, Trash2, Play, Target } from "lucide-react";
import { useState, useEffect, useCallback, useMemo } from "react";

import { Button } from "@/components/ui/button";
import { TIME_CLASS_LABELS } from "@/lib/archive-view";
import {
  gamesFromCards,
  inGameOrder,
  isDue,
  toQuiz,
} from "@/lib/tactics-notebook";
import useTacticsNotebookStore from "@/store/use-tactics-notebook-store";

const THEME_LABELS = {
  fork: "⚔️ 抓叉 Fork",
  pin: "📌 牽制 Pin",
  skewer: "🗡️ 串子 Skewer",
  hanging: "🪝 白吃 Hanging",
  checkmate: "♟ 將殺 Mate",
  coached: "🎯 陪練其他 Coached",
};

const THEME_ORDER = [
  "fork",
  "pin",
  "skewer",
  "hanging",
  "checkmate",
  "coached",
];

const VERDICT_TEXT = {
  inaccuracy: "不精確",
  mistake: "失誤",
  blunder: "大失誤",
};

// Where a coached-play card came from: the verdict, a take-back, a revealed
// answer — and what the player was thinking at the time.
const CoachedChips = ({ coached }) => (
  <>
    <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30">
      陪練{coached.verdict ? ` · ${VERDICT_TEXT[coached.verdict]}` : ""}
    </span>
    {coached.retried && (
      <span
        className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-secondary text-muted-foreground border border-border"
        title="這步當時悔棋重下了，不在棋譜主線上"
      >
        悔棋前
      </span>
    )}
    {coached.answerRevealed && (
      <span
        className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30"
        title="當時看了答案才下"
      >
        看答案
      </span>
    )}
  </>
);

// ── Single tactic card row ───────────────────────────────────────────────────
const TacticCardRow = ({ card, onPractice, onSpar, onDelete }) => (
  <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-secondary/40 hover:bg-secondary/70 border border-border/50 transition-colors group">
    <div className="flex-1 min-w-0">
      <div className="text-sm font-medium text-foreground min-w-0 flex items-center gap-1.5">
        <span className="shrink-0 text-primary">#{card.moveNum}</span>
        <span className="truncate" title={card.gameLabel}>
          {card.gameLabel}
        </span>
        {isDue(card) && (
          <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-orange-500/15 text-orange-400 border border-orange-500/30">
            {(card.reviewCount ?? 0) > 0 ? "複習 Due" : "新 New"}
          </span>
        )}
      </div>
      <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1.5 min-w-0">
        {card.coached && <CoachedChips coached={card.coached} />}
        <span
          className="truncate"
          title={
            card.coached?.thoughts
              ? `當時的想法：「${card.coached.thoughts}」`
              : undefined
          }
        >
          {card.categoryLabel}
        </span>
        {card.timeClass && (
          <span className="shrink-0">
            · {TIME_CLASS_LABELS[card.timeClass]}
            {card.timeControl && ` ${card.timeControl}`}
          </span>
        )}
        {card.timePressure && (
          <span
            className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/30"
            title="這步是在時間不足時下的"
          >
            ⏱ 時間不足
          </span>
        )}
      </div>
    </div>
    <div className="flex items-center gap-1 shrink-0">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onPractice(card)}
        className="h-7 px-2 text-xs gap-1 text-primary hover:text-primary"
      >
        <Play className="h-3.5 w-3.5" />
        練習
      </Button>
      {onSpar && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onSpar(card)}
          title="從這盤棋失誤前兩步開始，和 Stockfish 下下去"
          className="h-7 px-2 text-xs gap-1 text-primary hover:text-primary"
        >
          <Target className="h-3.5 w-3.5" />
          陪練
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onDelete(card.id)}
        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
    </div>
  </div>
);

// ── TacticsNotebookDialog ────────────────────────────────────────────────────
/**
 *
 */
export default function TacticsNotebookDialog({
  open,
  onClose,
  onPractice,
  onSpar,
}) {
  const {
    tacticCards,
    fetchTacticCards,
    rebuildFromArchive,
    removeTacticCard,
  } = useTacticsNotebookStore();
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildMessage, setRebuildMessage] = useState("");
  const [activeTheme, setActiveTheme] = useState(null);
  const [activeTimeClass, setActiveTimeClass] = useState(null);
  const [hideTimePressure, setHideTimePressure] = useState(false);
  const [selectedGameId, setSelectedGameId] = useState("");

  // Re-extract on every open: it only re-reads stored analysis (no engine),
  // keeps practice progress, and guarantees the notebook matches the
  // archive and the player's current accounts.
  const handleRebuild = useCallback(async () => {
    setRebuilding(true);
    try {
      const { count, games, unmatchedGames, guessed } =
        await rebuildFromArchive();
      const parts = [`從 ${games} 盤棋整理出 ${count} 道你自己的失誤題`];
      if (guessed) parts.push(`目前把 ${guessed} 當作你的帳號`);
      if (unmatchedGames > 0) {
        parts.push(
          `${unmatchedGames} 盤棋找不到你的帳號，已略過（可在「管理使用者與帳號」加入帳號）`,
        );
      }
      setRebuildMessage(`${parts.join("；")}。`);
    } finally {
      setRebuilding(false);
    }
  }, [rebuildFromArchive]);

  useEffect(() => {
    if (!open) return;
    fetchTacticCards();
    handleRebuild();
  }, [open, fetchTacticCards, handleRebuild]);

  const games = useMemo(() => gamesFromCards(tacticCards), [tacticCards]);
  // Falls back to every game once the picked one has no cards left (deleted,
  // or another profile's).
  const activeGameId = games.some((g) => g.id === selectedGameId)
    ? selectedGameId
    : "";

  // The game narrows everything below it: chips, counts and both practice
  // buttons.
  const gameCards = useMemo(
    () =>
      activeGameId
        ? inGameOrder(tacticCards.filter((c) => c.gameId === activeGameId))
        : tacticCards,
    [tacticCards, activeGameId],
  );

  // The other filters start over with each game, so one left on from before
  // can't make the new game look empty.
  const handleSelectGame = useCallback((id) => {
    setSelectedGameId(id);
    setActiveTheme(null);
    setActiveTimeClass(null);
    setHideTimePressure(false);
  }, []);

  const timeClassCounts = useMemo(() => {
    const counts = {};
    for (const card of gameCards) {
      if (card.timeClass) {
        counts[card.timeClass] = (counts[card.timeClass] || 0) + 1;
      }
    }
    return counts;
  }, [gameCards]);
  const pressureCount = useMemo(
    () => gameCards.filter((c) => c.timePressure).length,
    [gameCards],
  );

  // Time filters narrow the pool first; the theme chips count within it.
  const timeScopedCards = useMemo(
    () =>
      gameCards.filter(
        (c) =>
          (!activeTimeClass || c.timeClass === activeTimeClass) &&
          (!hideTimePressure || !c.timePressure),
      ),
    [gameCards, activeTimeClass, hideTimePressure],
  );

  const countsByTheme = useMemo(() => {
    const counts = {};
    for (const card of timeScopedCards) {
      counts[card.puzzleTheme] = (counts[card.puzzleTheme] || 0) + 1;
    }
    return counts;
  }, [timeScopedCards]);

  const filteredCards = useMemo(
    () =>
      activeTheme
        ? timeScopedCards.filter((c) => c.puzzleTheme === activeTheme)
        : timeScopedCards,
    [timeScopedCards, activeTheme],
  );

  // Due cards surface first within each filter — that's what's most worth
  // the player's time right now, ahead of ones already fresh in memory.
  // A single game reads in move order instead, like replaying it.
  const sortedFilteredCards = useMemo(
    () =>
      activeGameId
        ? filteredCards
        : [...filteredCards].sort(
            (a, b) => (isDue(b) ? 1 : 0) - (isDue(a) ? 1 : 0),
          ),
    [filteredCards, activeGameId],
  );

  const dueCards = useMemo(
    () => gameCards.filter((c) => isDue(c)),
    [gameCards],
  );

  const handleDelete = useCallback(
    async (id) => {
      await removeTacticCard(id);
    },
    [removeTacticCard],
  );

  const handlePracticeCard = useCallback(
    (card) => onPractice([toQuiz(card)]),
    [onPractice],
  );

  const handlePracticeAll = useCallback(
    () => onPractice(filteredCards.map(toQuiz)),
    [onPractice, filteredCards],
  );

  const handlePracticeDue = useCallback(
    () => onPractice(dueCards.map(toQuiz)),
    [onPractice, dueCards],
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-md bg-card border border-border rounded-xl shadow-2xl flex flex-col max-h-[80vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
          <div className="flex items-center gap-2">
            <Swords className="h-4 w-4 text-primary" />
            <span className="font-semibold text-sm">
              Tactics Notebook 戰術題本
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleRebuild}
            disabled={rebuilding}
            className="w-full gap-1.5"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${rebuilding ? "animate-spin" : ""}`}
            />
            {rebuilding ? "整理中…" : "重新整理 Refresh"}
          </Button>
          {rebuildMessage && (
            <p className="text-[11px] text-primary -mt-2">{rebuildMessage}</p>
          )}

          {tacticCards.length === 0 ? (
            <div className="text-center py-8 text-sm text-muted-foreground">
              <Swords className="h-8 w-8 mx-auto mb-2 opacity-30" />
              尚無戰術題。
              <br />在 Game Archive
              匯入你的棋局，並在「管理使用者與帳號」加入你的帳號，這裡就會自動出現你自己的失誤題。
            </div>
          ) : (
            <>
              {games.length > 1 && (
                <select
                  aria-label="選擇棋局"
                  value={activeGameId}
                  onChange={(e) => handleSelectGame(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
                >
                  <option value="">所有棋局（{games.length} 盤）</option>
                  {games.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}（{g.count} 題）
                    </option>
                  ))}
                </select>
              )}

              {/* Time-control filter: blitz mistakes are often just the
                  clock, so let them be separated from slower games. */}
              {(Object.keys(timeClassCounts).length > 1 ||
                pressureCount > 0) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {Object.keys(timeClassCounts).length > 1 && (
                    <>
                      <button
                        onClick={() => setActiveTimeClass(null)}
                        className={`px-2 py-1 rounded text-[11px] border transition-colors ${
                          activeTimeClass === null
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-secondary hover:bg-secondary/70 text-foreground border-border"
                        }`}
                      >
                        所有時制
                      </button>
                      {Object.keys(TIME_CLASS_LABELS)
                        .filter((tc) => timeClassCounts[tc])
                        .map((tc) => (
                          <button
                            key={tc}
                            onClick={() =>
                              setActiveTimeClass((current) =>
                                current === tc ? null : tc,
                              )
                            }
                            className={`px-2 py-1 rounded text-[11px] border transition-colors ${
                              activeTimeClass === tc
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-secondary hover:bg-secondary/70 text-foreground border-border"
                            }`}
                          >
                            {TIME_CLASS_LABELS[tc]} {timeClassCounts[tc]}
                          </button>
                        ))}
                    </>
                  )}
                  {pressureCount > 0 && (
                    <button
                      onClick={() => setHideTimePressure((v) => !v)}
                      className={`px-2 py-1 rounded text-[11px] border transition-colors ${
                        hideTimePressure
                          ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                          : "bg-secondary hover:bg-secondary/70 text-foreground border-border"
                      }`}
                      title="時間不足時的失誤多半是趕時間，不一定是看不懂局面"
                    >
                      {hideTimePressure ? "✓ " : ""}隱藏時間不足 {pressureCount}
                    </button>
                  )}
                </div>
              )}

              {/* Theme filter chips */}
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => setActiveTheme(null)}
                  className={`px-2 py-1 rounded text-[11px] border transition-colors ${
                    activeTheme === null
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-secondary hover:bg-secondary/70 text-foreground border-border"
                  }`}
                >
                  全部 {timeScopedCards.length}
                </button>
                {THEME_ORDER.filter((theme) => countsByTheme[theme]).map(
                  (theme) => (
                    <button
                      key={theme}
                      onClick={() =>
                        setActiveTheme((current) =>
                          current === theme ? null : theme,
                        )
                      }
                      className={`px-2 py-1 rounded text-[11px] border transition-colors ${
                        activeTheme === theme
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-secondary hover:bg-secondary/70 text-foreground border-border"
                      }`}
                    >
                      {THEME_LABELS[theme]} {countsByTheme[theme]}
                    </button>
                  ),
                )}
              </div>

              {dueCards.length > 0 && (
                <Button
                  size="sm"
                  onClick={handlePracticeDue}
                  className="w-full gap-1.5 bg-orange-500 hover:bg-orange-600 text-white"
                >
                  <Play className="h-3.5 w-3.5" />
                  複習到期題目 Practice Due ({dueCards.length})
                </Button>
              )}

              <Button
                size="sm"
                variant={dueCards.length > 0 ? "outline" : "default"}
                onClick={handlePracticeAll}
                className="w-full gap-1.5"
              >
                <Play className="h-3.5 w-3.5" />
                練習全部 Practice All ({filteredCards.length})
              </Button>

              <div className="space-y-1.5">
                {sortedFilteredCards.map((card) => (
                  <TacticCardRow
                    key={card.id}
                    card={card}
                    onPractice={handlePracticeCard}
                    onSpar={onSpar}
                    onDelete={handleDelete}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
