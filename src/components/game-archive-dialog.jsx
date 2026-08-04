import {
  X,
  Archive,
  Trash2,
  Clock,
  ChevronRight,
  Plus,
  RefreshCw,
  Download,
  Upload,
} from "lucide-react";
import { useState, useEffect, useCallback, useRef } from "react";

import ChesscomImportDialog from "@/components/chesscom-import-dialog";
import ImportGameDialog from "@/components/import-game-dialog";
import { Button } from "@/components/ui/button";
import useGameArchiveStore from "@/store/use-game-archive-store";

const formatDate = (ts) =>
  new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

// ── Single archived-game row ────────────────────────────────────────────────
const ArchivedGameRow = ({ game, onView, onDelete }) => (
  <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-secondary/40 hover:bg-secondary/70 border border-border/50 transition-colors group">
    <div className="flex-1 min-w-0">
      <div className="text-sm font-medium text-foreground truncate">
        {game.headers?.White || "White"} vs {game.headers?.Black || "Black"}
      </div>
      <div className="flex items-center gap-2 mt-0.5 text-xs text-muted-foreground flex-wrap">
        <Clock className="h-3 w-3 shrink-0" />
        <span>{formatDate(game.createdAt)}</span>
        <span>·</span>
        <span>{game.moveHistory?.length ?? 0} moves</span>
        <span>·</span>
        <span>White {game.analysis?.white?.accuracy ?? "—"}%</span>
        <span>·</span>
        <span>Black {game.analysis?.black?.accuracy ?? "—"}%</span>
      </div>
    </div>

    <div className="flex items-center gap-1 shrink-0">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onView(game)}
        className="h-7 px-2 text-xs gap-1 text-primary hover:text-primary"
      >
        <ChevronRight className="h-3.5 w-3.5" />
        View
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onDelete(game.id)}
        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
    </div>
  </div>
);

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
  const [chesscomOpen, setChesscomOpen] = useState(false);
  const [retagging, setRetagging] = useState(false);
  const [retagMessage, setRetagMessage] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [restoreMessage, setRestoreMessage] = useState("");
  const restoreFileReference = useRef(null);

  useEffect(() => {
    if (!open) return;
    fetchArchivedGames();
  }, [open, fetchArchivedGames]);

  const handleDelete = useCallback(
    async (id) => {
      await removeArchivedGame(id);
    },
    [removeArchivedGame],
  );

  const handleView = useCallback((game) => {
    setViewingGame(game);
    setImportOpen(true);
  }, []);

  const handleImportNew = useCallback(() => {
    setViewingGame(null);
    setImportOpen(true);
  }, []);

  const handleCloseImport = useCallback(() => {
    setImportOpen(false);
    setViewingGame(null);
    fetchArchivedGames();
  }, [fetchArchivedGames]);

  const handleCloseChesscomImport = useCallback(() => {
    setChesscomOpen(false);
    fetchArchivedGames();
  }, [fetchArchivedGames]);

  const handleRetagAll = useCallback(async () => {
    setRetagging(true);
    setRetagMessage("");
    try {
      const count = await retagAllGames();
      setRetagMessage(`已重新標記 ${count} 局棋局。`);
    } finally {
      setRetagging(false);
    }
  }, [retagAllGames]);

  const handleExport = useCallback(async () => {
    const json = await exportArchive();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `chess-coach-backup-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }, [exportArchive]);

  const handleRestoreFile = useCallback(
    async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      setRestoring(true);
      setRestoreMessage("");
      try {
        const text = await file.text();
        const count = await importArchive(text);
        setRestoreMessage(`已還原 ${count} 局棋局。`);
      } catch (error_) {
        setRestoreMessage(`還原失敗：${error_.message}`);
      } finally {
        setRestoring(false);
      }
    },
    [importArchive],
  );

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={(e) => e.target === e.currentTarget && onClose()}
      >
        <div className="w-full max-w-md bg-card border border-border rounded-xl shadow-2xl flex flex-col max-h-[80vh]">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
            <div className="flex items-center gap-2">
              <Archive className="h-4 w-4 text-primary" />
              <span className="font-semibold text-sm">Game Archive</span>
            </div>
            <button
              onClick={onClose}
              className="p-1 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Scrollable body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <Button
              size="sm"
              onClick={handleImportNew}
              className="w-full gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              Import New Game
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => setChesscomOpen(true)}
              className="w-full gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              Import from Chess.com
            </Button>

            <div className="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleExport}
                disabled={archivedGames.length === 0}
                className="flex-1 gap-1.5"
              >
                <Download className="h-3.5 w-3.5" />
                匯出備份
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => restoreFileReference.current?.click()}
                disabled={restoring}
                className="flex-1 gap-1.5"
              >
                <Upload
                  className={`h-3.5 w-3.5 ${restoring ? "animate-pulse" : ""}`}
                />
                {restoring ? "還原中…" : "還原備份"}
              </Button>
              <input
                ref={restoreFileReference}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={handleRestoreFile}
              />
            </div>
            {restoreMessage && (
              <p className="text-[11px] text-primary -mt-2">{restoreMessage}</p>
            )}

            <section>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  Imported Games{" "}
                  {archivedGames.length > 0 && (
                    <span className="text-primary font-bold">
                      {archivedGames.length}
                    </span>
                  )}
                </h3>
                {archivedGames.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleRetagAll}
                    disabled={retagging}
                    className="h-6 px-2 text-[11px] gap-1 text-muted-foreground"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${retagging ? "animate-spin" : ""}`}
                    />
                    {retagging ? "重新標記中…" : "重新標記全部"}
                  </Button>
                )}
              </div>
              {retagMessage && (
                <p className="text-[11px] text-primary mb-2">{retagMessage}</p>
              )}

              {archivedGames.length === 0 ? (
                <div className="text-center py-8 text-sm text-muted-foreground">
                  <Archive className="h-8 w-8 mx-auto mb-2 opacity-30" />
                  No imported games yet.
                  <br />
                  Import a PGN above to get started.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {archivedGames.map((game) => (
                    <ArchivedGameRow
                      key={game.id}
                      game={game}
                      onView={handleView}
                      onDelete={handleDelete}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>

      <ImportGameDialog
        key={importOpen ? (viewingGame?.id ?? "new") : "closed"}
        open={importOpen}
        onClose={handleCloseImport}
        initialRecord={viewingGame}
        onLoadPosition={onLoadPosition}
      />

      <ChesscomImportDialog
        open={chesscomOpen}
        onClose={handleCloseChesscomImport}
      />
    </>
  );
}
