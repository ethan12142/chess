import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Compass,
  ChevronRight,
  Eye,
  Lightbulb,
  Loader2,
  Sparkles,
  Target,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useState } from "react";
import ReactMarkdown from "react-markdown";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  getApiKey,
  getElo,
  getGoogleApiKey,
  getGoogleModel,
  getModel,
  getProvider,
} from "@/hooks/use-ai-chat";
import useCoachVoice from "@/hooks/use-coach-voice";
import { describeScan, scanPosition } from "@/lib/board-scan";
import { pvToSan } from "@/lib/chess-helpers";
import { isNotable, solvedFirstTry } from "@/lib/coached-game";
import { VERDICT_LABELS } from "@/lib/critical-moment";
import { mistakeDirection } from "@/lib/mistake-direction";
import {
  explainMoment,
  guideCriticalMoment,
  guideMistake,
} from "@/lib/sparring-ai";
import { isSpeechSupported, speak } from "@/lib/speech";
import { resultLine, sanToSpeech, speakableText } from "@/lib/spoken-coach";

const VERDICT_STYLES = {
  best: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  good: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20",
  inaccuracy: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  mistake: "bg-orange-500/15 text-orange-400 border-orange-500/30",
  blunder: "bg-rose-500/15 text-rose-400 border-rose-500/30",
};

const pct = (value) => (value === null ? "?" : `${Math.round(value)}%`);
const moveLabel = (m) =>
  `${m.moveNumber}${m.side === "w" ? "." : "..."} ${m.san}`;

