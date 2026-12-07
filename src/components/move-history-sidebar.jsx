import {
  ArrowDownUp,
  ChevronLeft,
  BookOpen,
  SkipBack,
  SkipForward,
  ChevronRight,
  X,
  Copy,
  Check,
  BarChart2,
  Loader2,
  Timer,
} from "lucide-react";
import { useRef, useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatTime } from "@/hooks/use-chess-clock";

const qualityVariantMap = {
  excellent: "excellent",
  good: "good",
  inaccuracy: "inaccuracy",
  mistake: "mistake",
  blunder: "blunder",
};

/**
 * Renders the evaluation bar.
 * Accepts score as null | { cp: number|null, mate: number|null }
 */
const EvalBar = ({ score }) => {
  // Normalise: extract a numeric centipawn value and optional mate count
  let numericScore = null;
  let mateIn = null;

  if (score !== null && typeof score === "object") {
    if (score.mate !== null && score.mate !== undefined) {
      mateIn = score.mate;
      // Push bar to the winning edge
      numericScore = score.mate > 0 ? 5 : -5;
    } else if (score.cp !== null && score.cp !== undefined) {
      numericScore = score.cp / 100;
    }
  } else if (typeof score === "number") {
    // Backward-compat: plain number
    numericScore = score;
  }

  const clamped =
    numericScore === null ? 0 : Math.max(-5, Math.min(5, numericScore));
  const whitePercent = Math.round(50 + (clamped / 5) * 40);
  const label =
    mateIn !== null
      ? mateIn > 0
        ? `+M${Math.abs(mateIn)}`
        : `-M${Math.abs(mateIn)}`
      : numericScore === null
        ? "—"
        : Math.abs(numericScore) < 0.05
          ? "0.0" // avoid "-0.0" for tiny negative evals
          : numericScore > 0
            ? `+${numericScore.toFixed(1)}`
            : numericScore.toFixed(1);

  return (
    <div className="p-3 border-t border-border shrink-0">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          Evaluation
        </span>
        <span className="text-xs font-semibold tabular-nums text-foreground">
          {label}
        </span>
      </div>
      {/* Same look as Position Insights' mini bars: fixed zinc black/white
          plus a gray ring, so both halves stay visible in either theme. */}
      <div className="relative h-2 rounded-full overflow-hidden bg-zinc-900 ring-1 ring-zinc-500">
        <div
          className="absolute right-0 top-0 bottom-0 bg-zinc-50 transition-all duration-500 ease-out"
          style={{ width: `${whitePercent}%` }}
        />
        <div className="absolute left-1/2 top-0 bottom-0 w-px -translate-x-1/2 bg-zinc-500" />
      </div>
      <div className="flex justify-between mt-1">
        <span className="text-[10px] text-muted-foreground">Black</span>
        <span className="text-[10px] text-muted-foreground">Equal</span>
        <span className="text-[10px] text-muted-foreground">White</span>
      </div>
    </div>
  );
};

const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9 };

/**
 *
 */
const getCapturedPieces = (game) => {
  const start = {
    w: { p: 8, n: 2, b: 2, r: 2, q: 1 },
    b: { p: 8, n: 2, b: 2, r: 2, q: 1 },
  };
  const board = game.board();
  const current = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 },
  };
  for (const row of board) {
    for (const sq of row) {
      if (sq) current[sq.color][sq.type]++;
    }
  }
  const capturedPts = { w: 0, b: 0 };
  for (const color of ["w", "b"]) {
    for (const piece of ["q", "r", "b", "n", "p"]) {
      const diff = start[color][piece] - current[color][piece];
      capturedPts[color] += (PIECE_VALUES[piece] || 0) * Math.max(0, diff);
    }
  }
  return { capturedPts };
};

// Chess.com Game Review-style marks. Blunders and mistakes also tint the
// move's background so they stand out while scanning; inaccuracies only get
// the symbol to keep the list calm.
const ERROR_MARKS = {
  Blunder: {
    symbol: "??",
    label: "大失誤",
    text: "text-red-400",
    cell: "bg-red-500/20 text-red-200",
    chip: "bg-red-500/20 text-red-300",
  },
  Mistake: {
    symbol: "?",
    label: "失誤",
    text: "text-orange-400",
    cell: "bg-orange-500/20 text-orange-200",
    chip: "bg-orange-500/20 text-orange-300",
  },
  Inaccuracy: {
    symbol: "?!",
    label: "不精確",
    text: "text-yellow-400",
    cell: "",
    chip: "bg-yellow-500/15 text-yellow-300",
  },
};

