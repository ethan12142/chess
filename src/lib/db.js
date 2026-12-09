// ── IndexedDB service for chess game persistence ─────────────────────────────

import {
  recordChanged,
  recordDeleted,
  registerSyncStore,
  stamp,
} from "@/lib/cloud-sync";

const DB_NAME = "chess-games-db";
const DB_VERSION = 1;
const STORE_NAME = "games";
const AUTOSAVE_ID = "autosave";

/**
 *
 */
const openDB = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("timestamp", "timestamp", { unique: false });
      }
    };
  });

/**
 *
 */
const databasePut = (record) =>
  openDB().then(
    (database) =>
      new Promise((resolve, reject) => {
        const tx = database.transaction(STORE_NAME, "readwrite");
        const request = tx.objectStore(STORE_NAME).put(record);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }),
  );

/**
 *
 */
const databaseGet = (id) =>
  openDB().then(
    (database) =>
      new Promise((resolve, reject) => {
        const tx = database.transaction(STORE_NAME, "readonly");
        const request = tx.objectStore(STORE_NAME).get(id);
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => reject(request.error);
      }),
  );

/**
 *
 */
const databaseGetAll = () =>
  openDB().then(
    (database) =>
      new Promise((resolve, reject) => {
        const tx = database.transaction(STORE_NAME, "readonly");
        const request = tx.objectStore(STORE_NAME).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }),
  );

/**
 *
 */
const databaseDelete = (id) =>
  openDB().then(
    (database) =>
      new Promise((resolve, reject) => {
        const tx = database.transaction(STORE_NAME, "readwrite");
        const request = tx.objectStore(STORE_NAME).delete(id);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      }),
  );

// ── Public API ─────────────────────────────────────────────────────────────

/** Silently upsert the rolling auto-save record. */
export const autoSave = (gameData) =>
  databasePut({
    ...gameData,
    id: AUTOSAVE_ID,
    timestamp: Date.now(),
    isAutosave: true,
  });

/** Load the auto-save record (or null if none). */
export const loadAutoSave = () => databaseGet(AUTOSAVE_ID);

/**
 * Save the current game with a user-visible name.
 * Returns the generated id.
 */
export const saveGame = (gameData) => {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return databasePut(
    stamp({
      ...gameData,
      id,
      timestamp: Date.now(),
      isAutosave: false,
    }),
  ).then(() => {
    recordChanged(SYNC_STORE, id);
    return id;
  });
};

/**
 * Save (or update, by its own id) a record kept with the saved games — used
 * for coached games, which auto-save under one id as they're played.
 */
export const upsertGame = (record) =>
  databasePut(
    stamp({ ...record, timestamp: Date.now(), isAutosave: false }),
  ).then(() => {
    recordChanged(SYNC_STORE, record.id);
    return record.id;
  });

/** List all manually saved games, newest first. */
export const listGames = () =>
  databaseGetAll().then((all) =>
    all
      .filter((g) => g.id !== AUTOSAVE_ID)
      .sort((a, b) => b.timestamp - a.timestamp),
  );

/** Delete a saved game by id. */
export const deleteGame = (id) =>
  databaseDelete(id).then(() => recordDeleted(SYNC_STORE, id));

// Manually saved games sync to the cloud; the rolling autosave stays local.
const SYNC_STORE = "savedGames";
registerSyncStore(SYNC_STORE, {
  list: listGames,
  get: (id) => databaseGet(id),
  put: (record) => databasePut(record),
  remove: (id) => databaseDelete(id),
});
