import { create } from "zustand";

import { archivePgnFor } from "@/lib/coached-game";
import {
  coachedMistakeEntries,
  retagCoachedMistakes,
} from "@/lib/coached-mistakes";
import {
  saveArchivedGame,
  listArchivedGames,
  deleteArchivedGame,
  findArchivedGamesByHash,
  findArchivedGamesBySourceId,
} from "@/lib/game-archive-db";
import { tagGame } from "@/lib/mistake-tagger";
import { buildRecordFromPgn } from "@/lib/pgn-import";
import { ownsRecord } from "@/lib/profiles";
import { StockfishEngine } from "@/lib/stockfish";
import useProfileStore from "@/store/use-profile-store";

const activeProfile = () => useProfileStore.getState().activeProfile();
const forActiveProfile = (games) =>
  games.filter((game) => ownsRecord(game, activeProfile()));

const useGameArchiveStore = create((set, get) => ({
  // Every profile's games, and the active profile's slice of them. Most UI
  // reads `archivedGames`, so it is per-profile without knowing about
  // profiles at all.
  allArchivedGames: [],
  archivedGames: [],

  /** Reload the archived games list from IndexedDB into the store. */
  fetchArchivedGames: async () => {
    const games = await listArchivedGames();
    set({ allArchivedGames: games, archivedGames: forActiveProfile(games) });
  },

  /**
   * Save an analyzed game to the archive. Checks for an existing game with
   * the same move-sequence hash first so the caller can warn about
   * duplicates before committing. Refreshes the list afterwards.
   * @returns {Promise<{id: string, duplicateOf: object|null}>}
   */
  importGame: async (record) => {
    const profile = activeProfile();
    const stamped = { ...record, profileId: record.profileId ?? profile?.id };
    // Only the same profile's copy counts as a duplicate — two students who
    // played each other may both import that game.
    const dupe = (await findArchivedGamesByHash(record.pgnHash)).find((game) =>
      ownsRecord(game, profile),
    );
    const id = await saveArchivedGame(stamped);
    await get().fetchArchivedGames();
    return { id, duplicateOf: dupe ?? null };
  },

  /**
   * Overwrite an archived record in place (same id) — e.g. after editing its
   * players or time control — and refresh the list.
   */
  updateArchivedGame: async (record) => {
    await saveArchivedGame(record);
    await get().fetchArchivedGames();
  },

  /**
   * File a coached (陪練) game in the archive, or refresh its archived copy:
   * the main line gets the full Stockfish analysis, and every inaccuracy,
   * mistake and revealed answer from the coach's log — taken back or not —
   * is kept as `coachedMistakes`. The coached side is named after the
   * profile's account so it counts as the player's own games.
   * Runs on its own engine, so it can work in the background while the
   * next game is played.
   * @param {object} coachedRecord a Saved Games record with `kind: "coached"`
   * @param {{ onProgress?: (done: number, total: number) => void }} [options]
   * @returns {Promise<object>} the archived record
   */
  archiveCoachedGame: async (coachedRecord, { onProgress } = {}) => {
    const profile = activeProfile();
    const myName = profile?.accounts?.[0]?.username || profile?.name || null;
    const engine = new StockfishEngine();
    let built;
    try {
      built = await buildRecordFromPgn(
        archivePgnFor(coachedRecord, myName),
        onProgress,
        { source: "coached", sourceId: coachedRecord.id, engine },
      );
    } finally {
      engine.destroy();
    }
    const record = {
      ...built,
      name: coachedRecord.name,
      coachedMistakes: coachedMistakeEntries(
        coachedRecord.coached?.log,
        built.analysis.moveSummary,
      ),
      coachedOpponentMode: coachedRecord.coached?.opponentMode ?? null,
      // How much of the coach's log this copy has seen (see isArchiveStale).
      coachedLogLength: coachedRecord.coached?.log?.length ?? 0,
    };
    const [existing] = await findArchivedGamesBySourceId(coachedRecord.id);
    if (existing) {
      const updated = {
        ...record,
        id: existing.id,
        createdAt: existing.createdAt,
        profileId: existing.profileId,
      };
      await get().updateArchivedGame(updated);
      return updated;
    }
    const { id } = await get().importGame({
      ...record,
      profileId: coachedRecord.profileId ?? undefined,
    });
    return { ...record, id };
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
        ...(game.coachedMistakes && {
          coachedMistakes: retagCoachedMistakes(game.coachedMistakes),
        }),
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
    const { profiles } = useProfileStore.getState();
    const legacy = profiles.find((p) => p.legacy);
    // Stamp pre-profile games with their owner so they land in the right
    // profile when restored on another computer.
    const games = (await listArchivedGames()).map((game) =>
      game.profileId || !legacy ? game : { ...game, profileId: legacy.id },
    );
    return JSON.stringify(
      { version: 2, exportedAt: Date.now(), profiles, games },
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
    // v2 backups carry their profiles; v1 games have no profileId and fall
    // to the local legacy profile.
    if (Array.isArray(parsed.profiles)) {
      useProfileStore.getState().mergeProfiles(parsed.profiles);
    }
    for (const game of games) {
      await saveArchivedGame(game);
    }
    await get().fetchArchivedGames();
    return games.length;
  },
}));

export default useGameArchiveStore;

// Re-slice the archive whenever the active profile changes.
useProfileStore.subscribe((state, previous) => {
  if (state.activeProfileId === previous.activeProfileId) return;
  const { allArchivedGames } = useGameArchiveStore.getState();
  useGameArchiveStore.setState({
    archivedGames: forActiveProfile(allArchivedGames),
  });
});
