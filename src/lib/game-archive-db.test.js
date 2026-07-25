import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deleteArchivedGame,
  findArchivedGamesByHash,
  findArchivedGamesBySourceId,
  getArchivedGame,
  hashMoveSequence,
  listArchivedGames,
  saveArchivedGame,
} from "@/lib/game-archive-db";

const DB_NAME = "chess-game-archive-db";
const STORE_NAME = "archivedGames";

const createRequest = () => ({
  result: null,
  error: null,
  transaction: null,
  onsuccess: null,
  onerror: null,
  onupgradeneeded: null,
});

/**
 * A small in-memory IndexedDB fake that tracks a persisted "version" and
 * object-store schema per database name across open() calls — enough to
 * exercise the real onupgradeneeded migration branch in game-archive-db.js
 * (adding a new index to an already-existing store), not just fresh-create.
 */
const createFakeIndexedDB = () => {
  const databases = new Map();

  const makeSchemaHandle = (storeSchema) => ({
    createIndex: (indexName) => storeSchema.indexNames.add(indexName),
    indexNames: { contains: (name) => storeSchema.indexNames.has(name) },
  });

  const makeDataHandle = (storeSchema) => ({
    put: (record) => {
      const request = createRequest();
      queueMicrotask(() => {
        storeSchema.data.set(record.id, { ...record });
        request.result = record.id;
        request.onsuccess?.();
      });
      return request;
    },
    get: (id) => {
      const request = createRequest();
      queueMicrotask(() => {
        request.result = storeSchema.data.get(id) ?? null;
        request.onsuccess?.();
      });
      return request;
    },
    getAll: () => {
      const request = createRequest();
      queueMicrotask(() => {
        request.result = [...storeSchema.data.values()];
        request.onsuccess?.();
      });
      return request;
    },
    delete: (id) => {
      const request = createRequest();
      queueMicrotask(() => {
        storeSchema.data.delete(id);
        request.onsuccess?.();
      });
      return request;
    },
    index: (indexName) => ({
      getAll: (value) => {
        const request = createRequest();
        queueMicrotask(() => {
          request.result = [...storeSchema.data.values()].filter(
            (r) => r[indexName] === value,
          );
          request.onsuccess?.();
        });
        return request;
      },
    }),
  });

  const open = (name, version) => {
    const request = createRequest();
    queueMicrotask(() => {
      let db = databases.get(name);
      if (!db) {
        db = { version: 0, stores: new Map() };
        databases.set(name, db);
      }
      const needsUpgrade = version > db.version;

      const databaseHandle = {
        objectStoreNames: { contains: (n) => db.stores.has(n) },
        createObjectStore: (storeName) => {
          const storeSchema = { data: new Map(), indexNames: new Set() };
          db.stores.set(storeName, storeSchema);
          return makeSchemaHandle(storeSchema);
        },
        transaction: (storeName) => ({
          objectStore: () => makeDataHandle(db.stores.get(storeName)),
        }),
      };

      if (needsUpgrade) {
        db.version = version;
        request.transaction = {
          objectStore: (storeName) => {
            const storeSchema = db.stores.get(storeName);
            return {
              ...makeSchemaHandle(storeSchema),
              ...makeDataHandle(storeSchema),
            };
          },
        };
        request.result = databaseHandle;
        request.onupgradeneeded?.({ target: request });
      }

      request.result = databaseHandle;
      request.onsuccess?.();
    });
    return request;
  };

  return { open: vi.fn(open), _databases: databases };
};

describe("game-archive-db", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("saves, lists, and deletes archived games", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDB());

    const id = await saveArchivedGame({ name: "White vs Black", pgnHash: "abc" });
    const fetched = await getArchivedGame(id);
    expect(fetched.name).toBe("White vs Black");

    const all = await listArchivedGames();
    expect(all).toHaveLength(1);

    await deleteArchivedGame(id);
    expect(await listArchivedGames()).toHaveLength(0);
  });

  it("finds duplicates by move-sequence hash and by source id", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDB());

    await saveArchivedGame({
      name: "Game A",
      pgnHash: "hash-1",
      sourceId: "https://www.chess.com/game/live/123",
    });

    expect(await findArchivedGamesByHash("hash-1")).toHaveLength(1);
    expect(await findArchivedGamesByHash("hash-missing")).toHaveLength(0);
    expect(
      await findArchivedGamesBySourceId("https://www.chess.com/game/live/123"),
    ).toHaveLength(1);
    expect(await findArchivedGamesBySourceId("no-such-id")).toHaveLength(0);
  });

  it("migrates an existing v1 store (no sourceId index) without losing data", async () => {
    const fakeIdb = createFakeIndexedDB();
    vi.stubGlobal("indexedDB", fakeIdb);

    // Simulate a pre-existing v1 install: store created with only the
    // original two indexes, one record already saved, before this test's
    // module-under-test (hardcoded to DB_VERSION = 2) ever opens it.
    await new Promise((resolve, reject) => {
      const request = fakeIdb.open(DB_NAME, 1);
      request.onupgradeneeded = (e) => {
        const database = e.target.result;
        const store = database.createObjectStore(STORE_NAME, {
          keyPath: "id",
        });
        store.createIndex("createdAt", "createdAt", { unique: false });
        store.createIndex("pgnHash", "pgnHash", { unique: false });
      };
      request.onsuccess = () => {
        const tx = request.result.transaction(STORE_NAME);
        const putRequest = tx.objectStore().put({
          id: "legacy-1",
          name: "Legacy game",
          createdAt: 1,
          pgnHash: "legacy-hash",
        });
        putRequest.onsuccess = resolve;
        putRequest.onerror = reject;
      };
      request.onerror = reject;
    });

    // Now exercise the real module — its hardcoded DB_VERSION (2) must
    // trigger the "existing store, new index" migration branch, not the
    // fresh-createObjectStore branch, and the legacy record must survive.
    const all = await listArchivedGames();
    expect(all).toHaveLength(1);
    expect(all[0].name).toBe("Legacy game");

    expect(await findArchivedGamesBySourceId("anything")).toEqual([]);

    const newId = await saveArchivedGame({
      name: "New chess.com game",
      pgnHash: hashMoveSequence(["e4", "e5"]),
      sourceId: "https://www.chess.com/game/live/999",
    });
    expect(
      await findArchivedGamesBySourceId("https://www.chess.com/game/live/999"),
    ).toHaveLength(1);
    expect(await listArchivedGames()).toHaveLength(2);
    expect((await getArchivedGame(newId)).name).toBe("New chess.com game");
  });
});
