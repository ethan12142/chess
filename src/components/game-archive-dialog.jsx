import {
  X,
  Archive,
  Trash2,
  Plus,
  RefreshCw,
  Download,
  Upload,
  Search,
  MoreHorizontal,
  FileUp,
  ClipboardPaste,
  AlertTriangle,
  Sparkles,
  Pencil,
  Trophy,
} from "lucide-react";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";

import EditGameInfoDialog from "@/components/edit-game-info-dialog";
import GameImportDialog from "@/components/game-import-dialog";
import ImportGameDialog from "@/components/import-game-dialog";
import TournamentsPanel from "@/components/tournaments-panel";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { buildAiExport } from "@/lib/ai-export";
import {
  filterRows,
  groupByMonth,
  SORTS,
  summarizeArchivedGame,
  summarizeRows,
  TIME_CLASS_LABELS,
} from "@/lib/archive-view";
import { accountNames } from "@/lib/profiles";
import useGameArchiveStore from "@/store/use-game-archive-store";
import useProfileStore from "@/store/use-profile-store";

const RESULT_META = {
  win: {
    label: "勝",
    bar: "bg-emerald-500",
    badge: "bg-emerald-500/15 text-emerald-400",
  },
  loss: {
    label: "負",
    bar: "bg-rose-500",
    badge: "bg-rose-500/15 text-rose-400",
  },
  draw: {
    label: "和",
    bar: "bg-slate-400",
    badge: "bg-slate-400/15 text-slate-300",
  },
};
const SOURCE_LABELS = {
  "chess.com": "Chess.com",
  lichess: "Lichess",
  manual: "手動",
  coached: "陪練",
};

const accuracyTone = (value) =>
  value >= 85
    ? "text-emerald-400"
    : value >= 70
      ? "text-amber-400"
      : "text-rose-400";

const formatDay = (date) =>
  date.toLocaleDateString(undefined, { month: "numeric", day: "numeric" });