/** One clickable move in the list, with its review mark if any. */
const MoveCell = ({ san, active, lastLive, quality, bold, onClick }) => {
  const mark = ERROR_MARKS[quality];
  let tone = bold ? "font-semibold text-foreground" : "text-foreground";
  if (active) tone = "bg-primary text-primary-foreground font-bold";
  else if (mark?.cell) tone = `${mark.cell} font-semibold`;
  else if (lastLive) tone = "font-bold text-primary";

  return (
    <span
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onClick();
      }}
      title={mark?.label}
      className={`inline-flex items-center gap-0.5 cursor-pointer rounded px-1 py-0.5 transition-colors hover:brightness-125 ${tone} ${active || mark?.cell ? "" : "hover:bg-secondary/60"}`}
    >
      {san}
      {mark && (
        <span
          className={`text-[10px] font-bold ${active ? "text-primary-foreground" : mark.text}`}
        >
          {mark.symbol}
        </span>
      )}
    </span>
  );
};

/**
 *
 */
const MoveHistorySidebar = ({
  moveHistory = [], // { san, fen, from, to }[]
  evalScore = null,
  onFlipBoard,
  onUndo,
  onCopyPgn,
  moveQuality,
  showEvalBar = true,
  showMoveFeedback = true,
  game,
  viewIndex, // null = live, -1 = start, 0..n-1 = historical
  onJumpToMove,
  onExitReview,
  onNavigateBack,
  onNavigateForward,
  isAnalyzing = false,
  analysisProgress = 0,
  gameReport = null,
  onViewReport,
  onAnalyzeGame,
  // Chess clock
  clockEnabled = false,
  timeWhite = null,
  timeBlack = null,
  currentTurn = "w",
  clockFlagged = null,
}) => {
  const { capturedPts } = useMemo(() => getCapturedPieces(game), [game]);
  const [pgnCopied, setPgnCopied] = useState(false);
  const copiedTimeoutReference = useRef(null);
  useEffect(() => () => clearTimeout(copiedTimeoutReference.current), []);
  const handleCopyClick = async () => {
    const ok = await onCopyPgn?.();
    if (!ok) return;
    setPgnCopied(true);
    clearTimeout(copiedTimeoutReference.current);
    copiedTimeoutReference.current = setTimeout(
      () => setPgnCopied(false),
      1500,
    );
  };
  // Post-game analysis needs at least 4 plies (see triggerPostGameAnalysis).
  const canAnalyze = Boolean(onAnalyzeGame) && moveHistory.length >= 4;
  const reportIsStale =
    Boolean(gameReport) && gameReport.moveSummary.length !== moveHistory.length;

  // Build pairs from { san }[] entries
  const pairs = [];
  for (let index = 0; index < moveHistory.length; index += 2) {
    pairs.push({
      number: Math.floor(index / 2) + 1,
      white: moveHistory[index]?.san ?? moveHistory[index],
      whiteIdx: index,
      black: moveHistory[index + 1]
        ? (moveHistory[index + 1]?.san ?? moveHistory[index + 1])
        : null,
      blackIdx: index + 1,
    });
  }

  const isReviewMode = viewIndex !== null;
  const endReference = useRef(null);
  const activeRowReference = useRef(null);

  // Move qualities from the post-game report, by ply. An entry only counts
  // while its SAN still matches the move at that index (the report goes
  // stale if more moves are played after analysis).
  const qualityAt = (index) => {
    const entry = gameReport?.moveSummary?.[index];
    const san = moveHistory[index]?.san ?? moveHistory[index];
    return entry && entry.san === san ? entry.quality : null;
  };
  const errorIndices = Object.fromEntries(
    Object.keys(ERROR_MARKS).map((quality) => [
      quality,
      moveHistory
        .map((_, index) => index)
        .filter((index) => qualityAt(index) === quality),
    ]),
  );
  // Jump to the next move of a given quality after the one on screen.
  const jumpToNext = (quality) => {
    const list = errorIndices[quality];
    if (!list.length) return;
    const current = viewIndex ?? -1;
    onJumpToMove(list.find((index) => index > current) ?? list[0]);
  };

  // Auto-scroll to bottom when new moves arrive (live mode)
  useEffect(() => {
    if (!isReviewMode) {
      endReference.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [moveHistory, isReviewMode]);

  // Scroll active (reviewed) move into view
  useEffect(() => {
    if (isReviewMode && activeRowReference.current) {
      activeRowReference.current.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }
  }, [viewIndex, isReviewMode]);

  const isMoveActive = (index) => {
    if (viewIndex === null) return false;
    return viewIndex === index;
  };

  const isLastLiveMove = (index) => {
    if (viewIndex !== null) return false;
    return index === moveHistory.length - 1;
  };

  return (
    <div className="flex flex-col h-full border-r border-border bg-card">
      {/* Controls: Flip + quality badge + Undo */}
      <div className="flex items-center gap-1 px-2 py-2 border-b border-border shrink-0">
        <Button
          variant="ghost"
          size="sm"
          onClick={onFlipBoard}
          title="Flip board"
          className="text-muted-foreground h-7 px-2 text-xs"
        >
          <ArrowDownUp className="h-3 w-3" />
          Flip
        </Button>

        {showMoveFeedback && moveQuality && !isReviewMode && (
          <Badge
            variant={qualityVariantMap[moveQuality.toLowerCase()] || "default"}
            className="text-[10px]"
          >
            {moveQuality}
          </Badge>
        )}

        <div className="flex-1" />

        <Button
          variant="ghost"
          size="sm"
          onClick={onUndo}
          disabled={moveHistory.length === 0 || isReviewMode}
          title="Undo last move"
          className="text-muted-foreground h-7 px-2 text-xs"
        >
          <ChevronLeft className="h-3 w-3" />
          Undo
        </Button>

        {moveHistory.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={handleCopyClick}
            title={pgnCopied ? "Copied!" : "Copy game as PGN"}
            className="text-muted-foreground h-7 px-2 text-xs"
          >
            {pgnCopied ? (
              <Check className="h-3 w-3 text-green-500" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
          </Button>
        )}
      </div>

      {/* Review mode nav bar */}
      {isReviewMode && (
        <div className="flex items-center gap-0.5 px-1.5 py-1.5 border-b border-border bg-primary/5 shrink-0">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onJumpToMove(-1)}
            title="Go to start"
            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
          >
            <SkipBack className="h-3 w-3" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={onNavigateBack}
            title="Previous move (←)"
            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="h-3 w-3" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={onNavigateForward}
            title="Next move (→)"
            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
          >
            <ChevronRight className="h-3 w-3" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onJumpToMove(moveHistory.length - 1)}
            title="Go to end"
            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
          >
            <SkipForward className="h-3 w-3" />
          </Button>
          <div className="flex-1" />
          <Button
            variant="ghost"
            size="sm"
            onClick={onExitReview}
            title="Return to live game (Esc)"
            className="h-6 px-2 text-[10px] text-primary hover:text-primary gap-1"
          >
            <X className="h-3 w-3" />
            Live
          </Button>
        </div>
      )}

      {/* Error summary — click to jump to the next one */}
      {Object.values(errorIndices).some((list) => list.length) && (
        <div className="flex items-center gap-1 px-2 py-1.5 border-b border-border shrink-0">
          {Object.entries(ERROR_MARKS).map(([quality, mark]) => {
            const count = errorIndices[quality].length;
            if (!count) return null;
            return (
              <button
                key={quality}
                onClick={() => jumpToNext(quality)}
                title={`${mark.label}：點擊跳到下一個`}
                className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors hover:brightness-125 ${mark.chip}`}
              >
                <span className="font-mono">{mark.symbol}</span>
                {count}
              </button>
            );
          })}
        </div>
      )}

      {/* Move list */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {pairs.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center text-muted-foreground p-4">
            <BookOpen className="h-8 w-8 mb-2 opacity-20" />
            <p className="text-xs">No moves yet</p>
            <p className="text-[10px] mt-1 opacity-60">
              Make a move to see history
            </p>
          </div>
        ) : (
          <table className="w-full text-xs font-mono border-collapse">
            <thead>
              <tr className="text-muted-foreground border-b border-border sticky top-0 bg-card">
                <th className="text-left px-2 py-1.5 w-7">#</th>
                <th className="text-left px-2 py-1.5">
                  White {capturedPts.b > 0 ? `+${capturedPts.b}` : ""}
                </th>
                <th className="text-left px-2 py-1.5">
                  Black {capturedPts.w > 0 ? `+${capturedPts.w}` : ""}
                </th>
              </tr>
            </thead>
            <tbody>
              {pairs.map((pair) => {
                const rowReference =
                  isMoveActive(pair.whiteIdx) || isMoveActive(pair.blackIdx)
                    ? activeRowReference
                    : null;
                return (
                  <tr
                    key={pair.number}
                    ref={rowReference}
                    className="border-b border-border/30 transition-colors"
                  >
                    <td className="px-2 py-1 text-muted-foreground">
                      {pair.number}.
                    </td>
                    <td className="px-1 py-0.5">
                      <MoveCell
                        san={pair.white}
                        active={isMoveActive(pair.whiteIdx)}
                        lastLive={isLastLiveMove(pair.whiteIdx)}
                        quality={qualityAt(pair.whiteIdx)}
                        bold
                        onClick={() => onJumpToMove(pair.whiteIdx)}
                      />
                    </td>
                    <td className="px-1 py-0.5">
                      {pair.black ? (
                        <MoveCell
                          san={pair.black}
                          active={isMoveActive(pair.blackIdx)}
                          lastLive={isLastLiveMove(pair.blackIdx)}
                          quality={qualityAt(pair.blackIdx)}
                          onClick={() => onJumpToMove(pair.blackIdx)}
                        />
                      ) : (
                        <span className="px-1 text-muted-foreground/40">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div ref={endReference} />
      </div>

      {/* Post-game analysis status. Analysis only auto-runs on checkmate or
          draw, so resigned/unfinished games need the manual button. */}
      {(isAnalyzing || gameReport || canAnalyze) && (
        <div className="shrink-0 border-t border-border px-2 py-2">
          {isAnalyzing ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin text-primary" />
              <span>Analyzing game…</span>
              <span className="ml-auto tabular-nums">{analysisProgress}%</span>
            </div>
          ) : (
            <div className="space-y-1">
              {gameReport && (
                <button
                  onClick={onViewReport}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md bg-primary/10 hover:bg-primary/20 text-primary text-xs font-medium transition-colors"
                >
                  <BarChart2 className="h-3.5 w-3.5" />
                  View Analysis Report
                </button>
              )}
              {canAnalyze && (!gameReport || reportIsStale) && (
                <button
                  onClick={onAnalyzeGame}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md border border-primary/40 hover:bg-primary/10 text-primary text-xs font-medium transition-colors"
                >
                  <BarChart2 className="h-3.5 w-3.5" />
                  {gameReport ? "重新分析 Re-analyze" : "分析整盤 Analyze Game"}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Chess clock panel */}
      {clockEnabled && timeWhite !== null && timeBlack !== null && (
        <div className="shrink-0 border-t border-border px-3 py-2 bg-secondary/10">
          <div className="flex items-center gap-1 mb-1.5">
            <Timer className="h-3 w-3 text-muted-foreground" />
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground font-semibold">
              Clock
            </span>
          </div>
          <div className="flex gap-2">
            {/* Black clock */}
            <div
              className={`flex-1 rounded-md border px-2 py-1.5 text-center transition-colors ${
                clockFlagged === "b"
                  ? "border-red-500/60 bg-red-500/10"
                  : currentTurn === "b" && !clockFlagged
                    ? "border-primary/70 bg-primary/10"
                    : "border-border bg-secondary/30"
              }`}
            >
              <p className="text-[9px] uppercase tracking-widest text-muted-foreground mb-0.5">
                Black
              </p>
              <p
                className={`text-lg font-mono font-bold tabular-nums leading-none ${
                  clockFlagged === "b"
                    ? "text-red-400"
                    : currentTurn === "b" && !clockFlagged
                      ? "text-primary"
                      : "text-foreground"
                }`}
              >
                {clockFlagged === "b" ? "⏱ TIME" : formatTime(timeBlack)}
              </p>
            </div>
            {/* White clock */}
            <div
              className={`flex-1 rounded-md border px-2 py-1.5 text-center transition-colors ${
                clockFlagged === "w"
                  ? "border-red-500/60 bg-red-500/10"
                  : currentTurn === "w" && !clockFlagged
                    ? "border-primary/70 bg-primary/10"
                    : "border-border bg-secondary/30"
              }`}
            >
              <p className="text-[9px] uppercase tracking-widest text-muted-foreground mb-0.5">
                White
              </p>
              <p
                className={`text-lg font-mono font-bold tabular-nums leading-none ${
                  clockFlagged === "w"
                    ? "text-red-400"
                    : currentTurn === "w" && !clockFlagged
                      ? "text-primary"
                      : "text-foreground"
                }`}
              >
                {clockFlagged === "w" ? "⏱ TIME" : formatTime(timeWhite)}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Evaluation bar pinned at bottom */}
      {showEvalBar && <EvalBar score={evalScore} />}
    </div>
  );
};

export default MoveHistorySidebar;
