// ── IndexedDB service for imported/analyzed game archive ──────────────────────

import {
  recordChanged,
  recordDeleted,
  registerSyncStore,
  stamp,
} from "@/lib/cloud-sync";

const SYNC_STORE = "archive";

const DB_NAME = "chess-game-archive-db";
const DB_VERSION = 2;
const STORE_NAME = "archivedGames";

const openDB = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = (e) => {
      const database = e.target.result;
      let store;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        store = database.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt", { unique: false });
        store.createIndex("pgnHash", "pgnHash", { unique: false });
      } else {
        store = e.target.transaction.objectStore(STORE_NAME);
      }
      if (!store.indexNames.contains("sourceId")) {
        store.createIndex("sourceId", "sourceId", { unique: false });
      }
    };
  });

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

const databaseGetAll = () =>
  openDB().then(
    (database) =>
      new Promise((resolve, reject) => {
        const tx = database.transaction(STORE_NAME, "readonly");
        const request = tx.objectStore(STORE_NAME).getAll();
        request.onsuccess = () => resolve(request.result ?? []);
        request.onerror = () => reject(request.error);
      }),
  );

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

const databaseGetAllByIndex = (indexName, value) =>
  openDB().then(
    (database) =>
      new Promise((resolve, reject) => {
        const tx = database.transaction(STORE_NAME, "readonly");
        const request = tx
          .objectStore(STORE_NAME)
          .index(indexName)
          .getAll(value);
        request.onsuccess = () => resolve(request.result ?? []);
        request.onerror = () => reject(request.error);
      }),
  );

// ── Public API ─────────────────────────────────────────────────────────────

/** Save an analyzed/imported game. Returns the generated id. */
export const saveArchivedGame = (record) => {
  const id =
    record.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return databasePut(
    stamp({
      ...record,
      id,
      createdAt: record.createdAt ?? Date.now(),
    }),
  ).then(() => {
    recordChanged(SYNC_STORE, id);
    return id;
  });
};

/** List all archived games, newest first. */
export const listArchivedGames = () =>
  databaseGetAll().then((all) => all.sort((a, b) => b.createdAt - a.createdAt));

/** Get a single archived game by id. */
export const getArchivedGame = (id) => databaseGet(id);

/** Delete an archived game by id. */
export const deleteArchivedGame = (id) =>
  databaseDelete(id).then(() => recordDeleted(SYNC_STORE, id));

/** Find archived games with the same move-sequence hash (duplicate detection). */
export const findArchivedGamesByHash = (pgnHash) =>
  databaseGetAllByIndex("pgnHash", pgnHash);

/** Find archived games with the same external source id (e.g. a Chess.com game URL). */
export const findArchivedGamesBySourceId = (sourceId) =>
  databaseGetAllByIndex("sourceId", sourceId);

/**
 * Deterministic FNV-1a hash over a game's SAN move sequence — used for
 * duplicate detection instead of hashing raw PGN text, so re-exports with
 * different headers/whitespace/comments still collide as the same game.
 * @param {string[]} sanMoves
 */
export const hashMoveSequence = (sanMoves) => {
  const text = sanMoves.join(" ");
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
};

registerSyncStore(SYNC_STORE, {
  list: databaseGetAll,
  get: databaseGet,
  put: (record) => databasePut(record),
  remove: databaseDelete,
});
