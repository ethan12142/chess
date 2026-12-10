import { Chess } from "chess.js";
import {
  ArrowLeft,
  ArrowLeftRight,
  Eye,
  Lightbulb,
  Pause,
  RefreshCw,
  Sparkles,
  Undo2,
  Swords,
  Users,
  Volume2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Chessboard } from "react-chessboard";
import ReactMarkdown from "react-markdown";

import OpeningProgressPanel from "@/components/opening-progress-panel";
import { Button } from "@/components/ui/button";
import {
  getApiKey,
  getElo,
  getGoogleApiKey,
  getGoogleModel,
  getModel,
  getProvider,
} from "@/hooks/use-ai-chat";
import { pvToSan } from "@/lib/chess-helpers";
import { LICHESS_TOKEN_KEY } from "@/lib/lichess-api";
import { explainOpeningPlan, hintOpeningMove } from "@/lib/opening-plan-ai";
import {
  cardAt,
  cardBranch,
  daysUntilDue,
  dueCards,
  loadPresetProgress,
  onTargetPath,
  pickReviewTarget,
  positionKey,
  recordCorrect,
  recordMistake,
  upsertSession,
  savePresetProgress,
  steerMove,
} from "@/lib/opening-progress";
import {
  centipawnLoss,
  classifyPlayerMove,
  fetchExplorer,
  formatEval,
  gameOverVerdict,
  isOutOfBook,
  MAX_TRAINING_PLY,
  moveStats,
  OPPONENT_STYLES,
  pickOpponentMove,
  pickTrapMove,
  RATING_BANDS,
  resultVerdict,
  scoreToCp,
  TRAINER_PRESETS,
  trapCandidates,
  trapWarning,
} from "@/lib/opening-trainer";
import { buildPositionFeatures } from "@/lib/position-features";
import { loadActiveProfileId, loadProfiles } from "@/lib/profiles";
import { isSpeechSupported, speak, stopSpeaking } from "@/lib/speech";
import { speakableText } from "@/lib/spoken-coach";
import { StockfishEngine } from "@/lib/stockfish";

const CHECK_DEPTH = 13;
const FINAL_DEPTH = 16;
// Trap mode checks several candidate moves per turn: keep each search short.
const TRAP_DEPTH = 10;
const OPPONENT_DELAY_MS = 650;

const SPEED_OPTIONS = [
  { id: "blitz", label: "3–8 分鐘（blitz）" },
  { id: "blitz,rapid", label: "3–25 分鐘（blitz＋rapid）" },
  { id: "rapid", label: "8–25 分鐘（rapid）" },
  { id: "rapid,classical", label: "8 分鐘以上（rapid＋classical）" },
];

const SETTINGS_KEY = "opening-trainer-settings";

const aiSettings = () => {
  const provider = getProvider();
  return provider === "google"
    ? { provider, apiKey: getGoogleApiKey(), model: getGoogleModel() }
    : { provider, apiKey: getApiKey(), model: getModel() };
};

const readStorage = (key) => {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};

const writeStorage = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode / quota: settings just won't persist.
  }
};

const loadSettings = () => {
  try {
    return JSON.parse(readStorage(SETTINGS_KEY) || "{}");
  } catch {
    return {};
  }
};

const VERDICT_STYLE = {
  good: { text: "text-green-300", chip: "border-green-500/40 bg-green-500/10" },
  inaccuracy: {
    text: "text-yellow-300",
    chip: "border-yellow-500/40 bg-yellow-500/10",
  },
  mistake: { text: "text-red-300", chip: "border-red-500/40 bg-red-500/10" },
};

const RESULT_STYLE = {
  advantage: "border-green-500/40 bg-green-500/10 text-green-200",
  solid: "border-green-500/30 bg-green-500/5 text-green-200",
  worse: "border-yellow-500/40 bg-yellow-500/10 text-yellow-200",
  lost: "border-red-500/40 bg-red-500/10 text-red-200",
};

const pct = (value) => `${Math.round(value * 100)}%`;

/** Play/stop button that reads the AI coach's text aloud. */
const SpeakToggle = ({ text }) => {
  const [playing, setPlaying] = useState(false);
  const playingReference = useRef(false);
  // Each play gets an id; a cancelled utterance's late end event is ignored.
  const playIdReference = useRef(0);
  // Unmounting stops only speech this toggle started.
  useEffect(
    () => () => {
      if (playingReference.current) stopSpeaking();
    },
    [],
  );
  if (!isSpeechSupported() || !text) return null;
  const toggle = () => {
    if (playing) {
      playIdReference.current += 1;
      stopSpeaking();
      playingReference.current = false;
      setPlaying(false);
      return;
    }
    playIdReference.current += 1;
    const playId = playIdReference.current;
    playingReference.current = true;
    setPlaying(true);
    speak(speakableText(text), {
      interrupt: true,
      onEnd: () => {
        if (playId !== playIdReference.current) return;
        playingReference.current = false;
        setPlaying(false);
      },
    });
  };
  return (
    <Button size="sm" variant="ghost" onClick={toggle} className="h-7 px-2">
      {playing ? (
        <Pause className="w-3.5 h-3.5 mr-1.5" />
      ) : (
        <Volume2 className="w-3.5 h-3.5 mr-1.5" />
      )}
      {playing ? "停止" : "播放"}
    </Button>
  );
};

const PIECE_NAMES = {
  p: "兵",
  n: "騎士",
  b: "主教",
  r: "城堡",
  q: "皇后",
  k: "國王",
};

/** Name of the piece the engine's best move picks up, for a gentle hint. */
const pieceToMove = (fen, uci) => {
  if (!uci) return "";
  const piece = new Chess(fen).get(uci.slice(0, 2));
  return piece ? PIECE_NAMES[piece.type] : "";
};

/** SAN of a UCI move in a position, or the UCI itself if it doesn't parse. */
const uciToSan = (fen, uci) => {
  if (!uci) return "";
  try {
    const move = new Chess(fen).move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4],
    });
    return move?.san ?? uci;
  } catch {
    return uci;
  }
};

/**
 * Opening practice against a human-like opponent: the opponent's moves are
 * sampled from the Lichess Opening Explorer at a chosen rating band, and
 * Stockfish checks the player's moves until the game leaves book.
 */
