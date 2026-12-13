/**
 * IndexedDB v3 connection lifecycle, schema upgrade with atomic v2 -> v3 migration,
 * transaction wrappers, connection self-healing (`onversionchange` / `onclose`),
 * and default primary / fallback backend resolution for CellStudio project storage.
 */
import type { PersistedProjectHandleRecord } from '../../platform/handleTypes';
import type { ProjectRegistryEntry } from '../types';
import {
  buildNamespacedFileKey,
  countProjectIndexMetrics,
  deriveProjectSourceKind,
  inferFileCacheTier,
  normalizeCachePath,
  parseNamespacedFileKey,
} from './cachePolicy';
import { createMemoryProjectStorage } from './memoryBackend';
import {
  PROJECT_CACHE_ACTIVE_PROJECT_KEY,
  PROJECT_CACHE_DB_NAME,
  PROJECT_CACHE_DB_VERSION,
  PROJECT_CACHE_ELECTRONIC_STORE,
  PROJECT_CACHE_FILES_STORE,
  PROJECT_CACHE_HANDLES_STORE,
  PROJECT_CACHE_HANDLE_KEY,
  PROJECT_CACHE_META_KEY,
  PROJECT_CACHE_META_STORE,
  PROJECT_CACHE_PROJECTS_STORE,
  type CachedProjectFileRecord,
  type CachedProjectFileSummary,
  type ElectronicCacheEntrySummary,
  type ElectronicCacheRecord,
  type MultiProjectFileSummary,
  type PersistedProjectState,
  type ProjectStorageBackend,
  type ProjectStorageOptions,
} from './storageTypes';

interface ActiveProjectPointerRecord {
  readonly projectId: string | null;
}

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

