import { create } from "zustand";

import {
  saveArchivedGame,
  listArchivedGames,
  deleteArchivedGame,
  findArchivedGamesByHash,
} from "@/lib/game-archive-db";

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
}));

export default useGameArchiveStore;
