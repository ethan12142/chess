import { create } from "zustand";

import { deleteArchivedGame, listArchivedGames } from "@/lib/game-archive-db";
import {
  createProfile,
  hashPin,
  loadActiveProfileId,
  loadProfiles,
  ownsRecord,
  saveActiveProfileId,
  saveProfiles,
  withAccount,
} from "@/lib/profiles";
import { deleteTacticCard, listTacticCards } from "@/lib/tactics-notebook-db";

const initialProfiles = loadProfiles();

const useProfileStore = create((set, get) => ({
  profiles: initialProfiles,
  activeProfileId: loadActiveProfileId(initialProfiles),

  /** The profile currently in use. */
  activeProfile: () =>
    get().profiles.find((p) => p.id === get().activeProfileId) ?? null,

  /** Re-read profiles from localStorage (after cloud sync replaced them). */
  reloadFromStorage: () => {
    const profiles = loadProfiles();
    set({ profiles, activeProfileId: loadActiveProfileId(profiles) });
  },

  _commit: (profiles) => {
    saveProfiles(profiles);
    set({ profiles });
  },

  /** Switch profiles (PIN checking is the caller's job — see verifyPin). */
  switchProfile: (id) => {
    if (!get().profiles.some((p) => p.id === id)) return;
    saveActiveProfileId(id);
    set({ activeProfileId: id });
  },

  /** Create a profile and switch to it. */
  addProfile: (fields) => {
    const profile = createProfile(fields);
    get()._commit([...get().profiles, profile]);
    get().switchProfile(profile.id);
    return profile;
  },

  /** Update name / color / accounts of a profile. */
  updateProfile: (id, changes) => {
    get()._commit(
      get().profiles.map((p) => (p.id === id ? { ...p, ...changes } : p)),
    );
  },

  /** Remember an online account on the active profile (used by imports). */
  addAccountToActive: (platform, username) => {
    const profile = get().activeProfile();
    if (!profile) return;
    const updated = withAccount(profile, platform, username);
    if (updated !== profile) get().updateProfile(profile.id, updated);
  },

  /** Set or clear (empty string) a profile's PIN. */
  setPin: async (id, pin) => {
    get().updateProfile(id, { pinHash: pin ? await hashPin(pin) : null });
  },

  /** True if the profile has no PIN or the PIN matches. */
  verifyPin: async (id, pin) => {
    const profile = get().profiles.find((p) => p.id === id);
    if (!profile?.pinHash) return true;
    return (await hashPin(pin)) === profile.pinHash;
  },

  /**
   * Delete a profile together with its archived games and tactic cards.
   * The last remaining profile can't be deleted.
   */
  deleteProfile: async (id) => {
    const { profiles } = get();
    const profile = profiles.find((p) => p.id === id);
    if (!profile || profiles.length <= 1) return;

    const [games, cards] = await Promise.all([
      listArchivedGames(),
      listTacticCards(),
    ]);
    for (const game of games) {
      if (ownsRecord(game, profile)) await deleteArchivedGame(game.id);
    }
    for (const card of cards) {
      if (ownsRecord(card, profile)) await deleteTacticCard(card.id);
    }

    // Any legacy (pre-profile) records belonged to this profile and were
    // just deleted, so no other profile needs to inherit them.
    const remaining = profiles.filter((p) => p.id !== id);
    get()._commit(remaining);
    if (get().activeProfileId === id) get().switchProfile(remaining[0].id);
  },

  /**
   * Merge profiles from a backup file (by id) — restoring the same backup
   * twice doesn't duplicate anything.
   * @param {object[]} incoming
   */
  mergeProfiles: (incoming = []) => {
    const byId = new Map(get().profiles.map((p) => [p.id, p]));
    for (const profile of incoming) {
      if (profile?.id) byId.set(profile.id, { ...profile, legacy: false });
    }
    get()._commit([...byId.values()]);
  },
}));

export default useProfileStore;