function migrateLegacyV2ToV3(tx: IDBTransaction, db: IDBDatabase): void {
  if (
    !db.objectStoreNames.contains(PROJECT_CACHE_META_STORE) ||
    !db.objectStoreNames.contains(PROJECT_CACHE_PROJECTS_STORE)
  ) {
    return;
  }

  const metaStore = tx.objectStore(PROJECT_CACHE_META_STORE);
  const projectsStore = tx.objectStore(PROJECT_CACHE_PROJECTS_STORE);
  const hasFilesStore = db.objectStoreNames.contains(PROJECT_CACHE_FILES_STORE);
  const hasHandlesStore = db.objectStoreNames.contains(PROJECT_CACHE_HANDLES_STORE);
  const hasElectronicStore = db.objectStoreNames.contains(PROJECT_CACHE_ELECTRONIC_STORE);

  const metaReq = metaStore.get(PROJECT_CACHE_META_KEY);
  metaReq.onsuccess = () => {
    const legacyMeta = metaReq.result as PersistedProjectState | undefined;
    if (!legacyMeta || !legacyMeta.index || !legacyMeta.index.id) {
      return;
    }

    const legacyId = legacyMeta.index.id;
    metaStore.put(legacyMeta, legacyId);
    metaStore.put(
      { projectId: legacyId } satisfies ActiveProjectPointerRecord,
      PROJECT_CACHE_ACTIVE_PROJECT_KEY,
    );
    metaStore.delete(PROJECT_CACHE_META_KEY);

    let cachedFileBytes = 0;
    let cachedElectronicBytes = 0;
    let hasPersistedHandle = false;
    let migratedHandleKind: 'directory' | 'zip' | 'zip-file' | null = null;
    let migratedRootPathLabel = legacyMeta.index.name;

    let pendingTasks = 1;
    const finishTask = () => {
      pendingTasks -= 1;
      if (pendingTasks > 0) return;

      const { fileCount, nodeCount } = countProjectIndexMetrics(legacyMeta.index);
      const importedAt =
        typeof legacyMeta.index.importedAt === 'number' && legacyMeta.index.importedAt > 0
          ? legacyMeta.index.importedAt
          : Date.now();
      const entry: ProjectRegistryEntry = {
        projectId: legacyId,
        name: legacyMeta.index.name,
        sourceKind: deriveProjectSourceKind(legacyMeta.index.sourceType, migratedHandleKind),
        createdAt: importedAt,
        lastOpenedAt: importedAt,
        fileCount,
        nodeCount,
        cachedFileBytes,
        cachedElectronicBytes,
        hasPersistedHandle,
        rootPathLabel: migratedRootPathLabel || legacyMeta.index.name,
      };
      projectsStore.put(entry);
    };

    if (hasFilesStore) {
      const filesStore = tx.objectStore(PROJECT_CACHE_FILES_STORE);
      if (typeof filesStore.getAll === 'function') {
        pendingTasks += 1;
        const filesReq = filesStore.getAll();
        filesReq.onsuccess = () => {
          const rawFiles = (filesReq.result as CachedProjectFileRecord[] | undefined) ?? [];
          for (const rec of rawFiles) {
            const size = typeof rec.size === 'number' && rec.size > 0 ? rec.size : 0;
            cachedFileBytes += size;
            const parsed = parseNamespacedFileKey(rec.path, legacyId);
            const targetKey = buildNamespacedFileKey(legacyId, parsed.relativePath);
            if (rec.path !== targetKey || rec.projectId !== legacyId) {
              if (rec.path !== targetKey) {
                filesStore.delete(rec.path);
              }
              filesStore.put({
                path: targetKey,
                text: rec.text,
                size,
                projectId: legacyId,
                relativePath: parsed.relativePath,
                tier: rec.tier ?? inferFileCacheTier(parsed.relativePath),
              } satisfies CachedProjectFileRecord);
            }
          }
          finishTask();
        };
        filesReq.onerror = () => finishTask();
      }
    }

    if (hasHandlesStore) {
      const handlesStore = tx.objectStore(PROJECT_CACHE_HANDLES_STORE);
      pendingTasks += 1;
      const handleReq = handlesStore.get(PROJECT_CACHE_HANDLE_KEY);
      handleReq.onsuccess = () => {
        const legacyHandle = handleReq.result as PersistedProjectHandleRecord | undefined;
        if (legacyHandle) {
          hasPersistedHandle = true;
          migratedHandleKind = legacyHandle.kind;
          if (legacyHandle.name) {
            migratedRootPathLabel = legacyHandle.name;
          }
          handlesStore.put(
            {
              ...legacyHandle,
              key: legacyId,
              projectId: legacyId,
            } satisfies PersistedProjectHandleRecord,
            legacyId,
          );
          handlesStore.delete(PROJECT_CACHE_HANDLE_KEY);
        }
        finishTask();
      };
      handleReq.onerror = () => finishTask();
    }

    if (hasElectronicStore) {
      const electronicStore = tx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE);
      if (typeof electronicStore.getAll === 'function') {
        pendingTasks += 1;
        const elecReq = electronicStore.getAll();
        elecReq.onsuccess = () => {
          const rawElec = (elecReq.result as ElectronicCacheRecord[] | undefined) ?? [];
          for (const rec of rawElec) {
            const bytes = typeof rec.approxBytes === 'number' && rec.approxBytes > 0 ? rec.approxBytes : 0;
            cachedElectronicBytes += bytes;
            if (!rec.projectId) {
              electronicStore.put({
                ...rec,
                projectId: legacyId,
              } satisfies ElectronicCacheRecord);
            }
          }
          finishTask();
        };
        elecReq.onerror = () => finishTask();
      }
    }

    finishTask();
  };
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

    request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const db = request.result;
      // Preserve v1/v2 stores untouched while creating any missing v1/v2/v3 stores
      if (!db.objectStoreNames.contains(PROJECT_CACHE_PROJECTS_STORE)) {
        db.createObjectStore(PROJECT_CACHE_PROJECTS_STORE, { keyPath: 'projectId' });
      }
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

      const oldVersion = typeof event?.oldVersion === 'number' ? event.oldVersion : 0;
      const upgradeTx = request.transaction;
      if (oldVersion > 0 && oldVersion < 3 && upgradeTx) {
        migrateLegacyV2ToV3(upgradeTx, db);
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
 * Browser IndexedDB `ProjectStorageBackend` targeting `cellstudio-project-cache` (v3).
 * Backward-compatible with v1/v2 via atomic `onupgradeneeded` migration into multi-project
 * `projects`, `meta`, `files`, `handles`, and `electronic_cache` stores.
 * Automatically self-heals on `onversionchange` and unexpected `onclose` events.
 */
export function createIndexedDbProjectStorage(factory?: IDBFactory): ProjectStorageBackend | null {
  const idb = factory ?? getNativeIndexedDb();
  if (!idb) return null;

  let dbPromise: Promise<IDBDatabase> | null = null;
  // Per-project in-memory index of persisted file summaries to avoid repeated full-store scans
  let cachedFileMetaByProject = new Map<string, Map<string, MultiProjectFileSummary>>();
  let allFilesCacheHydrated = false;
  let cachedActiveProjectId: string | null | undefined = undefined;

  const resetInMemoryCaches = () => {
    cachedFileMetaByProject = new Map();
    allFilesCacheHydrated = false;
    cachedActiveProjectId = undefined;
  };

  const getDb = (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      const pending = openProjectCacheDb(idb)
        .then((db) => {
          const invalidateConnection = () => {
            if (dbPromise === pending) {
              dbPromise = null;
              resetInMemoryCaches();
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
            resetInMemoryCaches();
          }
          throw err;
        });
      dbPromise = pending;
    }
    return dbPromise;
  };

  const readActiveProjectId = async (db: IDBDatabase): Promise<string | null> => {
    if (cachedActiveProjectId !== undefined) {
      return cachedActiveProjectId;
    }
    const tx = db.transaction(PROJECT_CACHE_META_STORE, 'readonly');
    const store = tx.objectStore(PROJECT_CACHE_META_STORE);
    const raw = await runIdbRequest<ActiveProjectPointerRecord | string | undefined>(
      store.get(PROJECT_CACHE_ACTIVE_PROJECT_KEY),
    );
    let resolved: string | null = null;
    if (typeof raw === 'string') {
      resolved = raw || null;
    } else if (raw && typeof raw === 'object' && typeof raw.projectId === 'string') {
      resolved = raw.projectId || null;
    }
    cachedActiveProjectId = resolved;
    return resolved;
  };

  const hydrateAllFilesCache = async (db: IDBDatabase): Promise<void> => {
    const tx = db.transaction(PROJECT_CACHE_FILES_STORE, 'readonly');
    const filesStore = tx.objectStore(PROJECT_CACHE_FILES_STORE);
    const records = await runIdbRequest<CachedProjectFileRecord[]>(filesStore.getAll());
    const nextByProject = new Map<string, Map<string, MultiProjectFileSummary>>();
    for (const entry of records) {
      const parsed = parseNamespacedFileKey(entry.path);
      const pid = entry.projectId ?? parsed.projectId;
      const relativePath = entry.relativePath
        ? normalizeCachePath(entry.relativePath)
        : parsed.relativePath;
      const size = typeof entry.size === 'number' && entry.size > 0 ? entry.size : 0;
      const summary: MultiProjectFileSummary = {
        storageKey: entry.path,
        projectId: pid,
        relativePath,
        size,
        tier: entry.tier ?? inferFileCacheTier(relativePath),
      };
      let projectMap = nextByProject.get(pid);
      if (!projectMap) {
        projectMap = new Map();
        nextByProject.set(pid, projectMap);
      }
      projectMap.set(entry.path, summary);
    }
    cachedFileMetaByProject = nextByProject;
    allFilesCacheHydrated = true;
  };

  const toNormalizedFileRecord = (
    record: CachedProjectFileRecord,
    fallbackProjectId: string,
  ): CachedProjectFileRecord => {
    const parsed = parseNamespacedFileKey(record.path, fallbackProjectId);
    const pid = record.projectId || parsed.projectId || fallbackProjectId;
    const relativePath = record.relativePath
      ? normalizeCachePath(record.relativePath)
      : parsed.relativePath;
    const storageKey = pid ? buildNamespacedFileKey(pid, relativePath) : relativePath;
    return {
      path: storageKey,
      text: record.text,
      size: record.size,
      ...(pid ? { projectId: pid } : {}),
      relativePath,
      tier: record.tier ?? inferFileCacheTier(relativePath),
    };
  };

  return {
    mode: 'indexeddb',
    async loadMeta(projectId?: string): Promise<PersistedProjectState | null> {
      const db = await getDb();
      const targetPid = projectId ?? (await readActiveProjectId(db));
      const tx = db.transaction(PROJECT_CACHE_META_STORE, 'readonly');
      const store = tx.objectStore(PROJECT_CACHE_META_STORE);
      if (targetPid) {
        const raw = await runIdbRequest<PersistedProjectState | undefined>(store.get(targetPid));
        if (raw) return raw;
      }
      if (!projectId) {
        const legacy = await runIdbRequest<PersistedProjectState | undefined>(
          store.get(PROJECT_CACHE_META_KEY),
        );
        return legacy ?? null;
      }
      return null;
    },
    async saveProject(
      state: PersistedProjectState,
      files: readonly CachedProjectFileRecord[],
    ): Promise<void> {
      const db = await getDb();
      const pid = state.index.id;
      const normalizedRecords = files.map((file) => toNormalizedFileRecord(file, pid));
      const incomingKeys = new Set(normalizedRecords.map((rec) => rec.path));

      let staleKeysToDelete: string[] = [];
      const cachedProjectFiles = cachedFileMetaByProject.get(pid);
      if (cachedProjectFiles) {
        for (const existingKey of cachedProjectFiles.keys()) {
          if (!incomingKeys.has(existingKey)) {
            staleKeysToDelete.push(existingKey);
          }
        }
      } else {
        // Only scan files store when overwriting an already-persisted project after cold reopen
        const checkTx = db.transaction(PROJECT_CACHE_META_STORE, 'readonly');
        const existingMeta = await runIdbRequest<PersistedProjectState | undefined>(
          checkTx.objectStore(PROJECT_CACHE_META_STORE).get(pid),
        );
        if (existingMeta) {
          if (!allFilesCacheHydrated) {
            await hydrateAllFilesCache(db);
          }
          const hydratedProjectFiles = cachedFileMetaByProject.get(pid);
          if (hydratedProjectFiles) {
            for (const existingKey of hydratedProjectFiles.keys()) {
              if (!incomingKeys.has(existingKey)) {
                staleKeysToDelete.push(existingKey);
              }
            }
          }
        }
      }

      const tx = db.transaction(
        [PROJECT_CACHE_META_STORE, PROJECT_CACHE_FILES_STORE],
        'readwrite',
      );
      const metaStore = tx.objectStore(PROJECT_CACHE_META_STORE);
      const filesStore = tx.objectStore(PROJECT_CACHE_FILES_STORE);

      for (const staleKey of staleKeysToDelete) {
        filesStore.delete(staleKey);
      }
      for (const record of normalizedRecords) {
        filesStore.put(record);
      }
      metaStore.put(state, pid);
      metaStore.put(
        { projectId: pid } satisfies ActiveProjectPointerRecord,
        PROJECT_CACHE_ACTIVE_PROJECT_KEY,
      );
      await awaitIdbTransaction(tx);

      cachedActiveProjectId = pid;
      const nextProjectMap = new Map<string, MultiProjectFileSummary>();
      for (const record of normalizedRecords) {
        const relativePath = record.relativePath ?? parseNamespacedFileKey(record.path, pid).relativePath;
        nextProjectMap.set(record.path, {
          storageKey: record.path,
          projectId: pid,
          relativePath,
          size: record.size,
          tier: record.tier ?? inferFileCacheTier(relativePath),
        });
      }
      cachedFileMetaByProject.set(pid, nextProjectMap);
    },
    async updateMeta(state: PersistedProjectState, projectId?: string): Promise<void> {
      const db = await getDb();
      const pid = projectId ?? state.index.id;
      const tx = db.transaction(PROJECT_CACHE_META_STORE, 'readwrite');
      tx.objectStore(PROJECT_CACHE_META_STORE).put(state, pid);
      await awaitIdbTransaction(tx);
    },
    async getFileText(path: string, projectId?: string): Promise<string | null> {
      const db = await getDb();
      const normalized = normalizeCachePath(path);
      const targetPid = projectId ?? (await readActiveProjectId(db));
      const tx = db.transaction(PROJECT_CACHE_FILES_STORE, 'readonly');
      const filesStore = tx.objectStore(PROJECT_CACHE_FILES_STORE);
      if (targetPid) {
        const scoped = await runIdbRequest<CachedProjectFileRecord | undefined>(
          filesStore.get(buildNamespacedFileKey(targetPid, normalized)),
        );
        if (scoped) return scoped.text;
      }
      if (!projectId) {
        const legacy = await runIdbRequest<CachedProjectFileRecord | undefined>(
          filesStore.get(normalized),
        );
        if (legacy) return legacy.text;
      }
      return null;
    },
    async putFileRecord(record: CachedProjectFileRecord, projectId?: string): Promise<void> {
      const db = await getDb();
      const targetPid = projectId ?? record.projectId ?? (await readActiveProjectId(db)) ?? '';
      const normalized = toNormalizedFileRecord(record, targetPid);
      const tx = db.transaction(PROJECT_CACHE_FILES_STORE, 'readwrite');
      tx.objectStore(PROJECT_CACHE_FILES_STORE).put(normalized);
      await awaitIdbTransaction(tx);

      if (allFilesCacheHydrated || cachedFileMetaByProject.has(targetPid)) {
        let projectMap = cachedFileMetaByProject.get(targetPid);
        if (!projectMap) {
          projectMap = new Map();
          cachedFileMetaByProject.set(targetPid, projectMap);
        }
        const relativePath =
          normalized.relativePath ?? parseNamespacedFileKey(normalized.path, targetPid).relativePath;
        projectMap.set(normalized.path, {
          storageKey: normalized.path,
          projectId: targetPid,
          relativePath,
          size: normalized.size,
          tier: normalized.tier ?? inferFileCacheTier(relativePath),
        });
      }
    },
    async deleteFileRecord(storageKey: string): Promise<void> {
      const db = await getDb();
      const tx = db.transaction(PROJECT_CACHE_FILES_STORE, 'readwrite');
      tx.objectStore(PROJECT_CACHE_FILES_STORE).delete(storageKey);
      await awaitIdbTransaction(tx);

      const parsed = parseNamespacedFileKey(storageKey);
      const projectMap = cachedFileMetaByProject.get(parsed.projectId);
      if (projectMap) {
        projectMap.delete(storageKey);
      }
    },
    async listFileRecordsMeta(projectId?: string): Promise<readonly CachedProjectFileSummary[]> {
      const db = await getDb();
      const targetPid = projectId ?? (await readActiveProjectId(db));
      if (targetPid && cachedFileMetaByProject.has(targetPid)) {
        return Array.from(cachedFileMetaByProject.get(targetPid)!.values()).map((entry) => ({
          path: entry.relativePath,
          size: entry.size,
        }));
      }
      if (!allFilesCacheHydrated) {
        await hydrateAllFilesCache(db);
      }
      if (targetPid) {
        const projectMap = cachedFileMetaByProject.get(targetPid);
        if (!projectMap) return [];
        return Array.from(projectMap.values()).map((entry) => ({
          path: entry.relativePath,
          size: entry.size,
        }));
      }
      const summaries: CachedProjectFileSummary[] = [];
      for (const projectMap of cachedFileMetaByProject.values()) {
        for (const entry of projectMap.values()) {
          summaries.push({ path: entry.relativePath, size: entry.size });
        }
      }
      return summaries;
    },
    async listAllFileRecordsMeta(): Promise<readonly MultiProjectFileSummary[]> {
      const db = await getDb();
      if (!allFilesCacheHydrated) {
        await hydrateAllFilesCache(db);
      }
      const all: MultiProjectFileSummary[] = [];
      for (const projectMap of cachedFileMetaByProject.values()) {
        for (const entry of projectMap.values()) {
          all.push(entry);
        }
      }
      return all;
    },
    async clearProjectFiles(projectId: string): Promise<void> {
      const db = await getDb();
      if (!allFilesCacheHydrated && !cachedFileMetaByProject.has(projectId)) {
        await hydrateAllFilesCache(db);
      }
      const projectMap = cachedFileMetaByProject.get(projectId);
      if (!projectMap || projectMap.size === 0) return;

      const keys = Array.from(projectMap.keys());
      const tx = db.transaction(PROJECT_CACHE_FILES_STORE, 'readwrite');
      const filesStore = tx.objectStore(PROJECT_CACHE_FILES_STORE);
      for (const key of keys) {
        filesStore.delete(key);
      }
      await awaitIdbTransaction(tx);
      cachedFileMetaByProject.set(projectId, new Map());
    },
    async clear(): Promise<void> {
      const db = await getDb();
      const storeNames: string[] = [];
      for (const name of [
        PROJECT_CACHE_PROJECTS_STORE,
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
      cachedFileMetaByProject = new Map();
      allFilesCacheHydrated = true;
      cachedActiveProjectId = null;
    },
    async loadHandle(projectId?: string): Promise<PersistedProjectHandleRecord | null> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_HANDLES_STORE)) return null;
      const targetPid = projectId ?? (await readActiveProjectId(db));
      const tx = db.transaction(PROJECT_CACHE_HANDLES_STORE, 'readonly');
      const store = tx.objectStore(PROJECT_CACHE_HANDLES_STORE);
      if (targetPid) {
        const scoped = await runIdbRequest<PersistedProjectHandleRecord | undefined>(
          store.get(targetPid),
        );
        if (scoped) return scoped;
      }
      if (!projectId) {
        const legacy = await runIdbRequest<PersistedProjectHandleRecord | undefined>(
          store.get(PROJECT_CACHE_HANDLE_KEY),
        );
        return legacy ?? null;
      }
      return null;
    },
    async listHandles(): Promise<readonly PersistedProjectHandleRecord[]> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_HANDLES_STORE)) return [];
      const tx = db.transaction(PROJECT_CACHE_HANDLES_STORE, 'readonly');
      const store = tx.objectStore(PROJECT_CACHE_HANDLES_STORE);
      if (typeof store.getAll !== 'function') return [];
      return runIdbRequest<PersistedProjectHandleRecord[]>(store.getAll());
    },
    async saveHandle(record: PersistedProjectHandleRecord, projectId?: string): Promise<void> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_HANDLES_STORE)) return;
      const activePid = await readActiveProjectId(db);
      const resolvedKey =
        projectId ??
        record.projectId ??
        (record.key && record.key !== PROJECT_CACHE_HANDLE_KEY ? record.key : activePid) ??
        PROJECT_CACHE_HANDLE_KEY;
      const storedRecord: PersistedProjectHandleRecord = {
        ...record,
        key: resolvedKey,
        ...(resolvedKey !== PROJECT_CACHE_HANDLE_KEY ? { projectId: resolvedKey } : {}),
      };
      const tx = db.transaction(PROJECT_CACHE_HANDLES_STORE, 'readwrite');
      const store = tx.objectStore(PROJECT_CACHE_HANDLES_STORE);
      store.put(storedRecord, resolvedKey);
      if (resolvedKey !== PROJECT_CACHE_HANDLE_KEY) {
        store.delete(PROJECT_CACHE_HANDLE_KEY);
      }
      await awaitIdbTransaction(tx);
    },
    async clearHandle(projectId?: string): Promise<void> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_HANDLES_STORE)) return;
      const activePid = projectId ?? (await readActiveProjectId(db));
      const tx = db.transaction(PROJECT_CACHE_HANDLES_STORE, 'readwrite');
      const store = tx.objectStore(PROJECT_CACHE_HANDLES_STORE);
      if (activePid) {
        store.delete(activePid);
      }
      if (!projectId) {
        store.delete(PROJECT_CACHE_HANDLE_KEY);
      }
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
    async listElectronicCacheMeta(
      projectId?: string,
    ): Promise<readonly ElectronicCacheEntrySummary[]> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_ELECTRONIC_STORE)) return [];
      const tx = db.transaction(PROJECT_CACHE_ELECTRONIC_STORE, 'readonly');
      const store = tx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE);
      const records = await runIdbRequest<ElectronicCacheRecord[]>(store.getAll());
      const results: ElectronicCacheEntrySummary[] = [];
      for (const entry of records) {
        if (projectId && entry.projectId !== projectId) continue;
        results.push({
          key: entry.key,
          ...(entry.projectId ? { projectId: entry.projectId } : {}),
          approxBytes: entry.approxBytes,
          lastAccessedAt: entry.lastAccessedAt,
          savedAt: entry.savedAt,
          ...(entry.sourcePaths ? { sourcePaths: entry.sourcePaths } : {}),
        });
      }
      return results;
    },
    async clearElectronicCache(projectId?: string): Promise<void> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_ELECTRONIC_STORE)) return;
      if (!projectId) {
        const tx = db.transaction(PROJECT_CACHE_ELECTRONIC_STORE, 'readwrite');
        tx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE).clear();
        await awaitIdbTransaction(tx);
        return;
      }
      const readTx = db.transaction(PROJECT_CACHE_ELECTRONIC_STORE, 'readonly');
      const records = await runIdbRequest<ElectronicCacheRecord[]>(
        readTx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE).getAll(),
      );
      const keysToDelete = records
        .filter((rec) => rec.projectId === projectId || rec.projectId === undefined)
        .map((rec) => rec.key);
      if (keysToDelete.length === 0) return;
      const writeTx = db.transaction(PROJECT_CACHE_ELECTRONIC_STORE, 'readwrite');
      const store = writeTx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE);
      for (const key of keysToDelete) {
        store.delete(key);
      }
      await awaitIdbTransaction(writeTx);
    },
    async getActiveProjectId(): Promise<string | null> {
      const db = await getDb();
      return readActiveProjectId(db);
    },
    async setActiveProjectId(projectId: string | null): Promise<void> {
      const db = await getDb();
      const tx = db.transaction(PROJECT_CACHE_META_STORE, 'readwrite');
      tx.objectStore(PROJECT_CACHE_META_STORE).put(
        { projectId } satisfies ActiveProjectPointerRecord,
        PROJECT_CACHE_ACTIVE_PROJECT_KEY,
      );
      await awaitIdbTransaction(tx);
      cachedActiveProjectId = projectId;
    },
    async listProjects(): Promise<readonly ProjectRegistryEntry[]> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_PROJECTS_STORE)) return [];
      const tx = db.transaction(PROJECT_CACHE_PROJECTS_STORE, 'readonly');
      const store = tx.objectStore(PROJECT_CACHE_PROJECTS_STORE);
      const entries = await runIdbRequest<ProjectRegistryEntry[]>(store.getAll());
      return entries.slice().sort((a, b) => {
        if (b.lastOpenedAt !== a.lastOpenedAt) return b.lastOpenedAt - a.lastOpenedAt;
        if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
        return a.projectId.localeCompare(b.projectId);
      });
    },
    async getProjectRegistryEntry(projectId: string): Promise<ProjectRegistryEntry | null> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_PROJECTS_STORE)) return null;
      const tx = db.transaction(PROJECT_CACHE_PROJECTS_STORE, 'readonly');
      const entry = await runIdbRequest<ProjectRegistryEntry | undefined>(
        tx.objectStore(PROJECT_CACHE_PROJECTS_STORE).get(projectId),
      );
      return entry ?? null;
    },
    async putProjectRegistryEntry(entry: ProjectRegistryEntry): Promise<void> {
      const db = await getDb();
      if (!db.objectStoreNames.contains(PROJECT_CACHE_PROJECTS_STORE)) return;
      const tx = db.transaction(PROJECT_CACHE_PROJECTS_STORE, 'readwrite');
      tx.objectStore(PROJECT_CACHE_PROJECTS_STORE).put(entry);
      await awaitIdbTransaction(tx);
    },
    async deleteProjectData(projectId: string): Promise<void> {
      const db = await getDb();
      if (!allFilesCacheHydrated && !cachedFileMetaByProject.has(projectId)) {
        await hydrateAllFilesCache(db);
      }
      const fileKeysToDelete = Array.from(cachedFileMetaByProject.get(projectId)?.keys() ?? []);

      let electronicKeysToDelete: string[] = [];
      if (db.objectStoreNames.contains(PROJECT_CACHE_ELECTRONIC_STORE)) {
        const readTx = db.transaction(PROJECT_CACHE_ELECTRONIC_STORE, 'readonly');
        const records = await runIdbRequest<ElectronicCacheRecord[]>(
          readTx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE).getAll(),
        );
        electronicKeysToDelete = records
          .filter((rec) => rec.projectId === projectId)
          .map((rec) => rec.key);
      }

      const storeNames: string[] = [];
      for (const name of [
        PROJECT_CACHE_PROJECTS_STORE,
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

      const activeBefore = await readActiveProjectId(db);
      const tx = db.transaction(storeNames, 'readwrite');
      if (db.objectStoreNames.contains(PROJECT_CACHE_PROJECTS_STORE)) {
        tx.objectStore(PROJECT_CACHE_PROJECTS_STORE).delete(projectId);
      }
      if (db.objectStoreNames.contains(PROJECT_CACHE_META_STORE)) {
        const metaStore = tx.objectStore(PROJECT_CACHE_META_STORE);
        metaStore.delete(projectId);
        if (activeBefore === projectId) {
          metaStore.put(
            { projectId: null } satisfies ActiveProjectPointerRecord,
            PROJECT_CACHE_ACTIVE_PROJECT_KEY,
          );
        }
      }
      if (db.objectStoreNames.contains(PROJECT_CACHE_FILES_STORE)) {
        const filesStore = tx.objectStore(PROJECT_CACHE_FILES_STORE);
        for (const key of fileKeysToDelete) {
          filesStore.delete(key);
        }
      }
      if (db.objectStoreNames.contains(PROJECT_CACHE_HANDLES_STORE)) {
        tx.objectStore(PROJECT_CACHE_HANDLES_STORE).delete(projectId);
      }
      if (db.objectStoreNames.contains(PROJECT_CACHE_ELECTRONIC_STORE)) {
        const elecStore = tx.objectStore(PROJECT_CACHE_ELECTRONIC_STORE);
        for (const key of electronicKeysToDelete) {
          elecStore.delete(key);
        }
      }
      await awaitIdbTransaction(tx);

      cachedFileMetaByProject.delete(projectId);
      if (activeBefore === projectId) {
        cachedActiveProjectId = null;
      }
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

