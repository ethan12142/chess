import { Loader2, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getApiKey,
  getGoogleApiKey,
  getGoogleModel,
  getModel,
  getProvider,
} from "@/hooks/use-ai-chat";
import { buildGameStory } from "@/lib/game-story";
import { polishGameSummary } from "@/lib/game-summary-ai";

const QUALITY_ORDER = [
  "Brilliant",
  "Excellent",
  "Good",
  "Inaccuracy",
  "Mistake",
  "Blunder",
];

// ── Eval Graph ────────────────────────────────────────────────────────────────
/**
 *
 */
const EvalGraph = ({ evalHistory, onJumpToMove }) => {
  if (!evalHistory || evalHistory.length < 2) return null;

  const W = 600;
  const H = 100;
  const PAD = 4;
  const inner_h = H - PAD * 2;
  const inner_w = W - PAD * 2;

  const n = evalHistory.length;
  const pts = evalHistory.map((e, index) => {
    const x = PAD + (index / (n - 1)) * inner_w;
    const y = PAD + ((10 - e.score) / 20) * inner_h; // 10 = top, -10 = bottom
    return { x, y, ...e };
  });

  const polyline = pts.map((p) => `${p.x},${p.y}`).join(" ");

  // White fill: polygon from line to top
  const whiteFill = [
    `${pts[0].x},${PAD + inner_h / 2}`,
    ...pts.map((p) => `${p.x},${p.y}`),
    `${pts[pts.length - 1].x},${PAD + inner_h / 2}`,
  ].join(" ");

  // Black fill: polygon from line to bottom
  const blackFill = [
    `${pts[0].x},${PAD + inner_h / 2}`,
    ...pts.map((p) => `${p.x},${p.y}`),
    `${pts[pts.length - 1].x},${PAD + inner_h / 2}`,
  ].join(" ");

  const midY = PAD + inner_h / 2;

  return (
    <div className="w-full">
      <p className="text-[10px] text-muted-foreground uppercase tracking-widest mb-1">
        Evaluation Graph
      </p>
      <div className="relative rounded overflow-hidden bg-black/30 border border-border">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full"
          style={{ height: 90 }}
          preserveAspectRatio="none"
        >
          {/* Background */}
          <rect x={0} y={0} width={W} height={H} fill="transparent" />

          {/* White-advantage region (above midline) */}
          <polygon
            points={whiteFill}
            fill="#ffffff18"
            clipPath={`polygon(0 0, ${W} 0, ${W} ${midY}, 0 ${midY})`}
          />
          <clipPath id="whiteClip">
            <rect x={0} y={0} width={W} height={midY} />
          </clipPath>
          <polygon
            points={whiteFill}
            fill="#ffffff22"
            clipPath="url(#whiteClip)"
          />

          {/* Black-advantage region (below midline) */}
          <clipPath id="blackClip">
            <rect x={0} y={midY} width={W} height={H - midY} />
          </clipPath>
          <polygon
            points={blackFill}
            fill="#00000044"
            clipPath="url(#blackClip)"
          />

          {/* Midline */}
          <line
            x1={PAD}
            y1={midY}
            x2={W - PAD}
            y2={midY}
            stroke="#ffffff30"
            strokeWidth={1}
          />

          {/* Eval line */}
          <polyline
            points={polyline}
            fill="none"
            stroke="#22c55e"
            strokeWidth={1.8}
            strokeLinejoin="round"
          />

          {/* Clickable hover areas */}
          {pts.map((p, index) => (
            <circle
              key={index}
              cx={p.x}
              cy={p.y}
              r={6}
              fill="transparent"
              className="cursor-pointer"
              onClick={() => onJumpToMove && onJumpToMove(index - 1)}
            >
              <title>
                {p.label}
                {p.score !== null
                  ? ` (${p.score > 0 ? "+" : ""}${p.score?.toFixed(1)})`
                  : ""}
              </title>
            </circle>
          ))}
        </svg>
        <div className="absolute bottom-0 left-0 right-0 flex justify-between px-1 pb-0.5">
          <span className="text-[9px] text-white/40">White</span>
          <span className="text-[9px] text-white/40">Black</span>
        </div>
      </div>
      <p className="text-[9px] text-muted-foreground mt-1 text-center">
        Click any point to jump to that position
      </p>
    </div>
  );
};

// ── Accuracy Ring ─────────────────────────────────────────────────────────────
/**
 *
 */
