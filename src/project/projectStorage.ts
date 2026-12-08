/**
 * Lightweight browser IndexedDB persistence layer for CellStudio M9.7 projects.
 *
 * Stores project tree metadata (including electronic/energy file role indices for
 * future M10+ features) in the `meta` object store, and caches only lightweight
 * structure files (`role === 'structure'`, `0 < size <= 2 MB`, up to `50 MB` total,
 * primary structures prioritized first) in the `files` object store.
 *
 * Gracefully degrades to an in-memory `Map<string, string>` store whenever IndexedDB
 * is unavailable (e.g. private browsing) or throws `QuotaExceededError`, never
 * throwing uncaught exceptions.
 */
import {
  decodeElectronicCachePayload,
  encodeElectronicCachePayload,
  estimateElectronicCacheBytes,
  type DecodedElectronicCachePayload,
  type ElectronicCacheInput,
  type SerializedElectronicCachePayload,
} from './electronicCacheCodec';
import type { PersistedProjectHandleRecord } from './handleStorage';
import { collectCalculationNodes } from './projectScanner';
import type {
  ElectronicGroupOverride,
  ProjectFileEntry,
  ProjectIndex,
  ProjectTreeNode,
} from './types';

export const PROJECT_CACHE_DB_NAME = 'cellstudio-project-cache';
export const PROJECT_CACHE_DB_VERSION = 2;
export const PROJECT_CACHE_META_STORE = 'meta';
export const PROJECT_CACHE_FILES_STORE = 'files';
export const PROJECT_CACHE_HANDLES_STORE = 'handles';
export const PROJECT_CACHE_ELECTRONIC_STORE = 'electronic_cache';
export const PROJECT_CACHE_META_KEY = 'active';
export const PROJECT_CACHE_HANDLE_KEY = 'active';

/** Maximum cached size for a single structure file (2 MB). */
export const MAX_CACHED_FILE_BYTES = 2 * 1024 * 1024;

/** Maximum cached size for a single lightweight electronic file (KPOINTS / EIGENVAL / DOSCAR, 4 MB). */
export const MAX_CACHED_ELECTRONIC_FILE_BYTES = 4 * 1024 * 1024;

/** Maximum cumulative cached bytes per project in the `files` store (50 MB). */
export const MAX_PROJECT_CACHE_BYTES = 50 * 1024 * 1024;

/** Maximum size for a single parsed binary electronic cache entry (30 MB). */
export const MAX_ELECTRONIC_CACHE_ENTRY_BYTES = 30 * 1024 * 1024;

/** Maximum cumulative budget for the `electronic_cache` store (80 MB). */
export const MAX_ELECTRONIC_CACHE_TOTAL_BYTES = 80 * 1024 * 1024;

/** Maximum fraction of remaining browser storage quota allowed for `electronic_cache` (25%). */
export const MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO = 0.25;

const CACHEABLE_LIGHT_ELECTRONIC_NAMES = new Set(['kpoints', 'eigenval', 'doscar']);

/**
 * Returns `true` only for lightweight electronic text files allowed in IndexedDB
 * (`KPOINTS`, `EIGENVAL`, `DOSCAR`). Strictly excludes `PROCAR` and `OUTCAR`.
 */
export function isCacheableElectronicFileName(fileName: string): boolean {
  return CACHEABLE_LIGHT_ELECTRONIC_NAMES.has(fileName.trim().toLowerCase());
}

export type ProjectStorageMode = 'indexeddb' | 'memory';

export type ProjectCacheMode = 'full' | 'handle-light' | 'handle-lazy';

export type ProjectCacheWarningCode =
  | 'idb-unavailable'
  | 'quota-exceeded'
  | 'size-limit-skipped'
  | 'budget-limit-reached'
  | 'handle-uncloneable';

export interface PersistedProjectState {
  readonly index: ProjectIndex;
  readonly referenceNodeId: string | null;
  readonly expandedNodeIds: readonly string[];
  readonly activeNodeId: string | null;
  readonly groupOverrides?: Readonly<Record<string, ElectronicGroupOverride>>;
}

export interface PersistedProjectUiPatch {
  readonly index?: ProjectIndex;
  readonly referenceNodeId?: string | null;
  readonly expandedNodeIds?: readonly string[];
  readonly activeNodeId?: string | null;
  readonly groupOverrides?: Readonly<Record<string, ElectronicGroupOverride>>;
}

export interface CachedProjectFileRecord {
  readonly path: string;
  readonly text: string;
  readonly size: number;
}

export interface CachedProjectFileSummary {
  readonly path: string;
  readonly size: number;
}

export interface ElectronicCacheRecord {
  readonly key: string;
  readonly payload: SerializedElectronicCachePayload;
  readonly approxBytes: number;
  readonly lastAccessedAt: number;
  readonly savedAt: number;
  /** Optional relative source file paths used to produce this entry for targeted sync-diff invalidation. */
  readonly sourcePaths?: readonly string[];
}

export interface ElectronicCacheEntrySummary {
  readonly key: string;
  readonly approxBytes: number;
  readonly lastAccessedAt: number;
  readonly savedAt: number;
  readonly sourcePaths?: readonly string[];
}

export interface StorageEstimateLike {
  readonly usage?: number;
  readonly quota?: number;
}

export type CachePlanTier = 'primary-structure' | 'secondary-structure' | 'electronic';

export interface StructureCachePlanItem {
  readonly nodeId: string;
  readonly entry: ProjectFileEntry;
  readonly isPrimary: boolean;
  readonly tier: CachePlanTier;
}

