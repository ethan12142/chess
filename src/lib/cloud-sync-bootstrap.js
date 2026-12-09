// Starts cloud sync and refreshes the in-memory stores when a sync brings in
// data from another device. Imported once from main.jsx. Importing the db
// modules here also guarantees every sync store is registered before the
// first sync, even ones the current screen hasn't loaded yet.

import { applySyncedAiSettings } from "@/lib/ai-settings-sync";
import { initCloudSync, SYNC_PULLED_EVENT } from "@/lib/cloud-sync";
import "@/lib/db";
import "@/lib/game-archive-db";
import "@/lib/opening-stats";
import "@/lib/progress";
import "@/lib/tactics-notebook-db";
import useGameArchiveStore from "@/store/use-game-archive-store";
import useGameStore from "@/store/use-game-store";
import useProfileStore from "@/store/use-profile-store";
import useProgressStore from "@/store/use-progress-store";
import useTacticsNotebookStore from "@/store/use-tactics-notebook-store";

globalThis.addEventListener(SYNC_PULLED_EVENT, () => {
  applySyncedAiSettings();
  useProfileStore.getState().reloadFromStorage();
  useGameArchiveStore.getState().fetchArchivedGames();
  useGameStore.getState().fetchSavedGames();
  useTacticsNotebookStore.getState().fetchTacticCards();
  useProgressStore.getState().fetchProgress();
});

initCloudSync();