const AccuracyRing = ({ accuracy, label }) => {
  const r = 30;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - accuracy / 100);
  const color =
    accuracy >= 80
      ? "#10b981"
      : accuracy >= 60
        ? "#22c55e"
        : accuracy >= 45
          ? "#eab308"
          : "#ef4444";

  return (
    <div className="flex flex-col items-center gap-1">
      <svg width="80" height="80" viewBox="0 0 80 80">
        <circle
          cx="40"
          cy="40"
          r={r}
          fill="none"
          stroke="#ffffff15"
          strokeWidth="6"
        />
        <circle
          cx="40"
          cy="40"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="6"
          strokeDasharray={circ}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          transform="rotate(-90 40 40)"
          style={{ transition: "stroke-dashoffset 0.8s ease" }}
        />
        <text
          x="40"
          y="44"
          textAnchor="middle"
          fontSize="16"
          fontWeight="700"
          fill="white"
        >
          {accuracy}%
        </text>
      </svg>
      <span className="text-xs font-semibold text-muted-foreground">
        {label}
      </span>
    </div>
  );
};

// ── Quality breakdown bar ─────────────────────────────────────────────────────
/**
 *
 */
const QualityRow = ({ label, count, emoji, color, total }) => {
  if (!count) return null;
  const pct = total > 0 ? (count / total) * 100 : 0;
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-4 text-center">{emoji}</span>
      <span className="w-16 text-muted-foreground truncate">{label}</span>
      <div className="flex-1 h-1.5 bg-white/5 rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{ width: `${pct}%`, backgroundColor: color }}
        />
      </div>
      <span className="w-4 text-right font-mono text-foreground">{count}</span>
    </div>
  );
};

