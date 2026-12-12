/**
 * IndexedDB v2 connection lifecycle, schema upgrade, transaction wrappers,
 * connection self-healing (`onversionchange` / `onclose`), and default primary /
 * fallback backend resolution for CellStudio project storage.
 */
import type { PersistedProjectHandleRecord } from '../../platform/handleTypes';
import { createMemoryProjectStorage } from './memoryBackend';
import {
  PROJECT_CACHE_DB_NAME,
  PROJECT_CACHE_DB_VERSION,
  PROJECT_CACHE_ELECTRONIC_STORE,
  PROJECT_CACHE_FILES_STORE,
  PROJECT_CACHE_HANDLES_STORE,
  PROJECT_CACHE_HANDLE_KEY,
  PROJECT_CACHE_META_KEY,
  PROJECT_CACHE_META_STORE,
  type CachedProjectFileRecord,
  type CachedProjectFileSummary,
  type ElectronicCacheEntrySummary,
  type ElectronicCacheRecord,
  type PersistedProjectState,
  type ProjectStorageBackend,
  type ProjectStorageOptions,
} from './storageTypes';

function getNativeIndexedDb(): IDBFactory | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    if (!factory || typeof factory.open !== 'function') return null;
    return factory;
  } catch {
    return null;
  }
}

function openProjectCacheDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(PROJECT_CACHE_DB_NAME, PROJECT_CACHE_DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      // Preserve v1 stores untouched while creating any missing v1/v2 stores
      if (!db.objectStoreNames.contains(PROJECT_CACHE_META_STORE)) {
        db.createObjectStore(PROJECT_CACHE_META_STORE);
      }
      if (!db.objectStoreNames.contains(PROJECT_CACHE_FILES_STORE)) {
        db.createObjectStore(PROJECT_CACHE_FILES_STORE, { keyPath: 'path' });
      }
      if (!db.objectStoreNames.contains(PROJECT_CACHE_HANDLES_STORE)) {
        db.createObjectStore(PROJECT_CACHE_HANDLES_STORE);
      }
      if (!db.objectStoreNames.contains(PROJECT_CACHE_ELECTRONIC_STORE)) {
        db.createObjectStore(PROJECT_CACHE_ELECTRONIC_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
    request.onblocked = () => reject(new Error('IndexedDB open request was blocked.'));
  });
}

function runIdbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function awaitIdbTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

/**
 * Browser IndexedDB `ProjectStorageBackend` targeting `cellstudio-project-cache` (v2).
 * Backward-compatible with v1 (`meta`, `files`) and adds `handles` and `electronic_cache`.
 * Automatically self-heals on `onversionchange` and unexpected `onclose` events.
 */
