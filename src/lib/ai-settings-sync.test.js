import { beforeEach, describe, expect, it, vi } from "vitest";

const kvChanged = vi.fn();
vi.mock("@/lib/cloud-sync", () => ({
  kvChanged: (key) => kvChanged(key),
  registerSyncedKeys: () => {},
}));

const memoryStorage = () => {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
};

const load = async () => {
  vi.resetModules();
  return import("@/lib/ai-settings-sync");
};

describe("AI settings sync", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryStorage());
    kvChanged.mockClear();
  });

  it("bundles the separate keys into one synced blob on save", async () => {
    const { aiSettingsChanged, AI_SETTINGS_SYNC_KEY } = await load();
    localStorage.setItem("chess-google-api-key", "secret");
    localStorage.setItem("chess-coach-elo", "1200");
    aiSettingsChanged();
    expect(JSON.parse(localStorage.getItem(AI_SETTINGS_SYNC_KEY))).toEqual({
      "chess-google-api-key": "secret",
      "chess-coach-elo": "1200",
    });
    expect(kvChanged).toHaveBeenCalledWith(AI_SETTINGS_SYNC_KEY);
  });

  it("unpacks a pulled blob into the separate keys", async () => {
    const { applySyncedAiSettings, AI_SETTINGS_SYNC_KEY } = await load();
    localStorage.setItem(
      AI_SETTINGS_SYNC_KEY,
      JSON.stringify({ "chess-google-api-key": "from-cloud", other: "x" }),
    );
    applySyncedAiSettings();
    expect(localStorage.getItem("chess-google-api-key")).toBe("from-cloud");
    expect(localStorage.getItem("other")).toBeNull();
  });

  it("uploads a key typed in before sync existed, once", async () => {
    localStorage.setItem("chess-google-api-key", "old");
    await load();
    expect(kvChanged).toHaveBeenCalledTimes(1);
    await load();
    expect(kvChanged).toHaveBeenCalledTimes(1);
  });
});
