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
import { collectCalculationNodes } from './projectScanner';
import type { ProjectFileEntry, ProjectIndex, ProjectTreeNode } from './types';

export const PROJECT_CACHE_DB_NAME = 'cellstudio-project-cache';
export const PROJECT_CACHE_DB_VERSION = 1;
export const PROJECT_CACHE_META_STORE = 'meta';
export const PROJECT_CACHE_FILES_STORE = 'files';
export const PROJECT_CACHE_META_KEY = 'active';

/** Maximum cached size for a single structure file (2 MB). */
export const MAX_CACHED_FILE_BYTES = 2 * 1024 * 1024;

/** Maximum cached size for a single lightweight electronic file (KPOINTS / EIGENVAL / DOSCAR, 4 MB). */
export const MAX_CACHED_ELECTRONIC_FILE_BYTES = 4 * 1024 * 1024;

/** Maximum cumulative cached bytes per project (50 MB). */
export const MAX_PROJECT_CACHE_BYTES = 50 * 1024 * 1024;

const CACHEABLE_LIGHT_ELECTRONIC_NAMES = new Set(['kpoints', 'eigenval', 'doscar']);

/**
 * Returns `true` only for lightweight electronic text files allowed in IndexedDB
 * (`KPOINTS`, `EIGENVAL`, `DOSCAR`). Strictly excludes `PROCAR` and `OUTCAR`.
 */
export function isCacheableElectronicFileName(fileName: string): boolean {
  return CACHEABLE_LIGHT_ELECTRONIC_NAMES.has(fileName.trim().toLowerCase());
}

export type ProjectStorageMode = 'indexeddb' | 'memory';

export type ProjectCacheWarningCode =
  | 'idb-unavailable'
  | 'quota-exceeded'
  | 'size-limit-skipped'
  | 'budget-limit-reached';

export interface PersistedProjectState {
  readonly index: ProjectIndex;
  readonly referenceNodeId: string | null;
  readonly expandedNodeIds: readonly string[];
  readonly activeNodeId: string | null;
}

export interface PersistedProjectUiPatch {
  readonly referenceNodeId?: string | null;
  readonly expandedNodeIds?: readonly string[];
  readonly activeNodeId?: string | null;
}

export interface CachedProjectFileRecord {
  readonly path: string;
  readonly text: string;
  readonly size: number;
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
  clear(): Promise<void>;
}

export interface ProjectStorageLimits {
  readonly maxFileBytes?: number;
  readonly maxElectronicFileBytes?: number;
  readonly maxTotalBytes?: number;
}

export interface ProjectStorageOptions extends ProjectStorageLimits {
  readonly backend?: ProjectStorageBackend;
  readonly fallbackBackend?: ProjectStorageBackend;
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

/**
 * Plan which project files should be cached in IndexedDB, enforcing:
 * 1. Tier 1: Primary representative structures (`0 < size <= maxFileBytes`, default 2 MB).
 * 2. Tier 2: Secondary structure files (`0 < size <= maxFileBytes`, default 2 MB).
 * 3. Tier 3: Lightweight electronic text files (`KPOINTS`, `EIGENVAL`, `DOSCAR` with
 *    `0 < size <= maxElectronicFileBytes`, default 4 MB).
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
      const isLightElectronic = !isStructure && isCacheableElectronicFileName(file.name);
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
 * In-memory `ProjectStorageBackend` backed by `Map<string, string>` for
 * private browsing / quota fallback and deterministic unit testing.
 */
export function createMemoryProjectStorage(): ProjectStorageBackend {
  let meta: PersistedProjectState | null = null;
  const filesMap = new Map<string, string>();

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
        filesMap.set(file.path, file.text);
      }
      meta = state;
    },
    async updateMeta(state: PersistedProjectState): Promise<void> {
      meta = state;
    },
    async getFileText(path: string): Promise<string | null> {
      return filesMap.get(path) ?? null;
    },
    async clear(): Promise<void> {
      meta = null;
      filesMap.clear();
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
      if (!db.objectStoreNames.contains(PROJECT_CACHE_META_STORE)) {
        db.createObjectStore(PROJECT_CACHE_META_STORE);
      }
      if (!db.objectStoreNames.contains(PROJECT_CACHE_FILES_STORE)) {
        db.createObjectStore(PROJECT_CACHE_FILES_STORE, { keyPath: 'path' });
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
 * Browser IndexedDB `ProjectStorageBackend` targeting `cellstudio-project-cache` (v1).
 */
export function createIndexedDbProjectStorage(factory?: IDBFactory): ProjectStorageBackend | null {
  const idb = factory ?? getNativeIndexedDb();
  if (!idb) return null;

  let dbPromise: Promise<IDBDatabase> | null = null;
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
    async clear(): Promise<void> {
      const db = await getDb();
      const tx = db.transaction(
        [PROJECT_CACHE_META_STORE, PROJECT_CACHE_FILES_STORE],
        'readwrite',
      );
      tx.objectStore(PROJECT_CACHE_META_STORE).clear();
      tx.objectStore(PROJECT_CACHE_FILES_STORE).clear();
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

  const fileTextMap = normalizeInputFilesMap(files);
  const plan = planStructureCacheSelection(state.index, {
    maxFileBytes,
    maxElectronicFileBytes,
    maxTotalBytes,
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

  if (!primary) {
    await fallback.saveProject(updatedState, acceptedRecords);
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
    ...(patch.referenceNodeId !== undefined
      ? { referenceNodeId: patch.referenceNodeId }
      : {}),
    ...(patch.expandedNodeIds !== undefined
      ? { expandedNodeIds: [...patch.expandedNodeIds] }
      : {}),
    ...(patch.activeNodeId !== undefined ? { activeNodeId: patch.activeNodeId } : {}),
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
 * Clear persisted project metadata and all cached structure files across both
 * IndexedDB and the in-memory fallback store.
 */
export async function clearPersistedProject(options?: ProjectStorageOptions): Promise<void> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  await fallback.clear();
  if (!primary) return;

  try {
    await primary.clear();
  } catch {
    // Ignore storage clear errors when IndexedDB is blocked or unavailable
  }
}
