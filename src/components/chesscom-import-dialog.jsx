import { CheckCircle2, ChevronLeft, Loader2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { fetchArchiveMonths, fetchMonthGames } from "@/lib/chesscom-api";
import { findArchivedGamesBySourceId } from "@/lib/game-archive-db";
import { buildRecordFromPgn } from "@/lib/pgn-import";
import useGameArchiveStore from "@/store/use-game-archive-store";

const USERNAME_STORAGE_KEY = "chess-coach-chesscom-username";

const MONTH_NAMES = [
  "1月",
  "2月",
  "3月",
  "4月",
  "5月",
  "6月",
  "7月",
  "8月",
  "9月",
  "10月",
  "11月",
  "12月",
];

const monthLabel = (m) => `${m.year}年${MONTH_NAMES[m.month - 1]}`;

const formatGameDate = (endTime) =>
  endTime ? new Date(endTime * 1000).toLocaleDateString() : "";

/**
 *
 */
export default function ChesscomImportDialog({ open, onClose }) {
  const { importGame } = useGameArchiveStore();

  const [step, setStep] = useState("username"); // "username" | "month" | "games" | "importing" | "done"
  const [username, setUsername] = useState(
    () => localStorage.getItem(USERNAME_STORAGE_KEY) || "",
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [months, setMonths] = useState([]);
  const [selectedMonth, setSelectedMonth] = useState(null);
  const [games, setGames] = useState([]);
  const [alreadyImported, setAlreadyImported] = useState(() => new Set());
  const [selectedUrls, setSelectedUrls] = useState(() => new Set());
  const [rowStatus, setRowStatus] = useState({}); // url -> { status, progress }
  const [summary, setSummary] = useState(null);

  const resetToUsername = () => {
    setStep("username");
    setError("");
    setMonths([]);
    setSelectedMonth(null);
    setGames([]);
    setAlreadyImported(new Set());
    setSelectedUrls(new Set());
    setRowStatus({});
    setSummary(null);
  };

  const handleClose = () => {
    resetToUsername();
    onClose();
  };

  const handleFetchMonths = async () => {
    const name = username.trim();
    if (!name) {
      setError("請輸入 Chess.com 使用者名稱。");
      return;
    }
    setError("");
    setLoading(true);
    try {
      const fetchedMonths = await fetchArchiveMonths(name);
      localStorage.setItem(USERNAME_STORAGE_KEY, name);
      setMonths(fetchedMonths);
      setStep("month");
    } catch (caught) {
      setError(caught.message || "抓取失敗，請再試一次。");
    } finally {
      setLoading(false);
    }
  };

  const handleSelectMonth = async (month) => {
    setError("");
    setLoading(true);
    try {
      const fetchedGames = await fetchMonthGames(
        username.trim(),
        month.year,
        month.month,
      );
      const importedSet = new Set();
      for (const game of fetchedGames) {
        const dupes = await findArchivedGamesBySourceId(game.url);
        if (dupes.length > 0) importedSet.add(game.url);
      }
      setSelectedMonth(month);
      setGames(fetchedGames);
      setAlreadyImported(importedSet);
      setSelectedUrls(
        new Set(
          fetchedGames.map((g) => g.url).filter((url) => !importedSet.has(url)),
        ),
      );
      setStep("games");
    } catch (caught) {
      setError(caught.message || "抓取失敗，請再試一次。");
    } finally {
      setLoading(false);
    }
  };

  const toggleSelected = (url) => {
    setSelectedUrls((previous) => {
      const next = new Set(previous);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  const handleStartImport = async () => {
    const toImport = games.filter((g) => selectedUrls.has(g.url));
    setStep("importing");
    setRowStatus(
      Object.fromEntries(
        toImport.map((g) => [g.url, { status: "pending", progress: 0 }]),
      ),
    );

    let imported = 0;
    let failed = 0;
    for (const game of toImport) {
      setRowStatus((previous) => ({
        ...previous,
        [game.url]: { status: "analyzing", progress: 0 },
      }));
      try {
        const record = await buildRecordFromPgn(
          game.pgn,
          (done, total) => {
            setRowStatus((previous) => ({
              ...previous,
              [game.url]: {
                status: "analyzing",
                progress: Math.round((done / total) * 100),
              },
            }));
          },
          { sourceId: game.url, source: "chess.com" },
        );

        await importGame(record);
        imported += 1;
        setRowStatus((previous) => ({
          ...previous,
          [game.url]: { status: "done", progress: 100 },
        }));
      } catch {
        failed += 1;
        setRowStatus((previous) => ({
          ...previous,
          [game.url]: { status: "failed", progress: 0 },
        }));
      }
    }

    setSummary({ imported, failed, skipped: alreadyImported.size });
    setStep("done");
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && handleClose()}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import from Chess.com</DialogTitle>
        </DialogHeader>

        {step === "username" && (
          <div className="space-y-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">
                Chess.com 使用者名稱
              </label>
              <Input
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setError("");
                }}
                placeholder="e.g. hikaru"
                onKeyDown={(e) => e.key === "Enter" && handleFetchMonths()}
              />
            </div>
            {error && (
              <p className="text-xs text-red-400 bg-red-400/10 border border-red-400/20 rounded px-2 py-1">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={handleClose}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleFetchMonths} disabled={loading}>
                {loading ? "查詢中…" : "查詢"}
              </Button>
            </div>
          </div>
        )}

        {step === "month" && (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">選擇要匯入的月份</p>
            <div className="space-y-1.5 max-h-72 overflow-y-auto">
              {months.map((m) => (
                <button
                  key={m.url}
                  onClick={() => handleSelectMonth(m)}
                  disabled={loading}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-secondary/40 hover:bg-secondary/70 border border-border/50 text-sm text-foreground transition-colors"
                >
                  {monthLabel(m)}
                </button>
              ))}
            </div>
            {error && (
              <p className="text-xs text-red-400 bg-red-400/10 border border-red-400/20 rounded px-2 py-1">
                {error}
              </p>
            )}
            <div className="flex justify-between">
              <Button
                variant="ghost"
                size="sm"
                onClick={resetToUsername}
                className="gap-1"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                換帳號
              </Button>
              <Button variant="ghost" size="sm" onClick={handleClose}>
                Close
              </Button>
            </div>
          </div>
        )}

        {step === "games" && (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              {monthLabel(selectedMonth)} · 共 {games.length} 局
              {alreadyImported.size > 0 &&
                ` · ${alreadyImported.size} 局已匯入`}
            </p>
            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {games.map((game) => {
                const imported = alreadyImported.has(game.url);
                return (
                  <label
                    key={game.url}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-sm ${
                      imported
                        ? "bg-secondary/10 border-border/30 text-muted-foreground/60"
                        : "bg-secondary/40 border-border/50 text-foreground"
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={imported}
                      checked={imported || selectedUrls.has(game.url)}
                      onChange={() => toggleSelected(game.url)}
                    />
                    <span className="flex-1 truncate">
                      {game.white?.username} vs {game.black?.username}
                    </span>
                    <span className="text-xs shrink-0">
                      {formatGameDate(game.end_time)}
                    </span>
                    {imported && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary/15 text-primary shrink-0">
                        已匯入
                      </span>
                    )}
                  </label>
                );
              })}
              {games.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-6">
                  這個月沒有棋局。
                </p>
              )}
            </div>
            <div className="flex justify-between items-center pt-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setStep("month")}
                className="gap-1"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                選其他月份
              </Button>
              <Button
                size="sm"
                onClick={handleStartImport}
                disabled={selectedUrls.size === 0}
              >
                分析已選取的 {selectedUrls.size} 局
              </Button>
            </div>
          </div>
        )}

        {step === "importing" && (
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {games
              .filter((g) => selectedUrls.has(g.url))
              .map((game) => {
                const status = rowStatus[game.url] || {
                  status: "pending",
                  progress: 0,
                };
                return (
                  <div
                    key={game.url}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg bg-secondary/30 border border-border/50 text-sm"
                  >
                    <span className="flex-1 truncate">
                      {game.white?.username} vs {game.black?.username}
                    </span>
                    {status.status === "analyzing" && (
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        {status.progress}%
                      </span>
                    )}
                    {status.status === "done" && (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    )}
                    {status.status === "failed" && (
                      <span className="text-xs text-red-400 shrink-0">
                        失敗
                      </span>
                    )}
                    {status.status === "pending" && (
                      <span className="text-xs text-muted-foreground shrink-0">
                        等待中
                      </span>
                    )}
                  </div>
                );
              })}
          </div>
        )}

        {step === "done" && summary && (
          <div className="space-y-4">
            <div className="text-center py-4 space-y-1">
              <CheckCircle2 className="h-8 w-8 text-emerald-400 mx-auto" />
              <p className="text-sm text-foreground">
                成功匯入 {summary.imported} 局
                {summary.failed > 0 && `，失敗 ${summary.failed} 局`}
                {summary.skipped > 0 && `，略過 ${summary.skipped} 局重複`}
              </p>
            </div>
            <div className="flex justify-between">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setStep("month")}
                className="gap-1"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                匯入其他月份
              </Button>
              <Button size="sm" onClick={handleClose}>
                Close
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