export interface StructureCachePlan {
  readonly selected: readonly StructureCachePlanItem[];
  readonly selectedPaths: ReadonlySet<string>;
  readonly plannedBytes: number;
  readonly skippedOversizeCount: number;
  readonly skippedBudgetCount: number;
}

export interface ProjectStorageBackend {
  readonly mode: ProjectStorageMode;
  loadMeta(): Promise<PersistedProjectState | null>;
  saveProject(
    state: PersistedProjectState,
    files: readonly CachedProjectFileRecord[],
  ): Promise<void>;
  updateMeta(state: PersistedProjectState): Promise<void>;
  getFileText(path: string): Promise<string | null>;
  putFileRecord?(record: CachedProjectFileRecord): Promise<void>;
  listFileRecordsMeta?(): Promise<readonly CachedProjectFileSummary[]>;
  clear(): Promise<void>;
  loadHandle?(): Promise<PersistedProjectHandleRecord | null>;
  saveHandle?(record: PersistedProjectHandleRecord): Promise<void>;
  clearHandle?(): Promise<void>;
  getElectronicCache?(key: string): Promise<ElectronicCacheRecord | null>;
  putElectronicCache?(record: ElectronicCacheRecord): Promise<void>;
  deleteElectronicCache?(key: string): Promise<void>;
  listElectronicCacheMeta?(): Promise<readonly ElectronicCacheEntrySummary[]>;
  clearElectronicCache?(): Promise<void>;
}

export interface ProjectStorageLimits {
  readonly maxFileBytes?: number;
  readonly maxElectronicFileBytes?: number;
  readonly maxTotalBytes?: number;
  /**
   * `'full'` (default) caches structures plus lightweight electronic text files.
   * `'handle-light'` caches only necessary structure files and skips Tier 3 electronic text files.
   * `'handle-lazy'` skips all upfront pre-extraction on handle import (relying on on-demand
   * handle reads and background single-file read-through caching).
   */
  readonly cacheMode?: ProjectCacheMode;
}

export interface ProjectStorageOptions extends ProjectStorageLimits {
  readonly backend?: ProjectStorageBackend;
  readonly fallbackBackend?: ProjectStorageBackend;
  /** Preserve active persisted handle during same-project handle refreshes. Default: `false`. */
  readonly preserveHandle?: boolean;
  /** Preserve existing `electronic_cache` entries during same-project refreshes. Default: `false`. */
  readonly preserveElectronicCache?: boolean;
}

export interface ElectronicCacheOptions extends ProjectStorageOptions {
  readonly maxEntryBytes?: number;
  readonly maxTotalElectronicBytes?: number;
  readonly freeSpaceRatio?: number;
  readonly estimateStorage?: () => Promise<StorageEstimateLike | null | undefined>;
  readonly now?: () => number;
  /** Optional relative source paths associated with the cached electronic bundle for sync-diff invalidation. */
  readonly sourcePaths?: readonly string[];
}