const VerdictBadge = ({ verdict }) =>
  verdict && (
    <span
      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${VERDICT_STYLES[verdict]}`}
    >
      {VERDICT_LABELS[verdict]}
    </span>
  );

// ── 🔊 Read a piece of text aloud (for students who can't read it) ───────
const SpeakButton = ({ text, title = "唸給我聽" }) =>
  isSpeechSupported() && text ? (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        speak(speakableText(text), { interrupt: true });
      }}
      title={title}
      className="inline-flex items-center justify-center h-6 w-6 rounded-md text-primary hover:bg-primary/10 shrink-0"
    >
      <Volume2 className="h-3.5 w-3.5" />
    </button>
  ) : null;

const momentSpeech = (moment, reveal) =>
  `${sanToSpeech(moment.san)}。${
    resultLine({ moment, simple: false, reveal }) ||
    (["best", "good"].includes(moment.verdict) ? "這步下得好。" : "")
  }${moment.thoughts ? `你當時的想法是：${moment.thoughts}` : ""}`;

const aiSettings = () => {
  const provider = getProvider();
  return provider === "google"
    ? { provider, apiKey: getGoogleApiKey(), model: getGoogleModel() }
    : { provider, apiKey: getApiKey(), model: getModel() };
};

const SCAN_STYLES = {
  danger: "border-rose-500/30 bg-rose-500/10",
  chance: "border-emerald-500/30 bg-emerald-500/10",
  tip: "border-border bg-background/60",
};
const SCAN_ICONS = { danger: "⚠️", chance: "👀", tip: "💡" };

// ── After a move: first a direction to think in, the answer on request ──
const MomentDetails = ({ moment }) => {
  const isMiss = !["best", "good"].includes(moment.verdict);
  // A student who already asked for the answer (hint 3/3) sees it straight away.
  const [revealed, setRevealed] = useState(
    !isMiss || (moment.hintsUsed ?? 0) >= 3,
  );
  const [guide, setGuide] = useState("");
  const [explanation, setExplanation] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const settings = aiSettings();
  const direction = isMiss ? mistakeDirection(moment) : [];

  const ask = async (request, setText) => {
    setLoading(true);
    setError("");
    try {
      setText(await request({ moment, elo: getElo(), ...settings }));
    } catch (error_) {
      setError(error_.message || "AI 回覆失敗");
    } finally {
      setLoading(false);
    }
  };

  const aiButton = (label, onClick) => (
    <Button
      size="sm"
      variant="secondary"
      onClick={onClick}
      disabled={loading}
      className="gap-1.5 h-7 text-xs"
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Sparkles className="h-3.5 w-3.5" />
      )}
      {label}
    </Button>
  );

  const aiText = (text, title) => (
    <div className="rounded-md bg-primary/5 border border-primary/20 p-2 text-sm text-foreground prose prose-sm prose-invert max-w-none">
      <SpeakButton text={text} title={title} />
      <ReactMarkdown>{text}</ReactMarkdown>
    </div>
  );

  return (
    <div className="space-y-2 text-xs">
      <p className="text-muted-foreground flex items-center gap-1">
        勝率 {pct(moment.winBefore)} → {pct(moment.winAfter)}
        <SpeakButton
          text={momentSpeech(moment, revealed)}
          title="唸出這步的說明"
        />
      </p>
      {moment.thoughts && (
        <p className="text-muted-foreground italic">
          你當時的想法：「{moment.thoughts}」
        </p>
      )}

      {!revealed && direction.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] font-semibold text-foreground flex items-center gap-1">
            <Compass className="h-3 w-3 text-primary" />
            想一想哪裡想偏了（還沒給答案）
          </p>
          {direction.map((line) => (
            <p
              key={line.text}
              className={`text-xs text-foreground rounded-md border px-2 py-1.5 flex gap-1.5 ${SCAN_STYLES[line.tone]}`}
            >
              <span className="shrink-0">{SCAN_ICONS[line.tone]}</span>
              <span>{line.text}</span>
            </p>
          ))}
        </div>
      )}
      {!revealed && guide && aiText(guide, "唸出教練的引導")}

      {revealed ? (
        <>
          {moment.bestSan && moment.bestSan !== moment.san && (
            <p>
              <span className="text-muted-foreground">最佳著：</span>
              <span className="font-semibold text-foreground">
                {moment.bestSan}
              </span>
              <span className="text-muted-foreground">
                {"　"}
                {moment.bestLineSan.join(" ")}
              </span>
            </p>
          )}
          {moment.refutationSan.length > 0 && moment.verdict !== "best" && (
            <p>
              <span className="text-muted-foreground">
                你下 {moment.san} 之後，對手最好的應對：
              </span>
              <span className="text-foreground">
                {moment.refutationSan.join(" ")}
              </span>
            </p>
          )}
        </>
      ) : (
        <button
          type="button"
          onClick={() => setRevealed(true)}
          className="text-[11px] text-primary flex items-center gap-1 hover:underline"
        >
          <Eye className="h-3 w-3" />
          想過了，看答案（最佳著與對手的應對）
        </button>
      )}

      {revealed && explanation && aiText(explanation, "唸出 AI 教練的解說")}
      {settings.apiKey ? (
        revealed ? (
          !explanation &&
          aiButton("請 AI 教練解釋", () => ask(explainMoment, setExplanation))
        ) : (
          aiButton(
            guide
              ? "再引導我一次（不說答案）"
              : "請教練帶我想哪裡錯了（不說答案）",
            () => ask(guideMistake, setGuide),
          )
        )
      ) : (
        <p className="text-[11px] text-muted-foreground">
          在 Settings 設定 AI API key，就能請 AI 教練解釋。
        </p>
      )}
      {error && <p className="text-rose-400">{error}</p>}
    </div>
  );
};

// ── Before the move: AI guiding questions that don't give the answer ────
const CoachGuide = ({ sparring, game }) => {
  const [guide, setGuide] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const settings = aiSettings();
  if (!settings.apiKey) return null;

  const handleGuide = async () => {
    setLoading(true);
    setError("");
    try {
      const { fen, lines, lastOpponentSan } = sparring.turnContext();
      setGuide(
        await guideCriticalMoment({
          context: {
            fen,
            side: game.turn(),
            kind: sparring.critical?.kind,
            lastOpponentSan,
            bestLineSan: pvToSan(fen, lines[0]?.pv).slice(0, 5),
            thoughts: sparring.thoughts,
          },
          elo: getElo(),
          ...settings,
        }),
      );
    } catch (error_) {
      setError(error_.message || "AI 引導失敗");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-1.5">
      {guide && (
        <div className="rounded-md bg-background/60 border border-border p-2 text-sm text-foreground prose prose-sm prose-invert max-w-none">
          <SpeakButton text={guide} title="唸出教練的引導" />
          <ReactMarkdown>{guide}</ReactMarkdown>
        </div>
      )}
      <Button
        size="sm"
        variant="secondary"
        onClick={handleGuide}
        disabled={loading}
        className="gap-1.5 h-7 text-xs"
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Sparkles className="h-3.5 w-3.5" />
        )}
        {guide ? "我寫了新想法，再帶我想一次" : "請教練帶我想（不說答案）"}
      </Button>
      {error && <p className="text-xs text-rose-400">{error}</p>}
    </div>
  );
};

// ── Small two-way toggle ────────────────────────────────────────────────
const SegmentRow = ({ label, value, onChange, options }) => (
  <div className="flex items-center gap-2 text-xs">
    <span className="w-8 shrink-0 text-muted-foreground">{label}</span>
    <div className="flex gap-1 p-0.5 rounded-md bg-secondary">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          onClick={() => value !== key && onChange?.(key)}
          className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
            value === key
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  </div>
);

// ── Moments worth keeping: critical positions and real mistakes ─────────
// Also used by the saved coached games' review (saved-games-dialog).
export const LogRow = ({ moment, children }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-md border border-border/60 bg-secondary/20">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-1.5 px-2 py-1.5 text-xs text-left"
      >
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0" />
        )}
        <span className="font-mono text-foreground">{moveLabel(moment)}</span>
        <VerdictBadge verdict={moment.verdict} />
        {moment.critical && (
          <span className="text-[10px] text-primary">關鍵</span>
        )}
        {moment.hintsUsed > 0 && (
          <span className="text-[10px] text-muted-foreground">
            {moment.hintsUsed >= 3
              ? "（看了答案）"
              : `（用了 ${moment.hintsUsed} 個提示）`}
          </span>
        )}
        {moment.scanUsed && !moment.hintsUsed && (
          <span className="text-[10px] text-muted-foreground">
            （看了局面重點）
          </span>
        )}
        {moment.retried && (
          <span className="text-[10px] text-muted-foreground">
            （已悔棋重下）
          </span>
        )}
      </button>
      {open && (
        <div className="px-2 pb-2">
          <MomentDetails moment={moment} />
          {children}
        </div>
      )}
    </div>
  );
};

// ── "Where do I start?": board facts to look at, never the move itself ────
const ThinkingScan = ({ sparring, game }) => {
  if (!sparring.scanShown) {
    return (
      <button
        type="button"
        onClick={sparring.showScan}
        className="text-[11px] text-primary flex items-center gap-1 hover:underline"
      >
        <Compass className="h-3 w-3" />
        不知道從哪下手？看局面重點（不會給答案）
      </button>
    );
  }
  const last = game.history({ verbose: true }).at(-1);
  const lines = describeScan(
    scanPosition(game.fen(), last ? { to: last.to, san: last.san } : null),
  );
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-semibold text-foreground flex items-center gap-1">
        <Compass className="h-3 w-3 text-primary" />
        局面重點：依序檢查這些，答案要自己找
      </p>
      {lines.map((line) => (
        <p
          key={line.text}
          className={`text-xs text-foreground rounded-md border px-2 py-1.5 flex gap-1.5 ${SCAN_STYLES[line.tone]}`}
        >
          <span className="shrink-0">{SCAN_ICONS[line.tone]}</span>
          <span>{line.text}</span>
        </p>
      ))}
    </div>
  );
};

/**
 * Right-column panel for coached play. See use-sparring.js.
 * @param {{ sparring: ReturnType<import("@/hooks/use-sparring").default>, game: import("chess.js").Chess, opponentLabel: string, onExit: () => void }} props
 */
export default function SparringPanel({
  sparring,
  game,
  opponentLabel,
  onExit,
  isReviewing = false,
  onExitReview,
  onRetry,
  opponentMode = "engine",
  onOpponentModeChange,
  playerColor = "white",
  onPlayerColorChange,
}) {
  const selfPlay = opponentMode === "self";
  const { phase, critical, isRetry, result, log, thoughts, setThoughts } =
    sparring;
  const [showRefutation, setShowRefutation] = useState(false);
  const voice = useCoachVoice({ sparring, game, playerColor, selfPlay });

  // Reset the per-turn reveals whenever a new turn starts.
  const [hintTurn, setHintTurn] = useState(null);
  const turnKey = `${phase === "critical" || phase === "your-turn" ? game.fen() : ""}`;
  if (turnKey && hintTurn !== turnKey) {
    setHintTurn(turnKey);
    setShowRefutation(false);
  }

  const { hints, hintLevel } = sparring;

  const notable = log.filter(isNotable);
  const criticalMoments = log.filter((m) => m.critical);
  const solved = criticalMoments.filter(solvedFirstTry);

  return (
    <div className="flex flex-col h-full border-l border-border bg-card">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
        <Target className="h-4 w-4 text-primary" />
        <span className="text-sm font-semibold">陪練模式</span>
        <span className="text-[11px] text-muted-foreground truncate">
          vs {opponentLabel}
        </span>
        {voice.supported && (
          <button
            type="button"
            onClick={() => voice.setEnabled(!voice.enabled)}
            title={
              voice.enabled
                ? "關閉語音朗讀"
                : "開啟語音朗讀（教練的話會唸出來）"
            }
            className={`ml-auto flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] ${
              voice.enabled
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {voice.enabled ? (
              <Volume2 className="h-4 w-4" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
            語音
          </button>
        )}
        <button
          onClick={onExit}
          title="離開陪練模式"
          className={`${voice.supported ? "" : "ml-auto "}text-muted-foreground hover:text-foreground`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {voice.enabled && (
        <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-primary/5">
          <button
            type="button"
            onClick={voice.replay}
            title="再聽一次"
            className="flex items-center justify-center gap-2 h-12 flex-1 rounded-lg bg-primary text-primary-foreground text-base font-semibold hover:bg-primary/90"
          >
            <Volume2 className="h-6 w-6" />
            再聽一次
          </button>
          <SegmentRow
            label="說法"
            value={voice.simple ? "simple" : "normal"}
            onChange={(value) => voice.setSimple(value === "simple")}
            options={[
              ["simple", "簡單"],
              ["normal", "一般"],
            ]}
          />
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        <p className="text-[11px] text-muted-foreground">
          評估條和提示都先關掉。教練只在關鍵時刻打斷你。想重走任何一步，按左上角的
          Undo（會連對手的回應一起收回）。這盤（含失誤、提示、悔棋）會自動存到
          Saved Games 的「陪練紀錄」，之後可以復盤或從任一關鍵局面重練。
        </p>

        <div className="space-y-1.5">
          <SegmentRow
            label="對手"
            value={opponentMode}
            onChange={onOpponentModeChange}
            options={[
              ["engine", "Stockfish"],
              ["self", "我自己下"],
            ]}
          />
          {selfPlay && (
            <SegmentRow
              label="教我"
              value={playerColor}
              onChange={onPlayerColorChange}
              options={[
                ["white", "白方"],
                ["black", "黑方"],
              ]}
            />
          )}
          {selfPlay && (
            <p className="text-[11px] text-muted-foreground">
              兩邊都由你下；教練只看「
              {playerColor === "white" ? "白方" : "黑方"}」的棋。
            </p>
          )}
        </div>

        {isReviewing && (
          <section className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-3 space-y-2">
            <p className="text-xs text-foreground">
              你正在看之前的局面（Review Mode），這時候不能走棋。
            </p>
            <Button size="sm" variant="secondary" onClick={onExitReview}>
              回到目前局面繼續下
            </Button>
          </section>
        )}

        {/* ── Current status ── */}
        {phase === "idle" && (
          <p className="text-sm text-muted-foreground">
            開始下棋吧——輪到你時教練會先看一下局面。
          </p>
        )}
        {phase === "analyzing" && (
          <p className="text-sm text-muted-foreground flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            教練在看這個局面…（你可以先想）
          </p>
        )}
        {phase === "your-turn" && (
          <div className="space-y-2">
            <p className="text-sm text-foreground">
              {isRetry
                ? "再想一次：這次先找對手的威脅。"
                : "輪到你。這步不算關鍵，照你的想法下；下錯了教練會叫停。"}
            </p>
            <ThinkingScan sparring={sparring} game={game} />
          </div>
        )}
        {phase === "checking" && (
          <p className="text-sm text-muted-foreground flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            教練在檢查這步…
          </p>
        )}
        {phase === "opponent" && (
          <p className="text-sm text-muted-foreground">
            {selfPlay
              ? `換你幫對手（${playerColor === "white" ? "黑方" : "白方"}）走一步。教練不看對手那方。`
              : "對手思考中…"}
          </p>
        )}
        {phase === "over" && (
          <p className="text-sm text-foreground">
            這盤結束了。看看下面的關鍵局面，或按 New Game 再來一盤。
          </p>
        )}

        {phase === "critical" && critical && (
          <section className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
            <p className="text-sm font-semibold text-amber-300 flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4" />
              {isRetry ? "再想一次" : "停一下，這步很關鍵"}
            </p>
            <p className="text-xs text-foreground">
              {critical.kind === "only-move"
                ? "這個局面幾乎只有一步好棋，其他著法都會吃虧。"
                : "這裡有一步明顯比較好的棋，下對就能取得或保持優勢。"}
            </p>
            <ol className="text-xs text-foreground list-decimal pl-4 space-y-0.5">
              <li>對手上一步想做什麼？有什麼威脅？</li>
              <li>列出兩個候選著，各算 2–3 步。</li>
              <li>選一步，說出為什麼。</li>
            </ol>
            <Textarea
              value={thoughts}
              onChange={(e) => setThoughts(e.target.value)}
              placeholder="寫下你的想法（可不填）：例如「對手想 Ng4 攻擊 f2，候選 h3 或 Be3…」"
              className="text-xs min-h-[64px]"
            />

            <ThinkingScan sparring={sparring} game={game} />

            {/* Escalating hints: kind of move → which piece → the answer */}
            {hints.slice(0, hintLevel).map((hint, index) => (
              <p
                key={hint.text}
                className="text-xs text-foreground rounded-md bg-background/60 border border-border px-2 py-1.5 flex gap-1.5"
              >
                <Lightbulb className="h-3.5 w-3.5 shrink-0 text-amber-400 mt-px" />
                <span>
                  <span className="text-muted-foreground">
                    提示 {index + 1}：
                  </span>
                  {hint.text}
                </span>
              </p>
            ))}
            {hintLevel < hints.length && (
              <button
                type="button"
                onClick={sparring.nextHint}
                className="text-[11px] text-primary flex items-center gap-1 hover:underline"
              >
                <Lightbulb className="h-3 w-3" />
                {hintLevel === 0
                  ? "還是卡住？提示最好的那步（1/3）"
                  : hintLevel === 1
                    ? "還是想不到，再多一點（2/3）"
                    : "直接告訴我答案（3/3）"}
              </button>
            )}

            <CoachGuide key={game.fen()} sparring={sparring} game={game} />

            <p className="text-[11px] text-muted-foreground border-t border-amber-500/20 pt-2">
              下一步：想好就直接在棋盤上走。走完教練會告訴你對不對、最佳著是什麼、為什麼。
            </p>
          </section>
        )}

        {phase === "feedback" && result && (
          <section className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 space-y-2">
            <p className="text-sm font-semibold text-rose-300 flex items-center gap-1.5">
              {moveLabel(result)} <VerdictBadge verdict={result.verdict} />
            </p>
            <p className="text-xs text-foreground">
              這步讓勝率從 {pct(result.winBefore)} 掉到 {pct(result.winAfter)}。
              要不要收回來再想一次？
            </p>
            {result.refutationSan.length > 0 && (
              <button
                type="button"
                onClick={() => setShowRefutation(true)}
                className="text-[11px] text-primary flex items-center gap-1 hover:underline"
              >
                <Lightbulb className="h-3 w-3" />
                {showRefutation
                  ? `對手可以回 ${result.refutationSan[0]}`
                  : "對手會怎麼懲罰這步？"}
              </button>
            )}
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={() => sparring.decide("takeback")}
                className="gap-1.5"
              >
                <Undo2 className="h-3.5 w-3.5" />
                悔棋重想
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => sparring.decide("continue")}
              >
                繼續下，看看會怎樣
              </Button>
            </div>
          </section>
        )}

        {/* ── Last move's answer (after the student has committed) ── */}
        {result && phase !== "feedback" && isNotable(result) && (
          <section className="rounded-lg border border-border p-3 space-y-2">
            <p className="text-sm font-semibold flex items-center gap-1.5">
              {["best", "good"].includes(result.verdict) ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : null}
              {moveLabel(result)} <VerdictBadge verdict={result.verdict} />
              {result.critical && ["best", "good"].includes(result.verdict) && (
                <span className="text-xs font-normal text-emerald-300">
                  {result.hintsUsed >= 3
                    ? "照答案走對了，記住這個模式。"
                    : result.hintsUsed > 0
                      ? "靠提示找到了！"
                      : result.scanUsed
                        ? "看了局面重點，自己找到了！"
                        : "關鍵時刻自己下對了！"}
                </span>
              )}
            </p>
            <MomentDetails
              key={`${result.fen}-${result.uci}`}
              moment={result}
            />
            {result.verdict !== "best" &&
              ["your-turn", "critical"].includes(phase) &&
              result === log.at(-1) && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={onRetry}
                  className="gap-1.5 h-7 text-xs"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  收回這步，重走一次
                </Button>
              )}
          </section>
        )}

        {/* ── This session ── */}
        {log.length > 0 && (
          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
              這一盤
            </h3>
            <p className="text-xs text-foreground">
              關鍵局面 {criticalMoments.length} 個，第一次就下對 {solved.length}{" "}
              個
            </p>
            {notable.map((m) => (
              <LogRow key={`${m.fen}-${m.uci}`} moment={m} />
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