const downloadJson = (json, name) => {
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${name}-${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
};

// ── Small pieces ─────────────────────────────────────────────────────────────
const ColorDot = ({ color }) => (
  <span
    title={color === "w" ? "執白" : "執黑"}
    className={`inline-block h-2.5 w-2.5 rounded-full border shrink-0 ${color === "w" ? "bg-white border-white" : "bg-black border-muted-foreground"}`}
  />
);

const Chip = ({ active, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
      active
        ? "border-primary bg-primary/15 text-primary"
        : "border-border text-muted-foreground hover:text-foreground"
    }`}
  >
    {children}
  </button>
);

const ChipGroup = ({ label, value, onChange, options }) => (
  <div className="flex items-center gap-1.5 flex-wrap">
    <span className="text-[10px] uppercase tracking-wide text-muted-foreground w-8">
      {label}
    </span>
    <Chip active={value === "all"} onClick={() => onChange("all")}>
      全部
    </Chip>
    {options.map(([key, text]) => (
      <Chip key={key} active={value === key} onClick={() => onChange(key)}>
        {text}
      </Chip>
    ))}
  </div>
);

const RecordText = ({ record }) => (
  <span className="tabular-nums">
    <span className="text-emerald-400">{record.win} 勝</span>{" "}
    <span className="text-slate-300">{record.draw} 和</span>{" "}
    <span className="text-rose-400">{record.loss} 負</span>
  </span>
);

// ── One game card ────────────────────────────────────────────────────────────
const GameRow = ({ row, onView, onDelete, onEdit, canIdentify }) => {
  const [confirming, setConfirming] = useState(false);
  const meta = row.result ? RESULT_META[row.result] : null;
  // Pasted PGNs often lack the player's account name or a time control —
  // without them the game can't count toward the weakness statistics.
  // Only flagged on pasted games: imported ones come with full headers.
  const missing =
    row.source === "manual"
      ? [
          canIdentify && !row.myColor && "選手",
          !row.timeClass && "時制",
        ].filter(Boolean)
      : [];

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onView(row.game)}
      onKeyDown={(e) => e.key === "Enter" && onView(row.game)}
      onMouseLeave={() => setConfirming(false)}
      className="group relative flex items-center gap-3 pl-4 pr-2 py-2.5 rounded-lg border border-border/60 bg-secondary/20 hover:bg-secondary/50 cursor-pointer transition-colors"
    >
      <span
        className={`absolute left-1 top-2 bottom-2 w-1 rounded-full ${meta?.bar || "bg-border"}`}
      />

      <span
        className={`w-9 shrink-0 text-center text-xs font-bold rounded-md py-1 ${meta?.badge || "bg-secondary text-muted-foreground"}`}
      >
        {meta?.label || (row.resultTag === "1/2-1/2" ? "½" : row.resultTag)}
      </span>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          {row.myColor ? (
            <>
              <ColorDot color={row.myColor} />
              <span className="truncate">vs {row.opponent}</span>
              {row.opponentElo && (
                <span className="text-xs font-normal text-muted-foreground">
                  {row.opponentElo}
                </span>
              )}
            </>
          ) : (
            <span className="truncate">
              {row.white} <span className="text-muted-foreground">vs</span>{" "}
              {row.black}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-muted-foreground min-w-0">
          <span className="truncate">{row.opening || "未知開局"}</span>
          {row.timeClass && (
            <>
              <span>·</span>
              <span className="shrink-0">
                {TIME_CLASS_LABELS[row.timeClass]}
                {row.timeControl && ` ${row.timeControl}`}
              </span>
            </>
          )}
          <span>·</span>
          <span className="shrink-0">{row.moves} 回合</span>
          <span>·</span>
          <span className="shrink-0">{formatDay(row.playedAt)}</span>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0 text-xs">
        {row.errors > 0 && (
          <span
            title="失誤 + 大失誤"
            className="flex items-center gap-0.5 text-amber-400"
          >
            <AlertTriangle className="h-3 w-3" />
            {row.errors}
          </span>
        )}
        {row.myAccuracy === null ? (
          <span className="tabular-nums text-muted-foreground w-[74px] text-right">
            白 {row.accuracy.w ?? "—"} · 黑 {row.accuracy.b ?? "—"}
          </span>
        ) : (
          <span
            className={`tabular-nums font-semibold w-[74px] text-right ${accuracyTone(row.myAccuracy)}`}
          >
            {row.myAccuracy}%
          </span>
        )}
        <span className="w-14 text-[10px] text-muted-foreground text-right">
          {SOURCE_LABELS[row.source] || row.source}
        </span>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onEdit(row.game);
          }}
          title={
            missing.length
              ? `缺少${missing.join("、")}資料，點這裡補上`
              : "編輯選手、時制、日期"
          }
          className={`rounded px-1.5 py-1 transition-colors flex items-center gap-1 ${
            missing.length
              ? "text-amber-400 hover:bg-amber-500/10 text-[10px] font-semibold"
              : "opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-foreground"
          }`}
        >
          <Pencil className="h-3.5 w-3.5" />
          {missing.length > 0 && `補${missing.join("、")}`}
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (confirming) onDelete(row.id);
            else setConfirming(true);
          }}
          title="刪除"
          className={`rounded px-1.5 py-1 transition-colors ${
            confirming
              ? "bg-destructive/15 text-destructive text-[10px] font-semibold"
              : "opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive"
          }`}
        >
          {confirming ? "確定刪除" : <Trash2 className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  );
};

// ── GameArchiveDialog ────────────────────────────────────────────────────────
/**
 *
 */
export default function GameArchiveDialog({ open, onClose, onLoadPosition }) {
  const {
    archivedGames,
    fetchArchivedGames,
    removeArchivedGame,
    retagAllGames,
    exportArchive,
    importArchive,
  } = useGameArchiveStore();
  const [importOpen, setImportOpen] = useState(false);
  const [viewingGame, setViewingGame] = useState(null);
  const [bulkSource, setBulkSource] = useState(null); // chess.com | lichess | file
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const restoreFileReference = useRef(null);
  const [editingGame, setEditingGame] = useState(null);
  const updateArchivedGame = useGameArchiveStore((s) => s.updateArchivedGame);

  const [query, setQuery] = useState("");
  const [resultFilter, setResultFilter] = useState("all");
  const [timeFilter, setTimeFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [sort, setSort] = useState("newest");
  const [view, setView] = useState("games"); // games | tournaments

  useEffect(() => {
    if (!open) return;
    fetchArchivedGames();
  }, [open, fetchArchivedGames]);

  // "Me" = any of the active profile's tracked accounts.
  const profile = useProfileStore((s) => s.activeProfile());
  const rows = useMemo(() => {
    const myNames = accountNames(profile);
    return archivedGames.map((game) => summarizeArchivedGame(game, myNames));
  }, [archivedGames, profile]);

  const filtered = useMemo(
    () =>
      filterRows(rows, {
        query,
        result: resultFilter,
        timeClass: timeFilter,
        source: sourceFilter,
        sort,
      }),
    [rows, query, resultFilter, timeFilter, sourceFilter, sort],
  );
  const groups = useMemo(
    () =>
      sort === "review"
        ? [
            {
              key: "review",
              label: "依需要複習程度排序（準確率低、失誤多的在前）",
              rows: filtered,
            },
          ]
        : groupByMonth(filtered),
    [filtered, sort],
  );
  const stats = useMemo(() => summarizeRows(filtered), [filtered]);

  // Only offer filters that can match something.
  const present = (key) => new Set(rows.map((r) => r[key]).filter(Boolean));
  const timeClasses = present("timeClass");
  const sources = present("source");
  const hasIdentified = rows.some((r) => r.result);
  const isFiltered =
    query ||
    resultFilter !== "all" ||
    timeFilter !== "all" ||
    sourceFilter !== "all";

  const clearFilters = () => {
    setQuery("");
    setResultFilter("all");
    setTimeFilter("all");
    setSourceFilter("all");
  };

  const handleView = useCallback((game) => {
    setViewingGame(game);
    setImportOpen(true);
  }, []);

  const handleCloseImport = useCallback(() => {
    setImportOpen(false);
    setViewingGame(null);
    fetchArchivedGames();
  }, [fetchArchivedGames]);

  const handleCloseBulk = useCallback(() => {
    setBulkSource(null);
    fetchArchivedGames();
  }, [fetchArchivedGames]);

  const handleRetagAll = useCallback(async () => {
    setBusy("retag");
    try {
      const count = await retagAllGames();
      setNotice(`已重新標記 ${count} 局棋局。`);
    } finally {
      setBusy("");
    }
  }, [retagAllGames]);

  const handleExport = useCallback(async () => {
    downloadJson(await exportArchive(), "chess-coach-backup");
  }, [exportArchive]);

  // Follows the filters on screen. Chess.com is the rating pool being trained
  // for, so it stays first unless another source is picked.
  const handleAiExport = useCallback(() => {
    const data = buildAiExport(filtered, {
      profile,
      primaryPlatform: sourceFilter === "all" ? "chess.com" : sourceFilter,
    });
    downloadJson(JSON.stringify(data, null, 2), "chess-ai-analysis");
    const { exported, unidentified } = data.coverage;
    setNotice(
      `已匯出 ${exported} 局${unidentified ? `；${unidentified} 局認不出你的帳號，未納入` : ""}。`,
    );
  }, [filtered, profile, sourceFilter]);

  const handleRestoreFile = useCallback(
    async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      setBusy("restore");
      try {
        const count = await importArchive(await file.text());
        setNotice(`已還原 ${count} 局棋局。`);
      } catch (error_) {
        setNotice(`還原失敗：${error_.message}`);
      } finally {
        setBusy("");
      }
    },
    [importArchive],
  );

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200 p-4"
        onClick={(e) => e.target === e.currentTarget && onClose()}
      >
        <div className="w-full max-w-3xl bg-card border border-border rounded-xl shadow-2xl flex flex-col h-[85vh]">
          {/* Header */}
          <div className="flex items-center gap-2 px-4 py-3 border-b border-border shrink-0">
            <Archive className="h-4 w-4 text-primary" />
            <span className="font-semibold text-sm">Game Archive</span>
            {rows.length > 0 && (
              <span className="text-xs text-muted-foreground">
                {rows.length} 局
              </span>
            )}

            <div className="ml-auto flex items-center gap-1.5">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" className="gap-1.5 h-8">
                    <Plus className="h-3.5 w-3.5" />
                    匯入棋局
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuItem onSelect={() => setBulkSource("chess.com")}>
                    Chess.com 帳號
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setBulkSource("lichess")}>
                    Lichess 帳號
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setBulkSource("file")}>
                    <FileUp className="h-3.5 w-3.5" />
                    PGN 檔案（可多盤）
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      setViewingGame(null);
                      setImportOpen(true);
                    }}
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    貼上單盤棋
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="h-8 w-8 p-0">
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem
                    disabled={!hasIdentified}
                    onSelect={handleAiExport}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    匯出給 AI 分析
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={rows.length === 0}
                    onSelect={handleExport}
                  >
                    <Download className="h-3.5 w-3.5" />
                    匯出備份
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={Boolean(busy)}
                    onSelect={() => restoreFileReference.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    還原備份
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={rows.length === 0 || Boolean(busy)}
                    onSelect={handleRetagAll}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    重新標記全部失誤
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <input
                ref={restoreFileReference}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={handleRestoreFile}
              />

              <button
                onClick={onClose}
                className="p-1.5 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {(notice || busy) && (
            <div className="px-4 py-1.5 text-[11px] text-primary bg-primary/5 border-b border-border shrink-0">
              {busy === "retag"
                ? "重新標記中…"
                : busy === "restore"
                  ? "還原中…"
                  : notice}
            </div>
          )}

          <div className="flex gap-1 px-4 pt-2.5 shrink-0">
            {[
              ["games", "棋局", Archive],
              ["tournaments", "賽事", Trophy],
            ].map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  view === id
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {view === "tournaments" ? (
            <div className="flex-1 overflow-y-auto px-4 py-3">
              <TournamentsPanel
                rows={rows}
                profileId={profile?.id ?? null}
                onView={handleView}
                onUpdateGame={updateArchivedGame}
              />
            </div>
          ) : rows.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center text-sm text-muted-foreground gap-2 p-8">
              <Archive className="h-10 w-10 opacity-30" />
              還沒有匯入任何棋局。
              <span className="text-xs">
                按右上角「匯入棋局」，從 Chess.com、Lichess 或 PGN 檔匯入。
              </span>
            </div>
          ) : (
            <>
              {/* Stats + filters */}
              <div className="px-4 pt-3 pb-2 space-y-2.5 border-b border-border shrink-0">
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2">
                    <p className="text-[10px] text-muted-foreground">棋局</p>
                    <p className="text-lg font-bold tabular-nums">
                      {stats.total}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2">
                    <p className="text-[10px] text-muted-foreground">戰績</p>
                    {stats.identified > 0 ? (
                      <>
                        <p className="text-sm font-semibold mt-0.5">
                          <RecordText record={stats.record} />
                        </p>
                        <div className="flex h-1 mt-1.5 rounded-full overflow-hidden bg-secondary">
                          {["win", "draw", "loss"].map((k) => (
                            <span
                              key={k}
                              className={RESULT_META[k].bar}
                              style={{
                                width: `${(stats.record[k] / stats.identified) * 100}%`,
                              }}
                            />
                          ))}
                        </div>
                      </>
                    ) : (
                      <p className="text-[11px] text-muted-foreground mt-1">
                        在個人檔案加入帳號後顯示
                      </p>
                    )}
                  </div>
                  <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2">
                    <p className="text-[10px] text-muted-foreground">
                      我的平均準確率
                    </p>
                    <p
                      className={`text-lg font-bold tabular-nums ${stats.avgAccuracy === null ? "text-muted-foreground" : accuracyTone(stats.avgAccuracy)}`}
                    >
                      {stats.avgAccuracy === null
                        ? "—"
                        : `${stats.avgAccuracy}%`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="搜尋對手或開局…"
                      className="w-full h-8 rounded-md border border-border bg-background pl-8 pr-2 text-xs"
                    />
                  </div>
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value)}
                    className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  >
                    {Object.entries(SORTS).map(([key, { label }]) => (
                      <option key={key} value={key}>
                        排序：{label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  {hasIdentified && (
                    <ChipGroup
                      label="結果"
                      value={resultFilter}
                      onChange={setResultFilter}
                      options={[
                        ["win", "勝"],
                        ["draw", "和"],
                        ["loss", "負"],
                      ]}
                    />
                  )}
                  {timeClasses.size > 1 && (
                    <ChipGroup
                      label="節奏"
                      value={timeFilter}
                      onChange={setTimeFilter}
                      options={Object.entries(TIME_CLASS_LABELS).filter(([k]) =>
                        timeClasses.has(k),
                      )}
                    />
                  )}
                  {sources.size > 1 && (
                    <ChipGroup
                      label="來源"
                      value={sourceFilter}
                      onChange={setSourceFilter}
                      options={Object.entries(SOURCE_LABELS).filter(([k]) =>
                        sources.has(k),
                      )}
                    />
                  )}
                </div>
              </div>

              {/* Grouped list */}
              <div className="flex-1 overflow-y-auto px-4 pb-4">
                {filtered.length === 0 ? (
                  <div className="text-center py-12 text-sm text-muted-foreground space-y-2">
                    <p>沒有符合條件的棋局。</p>
                    {isFiltered && (
                      <button
                        onClick={clearFilters}
                        className="text-xs text-primary underline underline-offset-2"
                      >
                        清除篩選
                      </button>
                    )}
                  </div>
                ) : (
                  groups.map((group) => {
                    const groupStats = summarizeRows(group.rows);
                    return (
                      <section key={group.key}>
                        <div className="sticky top-0 z-10 -mx-4 px-4 py-2 bg-card/95 backdrop-blur flex items-center gap-2 text-xs">
                          <span className="font-semibold text-foreground">
                            {group.label}
                          </span>
                          <span className="text-muted-foreground">
                            {group.rows.length} 局
                          </span>
                          {groupStats.identified > 0 && (
                            <span className="ml-auto text-[11px]">
                              <RecordText record={groupStats.record} />
                            </span>
                          )}
                        </div>
                        <div className="space-y-1.5 pb-2">
                          {group.rows.map((row) => (
                            <GameRow
                              key={row.id}
                              row={row}
                              onView={handleView}
                              onDelete={removeArchivedGame}
                              onEdit={setEditingGame}
                              canIdentify={accountNames(profile).length > 0}
                            />
                          ))}
                        </div>
                      </section>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <ImportGameDialog
        key={importOpen ? (viewingGame?.id ?? "new") : "closed"}
        open={importOpen}
        onClose={handleCloseImport}
        initialRecord={viewingGame}
        onLoadPosition={onLoadPosition}
      />

      <EditGameInfoDialog
        key={editingGame?.id ?? "none"}
        record={editingGame}
        myAccounts={(profile?.accounts ?? []).map((a) => a.username)}
        onSave={updateArchivedGame}
        onClose={() => setEditingGame(null)}
      />

      {bulkSource && (
        <GameImportDialog
          key={bulkSource}
          open
          source={bulkSource}
          onClose={handleCloseBulk}
        />
      )}
    </>
  );
}
