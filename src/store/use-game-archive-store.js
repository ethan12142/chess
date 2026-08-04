import { create } from "zustand";

import {
  saveArchivedGame,
  listArchivedGames,
  deleteArchivedGame,
  findArchivedGamesByHash,
} from "@/lib/game-archive-db";
import { tagGame } from "@/lib/mistake-tagger";

const useGameArchiveStore = create((set, get) => ({
  archivedGames: [],

  /** Reload the archived games list from IndexedDB into the store. */
  fetchArchivedGames: async () => {
    const games = await listArchivedGames();
    set({ archivedGames: games });
  },

  /**
   * Save an analyzed game to the archive. Checks for an existing game with
   * the same move-sequence hash first so the caller can warn about
   * duplicates before committing. Refreshes the list afterwards.
   * @returns {Promise<{id: string, duplicateOf: object|null}>}
   */
  importGame: async (record) => {
    const dupes = await findArchivedGamesByHash(record.pgnHash);
    const id = await saveArchivedGame(record);
    await get().fetchArchivedGames();
    return { id, duplicateOf: dupes[0] ?? null };
  },

  /** Delete an archived game by id and refresh the list. */
  removeArchivedGame: async (id) => {
    await deleteArchivedGame(id);
    await get().fetchArchivedGames();
  },

  /**
   * Re-run mistake categorization on every archived game's already-computed
   * Stockfish data (bestPv/refutationPv/etc., saved per move since Phase 1)
   * — no re-fetching, no re-analyzing. Lets category-logic fixes (e.g. the
   * detectFork over-triggering fix) apply to games imported before the fix
   * without spending Chess.com API calls or Stockfish time again.
   * @returns {Promise<number>} how many games were retagged
   */
  retagAllGames: async () => {
    const games = await listArchivedGames();
    for (const game of games) {
      const retaggedMoveSummary = tagGame(game.analysis.moveSummary);

      await saveArchivedGame({
        ...game,
        analysis: { ...game.analysis, moveSummary: retaggedMoveSummary },
      });
    }
    await get().fetchArchivedGames();
    return games.length;
  },

  /**
   * Serialize the whole archive to a JSON string so it can be downloaded
   * and moved to a new machine (IndexedDB doesn't survive a browser-data
   * wipe or a computer switch on its own).
   * @returns {Promise<string>}
   */
  exportArchive: async () => {
    const games = await listArchivedGames();
    return JSON.stringify(
      { version: 1, exportedAt: Date.now(), games },
      null,
      2,
    );
  },

  /**
   * Restore games from a JSON string previously produced by exportArchive.
   * Games are saved by their original id, so re-importing the same backup
   * is safe (overwrites rather than duplicates).
   * @param {string} jsonText
   * @returns {Promise<number>} how many games were restored
   */
  importArchive: async (jsonText) => {
    const parsed = JSON.parse(jsonText);
    const games = parsed?.games;
    if (!Array.isArray(games)) {
      throw new TypeError("這不是有效的備份檔案。");
    }
    for (const game of games) {
      await saveArchivedGame(game);
    }
    await get().fetchArchivedGames();
    return games.length;
  },
}));

export default useGameArchiveStore;
