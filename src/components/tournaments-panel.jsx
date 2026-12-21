import {
  AlertTriangle,
  ArrowLeft,
  Eye,
  Loader2,
  Plus,
  Trash2,
  Trophy,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import TournamentReportView from "@/components/tournament-report-view";
import { Button } from "@/components/ui/button";
import {
  coverageWarning,
  eventKey,
  fetchTotalRounds,
  groupTournaments,
  loadTournamentMeta,
  saveTournamentMeta,
  tournamentOf,
} from "@/lib/tournaments";

const PLATFORM_LABELS = {
  "chess.com": "Chess.com",
  lichess: "Lichess",
  manual: "線下",
};
const KIND_LABELS = { swiss: "瑞士制", arena: "Arena", event: "賽事" };
const RESULT_META = {
  win: { label: "勝", tone: "bg-emerald-500/15 text-emerald-400" },
  draw: { label: "和", tone: "bg-slate-400/15 text-slate-300" },
  loss: { label: "負", tone: "bg-rose-500/15 text-rose-400" },
};

const formatDay = (ms) =>
  ms
    ? new Date(ms).toLocaleDateString(undefined, {
        year: "numeric",
        month: "numeric",
        day: "numeric",
      })
    : "";

const scoreText = (t) => `${t.score} / ${t.played}`;

const ResultBadge = ({ result }) =>
  result ? (
    <span
      className={`w-7 shrink-0 text-center text-xs font-bold rounded-md py-0.5 ${RESULT_META[result].tone}`}
    >
      {RESULT_META[result].label}
    </span>
  ) : (
    <span className="w-7 shrink-0 text-center text-xs text-muted-foreground">
      ?
    </span>
  );

const ColorDot = ({ color }) =>
  color ? (
    <span
      title={color === "w" ? "執白" : "執黑"}
      className={`inline-block h-2.5 w-2.5 rounded-full border shrink-0 ${color === "w" ? "bg-white border-white" : "bg-black border-muted-foreground"}`}
    />
  ) : (
    <span className="inline-block h-2.5 w-2.5 shrink-0" />
  );

const Stat = ({ label, children }) => (
  <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2">
    <p className="text-[10px] text-muted-foreground">{label}</p>
    <p className="text-sm font-semibold tabular-nums mt-0.5">{children}</p>
  </div>
);

const inputClass =
  "h-7 rounded-md border border-border bg-background px-2 text-xs";

// ── Result-only entry form (a round whose game wasn't recorded) ─────────────
const ResultForm = ({ initial, onSave, onCancel }) => {
  const [result, setResult] = useState(initial?.result ?? "win");
  const [color, setColor] = useState(initial?.color ?? "w");
  const [opponent, setOpponent] = useState(initial?.opponent ?? "");
  const [opponentElo, setOpponentElo] = useState(
    initial?.opponentElo ? String(initial.opponentElo) : "",
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-2">
      <select
        value={result}
        onChange={(e) => setResult(e.target.value)}
        className={inputClass}
        aria-label="結果"
      >
        <option value="win">勝</option>
        <option value="draw">和</option>
        <option value="loss">負</option>
      </select>
      <select
        value={color}
        onChange={(e) => setColor(e.target.value)}
        className={inputClass}
        aria-label="執子"
      >
        <option value="w">執白</option>
        <option value="b">執黑</option>
      </select>
      <input
        value={opponent}
        onChange={(e) => setOpponent(e.target.value)}
        placeholder="對手"
        className={`${inputClass} w-28`}
      />
      <input
        value={opponentElo}
        onChange={(e) => setOpponentElo(e.target.value.replaceAll(/\D/g, ""))}
        placeholder="對手等級分"
        inputMode="numeric"
        className={`${inputClass} w-24`}
      />
      <Button
        size="sm"
        className="h-7 text-xs"
        onClick={() =>
          onSave({
            result,
            color,
            opponent: opponent.trim() || null,
            opponentElo: opponentElo ? Number(opponentElo) : null,
          })
        }
      >
        儲存
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 text-xs"
        onClick={onCancel}
      >
        取消
      </Button>
    </div>
  );
};

// ── One round ───────────────────────────────────────────────────────────────
const RoundRow = ({
  round,
  isArena,
  freeRows,
  onView,
  onRemoveGame,
  onSaveEntry,
  onDeleteEntry,
  onAddGame,
}) => {
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [game] = round.games;

  return (
    <div className="rounded-lg border border-border/60 bg-secondary/20 px-3 py-2">
      <div className="flex items-center gap-2 text-sm">
        <span className="w-12 shrink-0 text-xs text-muted-foreground tabular-nums">
          {isArena ? `#${round.round}` : `第 ${round.round} 輪`}
        </span>
        {round.status === "game" && (
          <>
            <ResultBadge result={game.result} />
            <ColorDot color={game.myColor} />
            <span className="truncate flex-1 min-w-0">
              {game.opponent ?? `${game.white} vs ${game.black}`}
              {game.opponentElo && (
                <span className="text-xs text-muted-foreground">
                  {" "}
                  ({game.opponentElo})
                </span>
              )}
            </span>
            {round.games.length > 1 && (
              <span className="text-[10px] text-amber-400">
                這輪有 {round.games.length} 局
              </span>
            )}
            {game.myAccuracy !== null && (
              <span className="text-xs tabular-nums text-muted-foreground">
                {game.myAccuracy}%
              </span>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onView(game.game)}
              className="h-7 px-2 text-xs gap-1 text-primary hover:text-primary"
            >
              <Eye className="h-3.5 w-3.5" />
              查看
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onRemoveGame(game.game)}
              className="h-7 px-2 text-muted-foreground hover:text-destructive"
              title="把這局移出這個賽事（棋局本身會留在 Archive）"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
        {round.status === "result" && (
          <>
            <ResultBadge result={round.entry.result} />
            <ColorDot color={round.entry.color} />
            <span className="truncate flex-1 min-w-0">
              {round.entry.opponent || "（對手未填）"}
              {round.entry.opponentElo && (
                <span className="text-xs text-muted-foreground">
                  {" "}
                  ({round.entry.opponentElo})
                </span>
              )}
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded border border-border text-muted-foreground">
              只有結果
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditing((v) => !v)}
              className="h-7 px-2 text-xs"
            >
              編輯
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onDeleteEntry(round.round)}
              className="h-7 px-2 text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
        {round.status === "missing" && (
          <>
            <span className="flex-1 text-xs text-muted-foreground">未記錄</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setPicking(false);
                setEditing((v) => !v);
              }}
              className="h-7 px-2 text-xs"
            >
              補結果
            </Button>
            {freeRows.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setEditing(false);
                  setPicking((v) => !v);
                }}
                className="h-7 px-2 text-xs"
              >
                從 Archive 加入
              </Button>
            )}
          </>
        )}
      </div>
      {editing && (
        <ResultForm
          initial={round.entry}
          onCancel={() => setEditing(false)}
          onSave={(entry) => {
            onSaveEntry({ ...entry, round: round.round });
            setEditing(false);
          }}
        />
      )}
      {picking && (
        <div className="pt-2">
          <select
            defaultValue=""
            onChange={(e) => {
              const row = freeRows.find((r) => r.id === e.target.value);
              if (row) onAddGame(row.game, round.round);
              setPicking(false);
            }}
            className={`${inputClass} w-full`}
            aria-label="選一局加入這一輪"
          >
            <option value="" disabled>
              選一局棋加入第 {round.round} 輪…
            </option>
            {freeRows.map((r) => (
              <option key={r.id} value={r.id}>
                {r.playedAt.toLocaleDateString()} · {r.white} vs {r.black} ·{" "}
                {r.resultTag}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
};

// ── One event ───────────────────────────────────────────────────────────────
const TournamentDetail = ({
  tournament: t,
  rows,
  meta,
  freeRows,
  onBack,
  onView,
  onPractice,
  onSaveMeta,
  onUpdateGame,
}) => {
  const [roundsInput, setRoundsInput] = useState(
    t.totalRounds ? String(t.totalRounds) : "",
  );
  const [fetching, setFetching] = useState(false);
  const [tab, setTab] = useState("rounds"); // rounds | report
  const warning = coverageWarning(t);
  const asked = meta?.totalRoundsSource === "site";

  // Online Swiss events: ask the site how many rounds there were — once per
  // time the event is opened, and never once the number is known.
  const knownRounds = (meta?.totalRounds ?? 0) > 0;
  const askedReference = useRef(false);
  useEffect(() => {
    if (t.isArena || asked || knownRounds || askedReference.current) return;
    askedReference.current = true;
    setFetching(true);
    // Not cancelled on unmount: the answer is worth keeping either way.
    fetchTotalRounds(t)
      .then((total) => {
        if (!total) return;
        onSaveMeta({ totalRounds: total, totalRoundsSource: "site" });
        setRoundsInput(String(total));
      })
      .finally(() => setFetching(false))
      .catch(() => {});
  }, [t, asked, knownRounds, onSaveMeta]);

  const saveEntry = (entry) =>
    onSaveMeta({
      entries: [
        ...(meta?.entries ?? []).filter((e) => e.round !== entry.round),
        entry,
      ],
    });
  const deleteEntry = (round) =>
    onSaveMeta({
      entries: (meta?.entries ?? []).filter((e) => e.round !== round),
    });
  const eventOfThis = {
    key: t.key,
    platform: t.platform,
    id: t.id,
    name: t.name,
    kind: t.kind,
    ...(t.apiUrl && { apiUrl: t.apiUrl }),
  };

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        全部賽事
      </button>

      <div>
        <h3 className="font-semibold text-base">{t.name}</h3>
        <p className="text-xs text-muted-foreground">
          {PLATFORM_LABELS[t.platform]} · {KIND_LABELS[t.kind] ?? "賽事"}
          {t.startedAt ? ` · ${formatDay(t.startedAt)}` : ""}
        </p>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <Stat label="得分">{scoreText(t)}</Stat>
        <Stat label="戰績">
          <span className="text-emerald-400">{t.record.win}</span>
          {" / "}
          <span className="text-slate-300">{t.record.draw}</span>
          {" / "}
          <span className="text-rose-400">{t.record.loss}</span>
        </Stat>
        <Stat label="表現分">{t.performance ?? "—"}</Stat>
        <Stat label="平均準確率">
          {t.avgAccuracy === null ? "—" : `${t.avgAccuracy}%`}
        </Stat>
      </div>

      {warning && (
        <p className="flex gap-1.5 text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-md px-2.5 py-1.5">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-px" />
          {warning}
        </p>
      )}

      <div className="flex gap-1 p-1 border border-border rounded-md">
        {[
          ["rounds", t.isArena ? "棋局" : "輪次"],
          ["report", "報告"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex-1 py-1.5 rounded text-xs font-semibold transition-colors ${
              tab === id
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "report" ? (
        <TournamentReportView
          tournament={t}
          rows={rows}
          onView={onView}
          onPractice={onPractice}
        />
      ) : (
        <>
          {!t.isArena && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">總輪數</span>
              <input
                value={roundsInput}
                onChange={(e) =>
                  setRoundsInput(e.target.value.replaceAll(/\D/g, ""))
                }
                onBlur={() => {
                  const total = Number(roundsInput);
                  if (total > 0 && total <= 30 && total !== meta?.totalRounds) {
                    onSaveMeta({
                      totalRounds: total,
                      totalRoundsSource: "user",
                    });
                  }
                }}
                inputMode="numeric"
                className={`${inputClass} w-14`}
                aria-label="總輪數"
              />
              {fetching && (
                <span className="flex items-center gap-1 text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" />向{" "}
                  {PLATFORM_LABELS[t.platform]} 查詢輪數…
                </span>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            {t.rounds.length === 0 && (
              <p className="text-xs text-muted-foreground">
                先填總輪數，再逐輪補上棋局或結果。
              </p>
            )}
            {t.rounds.map((round) => (
              <RoundRow
                key={round.round}
                round={round}
                isArena={t.isArena}
                freeRows={freeRows}
                onView={onView}
                onRemoveGame={(game) =>
                  onUpdateGame({ ...game, tournament: null, round: null })
                }
                onSaveEntry={saveEntry}
                onDeleteEntry={deleteEntry}
                onAddGame={(game, roundNumber) =>
                  onUpdateGame({
                    ...game,
                    tournament: eventOfThis,
                    round: roundNumber,
                  })
                }
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
};

// ── New over-the-board event ────────────────────────────────────────────────
const NewEventForm = ({ onCreate, onCancel }) => {
  const [name, setName] = useState("");
  const [rounds, setRounds] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border p-2.5">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="賽事名稱（例如 2026 冬季盃）"
        className={`${inputClass} flex-1 min-w-40`}
      />
      <input
        value={rounds}
        onChange={(e) => setRounds(e.target.value.replaceAll(/\D/g, ""))}
        placeholder="輪數"
        inputMode="numeric"
        className={`${inputClass} w-16`}
      />
      <Button
        size="sm"
        className="h-7 text-xs"
        disabled={!name.trim()}
        onClick={() => onCreate(name.trim(), Number(rounds) || 0)}
      >
        建立
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 text-xs"
        onClick={onCancel}
      >
        取消
      </Button>
    </div>
  );
};

/**
 * The archive's games grouped by event (Swiss, arena, over the board), with
 * each event's rounds — recorded, result-only, or missing.
 * @param {object} props
 * @param {object[]} props.rows summarizeArchivedGame rows for the profile
 * @param {string|null} props.profileId
 * @param {(game: object) => void} props.onView open a game
 * @param {(game: object) => Promise<void>} props.onUpdateGame save a game
 * @param {(quizzes: object[]) => void} [props.onPractice] practice puzzles
 */
export default function TournamentsPanel({
  rows,
  profileId,
  onView,
  onUpdateGame,
  onPractice,
}) {
  const [selectedKey, setSelectedKey] = useState(null);
  const [creating, setCreating] = useState(false);
  const [metaVersion, setMetaVersion] = useState(0);
  const metaByKey = useMemo(
    () => loadTournamentMeta(profileId),
    // metaVersion: re-read after a save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profileId, metaVersion],
  );
  const tournaments = useMemo(
    () => groupTournaments(rows, metaByKey),
    [rows, metaByKey],
  );
  const freeRows = useMemo(
    () =>
      rows
        .filter((r) => !tournamentOf(r.game))
        .sort((a, b) => b.playedAt - a.playedAt)
        .slice(0, 100),
    [rows],
  );
  const selected = tournaments.find((t) => t.key === selectedKey) ?? null;

  const saveMeta = (key, patch) => {
    const current = loadTournamentMeta(profileId)[key] ?? {};
    saveTournamentMeta(profileId, key, {
      createdAt: Date.now(),
      ...current,
      ...patch,
    });
    setMetaVersion((v) => v + 1);
  };

  if (selected) {
    return (
      <TournamentDetail
        key={selected.key}
        tournament={selected}
        rows={rows}
        meta={metaByKey[selected.key]}
        freeRows={freeRows}
        onBack={() => setSelectedKey(null)}
        onView={onView}
        onPractice={onPractice}
        onSaveMeta={(patch) => saveMeta(selected.key, patch)}
        onUpdateGame={onUpdateGame}
      />
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          線上賽會自動分組；線下賽可以自己建立，再逐輪加入棋局或只填結果。
        </p>
        {!creating && (
          <Button
            size="sm"
            variant="secondary"
            className="h-7 text-xs gap-1 shrink-0"
            onClick={() => setCreating(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            線下賽事
          </Button>
        )}
      </div>
      {creating && (
        <NewEventForm
          onCancel={() => setCreating(false)}
          onCreate={(name, totalRounds) => {
            const key = eventKey(name);
            saveMeta(key, {
              name,
              ...(totalRounds > 0 && {
                totalRounds,
                totalRoundsSource: "user",
              }),
            });
            setCreating(false);
            setSelectedKey(key);
          }}
        />
      )}

      {tournaments.length === 0 ? (
        <div className="text-center py-12 text-sm text-muted-foreground space-y-1.5">
          <Trophy className="h-8 w-8 mx-auto opacity-30" />
          <p>Archive 裡還沒有賽事棋局。</p>
          <p className="text-xs">
            從 Chess.com／Lichess
            匯入的賽事棋會自動出現在這裡；之前匯入的棋，重新打開同一個月份的匯入清單就會補上賽事。
          </p>
        </div>
      ) : (
        tournaments.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setSelectedKey(t.key)}
            className="w-full text-left rounded-lg border border-border/60 bg-secondary/20 hover:bg-secondary/50 px-3 py-2.5 transition-colors"
          >
            <div className="flex items-center gap-2">
              <Trophy className="h-3.5 w-3.5 text-amber-400 shrink-0" />
              <span className="font-medium text-sm truncate flex-1">
                {t.name}
              </span>
              <span className="text-sm font-semibold tabular-nums">
                {scoreText(t)}
              </span>
            </div>
            <div className="flex items-center gap-2 mt-1 text-[11px] text-muted-foreground flex-wrap">
              <span>
                {PLATFORM_LABELS[t.platform]} · {KIND_LABELS[t.kind] ?? "賽事"}
              </span>
              {t.startedAt && <span>{formatDay(t.startedAt)}</span>}
              {t.performance && <span>表現分 {t.performance}</span>}
              {!t.isArena && t.totalRounds > 0 && (
                <span
                  className={
                    t.coverage.withMoves < t.totalRounds ? "text-amber-400" : ""
                  }
                >
                  棋譜 {t.coverage.withMoves}/{t.totalRounds} 輪
                </span>
              )}
              {t.isArena && <span>{t.gameCount} 局</span>}
            </div>
          </button>
        ))
      )}
    </div>
  );
}