export interface SaveElectronicCacheResult {
  readonly saved: boolean;
  readonly approxBytes: number;
  readonly evictedKeys: readonly string[];
  readonly effectiveBudgetBytes: number;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface LoadElectronicCacheResult {
  readonly data: DecodedElectronicCachePayload | null;
  readonly approxBytes: number;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface SavePersistedHandleResult {
  readonly saved: boolean;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface LoadPersistedHandleResult {
  readonly record: PersistedProjectHandleRecord | null;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface LoadPersistedProjectResult {
  readonly state: PersistedProjectState | null;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface SavePersistedProjectResult {
  readonly persisted: boolean;
  readonly storageMode: ProjectStorageMode;
  readonly cachedFileCount: number;
  readonly skippedOversizeCount: number;
  readonly skippedBudgetCount: number;
  readonly totalCachedBytes: number;
  readonly warnings: readonly ProjectCacheWarningCode[];
  readonly state: PersistedProjectState;
}

export interface UpdatePersistedProjectUiResult {
  readonly updated: boolean;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface CacheSingleProjectFileResult {
  readonly cached: boolean;
  readonly size: number;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

const utf8Encoder = new TextEncoder();

function measureUtf8Bytes(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { name?: unknown; code?: unknown };
  return (
    record.name === 'QuotaExceededError' ||
    record.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    record.code === 22 ||
    record.code === 1014
  );
}

export function isDataCloneError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { name?: unknown; code?: unknown };
  return record.name === 'DataCloneError' || record.code === 25;
}

/**
 * Plan which project files should be cached in IndexedDB, enforcing:
 * 1. Tier 1: Primary representative structures (`0 < size <= maxFileBytes`, default 2 MB).
 * 2. Tier 2: Secondary structure files (`0 < size <= maxFileBytes`, default 2 MB).
 * 3. Tier 3 (`cacheMode === 'full'` only): Lightweight electronic text files (`KPOINTS`,
 *    `EIGENVAL`, `DOSCAR` with `0 < size <= maxElectronicFileBytes`, default 4 MB).
 *    In `'handle-light'` mode, Tier 3 electronic text files are skipped completely.
 * 4. Strictly excludes `PROCAR`, `OUTCAR`, `INCAR`, `POTCAR`, and all other large files.
 * 5. Total cumulative bytes capped at `maxTotalBytes` (default 50 MB).
 */
export function planStructureCacheSelection(
  index: ProjectIndex,
  limits?: ProjectStorageLimits,
): StructureCachePlan {
  const maxFileBytes = limits?.maxFileBytes ?? MAX_CACHED_FILE_BYTES;
  const maxElectronicFileBytes =
    limits?.maxElectronicFileBytes ?? MAX_CACHED_ELECTRONIC_FILE_BYTES;
  const maxTotalBytes = limits?.maxTotalBytes ?? MAX_PROJECT_CACHE_BYTES;
  const cacheMode: ProjectCacheMode = limits?.cacheMode ?? 'full';

  if (cacheMode === 'handle-lazy') {
    return {
      selected: [],
      selectedPaths: new Set(),
      plannedBytes: 0,
      skippedOversizeCount: 0,
      skippedBudgetCount: 0,
    };
  }

  const calculationNodes = collectCalculationNodes(index.rootNodes);
  const seenPaths = new Set<string>();
  const primaryTier: StructureCachePlanItem[] = [];
  const secondaryTier: StructureCachePlanItem[] = [];
  const electronicTier: StructureCachePlanItem[] = [];
  let skippedOversizeCount = 0;

  for (const node of calculationNodes) {
    const bundle = node.calculation;
    if (!bundle) continue;

    for (const file of bundle.files) {
      const isStructure = file.role === 'structure';
      const isLightElectronic =
        cacheMode === 'full' && !isStructure && isCacheableElectronicFileName(file.name);
      if (!isStructure && !isLightElectronic) continue;

      if (seenPaths.has(file.relativePath)) continue;
      seenPaths.add(file.relativePath);

      if (file.size <= 0) continue;

      if (isStructure) {
        if (file.size > maxFileBytes) {
          skippedOversizeCount += 1;
          continue;
        }
        const isPrimary = bundle.primaryStructurePath === file.relativePath;
        const item: StructureCachePlanItem = {
          nodeId: node.id,
          entry: file,
          isPrimary,
          tier: isPrimary ? 'primary-structure' : 'secondary-structure',
        };
        if (isPrimary) {
          primaryTier.push(item);
        } else {
          secondaryTier.push(item);
        }
      } else {
        if (file.size > maxElectronicFileBytes) {
          skippedOversizeCount += 1;
          continue;
        }
        electronicTier.push({
          nodeId: node.id,
          entry: file,
          isPrimary: false,
          tier: 'electronic',
        });
      }
    }
  }

  const orderedCandidates = [...primaryTier, ...secondaryTier, ...electronicTier];
  const selected: StructureCachePlanItem[] = [];
  const selectedPaths = new Set<string>();
  let plannedBytes = 0;
  let skippedBudgetCount = 0;

  for (const candidate of orderedCandidates) {
    if (plannedBytes + candidate.entry.size <= maxTotalBytes) {
      selected.push(candidate);
      selectedPaths.add(candidate.entry.relativePath);
      plannedBytes += candidate.entry.size;
    } else {
      skippedBudgetCount += 1;
    }
  }

  return {
    selected,
    selectedPaths,
    plannedBytes,
    skippedOversizeCount,
    skippedBudgetCount,
  };
}

function updateFileEntriesCachedFlag(
  files: readonly ProjectFileEntry[],
  cachedPaths: ReadonlySet<string>,
): readonly ProjectFileEntry[] {
  let changed = false;
  const next = files.map((file) => {
    const nextCached = cachedPaths.has(file.relativePath);
    if (file.cached === nextCached) return file;
    changed = true;
    return { ...file, cached: nextCached };
  });
  return changed ? next : files;
}

function updateTreeNodesCachedFlag(
  nodes: readonly ProjectTreeNode[],
  cachedPaths: ReadonlySet<string>,
): readonly ProjectTreeNode[] {
  let changed = false;
  const nextNodes = nodes.map((node) => {
    const nextChildren = updateTreeNodesCachedFlag(node.children, cachedPaths);
    let nextCalculation = node.calculation;
    if (node.calculation) {
      const nextFiles = updateFileEntriesCachedFlag(node.calculation.files, cachedPaths);
      const nextStructureFiles = updateFileEntriesCachedFlag(
        node.calculation.structureFiles,
        cachedPaths,
      );
      if (
        nextFiles !== node.calculation.files ||
        nextStructureFiles !== node.calculation.structureFiles
      ) {
        nextCalculation = {
          ...node.calculation,
          files: nextFiles,
          structureFiles: nextStructureFiles,
        };
      }
    }
    if (nextChildren === node.children && nextCalculation === node.calculation) {
      return node;
    }
    changed = true;
    return {
      ...node,
      calculation: nextCalculation,
      children: nextChildren,
    };
  });
  return changed ? nextNodes : nodes;
}

/**
 * Pure immutable transform that updates `cached` flags across every file entry
 * in a `ProjectIndex` to match the set of persisted `relativePath` keys.
 */
export function applyCachedFlagsToProjectIndex(
  index: ProjectIndex,
  cachedPaths: ReadonlySet<string>,
): ProjectIndex {
  const nextRootNodes = updateTreeNodesCachedFlag(index.rootNodes, cachedPaths);
  if (nextRootNodes === index.rootNodes) return index;
  return {
    ...index,
    rootNodes: nextRootNodes,
  };
}

/**
 * In-memory `ProjectStorageBackend` backed by `Map` stores for
 * private browsing / quota fallback and deterministic unit testing.
 */
export function createMemoryProjectStorage(): ProjectStorageBackend {
  let meta: PersistedProjectState | null = null;
  let activeHandle: PersistedProjectHandleRecord | null = null;
  const filesMap = new Map<string, CachedProjectFileRecord>();
  const electronicCacheMap = new Map<string, ElectronicCacheRecord>();

  return {
    mode: 'memory',
    async loadMeta(): Promise<PersistedProjectState | null> {
      return meta;
    },
    async saveProject(
      state: PersistedProjectState,
      files: readonly CachedProjectFileRecord[],
    ): Promise<void> {
      filesMap.clear();
      for (const file of files) {
        filesMap.set(file.path, file);
      }
      meta = state;
    },
    async updateMeta(state: PersistedProjectState): Promise<void> {
      meta = state;
    },
    async getFileText(path: string): Promise<string | null> {
      return filesMap.get(path)?.text ?? null;
    },
    async putFileRecord(record: CachedProjectFileRecord): Promise<void> {
      filesMap.set(record.path, record);
    },
    async listFileRecordsMeta(): Promise<readonly CachedProjectFileSummary[]> {
      return Array.from(filesMap.values()).map((entry) => ({
        path: entry.path,
        size: entry.size,
      }));
    },
    async clear(): Promise<void> {
      meta = null;
      activeHandle = null;
      filesMap.clear();
      electronicCacheMap.clear();
    },
    async loadHandle(): Promise<PersistedProjectHandleRecord | null> {
      return activeHandle;
    },
    async saveHandle(record: PersistedProjectHandleRecord): Promise<void> {
      activeHandle = record;
    },
    async clearHandle(): Promise<void> {
      activeHandle = null;
    },
    async getElectronicCache(key: string): Promise<ElectronicCacheRecord | null> {
      return electronicCacheMap.get(key) ?? null;
    },
    async putElectronicCache(record: ElectronicCacheRecord): Promise<void> {
      electronicCacheMap.set(record.key, record);
    },
    async deleteElectronicCache(key: string): Promise<void> {
      electronicCacheMap.delete(key);
    },
    async listElectronicCacheMeta(): Promise<readonly ElectronicCacheEntrySummary[]> {
      return Array.from(electronicCacheMap.values()).map((entry) => ({
        key: entry.key,
        approxBytes: entry.approxBytes,
        lastAccessedAt: entry.lastAccessedAt,
        savedAt: entry.savedAt,
        ...(entry.sourcePaths ? { sourcePaths: entry.sourcePaths } : {}),
      }));
    },
    async clearElectronicCache(): Promise<void> {
      electronicCacheMap.clear();
    },
  };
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
 */
export function createIndexedDbProjectStorage(factory?: IDBFactory): ProjectStorageBackend | null {
  const idb = factory ?? getNativeIndexedDb();
  if (!idb) return null;

  let dbPromise: Promise<IDBDatabase> | null = null;
  // In-memory index of persisted file sizes to avoid repeated full-store scans on read-through writes
  let cachedFileSizesByPath: Map<string, number> | null = null;
  const getDb = (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      dbPromise = openProjectCacheDb(idb).catch((err) => {
        dbPromise = null;
        throw err;
      });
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

function resolvePrimaryBackend(options?: ProjectStorageOptions): ProjectStorageBackend | null {
  if (options?.backend) return options.backend;
  if (defaultIndexedDbBackend === undefined) {
    defaultIndexedDbBackend = createIndexedDbProjectStorage();
  }
  return defaultIndexedDbBackend;
}

function resolveFallbackBackend(options?: ProjectStorageOptions): ProjectStorageBackend {
  return options?.fallbackBackend ?? defaultMemoryFallback;
}

function normalizeInputFilesMap(
  files: ReadonlyMap<string, string> | readonly CachedProjectFileRecord[],
): ReadonlyMap<string, string> {
  if (files instanceof Map) {
    return files;
  }
  const map = new Map<string, string>();
  for (const record of files as readonly CachedProjectFileRecord[]) {
    map.set(record.path, record.text);
  }
  return map;
}

/**
 * Load the persisted project metadata and UI state (`referenceNodeId`,
 * `expandedNodeIds`, `activeNodeId`). Falls back to in-memory cache cleanly.
 */
export async function loadPersistedProject(
  options?: ProjectStorageOptions,
): Promise<LoadPersistedProjectResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  if (!primary) {
    const state = await fallback.loadMeta();
    return {
      state,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const state = await primary.loadMeta();
    if (state) {
      return {
        state,
        storageMode: primary.mode,
        warning: null,
      };
    }
    // If IndexedDB had no record, check whether fallback memory store holds an active session
    const fallbackState = await fallback.loadMeta();
    if (fallbackState) {
      return {
        state: fallbackState,
        storageMode: 'memory',
        warning: null,
      };
    }
    return {
      state: null,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    const state = await fallback.loadMeta();
    return {
      state,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Read a single cached structure file's text by `relativePath`.
 * Checks fallback memory cache first, then the primary IndexedDB backend.
 */
export async function loadCachedProjectFile(
  relativePath: string,
  options?: ProjectStorageOptions,
): Promise<string | null> {
  const fallback = resolveFallbackBackend(options);
  const fromFallback = await fallback.getFileText(relativePath);
  if (fromFallback !== null) {
    return fromFallback;
  }

  const primary = resolvePrimaryBackend(options);
  if (!primary) return null;

  try {
    return await primary.getFileText(relativePath);
  } catch {
    return null;
  }
}

/**
 * Read-through single-file cache write for handle-lazy projects.
 * Writes ONLY into the `files` store (never rewrites `meta`), enforcing the
 * per-file cap (`<= 2 MB` default) and cumulative `files` store budget (`<= 50 MB` default).
 * Never throws on `QuotaExceededError` or unavailable IndexedDB.
 */
export async function cacheSingleProjectFile(
  relativePath: string,
  text: string,
  options?: ProjectStorageOptions,
): Promise<CacheSingleProjectFileResult> {
  const maxFileBytes = options?.maxFileBytes ?? MAX_CACHED_FILE_BYTES;
  const maxTotalBytes = options?.maxTotalBytes ?? MAX_PROJECT_CACHE_BYTES;
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const targetMode: ProjectStorageMode =
    primary && primary.putFileRecord ? primary.mode : 'memory';

  const actualBytes = measureUtf8Bytes(text);
  if (actualBytes <= 0) {
    return {
      cached: false,
      size: 0,
      storageMode: targetMode,
      warning: null,
    };
  }

  if (actualBytes > maxFileBytes) {
    return {
      cached: false,
      size: actualBytes,
      storageMode: targetMode,
      warning: 'size-limit-skipped',
    };
  }

  const record: CachedProjectFileRecord = {
    path: relativePath,
    text,
    size: actualBytes,
  };

  const checkBudgetAndPut = async (
    backend: ProjectStorageBackend,
  ): Promise<{ readonly cached: boolean; readonly warning: ProjectCacheWarningCode | null }> => {
    if (!backend.putFileRecord) {
      return { cached: false, warning: 'idb-unavailable' };
    }
    if (backend.listFileRecordsMeta) {
      const existing = await backend.listFileRecordsMeta();
      let usedWithoutSelf = 0;
      for (const item of existing) {
        if (item.path !== relativePath) {
          usedWithoutSelf += Math.max(0, item.size);
        }
      }
      if (usedWithoutSelf + actualBytes > maxTotalBytes) {
        return { cached: false, warning: 'budget-limit-reached' };
      }
    }
    await backend.putFileRecord(record);
    return { cached: true, warning: null };
  };

  if (!primary || !primary.putFileRecord) {
    const res = await checkBudgetAndPut(fallback);
    return {
      cached: res.cached,
      size: actualBytes,
      storageMode: 'memory',
      warning: res.warning ?? 'idb-unavailable',
    };
  }

  try {
    const res = await checkBudgetAndPut(primary);
    return {
      cached: res.cached,
      size: actualBytes,
      storageMode: primary.mode,
      warning: res.warning,
    };
  } catch (err) {
    const warning: ProjectCacheWarningCode = isQuotaExceededError(err)
      ? 'quota-exceeded'
      : 'idb-unavailable';
    try {
      await checkBudgetAndPut(fallback);
    } catch {
      // Ignore fallback write errors
    }
    return {
      cached: false,
      size: actualBytes,
      storageMode: 'memory',
      warning,
    };
  }
}

/**
 * Persist a project index and lightweight structure files (`role === 'structure'`,
 * `0 < size <= 2 MB`, up to `50 MB` total, primary structures prioritized first).
 *
 * Non-structure files are excluded from the `files` store (metadata stays in `meta`).
 * On IndexedDB unavailability or `QuotaExceededError`, degrades transparently to
 * the in-memory fallback backend with non-blocking warnings.
 */
export async function savePersistedProject(
  state: PersistedProjectState,
  files: ReadonlyMap<string, string> | readonly CachedProjectFileRecord[],
  options?: ProjectStorageOptions,
): Promise<SavePersistedProjectResult> {
  const maxFileBytes = options?.maxFileBytes ?? MAX_CACHED_FILE_BYTES;
  const maxElectronicFileBytes =
    options?.maxElectronicFileBytes ?? MAX_CACHED_ELECTRONIC_FILE_BYTES;
  const maxTotalBytes = options?.maxTotalBytes ?? MAX_PROJECT_CACHE_BYTES;
  const cacheMode: ProjectCacheMode = options?.cacheMode ?? 'full';

  const fileTextMap = normalizeInputFilesMap(files);
  const plan = planStructureCacheSelection(state.index, {
    maxFileBytes,
    maxElectronicFileBytes,
    maxTotalBytes,
    cacheMode,
  });

  const acceptedRecords: CachedProjectFileRecord[] = [];
  const acceptedPaths = new Set<string>();
  let totalCachedBytes = 0;
  let skippedOversizeCount = plan.skippedOversizeCount;
  let skippedBudgetCount = plan.skippedBudgetCount;

  for (const item of plan.selected) {
    const text = fileTextMap.get(item.entry.relativePath);
    if (typeof text !== 'string') continue;
    const actualBytes = measureUtf8Bytes(text);
    if (actualBytes <= 0) continue;
    const itemCap =
      item.tier === 'electronic' ? maxElectronicFileBytes : maxFileBytes;
    if (actualBytes > itemCap) {
      skippedOversizeCount += 1;
      continue;
    }
    if (totalCachedBytes + actualBytes > maxTotalBytes) {
      skippedBudgetCount += 1;
      continue;
    }
    acceptedRecords.push({
      path: item.entry.relativePath,
      text,
      size: actualBytes,
    });
    acceptedPaths.add(item.entry.relativePath);
    totalCachedBytes += actualBytes;
  }

  const warnings: ProjectCacheWarningCode[] = [];
  if (skippedOversizeCount > 0) {
    warnings.push('size-limit-skipped');
  }
  if (skippedBudgetCount > 0) {
    warnings.push('budget-limit-reached');
  }

  const updatedIndex = applyCachedFlagsToProjectIndex(state.index, acceptedPaths);
  const updatedState: PersistedProjectState = {
    ...state,
    index: updatedIndex,
  };

  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  const cleanupStaleStores = async (target: ProjectStorageBackend | null): Promise<void> => {
    if (!target) return;
    if (!options?.preserveElectronicCache) {
      try {
        await target.clearElectronicCache?.();
      } catch {
        // Ignore cleanup failures
      }
    }
    if (!options?.preserveHandle) {
      try {
        await target.clearHandle?.();
      } catch {
        // Ignore cleanup failures
      }
    }
  };

  if (!primary) {
    await fallback.saveProject(updatedState, acceptedRecords);
    await cleanupStaleStores(fallback);
    warnings.push('idb-unavailable');
    return {
      persisted: false,
      storageMode: 'memory',
      cachedFileCount: acceptedRecords.length,
      skippedOversizeCount,
      skippedBudgetCount,
      totalCachedBytes,
      warnings,
      state: updatedState,
    };
  }

  try {
    await primary.saveProject(updatedState, acceptedRecords);
    await cleanupStaleStores(primary);
    // Clear any stale fallback session when primary persistence succeeds
    await fallback.clear();
    return {
      persisted: primary.mode === 'indexeddb',
      storageMode: primary.mode,
      cachedFileCount: acceptedRecords.length,
      skippedOversizeCount,
      skippedBudgetCount,
      totalCachedBytes,
      warnings,
      state: updatedState,
    };
  } catch (err) {
    await fallback.saveProject(updatedState, acceptedRecords);
    await cleanupStaleStores(fallback);
    warnings.push(isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable');
    return {
      persisted: false,
      storageMode: 'memory',
      cachedFileCount: acceptedRecords.length,
      skippedOversizeCount,
      skippedBudgetCount,
      totalCachedBytes,
      warnings,
      state: updatedState,
    };
  }
}

/**
 * Lightweight metadata-only update for project UI state (`referenceNodeId`,
 * `expandedNodeIds`, `activeNodeId`) without rewriting cached structure files.
 */
export async function updatePersistedProjectUiState(
  patch: PersistedProjectUiPatch,
  options?: ProjectStorageOptions,
): Promise<UpdatePersistedProjectUiResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  const applyPatch = (current: PersistedProjectState): PersistedProjectState => ({
    ...current,
    ...(patch.index !== undefined ? { index: patch.index } : {}),
    ...(patch.referenceNodeId !== undefined
      ? { referenceNodeId: patch.referenceNodeId }
      : {}),
    ...(patch.expandedNodeIds !== undefined
      ? { expandedNodeIds: [...patch.expandedNodeIds] }
      : {}),
    ...(patch.activeNodeId !== undefined ? { activeNodeId: patch.activeNodeId } : {}),
    ...(patch.groupOverrides !== undefined
      ? { groupOverrides: { ...patch.groupOverrides } }
      : {}),
  });

  if (!primary) {
    const current = await fallback.loadMeta();
    if (!current) {
      return { updated: false, storageMode: 'memory', warning: 'idb-unavailable' };
    }
    await fallback.updateMeta(applyPatch(current));
    return { updated: true, storageMode: 'memory', warning: 'idb-unavailable' };
  }

  try {
    const current = await primary.loadMeta();
    if (current) {
      await primary.updateMeta(applyPatch(current));
      return { updated: true, storageMode: primary.mode, warning: null };
    }
    // Check fallback store if project was saved in memory degradation mode
    const fallbackCurrent = await fallback.loadMeta();
    if (fallbackCurrent) {
      await fallback.updateMeta(applyPatch(fallbackCurrent));
      return { updated: true, storageMode: 'memory', warning: null };
    }
    return { updated: false, storageMode: primary.mode, warning: null };
  } catch (err) {
    const warning: ProjectCacheWarningCode = isQuotaExceededError(err)
      ? 'quota-exceeded'
      : 'idb-unavailable';
    const fallbackCurrent = await fallback.loadMeta();
    if (fallbackCurrent) {
      await fallback.updateMeta(applyPatch(fallbackCurrent));
      return { updated: true, storageMode: 'memory', warning };
    }
    return { updated: false, storageMode: 'memory', warning };
  }
}

/**
 * Clear persisted project metadata, cached files, active handle, and electronic binary
 * cache across both IndexedDB and the in-memory fallback store.
 */
export async function clearPersistedProject(options?: ProjectStorageOptions): Promise<void> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  await fallback.clear();
  await fallback.clearHandle?.();
  await fallback.clearElectronicCache?.();
  if (!primary) return;

  try {
    await primary.clear();
  } catch {
    // Ignore storage clear errors when IndexedDB is blocked or unavailable
  }
  try {
    await primary.clearHandle?.();
  } catch {
    // Ignore handle clear failures
  }
  try {
    await primary.clearElectronicCache?.();
  } catch {
    // Ignore electronic cache clear failures
  }
}

/**
 * Persist the active File System Access handle into the IndexedDB `handles` store.
 * Gracefully skips when the runtime cannot structured-clone handles (`DataCloneError`).
 */
export async function savePersistedProjectHandle(
  record: PersistedProjectHandleRecord,
  options?: ProjectStorageOptions,
): Promise<SavePersistedHandleResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  if (!primary || !primary.saveHandle) {
    await fallback.saveHandle?.(record);
    return {
      saved: false,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    await primary.saveHandle(record);
    await fallback.clearHandle?.();
    return {
      saved: true,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    if (isDataCloneError(err)) {
      await fallback.saveHandle?.(record);
      return {
        saved: false,
        storageMode: 'memory',
        warning: 'handle-uncloneable',
      };
    }
    await fallback.saveHandle?.(record);
    return {
      saved: false,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Load the active persisted File System Access handle record, or `null` if none exists.
 */
export async function loadPersistedProjectHandle(
  options?: ProjectStorageOptions,
): Promise<LoadPersistedHandleResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  if (!primary || !primary.loadHandle) {
    const record = (await fallback.loadHandle?.()) ?? null;
    return {
      record,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const record = await primary.loadHandle();
    if (record) {
      return {
        record,
        storageMode: primary.mode,
        warning: null,
      };
    }
    const fallbackRecord = (await fallback.loadHandle?.()) ?? null;
    if (fallbackRecord) {
      return {
        record: fallbackRecord,
        storageMode: 'memory',
        warning: null,
      };
    }
    return {
      record: null,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    const record = (await fallback.loadHandle?.()) ?? null;
    return {
      record,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Remove the persisted active handle from both primary and fallback stores.
 */
export async function clearPersistedProjectHandle(
  options?: ProjectStorageOptions,
): Promise<void> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  await fallback.clearHandle?.();
  if (!primary || !primary.clearHandle) return;
  try {
    await primary.clearHandle();
  } catch {
    // Ignore clear failures
  }
}

async function queryDefaultStorageEstimate(): Promise<StorageEstimateLike | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return null;
    }
    return await navigator.storage.estimate();
  } catch {
    return null;
  }
}

/**
 * Compute the effective byte budget for `electronic_cache`:
 * `min(maxTotalElectronicBytes (80 MB), floor(remainingQuota * freeSpaceRatio (25%)))`.
 */
export async function computeEffectiveElectronicCacheBudget(
  options?: ElectronicCacheOptions,
): Promise<number> {
  const maxTotal =
    options?.maxTotalElectronicBytes ?? MAX_ELECTRONIC_CACHE_TOTAL_BYTES;
  const freeSpaceRatio =
    options?.freeSpaceRatio ?? MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO;

  let estimate: StorageEstimateLike | null | undefined = null;
  try {
    estimate = options?.estimateStorage
      ? await options.estimateStorage()
      : await queryDefaultStorageEstimate();
  } catch {
    estimate = null;
  }

  if (
    estimate &&
    typeof estimate.quota === 'number' &&
    Number.isFinite(estimate.quota) &&
    estimate.quota > 0
  ) {
    const usage =
      typeof estimate.usage === 'number' && Number.isFinite(estimate.usage) && estimate.usage >= 0
        ? estimate.usage
        : 0;
    const remaining = Math.max(0, estimate.quota - usage);
    const ratioCap = Math.floor(remaining * Math.max(0, Math.min(1, freeSpaceRatio)));
    return Math.max(0, Math.min(maxTotal, ratioCap));
  }

  return Math.max(0, maxTotal);
}

/**
 * Persist a compact parsed electronic structure payload into the `electronic_cache`
 * store with per-entry (30 MB), total (80 MB), remaining-quota (25%), and LRU eviction caps.
 * Never throws on `QuotaExceededError` or disabled IndexedDB.
 */
export async function saveElectronicCacheEntry(
  key: string,
  input: ElectronicCacheInput,
  options?: ElectronicCacheOptions,
): Promise<SaveElectronicCacheResult> {
  const now = options?.now ?? Date.now;
  const maxEntryBytes = options?.maxEntryBytes ?? MAX_ELECTRONIC_CACHE_ENTRY_BYTES;
  const effectiveBudgetBytes = await computeEffectiveElectronicCacheBudget(options);

  const timestamp = now();
  const payload = encodeElectronicCachePayload({
    ...input,
    savedAt: input.savedAt ?? timestamp,
  });
  const approxBytes = estimateElectronicCacheBytes(payload);

  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const target = primary && primary.putElectronicCache ? primary : fallback;
  const unavailable = !primary || !primary.putElectronicCache;

  if (approxBytes > maxEntryBytes) {
    return {
      saved: false,
      approxBytes,
      evictedKeys: [],
      effectiveBudgetBytes,
      storageMode: target.mode,
      warning: 'size-limit-skipped',
    };
  }

  if (approxBytes > effectiveBudgetBytes) {
    return {
      saved: false,
      approxBytes,
      evictedKeys: [],
      effectiveBudgetBytes,
      storageMode: target.mode,
      warning: 'budget-limit-reached',
    };
  }

  const normalizedSourcePaths = options?.sourcePaths
    ? Array.from(
        new Set(
          options.sourcePaths
            .map((p) => normalizeCachePath(p))
            .filter((p) => p.length > 0),
        ),
      ).sort()
    : undefined;

  const record: ElectronicCacheRecord = {
    key,
    payload,
    approxBytes,
    lastAccessedAt: timestamp,
    savedAt: payload.savedAt,
    ...(normalizedSourcePaths && normalizedSourcePaths.length > 0
      ? { sourcePaths: normalizedSourcePaths }
      : {}),
  };

  const evictAndWrite = async (
    storeBackend: ProjectStorageBackend,
  ): Promise<string[]> => {
    const evictedKeys: string[] = [];
    const existing = (await storeBackend.listElectronicCacheMeta?.()) ?? [];
    const others = existing
      .filter((item) => item.key !== key)
      .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);

    let usedBytes = others.reduce((sum, item) => sum + Math.max(0, item.approxBytes), 0);

    for (const candidate of others) {
      if (usedBytes + approxBytes <= effectiveBudgetBytes) break;
      await storeBackend.deleteElectronicCache?.(candidate.key);
      evictedKeys.push(candidate.key);
      usedBytes -= Math.max(0, candidate.approxBytes);
    }

    await storeBackend.putElectronicCache?.(record);
    return evictedKeys;
  };

  if (unavailable) {
    const evictedKeys = await evictAndWrite(fallback);
    return {
      saved: true,
      approxBytes,
      evictedKeys,
      effectiveBudgetBytes,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const evictedKeys = await evictAndWrite(primary);
    return {
      saved: true,
      approxBytes,
      evictedKeys,
      effectiveBudgetBytes,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    if (isQuotaExceededError(err)) {
      // Best-effort emergency clear + retry once before degrading cleanly
      try {
        await primary.clearElectronicCache?.();
        await primary.putElectronicCache?.(record);
        return {
          saved: true,
          approxBytes,
          evictedKeys: [],
          effectiveBudgetBytes,
          storageMode: primary.mode,
          warning: null,
        };
      } catch {
        return {
          saved: false,
          approxBytes,
          evictedKeys: [],
          effectiveBudgetBytes,
          storageMode: 'memory',
          warning: 'quota-exceeded',
        };
      }
    }
    return {
      saved: false,
      approxBytes,
      evictedKeys: [],
      effectiveBudgetBytes,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }
}

/**
 * Load and validate a parsed electronic cache entry by key, updating `lastAccessedAt`
 * on hit for accurate LRU tracking.
 */
export async function loadElectronicCacheEntry(
  key: string,
  options?: ElectronicCacheOptions,
): Promise<LoadElectronicCacheResult> {
  const now = options?.now ?? Date.now;
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  const readFrom = async (
    storeBackend: ProjectStorageBackend,
  ): Promise<{ data: DecodedElectronicCachePayload | null; approxBytes: number }> => {
    const record = (await storeBackend.getElectronicCache?.(key)) ?? null;
    if (!record) return { data: null, approxBytes: 0 };
    const decoded = decodeElectronicCachePayload(record.payload);
    if (!decoded) {
      try {
        await storeBackend.deleteElectronicCache?.(key);
      } catch {
        // Ignore corrupt entry delete errors
      }
      return { data: null, approxBytes: 0 };
    }
    // Best-effort LRU touch
    try {
      await storeBackend.putElectronicCache?.({
        ...record,
        lastAccessedAt: now(),
      });
    } catch {
      // Ignore touch failure
    }
    return { data: decoded, approxBytes: record.approxBytes };
  };

  if (!primary || !primary.getElectronicCache) {
    const hit = await readFrom(fallback);
    return {
      data: hit.data,
      approxBytes: hit.approxBytes,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const hit = await readFrom(primary);
    if (hit.data) {
      return {
        data: hit.data,
        approxBytes: hit.approxBytes,
        storageMode: primary.mode,
        warning: null,
      };
    }
    const fallbackHit = await readFrom(fallback);
    return {
      data: fallbackHit.data,
      approxBytes: fallbackHit.approxBytes,
      storageMode: fallbackHit.data ? 'memory' : primary.mode,
      warning: null,
    };
  } catch (err) {
    const fallbackHit = await readFrom(fallback);
    return {
      data: fallbackHit.data,
      approxBytes: fallbackHit.approxBytes,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Delete a single electronic cache entry across primary and fallback stores.
 */
export async function deleteElectronicCacheEntry(
  key: string,
  options?: ProjectStorageOptions,
): Promise<void> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  await fallback.deleteElectronicCache?.(key);
  if (!primary || !primary.deleteElectronicCache) return;
  try {
    await primary.deleteElectronicCache(key);
  } catch {
    // Ignore delete failures
  }
}

function normalizeCachePath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/^\.\//, '')
    .trim();
}

/**
 * Invalidate all `electronic_cache` entries whose recorded `sourcePaths` (or key)
 * overlap any path in `changedPaths` (e.g., from `liveFolderSync` modified/removed diff).
 * Returns the deduplicated list of invalidated cache keys.
 */
export async function invalidateElectronicCacheByPaths(
  changedPaths: readonly string[],
  options?: ProjectStorageOptions,
): Promise<readonly string[]> {
  const normalizedChanged = Array.from(
    new Set(changedPaths.map((p) => normalizeCachePath(p)).filter((p) => p.length > 0)),
  );
  if (normalizedChanged.length === 0) return [];
  const changedSet = new Set(normalizedChanged);

  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const invalidatedKeys = new Set<string>();

  const invalidateInBackend = async (backend: ProjectStorageBackend | null): Promise<void> => {
    if (!backend?.listElectronicCacheMeta || !backend.deleteElectronicCache) return;
    let summaries: readonly ElectronicCacheEntrySummary[];
    try {
      summaries = await backend.listElectronicCacheMeta();
    } catch {
      return;
    }

    for (const summary of summaries) {
      let matched = false;
      if (summary.sourcePaths && summary.sourcePaths.length > 0) {
        matched = summary.sourcePaths.some((path) => changedSet.has(normalizeCachePath(path)));
      } else {
        // Fallback for legacy entries written before `sourcePaths` was persisted
        matched = normalizedChanged.some((path) => summary.key.includes(path));
      }
      if (!matched) continue;
      try {
        await backend.deleteElectronicCache(summary.key);
        invalidatedKeys.add(summary.key);
      } catch {
        // Ignore individual delete failures
      }
    }
  };

  await invalidateInBackend(fallback);
  if (primary && primary !== fallback) {
    await invalidateInBackend(primary);
  }

  return Array.from(invalidatedKeys);
}

/**
 * Clear all parsed electronic structure cache entries across primary and fallback stores.
 */
export async function clearElectronicCache(options?: ProjectStorageOptions): Promise<void> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  await fallback.clearElectronicCache?.();
  if (!primary || !primary.clearElectronicCache) return;
  try {
    await primary.clearElectronicCache();
  } catch {
    // Ignore clear failures
  }
}
