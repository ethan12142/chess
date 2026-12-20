import { Chess } from "chess.js";
import { CheckCircle2, ChevronLeft, FileUp, Loader2 } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { fetchArchiveMonths, fetchMonthGames } from "@/lib/chesscom-api";
import {
  findArchivedGamesByHash,
  findArchivedGamesBySourceId,
  saveArchivedGame,
  hashMoveSequence,
} from "@/lib/game-archive-db";
import {
  normalizeChesscomGame,
  normalizePgnGame,
  withBackfilledClocks,
  withBackfilledTournament,
  splitPgnGames,
} from "@/lib/game-sources";
import {
  fetchLichessMonthGames,
  fetchLichessUser,
  LICHESS_TOKEN_KEY,
  monthsSince,
} from "@/lib/lichess-api";
import { buildRecordFromPgn } from "@/lib/pgn-import";
import { ownsRecord } from "@/lib/profiles";
import useGameArchiveStore from "@/store/use-game-archive-store";
import useProfileStore from "@/store/use-profile-store";

const SOURCES = {
  "chess.com": {
    title: "Import from Chess.com",
  },
  lichess: { title: "Import from Lichess" },
  file: { title: "匯入 PGN 檔（多盤）" },
};

const readStorage = (key) => {
  try {
    return (key && localStorage.getItem(key)) || "";
  } catch {
    return "";
  }
};
const writeStorage = (key, value) => {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
};

const monthLabel = (m) => `${m.year} 年 ${m.month} 月`;
const formatDate = (ms) => (ms ? new Date(ms).toLocaleDateString() : "");

const RESULT_STYLES = {
  "1-0": "bg-white text-black",
  "0-1": "bg-black text-white border border-border",
  "1/2-1/2": "bg-secondary text-muted-foreground",
};

/**
 * This profile's archived copy of a game, if any. By source URL, else by
 * move hash. (Another profile may own the same game — e.g. two students who
 * played each other — so other profiles' copies don't count.)
 */
const findImportedCopy = async (game, profile) => {
  const mine = (records) => records.find((r) => ownsRecord(r, profile)) ?? null;
  if (game.sourceId) {
    const copy = mine(await findArchivedGamesBySourceId(game.sourceId));
    if (copy) return copy;
  }
  try {
    const chess = new Chess();
    chess.loadPgn(game.pgn);
    const hash = hashMoveSequence(chess.history());
    return mine(await findArchivedGamesByHash(hash));
  } catch {
    return null;
  }
};

const ErrorNote = ({ children }) =>
  children ? (
    <p className="text-xs text-red-400 bg-red-400/10 border border-red-400/20 rounded px-2 py-1">
      {children}
    </p>
  ) : null;

const TokenField = ({ value, onChange }) => (
  <div className="space-y-1.5 rounded-md border border-border p-2">
    <Input
      type="password"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="lip_xxxxxxxxxxxxxxxx"
    />
    <p className="text-[11px] text-muted-foreground leading-relaxed">
      Lichess 目前匯出整個帳號的棋局時可能需要 token。到{" "}
      <a
        href="https://lichess.org/account/oauth/token"
        target="_blank"
        rel="noreferrer"
        className="text-primary underline"
      >
        lichess.org/account/oauth/token
      </a>{" "}
      建立一個（不用勾任何權限）。Token 只存在這台電腦的瀏覽器，只會傳給
      lichess.org。
    </p>
    <p className="text-[11px] text-muted-foreground">
      不想用 token？在 Lichess 網站下載棋局 PGN 檔，改用「匯入 PGN 檔」。
    </p>
  </div>
);

/**
 * Bulk import from Chess.com, Lichess or a multi-game PGN file: pick the
 * games, then analyze each with Stockfish into the archive.
 * @param {{ open: boolean, onClose: () => void, source: 'chess.com'|'lichess'|'file' }} props
 */