// ── Game summary ──────────────────────────────────────────────────────────────
const GameSummary = ({ story, finalFen }) => {
  // AI rewrite, remembered per story so a new report starts from the template.
  const [polished, setPolished] = useState({ story: null, text: "" });
  const [isPolishing, setIsPolishing] = useState(false);
  const [error, setError] = useState("");

  const aiText = polished.story === story ? polished.text : "";

  const handlePolish = async () => {
    const provider = getProvider();
    const apiKey = provider === "google" ? getGoogleApiKey() : getApiKey();
    if (!apiKey) {
      setError(
        "請先在 Settings 設定 AI API key。（Set an AI API key in Settings first.）",
      );
      return;
    }
    setIsPolishing(true);
    setError("");
    try {
      const text = await polishGameSummary({
        story,
        provider,
        apiKey,
        model: provider === "google" ? getGoogleModel() : getModel(),
        fen: finalFen,
      });
      setPolished({ story, text });
    } catch (polishError) {
      setError(polishError.message || "AI request failed.");
    } finally {
      setIsPolishing(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          📝 本局總結 Game Summary
        </p>
        <button
          onClick={
            aiText ? () => setPolished({ story: null, text: "" }) : handlePolish
          }
          disabled={isPolishing}
          className="ml-auto flex items-center gap-1 text-[10px] text-primary hover:underline disabled:opacity-60"
        >
          {isPolishing ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <Sparkles className="w-3 h-3" />
          )}
          {aiText ? "顯示原始版本" : isPolishing ? "AI 撰寫中…" : "AI 潤飾"}
        </button>
      </div>
      <blockquote className="border-l-2 border-primary pl-3 text-sm leading-relaxed text-foreground">
        {aiText || story.summary.zh}
      </blockquote>
      {!aiText && (
        <details className="text-xs text-muted-foreground pl-3">
          <summary className="cursor-pointer select-none">English</summary>
          <p className="mt-1 leading-relaxed">{story.summary.en}</p>
        </details>
      )}
      {error && <p className="text-xs text-red-400 pl-3">{error}</p>}
    </div>
  );
};

// ── Turning points ────────────────────────────────────────────────────────────
const TurningPoints = ({ turningPoints, onJump }) => {
  if (!turningPoints.length) return null;
  return (
    <div className="space-y-2">
      <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
        🎯 關鍵轉折點 Turning Points
      </p>
      {turningPoints.map((tp, order) => (
        <div
          key={tp.moveIndex}
          className="border border-orange-500/30 rounded-lg p-3 bg-orange-500/5 flex gap-3"
        >
          <span className="shrink-0 w-5 h-5 rounded-full bg-orange-500 text-white text-[11px] font-bold flex items-center justify-center">
            {order + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-sm">
              <span className="font-bold text-orange-400">{tp.label}</span>
              <span className="text-muted-foreground">
                {" "}
                · {tp.side === "w" ? "白方" : "黑方"} · {tp.qualityEmoji}{" "}
                {tp.quality}
              </span>
              <span className="float-right text-xs tabular-nums text-muted-foreground">
                勝率 {tp.winBefore}% → {tp.winAfter}%
              </span>
            </p>
            {tp.reason && (
              <p className="text-xs text-foreground/90">{tp.reason.zh}</p>
            )}
            <p className="text-xs text-muted-foreground">
              之後{tp.outcome.zh}
              {tp.bestSan && (
                <>
                  {"，更好的是 "}
                  <span className="text-green-400 font-semibold">
                    {tp.bestSan}
                  </span>
                </>
              )}
            </p>
            <button
              onClick={() => onJump(tp.moveIndex - 1)}
              className="text-[10px] text-primary underline underline-offset-2"
            >
              跳到這步之前的局面 Jump to position →
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};

// ── Main Dialog ───────────────────────────────────────────────────────────────
/**
 *
 */
export default function GameReportDialog({
  open,
  onOpenChange,
  report,
  moveHistory = [],
  onJumpToMove,
  onReviewBlunders,
}) {
  const story = useMemo(
    () => (report ? buildGameStory(report, moveHistory) : null),
    [report, moveHistory],
  );

  if (!report) return null;

  const { white, black, evalHistory, moveSummary, blunders } = report;

  const whiteTotalMoves = moveHistory.filter(
    (_, index) => index % 2 === 0,
  ).length;
  const blackTotalMoves = moveHistory.filter(
    (_, index) => index % 2 !== 0,
  ).length;
  const jumpTo = (index) => {
    onJumpToMove && onJumpToMove(index);
    onOpenChange(false);
  };

  const QUALITY_META = {
    Brilliant: { emoji: "💎", bar: "#06b6d4" },
    Excellent: { emoji: "✨", bar: "#10b981" },
    Good: { emoji: "👍", bar: "#22c55e" },
    Inaccuracy: { emoji: "⚠️", bar: "#eab308" },
    Mistake: { emoji: "❌", bar: "#f97316" },
    Blunder: { emoji: "💥", bar: "#ef4444" },
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold flex items-center gap-2">
            📊 Game Report
            <span className="text-xs font-normal text-muted-foreground ml-auto">
              {moveHistory.length} moves analyzed
            </span>
          </DialogTitle>
        </DialogHeader>

        {story && (
          <GameSummary story={story} finalFen={moveSummary.at(-1)?.fen} />
        )}

        {/* Accuracy rings */}
        <div className="flex justify-around py-2">
          <AccuracyRing accuracy={white.accuracy} label="White" />
          <div className="flex flex-col items-center justify-center gap-1">
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
              Accuracy
            </span>
            <div className="w-px h-12 bg-border" />
          </div>
          <AccuracyRing accuracy={black.accuracy} label="Black" />
        </div>

        {/* Quality breakdown */}
        <div className="grid grid-cols-2 gap-4 border border-border rounded-lg p-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">
              White Moves
            </p>
            <div className="space-y-1.5">
              {QUALITY_ORDER.map((q) => (
                <QualityRow
                  key={q}
                  label={q}
                  count={white.counts[q]}
                  emoji={QUALITY_META[q].emoji}
                  color={QUALITY_META[q].bar}
                  total={whiteTotalMoves}
                />
              ))}
            </div>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">
              Black Moves
            </p>
            <div className="space-y-1.5">
              {QUALITY_ORDER.map((q) => (
                <QualityRow
                  key={q}
                  label={q}
                  count={black.counts[q]}
                  emoji={QUALITY_META[q].emoji}
                  color={QUALITY_META[q].bar}
                  total={blackTotalMoves}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Evaluation graph */}
        <EvalGraph evalHistory={evalHistory} onJumpToMove={jumpTo} />

        {story && (
          <TurningPoints turningPoints={story.turningPoints} onJump={jumpTo} />
        )}

        {/* Footer buttons */}
        <div className="flex justify-between items-center pt-1 gap-2">
          {blunders.length > 0 ? (
            <Button
              variant="default"
              size="sm"
              onClick={() => {
                onOpenChange(false);
                onReviewBlunders && onReviewBlunders();
              }}
            >
              🔍 Review {blunders.length} Error
              {blunders.length !== 1 ? "s" : ""}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">
              No blunders or mistakes — clean game! 🎉
            </p>
          )}
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
