import { Key } from "lucide-react";
import { useState, useEffect } from "react";

import CloudSyncSection from "@/components/cloud-sync-section";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ENV_GOOGLE_API_KEY, ENV_OPENAI_API_KEY } from "@/hooks/use-ai-chat";
import { aiSettingsChanged } from "@/lib/ai-settings-sync";
import {
  ANALYSIS_DEPTH_KEY,
  ANALYSIS_DEPTHS,
  getAnalysisDepth,
} from "@/lib/analyzer";
import {
  COACH_LANGUAGE_KEY,
  COACH_LANGUAGES,
  getCoachLanguage,
} from "@/lib/coach-language";
import { DEFAULT_GEMINI_MODEL, GEMINI_MODELS } from "@/lib/google-ai";

// ── Board Display toggle row (applies immediately, no Save button) ─────────
const DisplayToggleRow = ({ label, description, checked, onCheckedChange }) => (
  <div className="flex items-center justify-between gap-3 py-1.5">
    <div>
      <p className="text-sm">{label}</p>
      {description && (
        <p className="text-xs text-muted-foreground">{description}</p>
      )}
    </div>
    <Switch checked={checked} onCheckedChange={onCheckedChange} />
  </div>
);

const OPENAI_MODELS = [
  { id: "gpt-4o-mini", label: "GPT-4o Mini" },
  { id: "gpt-4o", label: "GPT-4o" },
  { id: "gpt-4-turbo", label: "GPT-4 Turbo" },
  { id: "gpt-3.5-turbo", label: "GPT-3.5 Turbo" },
];

/**
 *
 */