export default function GameImportDialog({ open, onClose, source }) {
  const { importGame } = useGameArchiveStore();
  const profile = useProfileStore((s) => s.activeProfile());
  const addAccountToActive = useProfileStore((s) => s.addAccountToActive);
  const config = SOURCES[source] || SOURCES.file;
  // This profile's accounts on this platform, offered as one-click picks.
  const knownAccounts = (profile?.accounts ?? []).filter(
    (a) => a.platform === source,
  );

  const [step, setStep] = useState("connect"); // connect | month | games | importing | done
  const [username, setUsername] = useState(
    () => knownAccounts[0]?.username ?? "",
  );
  const [token, setToken] = useState(() => readStorage(LICHESS_TOKEN_KEY));
  const [showToken, setShowToken] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [months, setMonths] = useState([]);
  const [listLabel, setListLabel] = useState("");
  const [games, setGames] = useState([]);
  const [alreadyImported, setAlreadyImported] = useState(() => new Set());
  const [selected, setSelected] = useState(() => new Set());
  const [rowStatus, setRowStatus] = useState({}); // index → { status, progress }
  const [summary, setSummary] = useState(null);
  const [pasted, setPasted] = useState("");
  const fileReference = useRef(null);

  const reset = () => {
    setStep("connect");
    setError("");
    setMonths([]);
    setGames([]);
    setAlreadyImported(new Set());
    setSelected(new Set());
    setRowStatus({});
    setSummary(null);
    setPasted("");
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  // ── Show a list of games to pick from ──
  const showGames = async (list, label) => {
    const imported = new Set();
    let clocksAdded = 0;
    let eventsAdded = 0;
    for (const [index, game] of list.entries()) {
      const copy = await findImportedCopy(game, profile);
      if (!copy) continue;
      imported.add(index);
      const withClocks = withBackfilledClocks(copy, game.pgn);
      if (withClocks) clocksAdded += 1;
      const base = withClocks ?? copy;
      const withEvent = withBackfilledTournament(base, game.tournament);
      if (withEvent) eventsAdded += 1;
      if (withClocks || withEvent) await saveArchivedGame(withEvent ?? base);
    }
    setGames(list);
    const added = [
      clocksAdded && `${clocksAdded} 局補上時鐘`,
      eventsAdded && `${eventsAdded} 局補上賽事`,
    ].filter(Boolean);
    setListLabel(added.length ? `${label}（已為 ${added.join("、")}）` : label);
    setAlreadyImported(imported);
    setSelected(
      new Set(
        list.map((_, index) => index).filter((index) => !imported.has(index)),
      ),
    );
    setStep("games");
  };

  const run = async (task) => {
    setError("");
    setLoading(true);
    try {
      await task();
    } catch (caught) {
      setError(caught.message || "抓取失敗，請再試一次。");
      if (caught.needsToken) setShowToken(true);
    } finally {
      setLoading(false);
    }
  };

  // ── Step 1: connect ──
  const handleConnect = () =>
    run(async () => {
      const name = username.trim();
      if (!name) throw new Error("請輸入使用者名稱。");
      if (source === "chess.com") {
        const list = await fetchArchiveMonths(name);
        setMonths(
          list.map((m) => ({ year: m.year, month: m.month, key: m.url })),
        );
      } else {
        const user = await fetchLichessUser(name);
        setMonths(monthsSince(user.createdAt));
        writeStorage(LICHESS_TOKEN_KEY, token.trim());
      }
      // Remember it as one of this player's accounts.
      addAccountToActive(source, name);
      setStep("month");
    });

  const handleFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    await loadPgnText(await file.text(), file.name);
  };

  const loadPgnText = (text, label) =>
    run(async () => {
      const list = splitPgnGames(text).map(normalizePgnGame);
      if (list.length === 0) throw new Error("檔案裡找不到任何棋局。");
      await showGames(list, `${label} · 共 ${list.length} 局`);
    });

  // ── Step 2: month ──
  const handleSelectMonth = (month) =>
    run(async () => {
      if (source === "lichess") writeStorage(LICHESS_TOKEN_KEY, token.trim());
      const list =
        source === "chess.com"
          ? (
              await fetchMonthGames(username.trim(), month.year, month.month)
            ).map(normalizeChesscomGame)
          : await fetchLichessMonthGames(
              username.trim(),
              month.year,
              month.month,
              token,
            );
      await showGames(list, monthLabel(month));
    });

  const toggle = (index) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  const selectable = games
    .map((_, index) => index)
    .filter((index) => !alreadyImported.has(index));
  const allSelected =
    selectable.length > 0 && selectable.every((index) => selected.has(index));

  // ── Step 3: analyze & import ──
  const handleStartImport = async () => {
    const indices = [...selected].sort((a, b) => a - b);
    setStep("importing");
    setRowStatus(
      Object.fromEntries(
        indices.map((index) => [index, { status: "pending", progress: 0 }]),
      ),
    );
    let imported = 0;
    let failed = 0;
    for (const index of indices) {
      const game = games[index];
      const update = (status) =>
        setRowStatus((previous) => ({ ...previous, [index]: status }));
      update({ status: "analyzing", progress: 0 });
      try {
        const record = await buildRecordFromPgn(
          game.pgn,
          (done, total) =>
            update({
              status: "analyzing",
              progress: Math.round((done / total) * 100),
            }),
          { sourceId: game.sourceId, source: game.source },
        );
        await importGame(
          game.tournament ? { ...record, tournament: game.tournament } : record,
        );
        imported += 1;
        update({ status: "done", progress: 100 });
      } catch {
        failed += 1;
        update({ status: "failed", progress: 0 });
      }
    }
    setSummary({ imported, failed, skipped: alreadyImported.size });
    setStep("done");
  };

  const backToList = source === "file" ? "connect" : "month";

  return (
    <Dialog open={open} onOpenChange={(v) => !v && handleClose()}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{config.title}</DialogTitle>
        </DialogHeader>

        {step === "connect" && source !== "file" && (
          <div className="space-y-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">
                {source === "lichess" ? "Lichess" : "Chess.com"} 使用者名稱
              </label>
              <Input
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setError("");
                }}
                placeholder={
                  source === "lichess" ? "e.g. DrNykterstein" : "e.g. hikaru"
                }
                onKeyDown={(e) => e.key === "Enter" && handleConnect()}
              />
              {knownAccounts.length > 1 && (
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {knownAccounts.map((a) => (
                    <button
                      key={a.username}
                      type="button"
                      onClick={() => setUsername(a.username)}
                      className={`px-2 py-0.5 rounded-full text-[11px] border transition-colors ${
                        username === a.username
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {a.username}
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-muted-foreground mt-1.5">
                匯入到「{profile?.name}
                」的棋局。新的帳號會自動加進這個人的追蹤帳號。
              </p>
            </div>

            {source === "lichess" && (
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="text-[11px] text-primary underline underline-offset-2"
                >
                  {showToken ? "隱藏" : "設定"} Lichess API token（選填）
                </button>
                {showToken && <TokenField value={token} onChange={setToken} />}
              </div>
            )}

            <ErrorNote>{error}</ErrorNote>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={handleClose}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleConnect} disabled={loading}>
                {loading ? "查詢中…" : "查詢"}
              </Button>
            </div>
          </div>
        )}

        {step === "connect" && source === "file" && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => fileReference.current?.click()}
              disabled={loading}
              className="w-full flex flex-col items-center gap-2 rounded-lg border-2 border-dashed border-border hover:border-primary/60 hover:bg-primary/5 py-8 transition-colors"
            >
              <FileUp className="h-6 w-6 text-primary" />
              <span className="text-sm font-medium">選擇 .pgn 檔案</span>
              <span className="text-[11px] text-muted-foreground">
                可包含多盤棋 · Lichess / Chess.com / 其他平台下載的都可以
              </span>
            </button>
            <input
              ref={fileReference}
              type="file"
              accept=".pgn,application/x-chess-pgn,text/plain"
              className="hidden"
              onChange={handleFile}
            />
            <div className="text-[11px] text-muted-foreground text-center">
              或直接貼上
            </div>
            <textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              rows={4}
              placeholder={'[Event "..."]\n1. e4 e5 2. Nf3 ...'}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs font-mono resize-none"
            />
            <ErrorNote>{error}</ErrorNote>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={handleClose}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={loading || !pasted.trim()}
                onClick={() => loadPgnText(pasted, "貼上的 PGN")}
              >
                {loading ? "讀取中…" : "讀取棋局"}
              </Button>
            </div>
          </div>
        )}

        {step === "month" && (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">選擇要匯入的月份</p>
            <div className="grid grid-cols-3 gap-1.5 max-h-72 overflow-y-auto">
              {months.map((m) => (
                <button
                  key={m.key}
                  onClick={() => handleSelectMonth(m)}
                  disabled={loading}
                  className="px-2 py-2 rounded-lg bg-secondary/40 hover:bg-secondary/70 border border-border/50 text-sm text-foreground transition-colors disabled:opacity-50"
                >
                  {monthLabel(m)}
                </button>
              ))}
            </div>
            {loading && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" /> 抓取棋局中…
              </p>
            )}
            <ErrorNote>{error}</ErrorNote>
            {source === "lichess" && showToken && (
              <>
                <TokenField value={token} onChange={setToken} />
                <p className="text-[11px] text-muted-foreground">
                  填好 token 後，再點一次要匯入的月份。
                </p>
              </>
            )}
            <div className="flex justify-between">
              <Button
                variant="ghost"
                size="sm"
                onClick={reset}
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
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {listLabel} · {games.length} 局
                {alreadyImported.size > 0 &&
                  ` · ${alreadyImported.size} 局已匯入`}
              </span>
              {selectable.length > 0 && (
                <button
                  onClick={() =>
                    setSelected(allSelected ? new Set() : new Set(selectable))
                  }
                  className="text-primary hover:underline"
                >
                  {allSelected ? "全部取消" : "全選"}
                </button>
              )}
            </div>
            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {games.map((game, index) => {
                const imported = alreadyImported.has(index);
                return (
                  <label
                    key={game.sourceId || index}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-sm ${
                      imported
                        ? "bg-secondary/10 border-border/30 text-muted-foreground/60"
                        : "bg-secondary/40 border-border/50 text-foreground cursor-pointer"
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={imported}
                      checked={imported || selected.has(index)}
                      onChange={() => toggle(index)}
                    />
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 tabular-nums ${RESULT_STYLES[game.result] || "bg-secondary text-muted-foreground"}`}
                    >
                      {game.result === "1/2-1/2" ? "½-½" : game.result}
                    </span>
                    <span className="flex-1 truncate">
                      {game.white}
                      {game.whiteElo && (
                        <span className="text-muted-foreground">
                          {" "}
                          ({game.whiteElo})
                        </span>
                      )}{" "}
                      vs {game.black}
                      {game.blackElo && (
                        <span className="text-muted-foreground">
                          {" "}
                          ({game.blackElo})
                        </span>
                      )}
                    </span>
                    <span className="text-xs shrink-0 text-muted-foreground">
                      {formatDate(game.playedAt)}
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
                  這段期間沒有棋局。
                </p>
              )}
            </div>
            <div className="flex justify-between items-center pt-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setStep(backToList)}
                className="gap-1"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                {source === "file" ? "換檔案" : "選其他月份"}
              </Button>
              <Button
                size="sm"
                onClick={handleStartImport}
                disabled={selected.size === 0}
              >
                分析已選取的 {selected.size} 局
              </Button>
            </div>
          </div>
        )}

        {step === "importing" && (
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {[...selected]
              .sort((a, b) => a - b)
              .map((index) => {
                const game = games[index];
                const status = rowStatus[index] || { status: "pending" };
                return (
                  <div
                    key={index}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg bg-secondary/30 border border-border/50 text-sm"
                  >
                    <span className="flex-1 truncate">
                      {game.white} vs {game.black}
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
                onClick={() => setStep(backToList)}
                className="gap-1"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                {source === "file" ? "匯入其他檔案" : "匯入其他月份"}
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
