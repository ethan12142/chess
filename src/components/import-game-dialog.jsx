import { Chess } from "chess.js";
import { Loader2, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { analyzeFullGame } from "@/lib/analyzer";
import { hashMoveSequence } from "@/lib/game-archive-db";
import { tagGame } from "@/lib/mistake-tagger";
import useGameArchiveStore from "@/store/use-game-archive-store";

const formatDate = (ts) =>
  new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const resultLabel = (result) =>
  result && result !== "*" ? result : "進行中 / 未知";

// ── Accuracy ring (duplicated from game-report-dialog.jsx's small presentational piece) ──
const AccuracyRing = ({ accuracy, label }) => {
  const r = 26;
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
      <svg width="68" height="68" viewBox="0 0 68 68">
        <circle
          cx="34"
          cy="34"
          r={r}
          fill="none"
          stroke="#ffffff15"
          strokeWidth="5"
        />
        <circle
          cx="34"
          cy="34"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="5"
          strokeDasharray={circ}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          transform="rotate(-90 34 34)"
          style={{ transition: "stroke-dashoffset 0.8s ease" }}
        />
        <text
          x="34"
          y="38"
          textAnchor="middle"
          fontSize="14"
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

// ── One tagged mistake row ─────────────────────────────────────────────────
const MistakeRow = ({ move }) => (
  <div className="rounded-lg border border-border/50 bg-secondary/30 p-2.5 space-y-1.5">
    <div className="flex items-center justify-between gap-2">
      <span className="text-sm font-mono font-semibold text-foreground">
        {move.moveNum}
        {move.side === "w" ? "." : "..."} {move.san}
      </span>
      <span className="text-xs text-muted-foreground shrink-0">
        {move.qualityEmoji} {move.quality}
        {move.cpLost !== null && ` · −${move.cpLost} cp`}
      </span>
    </div>
    {move.bestSan && (
      <p className="text-xs text-muted-foreground">
        Better:{" "}
        <span className="text-green-400 font-semibold font-mono">
          {move.bestSan}
        </span>
      </p>
    )}
    <div className="flex flex-wrap gap-1">
      {(move.categories || []).map((c, index) => (
        <span
          key={c.id}
          className={
            index === 0
              ? "text-[10px] px-1.5 py-0.5 rounded-full bg-primary/15 text-primary font-medium"
              : "text-[10px] px-1.5 py-0.5 rounded-full bg-white/[0.07] text-muted-foreground border border-white/10"
          }
        >
          {c.label}
        </span>
      ))}
    </div>
  </div>
);

// ── Build a moveHistory + analyzed archive record from pasted PGN text ────
const buildRecordFromPgn = async (pgnText, onProgress) => {
  const game = new Chess();
  try {
    game.loadPgn(pgnText);
  } catch (error) {
    const isMultiGame = /Expected end of input/i.test(error?.message || "");
    throw new Error(
      isMultiGame
        ? "這看起來像是包含多盤棋的檔案，請一次貼一盤棋。"
        : "PGN 無效，請確認格式後再試一次。",
    );
  }

  const headers = game.getHeaders();
  const hist = game.history({ verbose: true });
  const temporaryGame = new Chess();
  const moveHistory = hist.map((m) => {
    temporaryGame.move(m);
    return { san: m.san, fen: temporaryGame.fen(), from: m.from, to: m.to };
  });

  if (moveHistory.length < 2) {
    throw new Error("這盤棋太短，無法分析。");
  }

  const report = await analyzeFullGame(moveHistory, 10, onProgress);
  if (!report) {
    throw new Error("分析失敗，請再試一次。");
  }

  const taggedMoveSummary = tagGame(report.moveSummary);
  const pgnHash = hashMoveSequence(moveHistory.map((m) => m.san));

  return {
    pgn: game.pgn(),
    pgnHash,
    headers,
    moveHistory,
    analysis: { ...report, moveSummary: taggedMoveSummary },
    depth: 10,
    name: `${headers.White || "White"} vs ${headers.Black || "Black"}`,
  };
};

// ── ImportGameDialog ───────────────────────────────────────────────────────
/**
 *
 */
// Count isError moves for a side, used to pick a sensible default toggle.
const countErrors = (moveSummary, side) =>
  moveSummary.filter((m) => m.side === side && m.isError).length;

const defaultSideFor = (initialRecord) => {
  if (!initialRecord) return "w";
  const white = countErrors(initialRecord.analysis.moveSummary, "w");
  const black = countErrors(initialRecord.analysis.moveSummary, "b");
  return black > white ? "b" : "w";
};

/**
 * Note: this component relies on the parent keying it by
 * `viewingGame?.id ?? "new"` (see game-archive-dialog.jsx) so that
 * switching between "view an archived game" and "import a new one" remounts
 * fresh state via these lazy initializers, instead of syncing state from
 * props inside an effect.
 */
export default function ImportGameDialog({
  open,
  onClose,
  initialRecord,
  onLoadPosition,
}) {
  const { importGame } = useGameArchiveStore();

  const [step, setStep] = useState(initialRecord ? "results" : "paste");
  const [pgnInput, setPgnInput] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState(0);
  const [record, setRecord] = useState(initialRecord || null);
  const [duplicateOf, setDuplicateOf] = useState(null);
  const [selectedSide, setSelectedSide] = useState(() =>
    defaultSideFor(initialRecord),
  );
  const fileInputReference = useRef(null);

  const handleAnalyze = async () => {
    const pgn = pgnInput.trim();
    if (!pgn) {
      setError("請先貼上 PGN。");
      return;
    }
    setError("");
    setStep("analyzing");
    setProgress(0);
    try {
      const built = await buildRecordFromPgn(pgn, (done, total) =>
        setProgress(Math.round((done / total) * 100)),
      );
      const { id, duplicateOf: dupe } = await importGame(built);
      const saved = { ...built, id };
      setRecord(saved);
      setDuplicateOf(dupe && dupe.id !== id ? dupe : null);
      setSelectedSide(defaultSideFor(saved));
      setStep("results");
    } catch (caught) {
      setError(caught.message || "分析時發生錯誤，請再試一次。");
      setStep("paste");
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setPgnInput(String(reader.result || ""));
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleLoadIntoBoard = () => {
    if (!record) return;
    if (!window.confirm("這會取代目前棋盤上的對局，確定嗎？")) return;
    onLoadPosition({ type: "pgn", pgn: record.pgn });
    onClose();
  };

  const mistakes = record
    ? record.analysis.moveSummary.filter(
        (m) => m.side === selectedSide && m.isError,
      )
    : [];
  const accuracy = record
    ? record.analysis[selectedSide === "w" ? "white" : "black"].accuracy
    : 0;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import Game</DialogTitle>
        </DialogHeader>

        {step === "paste" && (
          <div className="space-y-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">
                PGN
              </label>
              <textarea
                value={pgnInput}
                onChange={(e) => {
                  setPgnInput(e.target.value);
                  setError("");
                }}
                placeholder="1. e4 e5 2. Nf3 Nc6 ..."
                rows={10}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs font-mono
                           text-foreground placeholder:text-muted-foreground resize-none
                           focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <p className="text-[10px] text-muted-foreground mt-1">
                貼上從 lichess/chess.com 匯出的單一局 PGN。
              </p>
            </div>

            <input
              ref={fileInputReference}
              type="file"
              accept=".pgn,text/plain"
              className="hidden"
              onChange={handleFileChange}
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => fileInputReference.current?.click()}
              className="gap-1.5"
            >
              <Upload className="h-3.5 w-3.5" />
              上傳 .pgn 檔案
            </Button>

            {error && (
              <p className="text-xs text-red-400 bg-red-400/10 border border-red-400/20 rounded px-2 py-1">
                {error}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleAnalyze}>
                Analyze
              </Button>
            </div>
          </div>
        )}

        {step === "analyzing" && (
          <div className="py-8 flex flex-col items-center gap-3">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">分析中… {progress}%</p>
          </div>
        )}

        {step === "results" && record && (
          <div className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-1">
              <p className="text-sm font-semibold text-foreground">
                {record.headers.White} vs {record.headers.Black}
              </p>
              <p className="text-xs text-muted-foreground">
                {resultLabel(record.headers.Result)}
                {record.headers.Date &&
                  record.headers.Date !== "????.??.??" && (
                    <> · {record.headers.Date}</>
                  )}
              </p>
            </div>

            {duplicateOf && (
              <p className="text-xs text-yellow-400 bg-yellow-400/10 border border-yellow-400/20 rounded px-2 py-1">
                這局棋看起來跟 {formatDate(duplicateOf.createdAt)}{" "}
                匯入的一局很相似。
              </p>
            )}

            {/* White/Black toggle */}
            <div className="flex gap-1 p-1 bg-secondary rounded-md">
              {["w", "b"].map((side) => (
                <button
                  key={side}
                  onClick={() => setSelectedSide(side)}
                  className={`flex-1 py-1.5 rounded text-xs font-semibold transition-colors ${
                    selectedSide === side
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {side === "w" ? "White" : "Black"}
                </button>
              ))}
            </div>

            <div className="flex justify-center">
              <AccuracyRing
                accuracy={accuracy}
                label={
                  selectedSide === "w" ? "White accuracy" : "Black accuracy"
                }
              />
            </div>

            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {mistakes.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-6">
                  {selectedSide === "w" ? "White" : "Black"} 這局沒有明顯的錯誤
                  🎉
                </p>
              ) : (
                mistakes.map((m) => (
                  <MistakeRow key={`${m.moveNum}-${m.side}`} move={m} />
                ))
              )}
            </div>

            <div className="flex justify-between items-center pt-1 gap-2">
              <Button variant="ghost" size="sm" onClick={handleLoadIntoBoard}>
                Load into board for deeper review
              </Button>
              <Button variant="ghost" size="sm" onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
