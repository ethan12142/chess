import { create } from "zustand";

import { listArchivedGames } from "@/lib/game-archive-db";
import { extractTacticsFromArchive } from "@/lib/tactics-notebook";
import {
  clearAllTacticCards,
  deleteTacticCard,
  listTacticCards,
  saveTacticCard,
} from "@/lib/tactics-notebook-db";

const useTacticsNotebookStore = create((set, get) => ({
  tacticCards: [],

  /** Reload tactic cards from IndexedDB into the store. */
  fetchTacticCards: async () => {
    const cards = await listTacticCards();
    set({ tacticCards: cards });
  },

  /**
   * Rebuild the whole notebook from scratch by re-scanning every archived
   * game's already-tagged mistakes. Full wipe + rebuild rather than
   * incremental sync — simplest correct answer, and avoids having to track
   * orphaned cards when a game is deleted from Game Archive.
   * @returns {Promise<number>} how many cards were extracted
   */
  rebuildFromArchive: async () => {
    const games = await listArchivedGames();
    const cards = extractTacticsFromArchive(games);
    await clearAllTacticCards();
    for (const card of cards) {
      await saveTacticCard(card);
    }
    await get().fetchTacticCards();
    return cards.length;
  },

  /** Delete a single tactic card and refresh the list. */
  removeTacticCard: async (id) => {
    await deleteTacticCard(id);
    await get().fetchTacticCards();
  },
}));

export default useTacticsNotebookStore;
