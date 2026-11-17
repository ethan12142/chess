import { create } from "zustand";

import { listArchivedGames } from "@/lib/game-archive-db";
import { accountNames, ownsRecord } from "@/lib/profiles";
import {
  applyReviewResult,
  carryOverSchedule,
  extractTacticsFromArchive,
} from "@/lib/tactics-notebook";
import {
  deleteTacticCard,
  listTacticCards,
  saveTacticCard,
} from "@/lib/tactics-notebook-db";
import { mySideForGame, resolveTrackedUsername } from "@/lib/weakness-stats";
import useProfileStore from "@/store/use-profile-store";

const activeProfile = () => useProfileStore.getState().activeProfile();

const useTacticsNotebookStore = create((set, get) => ({
  tacticCards: [],

  /** Reload the active profile's tactic cards from IndexedDB. */
  fetchTacticCards: async () => {
    const profile = activeProfile();
    const cards = await listTacticCards();
    set({
      tacticCards: cards.filter(
        (card) => ownsRecord(card, profile) && !card.dismissed,
      ),
    });
  },

  /**
   * Rebuild the active profile's notebook from scratch by re-scanning its
   * archived games' already-tagged mistakes (the player's own side only).
   * Wipe of this profile's cards + rebuild rather than
   * incremental sync — simplest correct answer, and avoids having to track
   * orphaned cards when a game is deleted from Game Archive. Cards whose id
   * already existed (same game/move/side) carry their spaced-repetition
   * progress over, so re-extracting doesn't reset what's already learned.
   * @returns {Promise<{count: number, unmatchedGames: number, guessed: string|null}>}
   *   cards extracted, games skipped because none of the player's accounts
   *   played in them, and the guessed username when the profile has none
   */
  rebuildFromArchive: async () => {
    const profile = activeProfile();
    const [games, existingCards] = await Promise.all([
      listArchivedGames(),
      listTacticCards(),
    ]);
    // Only this profile's games, only this player's own mistakes; other
    // profiles' cards are left untouched.
    const myGames = games
      .filter((game) => ownsRecord(game, profile))
      .map((game) => ({ ...game, profileId: game.profileId ?? profile.id }));
    const myExisting = existingCards.filter((c) => ownsRecord(c, profile));
    const existingById = new Map(myExisting.map((c) => [c.id, c]));
    // Same "who am I" rule as the Weakness Dashboard: the profile's
    // accounts, else the most frequent name in their games.
    const tracked = accountNames(profile);
    const guessed = tracked.length ? null : resolveTrackedUsername(myGames);
    const usernames = guessed ? [guessed] : tracked;
    const cards = extractTacticsFromArchive(myGames, usernames).map((card) => {
      const previous = existingById.get(card.id);
      const merged = carryOverSchedule(card, previous);
      // Cards the player deleted stay hidden across rebuilds.
      return previous?.dismissed ? { ...merged, dismissed: true } : merged;
    });
    const unmatchedGames = myGames.filter(
      (game) => !mySideForGame(game, usernames),
    ).length;
    for (const card of myExisting) {
      await deleteTacticCard(card.id);
    }
    for (const card of cards) {
      await saveTacticCard(card);
    }
    await get().fetchTacticCards();
    return {
      count: cards.filter((card) => !card.dismissed).length,
      games: myGames.length,
      unmatchedGames,
      guessed,
    };
  },

  /**
   * Hide a tactic card. It's kept (flagged `dismissed`) rather than deleted
   * so the automatic rebuild on open doesn't bring it back.
   */
  removeTacticCard: async (id) => {
    const card = get().tacticCards.find((c) => c.id === id);
    if (card) await saveTacticCard({ ...card, dismissed: true });
    await get().fetchTacticCards();
  },

  /**
   * Advance a card's spaced-repetition schedule after it's been practiced
   * in Puzzle Mode. No-ops quietly for ids that aren't tactic cards (e.g.
   * curated-catalog puzzles, which don't carry review state).
   * @param {string} id
   * @param {"correct"|"failed"} result
   */
  recordReviewResult: async (id, result) => {
    const card = get().tacticCards.find((c) => c.id === id);
    if (!card) return;
    const updated = applyReviewResult(card, result);
    await saveTacticCard(updated);
    set((state) => ({
      tacticCards: state.tacticCards.map((c) => (c.id === id ? updated : c)),
    }));
  },
}));

export default useTacticsNotebookStore;

// Show the right notebook whenever the active profile changes.
useProfileStore.subscribe((state, previous) => {
  if (state.activeProfileId !== previous.activeProfileId) {
    useTacticsNotebookStore.getState().fetchTacticCards();
  }
});
