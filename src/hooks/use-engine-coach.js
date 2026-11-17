import { Chess } from "chess.js";
import { useRef, useCallback } from "react";

import {
  getApiKey,
  getGoogleApiKey,
  getGoogleModel,
  getModel,
  getProvider,
} from "@/hooks/use-ai-chat";
import { getGMThoughtProcess } from "@/lib/ai";
import { analyzeFullGame, getAnalysisDepth } from "@/lib/analyzer";
import {
  buildAnalysisMessage,
  buildBestMoveCard,
  buildHintCard,
  buildLiveAnalysisMessage,
  fmtScore,
  pvToSan,
} from "@/lib/chess-helpers";
import { buildMyMoveCard, buildThreatCard } from "@/lib/intelligence";
import { buildCoachInsights, classifyLineMotifs } from "@/lib/position-coach";
import { getStockfishEngine } from "@/lib/stockfish";

// Best-move arrow (green) + anticipated-reply arrow (blue) from a PV.
const buildArrowsFromPv = (pv) => {
  const arrows = [];
  if (pv?.[0]?.length >= 4) {
    arrows.push({
      startSquare: pv[0].slice(0, 2),
      endSquare: pv[0].slice(2, 4),
      color: "#22c55e",
    });
  }
  if (pv?.[1]?.length >= 4) {
    arrows.push({
      startSquare: pv[1].slice(0, 2),
      endSquare: pv[1].slice(2, 4),
      color: "#3b82f6",
    });
  }
  return arrows;
};

const toMoveBullet = (move) =>
  `- **${move.move}** (${move.verdict}): ${move.idea}`;

const toLineBullet = (line) => {
  const sequence = (line.sequence || []).join(" ");
  const suffix = line.eval ? ` [${line.eval}]` : "";
  const verdict = line.verdict ? ` - ${line.verdict}` : "";
  return `- ${sequence}${suffix}${verdict}`;
};

const buildGMMarkdownFromAI = (gmData, fen, showEngineLines = true) => {
  const sections = ["# Think Like a GM"];

  if (gmData.positionLabel) {
    sections.push(`**Position:** ${gmData.positionLabel}`);
  }

  sections.push(`**FEN:** \`${fen}\``);

  if (gmData.step1?.points?.length) {
    sections.push(
      "",
      `## ${gmData.step1.title || "What's Happening?"}`,
      ...gmData.step1.points.map((point) => `- ${point}`),
    );
  }

  if (showEngineLines && gmData.step2?.moves?.length) {
    sections.push(
      "",
      `## ${gmData.step2.title || "Candidate Moves"}`,
      ...gmData.step2.moves.map(toMoveBullet),
    );
  }

  if (showEngineLines && gmData.step3?.lines?.length) {
    sections.push(
      "",
      `## ${gmData.step3.title || "Calculation"}`,
      ...gmData.step3.lines.map(toLineBullet),
    );
  }

  if (gmData.step4) {
    const immediate = gmData.step4.immediate || [];
    const longTerm = gmData.step4.longTerm || [];
    sections.push("", `## ${gmData.step4.title || "The Plan"}`);

    if (immediate.length) {
      sections.push("### Immediate", ...immediate.map((point) => `- ${point}`));
    }

    if (longTerm.length) {
      sections.push(
        "",
        "### Long-term",
        ...longTerm.map((point) => `- ${point}`),
      );
    }
  }

  if (gmData.bestMove) {
    sections.push(
      "",
      `## Best Move: \`${gmData.bestMove}\``,
      gmData.bestMoveReason || "This move best matches the engine's top line.",
    );
  }

  return sections.join("\n");
};