const SettingsDialog = ({
  open,
  onOpenChange,
  showEvalBar,
  onShowEvalBarChange,
  showEngineLines,
  onShowEngineLinesChange,
  showSuggestionArrow,
  onShowSuggestionArrowChange,
  showMoveFeedback,
  onShowMoveFeedbackChange,
  allDisplayOn,
  onToggleAllDisplay,
}) => {
  const [provider, setProvider] = useState("google");
  const [googleApiKey, setGoogleApiKey] = useState("");
  const [googleModel, setGoogleModel] = useState(DEFAULT_GEMINI_MODEL);
  const [openaiApiKey, setOpenaiApiKey] = useState("");
  const [openaiModel, setOpenaiModel] = useState("gpt-4o-mini");
  const [elo, setElo] = useState("1000");
  const [coachLanguage, setCoachLanguage] = useState(getCoachLanguage);
  const [analysisDepth, setAnalysisDepth] = useState(getAnalysisDepth);

  useEffect(() => {
    if (!open) return;
    setProvider(localStorage.getItem("chess-ai-provider") || "google");
    setGoogleApiKey(localStorage.getItem("chess-google-api-key") || "");
    setGoogleModel(
      localStorage.getItem("chess-google-model") || DEFAULT_GEMINI_MODEL,
    );
    setOpenaiApiKey(localStorage.getItem("chess-coach-api-key") || "");
    setOpenaiModel(localStorage.getItem("chess-coach-model") || "gpt-4o-mini");
    setElo(localStorage.getItem("chess-coach-elo") || "1000");
    setCoachLanguage(getCoachLanguage());
    setAnalysisDepth(getAnalysisDepth());
  }, [open]);

  /**
   *
   */
  const handleSave = () => {
    const parsedElo = Math.max(100, Math.min(3000, parseInt(elo, 10) || 1000));
    localStorage.setItem("chess-ai-provider", provider);
    localStorage.setItem("chess-google-api-key", googleApiKey);
    localStorage.setItem("chess-google-model", googleModel);
    localStorage.setItem("chess-coach-api-key", openaiApiKey);
    localStorage.setItem("chess-coach-model", openaiModel);
    localStorage.setItem("chess-coach-elo", String(parsedElo));
    localStorage.setItem(COACH_LANGUAGE_KEY, coachLanguage);
    localStorage.setItem(ANALYSIS_DEPTH_KEY, String(analysisDepth));
    aiSettingsChanged();
    onOpenChange(false);
  };

  const isGoogle = provider === "google";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Scrolls on short screens; Save stays pinned at the bottom. */}
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Key className="h-4 w-4" />
            Settings
          </DialogTitle>
          <DialogDescription>
            Board display, analysis depth, and optional AI. API keys are stored
            only in your browser.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <CloudSyncSection />

          {/* Board Display — applies immediately, independent of Save below */}
          <div className="space-y-1 rounded-md border border-border p-3">
            <div className="flex items-center justify-between pb-1 mb-1 border-b border-border">
              <label className="text-sm font-medium">Board Display</label>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={onToggleAllDisplay}
              >
                {allDisplayOn ? "Hide All" : "Show All"}
              </Button>
            </div>
            <DisplayToggleRow
              label="Evaluation Bar"
              checked={showEvalBar}
              onCheckedChange={onShowEvalBarChange}
            />
            <DisplayToggleRow
              label="Engine Lines"
              checked={showEngineLines}
              onCheckedChange={onShowEngineLinesChange}
            />
            <DisplayToggleRow
              label="Suggestion Arrow"
              checked={showSuggestionArrow}
              onCheckedChange={onShowSuggestionArrowChange}
            />
            <DisplayToggleRow
              label="Move Feedback"
              checked={showMoveFeedback}
              onCheckedChange={onShowMoveFeedbackChange}
            />
          </div>

          {/* AI coach language */}
          <div className="space-y-2">
            <label className="text-sm font-medium">
              AI 教練語言 Coach Language
            </label>
            <div className="grid grid-cols-2 gap-2">
              {COACH_LANGUAGES.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setCoachLanguage(value)}
                  className={`rounded-md border px-2 py-2 text-sm font-medium transition-colors ${
                    coachLanguage === value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border hover:bg-secondary"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              AI 回答、Think Like a GM
              都用這個語言；棋步仍用標準記譜（Nf3、O-O）。
            </p>
          </div>

          {/* ELO Rating */}
          <div className="space-y-2">
            <label className="text-sm font-medium">Your ELO Rating</label>
            <Input
              type="number"
              placeholder="1000"
              min={100}
              max={3000}
              value={elo}
              onChange={(e) => setElo(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Used to tailor coaching depth and vocabulary to your level.
            </p>
          </div>

          {/* Post-game analysis depth */}
          <div className="space-y-2">
            <label className="text-sm font-medium">
              分析深度 Analysis Depth
            </label>
            <div className="grid grid-cols-4 gap-2">
              {ANALYSIS_DEPTHS.map(({ depth, label }) => (
                <button
                  key={depth}
                  type="button"
                  onClick={() => setAnalysisDepth(depth)}
                  className={`rounded-md border px-2 py-2 text-sm font-medium transition-colors ${
                    analysisDepth === depth
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-input bg-transparent hover:bg-accent"
                  }`}
                >
                  {label}
                  <span className="block text-[10px] font-normal opacity-80">
                    depth {depth}
                  </span>
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {ANALYSIS_DEPTHS.find((d) => d.depth === analysisDepth)?.hint}.
              Used for the post-game report and Game Archive imports.
            </p>
          </div>

          {/* AI features are optional — everything else runs locally. */}
          <div className="rounded-md border border-dashed border-border px-3 py-2 space-y-1">
            <p className="text-sm font-medium">
              AI 功能（選用）
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                不填 key 也能正常使用
              </span>
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              引擎分析、局面觀、分析報告、失誤標記、殘局庫都在瀏覽器裡計算，不需要
              API key。填了 key 才會多出：報告的「AI 潤飾」、AI Coach
              聊天、Think Like a GM 的 AI 講解。
            </p>
          </div>

          {/* AI Provider */}
          <div className="space-y-2">
            <label className="text-sm font-medium">AI Provider</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setProvider("google")}
                className={`rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
                  isGoogle
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-transparent hover:bg-accent"
                }`}
              >
                Google Gemini
              </button>
              <button
                type="button"
                onClick={() => setProvider("openai")}
                className={`rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
                  !isGoogle
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-transparent hover:bg-accent"
                }`}
              >
                OpenAI
              </button>
            </div>
          </div>

          {/* Google Gemini fields */}
          {isGoogle && (
            <>
              <div className="space-y-2">
                <label className="text-sm font-medium">Google API Key</label>
                <Input
                  type="password"
                  placeholder={
                    ENV_GOOGLE_API_KEY ? "使用 .env.local 的 key" : "AIza..."
                  }
                  value={googleApiKey}
                  onChange={(e) => setGoogleApiKey(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Get your key at{" "}
                  <span className="font-mono">aistudio.google.com</span>
                </p>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium">Gemini Model</label>
                <select
                  value={googleModel}
                  onChange={(e) => setGoogleModel(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {GEMINI_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} — {m.description}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  Gemini models support agentic board control — the AI can move
                  pieces and set positions while teaching.
                </p>
              </div>
            </>
          )}

          {/* OpenAI fields */}
          {!isGoogle && (
            <>
              <div className="space-y-2">
                <label className="text-sm font-medium">OpenAI API Key</label>
                <Input
                  type="password"
                  placeholder={
                    ENV_OPENAI_API_KEY ? "使用 .env.local 的 key" : "sk-..."
                  }
                  value={openaiApiKey}
                  onChange={(e) => setOpenaiApiKey(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium">Model</label>
                <select
                  value={openaiModel}
                  onChange={(e) => setOpenaiModel(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {OPENAI_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {/* Actions */}
          <div className="sticky -bottom-6 -mx-6 -mb-6 flex justify-end gap-2 border-t border-border bg-background px-6 py-3">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave}>Save</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default SettingsDialog;
