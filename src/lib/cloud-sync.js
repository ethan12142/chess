// ── Cloud sync (Supabase) ─────────────────────────────────────────────────────
//
// Local-first: IndexedDB / localStorage stay the source the UI reads from.
// This module mirrors every local write to one Supabase table so the data
// survives the browser clearing site storage and follows the user across
// devices.
//
//   sync_records(user_id, store, id, data jsonb, deleted, updated_at bigint)
//
// Conflicts are last-write-wins on `_mtime` (client ms stamped into each
// record on write). Deletes are tombstones (deleted = true) so other devices
// learn about them. Changes made while signed out are remembered in an outbox
// (keys only) and pushed on the next sync.
//
// The db modules register an adapter per store and call recordChanged /
// recordDeleted after each local write; this module never imports them, so
// there is no import cycle.

import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "";
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";
const TABLE = "sync_records";
const OUTBOX_KEY = "chess-sync-outbox";
const LAST_SYNC_KEY = "chess-sync-last";
const PUSH_CHUNK = 50;
const PAGE_SIZE = 1000;
const FLUSH_DELAY_MS = 2000;

/** Fired on window after a sync changed local data — stores should refetch. */
export const SYNC_PULLED_EVENT = "chess-sync-pulled";
/** Fired on window whenever status changes (signed in/out, syncing, error). */
export const SYNC_STATUS_EVENT = "chess-sync-status";

export const isCloudConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase = isCloudConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

// ── Store adapters ───────────────────────────────────────────────────────────

/**
 * @typedef {object} StoreAdapter
 * @property {() => Promise<object[]>} list   every local record (with `id`)
 * @property {(id: string) => Promise<object|null>} get
 * @property {(record: object) => Promise<void>} put    raw write, no re-sync
 * @property {(id: string) => Promise<void>} remove     raw delete, no re-sync
 */

/** @type {Map<string, StoreAdapter>} */
const adapters = new Map();

export const registerSyncStore = (name, adapter) => {
  adapters.set(name, adapter);
};

/** The adapter registered for a store (for tests and diagnostics). */
export const getSyncAdapter = (name) => adapters.get(name);

/** Stamp a record with its modification time before writing it locally. */
export const stamp = (record) => ({ ...record, _mtime: Date.now() });

// ── Outbox (keys only, survives reloads) ─────────────────────────────────────

const outboxKey = (store, id) => `${store}\u0000${id}`;

const readOutbox = () => {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) || "{}");
  } catch {
    return {};
  }
};

const writeOutbox = (outbox) => {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox));
  } catch {
    /* storage unavailable — next full sync still catches puts */
  }
};

const enqueue = (store, id, op) => {
  const outbox = readOutbox();
  outbox[outboxKey(store, id)] = { store, id, op, at: Date.now() };
  writeOutbox(outbox);
  scheduleFlush();
};

/** Call after a record was written locally. */
export const recordChanged = (store, id) => enqueue(store, id, "put");

/** Call after a record was deleted locally. */
export const recordDeleted = (store, id) => enqueue(store, id, "delete");

// ── Status ───────────────────────────────────────────────────────────────────

let status = { user: null, syncing: false, error: null, lastSync: null };
try {
  status.lastSync = Number(localStorage.getItem(LAST_SYNC_KEY)) || null;
} catch {
  /* ignore */
}

const setStatus = (changes) => {
  status = { ...status, ...changes };
  globalThis.dispatchEvent?.(new globalThis.CustomEvent(SYNC_STATUS_EVENT));
};

export const getSyncStatus = () => status;

// ── Merge planning (pure) ────────────────────────────────────────────────────

/**
 * Decide what to change on each side for one store.
 * @param {Map<string, object>} local         id → local record
 * @param {Map<string, object>} remote        id → {data, deleted, updated_at}
 * @param {Set<string>} pendingDeletes        ids deleted locally, not yet pushed
 * @returns {{localPuts: object[], localDeletes: string[], upserts: object[], tombstones: string[]}}
 */
