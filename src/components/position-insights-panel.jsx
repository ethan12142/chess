import { ChevronDown, ChevronRight, Compass } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { buildPositionFeatures, PHASE_LABELS } from "@/lib/position-features";
import {
  countPieces,
  fetchTablebase,
  TABLEBASE_MAX_PIECES,
  tablebaseCard,
} from "@/lib/tablebase";

const COLLAPSED_KEY = "chess-insights-collapsed";
const ENGLISH_KEY = "chess-insights-english";
const VISIBLE_CARDS = 5;

const readFlag = (key) => {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
};

const writeFlag = (key, value) => {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* storage unavailable — the toggle just won't persist */
  }
};

/** Small W/B chip showing which side a factor favors. */
// Fixed zinc shades (not theme tokens) so "white" and "black" mean the
// pieces' colors in both themes; the gray ring keeps the white chip/half
// visible on a light background and the black one on a dark background.
const SideChip = ({ favors }) => {
  if (!favors) {
    return (
      <span className="text-[11px] font-semibold px-1.5 py-px rounded ring-1 ring-zinc-500 text-muted-foreground">
        均勢
      </span>
    );
  }
  return favors === "w" ? (
    <span className="text-[11px] font-bold px-1.5 py-px rounded ring-1 ring-zinc-400 bg-zinc-50 text-zinc-900">
      白優
    </span>
  ) : (
    <span className="text-[11px] font-bold px-1.5 py-px rounded ring-1 ring-zinc-500 bg-zinc-900 text-zinc-50">
      黑優
    </span>
  );
};

/**
 * Mini eval bar, laid out like the sidebar's Evaluation bar: black on the
 * left, white on the right, split at 50% when even. The white share grows
 * toward the side this factor favors.
 */
const StrengthBar = ({ favors, strength }) => {
  const shift = favors ? (favors === "w" ? 1 : -1) * strength * 50 : 0;
  return (
    <div className="relative h-1.5 rounded-full overflow-hidden bg-zinc-900 ring-1 ring-zinc-500">
      <div
        className="absolute right-0 top-0 bottom-0 bg-zinc-50 transition-all duration-300"
        style={{ width: `${50 + shift}%` }}
      />
      <div className="absolute left-1/2 top-0 bottom-0 w-px -translate-x-1/2 bg-zinc-500" />
    </div>
  );
};

const InsightCard = ({ card, showEnglish }) => (
  <div className="rounded-md border border-border bg-background/60 p-2 space-y-1">
    <div className="flex items-center gap-1.5">
      <span className="text-sm font-semibold text-foreground">
        {card.title}
      </span>
      {showEnglish && (
        <span className="text-[11px] text-muted-foreground">
          {card.titleEn}
        </span>
      )}
      <span className="ml-auto">
        <SideChip favors={card.favors} />
      </span>
    </div>
    <StrengthBar favors={card.favors} strength={card.strength} />
    <p className="text-[13px] leading-relaxed text-foreground/90">
      {card.text}
    </p>
    {showEnglish && (
      <p className="text-xs leading-snug text-muted-foreground">
        {card.textEn}
      </p>
    )}
  </div>
);

/**
 * "局面觀" — positional concept cards for whatever position is on screen.
 * Recomputed on every move/scrub; pure static analysis plus an optional
 * engine eval (White's perspective) used for the verdict and the
 * material-vs-engine card.
 */
const PositionInsightsPanel = ({ fen, evalScore = null }) => {
  const [collapsed, setCollapsed] = useState(() => readFlag(COLLAPSED_KEY));
  const [showEnglish, setShowEnglish] = useState(() => readFlag(ENGLISH_KEY));
  const [showAll, setShowAll] = useState(false);

  // Lichess tablebase lookup for ≤7-piece positions (perfect play).
  const [tablebase, setTablebase] = useState({ fen: null, card: null });
  useEffect(() => {
    if (countPieces(fen) > TABLEBASE_MAX_PIECES) return;
    let cancelled = false;
    fetchTablebase(fen)
      .then((result) => {
        if (!cancelled) setTablebase({ fen, card: tablebaseCard(result, fen) });
      })
      .catch(() => {
        /* fetchTablebase resolves null on failure; nothing to show */
      });
    return () => {
      cancelled = true;
    };
  }, [fen]);

  const insights = useMemo(() => {
    try {
      const result = buildPositionFeatures(fen, { evalScore });
      if (tablebase.fen === fen && tablebase.card && !result.gameOver) {
        result.cards = [tablebase.card, ...result.cards];
      }
      return result;
    } catch {
      return null;
    }
  }, [fen, evalScore, tablebase]);

  const toggleCollapsed = () => {
    setCollapsed((previous) => {
      writeFlag(COLLAPSED_KEY, !previous);
      return !previous;
    });
  };

  const toggleEnglish = () => {
    setShowEnglish((previous) => {
      writeFlag(ENGLISH_KEY, !previous);
      return !previous;
    });
  };

  if (!insights) return null;
  const { phase, cards, verdict, gameOver } = insights;
  const visible = showAll ? cards : cards.slice(0, VISIBLE_CARDS);
  const hiddenCount = cards.length - visible.length;

  return (
    <div className="border-l border-b border-border bg-card flex flex-col min-h-0">
      <div className="flex items-center gap-1.5 px-3 py-2 shrink-0">
        <button
          onClick={toggleCollapsed}
          className="flex items-center gap-1.5 flex-1 min-w-0 text-left hover:opacity-80 transition-opacity"
        >
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
          )}
          <Compass className="w-3.5 h-3.5 text-primary" />
          <span className="text-sm font-semibold">局面觀</span>
          <span className="text-[11px] text-muted-foreground">
            Position Insights
          </span>
          <span className="ml-auto text-[11px] px-1.5 py-px rounded bg-secondary text-muted-foreground">
            {PHASE_LABELS[phase].zh}
          </span>
        </button>
        <button
          onClick={toggleEnglish}
          title={showEnglish ? "Hide English" : "Show English"}
          className={`text-[11px] font-semibold px-1.5 py-px rounded border transition-colors ${
            showEnglish
              ? "border-primary/60 bg-primary/15 text-primary"
              : "border-border text-muted-foreground hover:text-foreground"
          }`}
        >
          EN
        </button>
      </div>

      {!collapsed && (
        <div className="px-3 pb-3 space-y-2 overflow-y-auto min-h-0">
          {gameOver ? (
            <p className="text-sm font-semibold">
              {gameOver.text}{" "}
              {showEnglish && (
                <span className="text-muted-foreground font-normal">
                  {gameOver.textEn}
                </span>
              )}
            </p>
          ) : (
            <>
              <div className="rounded-md bg-primary/10 border border-primary/30 px-2 py-1.5">
                {verdict ? (
                  <>
                    <p className="text-sm font-semibold text-foreground">
                      {verdict.text}
                    </p>
                    {showEnglish && (
                      <p className="text-xs text-muted-foreground">
                        {verdict.textEn}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    尚無引擎評估，以下為靜態棋理判斷。
                  </p>
                )}
              </div>

              {visible.map((card) => (
                <InsightCard
                  key={card.key}
                  card={card}
                  showEnglish={showEnglish}
                />
              ))}

              {(hiddenCount > 0 || showAll) && cards.length > VISIBLE_CARDS && (
                <button
                  onClick={() => setShowAll((v) => !v)}
                  className="w-full text-xs text-primary underline underline-offset-2"
                >
                  {showAll ? "只顯示重點" : `顯示全部 ${cards.length} 項`}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default PositionInsightsPanel;