const buildGMMarkdownFromEngine = (
  fen,
  moveHistorySan,
  result,
  showEngineLines = true,
) => {
  const position = new Chess(fen);
  const isWhiteToMove = position.turn() === "w";
  const sideToMove = isWhiteToMove ? "White" : "Black";
  const sideToMoveZh = isWhiteToMove ? "白方" : "黑方";
  const overallEval = fmtScore(
    result.scoreCp,
    result.isMate,
    result.mateIn,
    isWhiteToMove,
  );
  const lines = result.lines
    .slice(0, 3)
    .map((line, index) => {
      const sanMoves = pvToSan(fen, line.pv || []).slice(0, 6);
      const evalString = line.isMate
        ? `Mate in ${Math.abs(line.mateIn)}`
        : line.scoreCp !== null
          ? `${line.scoreCp >= 0 ? "+" : ""}${(line.scoreCp / 100).toFixed(2)}`
          : "?";
      const motifs = classifyLineMotifs(fen, line.pv || []);

      return {
        label:
          index === 0
            ? "Best line 最佳線"
            : `Alternative ${index} 替代線 ${index}`,
        moves: sanMoves,
        evalString,
        motifs,
      };
    })
    .filter((line) => line.moves.length > 0);

  const bestLine = lines[0];
  const bestMove = bestLine?.moves[0] || "No legal move";
  const moveHistoryText =
    moveHistorySan.length > 0
      ? moveHistorySan.join(" ")
      : "No moves yet 尚無走法";
  const bestLineText = bestLine
    ? bestLine.moves.join(" ")
    : "No principal variation available. 沒有可用的推薦線。";
  const runnerUp = lines[1];
  const comparison = runnerUp
    ? `跟 ${runnerUp.moves[0]} 相比，Stockfish 認為主要線的評估更好。（Compared with ${runnerUp.moves[0]}, Stockfish keeps a stronger evaluation in the main line.）`
    : `Stockfish 的主要線是 ${bestLineText}。（Stockfish's main line is ${bestLineText}.）`;
  const bestMoveMotifs = bestLine?.motifs || [];
  const bestMoveReason = bestMoveMotifs.length
    ? `走 ${bestMove}——它${bestMoveMotifs.join("且")}，導向 Stockfish 的最佳延續：${bestLineText}。（Play ${bestMove} — it ${bestMoveMotifs.join(" and ")}, leading to Stockfish's top continuation: ${bestLineText}.）`
    : `走 ${bestMove}，因為它導向 Stockfish 的最佳延續：${bestLineText}。（Play ${bestMove} because it leads to Stockfish's top continuation: ${bestLineText}.）`;

  const { assessment, attackTargets, watchOutFor } = buildCoachInsights(fen);

  return [
    "# Think Like a GM 像大師一樣思考",
    `**Moves so far 目前走法：** ${moveHistoryText}`,
    `**FEN:** \`${fen}\``,
    `**Side to move 該誰走：** ${sideToMove}（${sideToMoveZh}）`,
    `**Evaluation 評估：** ${overallEval}`,
    "",
    "## Position Assessment 局面評估",
    ...assessment.map((note) => `- ${note}`),
    "",
    "## Where to Attack 該攻哪裡",
    ...(attackTargets.length
      ? attackTargets.map((note) => `- ${note}`)
      : [
          "- 目前沒有明確的弱點可以攻擊——先改善你最沒用的棋子，慢慢累積優勢。（No concrete weaknesses to target yet — focus on improving your worst-placed piece and building pressure.）",
        ]),
    "",
    "## What to Watch For 該注意什麼",
    ...(watchOutFor.length
      ? watchOutFor.map((note) => `- ${note}`)
      : [
          "- 目前沒有緊急狀況——每次對手走完都要檢查有沒有將軍、吃子、威脅。（Nothing urgent right now — keep scanning for checks, captures, and threats after every opponent move.）",
        ]),
    "",
    "## Plan 計畫",
    `先計算${sideToMoveZh}的強制性走法，再跟引擎的最佳延續比較後再下決定。（Start by calculating forcing moves for ${sideToMove.toLowerCase()}, then compare them against the engine's top continuation before committing.）`,
    comparison,
    ...(showEngineLines
      ? [
          "",
          "## Candidate Moves 候選著法",
          ...lines.map((line) => {
            const [firstMove = "No move 沒有走法"] = line.moves;
            const motifSuffix = line.motifs.length
              ? ` — ${line.motifs.join(", ")}`
              : "";
            return `- **${firstMove}** (${line.label}, eval ${line.evalString}): ${line.moves.join(" ")}${motifSuffix}`;
          }),
        ]
      : []),
    "",
    `## Best Move 最佳著法: \`${bestMove}\``,
    bestMoveReason,
  ].join("\n");
};