export const planMerge = (local, remote, pendingDeletes = new Set()) => {
  const localPuts = [];
  const localDeletes = [];
  const upserts = [];
  const tombstones = [];

  for (const [id, row] of remote) {
    if (pendingDeletes.has(id)) continue;
    const mine = local.get(id);
    const mineTime = mine?._mtime ?? 0;
    if (row.deleted) {
      if (mine && mineTime < row.updated_at) localDeletes.push(id);
    } else if (!mine || mineTime < row.updated_at) {
      localPuts.push(row.data);
    }
  }

  for (const [id, record] of local) {
    if (pendingDeletes.has(id)) continue;
    const row = remote.get(id);
    const mineTime = record._mtime ?? 0;
    if (!row || mineTime > row.updated_at) upserts.push(record);
  }

  for (const id of pendingDeletes) {
    if (!local.has(id)) tombstones.push(id);
  }

  return { localPuts, localDeletes, upserts, tombstones };
};

// ── Remote I/O ───────────────────────────────────────────────────────────────

const fetchAllRows = async () => {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(TABLE)
      .select("store,id,data,deleted,updated_at")
      .order("store")
      .order("id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
};

const upsertRows = async (rows) => {
  for (let index = 0; index < rows.length; index += PUSH_CHUNK) {
    const { error } = await supabase
      .from(TABLE)
      .upsert(rows.slice(index, index + PUSH_CHUNK), {
        onConflict: "user_id,store,id",
      });
    if (error) throw error;
  }
};

const toRow = (store, record) => ({
  store,
  id: String(record.id),
  data: record,
  deleted: false,
  // Legacy records written before sync existed have no _mtime: 1 so that any
  // real remote edit beats them, but they still get uploaded when missing.
  updated_at: record._mtime ?? 1,
});

const toTombstone = (store, id) => ({
  store,
  id: String(id),
  data: null,
  deleted: true,
  updated_at: Date.now(),
});

// ── localStorage keys as a sync store ────────────────────────────────────────
//
// A few small JSON blobs (profiles, opening stats) live in localStorage. They
// sync as store "kv", one record per key: {id: key, value, _mtime}.

const KV_STORE = "kv";
const KV_MTIME_KEY = "chess-sync-kv-mtime";

const readKvMtimes = () => {
  try {
    return JSON.parse(localStorage.getItem(KV_MTIME_KEY) || "{}");
  } catch {
    return {};
  }
};

const kvKeys = new Set();
const kvImporters = new Map();

const readKv = (key) => {
  const raw = localStorage.getItem(key);
  if (raw == null) return null;
  try {
    return { id: key, value: JSON.parse(raw), _mtime: readKvMtimes()[key] };
  } catch {
    return null;
  }
};

const setKvMtime = (key, mtime) => {
  const mtimes = readKvMtimes();
  if (mtime == null) delete mtimes[key];
  else mtimes[key] = mtime;
  localStorage.setItem(KV_MTIME_KEY, JSON.stringify(mtimes));
};

adapters.set(KV_STORE, {
  list: async () => [...kvKeys].map(readKv).filter(Boolean),
  get: async (key) => (kvKeys.has(key) ? readKv(key) : null),
  put: async ({ id, value, _mtime }) => {
    // A cloud row for a key that is no longer synced as a blob: hand it to
    // its importer (or ignore it) — never write it back over local data.
    if (!kvKeys.has(id)) {
      kvImporters.get(id)?.(value);
      return;
    }
    localStorage.setItem(id, JSON.stringify(value));
    setKvMtime(id, _mtime);
  },
  remove: async (key) => {
    if (!kvKeys.has(key)) return;
    localStorage.removeItem(key);
    setKvMtime(key, null);
  },
});

/**
 * Sync these localStorage keys. A key written without kvChanged (e.g. seeded
 * defaults on a fresh device) has mtime 0, so the cloud copy wins.
 */
export const registerSyncedKeys = (keys) => {
  for (const key of keys) kvKeys.add(key);
};

/**
 * For a key that used to sync as a kv blob but no longer does: `importer`
 * receives the old cloud value on every sync so it can merge it in.
 */
export const registerKvImporter = (key, importer) => {
  kvImporters.set(key, importer);
};

/** Call after the app itself wrote (or removed) a synced localStorage key. */
export const kvChanged = (key) => {
  try {
    const mtimes = readKvMtimes();
    mtimes[key] = Date.now();
    localStorage.setItem(KV_MTIME_KEY, JSON.stringify(mtimes));
  } catch {
    /* ignore */
  }
  enqueue(KV_STORE, key, localStorage.getItem(key) == null ? "delete" : "put");
};

// ── Sync ─────────────────────────────────────────────────────────────────────

let flushTimer = null;
let running = null;

const scheduleFlush = () => {
  if (!status.user) return;
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushOutbox().catch(() => {});
  }, FLUSH_DELAY_MS);
};

