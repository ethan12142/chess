import { Chess } from "chess.js";
import {
  X,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  SkipForward,
  ExternalLink,
} from "lucide-react";
import { useState, useCallback, useEffect, useRef } from "react";
import { Chessboard } from "react-chessboard";

import { Button } from "@/components/ui/button";
import {
  loadQuizByFile,
  loadQuizCatalog,
  shuffleQuizEntries,
} from "@/lib/puzzle-quizzes";

// Difficulty badge color
const diffColor = {
  easy: "text-green-400",
  medium: "text-yellow-400",
  hard: "text-red-400",
};
const themeEmoji = {
  checkmate: "♟",
  fork: "⚔️",
  pin: "📌",
  skewer: "🗡️",
  discovered: "💥",
  deflection: "🎭",
  "back-rank": "🔒",
  hanging: "🪝",
  promotion: "👑",
};

// ── PuzzleMode ────────────────────────────────────────────────────────────────
/**
 *
 */
export default function PuzzleMode({
  onClose,
  initialDifficulty = null,
  initialTheme = null,
  customQuizzes = null,
  onQuizResult = null,
}) {
  const [quizEntries, setQuizEntries] = useState(() => customQuizzes ?? []);
  const [catalogState, setCatalogState] = useState(() =>
    customQuizzes ? "ready" : "loading",
  );
  const [loadError, setLoadError] = useState("");
  const [puzzleIndex, setPuzzleIndex] = useState(0);
  const [sessionStats, setSessionStats] = useState({ solved: 0, failed: 0 });

  // Per-puzzle state
  const [chess, setChess] = useState(null); // Chess instance for current puzzle
  const [puzzle, setPuzzle] = useState(null);
  const [fen, setFen] = useState("");
  const [solutionStep, setSolutionStep] = useState(0); // which move in solution[] we're waiting for
  const [status, setStatus] = useState("idle"); // "idle"|"correct-step"|"wrong"|"solved"|"revealed"
  const [wrongMoves, setWrongMoves] = useState(0);
  const [hintUsed, setHintUsed] = useState(false);
  const [showPlayedInfo, setShowPlayedInfo] = useState(false);
  const [arrows, setArrows] = useState([]);
  const [lastMoveSquares, setLastMoveSquares] = useState({});
  const lastMoveTimeoutReference = useRef(null);
  useEffect(() => () => clearTimeout(lastMoveTimeoutReference.current), []);
  const engineTimeoutReference = useRef(null);

  useEffect(() => {
    if (customQuizzes) return undefined;

    let cancelled = false;

    const loadCatalog = async () => {
      setCatalogState("loading");
      setLoadError("");

      try {
        const data = await loadQuizCatalog();
        if (cancelled) return;

        let filtered = initialDifficulty
          ? data.items.filter((entry) => entry.difficulty === initialDifficulty)
          : data.items;
        if (initialTheme) {
          filtered = filtered.filter((entry) => entry.theme === initialTheme);
        }

        setQuizEntries(shuffleQuizEntries(filtered));
        setPuzzleIndex(0);
        setCatalogState("ready");
      } catch (error) {
        if (cancelled) return;
        setCatalogState("error");
        setLoadError(
          error instanceof Error ? error.message : "Failed to load quizzes.",
        );
      }
    };

    loadCatalog();

    return () => {
      cancelled = true;
      clearTimeout(engineTimeoutReference.current);
    };
  }, [initialDifficulty, initialTheme, customQuizzes]);

  // ── Initialise / reset on puzzle change ──────────────────────────────────
  useEffect(() => {
    const entry = quizEntries[puzzleIndex];
    if (!entry) return;

    let cancelled = false;

    const loadPuzzle = async () => {
      clearTimeout(engineTimeoutReference.current);

      try {
        const nextPuzzle = customQuizzes
          ? entry
          : await loadQuizByFile(entry.file);
        if (cancelled) return;

        const g = new Chess(nextPuzzle.fen);
        setPuzzle(nextPuzzle);
        setChess(g);
        // Like Lichess: show the position before the opponent's last move,
        // then play that move so the player sees what just happened.
        const { lastMove } = nextPuzzle;
        clearTimeout(lastMoveTimeoutReference.current);
        if (lastMove?.preFen) {
          setFen(lastMove.preFen);
          lastMoveTimeoutReference.current = setTimeout(() => {
            setFen(nextPuzzle.fen);
            setLastMoveSquares({ [lastMove.from]: true, [lastMove.to]: true });
          }, 600);
        } else {
          setFen(nextPuzzle.fen);
        }
        setSolutionStep(0);
        setStatus("idle");
        setWrongMoves(0);
        setHintUsed(false);
        setShowPlayedInfo(false);
        setArrows([]);
        setLastMoveSquares(
          nextPuzzle.lastMove && !nextPuzzle.lastMove.preFen
            ? {
                [nextPuzzle.lastMove.from]: true,
                [nextPuzzle.lastMove.to]: true,
              }
            : {},
        );
      } catch (error) {
        if (cancelled) return;
        setLoadError(
          error instanceof Error ? error.message : "Failed to open quiz.",
        );
      }
    };

    loadPuzzle();

    return () => {
      cancelled = true;
    };
  }, [puzzleIndex, quizEntries, customQuizzes]);

  // ── Play the "engine" response (odd solution steps) ───────────────────────
  const playEngineMove = useCallback(
    (game, step) => {
      const sol = puzzle?.solution;
      if (!sol || step >= sol.length) return;
      const uci = sol[step];
      engineTimeoutReference.current = setTimeout(() => {
        try {
          const mv = game.move({
            from: uci.slice(0, 2),
            to: uci.slice(2, 4),
            promotion: uci[4] || "q",
          });
          if (!mv) return;
          setFen(game.fen());
          setLastMoveSquares({ [mv.from]: true, [mv.to]: true });
          setSolutionStep(step + 1);
          setStatus("idle");
          setArrows([]);
        } catch {
          /* ignore */
        }
      }, 600);
    },
    [puzzle],
  );

  // ── Handle player piece drop ───────────────────────────────────────────────
  const handleDrop = useCallback(
    (from, to) => {
      if (!chess || !puzzle) return false;
      if (status === "solved" || status === "revealed") return false;

      // Attempt the move
      let move;
      try {
        move = chess.move({ from, to, promotion: "q" });
        if (!move) return false;
      } catch {
        return false;
      }

      const expectedUci = puzzle.solution[solutionStep];
      const expectedFrom = expectedUci.slice(0, 2);
      const expectedTo = expectedUci.slice(2, 4);

      // ─ Correct move ──────────────────────────────────────────────────────
      if (from === expectedFrom && to === expectedTo) {
        setFen(chess.fen());
        setLastMoveSquares({ [from]: true, [to]: true });
        setArrows([]);

        const nextStep = solutionStep + 1;
        if (nextStep >= puzzle.solution.length) {
          // Puzzle complete!
          setStatus("solved");
          setSessionStats((s) => ({ ...s, solved: s.solved + 1 }));
          onQuizResult?.(puzzle.id, "correct");
        } else {
          setStatus("correct-step");
          // Engine plays next
          playEngineMove(chess, nextStep);
        }
        return true;
      }

      // ─ Wrong move — undo ───────────────────────────────────────────────────
      chess.undo();
      setWrongMoves((n) => n + 1);
      setStatus("wrong");
      // Reset "wrong" indicator after 1s
      setTimeout(() => setStatus((s) => (s === "wrong" ? "idle" : s)), 1200);
      return false;
    },
    [chess, puzzle, solutionStep, status, playEngineMove, onQuizResult],
  );

  // ── Hint: highlight the from-square of the expected move ─────────────────
  const handleHint = useCallback(() => {
    if (!puzzle) return;
    const uci = puzzle.solution[solutionStep];
    const fromSq = uci?.slice(0, 2);
    const toSq = uci?.slice(2, 4);
    if (fromSq && toSq) {
      setArrows([{ startSquare: fromSq, endSquare: toSq, color: "#f59e0b80" }]);
    }
    setHintUsed(true);
  }, [puzzle, solutionStep]);

  // ── Reveal solution ───────────────────────────────────────────────────────
  const handleReveal = useCallback(() => {
    if (!puzzle || !chess) return;
    setSessionStats((s) => ({ ...s, failed: s.failed + 1 }));
    onQuizResult?.(puzzle.id, "failed");
    // Play out remaining solution moves
    const g = chess;
    const newArrows = [];
    const remaining = puzzle.solution.slice(solutionStep);
    remaining.forEach((uci) => {
      try {
        const from = uci.slice(0, 2);
        const to = uci.slice(2, 4);
        const promo = uci[4];
        g.move({ from, to, promotion: promo || "q" });
        newArrows.push({ startSquare: from, endSquare: to, color: "#22c55e" });
      } catch {
        /* */
      }
    });
    setFen(g.fen());
    setLastMoveSquares({});
    setArrows(newArrows);
    setStatus("revealed");
  }, [chess, puzzle, solutionStep, onQuizResult]);

  // ── Navigate puzzles ──────────────────────────────────────────────────────
  const goNext = useCallback(() => {
    clearTimeout(engineTimeoutReference.current);
    if (puzzleIndex < quizEntries.length - 1) {
      setPuzzleIndex((index) => index + 1);
    }
  }, [puzzleIndex, quizEntries.length]);

  const goPrevious = useCallback(() => {
    clearTimeout(engineTimeoutReference.current);
    if (puzzleIndex > 0) setPuzzleIndex((index) => index - 1);
  }, [puzzleIndex]);

  const handleOpenLichess = useCallback(() => {
    if (!fen) return;
    const url = `https://lichess.org/analysis/${fen.replace(/ /g, "_")}`;
    window.open(url, "_blank", "noopener,noreferrer");
  }, [fen]);

  if (catalogState === "loading") {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 animate-in fade-in duration-200">
        <div className="bg-card border border-border rounded-2xl shadow-2xl p-6 text-sm text-muted-foreground">
          Loading quiz library...
        </div>
      </div>
    );
  }

  if (catalogState === "ready" && !puzzle) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 animate-in fade-in duration-200">
        <div className="bg-card border border-border rounded-2xl shadow-2xl p-6 text-sm text-muted-foreground">
          Loading puzzle...
        </div>
      </div>
    );
  }

  if (catalogState === "error") {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 animate-in fade-in duration-200">
        <div className="bg-card border border-border rounded-2xl shadow-2xl p-6 max-w-md w-full space-y-3">
          <p className="text-sm font-semibold text-foreground">
            Quiz load failed
          </p>
          <p className="text-xs text-muted-foreground">
            {loadError || "No quizzes available."}
          </p>
          <Button onClick={onClose} className="w-full">
            Close
          </Button>
        </div>
      </div>
    );
  }

  const orientation = new Chess(puzzle.fen).turn() === "w" ? "white" : "black";
  const progressPct = ((solutionStep / puzzle.solution.length) * 100).toFixed(
    0,
  );
  // While the opponent's last move is being replayed the board briefly shows
  // the position before it; the player is still the side to move.
  const replayingLastMove = Boolean(
    puzzle?.lastMove?.preFen && fen === puzzle.lastMove.preFen,
  );
  const sideToMove =
    new Chess(replayingLastMove ? puzzle.fen : fen).turn() === "w"
      ? "white"
      : "black";

  // Total puzzles solved in the session
  const _totalDone = sessionStats.solved + sessionStats.failed;

  const statusMessage =
    {
      idle: "Find the best move — drag a piece!",
      "correct-step": "✓ Good move! Keep going…",
      wrong: "✗ That's not the best move. Try again!",
      solved: "🎉 Excellent! Puzzle solved!",
      revealed: "Solution revealed — the green arrows show the line.",
    }[status] ?? "";

  const lastMoveStyle = Object.fromEntries(
    Object.keys(lastMoveSquares).map((sq) => [
      sq,
      { backgroundColor: "rgba(255,255,0,0.35)" },
    ]),
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="bg-card border border-border rounded-2xl shadow-2xl animate-in fade-in zoom-in-95 duration-200 flex flex-col md:flex-row gap-0 w-full max-w-300 overflow-hidden max-h-[95vh]">
        {/* ── Left: Board ──────────────────────────────────────────────────── */}
        <div className="shrink-0 w-full md:w-140 flex items-center justify-center p-4 bg-black/20">
          <div className="w-full">
            <Chessboard
              options={{
                id: "puzzle-board",
                position: fen,
                onPieceDrop: ({ sourceSquare, targetSquare }) =>
                  handleDrop(sourceSquare, targetSquare),
                boardOrientation: orientation,
                allowDragging:
                  !replayingLastMove &&
                  status !== "solved" &&
                  status !== "revealed",
                boardStyle: {
                  borderRadius: "6px",
                  boxShadow: "0 4px 24px #0008",
                },
                darkSquareStyle: { backgroundColor: "#4a7c59" },
                lightSquareStyle: { backgroundColor: "#f0d9b5" },
                squareStyles: lastMoveStyle,
                showNotation: true,
                arrows,
                clearArrowsOnPositionChange: false,
              }}
            />
          </div>
        </div>

        {/* ── Right: Info panel ────────────────────────────────────────────── */}
        <div className="flex flex-col flex-1 p-5 gap-4 min-w-0 overflow-y-auto">
          {/* Header */}
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] uppercase tracking-widest text-primary font-semibold mb-0.5">
                🧩 Puzzle Mode
              </p>
              <p className="text-xs text-muted-foreground">
                Puzzle {puzzleIndex + 1} / {quizEntries.length}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={handleOpenLichess}
                title="Open this position on Lichess's analysis board"
                className="text-muted-foreground hover:text-foreground transition-colors p-1 rounded-md hover:bg-secondary"
              >
                <ExternalLink className="w-4 h-4" />
              </button>
              <button
                onClick={onClose}
                className="text-muted-foreground hover:text-foreground transition-colors p-1 rounded-md hover:bg-secondary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Session stats */}
          <div className="flex gap-3">
            <div className="flex-1 bg-green-500/10 border border-green-500/20 rounded-lg p-2 text-center">
              <p className="text-[10px] uppercase tracking-widest text-green-400 font-semibold">
                Solved
              </p>
              <p className="text-xl font-bold text-green-300">
                {sessionStats.solved}
              </p>
            </div>
            <div className="flex-1 bg-red-500/10 border border-red-500/20 rounded-lg p-2 text-center">
              <p className="text-[10px] uppercase tracking-widest text-red-400 font-semibold">
                Missed
              </p>
              <p className="text-xl font-bold text-red-300">
                {sessionStats.failed}
              </p>
            </div>
          </div>

          {/* Puzzle info */}
          <div className="border border-border rounded-lg p-3 bg-secondary/30 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-foreground">
                {puzzle.title}
              </span>
              <span
                className={`text-[10px] font-semibold uppercase tracking-wide ${diffColor[puzzle.difficulty]}`}
              >
                {puzzle.difficulty}
              </span>
              <span className="text-xs text-muted-foreground">
                {themeEmoji[puzzle.theme] ?? "♟"} {puzzle.theme}
              </span>
              <span
                className={`text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                  sideToMove === "white"
                    ? "bg-white/10 text-white"
                    : "bg-black/40 text-neutral-200"
                }`}
              >
                {sideToMove === "white"
                  ? "白方走 White to move"
                  : "黑方走 Black to move"}
              </span>
            </div>
            {puzzle.lastMove && (
              <p className="text-xs text-foreground">
                對手上一步：
                <span className="font-mono font-semibold rounded bg-yellow-400/20 text-yellow-300 px-1.5 py-0.5">
                  {puzzle.lastMove.label}
                </span>
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {puzzle.description}
            </p>
            {/* Progress bar for multi-move puzzles */}
            {puzzle.solution.length > 1 && (
              <div className="space-y-0.5">
                <p className="text-[10px] text-muted-foreground">
                  Move {solutionStep} / {puzzle.solution.length} in sequence
                </p>
                <div className="h-1 bg-border rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            {/* What actually happened in the real game (Tactics Notebook
                quizzes only — playedSan is the blunder, never the answer,
                so showing it can't spoil the puzzle). */}
            {puzzle.playedSan && (
              <div className="pt-1 border-t border-border/50">
                <button
                  onClick={() => setShowPlayedInfo((v) => !v)}
                  className="text-[11px] text-primary hover:text-primary/80 transition-colors"
                >
                  {showPlayedInfo
                    ? "隱藏原始走法 Hide what happened ▲"
                    : "原本走了什麼？為什麼算錯？ What was played, and why was it wrong? ▼"}
                </button>
                {showPlayedInfo && (
                  <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
                    在實際對局中走了{" "}
                    <span className="font-mono text-foreground">
                      {puzzle.playedSan}
                    </span>
                    ，讓對手能繼續{" "}
                    <span className="font-mono text-foreground">
                      {(puzzle.refutationSan || []).join(" ")}
                    </span>
                    。（In the actual game,{" "}
                    <span className="font-mono text-foreground">
                      {puzzle.playedSan}
                    </span>{" "}
                    was played, letting the opponent continue with{" "}
                    <span className="font-mono text-foreground">
                      {(puzzle.refutationSan || []).join(" ")}
                    </span>
                    .）
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Status message */}
          <div
            className={`border rounded-lg p-3 text-sm font-medium transition-all ${
              status === "solved"
                ? "border-green-500/40 bg-green-500/10 text-green-400"
                : status === "wrong"
                  ? "border-red-500/40 bg-red-500/10 text-red-400"
                  : status === "correct-step"
                    ? "border-blue-500/40 bg-blue-500/10 text-blue-400"
                    : status === "revealed"
                      ? "border-yellow-500/40 bg-yellow-500/10 text-yellow-400"
                      : "border-border bg-secondary/20 text-muted-foreground"
            }`}
          >
            {statusMessage}
            {status === "wrong" && wrongMoves > 0 && (
              <span className="block text-xs mt-0.5 opacity-70">
                Incorrect attempt #{wrongMoves}
              </span>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-2">
            {(status === "idle" ||
              status === "wrong" ||
              status === "correct-step") && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleHint}
                  className="justify-start text-yellow-400 hover:text-yellow-300"
                >
                  <Lightbulb className="w-3.5 h-3.5 mr-1.5" />
                  {hintUsed ? "Hint shown (arrow on board)" : "Show Hint"}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleReveal}
                  className="justify-start text-muted-foreground text-xs"
                >
                  <SkipForward className="w-3.5 h-3.5 mr-1.5" />
                  Reveal solution
                </Button>
              </>
            )}
            {(status === "solved" || status === "revealed") && (
              <Button
                onClick={goNext}
                disabled={puzzleIndex >= quizEntries.length - 1}
                className="w-full"
              >
                <ChevronRight className="w-4 h-4 mr-1" />
                {puzzleIndex >= quizEntries.length - 1
                  ? "All puzzles done! 🎉"
                  : "Next Puzzle"}
              </Button>
            )}
          </div>

          {/* Navigation */}
          <div className="flex items-center justify-between pt-2 border-t border-border mt-auto">
            <Button
              variant="ghost"
              size="sm"
              onClick={goPrevious}
              disabled={puzzleIndex === 0}
              className="text-muted-foreground"
            >
              <ChevronLeft className="w-4 h-4 mr-1" />
              Prev
            </Button>

            {/* Dot indicators */}
            <div className="flex gap-1 flex-wrap justify-center max-w-40">
              {quizEntries
                .slice(Math.max(0, puzzleIndex - 4), puzzleIndex + 5)
                .map((entry, index) => {
                  const absIndex = Math.max(0, puzzleIndex - 4) + index;
                  return (
                    <button
                      key={entry.id}
                      onClick={() => {
                        clearTimeout(engineTimeoutReference.current);
                        setPuzzleIndex(absIndex);
                      }}
                      className={`w-2 h-2 rounded-full transition-colors ${
                        absIndex === puzzleIndex
                          ? "bg-primary"
                          : entry.difficulty === "hard"
                            ? "bg-red-500/50"
                            : entry.difficulty === "medium"
                              ? "bg-yellow-500/50"
                              : "bg-green-500/50"
                      }`}
                      title={`Puzzle ${absIndex + 1}: ${entry.title}`}
                    />
                  );
                })}
            </div>

            <Button
              variant="ghost"
              size="sm"
              onClick={goNext}
              disabled={puzzleIndex >= quizEntries.length - 1}
              className="text-muted-foreground"
            >
              Skip
              <ChevronRight className="w-4 h-4 ml-1" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