export function createIndexedDbProjectStorage(factory?: IDBFactory): ProjectStorageBackend | null {
  const idb = factory ?? getNativeIndexedDb();
  if (!idb) return null;

  let dbPromise: Promise<IDBDatabase> | null = null;
  // In-memory index of persisted file sizes to avoid repeated full-store scans on read-through writes
  let cachedFileSizesByPath: Map<string, number> | null = null;

  const getDb = (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      const pending = openProjectCacheDb(idb)
        .then((db) => {
          const invalidateConnection = () => {
            if (dbPromise === pending) {
              dbPromise = null;
              cachedFileSizesByPath = null;
            }
          };
          db.onversionchange = () => {
            invalidateConnection();
            try {
              db.close();
            } catch {
              // Ignore secondary close errors if the connection is already closing
            }
          };
          db.onclose = () => {
            invalidateConnection();
          };
          return db;
        })
        .catch((err) => {
          if (dbPromise === pending) {
            dbPromise = null;
            cachedFileSizesByPath = null;
          }
          throw err;
        });
      dbPromise = pending;
    }
    return dbPromise;
  };

  return {
    mode: 'indexeddb',
    async loadMeta(): Promise<PersistedProjectState | null> {
      const db = await getDb();
      const tx = db.transaction(PROJECT_CACHE_META_STORE, 'readonly');
      const store = tx.objectStore(PROJECT_CACHE_META_STORE);
      const raw = await runIdbRequest<PersistedProjectState | undefined>(
        store.get(PROJECT_CACHE_META_KEY),
      );
      return raw ?? null;
    },
    async saveProject(
      state: PersistedProjectState,
      files: readonly CachedProjectFileRecord[],
    ): Promise<void> {
      const db = await getDb();
      const tx = db.transaction(
        [PROJECT_CACHE_META_STORE, PROJECT_CACHE_FILES_STORE],
        'readwrite',
      );
      const metaStore = tx.objectStore(PROJECT_CACHE_META_STORE);
      const filesStore = tx.objectStore(PROJECT_CACHE_FILES_STORE);
      filesStore.clear();
      for (const record of files) {
        filesStore.put({
          path: record.path,
          text: record.text,
          size: record.size,
        });
      }
      metaStore.put(state, PROJECT_CACHE_META_KEY);
      await awaitIdbTransaction(tx);
      const nextSizes = new Map<string, number>();
      for (const record of files) {
        nextSizes.set(record.path, record.size);
      }
      cachedFileSizesByPath = nextSizes;
    },
    async updateMeta(state: PersistedProjectState): Promise<void> {
      const db = await getDb();
      const tx = db.transaction(PROJECT_CACHE_META_STORE, 'readwrite');
      const metaStore = tx.objectStore(PROJECT_CACHE_META_STORE);
      metaStore.put(state, PROJECT_CACHE_META_KEY);
      await awaitIdbTransaction(tx);
    },
    async getFileText(path: string): Promise<string | null> {
      const db = await getDb();
      const tx = db.transaction(PROJECT_CACHE_FILES_STORE, 'readonly');
      const filesStore = tx.objectStore(PROJECT_CACHE_FILES_STORE);
      const record = await runIdbRequest<CachedProjectFileRecord | undefined>(
        filesStore.get(path),
      );
      return record ? record.text : null;
    },
    async putFileRecord(record: CachedProjectFileRecord): Promise<void> {
      const db = await getDb();
      const tx = db.transaction(PROJECT_CACHE_FILES_STORE, 'readwrite');
      const filesStore = tx.objectStore(PROJECT_CACHE_FILES_STORE);
      filesStore.put({
        path: record.path,
        text: record.text,
        size: record.size,
      });
      await awaitIdbTransaction(tx);
      if (cachedFileSizesByPath !== null) {
        cachedFileSizesByPath.set(record.path, record.size);
      }
    },
    async listFileRecordsMeta(): Promise<readonly CachedProjectFileSummary[]> {
      if (cachedFileSizesByPath !== null) {
        return Array.from(cachedFileSizesByPath.entries()).map(([path, size]) => ({
          path,
          size,
        }));
      }
      const db = await getDb();
      const tx = db.transaction(PROJECT_CACHE_FILES_STORE, 'readonly');
      const filesStore = tx.objectStore(PROJECT_CACHE_FILES_STORE);
      const records = await runIdbRequest<CachedProjectFileRecord[]>(filesStore.getAll());
      const nextSizes = new Map<string, number>();
      const summaries: CachedProjectFileSummary[] = [];
      for (const entry of records) {
        const size = typeof entry.size === 'number' && entry.size > 0 ? entry.size : 0;
        nextSizes.set(entry.path, size);
        summaries.push({ path: entry.path, size });
      }
      cachedFileSizesByPath = nextSizes;
      return summaries;
    },
    async clear(): Promise<void> {
      const db = await getDb();
      const storeNames: string[] = [];
      for (const name of [
        PROJECT_CACHE_META_STORE,
        PROJECT_CACHE_FILES_STORE,
        PROJECT_CACHE_HANDLES_STORE,
        PROJECT_CACHE_ELECTRONIC_STORE,
      ]) {
        if (db.objectStoreNames.contains(name)) {
          storeNames.push(name);
        }
      }
      if (storeNames.length === 0) return;
      const tx = db.transaction(storeNames, 'readwrite');
      for (const name of storeNames) {
        tx.objectStore(name).clear();
      }
      await awaitIdbTransaction(tx);
      cachedFileSizesByPath = new Map();
    },
    async loadHandle(): Promise<PersistedProjectHandleRecord | null> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_HANDLES_STORE)) return null;
      const tx = db.transaction(PROJECT_CACHE_HANDLES_STORE, 'readonly');
      const store = tx.objectStore(PROJECT_CACHE_HANDLES_STORE);
      const raw = await runIdbRequest<PersistedProjectHandleRecord | undefined>(
        store.get(PROJECT_CACHE_HANDLE_KEY),
      );
      return raw ?? null;
    },
    async saveHandle(record: PersistedProjectHandleRecord): Promise<void> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_HANDLES_STORE)) return;
      const tx = db.transaction(PROJECT_CACHE_HANDLES_STORE, 'readwrite');
      tx.objectStore(PROJECT_CACHE_HANDLES_STORE).put(record, PROJECT_CACHE_HANDLE_KEY);
      await awaitIdbTransaction(tx);
    },
    async clearHandle(): Promise<void> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_HANDLES_STORE)) return;
      const tx = db.transaction(PROJECT_CACHE_HANDLES_STORE, 'readwrite');
      tx.objectStore(PROJECT_CACHE_HANDLES_STORE).clear();
      await awaitIdbTransaction(tx);
    },
    async getElectronicCache(key: string): Promise<ElectronicCacheRecord | null> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_ELECTRONIC_STORE)) return null;
      const tx = db.transaction(PROJECT_CACHE_ELECTRONIC_STORE, 'readonly');
      const store = tx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE);
      const record = await runIdbRequest<ElectronicCacheRecord | undefined>(store.get(key));
      return record ?? null;
    },
    async putElectronicCache(record: ElectronicCacheRecord): Promise<void> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_ELECTRONIC_STORE)) return;
      const tx = db.transaction(PROJECT_CACHE_ELECTRONIC_STORE, 'readwrite');
      tx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE).put(record);
      await awaitIdbTransaction(tx);
    },
    async deleteElectronicCache(key: string): Promise<void> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_ELECTRONIC_STORE)) return;
      const tx = db.transaction(PROJECT_CACHE_ELECTRONIC_STORE, 'readwrite');
      tx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE).delete(key);
      await awaitIdbTransaction(tx);
    },
    async listElectronicCacheMeta(): Promise<readonly ElectronicCacheEntrySummary[]> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_ELECTRONIC_STORE)) return [];
      const tx = db.transaction(PROJECT_CACHE_ELECTRONIC_STORE, 'readonly');
      const store = tx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE);
      const records = await runIdbRequest<ElectronicCacheRecord[]>(store.getAll());
      return records.map((entry) => ({
        key: entry.key,
        approxBytes: entry.approxBytes,
        lastAccessedAt: entry.lastAccessedAt,
        savedAt: entry.savedAt,
        ...(entry.sourcePaths ? { sourcePaths: entry.sourcePaths } : {}),
      }));
    },
    async clearElectronicCache(): Promise<void> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_ELECTRONIC_STORE)) return;
      const tx = db.transaction(PROJECT_CACHE_ELECTRONIC_STORE, 'readwrite');
      tx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE).clear();
      await awaitIdbTransaction(tx);
    },
  };
}

const defaultMemoryFallback = createMemoryProjectStorage();
let defaultIndexedDbBackend: ProjectStorageBackend | null | undefined;

export function resolvePrimaryBackend(
  options?: ProjectStorageOptions,
): ProjectStorageBackend | null {
  if (options?.backend) return options.backend;
  if (defaultIndexedDbBackend === undefined) {
    defaultIndexedDbBackend = createIndexedDbProjectStorage();
  }
  return defaultIndexedDbBackend;
}

export function resolveFallbackBackend(
  options?: ProjectStorageOptions,
): ProjectStorageBackend {
  return options?.fallbackBackend ?? defaultMemoryFallback;
}