/**
 * Handles all Stockfish/engine analysis interactions:
 * - eval bar updates
 * - live analysis after moves
 * - manual analyze / best-move / hint requests
 * - post-game full analysis
 */
/**
 * Stockfish scores are from the side to move; the eval bar wants White's
 * view as { cp, mate }. Returns null when the result has no score (e.g. a
 * checkmated position, where Stockfish prints no PV).
 */
const toWhiteScore = (result, fen) => {
  const sign = fen.split(" ")[1] === "b" ? -1 : 1;
  if (result?.isMate && result.mateIn !== null) {
    return { cp: null, mate: sign * result.mateIn };
  }
  if (result?.scoreCp !== null && result?.scoreCp !== undefined) {
    return { cp: sign * result.scoreCp, mate: null };
  }
  return null;
};

const useEngineCoach = ({
  gameRef,
  setMessages,
  setEvalScore,
  setIsLoading,
  setBestMoveArrows,
  setIsAnalyzing,
  setAnalysisProgress,
  setGameReport,
  setGameReportOpen,
  showMoveFeedback = true,
  showEngineLines = true,
}) => {
  const messageSeedReference = useRef(0);
  const isAnalyzingReference = useRef(false);

  const evalCacheReference = useRef(new Map()); // fen → White-perspective score

  // ── Apply White-perspective eval score ──────────────────────────────────
  const applyEvalScore = useCallback(
    (result, fen) => {
      const score = toWhiteScore(result, fen);
      if (score) setEvalScore(score);
    },
    [setEvalScore],
  );

  // ── Evaluate an arbitrary position (Review Mode) ──────────────────────
  // Cached per FEN so scrubbing back and forth doesn't re-run the engine.
  // Note: this aborts whatever the engine is running, so callers must only
  // use it while the engine is otherwise idle.
  const evaluatePosition = useCallback(async (fen) => {
    const cache = evalCacheReference.current;
    if (cache.has(fen)) return cache.get(fen);
    const result = await getStockfishEngine().analyze(fen, 12, 1);
    const score = toWhiteScore(result, fen);
    if (score) cache.set(fen, score);
    return score;
  }, []);

  // ── Lightweight eval bar update after every move ──────────────────────
  const updateEvalBar = useCallback(
    (fen) => {
      const sf = getStockfishEngine();
      sf.analyze(fen, 10, 1)
        .then((result) => applyEvalScore(result, fen))
        .catch(() => {
          /* silent */
        });
    },
    [applyEvalScore],
  );

  // ── Intelligence: analyze player's move vs Stockfish best ────────────
  const engineLiveAnalyzePlayerMove = useCallback(
    async (preFen, moveSan, postFen) => {
      const sf = getStockfishEngine();
      const userElo = Number.parseInt(
        localStorage.getItem("chess-coach-elo") || "1000",
        10,
      );
      const seed = messageSeedReference.current++;
      try {
        const preResult = await sf.analyze(preFen, 14, 1);
        const postResult = await sf.analyze(postFen, 10, 1);
        applyEvalScore(postResult, postFen);
        if (!showMoveFeedback) return;
        const card = buildMyMoveCard(
          preFen,
          moveSan,
          preResult,
          postResult,
          userElo,
          seed,
        );
        setMessages((previous) => [
          ...previous,
          { role: "assistant", content: card, type: "my-move-analysis" },
        ]);
      } catch {
        updateEvalBar(postFen);
      }
    },
    [applyEvalScore, updateEvalBar, setMessages, showMoveFeedback],
  );

  // ── Intelligence: detect threats after opponent's move ────────────────
  const runThreatDetection = useCallback(
    (game, opponentColor, lastMoveTo, moveSan, moveHistorySans) => {
      if (!showMoveFeedback) return;
      const seed = messageSeedReference.current++;
      try {
        const card = buildThreatCard(
          game,
          opponentColor,
          lastMoveTo,
          moveSan,
          seed,
          moveHistorySans,
        );
        if (card) {
          setMessages((previous) => [
            ...previous,
            { role: "assistant", content: card, type: "threat-card" },
          ]);
        }
      } catch {
        /* silent */
      }
    },
    [setMessages, showMoveFeedback],
  );

  // ── Manual: Analyze position ─────────────────────────────────────────
  const handleEngineAnalyze = useCallback(async () => {
    setMessages((previous) => [
      ...previous,
      { role: "user", content: "🔍 Analyze position", type: "engine-query" },
    ]);
    setIsLoading(true);
    try {
      const sf = getStockfishEngine();
      const fen = gameRef.current.fen();
      const result = await sf.analyze(fen, 18, 3);
      applyEvalScore(result, fen);
      const content = buildAnalysisMessage(result, fen, { showEngineLines });
      setMessages((previous) => [
        ...previous,
        { role: "assistant", content, type: "engine" },
      ]);
      setBestMoveArrows(buildArrowsFromPv(result.pv));
    } catch (error) {
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: `Engine error: ${error.message}`,
          type: "engine",
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  }, [
    gameRef,
    applyEvalScore,
    setMessages,
    setIsLoading,
    showEngineLines,
    setBestMoveArrows,
  ]);

  // ── Manual: Best Move ────────────────────────────────────────────────
  const handleEngineBestMove = useCallback(async () => {
    setMessages((previous) => [
      ...previous,
      { role: "user", content: "💡 Best Move", type: "engine-query" },
    ]);
    setIsLoading(true);
    try {
      const sf = getStockfishEngine();
      const fen = gameRef.current.fen();
      const result = await sf.analyze(fen, 15, 1);
      applyEvalScore(result, fen);
      messageSeedReference.current++;
      const card = buildBestMoveCard(result, fen);
      if (card) {
        setMessages((previous) => [
          ...previous,
          { role: "assistant", content: card, type: "best-move-card" },
        ]);
        setBestMoveArrows(buildArrowsFromPv(result.pv));
      } else {
        setMessages((previous) => [
          ...previous,
          {
            role: "assistant",
            content: "No legal moves in this position.",
            type: "engine",
          },
        ]);
      }
    } catch (error) {
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: `Engine error: ${error.message}`,
          type: "engine",
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  }, [gameRef, applyEvalScore, setBestMoveArrows, setMessages, setIsLoading]);

  // ── Manual: Hint ─────────────────────────────────────────────────────
  const handleEngineHint = useCallback(async () => {
    setMessages((previous) => [
      ...previous,
      { role: "user", content: "🎯 Hint", type: "engine-query" },
    ]);
    setIsLoading(true);
    try {
      const sf = getStockfishEngine();
      const fen = gameRef.current.fen();
      const result = await sf.analyze(fen, 12, 1);
      const seed = messageSeedReference.current++;
      const card = buildHintCard(result, fen, seed);
      setMessages((previous) => [
        ...previous,
        { role: "assistant", content: card, type: "hint-card" },
      ]);
    } catch (error) {
      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: `Engine error: ${error.message}`,
          type: "engine",
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  }, [gameRef, setMessages, setIsLoading]);

  // ── Post-game: Full analysis ───────────────────────────────────────────
  const triggerPostGameAnalysis = useCallback(
    async (history) => {
      if (isAnalyzingReference.current || (history?.length ?? 0) < 4) return;
      isAnalyzingReference.current = true;
      setIsAnalyzing(true);
      setAnalysisProgress(0);
      setGameReport(null);
      try {
        const report = await analyzeFullGame(
          history,
          getAnalysisDepth(),
          (done, total) =>
            setAnalysisProgress(Math.round((done / total) * 100)),
        );
        if (report) {
          setGameReport(report);
          setGameReportOpen(true);
        }
      } catch (error) {
        console.error("Post-game analysis failed:", error);
      } finally {
        setIsAnalyzing(false);
        isAnalyzingReference.current = false;
      }
    },
    [setIsAnalyzing, setAnalysisProgress, setGameReport, setGameReportOpen],
  );

  // ── Live: engine analysis after move (used in live mode) ─────────────
  const engineLiveAnalyze = useCallback(
    (fen, lastMoveSan) => {
      const sf = getStockfishEngine();
      sf.analyze(fen, 12, 1)
        // eslint-disable-next-line promise/always-return
        .then((result) => {
          applyEvalScore(result, fen);
          const content = buildLiveAnalysisMessage(result, fen, lastMoveSan);
          setMessages((previous) => [
            ...previous,
            { role: "assistant", content, type: "engine" },
          ]);
        })
        .catch(() => {
          /* silent */
        });
    },
    [applyEvalScore, setMessages],
  );

  // ── Think Like a GM ─────────────────────────────────────────────────────
  const handleThinkLikeGM = useCallback(
    async (moveHistorySan = []) => {
      setMessages((previous) => [
        ...previous,
        {
          role: "user",
          content: "Think like a GM",
        },
      ]);
      setIsLoading(true);
      try {
        const sf = getStockfishEngine();
        const fen = gameRef.current.fen();

        // Deep MultiPV analysis — 3 lines at depth 18
        const result = await sf.analyze(fen, 18, 3);
        applyEvalScore(result, fen);

        // Enrich each line with SAN moves for the AI prompt
        const enrichedLines = result.lines.map((l) => ({
          ...l,
          sanMoves: pvToSan(fen, l.pv),
        }));

        // Use whichever AI provider is selected in Settings.
        const provider = getProvider();
        const apiKey = provider === "google" ? getGoogleApiKey() : getApiKey();
        const model = provider === "google" ? getGoogleModel() : getModel();
        const elo = Number.parseInt(
          localStorage.getItem("chess-coach-elo") || "1000",
          10,
        );

        let content = buildGMMarkdownFromEngine(
          fen,
          moveHistorySan,
          result,
          showEngineLines,
        );

        if (apiKey) {
          try {
            const gmData = await getGMThoughtProcess({
              fen,
              stockfishLines: enrichedLines,
              moveHistorySan,
              elo,
              apiKey,
              model,
              provider,
            });

            content = buildGMMarkdownFromAI(gmData, fen, showEngineLines);
          } catch {
            // Fall back to engine-authored markdown if the AI formatter fails.
          }
        }

        setMessages((previous) => [
          ...previous,
          {
            role: "assistant",
            content,
          },
        ]);
        setBestMoveArrows(buildArrowsFromPv(result.pv));
      } catch (error) {
        setMessages((previous) => [
          ...previous,
          {
            role: "assistant",
            content: `# Think Like a GM\n\nUnable to calculate the GM plan right now: ${error.message}`,
          },
        ]);
      } finally {
        setIsLoading(false);
      }
    },
    [
      gameRef,
      applyEvalScore,
      setMessages,
      setIsLoading,
      showEngineLines,
      setBestMoveArrows,
    ],
  );

  return {
    applyEvalScore,
    updateEvalBar,
    evaluatePosition,
    engineLiveAnalyze,
    engineLiveAnalyzePlayerMove,
    runThreatDetection,
    handleEngineAnalyze,
    handleEngineBestMove,
    handleEngineHint,
    handleThinkLikeGM,
    triggerPostGameAnalysis,
    isAnalyzingRef: isAnalyzingReference,
  };
};

export default useEngineCoach;
