import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Loader2,
  Target,
  Trash2,
} from "lucide-react";
import { useState } from "react";

import { LogRow } from "@/components/sparring-panel";
import { Button } from "@/components/ui/button";
import { archivePgnFor, isNotable, summarizeLog } from "@/lib/coached-game";
import { buildRecordFromPgn } from "@/lib/pgn-import";
import useGameArchiveStore from "@/store/use-game-archive-store";
import useProfileStore from "@/store/use-profile-store";

const formatDate = (ts) =>
  new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const Chip = ({ children, tone = "muted" }) => (
  <span
    className={`text-[10px] px-1.5 py-0.5 rounded border ${
      tone === "bad"
        ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
        : tone === "good"
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
          : "border-border bg-background/60 text-muted-foreground"
    }`}
  >
    {children}
  </span>
);

/**
 * A saved coached (陪練) game: its summary, and a review of the moments that
 * mattered, each of which can be practiced again from that position.
 */
export default function CoachedGameRow({
  game,
  onLoad,
  onDelete,
  onPracticeMoment,
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [archiving, setArchiving] = useState(null); // progress % while analyzing
  const [archiveError, setArchiveError] = useState("");
  const allArchivedGames = useGameArchiveStore((s) => s.allArchivedGames);
  const importGame = useGameArchiveStore((s) => s.importGame);
  const updateArchivedGame = useGameArchiveStore((s) => s.updateArchivedGame);
  const archived = allArchivedGames.find((a) => a.sourceId === game.id);
  // The coached game went on after it was archived: offer to refresh it.
  const archiveStale =
    archived &&
    (archived.moveHistory?.length ?? 0) !== (game.moveHistory?.length ?? 0);
  const log = game.coached?.log ?? [];
  const summary = game.coached?.summary ?? summarizeLog(log);
  const notable = log.filter(isNotable);
  const errors = summary.mistakes + summary.blunders;
  const result = game.coached?.result;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(game.annotatedPgn || game.pgn);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  // Run the full-game Stockfish analysis and file it in the Game Archive,
  // with the coached side named after the student's account so it counts
  // toward the weakness stats and the Tactics Notebook.
  const handleArchive = async () => {
    setArchiveError("");
    setArchiving(0);
    try {
      const profile = useProfileStore.getState().activeProfile();
      const myName = profile?.accounts?.[0]?.username || profile?.name || null;
      const built = await buildRecordFromPgn(
        archivePgnFor(game, myName),
        (done, total) => setArchiving(Math.round((done / total) * 100)),
        { source: "coached", sourceId: game.id },
      );
      const record = { ...built, name: game.name };
      await (archived
        ? updateArchivedGame({
            ...record,
            id: archived.id,
            createdAt: archived.createdAt,
            profileId: archived.profileId,
          })
        : importGame(record));
    } catch (error) {
      setArchiveError(error.message || "加入 Game Archive 失敗");
    } finally {
      setArchiving(null);
    }
  };

  return (
    <div className="rounded-lg bg-secondary/40 border border-border/50">
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex-1 min-w-0 text-left"
          title="復盤這盤的關鍵局面和失誤"
        >
          <div className="flex items-center gap-1.5">
            {open ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="text-sm font-medium text-foreground truncate">
              {game.name}
            </span>
            {result && result !== "*" && (
              <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                {result}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 mt-1 flex-wrap">
            <Clock className="h-3 w-3 text-muted-foreground" />
            <span className="text-xs text-muted-foreground mr-1">
              {formatDate(game.startedAt ?? game.timestamp)}
            </span>
            <Chip tone={summary.critical ? "good" : "muted"}>
              關鍵 {summary.solvedFirstTry}/{summary.critical} 自己下對
            </Chip>
            {errors > 0 && <Chip tone="bad">失誤 {errors}</Chip>}
            {summary.inaccuracies > 0 && (
              <Chip>不精確 {summary.inaccuracies}</Chip>
            )}
            {summary.takebacks > 0 && <Chip>悔棋 {summary.takebacks}</Chip>}
            {summary.answersRevealed > 0 && (
              <Chip>看答案 {summary.answersRevealed}</Chip>
            )}
          </div>
        </button>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onLoad(game)}
            className="h-7 px-2 text-xs text-primary hover:text-primary"
            title="把整盤載入棋盤"
          >
            Load
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleArchive}
            disabled={archiving !== null || (archived && !archiveStale)}
            className="h-7 px-2 text-xs gap-1 text-muted-foreground"
            title={
              archived && !archiveStale
                ? "已在 Game Archive（會算進弱點統計和 Tactics Notebook）"
                : "用 Stockfish 分析整盤並加入 Game Archive，算進弱點統計和 Tactics Notebook"
            }
          >
            {archiving !== null ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {archiving}%
              </>
            ) : archived && !archiveStale ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                已在 Archive
              </>
            ) : (
              <>
                <Archive className="h-3.5 w-3.5" />
                {archiveStale ? "更新 Archive" : "加入 Archive"}
              </>
            )}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleCopy}
            className="h-7 px-2 text-xs text-muted-foreground"
            title="複製帶教練註解的 PGN（悔棋前的錯著會變成變化）"
          >
            <Copy className="h-3.5 w-3.5" />
            {copied && <span className="ml-1">已複製</span>}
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

      {archiveError && (
        <p className="px-3 pb-2 text-xs text-rose-400">{archiveError}</p>
      )}

      {open && (
        <div className="px-3 pb-3 space-y-1.5">
          {notable.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              這盤沒有關鍵局面或失誤。
            </p>
          ) : (
            notable.map((m, index) => (
              <LogRow key={`${m.fen}-${m.uci}-${index}`} moment={m}>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onPracticeMoment?.(game, m.fen)}
                  className="mt-2 gap-1.5 h-7 text-xs"
                >
                  <Target className="h-3.5 w-3.5" />
                  從這個局面重練
                </Button>
              </LogRow>
            ))
          )}
        </div>
      )}
    </div>
  );
}
