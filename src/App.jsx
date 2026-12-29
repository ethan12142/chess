/* eslint-disable max-lines-per-function */
import { Chess } from "chess.js";
import { useState, useCallback, useRef, useEffect, useMemo } from "react";

import BlunderReviewMode from "@/components/blunder-review-mode";
import BoardPanel, { playSound } from "@/components/board-panel";
import ChatPanel from "@/components/chat-panel";
import ControlBar from "@/components/control-bar";
import EndgameMode from "@/components/endgame-mode";
import GameArchiveDialog from "@/components/game-archive-dialog";
import GameReportDialog from "@/components/game-report-dialog";
import MoveHistorySidebar from "@/components/move-history-sidebar";
import OpeningDrillMode from "@/components/opening-drill-mode";
import OpeningStatsPanel from "@/components/opening-stats-panel";
import OpeningTrainerMode from "@/components/opening-trainer-mode";
import PositionInsightsPanel from "@/components/position-insights-panel";
import PositionSetupDialog from "@/components/position-setup-dialog";
import ProfileManagerDialog from "@/components/profile-manager-dialog";
import PuzzleMode from "@/components/puzzle-mode";
import SavedGamesDialog from "@/components/saved-games-dialog";
import SettingsDialog from "@/components/settings-dialog";
import SparringPanel from "@/components/sparring-panel";
import TacticsNotebookDialog from "@/components/tactics-notebook-dialog";
import TrainingPanel from "@/components/training-panel";
import WeaknessDashboardDialog from "@/components/weakness-dashboard-dialog";
import useAiChat, { getApiKey } from "@/hooks/use-ai-chat";
import { useChessClock, TIME_CONTROLS } from "@/hooks/use-chess-clock";
import useDarkMode from "@/hooks/use-dark-mode";
import useEngineCoach from "@/hooks/use-engine-coach";
import useSparring from "@/hooks/use-sparring";
import { migrateMoveHistory } from "@/lib/chess-helpers";
import {
  archiveKeyOf,
  buildCoachedRecord,
  gameUpToFen,
  shouldAutoArchive,
} from "@/lib/coached-game";
import { startPlyBefore } from "@/lib/critical-moment";
import { autoSave, loadAutoSave, upsertGame } from "@/lib/db";
import { getBestMove } from "@/lib/engine";
import { getArchivedGame } from "@/lib/game-archive-db";
import { boardMarkAt } from "@/lib/move-marks";
import { recordOpeningResult, detectOpening } from "@/lib/opening-stats";
import { OPENINGS } from "@/lib/openings";
import {
  getStockfishEngine,
  destroyStockfishEngine,
  StockfishEngine,
} from "@/lib/stockfish";
import { toQuiz } from "@/lib/tactics-notebook";
import useGameArchiveStore from "@/store/use-game-archive-store";
import useProfileStore from "@/store/use-profile-store";
import useTacticsNotebookStore from "@/store/use-tactics-notebook-store";

// ── Local helpers ─────────────────────────────────────────────────────────────
// Board-display visibility settings (Eval Bar / Engine Lines / Suggestion
// Arrow / Move Feedback) — live-apply toggles, default on, persisted to
// localStorage. Kept as real React state (unlike the API-key/ELO settings,
// which are read on demand) since these must take visual effect immediately.
const useVisibilitySetting = (key) => {
  const [value, setValue] = useState(
    () => localStorage.getItem(key) !== "false",
  );
  const set = useCallback(
    (next) => {
      setValue(next);
      localStorage.setItem(key, String(next));
    },
    [key],
  );
  return [value, set];
};

