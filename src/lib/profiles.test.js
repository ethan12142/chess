import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getSyncAdapter } from "@/lib/cloud-sync";
import {
  accountNames,
  createProfile,
  hashPin,
  loadActiveProfileId,
  loadProfiles,
  ownsRecord,
  PROFILES_KEY,
  saveProfiles,
  withAccount,
} from "@/lib/profiles";

let storage;
beforeEach(() => {
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("loadProfiles", () => {
  it("creates a legacy default profile from usernames remembered before profiles existed", () => {
    storage.set("chess-coach-chesscom-username", "kid123");
    storage.set("chess-coach-lichess-username", "kid_lc");
    const [profile] = loadProfiles();
    expect(profile).toMatchObject({ name: "我", legacy: true });
    expect(profile.accounts).toEqual([
      { platform: "chess.com", username: "kid123" },
      { platform: "lichess", username: "kid_lc" },
    ]);
    expect(JSON.parse(storage.get(PROFILES_KEY))).toHaveLength(1);
  });

  it("returns saved profiles as-is", () => {
    const saved = [createProfile({ name: "Amy" })];
    storage.set(PROFILES_KEY, JSON.stringify(saved));
    expect(loadProfiles()).toEqual(saved);
  });

  it("falls back to the first profile when the stored active id is stale", () => {
    const profiles = [
      createProfile({ name: "A" }),
      createProfile({ name: "B" }),
    ];
    storage.set("chess-active-profile", "gone");
    expect(loadActiveProfileId(profiles)).toBe(profiles[0].id);
    storage.set("chess-active-profile", profiles[1].id);
    expect(loadActiveProfileId(profiles)).toBe(profiles[1].id);
  });
});

describe("ownsRecord", () => {
  const legacy = createProfile({ name: "Legacy", legacy: true });
  const other = createProfile({ name: "Other" });

  it("matches by profileId", () => {
    expect(ownsRecord({ profileId: other.id }, other)).toBe(true);
    expect(ownsRecord({ profileId: other.id }, legacy)).toBe(false);
  });

  it("gives records without a profileId to the legacy profile only", () => {
    expect(ownsRecord({}, legacy)).toBe(true);
    expect(ownsRecord({}, other)).toBe(false);
    expect(ownsRecord({}, null)).toBe(false);
  });
});

describe("accounts", () => {
  const profile = createProfile({
    name: "Kid",
    accounts: [
      { platform: "chess.com", username: "Kid123" },
      { platform: "lichess", username: "kid_alt" },
    ],
  });

  it("lists lowercase names, all or one", () => {
    expect(accountNames(profile)).toEqual(["kid123", "kid_alt"]);
    expect(accountNames(profile, 1)).toEqual(["kid_alt"]);
    expect(accountNames(null)).toEqual([]);
  });

  it("adds new accounts and ignores case-insensitive duplicates", () => {
    expect(withAccount(profile, "chess.com", "KID123")).toBe(profile);
    const updated = withAccount(profile, "lichess", "kid_alt2");
    expect(updated.accounts).toHaveLength(3);
    expect(profile.accounts).toHaveLength(2); // not mutated
  });
});

describe("hashPin", () => {
  it("is stable and doesn't contain the PIN", async () => {
    const hash = await hashPin("1234");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(await hashPin("1234"));
    expect(hash).not.toBe(await hashPin("4321"));
  });
});

describe("hashPin without Web Crypto (LAN over plain http)", () => {
  it("falls back to a stable non-plaintext hash", async () => {
    vi.stubGlobal("crypto", {});
    const hash = await hashPin("1234");
    expect(hash).toMatch(/^fnv-[0-9a-f]{16}$/);
    expect(hash).toBe(await hashPin("1234"));
    expect(hash).not.toBe(await hashPin("1235"));
    expect(hash).not.toContain("1234");
  });
});

describe("profile sync", () => {
  const stored = () => JSON.parse(storage.get(PROFILES_KEY));

  it("a fresh device's placeholder never uploads and steps aside for cloud profiles", async () => {
    const [placeholder] = loadProfiles();
    const adapter = getSyncAdapter("profiles");
    expect(await adapter.list()).toEqual([]);

    const cc = { ...createProfile({ name: "CC" }), _mtime: 5 };
    await adapter.put(cc);
    expect(stored().map((p) => p.name)).toEqual(["CC"]);
    expect(stored().some((p) => p.id === placeholder.id)).toBe(false);
  });

  it("imports profiles from the old whole-list kv blob without dropping local ones", async () => {
    const mine = createProfile({ name: "我" });
    storage.set(PROFILES_KEY, JSON.stringify([mine]));
    const cc = createProfile({ name: "CC" });

    await getSyncAdapter("kv").put({ id: PROFILES_KEY, value: [mine, cc] });

    expect(
      stored()
        .map((p) => p.name)
        .sort(),
    ).toEqual(["CC", "我"]);
  });

  it("saveProfiles stamps only changed profiles", () => {
    const a = createProfile({ name: "A" });
    const b = createProfile({ name: "B" });
    storage.set(PROFILES_KEY, JSON.stringify([a, b]));

    const next = saveProfiles([a, { ...b, name: "B2" }]);

    expect(next[0]._mtime).toBeUndefined();
    expect(next[1]._mtime).toEqual(expect.any(Number));
  });
});
