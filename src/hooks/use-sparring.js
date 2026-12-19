import { Chess } from "chess.js";
import { useCallback, useEffect, useRef, useState } from "react";

import { pvToSan } from "@/lib/chess-helpers";
import {
  assessCriticalMoment,
  assessPlayedMove,
  buildHints,
  shouldOfferTakeback,
} from "@/lib/critical-moment";
import { StockfishEngine } from "@/lib/stockfish";

// Enough to rank candidate moves reliably in the browser's single-threaded
// engine without making the student wait.
const DEPTH = 14;
const MULTI_PV = 3;

/**
 * Coached play ("陪練"): the coach stays quiet, checks every position the
 * student is about to move in, and only interrupts when it's critical
 * (asking for threats and candidate moves first). After each move it scores
 * the cost; a mistake or blunder pauses the game and offers a take-back.
 *
 * Runs its own Stockfish worker so it never cancels the opponent engine's
 * search on the shared one.
 *
 * Phases: idle → analyzing → your-turn | critical → checking →
 *   (feedback →) opponent → analyzing … → over
 */
const useSparring = () => {
  const engineReference = useRef(null);
  const [phase, setPhase] = useState("idle");
  const [critical, setCritical] = useState(null); // assessCriticalMoment result
  const [isRetry, setIsRetry] = useState(false);
  const [result, setResult] = useState(null); // last reviewed move
  const [log, setLog] = useState([]);
  const [thoughts, setThoughts] = useState("");
  // Escalating hints for the current turn; hintLevel = how many are shown.
  const [hints, setHints] = useState([]);
  const [hintLevel, setHintLevel] = useState(0);
  const hintLevelReference = useRef(0);
  useEffect(() => {
    hintLevelReference.current = hintLevel;
  }, [hintLevel]);
  // Whether the student opened the "where do I start" scan this turn.
  const [scanShown, setScanShown] = useState(false);
  const scanShownReference = useRef(false);
  useEffect(() => {
    scanShownReference.current = scanShown;
  }, [scanShown]);
  // The opponent's move that led to the current turn (for the AI guide).
  const [lastOpponentSan, setLastOpponentSan] = useState(null);

  // The position the student is about to move in, with its analysis.
  const turnReference = useRef({ fen: null, promise: null, lines: null });
  const decisionReference = useRef(null);
  const thoughtsReference = useRef("");
  useEffect(() => {
    thoughtsReference.current = thoughts;
  }, [thoughts]);

  const engine = () => {
    if (!engineReference.current) {
      engineReference.current = new StockfishEngine();
    }
    return engineReference.current;
  };

  useEffect(
    () => () => {
      engineReference.current?.destroy();
      engineReference.current = null;
    },
    [],
  );

  /** The student is to move in `fen`: analyze it and decide whether to interrupt. */
  const startTurn = useCallback(async (fen, opponentSan = null) => {
    setPhase("analyzing");
    setIsRetry(false);
    setThoughts("");
    setHints([]);
    setHintLevel(0);
    setScanShown(false);
    setLastOpponentSan(opponentSan);
    const promise = engine().analyze(fen, DEPTH, MULTI_PV);
    turnReference.current = { fen, promise, lines: null };
    try {
      const { lines } = await promise;
      if (turnReference.current.fen !== fen) return; // superseded
      turnReference.current.lines = lines;
      setHints(buildHints(fen, lines[0]?.pv?.[0]));
      const assessment = assessCriticalMoment(lines);
      setCritical(assessment.critical ? assessment : null);
      setPhase(assessment.critical ? "critical" : "your-turn");
    } catch {
      // Aborted by a newer request — that request owns the phase now.
    }
  }, []);

  /**
   * Score the student's move. Resolves "continue" (let the opponent reply)
   * or "takeback" (the caller undoes the move and the student retries).
   */
  const reviewMove = useCallback(
    async ({
      preFen,
      postFen,
      uci,
      san,
      moveNumber,
      side,
      isGameOver,
      line = null,
    }) => {
      setPhase("checking");
      const turn = turnReference.current;
      let lines = turn.fen === preFen ? turn.lines : null;
      if (!lines && turn.fen === preFen && turn.promise) {
        lines = await turn.promise.then((r) => r.lines).catch(() => null);
      }
      if (!lines) {
        lines = (await engine().analyze(preFen, DEPTH, MULTI_PV)).lines;
      }
      const assessment = assessCriticalMoment(lines);

      const checkmated = isGameOver && new Chess(postFen).isCheckmate();
      const afterLine =
        isGameOver || checkmated
          ? null
          : ((await engine().analyze(postFen, DEPTH, 1)).lines[0] ?? null);
      const scored = checkmated
        ? { winBefore: 100, winAfter: 100, drop: 0, verdict: "best" }
        : assessPlayedMove({ beforeLines: lines, afterLine, playedUci: uci });

      const moment = {
        fen: preFen,
        moveNumber,
        side,
        san,
        uci,
        // SAN moves from the game's start to preFen, so a move later undone
        // can still be placed as a variation in the saved PGN.
        line,
        ...scored,
        critical: assessment.critical ? assessment.kind : null,
        bestSan: pvToSan(preFen, lines[0]?.pv?.slice(0, 1))[0] ?? null,
        bestLineSan: pvToSan(preFen, lines[0]?.pv).slice(0, 5),
        refutationSan: afterLine
          ? pvToSan(postFen, afterLine.pv).slice(0, 4)
          : [],
        // Raw engine lines, so the mistake can be tagged by tactic later
        // (mistake-tagger.js) without analyzing the position again.
        bestPv: lines[0]?.pv?.slice(0, 8) ?? [],
        bestIsMate: lines[0]?.isMate ?? false,
        bestMateIn: lines[0]?.mateIn ?? null,
        refutationPv: afterLine?.pv?.slice(0, 8) ?? [],
        resultIsMate: afterLine?.isMate ?? false,
        resultMateIn: afterLine?.mateIn ?? null,
        thoughts: thoughtsReference.current,
        hintsUsed: hintLevelReference.current,
        scanUsed: scanShownReference.current,
        retry: false,
      };
      setResult(moment);
      setLog((previous) => [...previous, moment]);

      if (!isGameOver && shouldOfferTakeback(scored)) {
        setPhase("feedback");
        const choice = await new Promise((resolve) => {
          decisionReference.current = resolve;
        });
        decisionReference.current = null;
        if (choice === "takeback") {
          // Same position again, analysis already in hand.
          turnReference.current = { fen: preFen, promise: null, lines };
          setLog((previous) =>
            previous.map((m, index) =>
              index === previous.length - 1 ? { ...m, retried: true } : m,
            ),
          );
          // Hide the answer until the retry is played.
          setResult(null);
          setIsRetry(true);
          setCritical(assessment.critical ? assessment : null);
          setPhase(assessment.critical ? "critical" : "your-turn");
          return "takeback";
        }
      }
      setPhase(isGameOver ? "over" : "opponent");
      return "continue";
    },
    [],
  );

  /**
   * The student took back their last move (and the opponent's reply) to
   * try again from `fen`: mark that move as retried, hide its answer, and
   * coach the position afresh.
   */
  const retryTurn = useCallback(
    (fen, opponentSan = null) => {
      setLog((previous) => {
        const index = previous.findLastIndex((m) => m.fen === fen);
        return index === -1
          ? previous
          : previous.map((m, index_) =>
              index_ === index ? { ...m, retried: true } : m,
            );
      });
      setResult(null);
      startTurn(fen, opponentSan);
      setIsRetry(true);
    },
    [startTurn],
  );

  /** The other side is to move (the student moves it themself, or the engine does). */
  const awaitOpponent = useCallback(() => setPhase("opponent"), []);

  /** The game ended on the opponent's move. */
  const markOver = useCallback(() => setPhase("over"), []);

  /** Answer the take-back offer. */
  const decide = useCallback((choice) => {
    decisionReference.current?.(choice);
  }, []);

  /** Reset for a new coached game (keeps nothing from the last one). */
  const reset = useCallback(() => {
    decisionReference.current?.("continue");
    turnReference.current = { fen: null, promise: null, lines: null };
    setPhase("idle");
    setCritical(null);
    setResult(null);
    setLog([]);
    setThoughts("");
    setIsRetry(false);
    setHints([]);
    setHintLevel(0);
    setScanShown(false);
  }, []);

  /** Free the engine worker when coached play is switched off. */
  const stop = useCallback(() => {
    reset();
    engineReference.current?.destroy();
    engineReference.current = null;
  }, [reset]);

  /** Reveal the next hint (up to the answer). */
  const nextHint = useCallback(
    () => setHintLevel((level) => Math.min(level + 1, 3)),
    [],
  );

  /** Open the thinking-direction scan (never reveals the move). */
  const showScan = useCallback(() => setScanShown(true), []);

  /** Engine facts about the current turn, for the AI guide. */
  const turnContext = () => ({
    fen: turnReference.current.fen,
    lines: turnReference.current.lines ?? [],
    lastOpponentSan,
  });

  // The answer arrow, once the last hint is revealed.
  const hintArrows =
    hintLevel >= 3 && hints[2]?.arrow
      ? [{ ...hints[2].arrow, color: "#f59e0b" }]
      : [];

  return {
    phase,
    critical,
    isRetry,
    result,
    log,
    thoughts,
    setThoughts,
    startTurn,
    reviewMove,
    decide,
    retryTurn,
    awaitOpponent,
    markOver,
    reset,
    stop,
    hints,
    hintLevel,
    nextHint,
    hintArrows,
    scanShown,
    showScan,
    turnContext,
  };
};

export default useSparring;