// ─────────────────────────────────────────────────────────────────────────────
const App = () => {
  const gameReference = useRef(new Chess());
  const [fen, setFen] = useState(gameReference.current.fen());
  const [messages, setMessages] = useState([]);
  const [moveHistory, setMoveHistory] = useState([]); // { san, fen, from, to }[]
  const [viewIndex, setViewIndex] = useState(null);
  const viewIndexReference = useRef(null);
  useEffect(() => {
    viewIndexReference.current = viewIndex;
  }, [viewIndex]);

  const [isLiveMode, setIsLiveMode] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [moveQuality, setMoveQuality] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [lastMoveSquares, setLastMoveSquares] = useState(null);
  const [evalScore, setEvalScore] = useState(null);
  const [boardOrientation, setBoardOrientation] = useState("white");

  // ── Board display visibility toggles ────────────────────────────────────
  const [showEvalBar, setShowEvalBar] = useVisibilitySetting(
    "chess-coach-show-eval-bar",
  );
  const [showEngineLines, setShowEngineLines] = useVisibilitySetting(
    "chess-coach-show-engine-lines",
  );
  const [showSuggestionArrow, setShowSuggestionArrow] = useVisibilitySetting(
    "chess-coach-show-suggestion-arrow",
  );
  const [showMoveFeedback, setShowMoveFeedback] = useVisibilitySetting(
    "chess-coach-show-move-feedback",
  );
  const allDisplayOn =
    showEvalBar && showEngineLines && showSuggestionArrow && showMoveFeedback;
  const toggleAllDisplay = useCallback(() => {
    const next = !allDisplayOn;
    setShowEvalBar(next);
    setShowEngineLines(next);
    setShowSuggestionArrow(next);
    setShowMoveFeedback(next);
  }, [
    allDisplayOn,
    setShowEvalBar,
    setShowEngineLines,
    setShowSuggestionArrow,
    setShowMoveFeedback,
  ]);

  const [opponent, setOpponent] = useState("engine");
  const [difficulty, setDifficulty] = useState("medium");
  const [playerColor, setPlayerColor] = useState("white");
  const playerColorReference = useRef(playerColor);
  useEffect(() => {
    playerColorReference.current = playerColor;
  }, [playerColor]);
  const opponentReference = useRef(opponent);
  useEffect(() => {
    opponentReference.current = opponent;
  }, [opponent]);
  const triggerAIMoveReference = useRef(null);

  // ── Coached play (陪練) ──────────────────────────────────────────────────
  const sparring = useSparring();
  const { startTurn: sparringStartTurn, markOver: sparringMarkOver } = sparring;
  const [sparringOn, setSparringOn] = useState(false);
  const sparringReference = useRef(false);
  // Who plays the other side in coached play: Stockfish, or the student
  // themself (both sides by hand, coaching only their own side).
  const [sparringOpponent, setSparringOpponent] = useState("engine");
  // Opponent settings to restore after coached play started from the
  // opening trainer (which sets its own Stockfish strength).
  const restoreAfterTrainerReference = useRef(null);
  useEffect(() => {
    sparringReference.current = sparringOn;
  }, [sparringOn]);
  const [isAIThinking, setIsAIThinking] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const activeProfileName = useProfileStore((s) => s.activeProfile()?.name);

  // ── Right column: collapsible Engine / AI Coach panel ───────────────────
  const [chatCollapsed, setChatCollapsed] = useState(() => {
    try {
      return localStorage.getItem("chess-chat-collapsed") === "1";
    } catch {
      return false;
    }
  });
  const toggleChatCollapsed = useCallback(() => {
    setChatCollapsed((previous) => {
      try {
        localStorage.setItem("chess-chat-collapsed", previous ? "0" : "1");
      } catch {
        /* storage unavailable — collapse just won't persist */
      }
      return !previous;
    });
  }, []);

  // ── Dark mode ────────────────────────────────────────────────────────────
  const { isDarkMode, toggleDarkMode } = useDarkMode();

  // ── Review mode ──────────────────────────────────────────────────────────
  const displayGame = useMemo(() => {
    if (viewIndex === null) return gameReference.current;
    const g = new Chess();
    if (viewIndex < 0) return g;
    const entry = moveHistory[viewIndex];
    if (entry?.fen) g.load(entry.fen);
    return g;
  }, [viewIndex, moveHistory]);

  // Engine calls (Analyze/Best Move/Hint/Think Like a GM) must analyze
  // whatever position is actually on screen, including while scrubbing
  // through Review Mode — not just the live game's latest position.
  const displayGameReference = useRef(gameReference.current);
  useEffect(() => {
    displayGameReference.current = displayGame;
  }, [displayGame]);

  const displayLastMoveSquares = useMemo(() => {
    if (viewIndex === null) return lastMoveSquares;
    if (viewIndex < 0) return null;
    const entry = moveHistory[viewIndex];
    return entry ? { from: entry.from, to: entry.to } : null;
  }, [viewIndex, moveHistory, lastMoveSquares]);

  // Opens Lichess's analysis board in a new tab, preloaded with whatever
  // position is currently on screen (respects Review Mode via displayGame).
  const handleOpenLichess = useCallback(() => {
    const fen = displayGame.fen();
    const url = `https://lichess.org/analysis/${fen.replace(/ /g, "_")}`;
    window.open(url, "_blank", "noopener,noreferrer");
  }, [displayGame]);

  // ── Training board state (declared early — used in displayBoardGame memo) ───
  // Shape: { fen: string|null, orientation: string, arrows: [], isTrainingActive: bool }
  const [bestMoveArrows, setBestMoveArrows] = useState([]);
  const [trainingBoard, setTrainingBoard] = useState({
    fen: null,
    orientation: "white",
    arrows: [],
    isTrainingActive: false,
  });
  // Ref to training move handler set by TrainingPanel
  const trainingHandlerReference = useRef(null);

  // ── Training display overrides ────────────────────────────────────────────
  // When learning mode is on and a training scenario is loaded, override the
  // board with the training position.
  const displayBoardGame = useMemo(() => {
    if (trainingBoard.isTrainingActive && trainingBoard.fen) {
      const g = new Chess();
      try {
        g.load(trainingBoard.fen);
      } catch {
        /* ignore */
      }
      return g;
    }
    return displayGame;
  }, [trainingBoard.isTrainingActive, trainingBoard.fen, displayGame]);

  const displayBoardOrientation = trainingBoard.isTrainingActive
    ? trainingBoard.orientation
    : boardOrientation;

  const displayBoardArrows = trainingBoard.isTrainingActive
    ? trainingBoard.arrows
    : sparringOn
      ? sparring.hintArrows
      : showSuggestionArrow
        ? bestMoveArrows
        : [];

  const displayBoardLastMove = trainingBoard.isTrainingActive
    ? null
    : displayLastMoveSquares;

  const aiTimeoutReference = useRef(null);
  const [savedGamesOpen, setSavedGamesOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [weaknessDashboardOpen, setWeaknessDashboardOpen] = useState(false);
  const [initialPuzzleTheme, setInitialPuzzleTheme] = useState(null);
  const autoSaveTimerReference = useRef(null);
  const [positionSetupOpen, setPositionSetupOpen] = useState(false);
  const [tacticsNotebookOpen, setTacticsNotebookOpen] = useState(false);
  const [customPuzzleSet, setCustomPuzzleSet] = useState(null);
  const tacticCards = useTacticsNotebookStore((s) => s.tacticCards);
  const fetchTacticCards = useTacticsNotebookStore((s) => s.fetchTacticCards);
  const recordReviewResult = useTacticsNotebookStore(
    (s) => s.recordReviewResult,
  );
  useEffect(() => {
    fetchTacticCards();
  }, [fetchTacticCards]);

  // ── Game report ──────────────────────────────────────────────────────────
  const [gameReport, setGameReport] = useState(null);
  const [gameReportOpen, setGameReportOpen] = useState(false);

  // The reviewed move's ??/?/?! mark, once the game has been analysed.
  const displayBoardReviewMark = useMemo(
    () =>
      trainingBoard.isTrainingActive
        ? null
        : boardMarkAt(gameReport, moveHistory, viewIndex),
    [trainingBoard.isTrainingActive, gameReport, moveHistory, viewIndex],
  );

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState(0);
  const [blunderReviewOpen, setBlunderReviewOpen] = useState(false);

  // ── Training modes ───────────────────────────────────────────────────────
  const [puzzleOpen, setPuzzleOpen] = useState(false);
  const [openingDrillOpen, setOpeningDrillOpen] = useState(false);
  const [openingTrainerOpen, setOpeningTrainerOpen] = useState(false);
  const [endgameOpen, setEndgameOpen] = useState(false);
  const [openingStatsOpen, setOpeningStatsOpen] = useState(false);

  // ── Chess clock ──────────────────────────────────────────────────────────
  const [clockEnabled, setClockEnabled] = useState(false);
  const [clockTimeControl, setClockTimeControl] = useState(TIME_CONTROLS[2]);

  // ── Premove ──────────────────────────────────────────────────────────────
  const [premove, setPremove] = useState(null);
  const premoveReference = useRef(null);
  useEffect(() => {
    premoveReference.current = premove;
  }, [premove]);

  // ── Coach mode ───────────────────────────────────────────────────────────
  const [coachMode, setCoachMode] = useState("engine");
  const coachModeReference = useRef(coachMode);
  useEffect(() => {
    coachModeReference.current = coachMode;
  }, [coachMode]);
  const isLiveModeReference = useRef(isLiveMode);
  useEffect(() => {
    isLiveModeReference.current = isLiveMode;
  }, [isLiveMode]);

  // ── Chess clock hook ─────────────────────────────────────────────────────
  const clock = useChessClock({
    enabled: clockEnabled,
    timeControlMs: clockTimeControl?.time ?? 180_000,
    incrementMs: clockTimeControl?.inc ?? 2000,
    currentTurn: gameReference.current.turn(),
    isGameOver: gameReference.current.isGameOver(),
    isReviewMode: viewIndex !== null,
  });
  const clockReference = useRef(clock);
  useEffect(() => {
    clockReference.current = clock;
  });

  // ── Engine coach ─────────────────────────────────────────────────────────
  const {
    applyEvalScore,
    updateEvalBar,
    evaluatePosition,
    engineLiveAnalyzePlayerMove,
    runThreatDetection,
    handleEngineAnalyze,
    handleEngineBestMove,
    handleEngineHint,
    handleThinkLikeGM,
    triggerPostGameAnalysis,
    isAnalyzingRef,
  } = useEngineCoach({
    gameRef: displayGameReference,
    setMessages,
    setEvalScore,
    setIsLoading,
    setBestMoveArrows,
    setIsAnalyzing,
    setAnalysisProgress,
    setGameReport,
    setGameReportOpen,
    showMoveFeedback,
    showEngineLines,
  });

  // ── Eval of the position on screen (eval bar + Position Insights) ───────
  // Live: the regular eval. Review Mode: the post-game report's per-move
  // eval when it covers this game, otherwise an on-demand engine eval of the
  // reviewed position — only while the engine is idle, because analyze()
  // aborts whatever is running (full-game analysis, the AI's move).
  const displayFen = displayGame.fen();
  const reportCoversGame =
    gameReport?.evalHistory?.length === moveHistory.length + 1;
  const [reviewEval, setReviewEval] = useState({ fen: null, score: null });

  useEffect(() => {
    if (viewIndex === null || reportCoversGame) return;
    if (isAnalyzing || isAIThinking) return;
    let cancelled = false;
    evaluatePosition(displayFen)
      .then((score) => {
        if (!cancelled) setReviewEval({ fen: displayFen, score });
      })
      .catch(() => {
        /* aborted by a newer engine request — nothing to show */
      });
    return () => {
      cancelled = true;
    };
  }, [
    viewIndex,
    displayFen,
    reportCoversGame,
    isAnalyzing,
    isAIThinking,
    evaluatePosition,
  ]);

  const displayEval = useMemo(() => {
    if (viewIndex === null) return evalScore;
    if (reportCoversGame) {
      const entry = gameReport.evalHistory[viewIndex + 1];
      return entry ? { cp: Math.round(entry.score * 100), mate: null } : null;
    }
    return reviewEval.fen === displayFen ? reviewEval.score : null;
  }, [
    viewIndex,
    evalScore,
    reportCoversGame,
    gameReport,
    reviewEval,
    displayFen,
  ]);

  // ── AI board action callbacks (used by Google Gemini agent) ─────────────
  const handleAISetPosition = useCallback((newFen) => {
    try {
      const game = new Chess();
      game.load(newFen);
      gameReference.current = game;
      setFen(game.fen());
      setMoveHistory([]);
      setLastMoveSquares(null);
      setBestMoveArrows([]);
    } catch {
      // ignore invalid FEN from AI
    }
  }, []);

  const handleAIMakeMove = useCallback((san) => {
    try {
      const move = gameReference.current.move(san);
      if (move) {
        const newFen = gameReference.current.fen();
        setFen(newFen);
        setMoveHistory((previous) => [
          ...previous,
          {
            san: move.san,
            fen: newFen,
            from: move.from,
            to: move.to,
          },
        ]);
        setLastMoveSquares({ from: move.from, to: move.to });
        // Trigger opponent to respond
        if (
          opponentReference.current !== "manual" &&
          !gameReference.current.isGameOver() &&
          triggerAIMoveReference.current
        ) {
          const historyForEngine = gameReference.current
            .history({ verbose: true })
            .map((m) => ({ san: m.san, fen: m.after, from: m.from, to: m.to }));
          setTimeout(
            () => triggerAIMoveReference.current(newFen, historyForEngine),
            150,
          );
        }
      }
    } catch {
      // ignore invalid move from AI
    }
  }, []);

  const handleAIFlipBoard = useCallback((orientation) => {
    setBoardOrientation(orientation);
  }, []);

  // ── AI chat ──────────────────────────────────────────────────────────────
  const {
    handleSendMessage,
    evaluateLastMove,
    handleAskAI,
    handleLearnWithAI,
    tokenStats,
  } = useAiChat({
    gameRef: gameReference,
    messages,
    setMessages,
    setIsLoading,
    setMoveQuality,
    setCoachMode,
    boardActions: {
      setPosition: handleAISetPosition,
      makeMove: handleAIMakeMove,
      flipBoard: handleAIFlipBoard,
    },
  });

  // ── Auto-load last auto-save on mount ────────────────────────────────────
  useEffect(() => {
    loadAutoSave()
      .then((saved) => {
        if (!saved?.pgn || !saved?.moveHistory?.length) return;
        // eslint-disable-next-line promise/always-return
        try {
          const game = new Chess();
          game.loadPgn(saved.pgn);
          gameReference.current = game;
          setFen(game.fen());
          setMoveHistory(migrateMoveHistory(saved.moveHistory));
          if (saved.boardOrientation) {
            setBoardOrientation(saved.boardOrientation);
          }
          if (saved.opponent) {
            setOpponent(saved.opponent);
          }
          if (saved.difficulty) {
            setDifficulty(saved.difficulty);
          }
          if (saved.playerColor) {
            setPlayerColor(saved.playerColor);
          }
          const hist = game.history({ verbose: true });
          if (hist.length > 0) {
            const last = hist.at(-1);
            setLastMoveSquares({ from: last.from, to: last.to });
          }
          setTimeout(() => {
            const sf = getStockfishEngine();
            sf.analyze(game.fen(), 10, 1)
              // eslint-disable-next-line promise/no-nesting
              .then((result) => applyEvalScore(result, game.fen()))
              // eslint-disable-next-line promise/no-nesting
              .catch(() => {});
          }, 800);
        } catch (error) {
          console.error("Failed to restore auto-save:", error);
        }
      })
      .catch(console.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Auto-save debounced 500 ms ───────────────────────────────────────────
  useEffect(() => {
    if (moveHistory.length === 0) return;
    clearTimeout(autoSaveTimerReference.current);
    autoSaveTimerReference.current = setTimeout(() => {
      autoSave({
        fen: gameReference.current.fen(),
        pgn: gameReference.current.pgn(),
        moveHistory,
        opponent,
        difficulty,
        boardOrientation,
        playerColor,
        name: `Auto-save · ${moveHistory.length} moves`,
      }).catch(console.error);
    }, 500);
  }, [fen, moveHistory]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Load a saved game ────────────────────────────────────────────────────
  const handleLoadGame = useCallback(
    (saved) => {
      clearTimeout(aiTimeoutReference.current);
      destroyStockfishEngine();
      // A different game: start a new coached record instead of overwriting.
      if (sparringReference.current) sparring.reset();
      try {
        const game = new Chess();
        if (saved.pgn) game.loadPgn(saved.pgn);
        else if (saved.fen) game.load(saved.fen);
        gameReference.current = game;
        setFen(game.fen());
        setMoveHistory(migrateMoveHistory(saved.moveHistory || []));
        setMoveQuality(null);
        setMessages([]);
        setIsAIThinking(false);
        setEvalScore(null);
        setGameReport(null);
        setIsAnalyzing(false);
        setAnalysisProgress(0);
        setBlunderReviewOpen(false);
        isAnalyzingRef.current = false;
        setPremove(null);
        premoveReference.current = null;
        if (saved.boardOrientation) setBoardOrientation(saved.boardOrientation);
        if (saved.opponent) setOpponent(saved.opponent);
        if (saved.difficulty) setDifficulty(saved.difficulty);
        if (saved.playerColor) setPlayerColor(saved.playerColor);
        const hist = game.history({ verbose: true });
        if (hist.length > 0) {
          const last = hist.at(-1);
          setLastMoveSquares({ from: last.from, to: last.to });
        } else {
          setLastMoveSquares(null);
        }
        const loadedFen = game.fen();
        setTimeout(() => {
          getStockfishEngine()
            .analyze(loadedFen, 10, 1)
            .then((result) => applyEvalScore(result, loadedFen))
            .catch(() => {});
        }, 500);
      } catch (error) {
        console.error("Failed to load saved game:", error);
      }
    },
    [applyEvalScore, isAnalyzingRef, sparring],
  );

  // ── Get snapshot for saving ──────────────────────────────────────────────
  const getCurrentSnapshot = useCallback(
    () => ({
      fen: gameReference.current.fen(),
      pgn: gameReference.current.pgn(),
      moveHistory,
      opponent,
      difficulty,
      boardOrientation,
      playerColor,
    }),
    [moveHistory, opponent, difficulty, boardOrientation, playerColor],
  );

  // ── Trigger AI/engine opponent move ──────────────────────────────────────
  const triggerAIMove = useCallback(
    async (currentFen, currentHistory) => {
      clearTimeout(aiTimeoutReference.current);
      setIsAIThinking(true);

      const executeMove = async () => {
        try {
          const game = gameReference.current;
          if (game.fen() !== currentFen) return;

          let uciFrom, uciTo, uciPromotion;

          if (opponent === "engine") {
            const sf = getStockfishEngine();
            const uciMove = await sf.getMove(currentFen, difficulty);
            if (!uciMove) return;
            const parsed = StockfishEngine.uciToMove(uciMove);
            if (!parsed) return;
            uciFrom = parsed.from;
            uciTo = parsed.to;
            uciPromotion = parsed.promotion;
          } else {
            // The minimax AI has no Elo setting — "elo-*" plays as hard.
            const san = getBestMove(
              currentFen,
              difficulty.startsWith("elo-") ? "hard" : difficulty,
            );
            if (!san) return;
            const temporaryGame = new Chess(currentFen);
            const mv = temporaryGame.move(san);
            if (!mv) return;
            uciFrom = mv.from;
            uciTo = mv.to;
            uciPromotion = mv.promotion;
          }

          if (game.fen() !== currentFen) return;

          const move = game.move({
            from: uciFrom,
            to: uciTo,
            promotion: uciPromotion,
          });
          if (!move) return;

          const newHistory = [
            ...currentHistory,
            { san: move.san, fen: game.fen(), from: move.from, to: move.to },
          ];
          setFen(game.fen());
          setMoveHistory(newHistory);
          setLastMoveSquares({ from: move.from, to: move.to });
          clockReference.current.addIncrement(move.color);

          if (game.isCheckmate() || game.isStalemate() || game.isDraw()) {
            playSound("end");
            const gameResult = game.isCheckmate() ? move.color : "d";
            const openingMatch = detectOpening(
              newHistory.map((m) => m.san),
              OPENINGS,
            );
            if (openingMatch) {
              recordOpeningResult({
                eco: openingMatch.eco,
                name: openingMatch.name,
                gameResult,
                playerColor: playerColorReference.current[0],
              });
            }
            setTimeout(() => triggerPostGameAnalysis(newHistory), 1200);
          } else if (game.inCheck()) {
            playSound("check");
          } else if (move.captured) {
            playSound("capture");
          } else {
            playSound("move");
          }

          if (sparringReference.current) {
            // Coached play: no eval, no threat cards — the sparring coach
            // looks at the student's next position on its own.
            if (game.isGameOver()) sparringMarkOver();
            else sparringStartTurn(game.fen(), move.san);
          } else if (
            isLiveModeReference.current &&
            coachModeReference.current === "engine"
          ) {
            updateEvalBar(game.fen());
            runThreatDetection(
              game,
              move.color,
              move.to,
              move.san,
              newHistory.map((m) => m.san),
            );
          } else {
            updateEvalBar(game.fen());
            if (
              isLiveModeReference.current &&
              coachModeReference.current === "ai" &&
              getApiKey()
            ) {
              evaluateLastMove(
                move.san,
                game.fen(),
                newHistory.map((m) => m.san),
              );
            }
          }
        } catch (error) {
          console.error("Engine move error:", error);
        } finally {
          setIsAIThinking(false);
          const pm = premoveReference.current;
          if (pm && !gameReference.current.isGameOver()) {
            setPremove(null);
            premoveReference.current = null;
            setTimeout(
              () => handleMoveReference.current?.(pm.from, pm.to, pm.piece),
              60,
            );
          }
        }
      };

      if (opponent === "engine") {
        executeMove();
      } else {
        aiTimeoutReference.current = setTimeout(executeMove, 400);
      }
    },

    [
      difficulty,
      opponent,
      triggerPostGameAnalysis,
      updateEvalBar,
      runThreatDetection,
      evaluateLastMove,
      sparringStartTurn,
      sparringMarkOver,
    ],
  );

  // Keep triggerAIMoveReference in sync so handleAIMakeMove can call it
  useEffect(() => {
    triggerAIMoveReference.current = triggerAIMove;
  }, [triggerAIMove]);

  // ── Player color change ──────────────────────────────────────────────────
  const handlePlayerColorChange = useCallback(
    (color) => {
      if (moveHistory.length > 0) return;
      setPlayerColor(color);
      setBoardOrientation(color);
      if (color === "black" && opponent !== "manual") {
        setTimeout(() => triggerAIMove(gameReference.current.fen(), []), 150);
      }
    },
    [moveHistory.length, opponent, triggerAIMove],
  );

  // ── Review navigation ────────────────────────────────────────────────────
  // Jumping to a different position invalidates any suggestion arrow drawn
  // for the position we just left — clear it so it doesn't linger pointing
  // at squares that no longer mean anything.
  const handleJumpToMove = useCallback((index) => {
    setViewIndex(index);
    setBestMoveArrows([]);
  }, []);
  const handleExitReview = useCallback(() => {
    setViewIndex(null);
    setBestMoveArrows([]);
  }, []);

  const handleNavigateBack = useCallback(() => {
    setViewIndex((previous) => {
      if (previous === null) {
        return moveHistory.length > 0 ? moveHistory.length - 1 : null;
      }
      return previous > 0 ? previous - 1 : -1;
    });
    setBestMoveArrows([]);
  }, [moveHistory.length]);

  const handleNavigateForward = useCallback(() => {
    setViewIndex((previous) => {
      if (previous === null) return null;
      const next = previous + 1;
      return next >= moveHistory.length ? null : next;
    });
    setBestMoveArrows([]);
  }, [moveHistory.length]);

  // ── Keyboard navigation ──────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (event) => {
      if (
        event.target.tagName === "INPUT" ||
        event.target.tagName === "TEXTAREA"
      ) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        handleNavigateBack();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        handleNavigateForward();
      } else if (
        event.key === "Escape" &&
        viewIndexReference.current !== null
      ) {
        handleExitReview();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleNavigateBack, handleNavigateForward, handleExitReview]);

  // ── Reset training state when switching TO live mode ────────────────────
  useEffect(() => {
    if (isLiveMode) {
      trainingHandlerReference.current = null;
      setTrainingBoard({
        fen: null,
        orientation: "white",
        arrows: [],
        isTrainingActive: false,
      });
    }
  }, [isLiveMode]);

  // ── Training board callbacks ─────────────────────────────────────────────
  const handleTrainingBoardUpdate = useCallback((state) => {
    setTrainingBoard({
      fen: state.fen ?? null,
      orientation: state.orientation ?? "white",
      arrows: state.arrows ?? [],
      isTrainingActive: state.isTrainingActive ?? false,
    });
  }, []);

  const handleRegisterMoveHandler = useCallback((function_) => {
    trainingHandlerReference.current = function_ ?? null;
  }, []);

  // ── Make a board move ────────────────────────────────────────────────────
  const handleMove = useCallback(
    (sourceSquare, targetSquare, piece) => {
      // ── Route to training handler when training is active ──
      if (trainingHandlerReference.current) {
        return Boolean(
          trainingHandlerReference.current(sourceSquare, targetSquare),
        );
      }

      const game = gameReference.current;
      const preFen = game.fen();

      if (viewIndexReference.current !== null) return false;

      // Both sides by hand: hold the board while the coach checks the
      // student's move or waits on the take-back choice.
      if (
        sparringReference.current &&
        opponent === "manual" &&
        ["checking", "feedback"].includes(sparring.phase)
      ) {
        return false;
      }

      // Queue if not player's turn
      if (
        opponent !== "manual" &&
        game.turn() !== playerColorReference.current[0]
      ) {
        const sourcePiece = game.get(sourceSquare);
        if (
          sourcePiece &&
          sourcePiece.color === playerColorReference.current[0]
        ) {
          let promotion;
          if (piece) {
            const isPawn = piece[1] === "P" || piece[1] === "p";
            const isLastRank =
              (piece[0] === "w" && targetSquare[1] === "8") ||
              (piece[0] === "b" && targetSquare[1] === "1");
            if (isPawn && isLastRank) promotion = "q";
          }
          const pm = { from: sourceSquare, to: targetSquare, promotion, piece };
          setPremove(pm);
          premoveReference.current = pm;
        }
        return false;
      }

      // Detect pawn promotion
      let promotion;
      if (piece) {
        const isPawn = piece[1] === "P" || piece[1] === "p";
        const isLastRank =
          (piece[0] === "w" && targetSquare[1] === "8") ||
          (piece[0] === "b" && targetSquare[1] === "1");
        if (isPawn && isLastRank) promotion = "q";
      } else {
        const p = game.get(sourceSquare);
        if (p?.type === "p") {
          const isLastRank =
            (p.color === "w" && targetSquare[1] === "8") ||
            (p.color === "b" && targetSquare[1] === "1");
          if (isLastRank) promotion = "q";
        }
      }

      let move = null;
      try {
        move = game.move({ from: sourceSquare, to: targetSquare, promotion });
      } catch {
        return false;
      }
      if (!move) return false;

      setFen(game.fen());
      setMoveHistory((previous) => [
        ...previous,
        { san: move.san, fen: game.fen(), from: move.from, to: move.to },
      ]);
      setMoveQuality(null);
      setLastMoveSquares({ from: sourceSquare, to: targetSquare });
      setBestMoveArrows([]);
      clockReference.current.addIncrement(move.color);
      setPremove(null);
      premoveReference.current = null;

      const newMoveHistory = [
        ...moveHistory,
        { san: move.san, fen: game.fen(), from: move.from, to: move.to },
      ];

      if (game.isCheckmate() || game.isStalemate() || game.isDraw()) {
        playSound("end");
        const playerGameResult = game.isCheckmate() ? move.color : "d";
        const openingMatchPlayer = detectOpening(
          newMoveHistory.map((m) => m.san),
          OPENINGS,
        );
        if (openingMatchPlayer) {
          recordOpeningResult({
            eco: openingMatchPlayer.eco,
            name: openingMatchPlayer.name,
            gameResult: playerGameResult,
            playerColor: playerColorReference.current[0],
          });
        }
        setTimeout(() => triggerPostGameAnalysis(newMoveHistory), 1200);
      } else if (game.inCheck()) {
        playSound("check");
      } else if (move.captured) {
        playSound("capture");
      } else {
        playSound("move");
      }

      const postFen = game.fen();

      if (sparringReference.current && opponent === "manual") {
        // Coached play, both sides by hand: only the student's own side is
        // coached; the other side's moves just hand the turn back.
        const isOver = game.isGameOver();
        if (move.color !== playerColorReference.current[0]) {
          if (isOver) sparring.markOver();
          else sparring.startTurn(postFen, move.san);
          return move;
        }
        sparring
          .reviewMove({
            preFen,
            postFen,
            uci: `${move.from}${move.to}${move.promotion ?? ""}`,
            san: move.san,
            moveNumber: Number(preFen.split(" ")[5]),
            side: move.color,
            isGameOver: isOver,
            line: game.history().slice(0, -1),
          })
          .then((decision) => {
            if (decision === "takeback") handleUndoReference.current();
          })
          .catch((error) => console.error("Sparring review failed:", error));
        return move;
      }

      if (sparringReference.current && opponent === "engine") {
        // Coached play: the coach scores the move first, and may pause the
        // game to offer a take-back before the engine replies.
        const isOver = game.isGameOver();
        sparring
          .reviewMove({
            preFen,
            postFen,
            uci: `${move.from}${move.to}${move.promotion ?? ""}`,
            san: move.san,
            moveNumber: Number(preFen.split(" ")[5]),
            side: move.color,
            isGameOver: isOver,
            line: game.history().slice(0, -1),
          })
          .then((decision) => {
            if (decision === "takeback") handleUndoReference.current();
            else if (!isOver) triggerAIMove(postFen, newMoveHistory);
          })
          .catch((error) => {
            console.error("Sparring review failed:", error);
            if (!isOver) triggerAIMove(postFen, newMoveHistory);
          });
        return move;
      }

      if (isLiveMode && coachMode === "engine") {
        const playerAnalysis = engineLiveAnalyzePlayerMove(
          preFen,
          move.san,
          postFen,
        );
        if (opponent !== "manual" && !game.isGameOver()) {
          playerAnalysis
            .then(() => triggerAIMove(postFen, newMoveHistory))
            .catch(() => triggerAIMove(postFen, newMoveHistory));
        }
      } else {
        updateEvalBar(postFen);
        if (isLiveMode && coachMode === "ai" && getApiKey()) {
          evaluateLastMove(
            move.san,
            postFen,
            newMoveHistory.map((m) => m.san),
          );
        }
        if (opponent !== "manual" && !game.isGameOver()) {
          triggerAIMove(postFen, newMoveHistory);
        }
      }

      return move;
    },

    [
      isLiveMode,
      coachMode,
      moveHistory,
      opponent,
      triggerAIMove,
      triggerPostGameAnalysis,
      updateEvalBar,
      engineLiveAnalyzePlayerMove,
      evaluateLastMove,
      sparring,
    ],
  );

  const handleMoveReference = useRef(handleMove);
  useEffect(() => {
    handleMoveReference.current = handleMove;
  }, [handleMove]);

  // ── Undo ─────────────────────────────────────────────────────────────────
  const handleUndo = useCallback(() => {
    setViewIndex(null);
    const game = gameReference.current;
    const undone = game.undo();
    if (undone) {
      setFen(game.fen());
      setMoveHistory((previous) => previous.slice(0, -1));
      setMoveQuality(null);
      const history = game.history({ verbose: true });
      if (history.length > 0) {
        const last = history.at(-1);
        setLastMoveSquares({ from: last.from, to: last.to });
      } else {
        setLastMoveSquares(null);
      }
      playSound("move");
    }
  }, []);
  /**
   * Coached play's take-back: undo the student's last move — and the
   * engine's reply to it, if already played — then coach that position
   * again. Works for any move, not only the mistakes that pause the game.
   */
  const handleSparringRetry = useCallback(() => {
    const game = gameReference.current;
    if (isAIThinking) return;
    const myColor = playerColorReference.current[0];
    const plies = game.turn() === myColor ? 2 : 1;
    if (game.history().length < plies) return;
    for (let index = 0; index < plies; index++) game.undo();
    clearTimeout(aiTimeoutReference.current);
    setViewIndex(null);
    setFen(game.fen());
    setMoveHistory((previous) => previous.slice(0, -plies));
    setMoveQuality(null);
    const history = game.history({ verbose: true });
    const last = history.at(-1);
    setLastMoveSquares(last ? { from: last.from, to: last.to } : null);
    playSound("move");
    sparring.retryTurn(game.fen(), last?.san ?? null);
  }, [isAIThinking, sparring]);

  const handleUndoReference = useRef(handleUndo);
  useEffect(() => {
    handleUndoReference.current = handleUndo;
  }, [handleUndo]);

  // ── New game ─────────────────────────────────────────────────────────────
  const handleNewGame = useCallback(() => {
    clearTimeout(aiTimeoutReference.current);
    destroyStockfishEngine();
    gameReference.current = new Chess();
    setFen(gameReference.current.fen());
    setMoveHistory([]);
    setViewIndex(null);
    setMoveQuality(null);
    setMessages([]);
    setLastMoveSquares(null);
    setIsAIThinking(false);
    setEvalScore(null);
    setBestMoveArrows([]);
    setGameReport(null);
    setIsAnalyzing(false);
    setAnalysisProgress(0);
    setBlunderReviewOpen(false);
    isAnalyzingRef.current = false;
    clockReference.current.reset();
    setPremove(null);
    premoveReference.current = null;
    if (sparringReference.current) {
      sparring.reset();
      if (playerColorReference.current === "white") {
        sparring.startTurn(gameReference.current.fen());
      } else if (opponent === "manual") {
        sparring.awaitOpponent();
      }
    }
    if (playerColorReference.current === "black" && opponent !== "manual") {
      setTimeout(() => triggerAIMove(gameReference.current.fen(), []), 150);
    }
  }, [opponent, triggerAIMove, isAnalyzingRef, sparring]);

  // ── Load position from FEN/PGN ───────────────────────────────────────────
  const handleLoadPosition = useCallback(
    ({ type, fen: loadFen, pgn, game: loadedGame, keepOpponent = false }) => {
      clearTimeout(aiTimeoutReference.current);
      destroyStockfishEngine();
      try {
        const g = loadedGame || new Chess();
        if (!loadedGame) {
          if (type === "fen") g.load(loadFen);
          else if (type === "pgn") g.loadPgn(pgn);
        }
        gameReference.current = g;
        setFen(g.fen());
        // Custom positions are for trying out arbitrary moves and analyzing
        // each one — hand control of both sides to the player instead of
        // letting the engine/AI auto-reply.
        if (!keepOpponent) setOpponent("manual");
        const hist = g.history({ verbose: true });
        const temporaryG = new Chess();
        const newHistory = hist.map((m) => {
          temporaryG.move(m);
          return { san: m.san, fen: temporaryG.fen(), from: m.from, to: m.to };
        });
        setMoveHistory(newHistory);
        setViewIndex(null);
        setBestMoveArrows([]);
        setMoveQuality(null);
        setMessages([]);
        setIsAIThinking(false);
        setEvalScore(null);
        // Evaluate the loaded position right away — otherwise the eval bar
        // and Position Insights stay blank until the first move.
        updateEvalBar(g.fen());
        setGameReport(null);
        setIsAnalyzing(false);
        setAnalysisProgress(0);
        setBlunderReviewOpen(false);
        isAnalyzingRef.current = false;
        setPremove(null);
        premoveReference.current = null;
        if (hist.length > 0) {
          const last = hist.at(-1);
          setLastMoveSquares({ from: last.from, to: last.to });
        } else {
          setLastMoveSquares(null);
        }
        setPositionSetupOpen(false);
        // A different game: start a new coached record instead of overwriting.
        if (sparringReference.current) sparring.reset();
        if (g.isGameOver() && newHistory.length > 0) {
          setTimeout(() => triggerPostGameAnalysis(newHistory), 1200);
        }
      } catch (error) {
        console.error("Failed to load position:", error);
      }

      return true;
    },
    [
      triggerPostGameAnalysis,
      isAnalyzingRef,
      setOpponent,
      updateEvalBar,
      sparring,
    ],
  );

  // ── Coached play: start / stop / start from a real game ─────────────────
  // Coached play needs Stockfish as the opponent; an Elo-targeted strength
  // unless one was already picked.
  const prepareSparringOpponent = useCallback(() => {
    if (sparringOpponent === "self") {
      setOpponent("manual");
    } else {
      setOpponent("engine");
      if (!difficulty.startsWith("elo-")) setDifficulty("elo-1800");
    }
    setBestMoveArrows([]);
    setIsLiveMode(true);
    sparring.reset();
    sparringReference.current = true;
    setSparringOn(true);
  }, [difficulty, sparring, setBestMoveArrows, sparringOpponent]);

  // Coached play from a position already on the board (an imported game, a
  // reviewed move): the student takes the side to move, Stockfish the other.
  const sparFromGame = useCallback(
    (g) => {
      const color = g.turn() === "w" ? "white" : "black";
      setPlayerColor(color);
      playerColorReference.current = color;
      setBoardOrientation(color);
      handleLoadPosition({ game: g, keepOpponent: true });
      prepareSparringOpponent();
      sparring.startTurn(g.fen(), g.history().at(-1) ?? null);
    },
    [handleLoadPosition, prepareSparringOpponent, sparring],
  );

  // Play on into the middlegame from an opening-trainer line: coached play
  // against Stockfish at the trainer's opponent strength.
  const handleSparFromOpening = useCallback(
    ({ line, playerColor: color, elo }) => {
      setOpeningTrainerOpen(false);
      const g = new Chess();
      for (const san of line) g.move(san);
      setPlayerColor(color);
      playerColorReference.current = color;
      setBoardOrientation(color);
      handleLoadPosition({ game: g, keepOpponent: true });
      // The trainer's strength is for this game only: put the user's own
      // settings back when coached play ends.
      restoreAfterTrainerReference.current ??= {
        difficulty,
        sparringOpponent,
      };
      prepareSparringOpponent();
      setSparringOpponent("engine");
      setOpponent("engine");
      setDifficulty(`elo-${elo}`);
      // The opening already ended in mate or a draw: nothing left to play.
      if (g.isGameOver()) {
        sparring.markOver();
        return;
      }
      if (g.turn() === color[0]) {
        sparring.startTurn(g.fen(), g.history().at(-1) ?? null);
        return;
      }
      sparring.awaitOpponent();
      const replay = new Chess();
      const history = g.history({ verbose: true }).map((m) => {
        replay.move(m);
        return { san: m.san, fen: replay.fen(), from: m.from, to: m.to };
      });
      // Let the switch to an Elo-limited Stockfish settle before it moves.
      setTimeout(() => triggerAIMoveReference.current?.(g.fen(), history), 150);
    },
    [
      difficulty,
      handleLoadPosition,
      prepareSparringOpponent,
      sparring,
      sparringOpponent,
    ],
  );

  // Practice a moment from a saved coached game: replay that game to the
  // position and play on from there with the coach.
  const handlePracticeCoachedMoment = useCallback(
    (record, momentFen) => sparFromGame(gameUpToFen(record.pgn, momentFen)),
    [sparFromGame],
  );

  const handleStartSparring = useCallback(() => {
    // Reviewing an earlier move: play on from the position on screen.
    if (viewIndex !== null) {
      const g = new Chess();
      for (const m of moveHistory.slice(0, viewIndex + 1)) g.move(m.san);
      sparFromGame(g);
      return;
    }
    const game = gameReference.current;
    // A loaded game (Manual opponent) part-way through: take over whichever
    // side is to move. A game already against the engine keeps its colors.
    if (opponent === "manual" && moveHistory.length > 0 && !game.isGameOver()) {
      const g = new Chess();
      for (const m of moveHistory) g.move(m.san);
      sparFromGame(g);
      return;
    }
    prepareSparringOpponent();
    if (game.isGameOver()) {
      sparring.markOver();
      return;
    }
    if (game.turn() === playerColorReference.current[0]) {
      sparring.startTurn(game.fen());
    } else if (sparringOpponent === "self") {
      sparring.awaitOpponent();
    } else {
      // Let the opponent switch to Stockfish settle before it moves.
      setTimeout(
        () => triggerAIMoveReference.current?.(game.fen(), moveHistory),
        150,
      );
    }
  }, [
    viewIndex,
    moveHistory,
    opponent,
    sparFromGame,
    prepareSparringOpponent,
    sparring,
    sparringOpponent,
  ]);

  // Switch the other side between Stockfish and "I'll move it myself"
  // mid-game, without losing the position.
  const handleSparringOpponentChange = useCallback(
    (mode) => {
      setSparringOpponent(mode);
      const game = gameReference.current;
      const myTurn = game.turn() === playerColorReference.current[0];
      if (mode === "self") {
        clearTimeout(aiTimeoutReference.current);
        setOpponent("manual");
        if (!myTurn && !game.isGameOver()) sparring.awaitOpponent();
        return;
      }
      setOpponent("engine");
      if (!difficulty.startsWith("elo-")) setDifficulty("elo-1800");
      if (!myTurn && !game.isGameOver()) {
        sparring.awaitOpponent();
        // Let the opponent switch settle before Stockfish moves.
        setTimeout(
          () => triggerAIMoveReference.current?.(game.fen(), moveHistory),
          150,
        );
      }
    },
    [difficulty, sparring, moveHistory],
  );

  // Which side gets coached, when playing both sides by hand.
  const handleSparringSideChange = useCallback(
    (color) => {
      setPlayerColor(color);
      playerColorReference.current = color;
      setBoardOrientation(color);
      const game = gameReference.current;
      if (game.isGameOver()) return;
      if (game.turn() === color[0]) {
        sparring.startTurn(game.fen(), game.history().at(-1) ?? null);
      } else {
        sparring.awaitOpponent();
      }
    },
    [sparring],
  );

  const handleStopSparring = useCallback(() => {
    sparringReference.current = false;
    setSparringOn(false);
    sparring.stop();
    const restore = restoreAfterTrainerReference.current;
    if (restore) {
      restoreAfterTrainerReference.current = null;
      setDifficulty(restore.difficulty);
      setSparringOpponent(restore.sparringOpponent);
    }
    updateEvalBar(gameReference.current.fen());
  }, [sparring, updateEvalBar]);

  /**
   * Coached play from a Tactics Notebook card: replay the real game to two
   * moves before the mistake, so the student has to steer into the critical
   * moment themselves, then play it out against Stockfish.
   */
  const handleSparFromCard = useCallback(
    async (card) => {
      const record = await getArchivedGame(card.gameId).catch(() => null);
      const summary = record?.analysis?.moveSummary ?? [];
      const mistakePly = summary.findIndex(
        (m) => m.moveNum === card.moveNum && m.side === card.side,
      );
      const g = new Chess();
      if (Array.isArray(card.line)) {
        // A coached-play card: its position may be off the archived main
        // line (the move was taken back), so replay the line it was in.
        try {
          for (const san of card.line.slice(
            0,
            startPlyBefore(card.line.length),
          )) {
            g.move(san);
          }
        } catch {
          g.load(card.preFen);
        }
      } else if (mistakePly >= 0 && record.moveHistory?.length >= mistakePly) {
        for (const m of record.moveHistory.slice(
          0,
          startPlyBefore(mistakePly),
        )) {
          g.move(m.san);
        }
      } else {
        g.load(card.preFen);
      }

      setTacticsNotebookOpen(false);
      sparFromGame(g);
    },
    [sparFromGame],
  );

  // ── Copy PGN ─────────────────────────────────────────────────────────────
  // Returns a promise resolving to whether the copy succeeded.
  // navigator.clipboard only exists in secure contexts (https / localhost),
  // so fall back to a hidden textarea + execCommand (e.g. when opened via LAN IP).
  const handleCopyPgn = useCallback(async () => {
    const text = gameReference.current.pgn();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (error) {
      console.error(error);
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (error) {
      console.error(error);
      return false;
    }
  }, []);

  // ── Load endgame scenario ────────────────────────────────────────────────
  const handleLoadEndgameScenario = useCallback(
    ({ fen: scenarioFen, playerColor: pc }) => {
      setOpponent("engine");
      setPlayerColor(pc);
      setBoardOrientation(pc);
      handleLoadPosition({ type: "fen", fen: scenarioFen });
    },
    [handleLoadPosition],
  );

  // ── Pre-warm Stockfish ───────────────────────────────────────────────────
  useEffect(() => {
    if (opponent === "engine") {
      getStockfishEngine().init().catch(console.error);
    }
  }, [opponent]);

  // ── Player names shown beside the board ─────────────────────────────────
  // From the loaded PGN's headers when present (chess.js fills missing ones
  // with "?"); otherwise from the current mode.
  const headers = gameReference.current.getHeaders?.() || {};
  const header = (key) =>
    headers[key] && headers[key] !== "?" ? headers[key] : null;
  const fallbackName = (color) => {
    if (opponent === "manual") return color === "w" ? "白方" : "黑方";
    if (color === playerColor[0]) return activeProfileName || "你";
    const level =
      {
        easy: "簡單",
        medium: "中等",
        hard: opponent === "engine" ? "全力" : "困難",
      }[difficulty] ?? difficulty.replace("elo-", "Elo ");
    return `${opponent === "engine" ? "Stockfish" : "AI"}（${level || difficulty}）`;
  };
  const playerNames = {
    w: { name: header("White") || fallbackName("w"), elo: header("WhiteElo") },
    b: { name: header("Black") || fallbackName("b"), elo: header("BlackElo") },
  };

  // ── Coached play: auto-save every game with the coach's log ─────────────
  // One record per coached game (a new one after each reset / New Game),
  // updated after every coached move, so mistakes, hints and take-backs are
  // kept for review in Saved Games. Not cancelled on unmount or exit, so the
  // last move still gets saved.
  const coachedSessionReference = useRef(null);
  const coachedSaveTimerReference = useRef(null);
  const sparringLog = sparring.log;

  // ── Coached play: file each finished game in the Game Archive ───────────
  // When a coached game ends — mate or draw, a New Game, or coached play
  // switched off — it's analyzed in the background (on its own engine) and
  // archived with every logged mistake, taken back or not, so they count
  // toward the Weakness Dashboard and the Tactics Notebook. Jobs run one at
  // a time; the same state of a game is never archived twice.
  const latestCoachedRecordReference = useRef(null);
  const coachedArchiveQueueReference = useRef(Promise.resolve());
  const coachedArchivedKeysReference = useRef(new Map()); // record id → key
  const archiveCoachedInBackground = useCallback((record) => {
    if (!shouldAutoArchive(record)) return;
    const key = archiveKeyOf(record);
    const archivedKeys = coachedArchivedKeysReference.current;
    if (archivedKeys.get(record.id) === key) return;
    archivedKeys.set(record.id, key);
    coachedArchiveQueueReference.current = coachedArchiveQueueReference.current
      .then(() => useGameArchiveStore.getState().archiveCoachedGame(record))
      .catch((error) => {
        archivedKeys.delete(record.id);
        console.error("Coached game archive failed:", error);
      });
  }, []);

  useEffect(() => {
    if (!sparringOn || sparringLog.length === 0) {
      // The coached game just ended (reset, New Game, coached play off).
      if (coachedSessionReference.current) {
        archiveCoachedInBackground(latestCoachedRecordReference.current);
      }
      coachedSessionReference.current = null;
      latestCoachedRecordReference.current = null;
      return;
    }
    coachedSessionReference.current ??= {
      id: `coached-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      startedAt: Date.now(),
    };
    const session = coachedSessionReference.current;
    const record = buildCoachedRecord({
      ...session,
      game: gameReference.current,
      moveHistory,
      log: sparringLog,
      opponentMode: sparringOpponent,
      opponentLabel:
        sparringOpponent === "self"
          ? "我自己下"
          : fallbackName(playerColor === "white" ? "b" : "w"),
      playerColor,
      difficulty,
      boardOrientation,
      white: playerNames.w.name,
      black: playerNames.b.name,
      profileId: useProfileStore.getState().activeProfileId ?? null,
    });
    latestCoachedRecordReference.current = record;
    clearTimeout(coachedSaveTimerReference.current);
    coachedSaveTimerReference.current = setTimeout(() => {
      upsertGame(record).catch((error) =>
        console.error("Coached game auto-save failed:", error),
      );
    }, 800);
  }, [sparringOn, sparringLog, moveHistory]); // eslint-disable-line react-hooks/exhaustive-deps

  // The game ended on the board (mate, stalemate, draw). Runs after the
  // save effect above, so the record already has the final move.
  const sparringPhase = sparring.phase;
  useEffect(() => {
    if (sparringOn && sparringPhase === "over") {
      archiveCoachedInBackground(latestCoachedRecordReference.current);
    }
  }, [sparringOn, sparringPhase, moveHistory, archiveCoachedInBackground]);

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-screen">
      <ControlBar
        onManageProfiles={() => setProfilesOpen(true)}
        isLiveMode={isLiveMode}
        onToggleLiveMode={setIsLiveMode}
        onNewGame={handleNewGame}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenSavedGames={() => setSavedGamesOpen(true)}
        onOpenGameArchive={() => setArchiveOpen(true)}
        onOpenWeaknessDashboard={() => setWeaknessDashboardOpen(true)}
        onOpenTacticsNotebook={() => setTacticsNotebookOpen(true)}
        onOpenOpeningTrainer={() => setOpeningTrainerOpen(true)}
        onOpenLichess={handleOpenLichess}
        opponent={opponent}
        onOpponentChange={(next) => {
          setOpponent(next);
          // Elo targets only exist for Stockfish.
          if (next !== "engine" && difficulty.startsWith("elo-")) {
            setDifficulty("hard");
          }
        }}
        difficulty={difficulty}
        onDifficultyChange={setDifficulty}
        isDarkMode={isDarkMode}
        onToggleDarkMode={toggleDarkMode}
        isGameInProgress={moveHistory.length > 0}
        onSetPosition={() => setPositionSetupOpen(true)}
        onOpenPuzzles={() => setPuzzleOpen(true)}
        onOpenOpeningDrill={() => setOpeningDrillOpen(true)}
        onOpenEndgame={() => setEndgameOpen(true)}
        onOpenOpeningStats={() => setOpeningStatsOpen(true)}
        clockEnabled={clockEnabled}
        clockTimeControl={clockTimeControl}
        onToggleClock={() => setClockEnabled((enabled) => !enabled)}
        onSetTimeControl={setClockTimeControl}
      />

      <div className="grid grid-cols-[220px_1fr_380px] flex-1 overflow-hidden">
        <div className="min-w-0 min-h-0">
          <MoveHistorySidebar
            game={gameReference.current}
            moveHistory={moveHistory}
            evalScore={displayEval}
            moveQuality={moveQuality}
            showEvalBar={showEvalBar && !sparringOn}
            showMoveFeedback={showMoveFeedback && !sparringOn}
            viewIndex={viewIndex}
            onJumpToMove={handleJumpToMove}
            onExitReview={handleExitReview}
            onNavigateBack={handleNavigateBack}
            onNavigateForward={handleNavigateForward}
            onFlipBoard={() =>
              setBoardOrientation((o) => (o === "white" ? "black" : "white"))
            }
            onUndo={sparringOn ? handleSparringRetry : handleUndo}
            onCopyPgn={handleCopyPgn}
            isAnalyzing={isAnalyzing}
            analysisProgress={analysisProgress}
            gameReport={gameReport}
            onViewReport={() => setGameReportOpen(true)}
            onAnalyzeGame={() => triggerPostGameAnalysis(moveHistory)}
            clockEnabled={clockEnabled}
            timeWhite={clock.timeWhite}
            timeBlack={clock.timeBlack}
            currentTurn={gameReference.current.turn()}
            clockFlagged={clock.flagged}
          />
        </div>

        <div className="flex items-center justify-center bg-background overflow-hidden p-4">
          <BoardPanel
            playerNames={playerNames}
            game={displayBoardGame}
            onMove={handleMove}
            lastMoveSquares={displayBoardLastMove}
            isAIThinking={isAIThinking && !trainingBoard.isTrainingActive}
            boardOrientation={displayBoardOrientation}
            isReviewMode={viewIndex !== null && !trainingBoard.isTrainingActive}
            arrows={displayBoardArrows}
            reviewMark={displayBoardReviewMark}
            premove={premove}
            playerColor={playerColor}
            onPlayerColorChange={handlePlayerColorChange}
            isGameInProgress={moveHistory.length > 0}
            onCancelPremove={() => {
              setPremove(null);
              premoveReference.current = null;
            }}
          />
        </div>

        <div className="min-w-0 min-h-0">
          {!isLiveMode ? (
            <TrainingPanel
              onBoardUpdate={handleTrainingBoardUpdate}
              onRegisterMoveHandler={handleRegisterMoveHandler}
              messages={messages}
              onSendMessage={handleSendMessage}
              isLoading={isLoading}
              onAskAI={handleAskAI}
              onLearnWithAI={handleLearnWithAI}
              tokenStats={tokenStats}
              setMessages={setMessages}
            />
          ) : sparringOn ? (
            <SparringPanel
              sparring={sparring}
              game={gameReference.current}
              opponentLabel={
                sparringOpponent === "self"
                  ? "我自己下"
                  : fallbackName(playerColor === "white" ? "b" : "w")
              }
              opponentMode={sparringOpponent}
              onOpponentModeChange={handleSparringOpponentChange}
              playerColor={playerColor}
              onPlayerColorChange={handleSparringSideChange}
              isReviewing={viewIndex !== null}
              onRetry={handleSparringRetry}
              onExitReview={handleExitReview}
              onExit={handleStopSparring}
            />
          ) : (
            <div className="flex flex-col h-full">
              <button
                type="button"
                onClick={handleStartSparring}
                className="shrink-0 flex items-center justify-center gap-1.5 px-3 py-2 border-b border-l border-border bg-primary/10 hover:bg-primary/20 text-xs font-semibold text-primary transition-colors"
                title="和 Stockfish 下棋：隱藏評估，教練只在關鍵時刻提問"
              >
                {viewIndex === null
                  ? "🎯 開始陪練模式"
                  : "🎯 從這個局面開始陪練"}
              </button>
              {/* Collapsing the chat hands its space to Position Insights. */}
              <div
                className={`flex flex-col ${chatCollapsed ? "flex-1 min-h-0" : "shrink-0 max-h-[45%]"}`}
              >
                <PositionInsightsPanel
                  fen={displayFen}
                  evalScore={displayEval}
                />
              </div>
              <div className={chatCollapsed ? "shrink-0" : "flex-1 min-h-0"}>
                <ChatPanel
                  collapsed={chatCollapsed}
                  onToggleCollapsed={toggleChatCollapsed}
                  messages={messages}
                  onSendMessage={handleSendMessage}
                  isLoading={isLoading}
                  coachMode={coachMode}
                  onCoachModeChange={setCoachMode}
                  isLiveMode={isLiveMode}
                  onEngineAnalyze={handleEngineAnalyze}
                  onEngineBestMove={handleEngineBestMove}
                  onEngineHint={handleEngineHint}
                  onThinkLikeGM={() => {
                    setCoachMode("ai");
                    handleThinkLikeGM(moveHistory.map((m) => m.san));
                  }}
                  onAskAI={handleAskAI}
                  onLearnWithAI={handleLearnWithAI}
                  tokenStats={tokenStats}
                  showEngineLines={showEngineLines}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Dialogs & Overlays */}
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        showEvalBar={showEvalBar}
        onShowEvalBarChange={setShowEvalBar}
        showEngineLines={showEngineLines}
        onShowEngineLinesChange={setShowEngineLines}
        showSuggestionArrow={showSuggestionArrow}
        onShowSuggestionArrowChange={setShowSuggestionArrow}
        showMoveFeedback={showMoveFeedback}
        onShowMoveFeedbackChange={setShowMoveFeedback}
        allDisplayOn={allDisplayOn}
        onToggleAllDisplay={toggleAllDisplay}
      />

      <GameReportDialog
        open={gameReportOpen}
        onOpenChange={setGameReportOpen}
        report={gameReport}
        moveHistory={moveHistory}
        onJumpToMove={handleJumpToMove}
        onReviewBlunders={() => setBlunderReviewOpen(true)}
      />

      {blunderReviewOpen && gameReport?.blunders?.length > 0 && (
        <BlunderReviewMode
          blunders={gameReport.blunders}
          onClose={() => setBlunderReviewOpen(false)}
        />
      )}

      <PositionSetupDialog
        open={positionSetupOpen}
        onOpenChange={setPositionSetupOpen}
        onLoadPosition={handleLoadPosition}
      />

      <SavedGamesDialog
        open={savedGamesOpen}
        onClose={() => setSavedGamesOpen(false)}
        onLoadGame={handleLoadGame}
        onPracticeMoment={handlePracticeCoachedMoment}
        currentGameSnapshot={getCurrentSnapshot()}
      />

      <GameArchiveDialog
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        onLoadPosition={(pos) => {
          handleLoadPosition(pos);
          setArchiveOpen(false);
        }}
        onPractice={(quizzes) => {
          setCustomPuzzleSet(quizzes);
          setArchiveOpen(false);
          setPuzzleOpen(true);
        }}
      />

      <ProfileManagerDialog
        open={profilesOpen}
        onOpenChange={setProfilesOpen}
      />

      <WeaknessDashboardDialog
        open={weaknessDashboardOpen}
        onClose={() => setWeaknessDashboardOpen(false)}
        onManageProfiles={() => {
          setWeaknessDashboardOpen(false);
          setProfilesOpen(true);
        }}
        onPracticeTheme={(theme) => {
          // Prefer the player's own real mistakes for this theme (Tactics
          // Notebook) over the generic curated catalog when any exist.
          const ownCards = tacticCards.filter((c) => c.puzzleTheme === theme);
          setWeaknessDashboardOpen(false);
          if (ownCards.length > 0) {
            setCustomPuzzleSet(ownCards.map(toQuiz));
          } else {
            setInitialPuzzleTheme(theme);
          }
          setPuzzleOpen(true);
        }}
      />

      <TacticsNotebookDialog
        open={tacticsNotebookOpen}
        onClose={() => setTacticsNotebookOpen(false)}
        onPractice={(quizzes) => {
          setCustomPuzzleSet(quizzes);
          setTacticsNotebookOpen(false);
          setPuzzleOpen(true);
        }}
        onSpar={handleSparFromCard}
      />

      {puzzleOpen && (
        <PuzzleMode
          onClose={() => {
            setPuzzleOpen(false);
            setInitialPuzzleTheme(null);
            setCustomPuzzleSet(null);
          }}
          initialTheme={initialPuzzleTheme}
          customQuizzes={customPuzzleSet}
          onQuizResult={customPuzzleSet ? recordReviewResult : null}
        />
      )}
      {openingDrillOpen && (
        <OpeningDrillMode onClose={() => setOpeningDrillOpen(false)} />
      )}
      {openingTrainerOpen && (
        <OpeningTrainerMode
          onClose={() => setOpeningTrainerOpen(false)}
          onBack={() => setOpeningTrainerOpen(false)}
          onContinueInCoachedPlay={handleSparFromOpening}
        />
      )}
      {endgameOpen && (
        <EndgameMode
          onClose={() => setEndgameOpen(false)}
          onLoadScenario={handleLoadEndgameScenario}
        />
      )}
      <OpeningStatsPanel
        open={openingStatsOpen}
        onClose={() => setOpeningStatsOpen(false)}
      />
    </div>
  );
};

export default App;
