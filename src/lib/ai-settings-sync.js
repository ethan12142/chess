// ── AI coach settings follow the signed-in user across devices ────────────────
//
// The settings live in separate localStorage keys as raw strings (read all
// over the app), but cloud sync's kv store syncs JSON values. So they travel
// as one JSON blob: written on Save, unpacked into the separate keys after a
// sync pulls a newer copy. The data sits in the user's own sync_records rows,
// which row-level security keeps readable by that user only.

import { kvChanged, registerSyncedKeys } from "@/lib/cloud-sync";

export const AI_SETTINGS_SYNC_KEY = "chess-ai-settings";

/** The separate localStorage keys bundled into the synced blob. */
export const AI_SETTING_KEYS = [
  "chess-ai-provider",
  "chess-google-api-key",
  "chess-google-model",
  "chess-coach-api-key",
  "chess-coach-model",
  "chess-coach-elo",
  "chess-coach-language",
  "chess-analysis-depth",
];

registerSyncedKeys([AI_SETTINGS_SYNC_KEY]);

const collect = () =>
  Object.fromEntries(
    AI_SETTING_KEYS.map((key) => [key, localStorage.getItem(key)]).filter(
      ([, value]) => value !== null,
    ),
  );

/** Call after the settings were saved locally: uploads them on next sync. */
export const aiSettingsChanged = () => {
  localStorage.setItem(AI_SETTINGS_SYNC_KEY, JSON.stringify(collect()));
  kvChanged(AI_SETTINGS_SYNC_KEY);
};

/** After a sync: copy the (possibly newer) blob into the separate keys. */
export const applySyncedAiSettings = () => {
  try {
    const blob = JSON.parse(localStorage.getItem(AI_SETTINGS_SYNC_KEY));
    if (!blob || typeof blob !== "object") return;
    for (const key of AI_SETTING_KEYS) {
      if (typeof blob[key] === "string") localStorage.setItem(key, blob[key]);
    }
  } catch {
    /* ignore a malformed blob */
  }
};

// A device that had a key typed in before this sync existed: upload it once.
const hasKey =
  localStorage.getItem("chess-google-api-key") ||
  localStorage.getItem("chess-coach-api-key");
if (hasKey && localStorage.getItem(AI_SETTINGS_SYNC_KEY) === null) {
  aiSettingsChanged();
}
