// ── Local player profiles ──────────────────────────────────────────────────
// Several students can share one computer: each profile owns its archived
// games and tactic cards, and lists every online account that belongs to
// that player (Chess.com, Lichess, alts). There is no server — profiles live
// in localStorage and the optional PIN only keeps kids out of each other's
// profile; it is not real security. When cloud sync is on, each profile
// syncs as its own record (store "profiles", see cloud-sync.js) so synced
// games keep their owner and two devices merge profile-by-profile instead of
// one device's list overwriting the other's.

import {
  recordChanged,
  recordDeleted,
  registerKvImporter,
  registerSyncStore,
} from "@/lib/cloud-sync";

export const PROFILES_KEY = "chess-profiles";
export const ACTIVE_PROFILE_KEY = "chess-active-profile";
// Usernames remembered by the import dialogs before profiles existed.
const LEGACY_USERNAME_KEYS = {
  "chess.com": "chess-coach-chesscom-username",
  lichess: "chess-coach-lichess-username",
};

export const PLATFORMS = {
  "chess.com": { label: "Chess.com" },
  lichess: { label: "Lichess" },
  other: { label: "其他" },
};

export const PROFILE_COLORS = [
  "#22c55e",
  "#3b82f6",
  "#f59e0b",
  "#ec4899",
  "#8b5cf6",
  "#14b8a6",
  "#ef4444",
  "#64748b",
];

const readJson = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const writeJson = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable — profiles just won't persist */
  }
};

