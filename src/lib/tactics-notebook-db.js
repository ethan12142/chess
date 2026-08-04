// ── IndexedDB service for auto-extracted tactic cards ────────────────────────

const DB_NAME = "chess-tactics-notebook-db";
const DB_VERSION = 1;
const STORE_NAME = "tacticCards";

const openDB = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, {
          keyPath: "id",
        });
        store.createIndex("puzzleTheme", "puzzleTheme", { unique: false });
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

const databaseClear = () =>
  openDB().then(
    (database) =>
      new Promise((resolve, reject) => {
        const tx = database.transaction(STORE_NAME, "readwrite");
        const request = tx.objectStore(STORE_NAME).clear();
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      }),
  );

// ── Public API ─────────────────────────────────────────────────────────────

/** Save a tactic card (put by id — overwrites on re-extraction). */
export const saveTacticCard = (card) => databasePut(card).then(() => card.id);

/** List all tactic cards, newest first. */
export const listTacticCards = () =>
  databaseGetAll().then((all) => all.sort((a, b) => b.createdAt - a.createdAt));

/** Delete a single tactic card by id. */
export const deleteTacticCard = (id) => databaseDelete(id);

/** Wipe every tactic card (used before a full re-extraction). */
export const clearAllTacticCards = () => databaseClear();