/** Push just the outbox (cheap; runs after local edits). */
const flushOutbox = async () => {
  if (!supabase || !status.user) return;
  const outbox = readOutbox();
  const entries = Object.values(outbox);
  if (entries.length === 0) return;

  const rows = [];
  for (const { store, id, op } of entries) {
    const adapter = adapters.get(store);
    if (!adapter) continue;
    if (op === "delete") {
      rows.push(toTombstone(store, id));
    } else {
      const record = await adapter.get(id);
      rows.push(record ? toRow(store, record) : toTombstone(store, id));
    }
  }
  try {
    await upsertRows(rows);
    // Drop only what we pushed; edits made meanwhile stay queued.
    const current = readOutbox();
    for (const entry of entries) {
      const key = outboxKey(entry.store, entry.id);
      if (current[key]?.at === entry.at) delete current[key];
    }
    writeOutbox(current);
    setStatus({ error: null });
  } catch (error) {
    setStatus({ error: error.message ?? String(error) });
    throw error;
  }
};

/** Full two-way sync of every registered store. */
export const syncNow = () => {
  if (!supabase || !status.user) return Promise.resolve();
  running ??= (async () => {
    setStatus({ syncing: true, error: null });
    try {
      const outbox = readOutbox();
      const remoteRows = await fetchAllRows();
      let changedLocally = false;
      const pushes = [];

      for (const [name, adapter] of adapters) {
        const local = new Map(
          (await adapter.list()).map((r) => [String(r.id), r]),
        );
        const remote = new Map(
          remoteRows.filter((r) => r.store === name).map((r) => [r.id, r]),
        );
        const pendingDeletes = new Set(
          Object.values(outbox)
            .filter((e) => e.store === name && e.op === "delete")
            .map((e) => String(e.id)),
        );
        const plan = planMerge(local, remote, pendingDeletes);

        for (const record of plan.localPuts) await adapter.put(record);
        for (const id of plan.localDeletes) await adapter.remove(id);
        changedLocally ||=
          plan.localPuts.length > 0 || plan.localDeletes.length > 0;

        pushes.push(
          ...plan.upserts.map((r) => toRow(name, r)),
          ...plan.tombstones.map((id) => toTombstone(name, id)),
        );
      }

      await upsertRows(pushes);
      const current = readOutbox();
      for (const [key, entry] of Object.entries(outbox)) {
        if (current[key]?.at === entry.at) delete current[key];
      }
      writeOutbox(current);
      const lastSync = Date.now();
      localStorage.setItem(LAST_SYNC_KEY, String(lastSync));
      setStatus({ syncing: false, lastSync });
      if (changedLocally) {
        globalThis.dispatchEvent?.(
          new globalThis.CustomEvent(SYNC_PULLED_EVENT),
        );
      }
    } catch (error) {
      setStatus({ syncing: false, error: error.message ?? String(error) });
    } finally {
      running = null;
    }
  })();
  return running;
};

// ── Auth ─────────────────────────────────────────────────────────────────────

/** Email a magic sign-in link that returns to this page. */
export const sendMagicLink = async (email) => {
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: `${globalThis.location.origin}${import.meta.env.BASE_URL}`,
    },
  });
  if (error) throw error;
};

export const signOut = async () => {
  await supabase?.auth.signOut();
};

/** Start listening for auth changes; syncs on sign-in and when tab refocuses. */
export const initCloudSync = () => {
  if (!supabase) return;
  supabase.auth.onAuthStateChange((event, session) => {
    const user = session?.user ?? null;
    const wasSignedIn = Boolean(status.user);
    setStatus({ user });
    if (user && (!wasSignedIn || event === "SIGNED_IN")) {
      // Defer: Supabase warns against awaiting its client inside this callback.
      setTimeout(() => syncNow(), 0);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") syncNow();
  });
  globalThis.addEventListener("online", () => syncNow());
};