const newId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `p-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * A new profile.
 * @param {{ name: string, color?: string, accounts?: object[], legacy?: boolean }} fields
 */
export const createProfile = ({
  name,
  color,
  accounts = [],
  legacy = false,
}) => ({
  id: newId(),
  name: name.trim() || "未命名",
  color: color || PROFILE_COLORS[0],
  accounts,
  pinHash: null,
  legacy, // owns archived games saved before profiles existed
  createdAt: Date.now(),
});

/**
 * Load profiles, creating a default one on first run. The default profile
 * adopts every game archived before profiles existed (`legacy`) and any
 * usernames the import dialogs had remembered.
 */
export const loadProfiles = () => {
  const profiles = readJson(PROFILES_KEY, []);
  if (Array.isArray(profiles) && profiles.length > 0) return profiles;

  const accounts = [];
  for (const [platform, key] of Object.entries(LEGACY_USERNAME_KEYS)) {
    try {
      const username = localStorage.getItem(key);
      if (username) accounts.push({ platform, username: username.trim() });
    } catch {
      /* storage unavailable */
    }
  }
  // `_seed`: an untouched placeholder. It never uploads, and it steps aside
  // as soon as real profiles arrive from the cloud (see the sync adapter).
  const initial = [
    { ...createProfile({ name: "我", accounts, legacy: true }), _seed: true },
  ];
  writeJson(PROFILES_KEY, initial);
  return initial;
};

const withoutMeta = ({ _mtime, _seed, ...rest }) => JSON.stringify(rest);
const isPlaceholder = (profile) => profile._seed && !profile._mtime;

/** Save the profile list; stamps and queues for sync only what changed. */
export const saveProfiles = (profiles) => {
  const before = new Map(readJson(PROFILES_KEY, []).map((p) => [p.id, p]));
  const now = Date.now();
  const changed = [];
  const next = profiles.map((profile) => {
    const old = before.get(profile.id);
    if (old && withoutMeta(old) === withoutMeta(profile)) return old;
    changed.push(profile.id);
    return { ...profile, _mtime: now, _seed: undefined };
  });
  writeJson(PROFILES_KEY, next);
  for (const id of changed) recordChanged(SYNC_STORE, id);
  const kept = new Set(next.map((p) => p.id));
  for (const [id, old] of before) {
    if (!kept.has(id) && !isPlaceholder(old)) recordDeleted(SYNC_STORE, id);
  }
  return next;
};

// Raw writes used by sync (no stamping, no re-queueing). Adding a real
// profile drops an untouched placeholder, so a fresh device ends up with
// exactly the cloud's profiles.
const putProfileRaw = (record) => {
  const list = readJson(PROFILES_KEY, []).filter(
    (p) => p.id !== record.id && !isPlaceholder(p),
  );
  writeJson(PROFILES_KEY, [...list, record]);
};

const SYNC_STORE = "profiles";
registerSyncStore(SYNC_STORE, {
  list: async () => readJson(PROFILES_KEY, []).filter((p) => !isPlaceholder(p)),
  get: async (id) =>
    readJson(PROFILES_KEY, []).find((p) => p.id === id && !isPlaceholder(p)) ??
    null,
  put: async (record) => putProfileRaw(record),
  remove: async (id) => {
    const list = readJson(PROFILES_KEY, []).filter((p) => p.id !== id);
    // Never leave zero profiles; loadProfiles would seed a fresh placeholder.
    writeJson(PROFILES_KEY, list);
  },
});

// Before per-profile sync, the whole list was one "kv" blob. Fold any
// profile from that old blob that this device doesn't have yet back in, and
// queue it so it uploads as its own record.
registerKvImporter(PROFILES_KEY, (value) => {
  if (!Array.isArray(value)) return;
  const have = new Set(
    readJson(PROFILES_KEY, [])
      .filter((p) => !isPlaceholder(p))
      .map((p) => p.id),
  );
  for (const profile of value) {
    if (profile?.id && !have.has(profile.id)) {
      putProfileRaw({ ...profile, _seed: undefined, _mtime: undefined });
      recordChanged(SYNC_STORE, profile.id);
    }
  }
});

export const loadActiveProfileId = (profiles) => {
  try {
    const id = localStorage.getItem(ACTIVE_PROFILE_KEY);
    if (profiles.some((p) => p.id === id)) return id;
  } catch {
    /* storage unavailable */
  }
  return profiles[0]?.id ?? null;
};

export const saveActiveProfileId = (id) => {
  try {
    localStorage.setItem(ACTIVE_PROFILE_KEY, id);
  } catch {
    /* storage unavailable */
  }
};

/**
 * Does this archived game (or tactic card) belong to the profile?
 * Records saved before profiles existed have no profileId and belong to
 * the legacy profile.
 * @param {{ profileId?: string }} record
 * @param {object|null} profile
 */
export const ownsRecord = (record, profile) =>
  Boolean(profile) &&
  (record.profileId === profile.id || (!record.profileId && profile.legacy));

/**
 * Lowercased usernames for a profile — all accounts, or just one.
 * @param {object|null} profile
 * @param {number|null} [accountIndex] limit to this account
 */
export const accountNames = (profile, accountIndex = null) => {
  const accounts = profile?.accounts ?? [];
  const selected =
    accountIndex === null ? accounts : [accounts[accountIndex]].filter(Boolean);
  return selected.map((a) => a.username.trim().toLowerCase()).filter(Boolean);
};

/**
 * Add an account to a profile unless it's already there (case-insensitive).
 * @param {object} profile
 * @param {string} platform
 * @param {string} username
 * @returns {object} the same profile if unchanged, else an updated copy
 */
export const withAccount = (profile, platform, username) => {
  const name = username.trim();
  if (!name) return profile;
  const exists = profile.accounts.some(
    (a) =>
      a.platform === platform &&
      a.username.toLowerCase() === name.toLowerCase(),
  );
  return exists
    ? profile
    : {
        ...profile,
        accounts: [...profile.accounts, { platform, username: name }],
      };
};

// 64-bit FNV-1a, hex. Fallback for when Web Crypto is unavailable:
// crypto.subtle only exists in secure contexts (https or localhost), so it
// is missing when the app is opened over the LAN as http://192.168.x.x —
// e.g. on an iPad. Fine here: the PIN is a kid-proof lock, not security.
const fnv1aHex = (text) => {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new globalThis.TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return `fnv-${hash.toString(16).padStart(16, "0")}`;
};

/** Hash a PIN so it isn't stored as plain text (SHA-256 when available). */
export const hashPin = async (pin) => {
  const text = `chess-profile:${pin}`;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return fnv1aHex(text);
  const digest = await subtle.digest(
    "SHA-256",
    new globalThis.TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};
