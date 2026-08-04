import { X, Swords, RefreshCw, Trash2, Play } from "lucide-react";
import { useState, useEffect, useCallback, useMemo } from "react";

import { Button } from "@/components/ui/button";
import { toQuiz } from "@/lib/tactics-notebook";
import useTacticsNotebookStore from "@/store/use-tactics-notebook-store";

const THEME_LABELS = {
  fork: "⚔️ 抓叉 Fork",
  pin: "📌 牽制 Pin",
  skewer: "🗡️ 串子 Skewer",
  hanging: "🪝 白吃 Hanging",
  checkmate: "♟ 將殺 Mate",
};

const THEME_ORDER = ["fork", "pin", "skewer", "hanging", "checkmate"];

// ── Single tactic card row ───────────────────────────────────────────────────
const TacticCardRow = ({ card, onPractice, onDelete }) => (
  <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-secondary/40 hover:bg-secondary/70 border border-border/50 transition-colors group">
    <div className="flex-1 min-w-0">
      <div className="text-sm font-medium text-foreground truncate">
        {card.gameLabel} · #{card.moveNum}
      </div>
      <div className="text-xs text-muted-foreground mt-0.5 truncate">
        {card.categoryLabel}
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
export default function TacticsNotebookDialog({ open, onClose, onPractice }) {
  const {
    tacticCards,
    fetchTacticCards,
    rebuildFromArchive,
    removeTacticCard,
  } = useTacticsNotebookStore();
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildMessage, setRebuildMessage] = useState("");
  const [activeTheme, setActiveTheme] = useState(null);

  useEffect(() => {
    if (!open) return;
    fetchTacticCards();
  }, [open, fetchTacticCards]);

  const countsByTheme = useMemo(() => {
    const counts = {};
    for (const card of tacticCards) {
      counts[card.puzzleTheme] = (counts[card.puzzleTheme] || 0) + 1;
    }
    return counts;
  }, [tacticCards]);

  const filteredCards = useMemo(
    () =>
      activeTheme
        ? tacticCards.filter((c) => c.puzzleTheme === activeTheme)
        : tacticCards,
    [tacticCards, activeTheme],
  );

  const handleRebuild = useCallback(async () => {
    setRebuilding(true);
    setRebuildMessage("");
    try {
      const count = await rebuildFromArchive();
      setRebuildMessage(`已擷取 ${count} 道戰術題。`);
    } finally {
      setRebuilding(false);
    }
  }, [rebuildFromArchive]);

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
            {rebuilding ? "擷取中…" : "重新擷取全部 Re-extract All"}
          </Button>
          {rebuildMessage && (
            <p className="text-[11px] text-primary -mt-2">{rebuildMessage}</p>
          )}

          {tacticCards.length === 0 ? (
            <div className="text-center py-8 text-sm text-muted-foreground">
              <Swords className="h-8 w-8 mx-auto mb-2 opacity-30" />
              尚無戰術題。
              <br />
              請先在 Game Archive 匯入棋局，再按上方「重新擷取全部」。
            </div>
          ) : (
            <>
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
                  全部 {tacticCards.length}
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

              <Button
                size="sm"
                onClick={handlePracticeAll}
                className="w-full gap-1.5"
              >
                <Play className="h-3.5 w-3.5" />
                練習全部 Practice All ({filteredCards.length})
              </Button>

              <div className="space-y-1.5">
                {filteredCards.map((card) => (
                  <TacticCardRow
                    key={card.id}
                    card={card}
                    onPractice={handlePracticeCard}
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