export default function OpeningTrainerMode({
  onClose,
  onBack,
  onContinueInCoachedPlay,
}) {
  const [saved] = useState(() => {
    const settings = loadSettings();
    // A preset that no longer exists would show one opening but save another.
    return TRAINER_PRESETS.some((entry) => entry.id === settings.presetId)
      ? settings
      : { ...settings, presetId: undefined };
  });

  const [phase, setPhase] = useState("setup");
  const [presetId, setPresetId] = useState(saved.presetId ?? "qg-white");
  // Saved ids that no longer exist fall back to the defaults.
  const [bandId, setBandId] = useState(
    RATING_BANDS.some((entry) => entry.id === saved.bandId)
      ? saved.bandId
      : "1600-2000",
  );
  const [speedsId, setSpeedsId] = useState(
    SPEED_OPTIONS.some((entry) => entry.id === saved.speedsId)
      ? saved.speedsId
      : "blitz,rapid",
  );
  const [styleId, setStyleId] = useState(
    Object.hasOwn(OPPONENT_STYLES, saved.styleId ?? "")
      ? saved.styleId
      : "mainline",
  );
  const [token, setToken] = useState(() => readStorage(LICHESS_TOKEN_KEY));
  const [tokenDraft, setTokenDraft] = useState("");
  const [editingToken, setEditingToken] = useState(false);
  const [profileId] = useState(() => loadActiveProfileId(loadProfiles()));
  const [progress, setProgress] = useState(() =>
    loadPresetProgress(profileId, saved.presetId ?? "qg-white"),
  );
  const progressReference = useRef(progress);

  const chessReference = useRef(new Chess());
  const engineReference = useRef(null);
  const disposedReference = useRef(false);
  const sessionReference = useRef(0);
  const bestReference = useRef(null);
  const explorerReference = useRef(null);
  // runTurn calls itself after the opponent moves; a ref breaks the cycle.
  const runTurnReference = useRef(() => {});
  // Stockfish searches run one at a time (a new search would abort the one
  // in flight); results are cached per position and depth.
  const queueReference = useRef(Promise.resolve());
  const evalCacheReference = useRef(new Map());
  // The opponent's dubious move the player should punish, in trap mode.
  const punishReference = useRef(null);
  // Per game: the card being steered toward, positions missed this game,
  // total misses, whether this game is a card review.
  const targetReference = useRef(null);
  const missedReference = useRef(new Set());
  // Cards already answered right this game (take-backs can't re-credit them).
  const creditedReference = useRef(new Set());
  // When this game's session was recorded (null until it first finishes).
  const sessionAtReference = useRef(null);
  const missCountReference = useRef(0);
  const reviewReference = useRef(false);
  // Bumped per plan request and per new result, so a late reply is dropped.
  const planRequestReference = useRef(0);

  const [fen, setFen] = useState(() => new Chess().fen());
  const [orientation, setOrientation] = useState("white");
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");
  const [history, setHistory] = useState([]);
  const [lastMove, setLastMove] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [revealed, setRevealed] = useState(false);
  const [explorer, setExplorer] = useState(null);
  const [openingName, setOpeningName] = useState("");
  const [showHumans, setShowHumans] = useState(false);
  const [mistakeCount, setMistakeCount] = useState(0);
  const [inaccuracyCount, setInaccuracyCount] = useState(0);
  const [result, setResult] = useState(null);
  const [steering, setSteering] = useState(false);
  const [cardHere, setCardHere] = useState(null);
  const [punish, setPunish] = useState(null);
  const [trapAlert, setTrapAlert] = useState(null);
  const [plan, setPlan] = useState({ state: "idle", text: "", error: "" });

  const preset =
    TRAINER_PRESETS.find((entry) => entry.id === presetId) ??
    TRAINER_PRESETS[0];
  const playerColor = preset.side;
  const band =
    RATING_BANDS.find((entry) => entry.id === bandId) ?? RATING_BANDS[2];
  const style = OPPONENT_STYLES[styleId] ?? OPPONENT_STYLES.mainline;

  const updateProgress = useCallback(
    (change) => {
      // Start from storage: cloud sync may have brought in another device's
      // cards since this screen loaded them.
      const next = change(loadPresetProgress(profileId, presetId));
      progressReference.current = next;
      setProgress(next);
      savePresetProgress(profileId, presetId, next);
    },
    [presetId, profileId],
  );

  const reloadProgress = useCallback(() => {
    const next = loadPresetProgress(profileId, presetId);
    progressReference.current = next;
    setProgress(next);
  }, [presetId, profileId]);

  const backToSetup = () => {
    sessionReference.current += 1;
    reloadProgress();
    setPhase("setup");
  };

  const selectPreset = (id) => {
    setPresetId(id);
    const next = loadPresetProgress(profileId, id);
    progressReference.current = next;
    setProgress(next);
  };

  useEffect(() => {
    // StrictMode mounts, unmounts and mounts again: reopen on every mount.
    disposedReference.current = false;
    return () => {
      disposedReference.current = true;
      sessionReference.current += 1;
      engineReference.current?.destroy();
      engineReference.current = null;
    };
  }, []);

  const engine = useCallback(() => {
    if (disposedReference.current) throw new Error("Engine closed");
    if (!engineReference.current) {
      engineReference.current = new StockfishEngine();
    }
    return engineReference.current;
  }, []);

  const analyze = useCallback(
    (fen, depth) => {
      const key = `${depth}|${positionKey(fen)}`;
      const owner = sessionReference.current;
      // Reuse a finished search, or one still pending for this game. A
      // pending one from an earlier game will be skipped, so queue anew.
      const cached = evalCacheReference.current.get(key);
      if (cached && (cached.done || cached.owner === owner)) return cached.run;
      // A search queued for an earlier game, take-back or a closed trainer is
      // skipped, so it can't delay the current one.
      const run = queueReference.current.then(() => {
        if (owner !== sessionReference.current) {
          throw new Error("Stale analysis");
        }
        return engine().analyze(fen, depth, 1);
      });
      queueReference.current = run.catch(() => {});
      const entry = { run, owner, done: false };
      evalCacheReference.current.set(key, entry);
      run
        .then(() => {
          entry.done = true;
          return true;
        })
        .catch(() => {
          if (evalCacheReference.current.get(key) === entry) {
            evalCacheReference.current.delete(key);
          }
        });
      return run;
    },
    [engine],
  );

  /** Centipawns each candidate move costs the side to move at `fen`. */
  const evaluateCandidates = useCallback(
    async (fen, candidates, isWanted = () => true) => {
      const base = await analyze(fen, TRAP_DEPTH);
      const bestCp = scoreToCp(base);
      const evaluated = [];
      for (const move of candidates) {
        // Stop early once nobody needs the answer (the player already moved),
        // so these searches don't hold up the check of that move.
        if (!isWanted()) break;
        const next = new Chess(fen);
        let played;
        try {
          played = next.move(move.san);
        } catch {
          continue;
        }
        // The engine's own top move loses nothing, whatever a second search says.
        if (played.lan === base.bestMove) {
          evaluated.push({ move, loss: 0 });
          continue;
        }
        const afterCp = next.isCheckmate()
          ? -10_000
          : scoreToCp(await analyze(next.fen(), TRAP_DEPTH));
        evaluated.push({ move, loss: centipawnLoss(bestCp, afterCp) });
      }
      return evaluated;
    },
    [analyze],
  );

  const explorerOptions = useCallback(
    () => ({ ratings: band.ratings, speeds: speedsId.split(","), token }),
    [band, speedsId, token],
  );

  // ── Finish: evaluate where book ended ─────────────────────────────────────
  const finish = useCallback(
    async (session, reason) => {
      const chess = chessReference.current;
      setStatus("finishing");
      // Keep the feedback on the player's last move: a final inaccuracy
      // still needs its hints, answer and take-back.

      let playerCp;
      let bestLineSan = [];
      if (chess.isCheckmate()) {
        playerCp = chess.turn() === playerColor[0] ? -10_000 : 10_000;
      } else if (chess.isGameOver()) {
        playerCp = 0;
      } else {
        try {
          const analysis = await analyze(chess.fen(), FINAL_DEPTH);
          if (session !== sessionReference.current) return;
          const cp = scoreToCp(analysis);
          bestLineSan = pvToSan(chess.fen(), analysis.pv);
          playerCp = chess.turn() === playerColor[0] ? cp : -cp;
        } catch (analysisError) {
          if (session !== sessionReference.current) return;
          setError(
            analysisError instanceof Error
              ? analysisError.message
              : "Stockfish 評估失敗",
          );
          setStatus("error");
          return;
        }
      }

      const verdict = chess.isGameOver()
        ? gameOverVerdict(chess, playerColor)
        : resultVerdict(playerCp);
      const at = Date.now();
      const previousAt = sessionAtReference.current;
      sessionAtReference.current = at;
      // Finishing again after a take-back replaces this game's record.
      updateProgress((current) =>
        upsertSession(current, previousAt, {
          at,
          branch: cardBranch(
            { line: chess.history() },
            preset.moves.length,
            playerColor,
          ),
          playerCp,
          passed: verdict.passed,
          mistakes: missCountReference.current,
          review: reviewReference.current,
        }),
      );
      setResult({
        playerCp,
        reason,
        gameOver: chess.isGameOver(),
        verdict,
        fen: chess.fen(),
        line: chess.history(),
        bestLineSan,
      });
      planRequestReference.current += 1;
      setPlan({ state: "idle", text: "", error: "" });
      setStatus("done");
    },
    [analyze, playerColor, preset, updateProgress],
  );

  // ── One turn: opponent samples from the explorer, or wait for the player ──
  const runTurn = useCallback(
    async (session) => {
      const chess = chessReference.current;
      if (chess.isGameOver()) {
        finish(session, "棋局結束");
        return;
      }

      setStatus("loading");
      let data;
      try {
        data = await fetchExplorer(chess.fen(), explorerOptions());
      } catch (fetchError) {
        if (session !== sessionReference.current) return;
        setError(
          fetchError instanceof Error
            ? fetchError.message
            : "讀取 Lichess 失敗",
        );
        setStatus("error");
        return;
      }
      if (session !== sessionReference.current) return;

      explorerReference.current = data;
      setExplorer(data);
      if (data.opening?.name) {
        setOpeningName(`${data.opening.eco} ${data.opening.name}`);
      }

      const ply = chess.history().length;
      // A mistake card's own position is always played, even if this band
      // and speed have few games there.
      const atCard =
        chess.turn() === playerColor[0] &&
        cardAt(progressReference.current, chess.fen()) !== null;
      // Nor while the opponent is steering toward a card along its line.
      const steeringToCard = onTargetPath(
        targetReference.current,
        chess.history(),
      );
      if (!atCard && !steeringToCard && isOutOfBook(data, ply)) {
        finish(
          session,
          ply >= MAX_TRAINING_PLY
            ? "已走滿 15 回合"
            : `資料庫裡這個局面只剩 ${data?.total ?? 0} 盤，已離開開局`,
        );
        return;
      }

      if (chess.turn() !== playerColor[0]) {
        setStatus("opponent");
        await new Promise((resolve) => setTimeout(resolve, OPPONENT_DELAY_MS));
        if (session !== sessionReference.current) return;

        // Head back toward a mistake card while the game still follows its
        // line; otherwise sample like a human would.
        const steered = steerMove(targetReference.current, chess.history());
        const steeredStats = steered
          ? moveStats(
              data,
              steered,
              playerColor === "white" ? "black" : "white",
            )
          : null;
        // Trap mode: play a popular move Stockfish dislikes when there is one.
        let trap = null;
        if (!steered && style.trap) {
          try {
            trap = pickTrapMove(
              await evaluateCandidates(
                chess.fen(),
                trapCandidates(data, style.minShare),
              ),
            );
          } catch {
            trap = null;
          }
          if (session !== sessionReference.current) return;
        }
        const pick = steered
          ? { san: steered, games: steeredStats?.games ?? 0 }
          : (trap?.move ?? pickOpponentMove(data, style));
        // Keep the target: after a take-back onto its line, steering resumes.
        setSteering(Boolean(steered));
        if (!pick) {
          finish(session, "這個局面沒有足夠的真人走法");
          return;
        }
        const move = chess.move(pick.san);
        setFen(chess.fen());
        setLastMove({ from: move.from, to: move.to });
        setHistory((items) => [
          ...items,
          {
            san: move.san,
            by: "opponent",
            share: data.total ? pick.games / data.total : 0,
            games: pick.games,
            dubious: trap ? trap.loss : null,
          },
        ]);
        punishReference.current = trap
          ? {
              san: move.san,
              loss: trap.loss,
              share: data.total ? pick.games / data.total : 0,
            }
          : null;
        setPunish(punishReference.current);
        runTurnReference.current(session);
        return;
      }

      // Player's turn: start Stockfish on the position now so the check after
      // the player's move only needs one more search.
      setStatus("your-turn");
      setShowHumans(false);
      const fenBefore = chess.fen();
      setCardHere(
        missedReference.current.has(positionKey(fenBefore))
          ? null
          : cardAt(progressReference.current, fenBefore),
      );
      setSteering(steerMove(targetReference.current, chess.history()) !== null);
      setTrapAlert(null);
      const pending = analyze(fenBefore, CHECK_DEPTH);
      pending.catch(() => {});
      bestReference.current = { fen: fenBefore, pending };

      // Trap mode: warn when many players at this level go wrong here.
      if (style.trap) {
        try {
          const evaluated = await evaluateCandidates(
            fenBefore,
            trapCandidates(data, 0.05),
            () =>
              session === sessionReference.current &&
              chessReference.current.fen() === fenBefore,
          );
          if (
            session === sessionReference.current &&
            chessReference.current.fen() === fenBefore
          ) {
            setTrapAlert(trapWarning(evaluated, data.total));
          }
        } catch {
          // A missing warning is fine.
        }
      }
    },
    [analyze, evaluateCandidates, explorerOptions, finish, playerColor, style],
  );

  useEffect(() => {
    runTurnReference.current = runTurn;
  }, [runTurn]);

  const start = useCallback(
    (card = null) => {
      if (!token) return;
      writeStorage(
        SETTINGS_KEY,
        JSON.stringify({ presetId, bandId, speedsId, styleId }),
      );
      sessionReference.current += 1;
      const session = sessionReference.current;
      planRequestReference.current += 1;
      setPlan({ state: "idle", text: "", error: "" });
      reloadProgress();

      // A card review jumps straight to the card's position; a normal game
      // may steer the opponent toward a due card.
      const chess = new Chess();
      for (const san of card ? card.line : preset.moves) chess.move(san);
      chessReference.current = chess;
      const target = card
        ? null
        : pickReviewTarget(progressReference.current, preset.moves);
      targetReference.current = target;
      reviewReference.current = Boolean(card);
      missedReference.current = new Set();
      creditedReference.current = new Set();
      sessionAtReference.current = null;
      missCountReference.current = 0;
      setSteering(Boolean(target));
      setCardHere(null);
      punishReference.current = null;
      setPunish(null);
      setTrapAlert(null);

      setFen(chess.fen());
      setOrientation(playerColor);
      setHistory(
        chess.history().map((san, index) => ({
          san,
          by: index < preset.moves.length ? "preset" : "review",
        })),
      );
      setLastMove(null);
      setFeedback(null);
      setRevealed(false);
      setExplorer(null);
      setOpeningName("");
      setMistakeCount(0);
      setInaccuracyCount(0);
      setResult(null);
      setError("");
      setPhase("train");
      runTurn(session);
    },
    [
      bandId,
      playerColor,
      preset,
      presetId,
      reloadProgress,
      runTurn,
      speedsId,
      styleId,
      token,
    ],
  );

  // ── Player move: Stockfish judges it, mistakes are taken back ─────────────
  const checkMove = useCallback(
    async (session, fenBefore, move) => {
      const chess = chessReference.current;
      let before;
      let after;
      try {
        const cached = bestReference.current;
        before =
          cached?.fen === fenBefore
            ? await cached.pending.catch(() => analyze(fenBefore, CHECK_DEPTH))
            : await analyze(fenBefore, CHECK_DEPTH);
        if (session !== sessionReference.current) return;

        after = chess.isCheckmate()
          ? { scoreCp: null, isMate: true, mateIn: 0 }
          : await analyze(chess.fen(), CHECK_DEPTH);
        if (session !== sessionReference.current) return;
      } catch (analysisError) {
        if (session !== sessionReference.current) return;
        // Take the move back so "retry" resumes on the player's turn.
        chess.undo();
        setFen(chess.fen());
        setLastMove(null);
        setError(
          analysisError instanceof Error
            ? analysisError.message
            : "Stockfish 分析失敗",
        );
        setStatus("error");
        return;
      }

      const bestCp = scoreToCp(before);
      // Stockfish's own top move is never a loss: two separate searches can
      // disagree by more than a pawn in sharp positions.
      const loss =
        move.lan === before.bestMove
          ? 0
          : centipawnLoss(bestCp, scoreToCp(after));
      const verdict = classifyPlayerMove(loss);
      const stats = moveStats(explorerReference.current, move.san, playerColor);
      const bestSan = uciToSan(fenBefore, before.bestMove);
      // What the hint tools need: kept hidden until the player asks.
      const hintFacts = {
        fenBefore,
        lineBefore: chess.history().slice(0, -1),
        bestUci: before.bestMove,
        bestLineSan: pvToSan(fenBefore, before.pv ?? []),
        refutationSan: chess.isCheckmate()
          ? []
          : pvToSan(chess.fen(), after.pv ?? []),
        pieceHint: false,
        aiHint: { state: "idle", text: "", error: "" },
      };

      if (verdict === "mistake") {
        chess.undo();
        missedReference.current.add(positionKey(fenBefore));
        missCountReference.current += 1;
        updateProgress((current) =>
          recordMistake(current, {
            fen: fenBefore,
            line: chess.history(),
            wrongSan: move.san,
            bestSan,
          }),
        );
        // The red feedback already covers this game's miss.
        setCardHere(null);
        setFen(chess.fen());
        setLastMove(null);
        setMistakeCount((count) => count + 1);
        setRevealed(false);
        setFeedback({
          verdict,
          san: move.san,
          loss,
          stats,
          bestSan,
          ...hintFacts,
        });
        bestReference.current = {
          fen: fenBefore,
          pending: Promise.resolve(before),
        };
        setStatus("your-turn");
        return;
      }

      // Inaccuracies stay on the board but still go into the mistake book.
      if (verdict === "inaccuracy") {
        missedReference.current.add(positionKey(fenBefore));
        missCountReference.current += 1;
        setInaccuracyCount((count) => count + 1);
        updateProgress((current) =>
          recordMistake(current, {
            fen: fenBefore,
            line: chess.history().slice(0, -1),
            wrongSan: move.san,
            bestSan,
          }),
        );
      }
      setHistory((items) => [
        ...items,
        { san: move.san, by: "player", verdict, loss, stats },
      ]);
      // A card answered right on the first try this game moves its review out.
      let reviewed = null;
      if (
        verdict === "good" &&
        cardAt(progressReference.current, fenBefore) &&
        !missedReference.current.has(positionKey(fenBefore)) &&
        !creditedReference.current.has(positionKey(fenBefore))
      ) {
        creditedReference.current.add(positionKey(fenBefore));
        updateProgress((current) => {
          const updated = recordCorrect(current, { fen: fenBefore });
          reviewed = updated.card;
          return updated.progress;
        });
      }
      setCardHere(null);
      setTrapAlert(null);
      const punishOutcome = punishReference.current
        ? verdict === "good"
          ? "punished"
          : "missed"
        : null;
      punishReference.current = null;
      setPunish(null);
      setFeedback({
        verdict,
        san: move.san,
        loss,
        stats,
        bestSan,
        reviewed,
        punishOutcome,
        ...hintFacts,
      });
      setRevealed(false);
      runTurn(session);
    },
    [analyze, playerColor, runTurn, updateProgress],
  );

  // ── Take back: return to the player's last move and play it again ────────
  const canUndo =
    ["your-turn", "opponent", "loading", "error", "done"].includes(status) &&
    history.some((item) => item.by === "player");

  const undo = () => {
    const index = history.findLastIndex((item) => item.by === "player");
    if (index === -1) return;
    sessionReference.current += 1;
    const session = sessionReference.current;
    const chess = chessReference.current;
    while (chess.history().length > index) chess.undo();

    const previous = chess.history({ verbose: true }).at(-1);
    const before = history[index - 1];
    punishReference.current =
      before?.by === "opponent" && before.dubious
        ? { san: before.san, loss: before.dubious, share: before.share }
        : null;
    setPunish(punishReference.current);
    setHistory(history.slice(0, index));
    setFen(chess.fen());
    setLastMove(previous ? { from: previous.from, to: previous.to } : null);
    // Retrying the move the feedback is about keeps its hints and answer.
    setFeedback((current) =>
      current && current.fenBefore === chess.fen() && current.verdict !== "good"
        ? { ...current, retrying: true }
        : null,
    );
    setResult(null);
    setError("");
    runTurn(session);
  };

  const askHint = async () => {
    if (!feedback) return;
    const target = feedback;
    const setAiHint = (aiHint) =>
      setFeedback((current) =>
        current?.fenBefore === target.fenBefore && current.san === target.san
          ? { ...current, aiHint }
          : current,
      );
    setAiHint({ state: "loading", text: "", error: "" });
    try {
      const text = await hintOpeningMove({
        ...aiSettings(),
        context: {
          openingName: openingName || preset.title,
          line: target.lineBefore,
          side: playerColor,
          san: target.san,
          lossCp: target.loss,
          humanShare: target.stats?.share ?? null,
          bestLineSan: target.bestLineSan,
          refutationSan: target.refutationSan,
          fen: target.fenBefore,
          elo: getElo(),
        },
      });
      setAiHint({ state: "ready", text, error: "" });
    } catch (hintError) {
      setAiHint({
        state: "error",
        text: "",
        error:
          hintError instanceof Error ? hintError.message : "AI 教練沒有回應",
      });
    }
  };

  const askPlan = async () => {
    if (!result) return;
    const settings = aiSettings();
    planRequestReference.current += 1;
    const request = planRequestReference.current;
    const setPlanIfCurrent = (next) => {
      if (request === planRequestReference.current) setPlan(next);
    };
    setPlan({ state: "loading", text: "", error: "" });
    try {
      const features = buildPositionFeatures(result.fen).cards ?? [];
      const text = await explainOpeningPlan({
        ...settings,
        fen: result.fen,
        context: {
          openingName,
          line: result.line,
          side: playerColor,
          evalText: formatEval(result.playerCp),
          bestLineSan: result.bestLineSan,
          features,
          elo: getElo(),
        },
      });
      setPlanIfCurrent({ state: "ready", text, error: "" });
    } catch (planError) {
      setPlanIfCurrent({
        state: "error",
        text: "",
        error:
          planError instanceof Error ? planError.message : "AI 教練沒有回應",
      });
    }
  };

  const handleDrop = (from, to) => {
    if (status !== "your-turn") return false;
    const chess = chessReference.current;
    const fenBefore = chess.fen();
    let move;
    try {
      move = chess.move({ from, to, promotion: "q" });
    } catch {
      return false;
    }
    if (!move) return false;

    setFen(chess.fen());
    setLastMove({ from: move.from, to: move.to });
    setFeedback(null);
    setStatus("checking");
    checkMove(sessionReference.current, fenBefore, move);
    return true;
  };

  const saveToken = () => {
    const value = tokenDraft.trim();
    if (!value) return;
    writeStorage(LICHESS_TOKEN_KEY, value);
    setToken(value);
    setTokenDraft("");
    setEditingToken(false);
  };

  // ── Render ────────────────────────────────────────────────────────────────
  const header = (
    <div className="flex items-center justify-between p-4 border-b border-border">
      <div className="flex items-center gap-2">
        <button
          onClick={() => {
            sessionReference.current += 1;
            if (phase === "setup") onBack();
            else backToSetup();
          }}
          className="text-muted-foreground hover:text-foreground p-1 rounded-md hover:bg-secondary"
          title={phase === "setup" ? "返回" : "換開局／設定"}
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div>
          <p className="text-[10px] uppercase tracking-widest text-primary font-semibold">
            實戰開局訓練
          </p>
          <h2 className="text-base font-semibold text-foreground mt-0.5">
            對手照 Lichess 真人的走法下，Stockfish 幫你把關到中局
          </h2>
        </div>
      </div>
      <button
        onClick={onClose}
        className="text-muted-foreground hover:text-foreground p-1 rounded-md hover:bg-secondary"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );

  if (phase === "setup") {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4">
        <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[92vh]">
          {header}
          <div className="overflow-y-auto p-4 space-y-4">
            {token && !editingToken && (
              <p className="text-xs text-muted-foreground">
                Lichess token 已設定 ·{" "}
                <button
                  type="button"
                  onClick={() => setEditingToken(true)}
                  className="text-primary underline"
                >
                  更換 token
                </button>
              </p>
            )}
            {(!token || editingToken) && (
              <div className="rounded-xl border border-yellow-500/40 bg-yellow-500/10 p-4 space-y-2 text-sm">
                <p className="font-semibold text-yellow-200">
                  需要 Lichess API token
                </p>
                <p className="text-muted-foreground">
                  Lichess Opening Explorer 現在只接受帶 token 的請求。到{" "}
                  <a
                    href="https://lichess.org/account/oauth/token/create?description=Chess+King+opening+trainer"
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary underline"
                  >
                    lichess.org 建立 personal token
                  </a>
                  （不用勾任何權限），貼到下面。只會存在這個瀏覽器。
                </p>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={tokenDraft}
                    onChange={(event) => setTokenDraft(event.target.value)}
                    placeholder="lip_..."
                    className="flex-1 bg-secondary/50 border border-border rounded-md px-3 py-2 text-sm outline-none focus:border-primary/70"
                  />
                  <Button size="sm" onClick={saveToken}>
                    儲存
                  </Button>
                </div>
              </div>
            )}

            <div>
              <p className="text-xs font-semibold text-foreground mb-2">
                選開局
              </p>
              <div className="grid sm:grid-cols-2 gap-2">
                {TRAINER_PRESETS.map((entry) => (
                  <button
                    key={entry.id}
                    onClick={() => selectPreset(entry.id)}
                    className={`text-left rounded-xl border p-3 transition-colors ${
                      entry.id === presetId
                        ? "border-primary bg-primary/10"
                        : "border-border bg-secondary/20 hover:bg-secondary/35"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {entry.title}
                      </span>
                      {entry.eco && (
                        <span className="text-[10px] font-mono text-muted-foreground bg-secondary/60 px-1 rounded">
                          {entry.eco}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      {entry.summary}
                    </p>
                    {entry.moves.length > 0 && (
                      <p className="text-[11px] font-mono text-muted-foreground/80 mt-1">
                        {entry.moves
                          .map((san, index) =>
                            index % 2 === 0 ? `${index / 2 + 1}.${san}` : san,
                          )
                          .join(" ")}
                      </p>
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <p className="text-xs font-semibold text-foreground mb-2">
                  對手分數段（Lichess）
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {RATING_BANDS.map((entry) => (
                    <button
                      key={entry.id}
                      onClick={() => setBandId(entry.id)}
                      className={`text-xs rounded-full border px-2.5 py-1 ${
                        entry.id === bandId
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {entry.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-foreground mb-1">
                  對手參考哪種時限的對局
                </p>
                <p className="text-[11px] text-muted-foreground mb-2">
                  對手會模仿 Lichess
                  上這種時限的玩家怎麼走；時間越短，亂走和陷阱越多。
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {SPEED_OPTIONS.map((entry) => (
                    <button
                      key={entry.id}
                      onClick={() => setSpeedsId(entry.id)}
                      className={`text-xs rounded-full border px-2.5 py-1 ${
                        entry.id === speedsId
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {entry.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-foreground mb-2">
                  對手風格
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(OPPONENT_STYLES).map(([id, entry]) => (
                    <button
                      key={id}
                      onClick={() => setStyleId(id)}
                      className={`text-xs rounded-full border px-2.5 py-1 ${
                        id === styleId
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {entry.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground mt-1.5">
                  {style.description}
                </p>
              </div>
            </div>

            <OpeningProgressPanel
              canReview={Boolean(token)}
              preset={preset}
              progress={progress}
              explorerOptions={{
                ratings: band.ratings,
                speeds: speedsId.split(","),
                token,
              }}
              onReviewCard={(card) => start(card)}
            />

            <div className="flex justify-end">
              <Button onClick={() => start()} disabled={!token}>
                <Swords className="w-4 h-4 mr-1.5" />
                開始訓練
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const squareStyles = {};
  if (lastMove) {
    for (const square of [lastMove.from, lastMove.to]) {
      squareStyles[square] = { backgroundColor: "rgba(250, 204, 21, 0.35)" };
    }
  }
  const arrows =
    feedback && revealed && feedback.bestUci && fen === feedback.fenBefore
      ? [
          {
            startSquare: feedback.bestUci.slice(0, 2),
            endSquare: feedback.bestUci.slice(2, 4),
            color: "#22c55e",
          },
        ]
      : [];

  const isPlayerTurn = status === "your-turn";
  const hasAiKey = Boolean(aiSettings().apiKey);
  const humanMoves = explorer && isPlayerTurn ? explorer.moves.slice(0, 6) : [];

  const statusLine = {
    loading: "查詢 Lichess 真人走法…",
    opponent: "對手思考中…",
    "your-turn": feedback?.verdict === "mistake" ? "再試一次" : "輪到你",
    checking: "Stockfish 檢查你的棋…",
    finishing: "離開開局了，Stockfish 評估局面…",
    done: "完成",
    error: "出錯了",
  }[status];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4">
      <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-295 overflow-hidden flex flex-col max-h-[95vh]">
        {header}
        <div className="flex flex-col lg:flex-row min-h-0 overflow-y-auto">
          <div className="shrink-0 w-full lg:w-130 p-4 bg-black/20 border-b lg:border-b-0 lg:border-r border-border">
            <div className="rounded-xl overflow-hidden shadow-2xl">
              <Chessboard
                options={{
                  id: "opening-trainer-board",
                  position: fen,
                  onPieceDrop: ({ sourceSquare, targetSquare }) =>
                    handleDrop(sourceSquare, targetSquare),
                  boardOrientation: orientation,
                  allowDragging: isPlayerTurn,
                  canDragPiece: ({ piece }) =>
                    isPlayerTurn && piece?.pieceType?.[0] === playerColor[0],
                  animationDurationInMs: 220,
                  boardStyle: { borderRadius: "12px" },
                  darkSquareStyle: { backgroundColor: "#4a7c59" },
                  lightSquareStyle: { backgroundColor: "#f0d9b5" },
                  squareStyles,
                  showNotation: true,
                  arrows,
                  clearArrowsOnPositionChange: false,
                  clearArrowsOnClick: false,
                }}
              />
            </div>
            <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {preset.title} · {band.label} · {style.label}
              </span>
              <button
                onClick={() =>
                  setOrientation((value) =>
                    value === "white" ? "black" : "white",
                  )
                }
                className="hover:text-foreground p-1 rounded-md hover:bg-secondary"
                title="翻轉棋盤"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-w-0 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground truncate">
                  {openingName || preset.title}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {statusLine}
                  {explorer && status !== "done"
                    ? ` · 資料庫 ${explorer.total.toLocaleString()} 盤`
                    : ""}
                  {mistakeCount > 0 ? ` · 失誤 ${mistakeCount} 次` : ""}
                  {inaccuracyCount > 0 ? ` · 不精確 ${inaccuracyCount} 次` : ""}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={undo}
                  disabled={!canUndo}
                  title="退回你上一步之前，重新走"
                >
                  <Undo2 className="w-3.5 h-3.5 mr-1.5" />
                  悔棋
                </Button>
                <Button size="sm" variant="ghost" onClick={() => start()}>
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                  再一盤
                </Button>
              </div>
            </div>

            {steering && status !== "done" && (
              <div className="rounded-xl border border-primary/30 bg-primary/10 px-4 py-2 text-xs text-primary">
                🎯 複習模式：對手會把你帶回之前走錯的局面
              </div>
            )}

            {punish && status === "your-turn" && (
              <div className="rounded-xl border border-orange-500/40 bg-orange-500/10 px-4 py-2 text-xs text-orange-200">
                🪤 對手剛走的 {punish.san} 是可疑棋：這個分數段有{" "}
                {pct(punish.share)} 的人這樣走，但 Stockfish 認為他吃虧{" "}
                {(punish.loss / 100).toFixed(1)} 兵。找出懲罰的方法！
              </div>
            )}

            {trapAlert && status === "your-turn" && (
              <div className="rounded-xl border border-orange-500/40 bg-orange-500/10 px-4 py-2 text-xs text-orange-200">
                ⚠️ 小心陷阱：這個分數段有 {pct(trapAlert.share)} 的人在這裡走出
                Stockfish 判定為失誤的棋。
              </div>
            )}

            {cardHere && status === "your-turn" && (
              <div className="rounded-xl border border-yellow-500/40 bg-yellow-500/10 px-4 py-2 text-xs text-yellow-200">
                ⚠️ 這個局面你之前走錯過 {cardHere.misses} 次（走過{" "}
                {cardHere.wrongSans.join("、")}），這次想清楚再走。
              </div>
            )}

            {status === "error" && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300 space-y-2">
                <p>{error}</p>
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setError("");
                      runTurn(sessionReference.current);
                    }}
                  >
                    重試
                  </Button>
                  {/token/i.test(error) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditingToken(true);
                        backToSetup();
                      }}
                    >
                      更換 token
                    </Button>
                  )}
                </div>
              </div>
            )}

            {feedback && (
              <div
                className={`rounded-xl border p-4 space-y-2 text-sm ${VERDICT_STYLE[feedback.verdict].chip}`}
              >
                <p
                  className={`font-semibold ${VERDICT_STYLE[feedback.verdict].text}`}
                >
                  {feedback.verdict === "good" && `${feedback.san} 👍 好棋`}
                  {feedback.verdict === "inaccuracy" &&
                    `${feedback.san} 可以接受，但不精確（-${(feedback.loss / 100).toFixed(2)}）`}
                  {feedback.verdict === "mistake" &&
                    `${feedback.san} 會讓局面掉 ${(feedback.loss / 100).toFixed(2)} 兵，已退回並記入錯題本，再想想`}
                </p>
                {feedback.stats ? (
                  <p className="text-muted-foreground">
                    這個分數段有 {pct(feedback.stats.share)} 的人走{" "}
                    {feedback.san}（{feedback.stats.games.toLocaleString()}{" "}
                    盤，得分率 {pct(feedback.stats.score)}）
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    資料庫裡幾乎沒人走 {feedback.san}。
                  </p>
                )}
                {feedback.punishOutcome === "punished" && (
                  <p className="text-green-300">
                    🪤 抓到了！這就是懲罰對手可疑棋的方法。
                  </p>
                )}
                {feedback.punishOutcome === "missed" && (
                  <p className="text-yellow-300">
                    🪤 對手上一步是可疑棋，這步沒有完全懲罰到。
                  </p>
                )}
                {feedback.reviewed && (
                  <p className="text-green-300">
                    ✅ 錯題答對！下次複習：
                    {daysUntilDue(feedback.reviewed)} 天後
                  </p>
                )}
                {feedback.verdict === "inaccuracy" && !feedback.retrying && (
                  <p className="text-xs text-muted-foreground">
                    📒
                    已記入錯題本，之後會再考你這個局面。想改走更好的棋可以按「悔棋重走」。
                  </p>
                )}
                {feedback.retrying && (
                  <p className="text-xs text-muted-foreground">
                    ↩️ 已退回 {feedback.san} 之前，找找更好的一步。
                  </p>
                )}
                {feedback.verdict !== "good" && (
                  <div className="space-y-2 pt-1">
                    {feedback.pieceHint && !revealed && (
                      <p className="text-yellow-200">
                        💡 提示：Stockfish 首選是動你的
                        {pieceToMove(feedback.fenBefore, feedback.bestUci) ||
                          "某顆子"}
                        。
                      </p>
                    )}
                    {feedback.aiHint.state === "loading" && (
                      <p className="text-muted-foreground">AI 教練思考中…</p>
                    )}
                    {feedback.aiHint.state === "ready" && (
                      <div className="rounded-lg bg-background/40 p-3 text-foreground/90">
                        <div className="prose prose-invert prose-sm max-w-none">
                          <ReactMarkdown>{feedback.aiHint.text}</ReactMarkdown>
                        </div>
                        <div className="flex justify-end">
                          <SpeakToggle
                            key={feedback.aiHint.text}
                            text={feedback.aiHint.text}
                          />
                        </div>
                      </div>
                    )}
                    {feedback.aiHint.state === "error" && (
                      <p className="text-red-300">{feedback.aiHint.error}</p>
                    )}
                    {revealed && (
                      <p className="text-foreground">
                        答案：Stockfish 首選 {feedback.bestSan}
                        {fen === feedback.fenBefore
                          ? "（棋盤上的綠色箭頭）"
                          : ""}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-1">
                      {!feedback.pieceHint && !revealed && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setFeedback((current) => ({
                              ...current,
                              pieceHint: true,
                            }))
                          }
                        >
                          <Lightbulb className="w-3.5 h-3.5 mr-1.5" />
                          提示
                        </Button>
                      )}
                      {feedback.aiHint.state !== "ready" &&
                        feedback.aiHint.state !== "loading" &&
                        (hasAiKey ? (
                          <Button size="sm" variant="ghost" onClick={askHint}>
                            <Sparkles className="w-3.5 h-3.5 mr-1.5" />問 AI
                            教練（不說答案）
                          </Button>
                        ) : (
                          <span className="self-center text-xs text-muted-foreground">
                            在 Settings 設定 AI key 後可以問 AI 教練
                          </span>
                        ))}
                      {!revealed && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setRevealed(true)}
                        >
                          <Eye className="w-3.5 h-3.5 mr-1.5" />
                          顯示答案
                        </Button>
                      )}
                      {feedback.verdict === "inaccuracy" &&
                        !feedback.retrying &&
                        canUndo && (
                          <Button size="sm" variant="ghost" onClick={undo}>
                            <Undo2 className="w-3.5 h-3.5 mr-1.5" />
                            悔棋重走
                          </Button>
                        )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {status === "done" && result && (
              <div
                className={`rounded-xl border p-4 space-y-2 ${RESULT_STYLE[result.verdict.level]}`}
              >
                <p className="text-lg font-semibold">
                  {result.verdict.passed ? "✅" : "⚠️"} {result.verdict.label}
                  <span className="ml-2 font-mono text-base">
                    {result.gameOver ? "" : formatEval(result.playerCp)}
                  </span>
                </p>
                <p className="text-sm opacity-90">
                  {result.reason}。
                  {mistakeCount === 0 && inaccuracyCount === 0
                    ? "整條線沒有失誤。"
                    : `${[
                        mistakeCount > 0 &&
                          `途中失誤 ${mistakeCount} 次（已退回重下）`,
                        inaccuracyCount > 0 &&
                          `不精確 ${inaccuracyCount} 次（已記入錯題本）`,
                      ]
                        .filter(Boolean)
                        .join("、")}。`}
                </p>
                <div className="flex gap-2 pt-1">
                  <Button size="sm" onClick={() => start()}>
                    <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                    再一盤（對手會走別的）
                  </Button>
                  {dueCards(progress).length > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => start(dueCards(progress)[0])}
                    >
                      下一題錯題（{dueCards(progress).length}）
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={backToSetup}>
                    換開局
                  </Button>
                </div>
                <div className="flex gap-2 flex-wrap pt-2 border-t border-white/10">
                  {onContinueInCoachedPlay && !result.gameOver && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        onContinueInCoachedPlay({
                          line: result.line,
                          playerColor,
                          elo: band.engineElo,
                        })
                      }
                    >
                      <Swords className="w-3.5 h-3.5 mr-1.5" />
                      接著下中局（陪練模式・Stockfish {band.engineElo}）
                    </Button>
                  )}
                  {hasAiKey ? (
                    plan.state !== "ready" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={plan.state === "loading"}
                        onClick={askPlan}
                      >
                        <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                        {plan.state === "loading"
                          ? "教練思考中…"
                          : "請 AI 教練講解中局計畫"}
                      </Button>
                    )
                  ) : (
                    <p className="text-[11px] opacity-70 self-center">
                      在 Settings 設定 AI API key，就能請 AI 教練講解中局計畫。
                    </p>
                  )}
                </div>
                {plan.state === "error" && (
                  <p className="text-xs text-red-300">{plan.error}</p>
                )}
                {plan.state === "ready" && (
                  <div className="rounded-lg border border-border/60 bg-background/50 p-3 text-sm text-foreground leading-relaxed">
                    <div className="prose prose-sm prose-invert max-w-none">
                      <ReactMarkdown>{plan.text}</ReactMarkdown>
                    </div>
                    <div className="flex justify-end">
                      <SpeakToggle key={plan.text} text={plan.text} />
                    </div>
                  </div>
                )}
              </div>
            )}

            {isPlayerTurn && explorer && (
              <div className="rounded-xl border border-border bg-secondary/20 p-4 space-y-2">
                <button
                  onClick={() => setShowHumans((value) => !value)}
                  className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
                >
                  <Users className="w-3.5 h-3.5" />
                  {showHumans ? "隱藏" : "偷看"}這個分數段的人怎麼走
                </button>
                {showHumans && (
                  <div className="space-y-1">
                    {humanMoves.map((move) => {
                      const stats = moveStats(explorer, move.san, playerColor);
                      return (
                        <div
                          key={move.uci}
                          className="flex items-center gap-2 text-xs"
                        >
                          <span className="w-12 font-mono text-foreground">
                            {move.san}
                          </span>
                          <div className="flex-1 h-1.5 bg-border rounded-full overflow-hidden">
                            <div
                              className="h-full bg-primary/70"
                              style={{ width: pct(stats.share) }}
                            />
                          </div>
                          <span className="w-10 text-right text-muted-foreground">
                            {pct(stats.share)}
                          </span>
                          <span className="w-20 text-right text-muted-foreground">
                            得分 {pct(stats.score)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="rounded-xl border border-border bg-secondary/20 p-4 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                棋譜
              </p>
              <div className="flex flex-wrap gap-1.5">
                {history.map((entry, index) => {
                  const label = `${index % 2 === 0 ? `${index / 2 + 1}.` : ""}${entry.san}`;
                  const className =
                    entry.by === "player"
                      ? `${VERDICT_STYLE[entry.verdict].chip} ${VERDICT_STYLE[entry.verdict].text}`
                      : entry.by === "opponent"
                        ? "border-border bg-background/40 text-foreground"
                        : "border-border/40 text-muted-foreground";
                  const title =
                    entry.by === "opponent"
                      ? `對手：${pct(entry.share)} 的真人這樣走（${entry.games} 盤）`
                      : entry.by === "player"
                        ? `你：損失 ${(entry.loss / 100).toFixed(2)}`
                        : "起始棋步";
                  return (
                    <span
                      key={`${index}-${entry.san}`}
                      title={title}
                      className={`text-xs px-2 py-1 rounded font-mono border ${className}`}
                    >
                      {label}
                      {entry.by === "opponent" && (
                        <span className="ml-1 text-[10px] text-muted-foreground">
                          {pct(entry.share)}
                        </span>
                      )}
                    </span>
                  );
                })}
              </div>
              <p className="text-[11px] text-muted-foreground">
                對手的棋旁邊是真人走這步的比例；你的棋顏色代表 Stockfish
                評價（綠＝好、黃＝不精確）。
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
