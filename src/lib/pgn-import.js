// ── Shared PGN → analyzed-archive-record pipeline ──────────────────────────
// Used by both the single-paste import flow and the bulk import flow
// (Chess.com, Lichess, multi-game PGN files): parse PGN, replay to a moveHistory, run the existing Stockfish
// analyzer, tag mistakes, and hash the move sequence for dedup.

import { Chess } from "chess.js";

import { analyzeFullGame, getAnalysisDepth } from "./analyzer";
import { hashMoveSequence } from "./game-archive-db";
import { tagGame } from "./mistake-tagger";

/**
 * Build a moveHistory + analyzed archive record from PGN text.
 * @param {string} pgnText
 * @param {(done: number, total: number) => void} [onProgress]
 * @param {{sourceId?: string, source?: string, engine?: object}} [meta]
 *   external-id metadata to attach (e.g. a Chess.com game URL) — omit for
 *   manually pasted PGN — and optionally a dedicated engine to analyze with.
 */
export const buildRecordFromPgn = async (pgnText, onProgress, meta = {}) => {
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

  const depth = getAnalysisDepth();
  const report = await analyzeFullGame(moveHistory, depth, onProgress, {
    engine: meta.engine,
    startFen: hist[0]?.before,
  });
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
    depth,
    name: `${headers.White || "White"} vs ${headers.Black || "Black"}`,
    source: meta.source || "manual",
    sourceId: meta.sourceId ?? null,
  };
};
