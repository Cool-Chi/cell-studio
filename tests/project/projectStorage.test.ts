import { describe, expect, it, vi } from 'vitest';
import type { DosData } from '../../src/analysis/electronic';
import {
  DEFAULT_HANDLE_READ_CONCURRENCY,
  DEFAULT_HANDLE_TAIL_BYTES,
  DIR_WALK_CONCURRENCY,
  HandleStorageError,
  MAX_CACHED_ELECTRONIC_FILE_BYTES,
  MAX_CACHED_FILE_BYTES,
  MAX_ELECTRONIC_CACHE_ENTRY_BYTES,
  MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO,
  MAX_ELECTRONIC_CACHE_TOTAL_BYTES,
  MAX_GLOBAL_ELECTRONIC_CACHE_BYTES,
  MAX_GLOBAL_PROJECT_CACHE_BYTES,
  MAX_PROJECT_CACHE_BYTES,
  PROJECT_CACHE_ACTIVE_PROJECT_KEY,
  PROJECT_CACHE_DB_VERSION,
  PROJECT_CACHE_ELECTRONIC_STORE,
  PROJECT_CACHE_FILES_STORE,
  PROJECT_CACHE_HANDLES_STORE,
  PROJECT_CACHE_META_KEY,
  PROJECT_CACHE_META_STORE,
  PROJECT_CACHE_PROJECTS_STORE,
  buildElectronicCacheKey,
  buildElectronicGroups,
  cacheSingleProjectFile,
  clearPersistedProject,
  clearProjectCacheData,
  computeEffectiveElectronicCacheBudget,
  computeProjectCacheQuotaSummary,
  createHandleConcurrencyLimiter,
  createIndexedDbProjectStorage,
  createMemoryProjectStorage,
  detectKpointsLineModeHeader,
  encodeElectronicCachePayload,
  findProjectNodeById,
  getActiveProjectId,
  invalidateElectronicCacheByPaths,
  isCacheableElectronicFileName,
  listRegisteredProjects,
  loadCachedProjectFile,
  loadElectronicCacheEntry,
  loadPersistedProject,
  loadPersistedProjectHandle,
  openHandleFileStreamWithMeta,
  persistActiveProjectHandle,
  pickProjectDirectoryHandle,
  pickProjectZipFileHandle,
  pickProjectZipFileWithHandle,
  planStructureCacheSelection,
  queryHandlePermission,
  readHandleFileStream,
  readHandleFileTailText,
  readHandleFileText,
  removePersistedProject,
  requestHandlePermission,
  restorePersistedProjectHandle,
  saveElectronicCacheEntry,
  savePersistedProject,
  savePersistedProjectHandle,
  scanDirectoryHandle,
  scanProjectFiles,
  setActiveProjectId,
  supportsDirectoryHandlePicker,
  supportsFileHandlePicker,
  updatePersistedProjectUiState,
  updateProjectRegistryMetadata,
  type CachedProjectFileRecord,
  type DirectoryScanProgress,
  type ElectronicCacheRecord,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type FileSystemFileLike,
  type FileSystemHandleLike,
  type FileSystemPermissionState,
  type PersistedProjectHandleRecord,
  type PersistedProjectState,
  type ProjectStorageBackend,
} from '../../src/project';

/**
 * Fake IndexedDB-mode backend for deterministic testing of primary persistence,
 * transactional file replacement, and simulated QuotaExceededError failures.
 */
function createFakeIndexedDbBackend(options?: {
  readonly throwQuotaOnSave?: boolean;
  readonly throwUnavailable?: boolean;
}): {
  readonly backend: ProjectStorageBackend;
  readonly storedFiles: Map<string, CachedProjectFileRecord>;
  getMeta: () => PersistedProjectState | null;
} {
  let meta: PersistedProjectState | null = null;
  const storedFiles = new Map<string, CachedProjectFileRecord>();

  const makeQuotaError = () => {
    const err = new Error('Storage quota exceeded');
    err.name = 'QuotaExceededError';
    return err;
  };

  const backend: ProjectStorageBackend = {
    mode: 'indexeddb',
    async loadMeta() {
      if (options?.throwUnavailable) {
        throw new Error('IndexedDB disabled in private mode');
      }
      return meta;
    },
    async saveProject(state, files) {
      if (options?.throwUnavailable) {
        throw new Error('IndexedDB disabled in private mode');
      }
      if (options?.throwQuotaOnSave) {
        throw makeQuotaError();
      }
      storedFiles.clear();
      for (const file of files) {
        storedFiles.set(file.path, file);
      }
      meta = state;
    },
    async updateMeta(state) {
      if (options?.throwUnavailable) {
        throw new Error('IndexedDB disabled in private mode');
      }
      meta = state;
    },
    async getFileText(path) {
      if (options?.throwUnavailable) {
        throw new Error('IndexedDB disabled in private mode');
      }
      return storedFiles.get(path)?.text ?? null;
    },
    async clear() {
      meta = null;
      storedFiles.clear();
    },
  };

  return {
    backend,
    storedFiles,
    getMeta: () => meta,
  };
}

describe('projectStorage lightweight IndexedDB cache', () => {
  it('persists structure files and lightweight electronic files (KPOINTS/EIGENVAL/DOSCAR) while strictly excluding PROCAR/OUTCAR/INCAR', async () => {
    expect(MAX_CACHED_FILE_BYTES).toBe(2 * 1024 * 1024);
    expect(MAX_CACHED_ELECTRONIC_FILE_BYTES).toBe(4 * 1024 * 1024);
    expect(MAX_PROJECT_CACHE_BYTES).toBe(50 * 1024 * 1024);

    expect(isCacheableElectronicFileName('KPOINTS')).toBe(true);
    expect(isCacheableElectronicFileName('EIGENVAL')).toBe(true);
    expect(isCacheableElectronicFileName('DOSCAR')).toBe(true);
    expect(isCacheableElectronicFileName('PROCAR')).toBe(false);
    expect(isCacheableElectronicFileName('OUTCAR')).toBe(false);
    expect(isCacheableElectronicFileName('INCAR')).toBe(false);
    expect(isCacheableElectronicFileName('POTCAR')).toBe(false);

    const index = scanProjectFiles(
      [
        { path: 'Perovskite/Vanilla/relax/CONTCAR', size: 120 },
        { path: 'Perovskite/Vanilla/relax/POSCAR', size: 110 },
        { path: 'Perovskite/Vanilla/relax/INCAR', size: 64 },
        { path: 'Perovskite/Vanilla/relax/OUTCAR', size: 50_000 },
        { path: 'Perovskite/Vanilla/band/KPOINTS', size: 320 },
        { path: 'Perovskite/Vanilla/band/EIGENVAL', size: 42_000 },
        { path: 'Perovskite/Vanilla/band/PROCAR', size: 900 },
        { path: 'Perovskite/Vanilla/dos/DOSCAR', size: 80_000 },
      ],
      { projectName: 'Perovskite', sourceType: 'zip' },
    );

    const fakeDb = createFakeIndexedDbBackend();
    const fallback = createMemoryProjectStorage();

    const files = new Map<string, string>([
      ['Vanilla/relax/CONTCAR', 'CONTCAR_TEXT'],
      ['Vanilla/relax/POSCAR', 'POSCAR_TEXT'],
      ['Vanilla/relax/INCAR', 'ENCUT = 500'],
      ['Vanilla/relax/OUTCAR', 'energy without entropy'],
      ['Vanilla/band/KPOINTS', 'K-Points\n20\nLine-mode\n'],
      ['Vanilla/band/EIGENVAL', 'EIGENVAL_TEXT'],
      ['Vanilla/band/PROCAR', 'PROCAR_SHOULD_NEVER_PERSIST'],
      ['Vanilla/dos/DOSCAR', 'DOSCAR_TEXT'],
    ]);

    const initialState: PersistedProjectState = {
      index,
      referenceNodeId: 'Vanilla/relax',
      expandedNodeIds: ['Vanilla'],
      activeNodeId: 'Vanilla/relax',
    };

    const saved = await savePersistedProject(initialState, files, {
      backend: fakeDb.backend,
      fallbackBackend: fallback,
    });

    expect(saved.persisted).toBe(true);
    expect(saved.storageMode).toBe('indexeddb');
    expect(saved.cachedFileCount).toBe(5);
    expect(saved.warnings).toEqual([]);

    // Structure files + lightweight electronic files (KPOINTS/EIGENVAL/DOSCAR) are cached
    expect(fakeDb.storedFiles.has('Vanilla/relax/CONTCAR')).toBe(true);
    expect(fakeDb.storedFiles.has('Vanilla/relax/POSCAR')).toBe(true);
    expect(fakeDb.storedFiles.has('Vanilla/band/KPOINTS')).toBe(true);
    expect(fakeDb.storedFiles.has('Vanilla/band/EIGENVAL')).toBe(true);
    expect(fakeDb.storedFiles.has('Vanilla/dos/DOSCAR')).toBe(true);

    // PROCAR, OUTCAR, INCAR are strictly never persisted into IndexedDB
    expect(fakeDb.storedFiles.has('Vanilla/band/PROCAR')).toBe(false);
    expect(fakeDb.storedFiles.has('Vanilla/relax/OUTCAR')).toBe(false);
    expect(fakeDb.storedFiles.has('Vanilla/relax/INCAR')).toBe(false);

    // Reload metadata + cached texts cleanly
    const loaded = await loadPersistedProject({
      backend: fakeDb.backend,
      fallbackBackend: fallback,
    });
    expect(loaded.warning).toBeNull();
    expect(loaded.storageMode).toBe('indexeddb');
    expect(loaded.state?.referenceNodeId).toBe('Vanilla/relax');
    expect(loaded.state?.expandedNodeIds).toEqual(['Vanilla']);
    expect(loaded.state?.activeNodeId).toBe('Vanilla/relax');

    // Non-cached metadata stays intact inside `meta`, while cached flags match stored records
    const relaxNode = findProjectNodeById(loaded.state!.index.rootNodes, 'Vanilla/relax');
    const bandNode = findProjectNodeById(loaded.state!.index.rootNodes, 'Vanilla/band');
    const dosNode = findProjectNodeById(loaded.state!.index.rootNodes, 'Vanilla/dos');
    expect(relaxNode?.calculation?.roleFlags.hasEnergy).toBe(true);
    expect(relaxNode?.calculation?.roleFlags.hasConfig).toBe(true);
    expect(
      relaxNode?.calculation?.structureFiles.every((entry) => entry.cached === true),
    ).toBe(true);
    expect(
      relaxNode?.calculation?.files.find((f) => f.name === 'OUTCAR')?.cached,
    ).toBe(false);
    expect(
      bandNode?.calculation?.files.find((f) => f.name === 'EIGENVAL')?.cached,
    ).toBe(true);
    expect(
      bandNode?.calculation?.files.find((f) => f.name === 'PROCAR')?.cached,
    ).toBe(false);
    expect(
      dosNode?.calculation?.files.find((f) => f.name === 'DOSCAR')?.cached,
    ).toBe(true);

    const contcarText = await loadCachedProjectFile('Vanilla/relax/CONTCAR', {
      backend: fakeDb.backend,
      fallbackBackend: fallback,
    });
    const doscarText = await loadCachedProjectFile('Vanilla/dos/DOSCAR', {
      backend: fakeDb.backend,
      fallbackBackend: fallback,
    });
    expect(contcarText).toBe('CONTCAR_TEXT');
    expect(doscarText).toBe('DOSCAR_TEXT');
  });

  it('skips structure files exceeding the 2 MB per-file cap and marks them cached: false', async () => {
    const index = scanProjectFiles(
      [
        { path: 'Cell/small/CONTCAR', size: 120 },
        { path: 'Cell/huge/CONTCAR', size: MAX_CACHED_FILE_BYTES + 1024 },
      ],
      { projectName: 'Cell', sourceType: 'folder' },
    );

    const fakeDb = createFakeIndexedDbBackend();
    const fallback = createMemoryProjectStorage();

    const saved = await savePersistedProject(
      {
        index,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
      },
      new Map([['small/CONTCAR', 'SMALL_CONTCAR']]),
      { backend: fakeDb.backend, fallbackBackend: fallback },
    );

    expect(saved.cachedFileCount).toBe(1);
    expect(saved.skippedOversizeCount).toBe(1);
    expect(saved.warnings).toContain('size-limit-skipped');

    const smallNode = findProjectNodeById(saved.state.index.rootNodes, 'small');
    const hugeNode = findProjectNodeById(saved.state.index.rootNodes, 'huge');
    expect(smallNode?.calculation?.structureFiles[0]?.cached).toBe(true);
    expect(hugeNode?.calculation?.structureFiles[0]?.cached).toBe(false);
  });

  it('prioritizes primary structures before secondary files when enforcing the total cache budget (Q3)', async () => {
    const index = scanProjectFiles(
      [
        { path: 'Batch/A/CONTCAR', size: 40 },
        { path: 'Batch/A/POSCAR', size: 40 },
        { path: 'Batch/B/CONTCAR', size: 40 },
        { path: 'Batch/B/POSCAR', size: 40 },
      ],
      { projectName: 'Batch', sourceType: 'zip' },
    );

    // Total budget of 100 bytes fits both primary CONTCARs (80 bytes) but neither secondary POSCAR
    const plan = planStructureCacheSelection(index, {
      maxFileBytes: 100,
      maxTotalBytes: 100,
    });
    expect(plan.selected.map((item) => item.entry.relativePath)).toEqual([
      'A/CONTCAR',
      'B/CONTCAR',
    ]);
    expect(plan.skippedBudgetCount).toBe(2);

    const fakeDb = createFakeIndexedDbBackend();
    const fallback = createMemoryProjectStorage();

    const saved = await savePersistedProject(
      {
        index,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
      },
      new Map([
        ['A/CONTCAR', 'A'.repeat(40)],
        ['A/POSCAR', 'a'.repeat(40)],
        ['B/CONTCAR', 'B'.repeat(40)],
        ['B/POSCAR', 'b'.repeat(40)],
      ]),
      {
        backend: fakeDb.backend,
        fallbackBackend: fallback,
        maxFileBytes: 100,
        maxTotalBytes: 100,
      },
    );

    expect(saved.cachedFileCount).toBe(2);
    expect(saved.skippedBudgetCount).toBe(2);
    expect(saved.warnings).toContain('budget-limit-reached');
    expect(fakeDb.storedFiles.has('A/CONTCAR')).toBe(true);
    expect(fakeDb.storedFiles.has('B/CONTCAR')).toBe(true);
    expect(fakeDb.storedFiles.has('A/POSCAR')).toBe(false);
    expect(fakeDb.storedFiles.has('B/POSCAR')).toBe(false);

    const nodeA = findProjectNodeById(saved.state.index.rootNodes, 'A');
    expect(
      nodeA?.calculation?.structureFiles.find((f) => f.name === 'CONTCAR')?.cached,
    ).toBe(true);
    expect(
      nodeA?.calculation?.structureFiles.find((f) => f.name === 'POSCAR')?.cached,
    ).toBe(false);
  });

  it('gracefully degrades to in-memory cache on QuotaExceededError without throwing', async () => {
    const index = scanProjectFiles([{ path: 'Proj/relax/CONTCAR', size: 24 }], {
      projectName: 'Proj',
      sourceType: 'zip',
    });

    const quotaDb = createFakeIndexedDbBackend({ throwQuotaOnSave: true });
    const fallback = createMemoryProjectStorage();

    const saved = await savePersistedProject(
      {
        index,
        referenceNodeId: 'relax',
        expandedNodeIds: [],
        activeNodeId: 'relax',
      },
      new Map([['relax/CONTCAR', 'MEMORY_FALLBACK_CONTCAR']]),
      { backend: quotaDb.backend, fallbackBackend: fallback },
    );

    expect(saved.persisted).toBe(false);
    expect(saved.storageMode).toBe('memory');
    expect(saved.warnings).toContain('quota-exceeded');
    expect(saved.cachedFileCount).toBe(1);

    // Subsequent reads recover seamlessly from the in-memory fallback
    const loaded = await loadPersistedProject({
      backend: quotaDb.backend,
      fallbackBackend: fallback,
    });
    expect(loaded.storageMode).toBe('memory');
    expect(loaded.state?.referenceNodeId).toBe('relax');

    const text = await loadCachedProjectFile('relax/CONTCAR', {
      backend: quotaDb.backend,
      fallbackBackend: fallback,
    });
    expect(text).toBe('MEMORY_FALLBACK_CONTCAR');
  });

  it('handles disabled/unavailable IndexedDB gracefully with memory fallback', async () => {
    const index = scanProjectFiles([{ path: 'Proj/relax/POSCAR', size: 18 }], {
      projectName: 'Proj',
      sourceType: 'folder',
    });

    const blockedDb = createFakeIndexedDbBackend({ throwUnavailable: true });
    const fallback = createMemoryProjectStorage();

    const saved = await savePersistedProject(
      {
        index,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
      },
      new Map([['relax/POSCAR', 'POSCAR_IN_MEMORY']]),
      { backend: blockedDb.backend, fallbackBackend: fallback },
    );

    expect(saved.storageMode).toBe('memory');
    expect(saved.warnings).toContain('idb-unavailable');

    const loaded = await loadPersistedProject({
      backend: blockedDb.backend,
      fallbackBackend: fallback,
    });
    expect(loaded.storageMode).toBe('memory');
    expect(loaded.warning).toBe('idb-unavailable');
    expect(loaded.state?.index.name).toBe('Proj');
  });

  it('updates UI metadata without touching cached files and clears all stores on reset', async () => {
    const index = scanProjectFiles(
      [
        { path: 'Study/Vanilla/CONTCAR', size: 20 },
        { path: 'Study/Sn/CONTCAR', size: 20 },
      ],
      { projectName: 'Study', sourceType: 'zip' },
    );

    const fakeDb = createFakeIndexedDbBackend();
    const fallback = createMemoryProjectStorage();

    await savePersistedProject(
      {
        index,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
      },
      new Map([
        ['Vanilla/CONTCAR', 'VANILLA_DATA'],
        ['Sn/CONTCAR', 'SN_DATA'],
      ]),
      { backend: fakeDb.backend, fallbackBackend: fallback },
    );

    const uiResult = await updatePersistedProjectUiState(
      {
        referenceNodeId: 'Vanilla',
        expandedNodeIds: ['Vanilla', 'Sn'],
        activeNodeId: 'Sn',
      },
      { backend: fakeDb.backend, fallbackBackend: fallback },
    );
    expect(uiResult.updated).toBe(true);
    expect(uiResult.warning).toBeNull();

    const afterUpdate = await loadPersistedProject({
      backend: fakeDb.backend,
      fallbackBackend: fallback,
    });
    expect(afterUpdate.state?.referenceNodeId).toBe('Vanilla');
    expect(afterUpdate.state?.expandedNodeIds).toEqual(['Vanilla', 'Sn']);
    expect(afterUpdate.state?.activeNodeId).toBe('Sn');
    expect(
      await loadCachedProjectFile('Sn/CONTCAR', {
        backend: fakeDb.backend,
        fallbackBackend: fallback,
      }),
    ).toBe('SN_DATA');

    await clearPersistedProject({
      backend: fakeDb.backend,
      fallbackBackend: fallback,
    });

    const afterClear = await loadPersistedProject({
      backend: fakeDb.backend,
      fallbackBackend: fallback,
    });
    expect(afterClear.state).toBeNull();
    expect(
      await loadCachedProjectFile('Sn/CONTCAR', {
        backend: fakeDb.backend,
        fallbackBackend: fallback,
      }),
    ).toBeNull();
  });

  it('skips electronic files above 4 MB and prioritizes structures before Tier 3 electronic files under the shared budget', async () => {
    const index = scanProjectFiles(
      [
        { path: 'Study/Mat/relax/CONTCAR', size: 40 },
        { path: 'Study/Mat/relax/POSCAR', size: 40 },
        { path: 'Study/Mat/band/KPOINTS', size: 30 },
        { path: 'Study/Mat/band/EIGENVAL', size: 50 },
        { path: 'Study/Mat/band/PROCAR', size: 10 },
        { path: 'Study/Mat/dos/DOSCAR', size: MAX_CACHED_ELECTRONIC_FILE_BYTES + 128 },
      ],
      { projectName: 'Study', sourceType: 'zip' },
    );

    // Budget = 115 bytes fits Tier 1 CONTCAR (40) + Tier 2 POSCAR (40) + Tier 3 KPOINTS (30) = 110 bytes,
    // skips EIGENVAL (50, budget), skips huge DOSCAR (> 4 MB), and completely ignores PROCAR
    const plan = planStructureCacheSelection(index, {
      maxFileBytes: MAX_CACHED_FILE_BYTES,
      maxElectronicFileBytes: MAX_CACHED_ELECTRONIC_FILE_BYTES,
      maxTotalBytes: 115,
    });

    expect(plan.selected.map((item) => item.entry.relativePath)).toEqual([
      'Mat/relax/CONTCAR',
      'Mat/relax/POSCAR',
      'Mat/band/KPOINTS',
    ]);
    expect(plan.selected.map((item) => item.tier)).toEqual([
      'primary-structure',
      'secondary-structure',
      'electronic',
    ]);
    expect(plan.skippedOversizeCount).toBe(1);
    expect(plan.skippedBudgetCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// M10.5 Phase 2 Tests: IndexedDB v1 -> v2, Handles, LRU Electronic Cache,
// Mock FileSystemDirectoryHandle / ZIP Handle Streaming & scanDirectoryHandle
// ---------------------------------------------------------------------------

function makeSampleDosPayload(nGrid: number, eFermi: number): DosData {
  return {
    spinMode: 1,
    nGrid,
    eFermi,
    energies: new Float64Array(Array.from({ length: nGrid }, (_, i) => -4 + i * 0.1)),
    totalUp: new Float32Array(Array.from({ length: nGrid }, (_, i) => i * 0.5)),
    totalDown: null,
    hasPartial: false,
    speciesNames: [],
    orbitalLabels: [],
    orbitalBasis: null,
    partialUp: null,
    partialDown: null,
  };
}

/**
 * Minimal in-memory `IDBFactory` double that simulates an existing v1 database
 * upgrading to v2 via `onupgradeneeded`, preserving v1 store contents intact.
 */
function createFakeIdbFactory(initialV1?: {
  meta?: PersistedProjectState;
  files?: CachedProjectFileRecord[];
}): {
  readonly factory: IDBFactory;
  readonly stores: Map<string, Map<string, unknown>>;
  getVersion: () => number;
} {
  let version = initialV1 ? 1 : 0;
  const stores = new Map<string, Map<string, unknown>>();
  const keyPaths = new Map<string, string | null>();

  if (initialV1) {
    const metaStore = new Map<string, unknown>();
    if (initialV1.meta) metaStore.set(PROJECT_CACHE_META_KEY, initialV1.meta);
    stores.set(PROJECT_CACHE_META_STORE, metaStore);
    keyPaths.set(PROJECT_CACHE_META_STORE, null);

    const filesStore = new Map<string, unknown>();
    for (const file of initialV1.files ?? []) {
      filesStore.set(file.path, file);
    }
    stores.set(PROJECT_CACHE_FILES_STORE, filesStore);
    keyPaths.set(PROJECT_CACHE_FILES_STORE, 'path');
  }

  const makeRequest = <T>(compute: () => T): IDBRequest<T> => {
    const req: {
      result?: T;
      error: DOMException | null;
      onsuccess: ((ev: Event) => void) | null;
      onerror: ((ev: Event) => void) | null;
    } = {
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      try {
        req.result = compute();
        req.onsuccess?.({} as Event);
      } catch (err) {
        req.error = err as DOMException;
        req.onerror?.({} as Event);
      }
    });
    return req as unknown as IDBRequest<T>;
  };

  const db = {
    get objectStoreNames() {
      const names = Array.from(stores.keys());
      return {
        contains: (name: string) => stores.has(name),
        length: names.length,
        item: (idx: number) => names[idx] ?? null,
      } as unknown as DOMStringList;
    },
    createObjectStore(name: string, options?: IDBObjectStoreParameters) {
      if (!stores.has(name)) {
        stores.set(name, new Map());
        keyPaths.set(name, typeof options?.keyPath === 'string' ? options.keyPath : null);
      }
      return {} as IDBObjectStore;
    },
    transaction(_storeNames: string | string[]) {
      const tx: {
        oncomplete: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
        onabort: ((ev: Event) => void) | null;
        error: DOMException | null;
        objectStore: (name: string) => IDBObjectStore;
      } = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        error: null,
        objectStore(name: string) {
          const map = stores.get(name);
          if (!map) {
            throw new Error(`Object store "${name}" does not exist.`);
          }
          const kp = keyPaths.get(name) ?? null;
          return {
            get: (key: string) => makeRequest(() => map.get(key)),
            getAll: () => makeRequest(() => Array.from(map.values())),
            put: (value: unknown, explicitKey?: string) => {
              const key =
                kp && value && typeof value === 'object'
                  ? String((value as Record<string, unknown>)[kp])
                  : String(explicitKey ?? '');
              map.set(key, value);
              return makeRequest(() => key);
            },
            delete: (key: string) => {
              map.delete(key);
              return makeRequest(() => undefined);
            },
            clear: () => {
              map.clear();
              return makeRequest(() => undefined);
            },
          } as unknown as IDBObjectStore;
        },
      };
      queueMicrotask(() => {
        queueMicrotask(() => {
          tx.oncomplete?.({} as Event);
        });
      });
      return tx as unknown as IDBTransaction;
    },
  } as unknown as IDBDatabase;

  const factory = {
    open(_name: string, requestedVersion?: number) {
      const req: {
        result: IDBDatabase;
        error: DOMException | null;
        onupgradeneeded: ((ev: IDBVersionChangeEvent) => void) | null;
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
        onblocked: ((ev: Event) => void) | null;
      } = {
        result: db,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        const targetVersion = requestedVersion ?? 1;
        if (targetVersion > version) {
          version = targetVersion;
          req.onupgradeneeded?.({} as IDBVersionChangeEvent);
        }
        req.onsuccess?.({} as Event);
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return {
    factory,
    stores,
    getVersion: () => version,
  };
}

function makeMockFile(
  name: string,
  content: string | Uint8Array,
  options?: { lastModified?: number; onSlice?: (start: number, end: number) => void },
): FileSystemFileLike {
  const bytes =
    typeof content === 'string' ? new TextEncoder().encode(content) : content;
  const lastModified = options?.lastModified ?? 1710000000000;

  return {
    name,
    size: bytes.byteLength,
    lastModified,
    async text() {
      return new TextDecoder('utf-8').decode(bytes);
    },
    async arrayBuffer() {
      return bytes.slice().buffer;
    },
    slice(start = 0, end = bytes.byteLength) {
      const clampedStart = Math.max(0, Math.min(bytes.byteLength, start));
      const clampedEnd = Math.max(clampedStart, Math.min(bytes.byteLength, end));
      options?.onSlice?.(clampedStart, clampedEnd);
      const sub = bytes.slice(clampedStart, clampedEnd);
      return {
        async arrayBuffer() {
          return sub.buffer;
        },
        async text() {
          return new TextDecoder('utf-8').decode(sub);
        },
        stream() {
          return new ReadableStream<Uint8Array>({
            start(controller) {
              if (sub.byteLength > 0) controller.enqueue(sub);
              controller.close();
            },
          });
        },
      };
    },
    stream() {
      const chunkSize = 16;
      let offset = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes.byteLength) {
            controller.close();
            return;
          }
          const next = Math.min(bytes.byteLength, offset + chunkSize);
          controller.enqueue(bytes.slice(offset, next));
          offset = next;
        },
      });
    },
  };
}

function makeMockFileHandle(
  name: string,
  fileOrFactory: FileSystemFileLike | (() => Promise<FileSystemFileLike>),
  permission?: {
    initial?: FileSystemPermissionState;
    afterRequest?: FileSystemPermissionState;
  },
): FileSystemFileHandleLike & { readonly getFileSpy: ReturnType<typeof vi.fn> } {
  let perm: FileSystemPermissionState = permission?.initial ?? 'granted';
  const getFileSpy = vi.fn(async () =>
    typeof fileOrFactory === 'function' ? fileOrFactory() : fileOrFactory,
  );
  return {
    kind: 'file',
    name,
    getFileSpy,
    getFile: getFileSpy,
    async queryPermission() {
      return perm;
    },
    async requestPermission() {
      perm = permission?.afterRequest ?? 'granted';
      return perm;
    },
  };
}

function makeMockDirectoryHandle(
  name: string,
  children: Readonly<Record<string, FileSystemHandleLike>>,
  permission?: {
    initial?: FileSystemPermissionState;
    afterRequest?: FileSystemPermissionState;
  },
): FileSystemDirectoryHandleLike {
  let perm: FileSystemPermissionState = permission?.initial ?? 'granted';
  return {
    kind: 'directory',
    name,
    async *entries() {
      for (const [entryName, handle] of Object.entries(children)) {
        yield [entryName, handle] as [string, FileSystemHandleLike];
      }
    },
    async getDirectoryHandle(childName: string) {
      const target = children[childName];
      if (!target || target.kind !== 'directory') {
        throw new Error(`Directory "${childName}" not found`);
      }
      return target as FileSystemDirectoryHandleLike;
    },
    async getFileHandle(childName: string) {
      const target = children[childName];
      if (!target || target.kind !== 'file') {
        throw new Error(`File "${childName}" not found`);
      }
      return target as FileSystemFileHandleLike;
    },
    async queryPermission() {
      return perm;
    },
    async requestPermission() {
      perm = permission?.afterRequest ?? 'granted';
      return perm;
    },
  };
}

/**
 * Build a minimal valid STORED ZIP archive in memory for testing `zip-file` handles.
 */
function buildStoredZipBytes(entries: Readonly<Record<string, string>>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  const entriesList = Object.entries(entries);
  for (const [path, text] of entriesList) {
    const nameBytes = encoder.encode(path);
    const dataBytes = encoder.encode(text);

    const localHeader = new Uint8Array(30 + nameBytes.length + dataBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // STORE
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);
    localHeader.set(dataBytes, 30 + nameBytes.length);
    localParts.push(localHeader);

    const cdHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true); // STORE
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cdHeader.set(nameBytes, 46);
    cdParts.push(cdHeader);

    offset += localHeader.length;
  }

  const cdOffset = offset;
  const cdSize = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entriesList.length, true);
  ev.setUint16(10, entriesList.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const totalLen = cdOffset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of [...localParts, ...cdParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

describe('M10.5 Phase 2: IndexedDB v2/v3 upgrade, handles, LRU electronic cache, and scanDirectoryHandle', () => {
  it('upgrades existing IndexedDB v1 database to v3 without losing meta/files and enables projects + handles + electronic_cache stores', async () => {
    expect(PROJECT_CACHE_DB_VERSION).toBe(3);
    expect(MAX_ELECTRONIC_CACHE_ENTRY_BYTES).toBe(30 * 1024 * 1024);
    expect(MAX_ELECTRONIC_CACHE_TOTAL_BYTES).toBe(80 * 1024 * 1024);
    expect(MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO).toBe(0.25);

    const v1Index = scanProjectFiles([{ path: 'Legacy/relax/CONTCAR', size: 64 }], {
      projectName: 'Legacy',
      sourceType: 'zip',
    });
    const v1Meta: PersistedProjectState = {
      index: v1Index,
      referenceNodeId: 'relax',
      expandedNodeIds: [],
      activeNodeId: 'relax',
    };

    const fakeIdb = createFakeIdbFactory({
      meta: v1Meta,
      files: [{ path: 'relax/CONTCAR', text: 'V1_CONTCAR_TEXT', size: 15 }],
    });
    const backend = createIndexedDbProjectStorage(fakeIdb.factory)!;
    const fallback = createMemoryProjectStorage();

    // Opening triggers v1 -> v3 upgrade while keeping existing meta & files intact
    const loaded = await loadPersistedProject({ backend, fallbackBackend: fallback });
    expect(fakeIdb.getVersion()).toBe(3);
    expect(fakeIdb.stores.has(PROJECT_CACHE_PROJECTS_STORE)).toBe(true);
    expect(fakeIdb.stores.has(PROJECT_CACHE_HANDLES_STORE)).toBe(true);
    expect(fakeIdb.stores.has(PROJECT_CACHE_ELECTRONIC_STORE)).toBe(true);
    expect(loaded.state?.index.name).toBe('Legacy');
    expect(await loadCachedProjectFile('relax/CONTCAR', { backend, fallbackBackend: fallback })).toBe(
      'V1_CONTCAR_TEXT',
    );

    // Save and reload an active directory handle + binary electronic cache entry
    const mockDir = makeMockDirectoryHandle('VASP_CsPbBr3', {}, { initial: 'prompt' });
    const persistedHandle = await persistActiveProjectHandle('directory', mockDir, {
      backend,
      fallbackBackend: fallback,
      savedAt: 1710000100000,
    });
    expect(persistedHandle.saved).toBe(true);

    const restored = await restorePersistedProjectHandle({ backend, fallbackBackend: fallback });
    expect(restored.record?.name).toBe('VASP_CsPbBr3');
    expect(restored.record?.kind).toBe('directory');
    expect(restored.permission).toBe('prompt');

    const cacheKey = buildElectronicCacheKey('K', 'v1');
    const savedCache = await saveElectronicCacheEntry(
      cacheKey,
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(10, 2.75),
        fermi: {
          eFermi: 2.75,
          source: 'sibling-doscar',
          sourceLabel: 'K/dos/DOSCAR',
          nonScfWarning: false,
        },
      },
      {
        backend,
        fallbackBackend: fallback,
        estimateStorage: async () => ({ usage: 0, quota: 2 * 1024 * 1024 * 1024 }),
      },
    );
    expect(savedCache.saved).toBe(true);
    expect(savedCache.warning).toBeNull();

    const loadedCache = await loadElectronicCacheEntry(cacheKey, {
      backend,
      fallbackBackend: fallback,
    });
    expect(loadedCache.data?.dos?.eFermi).toBe(2.75);
    expect(loadedCache.data?.dos?.energies).toBeInstanceOf(Float64Array);
  });

  it('enforces 30 MB per-entry cap, 80 MB / 25% remaining-space budget, LRU eviction, and QuotaExceededError degradation', async () => {
    // 25% of remaining space (40 MB remaining -> 10 MB cap < 80 MB)
    const constrainedBudget = await computeEffectiveElectronicCacheBudget({
      estimateStorage: async () => ({
        usage: 60 * 1024 * 1024,
        quota: 100 * 1024 * 1024,
      }),
    });
    expect(constrainedBudget).toBe(10 * 1024 * 1024);

    // Plenty of remaining space -> capped at 80 MB
    const cappedBudget = await computeEffectiveElectronicCacheBudget({
      estimateStorage: async () => ({
        usage: 0,
        quota: 4 * 1024 * 1024 * 1024,
      }),
    });
    expect(cappedBudget).toBe(MAX_ELECTRONIC_CACHE_TOTAL_BYTES);

    const backend = createMemoryProjectStorage();
    const fallback = createMemoryProjectStorage();
    let clock = 1000;
    const now = () => {
      clock += 100;
      return clock;
    };

    // Each payload has nGrid = 400 -> ~5.3 KB
    const makeInput = (ef: number) => ({
      band: null,
      projected: null,
      dos: makeSampleDosPayload(400, ef),
      fermi: { eFermi: ef, source: 'sibling-doscar' as const, sourceLabel: null, nonScfWarning: false },
    });

    // Entry exceeding maxEntryBytes is skipped cleanly
    const tooLarge = await saveElectronicCacheEntry('huge::1', makeInput(1.0), {
      backend,
      fallbackBackend: fallback,
      maxEntryBytes: 1024,
      maxTotalElectronicBytes: 100_000,
      estimateStorage: async () => null,
      now,
    });
    expect(tooLarge.saved).toBe(false);
    expect(tooLarge.warning).toBe('size-limit-skipped');

    // Budget fits 2 entries (~12 KB) but not 3 (~16 KB)
    const budget = 12_500;
    const resA = await saveElectronicCacheEntry('A::1', makeInput(1.1), {
      backend,
      fallbackBackend: fallback,
      maxTotalElectronicBytes: budget,
      estimateStorage: async () => null,
      now,
    });
    const resB = await saveElectronicCacheEntry('B::1', makeInput(2.2), {
      backend,
      fallbackBackend: fallback,
      maxTotalElectronicBytes: budget,
      estimateStorage: async () => null,
      now,
    });
    expect(resA.saved).toBe(true);
    expect(resB.saved).toBe(true);

    // Touch A so B becomes the least-recently-used entry
    const hitA = await loadElectronicCacheEntry('A::1', {
      backend,
      fallbackBackend: fallback,
      now,
    });
    expect(hitA.data?.fermi?.eFermi).toBe(1.1);

    // Writing C evicts B (oldest lastAccessedAt) and keeps A + C
    const resC = await saveElectronicCacheEntry('C::1', makeInput(3.3), {
      backend,
      fallbackBackend: fallback,
      maxTotalElectronicBytes: budget,
      estimateStorage: async () => null,
      now,
    });
    expect(resC.saved).toBe(true);
    expect(resC.evictedKeys).toEqual(['B::1']);

    expect((await loadElectronicCacheEntry('A::1', { backend, fallbackBackend: fallback })).data?.fermi?.eFermi).toBe(1.1);
    expect((await loadElectronicCacheEntry('B::1', { backend, fallbackBackend: fallback })).data).toBeNull();
    expect((await loadElectronicCacheEntry('C::1', { backend, fallbackBackend: fallback })).data?.fermi?.eFermi).toBe(3.3);

    // QuotaExceededError on write degrades cleanly without throwing
    const quotaBackend: ProjectStorageBackend = {
      ...createMemoryProjectStorage(),
      mode: 'indexeddb',
      async putElectronicCache(_record: ElectronicCacheRecord) {
        const err = new Error('Quota full');
        err.name = 'QuotaExceededError';
        throw err;
      },
    };
    const quotaRes = await saveElectronicCacheEntry('D::1', makeInput(4.4), {
      backend: quotaBackend,
      fallbackBackend: fallback,
      estimateStorage: async () => null,
    });
    expect(quotaRes.saved).toBe(false);
    expect(quotaRes.warning).toBe('quota-exceeded');

    // DataCloneError when persisting an uncloneable handle degrades gracefully
    const uncloneableBackend: ProjectStorageBackend = {
      ...createMemoryProjectStorage(),
      mode: 'indexeddb',
      async saveHandle(_record: PersistedProjectHandleRecord) {
        const err = new Error('Cannot clone handle');
        err.name = 'DataCloneError';
        throw err;
      },
    };
    const mockDir = makeMockDirectoryHandle('Proj', {});
    const cloneRes = await savePersistedProjectHandle(
      { key: 'active', kind: 'directory', handle: mockDir, name: 'Proj', savedAt: 1 },
      { backend: uncloneableBackend, fallbackBackend: fallback },
    );
    expect(cloneRes.saved).toBe(false);
    expect(cloneRes.warning).toBe('handle-uncloneable');
  });

  it('supports handle-light cacheMode (structures only) and clears stale handles + electronic_cache on new project or clear', async () => {
    const index = scanProjectFiles(
      [
        { path: 'Study/K/relax/CONTCAR', size: 120 },
        { path: 'Study/K/band/KPOINTS', size: 220 },
        { path: 'Study/K/band/EIGENVAL', size: 42_000 },
        { path: 'Study/K/band/PROCAR', size: 5_000_000 },
        { path: 'Study/K/dos/DOSCAR', size: 180_000 },
      ],
      { projectName: 'Study', sourceType: 'folder' },
    );

    const lightPlan = planStructureCacheSelection(index, { cacheMode: 'handle-light' });
    expect(lightPlan.selected.map((i) => i.entry.relativePath)).toEqual(['K/relax/CONTCAR']);

    const backend = createMemoryProjectStorage();
    const fallback = createMemoryProjectStorage();

    // Seed active handle and electronic cache
    const mockDir = makeMockDirectoryHandle('Study', {});
    await savePersistedProjectHandle(
      { key: 'active', kind: 'directory', handle: mockDir, name: 'Study', savedAt: 10 },
      { backend, fallbackBackend: fallback },
    );
    await saveElectronicCacheEntry(
      'K::sig',
      { band: null, projected: null, dos: makeSampleDosPayload(5, 1.5), fermi: null },
      { backend, fallbackBackend: fallback, estimateStorage: async () => null },
    );

    // Handle-mounted save with preserveHandle: true keeps active handle while skipping electronic text files
    const savedHandleLight = await savePersistedProject(
      { index, referenceNodeId: null, expandedNodeIds: [], activeNodeId: null },
      new Map([
        ['K/relax/CONTCAR', 'CONTCAR_LIGHT'],
        ['K/band/EIGENVAL', 'EIGENVAL_SHOULD_SKIP'],
        ['K/dos/DOSCAR', 'DOSCAR_SHOULD_SKIP'],
      ]),
      {
        backend,
        fallbackBackend: fallback,
        cacheMode: 'handle-light',
        preserveHandle: true,
        preserveElectronicCache: false,
      },
    );
    expect(savedHandleLight.cachedFileCount).toBe(1);
    expect(await loadCachedProjectFile('K/dos/DOSCAR', { backend, fallbackBackend: fallback })).toBeNull();
    expect((await loadPersistedProjectHandle({ backend, fallbackBackend: fallback })).record?.name).toBe('Study');
    // Stale electronic cache was cleared
    expect((await loadElectronicCacheEntry('K::sig', { backend, fallbackBackend: fallback })).data).toBeNull();

    // Importing a brand-new project (default preserveHandle: false) clears old handle too
    await savePersistedProject(
      { index, referenceNodeId: null, expandedNodeIds: [], activeNodeId: null },
      new Map([['K/relax/CONTCAR', 'CONTCAR_NEW']]),
      { backend, fallbackBackend: fallback },
    );
    expect((await loadPersistedProjectHandle({ backend, fallbackBackend: fallback })).record).toBeNull();

    // clearPersistedProject clears all stores including handle and electronic_cache
    await savePersistedProjectHandle(
      { key: 'active', kind: 'directory', handle: mockDir, name: 'Study', savedAt: 20 },
      { backend, fallbackBackend: fallback },
    );
    await saveElectronicCacheEntry(
      'K::sig2',
      { band: null, projected: null, dos: makeSampleDosPayload(5, 1.8), fermi: null },
      { backend, fallbackBackend: fallback, estimateStorage: async () => null },
    );
    await clearPersistedProject({ backend, fallbackBackend: fallback });
    expect((await loadPersistedProjectHandle({ backend, fallbackBackend: fallback })).record).toBeNull();
    expect((await loadElectronicCacheEntry('K::sig2', { backend, fallbackBackend: fallback })).data).toBeNull();
  });

  it('handles permission transitions, zero-filter pickers, scanDirectoryHandle blacklist short-circuiting, KPOINTS sniffing, and 256 KB OUTCAR tail / PROCAR streaming', async () => {
    // Capability detection & zero-extension-filter pickers
    const mockDirForPicker = makeMockDirectoryHandle(
      'Proj',
      {},
      { initial: 'prompt', afterRequest: 'granted' },
    );
    const validZipBytes = buildStoredZipBytes({
      'Proj/band/EIGENVAL': 'ZIP_EIGENVAL',
      'Proj/scf/OUTCAR': `${'x'.repeat(200)} E-fermi : 4.3210`,
    });
    const validZipHandle = makeMockFileHandle(
      'study.zip',
      makeMockFile('study.zip', validZipBytes),
    );
    const nonZipHandle = makeMockFileHandle(
      'POSCAR',
      makeMockFile('POSCAR', 'CsPbBr3\n1.0\n'),
    );

    const openFilePickerSpy = vi.fn(async (opts?: Record<string, unknown>) => {
      // Strictly verify zero `types` or extension restriction options
      expect(opts?.types).toBeUndefined();
      return [validZipHandle];
    });
    const pickerHost = {
      showDirectoryPicker: vi.fn(async () => mockDirForPicker),
      showOpenFilePicker: openFilePickerSpy,
    };

    expect(supportsDirectoryHandlePicker(pickerHost)).toBe(true);
    expect(supportsFileHandlePicker(pickerHost)).toBe(true);
    expect(supportsDirectoryHandlePicker({})).toBe(false);

    const pickedDir = await pickProjectDirectoryHandle(pickerHost);
    expect(pickedDir?.name).toBe('Proj');
    expect(await queryHandlePermission(pickedDir)).toBe('prompt');
    expect(await requestHandlePermission(pickedDir)).toBe('granted');
    expect(await queryHandlePermission(pickedDir)).toBe('granted');
    expect(await queryHandlePermission(null)).toBe('none');

    const pickedZip = await pickProjectZipFileHandle(pickerHost);
    expect(pickedZip?.name).toBe('study.zip');
    expect(openFilePickerSpy).toHaveBeenCalledTimes(1);

    // Reject non-ZIP files via magic bytes check
    await expect(
      pickProjectZipFileHandle({
        showOpenFilePicker: async () => [nonZipHandle],
      }),
    ).rejects.toBeInstanceOf(HandleStorageError);

    // Verify zip-file handle streaming and tail text reading
    expect(
      await readHandleFileText({ kind: 'zip-file', handle: validZipHandle }, 'Proj/band/EIGENVAL'),
    ).toBe('ZIP_EIGENVAL');
    expect(
      await readHandleFileTailText(
        { kind: 'zip-file', handle: validZipHandle },
        'Proj/scf/OUTCAR',
        64,
      ),
    ).toContain('E-fermi : 4.3210');

    // Mock directory tree for scanDirectoryHandle + streaming + tail slice tests
    const wavecarHandle = makeMockFileHandle('WAVECAR', async () => {
      throw new Error('getFile MUST NEVER be called on WAVECAR');
    });
    const chgcarHandle = makeMockFileHandle('CHGCAR', async () => {
      throw new Error('getFile MUST NEVER be called on CHGCAR');
    });
    const brokenFileHandle = makeMockFileHandle('BROKEN_FILE', async () => {
      throw new Error('EACCES permission denied');
    });

    const lineModeKpoints = makeMockFile(
      'KPOINTS',
      'k-points along high symmetry lines\n20\nLine-mode\nrec\n0 0 0 ! G\n',
      { lastModified: 1710000500000 },
    );
    const meshKpoints = makeMockFile('KPOINTS', 'Automatic mesh\n0\nGamma\n4 4 4\n0 0 0\n');
    expect(detectKpointsLineModeHeader('Header\n20\nLine-mode\n')).toBe(true);
    expect(detectKpointsLineModeHeader('Header\n0\nGamma\n')).toBe(false);

    // 512 KB OUTCAR verifying only the final 256 KB is sliced
    const outcarSize = 512 * 1024;
    const outcarBytes = new Uint8Array(outcarSize);
    outcarBytes.fill(0x20); // spaces
    const tailMarker = new TextEncoder().encode(' E-fermi :   3.9876     XC(G=0): -4.1\n');
    outcarBytes.set(tailMarker, outcarSize - tailMarker.length);
    const sliceCalls: Array<[number, number]> = [];
    const outcarFile = makeMockFile('OUTCAR', outcarBytes, {
      onSlice: (start, end) => sliceCalls.push([start, end]),
    });

    const procarContent = 'PROCAR lm decomposed\n# of k-points: 2\n';
    const procarFile = makeMockFile('PROCAR', procarContent);

    const brokenDirHandle: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name: 'unreadable_sub',
      async queryPermission() {
        return 'granted';
      },
      async requestPermission() {
        return 'granted';
      },
      entries() {
        return {
          [Symbol.asyncIterator]() {
            return {
              async next() {
                throw new Error('EACCES directory read failed');
              },
            };
          },
        };
      },
      async getDirectoryHandle() {
        throw new Error('Not found');
      },
      async getFileHandle() {
        throw new Error('Not found');
      },
    };

    const bandKpointsHandle = makeMockFileHandle('KPOINTS', lineModeKpoints);
    const scfKpointsHandle = makeMockFileHandle('KPOINTS', meshKpoints);
    const bandPoscarHandle = makeMockFileHandle(
      'POSCAR',
      makeMockFile('POSCAR', 'CsPbBr3\n1.0\n'),
    );

    const rootDir = makeMockDirectoryHandle('VASP_Test', {
      '.git': makeMockDirectoryHandle('.git', {
        HEAD: makeMockFileHandle('HEAD', async () => {
          throw new Error('Should never enter .git');
        }),
      }),
      unreadable_sub: brokenDirHandle,
      band: makeMockDirectoryHandle('band', {
        POSCAR: bandPoscarHandle,
        EIGENVAL: makeMockFileHandle('EIGENVAL', makeMockFile('EIGENVAL', 'EIGENVAL_BODY')),
        PROCAR: makeMockFileHandle('PROCAR', procarFile),
        KPOINTS: bandKpointsHandle,
        WAVECAR: wavecarHandle,
        CHGCAR: chgcarHandle,
        BROKEN_FILE: brokenFileHandle,
      }),
      scf: makeMockDirectoryHandle('scf', {
        POSCAR: makeMockFileHandle('POSCAR', makeMockFile('POSCAR', 'CsPbBr3\n1.0\n')),
        KPOINTS: scfKpointsHandle,
        OUTCAR: makeMockFileHandle('OUTCAR', outcarFile),
      }),
    });

    // Fast default scan skips getFile() across explicit band/scf folders
    const scanResult = await scanDirectoryHandle(rootDir);
    expect(scanResult.ignoredLargeFileCount).toBe(1);
    expect(scanResult.index.ignoredLargeFileCount).toBe(1);
    expect(scanResult.skippedErrorCount).toBe(1);
    expect(wavecarHandle.getFileSpy).not.toHaveBeenCalled();
    expect(chgcarHandle.getFileSpy).not.toHaveBeenCalled();
    expect(bandPoscarHandle.getFileSpy).not.toHaveBeenCalled();
    expect(bandKpointsHandle.getFileSpy).not.toHaveBeenCalled();
    expect(scfKpointsHandle.getFileSpy).not.toHaveBeenCalled();

    const bandNode = findProjectNodeById(scanResult.index.rootNodes, 'band')!;
    expect(bandNode.calculation?.roleFlags.hasWavecar).toBe(true);
    expect(bandNode.calculation?.wavecarFile?.relativePath).toBe('band/WAVECAR');
    expect(bandNode.calculation?.wavecarFile?.sizeKnown).toBe(false);
    expect(bandNode.calculation?.files.some((f) => f.name === 'WAVECAR')).toBe(false);
    const bandKpoints = bandNode.calculation?.files.find((f) => f.name === 'KPOINTS');
    expect(bandKpoints?.sizeKnown).toBe(false);
    expect(bandKpoints?.size).toBe(0);

    // Targeted probePaths probes ONLY requested files (filling real size + lastModified)
    const probedResult = await scanDirectoryHandle(rootDir, {
      probePaths: ['band/KPOINTS', 'band/BROKEN_FILE'],
    });
    expect(bandKpointsHandle.getFileSpy).toHaveBeenCalledTimes(1);
    expect(scfKpointsHandle.getFileSpy).not.toHaveBeenCalled();
    expect(bandPoscarHandle.getFileSpy).not.toHaveBeenCalled();
    expect(probedResult.skippedErrorCount).toBe(2); // unreadable_sub + probed BROKEN_FILE
    const probedBandNode = findProjectNodeById(probedResult.index.rootNodes, 'band')!;
    const probedBandKpoints = probedBandNode.calculation?.files.find(
      (f) => f.name === 'KPOINTS',
    );
    expect(probedBandKpoints?.sizeKnown).toBe(true);
    expect(probedBandKpoints?.lastModified).toBe(1710000500000);

    // OUTCAR tail read must slice strictly [size - 256 KB, size]
    const outcarTail = await readHandleFileTailText(
      { kind: 'directory', handle: rootDir },
      'scf/OUTCAR',
    );
    expect(outcarTail).toContain('E-fermi :   3.9876');
    expect(sliceCalls).toEqual([[outcarSize - DEFAULT_HANDLE_TAIL_BYTES, outcarSize]]);

    // PROCAR streaming read collects full zero-copy stream chunks
    const streamedChunks: Uint8Array[] = [];
    for await (const chunk of readHandleFileStream(
      { kind: 'directory', handle: rootDir },
      'band/PROCAR',
    )) {
      streamedChunks.push(chunk);
    }
    const merged = new Uint8Array(streamedChunks.reduce((s, c) => s + c.byteLength, 0));
    let pos = 0;
    for (const c of streamedChunks) {
      merged.set(c, pos);
      pos += c.byteLength;
    }
    expect(new TextDecoder('utf-8').decode(merged)).toBe(procarContent);
  });

  it('supports handle-lazy zero pre-extraction and read-through single-file caching without rewriting meta', async () => {
    const index = scanProjectFiles(
      [
        { path: 'Study/relax/CONTCAR', size: 120 },
        { path: 'Study/relax/POSCAR', size: 110 },
        { path: 'Study/scf/POSCAR', size: 100 },
        { path: 'Study/band/EIGENVAL', size: 800 },
      ],
      { projectName: 'Study', sourceType: 'zip' },
    );

    // 1. handle-lazy plans zero upfront files
    const lazyPlan = planStructureCacheSelection(index, { cacheMode: 'handle-lazy' });
    expect(lazyPlan.selected).toHaveLength(0);
    expect(lazyPlan.plannedBytes).toBe(0);

    const primary = createMemoryProjectStorage();
    const fallback = createMemoryProjectStorage();
    const updateMetaSpy = vi.spyOn(primary, 'updateMeta');

    const saved = await savePersistedProject(
      {
        index,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
      },
      new Map([['relax/CONTCAR', 'SHOULD_NOT_BE_PRECACHED']]),
      {
        backend: primary,
        fallbackBackend: fallback,
        cacheMode: 'handle-lazy',
      },
    );
    expect(saved.cachedFileCount).toBe(0);
    expect(await loadCachedProjectFile('relax/CONTCAR', { backend: primary, fallbackBackend: fallback })).toBeNull();
    const relaxNode = findProjectNodeById(saved.state.index.rootNodes, 'relax')!;
    expect(relaxNode.calculation?.files.every((f) => f.cached === false)).toBe(true);

    // 2. Read-through single-file write populates `files` store ONLY (zero meta rewrites)
    const contcarText = 'CsPbBr3\n1.0\n5.8 0 0\n0 5.8 0\n0 0 5.8\nCs\n1\nDirect\n0 0 0\n';
    const rt1 = await cacheSingleProjectFile('relax/CONTCAR', contcarText, {
      backend: primary,
      fallbackBackend: fallback,
      maxFileBytes: 100,
      maxTotalBytes: 120,
    });
    expect(rt1.cached).toBe(true);
    expect(rt1.warning).toBeNull();
    expect(updateMetaSpy).not.toHaveBeenCalled();
    expect(
      await loadCachedProjectFile('relax/CONTCAR', {
        backend: primary,
        fallbackBackend: fallback,
      }),
    ).toBe(contcarText);

    // 3. Rejects single file exceeding maxFileBytes
    const oversize = await cacheSingleProjectFile('relax/POSCAR', 'X'.repeat(101), {
      backend: primary,
      fallbackBackend: fallback,
      maxFileBytes: 100,
      maxTotalBytes: 500,
    });
    expect(oversize.cached).toBe(false);
    expect(oversize.warning).toBe('size-limit-skipped');

    // 4. Rejects new file exceeding cumulative maxTotalBytes budget
    const overBudget = await cacheSingleProjectFile('scf/POSCAR', 'Y'.repeat(80), {
      backend: primary,
      fallbackBackend: fallback,
      maxFileBytes: 100,
      maxTotalBytes: 120,
    });
    expect(overBudget.cached).toBe(false);
    expect(overBudget.warning).toBe('budget-limit-reached');
    expect(
      await loadCachedProjectFile('scf/POSCAR', {
        backend: primary,
        fallbackBackend: fallback,
      }),
    ).toBeNull();

    // 5. Overwriting an existing cached path replaces its bytes rather than double-counting
    const updatedContcar = 'CsPbBr3_v2\n1.0\n5.82 0 0\n0 5.82 0\n0 0 5.82\nCs\n1\nDirect\n0 0 0\n';
    const overwrite = await cacheSingleProjectFile('relax/CONTCAR', updatedContcar, {
      backend: primary,
      fallbackBackend: fallback,
      maxFileBytes: 100,
      maxTotalBytes: 120,
    });
    expect(overwrite.cached).toBe(true);
    expect(
      await loadCachedProjectFile('relax/CONTCAR', {
        backend: primary,
        fallbackBackend: fallback,
      }),
    ).toBe(updatedContcar);
    expect(updateMetaSpy).not.toHaveBeenCalled();
  });

  it('reuses picked ZIP File snapshot to avoid duplicate getFile calls and bounds handle concurrency to 4', async () => {
    const zipBytes = buildStoredZipBytes({
      'Proj/relax/CONTCAR': 'REUSED_CONTCAR_TEXT',
      'Proj/scf/POSCAR': 'REUSED_POSCAR_TEXT',
    });
    const zipFile = makeMockFile('study.zip', zipBytes);
    const zipHandle = makeMockFileHandle('study.zip', zipFile);

    // Picker returns both handle and preloaded File with only 1 getFile() call
    const picked = await pickProjectZipFileWithHandle({
      showOpenFilePicker: async () => [zipHandle],
    });
    expect(picked).not.toBeNull();
    expect(picked?.handle).toBe(zipHandle);
    expect(picked?.file).toBe(zipFile);
    expect(zipHandle.getFileSpy).toHaveBeenCalledTimes(1);

    // Reading via HandleFileSource.cachedFile invokes 0 additional getFile() calls
    const text1 = await readHandleFileText(
      { kind: 'zip-file', handle: zipHandle, cachedFile: picked!.file },
      'Proj/relax/CONTCAR',
    );
    const text2 = await readHandleFileText(
      { kind: 'zip-file', handle: zipHandle, cachedFile: picked!.file },
      'Proj/scf/POSCAR',
    );
    expect(text1).toBe('REUSED_CONTCAR_TEXT');
    expect(text2).toBe('REUSED_POSCAR_TEXT');
    expect(zipHandle.getFileSpy).toHaveBeenCalledTimes(1);

    // Stale cachedFile read failure automatically refreshes via handle.getFile() once
    const staleFile = makeMockFile('study.zip', new Uint8Array(64));
    const recovered = await readHandleFileText(
      { kind: 'zip-file', handle: zipHandle, cachedFile: staleFile },
      'Proj/relax/CONTCAR',
    );
    expect(recovered).toBe('REUSED_CONTCAR_TEXT');
    expect(zipHandle.getFileSpy).toHaveBeenCalledTimes(2);

    // 4-slot concurrency limiter never exceeds 4 in-flight handle tasks
    const limiter = createHandleConcurrencyLimiter(DEFAULT_HANDLE_READ_CONCURRENCY);
    expect(limiter.maxConcurrency).toBe(4);
    let inFlight = 0;
    let peakInFlight = 0;
    const completedOrder: number[] = [];

    const tasks = Array.from({ length: 12 }, (_, idx) =>
      limiter.run(async () => {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 4));
        inFlight -= 1;
        completedOrder.push(idx);
        return idx * 2;
      }),
    );

    const results = await Promise.all(tasks);
    expect(peakInFlight).toBeLessThanOrEqual(4);
    expect(peakInFlight).toBe(4);
    expect(results).toEqual(Array.from({ length: 12 }, (_, idx) => idx * 2));
    expect(completedOrder).toHaveLength(12);
  });

  it('performs zero getFile() calls across standard multi-stage VASP trees and narrows KPOINTS sniffing to ambiguous flat generic folders', async () => {
    expect(DIR_WALK_CONCURRENCY).toBe(6);

    const allTrackedHandles: Array<{
      readonly label: string;
      readonly handle: FileSystemFileHandleLike & { getFileSpy: ReturnType<typeof vi.fn> };
    }> = [];

    const track = (
      label: string,
      name: string,
      content: string,
      lastModified = 1710000000000,
    ) => {
      const handle = makeMockFileHandle(name, makeMockFile(name, content, { lastModified }));
      allTrackedHandles.push({ label, handle });
      return handle;
    };

    const lineModeText = 'High symmetry path\n20\nLine-mode\nrec\n0 0 0 ! G\n';
    const meshText = 'Auto\n0\nGamma\n4 4 4\n0 0 0\n';

    const standardTree = makeMockDirectoryHandle('VASP_CsPbBr3', {
      Sn: makeMockDirectoryHandle('Sn', {
        conv: makeMockDirectoryHandle('conv', {
          INCAR: track('Sn/conv/INCAR', 'INCAR', 'ENCUT = 400'),
          KPOINTS: track('Sn/conv/KPOINTS', 'KPOINTS', meshText),
          EIGENVAL: track('Sn/conv/EIGENVAL', 'EIGENVAL', 'EIG'),
          POTCAR: track('Sn/conv/POTCAR', 'POTCAR', 'PAW'),
        }),
        relax: makeMockDirectoryHandle('relax', {
          CONTCAR: track('Sn/relax/CONTCAR', 'CONTCAR', 'CsPbBr3\n1.0\n'),
          POSCAR: track('Sn/relax/POSCAR', 'POSCAR', 'CsPbBr3\n1.0\n'),
          INCAR: track('Sn/relax/INCAR', 'INCAR', 'IBRION = 2'),
          KPOINTS: track('Sn/relax/KPOINTS', 'KPOINTS', meshText),
          OUTCAR: track('Sn/relax/OUTCAR', 'OUTCAR', 'E-fermi : 2.1'),
          IBZKPT: track('Sn/relax/IBZKPT', 'IBZKPT', 'IBZKPT'),
        }),
        scf: makeMockDirectoryHandle('scf', {
          POSCAR: track('Sn/scf/POSCAR', 'POSCAR', 'CsPbBr3\n1.0\n'),
          KPOINTS: track('Sn/scf/KPOINTS', 'KPOINTS', meshText),
          EIGENVAL: track('Sn/scf/EIGENVAL', 'EIGENVAL', 'EIG'),
          DOSCAR: track('Sn/scf/DOSCAR', 'DOSCAR', 'DOS'),
          OUTCAR: track('Sn/scf/OUTCAR', 'OUTCAR', 'E-fermi : 2.1'),
        }),
        band: makeMockDirectoryHandle('band', {
          POSCAR: track('Sn/band/POSCAR', 'POSCAR', 'CsPbBr3\n1.0\n'),
          KPOINTS: track('Sn/band/KPOINTS', 'KPOINTS', lineModeText),
          EIGENVAL: track('Sn/band/EIGENVAL', 'EIGENVAL', 'EIG'),
          PROCAR: track('Sn/band/PROCAR', 'PROCAR', 'PROCAR'),
        }),
        dos: makeMockDirectoryHandle('dos', {
          POSCAR: track('Sn/dos/POSCAR', 'POSCAR', 'CsPbBr3\n1.0\n'),
          KPOINTS: track('Sn/dos/KPOINTS', 'KPOINTS', meshText),
          DOSCAR: track('Sn/dos/DOSCAR', 'DOSCAR', 'DOS'),
          OUTCAR: track('Sn/dos/OUTCAR', 'OUTCAR', 'E-fermi : 2.1'),
        }),
        other_generic: makeMockDirectoryHandle('other_generic', {
          // Sibling of explicit band/dos -> must NOT sniff KPOINTS
          EIGENVAL: track('Sn/other_generic/EIGENVAL', 'EIGENVAL', 'EIG'),
          KPOINTS: track('Sn/other_generic/KPOINTS', 'KPOINTS', lineModeText),
        }),
      }),
      bulk: makeMockDirectoryHandle('bulk', {
        K: makeMockDirectoryHandle('K', {
          // Under bulk/ -> must NOT sniff KPOINTS
          POSCAR: track('bulk/K/POSCAR', 'POSCAR', 'CsPbBr3\n1.0\n'),
          EIGENVAL: track('bulk/K/EIGENVAL', 'EIGENVAL', 'EIG'),
          KPOINTS: track('bulk/K/KPOINTS', 'KPOINTS', lineModeText),
        }),
      }),
    });

    const stdResult = await scanDirectoryHandle(standardTree);
    const totalCallsStandard = allTrackedHandles.reduce(
      (sum, item) => sum + item.handle.getFileSpy.mock.calls.length,
      0,
    );
    expect(totalCallsStandard).toBe(0);

    // Structure election and electronic grouping work cleanly on sizeKnown === false entries
    const snRelax = findProjectNodeById(stdResult.index.rootNodes, 'Sn/relax')!;
    expect(snRelax.calculation?.primaryStructurePath).toBe('Sn/relax/CONTCAR');
    expect(snRelax.calculation?.emptyContcarFallback).toBe(false);
    expect(snRelax.calculation?.roleFlags.hasContcar).toBe(true);

    const groups = buildElectronicGroups(stdResult.index);
    const snGroup = groups.find((g) => g.containerNodeId === 'Sn' && g.tier === 'primary');
    expect(snGroup).toBeDefined();
    expect(snGroup?.bandNodeId).toBe('Sn/band');
    expect(snGroup?.dosNodeId).toBe('Sn/dos');
    expect(snGroup?.capabilities.hasBand).toBe(true);
    expect(snGroup?.capabilities.hasDos).toBe(true);
    expect(snGroup?.capabilities.hasProcar).toBe(true);

    // Now test an ambiguous flat generic folder (has EIGENVAL + KPOINTS, NO PROCAR,
    // NOT explicit stage, NOT bulk, parent has NO band/dos) -> ONLY this KPOINTS calls getFile()
    const flatKpoints = makeMockFileHandle(
      'KPOINTS',
      makeMockFile('KPOINTS', lineModeText, { lastModified: 1720000000000 }),
    );
    const flatEigenval = makeMockFileHandle('EIGENVAL', makeMockFile('EIGENVAL', 'EIG'));
    const flatPoscar = makeMockFileHandle('POSCAR', makeMockFile('POSCAR', 'CsPbBr3\n1.0\n'));
    const flatWithProcarKpoints = makeMockFileHandle(
      'KPOINTS',
      makeMockFile('KPOINTS', lineModeText),
    );

    const flatProject = makeMockDirectoryHandle('FlatStudy', {
      SampleA: makeMockDirectoryHandle('SampleA', {
        POSCAR: flatPoscar,
        EIGENVAL: flatEigenval,
        KPOINTS: flatKpoints,
      }),
      SampleB: makeMockDirectoryHandle('SampleB', {
        POSCAR: makeMockFileHandle('POSCAR', makeMockFile('POSCAR', 'CsPbBr3\n1.0\n')),
        EIGENVAL: makeMockFileHandle('EIGENVAL', makeMockFile('EIGENVAL', 'EIG')),
        PROCAR: makeMockFileHandle('PROCAR', makeMockFile('PROCAR', 'PROCAR')),
        KPOINTS: flatWithProcarKpoints,
      }),
    });

    const flatScan = await scanDirectoryHandle(flatProject);
    expect(flatKpoints.getFileSpy).toHaveBeenCalledTimes(1);
    expect(flatEigenval.getFileSpy).not.toHaveBeenCalled();
    expect(flatPoscar.getFileSpy).not.toHaveBeenCalled();
    // SampleB already has PROCAR so KPOINTS sniff is skipped
    expect(flatWithProcarKpoints.getFileSpy).not.toHaveBeenCalled();

    const sampleANode = findProjectNodeById(flatScan.index.rootNodes, 'SampleA')!;
    const sampleAKpoints = sampleANode.calculation?.files.find((f) => f.name === 'KPOINTS');
    expect(sampleAKpoints?.kpointsLineMode).toBe(true);
    expect(sampleAKpoints?.sizeKnown).toBe(true);

    // probePaths works cleanly even when an outer pure container folder gets unwrapped
    const wrappedContcar = makeMockFileHandle(
      'CONTCAR',
      makeMockFile('CONTCAR', 'CONTCAR_BYTES_1234', { lastModified: 1730000000000 }),
    );
    const wrappedPoscar = makeMockFileHandle(
      'POSCAR',
      makeMockFile('POSCAR', 'POSCAR_BYTES'),
    );
    const wrappedRoot = makeMockDirectoryHandle('OuterContainer', {
      VASP_Inner: makeMockDirectoryHandle('VASP_Inner', {
        Sn: makeMockDirectoryHandle('Sn', {
          relax: makeMockDirectoryHandle('relax', {
            CONTCAR: wrappedContcar,
            POSCAR: wrappedPoscar,
          }),
        }),
      }),
    });
    const wrappedScan = await scanDirectoryHandle(wrappedRoot, {
      probePaths: ['Sn/relax/CONTCAR'],
    });
    expect(wrappedContcar.getFileSpy).toHaveBeenCalledTimes(1);
    expect(wrappedPoscar.getFileSpy).not.toHaveBeenCalled();
    const wrappedRelax = findProjectNodeById(wrappedScan.index.rootNodes, 'Sn/relax')!;
    const wrappedContcarEntry = wrappedRelax.calculation?.files.find(
      (f) => f.name === 'CONTCAR',
    );
    expect(wrappedContcarEntry?.sizeKnown).toBe(true);
    expect(wrappedContcarEntry?.size).toBe('CONTCAR_BYTES_1234'.length);
    expect(wrappedContcarEntry?.lastModified).toBe(1730000000000);
  });

  it('resolves true totalBytes in a single getFile() call via openHandleFileStreamWithMeta for directory and ZIP handles', async () => {
    const procarBody = 'PROCAR lm decomposed\n# of k-points: 4 # of bands: 2 # of ions: 2\n';
    const procarHandle = makeMockFileHandle('PROCAR', makeMockFile('PROCAR', procarBody));
    const rootDir = makeMockDirectoryHandle('Proj', {
      band: makeMockDirectoryHandle('band', {
        PROCAR: procarHandle,
      }),
    });

    const dirStream = await openHandleFileStreamWithMeta(
      { kind: 'directory', handle: rootDir },
      'band/PROCAR',
    );
    expect(dirStream.totalBytes).toBe(new TextEncoder().encode(procarBody).byteLength);
    expect(procarHandle.getFileSpy).toHaveBeenCalledTimes(1);

    const dirChunks: Uint8Array[] = [];
    for await (const chunk of dirStream.stream) {
      dirChunks.push(chunk);
    }
    const dirMerged = new Uint8Array(dirChunks.reduce((sum, c) => sum + c.byteLength, 0));
    let dirPos = 0;
    for (const c of dirChunks) {
      dirMerged.set(c, dirPos);
      dirPos += c.byteLength;
    }
    expect(new TextDecoder('utf-8').decode(dirMerged)).toBe(procarBody);

    // ZIP handle returns Central Directory uncompressedSize without re-calling getFile() when cachedFile is valid
    const zipBytes = buildStoredZipBytes({
      'Proj/band/PROCAR': procarBody,
    });
    const zipFile = makeMockFile('study.zip', zipBytes);
    const zipHandle = makeMockFileHandle('study.zip', zipFile);
    const zipStream = await openHandleFileStreamWithMeta(
      { kind: 'zip-file', handle: zipHandle, cachedFile: zipFile },
      'Proj/band/PROCAR',
    );
    expect(zipStream.totalBytes).toBe(new TextEncoder().encode(procarBody).byteLength);
    expect(zipHandle.getFileSpy).toHaveBeenCalledTimes(0);

    const zipChunks: Uint8Array[] = [];
    for await (const chunk of zipStream.stream) {
      zipChunks.push(chunk);
    }
    const zipMerged = new Uint8Array(zipChunks.reduce((sum, c) => sum + c.byteLength, 0));
    let zipPos = 0;
    for (const c of zipChunks) {
      zipMerged.set(c, zipPos);
      zipPos += c.byteLength;
    }
    expect(new TextDecoder('utf-8').decode(zipMerged)).toBe(procarBody);
  });

  it('emits real walking and probing scanDirectoryHandle progress updates', async () => {
    const dir = makeMockDirectoryHandle('Study', {
      Sn: makeMockDirectoryHandle('Sn', {
        relax: makeMockDirectoryHandle('relax', {
          CONTCAR: makeMockFileHandle('CONTCAR', makeMockFile('CONTCAR', 'CsSnBr3\n1.0\n')),
          POSCAR: makeMockFileHandle('POSCAR', makeMockFile('POSCAR', 'CsSnBr3\n1.0\n')),
        }),
        band: makeMockDirectoryHandle('band', {
          EIGENVAL: makeMockFileHandle('EIGENVAL', makeMockFile('EIGENVAL', 'EIG')),
        }),
      }),
    });

    const events: DirectoryScanProgress[] = [];
    await scanDirectoryHandle(dir, {
      probePaths: ['Sn/relax/CONTCAR', 'Sn/band/EIGENVAL'],
      progressIntervalMs: 0,
      onProgress: (progress) => events.push(progress),
    });

    const walkingEvents = events.filter((e) => e.phase === 'walking');
    const probingEvents = events.filter((e) => e.phase === 'probing');
    expect(walkingEvents.length).toBeGreaterThanOrEqual(2);
    expect(walkingEvents[walkingEvents.length - 1]!.scannedDirs).toBeGreaterThanOrEqual(3);
    expect(walkingEvents[walkingEvents.length - 1]!.scannedFiles).toBe(3);

    expect(probingEvents.length).toBeGreaterThanOrEqual(2);
    expect(probingEvents[probingEvents.length - 1]!.totalProbeFiles).toBe(2);
    expect(probingEvents[probingEvents.length - 1]!.probedFiles).toBe(2);
  });

  it('invalidates only electronic_cache entries whose sourcePaths overlap sync-diff changed paths', async () => {
    const backend = createMemoryProjectStorage();
    const fallback = createMemoryProjectStorage();

    await saveElectronicCacheEntry(
      'Sn::proj1::Sn/band/EIGENVAL|Sn/dos/DOSCAR',
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(8, 2.1),
        fermi: null,
        structureFormula: 'CsSnBr3',
      },
      {
        backend,
        fallbackBackend: fallback,
        sourcePaths: ['Sn/band/EIGENVAL', 'Sn/dos/DOSCAR', 'Sn/band/POSCAR'],
        estimateStorage: async () => null,
      },
    );

    await saveElectronicCacheEntry(
      'K::proj1::K/band/EIGENVAL|K/dos/DOSCAR',
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(8, 1.9),
        fermi: null,
        structureFormula: 'CsKBr3',
      },
      {
        backend,
        fallbackBackend: fallback,
        sourcePaths: ['K/band/EIGENVAL', 'K/dos/DOSCAR'],
        estimateStorage: async () => null,
      },
    );

    // Legacy entry without explicit sourcePaths falls back to key-substring matching
    await saveElectronicCacheEntry(
      'Rb::Rb/dos/DOSCAR:1024:100',
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(8, 2.4),
        fermi: null,
      },
      {
        backend,
        fallbackBackend: fallback,
        estimateStorage: async () => null,
      },
    );

    const invalidated = await invalidateElectronicCacheByPaths(
      ['Sn/dos/DOSCAR', 'Rb/dos/DOSCAR'],
      { backend, fallbackBackend: fallback },
    );

    expect([...invalidated].sort()).toEqual([
      'Rb::Rb/dos/DOSCAR:1024:100',
      'Sn::proj1::Sn/band/EIGENVAL|Sn/dos/DOSCAR',
    ]);

    expect(
      (await loadElectronicCacheEntry('Sn::proj1::Sn/band/EIGENVAL|Sn/dos/DOSCAR', { backend, fallbackBackend: fallback })).data,
    ).toBeNull();
    expect(
      (await loadElectronicCacheEntry('Rb::Rb/dos/DOSCAR:1024:100', { backend, fallbackBackend: fallback })).data,
    ).toBeNull();
    // Unrelated K entry survives intact with structureFormula preserved
    const kEntry = await loadElectronicCacheEntry('K::proj1::K/band/EIGENVAL|K/dos/DOSCAR', {
      backend,
      fallbackBackend: fallback,
    });
    expect(kEntry.data?.dos?.eFermi).toBe(1.9);
    expect(kEntry.data?.structureFormula).toBe('CsKBr3');
  });

  it('auto-reconnects and invalidates cached file sizes when IDBDatabase fires onversionchange or onclose', async () => {
    const stores = new Map<string, Map<string, unknown>>();
    const keyPaths = new Map<string, string | null>();
    let version = 0;
    let openCount = 0;
    let filesGetAllCount = 0;

    interface ClosableFakeDb {
      readonly db: IDBDatabase;
      readonly closeSpy: ReturnType<typeof vi.fn>;
      triggerVersionChange: () => void;
      triggerClose: () => void;
    }

    const instances: ClosableFakeDb[] = [];

    const makeRequest = <T>(compute: () => T): IDBRequest<T> => {
      const req: {
        result?: T;
        error: DOMException | null;
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
      } = {
        error: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        try {
          req.result = compute();
          req.onsuccess?.({} as Event);
        } catch (err) {
          req.error = err as DOMException;
          req.onerror?.({} as Event);
        }
      });
      return req as unknown as IDBRequest<T>;
    };

    const createDbInstance = (): ClosableFakeDb => {
      let closed = false;
      const closeSpy = vi.fn(() => {
        closed = true;
      });
      const dbObj: {
        onversionchange: ((ev: IDBVersionChangeEvent) => void) | null;
        onclose: ((ev: Event) => void) | null;
        close: () => void;
        readonly objectStoreNames: DOMStringList;
        createObjectStore: (name: string, options?: IDBObjectStoreParameters) => IDBObjectStore;
        transaction: (storeNames: string | string[]) => IDBTransaction;
      } = {
        onversionchange: null,
        onclose: null,
        close: closeSpy,
        get objectStoreNames() {
          const names = Array.from(stores.keys());
          return {
            contains: (name: string) => stores.has(name),
            length: names.length,
            item: (idx: number) => names[idx] ?? null,
          } as unknown as DOMStringList;
        },
        createObjectStore(name: string, options?: IDBObjectStoreParameters) {
          if (!stores.has(name)) {
            stores.set(name, new Map());
            keyPaths.set(name, typeof options?.keyPath === 'string' ? options.keyPath : null);
          }
          return {} as IDBObjectStore;
        },
        transaction(_storeNames: string | string[]) {
          if (closed) {
            throw new DOMException('The database connection is closing.', 'InvalidStateError');
          }
          const tx: {
            oncomplete: ((ev: Event) => void) | null;
            onerror: ((ev: Event) => void) | null;
            onabort: ((ev: Event) => void) | null;
            error: DOMException | null;
            objectStore: (name: string) => IDBObjectStore;
          } = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            error: null,
            objectStore(name: string) {
              const map = stores.get(name);
              if (!map) {
                throw new Error(`Object store "${name}" does not exist.`);
              }
              const kp = keyPaths.get(name) ?? null;
              return {
                get: (key: string) => makeRequest(() => map.get(key)),
                getAll: () =>
                  makeRequest(() => {
                    if (name === PROJECT_CACHE_FILES_STORE) {
                      filesGetAllCount += 1;
                    }
                    return Array.from(map.values());
                  }),
                put: (value: unknown, explicitKey?: string) => {
                  const key =
                    kp && value && typeof value === 'object'
                      ? String((value as Record<string, unknown>)[kp])
                      : String(explicitKey ?? '');
                  map.set(key, value);
                  return makeRequest(() => key);
                },
                delete: (key: string) => {
                  map.delete(key);
                  return makeRequest(() => undefined);
                },
                clear: () => {
                  map.clear();
                  return makeRequest(() => undefined);
                },
              } as unknown as IDBObjectStore;
            },
          };
          queueMicrotask(() => {
            queueMicrotask(() => {
              tx.oncomplete?.({} as Event);
            });
          });
          return tx as unknown as IDBTransaction;
        },
      };

      const entry: ClosableFakeDb = {
        db: dbObj as unknown as IDBDatabase,
        closeSpy,
        triggerVersionChange() {
          dbObj.onversionchange?.({} as IDBVersionChangeEvent);
        },
        triggerClose() {
          closed = true;
          dbObj.onclose?.({} as Event);
        },
      };
      instances.push(entry);
      return entry;
    };

    const factory = {
      open(_name: string, requestedVersion?: number) {
        openCount += 1;
        const instance = createDbInstance();
        const req: {
          result: IDBDatabase;
          error: DOMException | null;
          onupgradeneeded: ((ev: IDBVersionChangeEvent) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = {
          result: instance.db,
          error: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          const targetVersion = requestedVersion ?? 1;
          if (targetVersion > version) {
            version = targetVersion;
            req.onupgradeneeded?.({} as IDBVersionChangeEvent);
          }
          req.onsuccess?.({} as Event);
        });
        return req as unknown as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;

    const backend = createIndexedDbProjectStorage(factory)!;
    const index = scanProjectFiles([{ path: 'Proj/relax/CONTCAR', size: 20 }], {
      projectName: 'Proj',
      sourceType: 'zip',
    });
    const state: PersistedProjectState = {
      index,
      referenceNodeId: null,
      expandedNodeIds: [],
      activeNodeId: 'relax',
    };

    await backend.saveProject(state, [{ path: 'relax/CONTCAR', text: 'CONTCAR_V1', size: 10 }]);
    expect(openCount).toBe(1);
    expect(await backend.listFileRecordsMeta?.()).toEqual([{ path: 'relax/CONTCAR', size: 10 }]);
    // saveProject seeded cachedFileSizesByPath so listFileRecordsMeta needed 0 getAll scans
    expect(filesGetAllCount).toBe(0);

    // Simulate cross-tab versionchange: must proactively close db1 and clear cachedFileSizesByPath
    const db1 = instances[0]!;
    db1.triggerVersionChange();
    expect(db1.closeSpy).toHaveBeenCalledTimes(1);

    // Subsequent transaction must automatically open db2 and re-read files store without InvalidStateError
    expect(await backend.listFileRecordsMeta?.()).toEqual([{ path: 'relax/CONTCAR', size: 10 }]);
    expect(openCount).toBe(2);
    expect(filesGetAllCount).toBe(1);
    expect((await backend.loadMeta())?.index.name).toBe('Proj');
    expect(openCount).toBe(2);

    // Simulate browser-initiated unexpected close: must clear dbPromise and cachedFileSizesByPath
    const db2 = instances[1]!;
    db2.triggerClose();

    expect(await backend.listFileRecordsMeta?.()).toEqual([{ path: 'relax/CONTCAR', size: 10 }]);
    expect(openCount).toBe(3);
    expect(filesGetAllCount).toBe(2);
    expect(await backend.getFileText('relax/CONTCAR')).toBe('CONTCAR_V1');
    expect(openCount).toBe(3);
  });
});

describe('v1.2 Phase 1: IndexedDB v3 multi-project registry, v2->v3 atomic migration, isolation, and dynamic LRU accounting', () => {
  function createV2UpgradeableFakeIdb(seed: {
    readonly meta: PersistedProjectState;
    readonly files: readonly CachedProjectFileRecord[];
    readonly handle?: PersistedProjectHandleRecord;
    readonly electronic?: readonly ElectronicCacheRecord[];
  }) {
    const stores = new Map<string, Map<string, unknown>>();
    const keyPaths = new Map<string, string | null>();
    let version = 2;

    const metaMap = new Map<string, unknown>([[PROJECT_CACHE_META_KEY, seed.meta]]);
    const filesMap = new Map<string, unknown>();
    for (const f of seed.files) {
      filesMap.set(f.path, { ...f });
    }
    const handlesMap = new Map<string, unknown>();
    if (seed.handle) {
      handlesMap.set(seed.handle.key, { ...seed.handle });
    }
    const electronicMap = new Map<string, unknown>();
    for (const e of seed.electronic ?? []) {
      electronicMap.set(e.key, { ...e });
    }

    stores.set(PROJECT_CACHE_META_STORE, metaMap);
    keyPaths.set(PROJECT_CACHE_META_STORE, null);
    stores.set(PROJECT_CACHE_FILES_STORE, filesMap);
    keyPaths.set(PROJECT_CACHE_FILES_STORE, 'path');
    stores.set(PROJECT_CACHE_HANDLES_STORE, handlesMap);
    keyPaths.set(PROJECT_CACHE_HANDLES_STORE, 'key');
    stores.set(PROJECT_CACHE_ELECTRONIC_STORE, electronicMap);
    keyPaths.set(PROJECT_CACHE_ELECTRONIC_STORE, 'key');

    const makeReq = <T,>(executor: () => T): IDBRequest<T> => {
      const req: {
        result: T | undefined;
        error: DOMException | null;
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
      } = { result: undefined, error: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        try {
          req.result = executor();
          req.onsuccess?.({} as Event);
        } catch (err) {
          req.error = err as DOMException;
          req.onerror?.({} as Event);
        }
      });
      return req as unknown as IDBRequest<T>;
    };

    const makeTransaction = (deferComplete: boolean): IDBTransaction => {
      const tx: {
        oncomplete: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
        onabort: ((ev: Event) => void) | null;
        error: DOMException | null;
        objectStore: (name: string) => IDBObjectStore;
      } = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        error: null,
        objectStore(name: string) {
          const map = stores.get(name);
          if (!map) throw new Error(`Missing object store ${name}`);
          const kp = keyPaths.get(name) ?? null;
          return {
            get: (key: string) => makeReq(() => map.get(key)),
            getAll: () => makeReq(() => Array.from(map.values())),
            put: (value: unknown, explicitKey?: string) => {
              const key =
                kp && value && typeof value === 'object'
                  ? String((value as Record<string, unknown>)[kp])
                  : String(explicitKey ?? '');
              map.set(key, value);
              return makeReq(() => key);
            },
            delete: (key: string) => {
              map.delete(key);
              return makeReq(() => undefined);
            },
            clear: () => {
              map.clear();
              return makeReq(() => undefined);
            },
          } as unknown as IDBObjectStore;
        },
      };
      if (deferComplete) {
        queueMicrotask(() => {
          queueMicrotask(() => {
            tx.oncomplete?.({} as Event);
          });
        });
      }
      return tx as unknown as IDBTransaction;
    };

    const db = {
      objectStoreNames: {
        contains: (name: string) => stores.has(name),
      },
      createObjectStore(name: string, options?: IDBObjectStoreParameters) {
        if (!stores.has(name)) {
          stores.set(name, new Map());
          keyPaths.set(name, typeof options?.keyPath === 'string' ? options.keyPath : null);
        }
        return {} as IDBObjectStore;
      },
      transaction() {
        return makeTransaction(true);
      },
      close() {},
      onversionchange: null,
      onclose: null,
    } as unknown as IDBDatabase;

    const factory = {
      open(_name: string, requestedVersion?: number) {
        const upgradeTx = makeTransaction(false);
        const req: {
          result: IDBDatabase;
          error: DOMException | null;
          transaction: IDBTransaction | null;
          onupgradeneeded: ((ev: IDBVersionChangeEvent) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
          onerror: ((ev: Event) => void) | null;
          onblocked: ((ev: Event) => void) | null;
        } = {
          result: db,
          error: null,
          transaction: upgradeTx,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          const targetVersion = requestedVersion ?? 1;
          const oldVersion = version;
          if (targetVersion > version) {
            version = targetVersion;
            req.onupgradeneeded?.({ oldVersion, newVersion: targetVersion } as IDBVersionChangeEvent);
          }
          // Flush chained upgrade microtasks before firing onsuccess (simulating real IDB versionchange tx commit)
          setTimeout(() => {
            req.transaction = null;
            req.onsuccess?.({} as Event);
          }, 10);
        });
        return req as unknown as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;

    return { factory, stores, getVersion: () => version };
  }

  it('migrates legacy v2 single-project database atomically to v3 preserving meta, files, handles, and electronic_cache', async () => {
    const legacyIndex = scanProjectFiles(
      [
        { path: 'LegacyV2/relax/CONTCAR', size: 22 },
        { path: 'LegacyV2/dos/DOSCAR', size: 40 },
      ],
      { projectName: 'LegacyV2', sourceType: 'folder' },
    );
    const legacyMeta: PersistedProjectState = {
      index: legacyIndex,
      referenceNodeId: 'relax',
      expandedNodeIds: ['relax'],
      activeNodeId: 'relax',
    };
    const mockDir = makeMockDirectoryHandle('LegacyV2', {}, { initial: 'prompt' });
    const legacyHandle: PersistedProjectHandleRecord = {
      key: 'active',
      kind: 'directory',
      name: 'LegacyV2',
      handle: mockDir,
      savedAt: 1_710_000_000_000,
    };
    const encodedLegacy = encodeElectronicCachePayload({
      band: null,
      projected: null,
      dos: makeSampleDosPayload(8, 1.25),
      fermi: {
        eFermi: 1.25,
        source: 'sibling-doscar',
        sourceLabel: 'dos/DOSCAR',
        nonScfWarning: false,
      },
      savedAt: 1_710_000_000_100,
    });
    const legacyElectronic: ElectronicCacheRecord = {
      key: buildElectronicCacheKey('LegacyV2', 'v2-sig'),
      payload: encodedLegacy,
      approxBytes: 1200,
      savedAt: 1_710_000_000_100,
      lastAccessedAt: 1_710_000_000_200,
      sourcePaths: ['dos/DOSCAR'],
    };

    const fakeV2 = createV2UpgradeableFakeIdb({
      meta: legacyMeta,
      files: [{ path: 'relax/CONTCAR', text: 'LEGACY_V2_CONTCAR_TEXT', size: 22 }],
      handle: legacyHandle,
      electronic: [legacyElectronic],
    });

    const backend = createIndexedDbProjectStorage(fakeV2.factory)!;
    const fallback = createMemoryProjectStorage();

    // First load triggers atomic v2 -> v3 migration
    const loaded = await loadPersistedProject({ backend, fallbackBackend: fallback });
    expect(fakeV2.getVersion()).toBe(3);
    expect(loaded.state?.index.id).toBe(legacyIndex.id);
    expect(loaded.state?.index.name).toBe('LegacyV2');

    // Active project pointer & registry entry created accurately
    expect(await getActiveProjectId({ backend, fallbackBackend: fallback })).toBe(legacyIndex.id);
    const listed = await listRegisteredProjects({ backend, fallbackBackend: fallback });
    expect(listed.projects).toHaveLength(1);
    const migratedEntry = listed.projects[0]!;
    expect(migratedEntry.projectId).toBe(legacyIndex.id);
    expect(migratedEntry.sourceKind).toBe('directory-handle');
    expect(migratedEntry.hasPersistedHandle).toBe(true);
    expect(migratedEntry.cachedFileBytes).toBe(22);
    expect(migratedEntry.cachedElectronicBytes).toBe(1200);

    // Legacy 'active' keys migrated to project-scoped keys
    expect(fakeV2.stores.get(PROJECT_CACHE_META_STORE)?.has(PROJECT_CACHE_META_KEY)).toBe(false);
    expect(fakeV2.stores.get(PROJECT_CACHE_META_STORE)?.get(PROJECT_CACHE_ACTIVE_PROJECT_KEY)).toEqual(
      { projectId: legacyIndex.id },
    );
    expect(fakeV2.stores.get(PROJECT_CACHE_HANDLES_STORE)?.has('active')).toBe(false);
    expect(fakeV2.stores.get(PROJECT_CACHE_HANDLES_STORE)?.has(legacyIndex.id)).toBe(true);

    // Migrated file & handle remain seamlessly readable via public v3 API
    expect(
      await loadCachedProjectFile('relax/CONTCAR', {
        backend,
        fallbackBackend: fallback,
        projectId: legacyIndex.id,
      }),
    ).toBe('LEGACY_V2_CONTCAR_TEXT');

    const restoredHandle = await restorePersistedProjectHandle({
      backend,
      fallbackBackend: fallback,
      projectId: legacyIndex.id,
    });
    expect(restoredHandle.record?.name).toBe('LegacyV2');
    expect(restoredHandle.record?.projectId).toBe(legacyIndex.id);

    // Migrated electronic record has projectId backfilled
    const migratedElec = fakeV2.stores
      .get(PROJECT_CACHE_ELECTRONIC_STORE)
      ?.get(legacyElectronic.key) as ElectronicCacheRecord | undefined;
    expect(migratedElec?.projectId).toBe(legacyIndex.id);
  });

  it('isolates multiple projects with identical relative paths, orders registry by lastOpenedAt, and supports cache-only clear vs full project removal', async () => {
    const backend = createMemoryProjectStorage();

    const indexA = scanProjectFiles([{ path: 'MatA/relax/CONTCAR', size: 20 }], {
      projectName: 'MatA',
      sourceType: 'folder',
    });
    const indexB = scanProjectFiles([{ path: 'MatB/relax/CONTCAR', size: 24 }], {
      projectName: 'MatB',
      sourceType: 'zip',
    });

    await savePersistedProject(
      {
        index: indexA,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: 'relax',
      },
      new Map([['relax/CONTCAR', 'CONTCAR_FROM_PROJECT_A']]),
      {
        backend,
        sourceKind: 'directory-handle',
        rootPathLabel: 'MatA',
        now: () => 10_000,
      },
    );
    const dirHandleA = makeMockDirectoryHandle('MatA', {}, { initial: 'granted' });
    await persistActiveProjectHandle('directory', dirHandleA, {
      backend,
      projectId: indexA.id,
      savedAt: 10_001,
    });

    await savePersistedProject(
      {
        index: indexB,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: 'relax',
      },
      new Map([['relax/CONTCAR', 'CONTCAR_FROM_PROJECT_B']]),
      {
        backend,
        sourceKind: 'zip-upload',
        rootPathLabel: 'MatB.zip',
        now: () => 20_000,
      },
    );

    // Identical relative path 'relax/CONTCAR' stays strictly isolated per projectId
    expect(
      await loadCachedProjectFile('relax/CONTCAR', { backend, projectId: indexA.id }),
    ).toBe('CONTCAR_FROM_PROJECT_A');
    expect(
      await loadCachedProjectFile('relax/CONTCAR', { backend, projectId: indexB.id }),
    ).toBe('CONTCAR_FROM_PROJECT_B');

    // Registry sorted by lastOpenedAt desc (B then A)
    let listed = await listRegisteredProjects({ backend });
    expect(listed.projects.map((p) => p.projectId)).toEqual([indexB.id, indexA.id]);
    expect(await getActiveProjectId({ backend })).toBe(indexB.id);

    // Touching A via setActiveProjectId promotes A to top of registry
    await setActiveProjectId(indexA.id, { backend, now: () => 30_000 });
    listed = await listRegisteredProjects({ backend });
    expect(listed.projects.map((p) => p.projectId)).toEqual([indexA.id, indexB.id]);
    expect(await getActiveProjectId({ backend })).toBe(indexA.id);

    // Add electronic cache entries for both A and B
    const elecKeyA = buildElectronicCacheKey('A', 'sigA');
    const elecKeyB = buildElectronicCacheKey('B', 'sigB');
    const estimateStorage = async () => ({ usage: 0, quota: 4 * 1024 * 1024 * 1024 });
    await saveElectronicCacheEntry(
      elecKeyA,
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(8, 1.5),
        fermi: { eFermi: 1.5, source: 'sibling-doscar', sourceLabel: 'DOSCAR', nonScfWarning: false },
      },
      { backend, projectId: indexA.id, sourcePaths: ['dos/DOSCAR'], estimateStorage },
    );
    await saveElectronicCacheEntry(
      elecKeyB,
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(8, 2.5),
        fermi: { eFermi: 2.5, source: 'sibling-doscar', sourceLabel: 'DOSCAR', nonScfWarning: false },
      },
      { backend, projectId: indexB.id, sourcePaths: ['dos/DOSCAR'], estimateStorage },
    );

    // Clear cache only for A -> clears A's files + electronic_cache, keeps A's registry, meta, handle, and B untouched
    const clearedA = await clearProjectCacheData(indexA.id, { backend });
    expect(clearedA.cleared).toBe(true);
    expect(
      await loadCachedProjectFile('relax/CONTCAR', { backend, projectId: indexA.id }),
    ).toBeNull();
    expect(
      (await loadElectronicCacheEntry(elecKeyA, { backend, projectId: indexA.id })).data,
    ).toBeNull();
    // A's meta, handle, and registry survive
    expect((await loadPersistedProject({ backend, projectId: indexA.id })).state?.index.id).toBe(
      indexA.id,
    );
    expect(
      (await restorePersistedProjectHandle({ backend, projectId: indexA.id })).record?.name,
    ).toBe('MatA');
    // B's files & electronic cache remain intact
    expect(
      await loadCachedProjectFile('relax/CONTCAR', { backend, projectId: indexB.id }),
    ).toBe('CONTCAR_FROM_PROJECT_B');
    expect(
      (await loadElectronicCacheEntry(elecKeyB, { backend, projectId: indexB.id })).data,
    ).not.toBeNull();

    // Registry metadata patch updates name/rootPathLabel cleanly
    const updatedMeta = await updateProjectRegistryMetadata(
      indexA.id,
      { name: 'MatA_Renamed' },
      { backend },
    );
    expect(updatedMeta?.name).toBe('MatA_Renamed');
    expect(updatedMeta?.cachedFileBytes).toBe(0);
    expect(updatedMeta?.cachedElectronicBytes).toBe(0);

    // Remove active project A -> cleans all stores for A and falls back activeProjectId to B
    const removedA = await removePersistedProject(indexA.id, { backend });
    expect(removedA.removed).toBe(true);
    expect(removedA.nextActiveProjectId).toBe(indexB.id);
    expect(await getActiveProjectId({ backend })).toBe(indexB.id);
    expect((await loadPersistedProject({ backend, projectId: indexA.id })).state).toBeNull();
    expect(
      (await restorePersistedProjectHandle({ backend, projectId: indexA.id })).record,
    ).toBeNull();

    // Remove last remaining project B -> nextActiveProjectId becomes null
    const removedB = await removePersistedProject(indexB.id, { backend });
    expect(removedB.removed).toBe(true);
    expect(removedB.nextActiveProjectId).toBeNull();
    expect((await listRegisteredProjects({ backend })).projects).toHaveLength(0);
  });

  it('tracks live cachedFileBytes / cachedElectronicBytes across saves, cross-project LRU evictions, and path invalidation', async () => {
    const backend = createMemoryProjectStorage();
    const indexOld = scanProjectFiles([{ path: 'OldProj/relax/CONTCAR', size: 120 }], {
      projectName: 'OldProj',
      sourceType: 'folder',
    });
    const indexActive = scanProjectFiles([{ path: 'ActiveProj/relax/CONTCAR', size: 120 }], {
      projectName: 'ActiveProj',
      sourceType: 'folder',
    });

    await savePersistedProject(
      { index: indexOld, referenceNodeId: null, expandedNodeIds: [], activeNodeId: null },
      new Map([['relax/CONTCAR', 'A'.repeat(120)]]),
      { backend, now: () => 1_000 },
    );
    await savePersistedProject(
      { index: indexActive, referenceNodeId: null, expandedNodeIds: [], activeNodeId: null },
      new Map([['relax/CONTCAR', 'B'.repeat(120)]]),
      { backend, now: () => 2_000 },
    );

    const estimateGenerous = async () => ({ usage: 0, quota: 4 * 1024 * 1024 * 1024 });
    const oldElecKey = buildElectronicCacheKey('OldProj', 'elec1');
    const activeElecKey = buildElectronicCacheKey('ActiveProj', 'elec2');

    await saveElectronicCacheEntry(
      oldElecKey,
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(40, 1.0),
        fermi: { eFermi: 1.0, source: 'sibling-doscar', sourceLabel: 'DOSCAR', nonScfWarning: false },
      },
      {
        backend,
        projectId: indexOld.id,
        sourcePaths: ['dos/DOSCAR'],
        estimateStorage: estimateGenerous,
        now: () => 2_100,
      },
    );
    await saveElectronicCacheEntry(
      activeElecKey,
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(40, 2.0),
        fermi: { eFermi: 2.0, source: 'sibling-doscar', sourceLabel: 'DOSCAR', nonScfWarning: false },
      },
      {
        backend,
        projectId: indexActive.id,
        sourcePaths: ['dos/DOSCAR'],
        estimateStorage: estimateGenerous,
        now: () => 2_200,
      },
    );

    const quotaBefore = await computeProjectCacheQuotaSummary({
      backend,
      estimateStorage: estimateGenerous,
    });
    expect(quotaBefore.projectCount).toBe(2);
    expect(quotaBefore.usedFileBytes).toBe(240);
    expect(quotaBefore.usedElectronicBytes).toBeGreaterThan(0);
    expect(quotaBefore.effectiveFileBudgetBytes).toBe(
      Math.min(2 * MAX_PROJECT_CACHE_BYTES, MAX_GLOBAL_PROJECT_CACHE_BYTES),
    );
    expect(quotaBefore.effectiveElectronicBudgetBytes).toBe(
      Math.min(2 * MAX_ELECTRONIC_CACHE_TOTAL_BYTES, MAX_GLOBAL_ELECTRONIC_CACHE_BYTES),
    );

    // Trigger cross-project LRU eviction by writing a second entry for ActiveProj under tight budget
    const activeElecKey2 = buildElectronicCacheKey('ActiveProj', 'elec3');
    const entrySize = quotaBefore.usedElectronicBytes / 2;
    const tightBudget = Math.ceil(entrySize * 2.2);
    const saved = await saveElectronicCacheEntry(
      activeElecKey2,
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(40, 3.0),
        fermi: { eFermi: 3.0, source: 'sibling-doscar', sourceLabel: 'DOSCAR', nonScfWarning: false },
      },
      {
        backend,
        projectId: indexActive.id,
        sourcePaths: ['dos2/DOSCAR'],
        maxTotalElectronicBytes: tightBudget,
        estimateStorage: estimateGenerous,
        now: () => 2_300,
      },
    );
    expect(saved.saved).toBe(true);
    // OldProj's electronic cache was evicted first, while ActiveProj's earlier entry survived
    expect(saved.evictedKeys).toContain(oldElecKey);
    expect(
      (await loadElectronicCacheEntry(oldElecKey, { backend, projectId: indexOld.id })).data,
    ).toBeNull();
    expect(
      (await loadElectronicCacheEntry(activeElecKey, { backend, projectId: indexActive.id })).data,
    ).not.toBeNull();

    // Registry cachedElectronicBytes for OldProj must reflect 0 after eviction
    const listedAfterEvict = await listRegisteredProjects({ backend });
    const oldEntry = listedAfterEvict.projects.find((p) => p.projectId === indexOld.id);
    const activeEntry = listedAfterEvict.projects.find((p) => p.projectId === indexActive.id);
    expect(oldEntry?.cachedElectronicBytes).toBe(0);
    expect(activeEntry?.cachedElectronicBytes).toBeGreaterThan(0);

    // Path invalidation decrements ActiveProj's cachedElectronicBytes accurately
    const inv = await invalidateElectronicCacheByPaths(['dos/DOSCAR'], {
      backend,
      projectId: indexActive.id,
    });
    expect(inv).toEqual([activeElecKey]);
    const listedAfterInv = await listRegisteredProjects({ backend });
    const activeEntryAfterInv = listedAfterInv.projects.find(
      (p) => p.projectId === indexActive.id,
    );
    expect(activeEntryAfterInv?.cachedElectronicBytes).toBeLessThan(
      activeEntry!.cachedElectronicBytes,
    );
  });

  it('executes real IndexedDB v3 transactions for dual-project isolation, clearProjectCacheData, deleteProjectData, and cross-project LRU eviction', async () => {
    const fakeIdb = createFakeIdbFactory();
    const backend = createIndexedDbProjectStorage(fakeIdb.factory)!;
    const estimateGenerous = async () => ({ usage: 0, quota: 4 * 1024 * 1024 * 1024 });

    const indexA = scanProjectFiles([{ path: 'IdbMatA/relax/CONTCAR', size: 22 }], {
      projectName: 'IdbMatA',
      sourceType: 'folder',
    });
    const indexB = scanProjectFiles([{ path: 'IdbMatB/relax/CONTCAR', size: 22 }], {
      projectName: 'IdbMatB',
      sourceType: 'folder',
    });

    // Save Project A + handle + electronic cache via real IDB backend
    await savePersistedProject(
      { index: indexA, referenceNodeId: null, expandedNodeIds: [], activeNodeId: 'relax' },
      new Map([['relax/CONTCAR', 'IDB_CONTCAR_PROJECT_A']]),
      {
        backend,
        sourceKind: 'directory-handle',
        rootPathLabel: 'IdbMatA',
        now: () => 10_000,
      },
    );
    await persistActiveProjectHandle(
      'directory',
      makeMockDirectoryHandle('IdbMatA', {}, { initial: 'granted' }),
      { backend, projectId: indexA.id, savedAt: 10_001 },
    );

    // Save Project B + handle + electronic cache via real IDB backend
    await savePersistedProject(
      { index: indexB, referenceNodeId: null, expandedNodeIds: [], activeNodeId: 'relax' },
      new Map([['relax/CONTCAR', 'IDB_CONTCAR_PROJECT_B']]),
      {
        backend,
        sourceKind: 'directory-handle',
        rootPathLabel: 'IdbMatB',
        now: () => 20_000,
      },
    );
    await persistActiveProjectHandle(
      'directory',
      makeMockDirectoryHandle('IdbMatB', {}, { initial: 'granted' }),
      { backend, projectId: indexB.id, savedAt: 20_001 },
    );

    const elecKeyA = buildElectronicCacheKey('IdbMatA', 'sigA');
    const elecKeyB = buildElectronicCacheKey('IdbMatB', 'sigB');
    await saveElectronicCacheEntry(
      elecKeyA,
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(32, 1.25),
        fermi: { eFermi: 1.25, source: 'sibling-doscar', sourceLabel: 'DOSCAR', nonScfWarning: false },
      },
      { backend, projectId: indexA.id, sourcePaths: ['dos/DOSCAR'], estimateStorage: estimateGenerous, now: () => 20_100 },
    );
    await saveElectronicCacheEntry(
      elecKeyB,
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(32, 2.5),
        fermi: { eFermi: 2.5, source: 'sibling-doscar', sourceLabel: 'DOSCAR', nonScfWarning: false },
      },
      { backend, projectId: indexB.id, sourcePaths: ['dos/DOSCAR'], estimateStorage: estimateGenerous, now: () => 20_200 },
    );

    // 1. Verify strict dual-project isolation in real IDB stores
    expect(fakeIdb.getVersion()).toBe(3);
    expect(await loadCachedProjectFile('relax/CONTCAR', { backend, projectId: indexA.id })).toBe(
      'IDB_CONTCAR_PROJECT_A',
    );
    expect(await loadCachedProjectFile('relax/CONTCAR', { backend, projectId: indexB.id })).toBe(
      'IDB_CONTCAR_PROJECT_B',
    );
    expect(fakeIdb.stores.get(PROJECT_CACHE_PROJECTS_STORE)?.size).toBe(2);
    expect(fakeIdb.stores.get(PROJECT_CACHE_HANDLES_STORE)?.size).toBe(2);

    // 2. clearProjectCacheData(A) clears ONLY A's files & electronic cache;
    //    A/B projects registry, A/B handles, A/B meta, and B's files & electronic cache must all survive.
    const cleared = await clearProjectCacheData(indexA.id, { backend });
    expect(cleared.cleared).toBe(true);
    expect(await loadCachedProjectFile('relax/CONTCAR', { backend, projectId: indexA.id })).toBeNull();
    expect(
      (await loadElectronicCacheEntry(elecKeyA, { backend, projectId: indexA.id })).data,
    ).toBeNull();

    // Registry and handles for BOTH A and B survive intact
    const listedAfterClear = await listRegisteredProjects({ backend });
    expect(listedAfterClear.projects.map((p) => p.projectId).sort()).toEqual(
      [indexA.id, indexB.id].sort(),
    );
    expect(fakeIdb.stores.get(PROJECT_CACHE_PROJECTS_STORE)?.size).toBe(2);
    expect(fakeIdb.stores.get(PROJECT_CACHE_HANDLES_STORE)?.size).toBe(2);
    expect((await restorePersistedProjectHandle({ backend, projectId: indexA.id })).record?.name).toBe(
      'IdbMatA',
    );
    expect((await restorePersistedProjectHandle({ backend, projectId: indexB.id })).record?.name).toBe(
      'IdbMatB',
    );
    // Project B's files and electronic cache are completely untouched
    expect(await loadCachedProjectFile('relax/CONTCAR', { backend, projectId: indexB.id })).toBe(
      'IDB_CONTCAR_PROJECT_B',
    );
    expect(
      (await loadElectronicCacheEntry(elecKeyB, { backend, projectId: indexB.id })).data,
    ).not.toBeNull();

    // 3. deleteProjectData(A) via removePersistedProject deletes ONLY A while keeping B fully intact
    const removedA = await removePersistedProject(indexA.id, { backend });
    expect(removedA.removed).toBe(true);
    expect(removedA.nextActiveProjectId).toBe(indexB.id);
    expect(fakeIdb.stores.get(PROJECT_CACHE_PROJECTS_STORE)?.size).toBe(1);
    expect(fakeIdb.stores.get(PROJECT_CACHE_HANDLES_STORE)?.size).toBe(1);
    expect((await loadPersistedProject({ backend, projectId: indexA.id })).state).toBeNull();
    expect((await restorePersistedProjectHandle({ backend, projectId: indexA.id })).record).toBeNull();
    expect(await loadCachedProjectFile('relax/CONTCAR', { backend, projectId: indexB.id })).toBe(
      'IDB_CONTCAR_PROJECT_B',
    );
    expect((await restorePersistedProjectHandle({ backend, projectId: indexB.id })).record?.name).toBe(
      'IdbMatB',
    );

    // 4. Cross-project LRU eviction on real IDB: add older project C, keep B active, evict C first
    const indexC = scanProjectFiles([{ path: 'IdbMatC/relax/CONTCAR', size: 22 }], {
      projectName: 'IdbMatC',
      sourceType: 'folder',
    });
    await savePersistedProject(
      { index: indexC, referenceNodeId: null, expandedNodeIds: [], activeNodeId: 'relax' },
      new Map([['relax/CONTCAR', 'IDB_CONTCAR_PROJECT_C']]),
      { backend, now: () => 5_000 },
    );
    await setActiveProjectId(indexB.id, { backend, now: () => 30_000 });

    const elecKeyC = buildElectronicCacheKey('IdbMatC', 'sigC');
    await saveElectronicCacheEntry(
      elecKeyC,
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(32, 0.75),
        fermi: { eFermi: 0.75, source: 'sibling-doscar', sourceLabel: 'DOSCAR', nonScfWarning: false },
      },
      { backend, projectId: indexC.id, sourcePaths: ['dos/DOSCAR'], estimateStorage: estimateGenerous, now: () => 30_100 },
    );

    const quotaBeforeEvict = await computeProjectCacheQuotaSummary({
      backend,
      estimateStorage: estimateGenerous,
    });
    const perEntry = quotaBeforeEvict.usedElectronicBytes / 2;
    const elecKeyB2 = buildElectronicCacheKey('IdbMatB', 'sigB2');
    const savedB2 = await saveElectronicCacheEntry(
      elecKeyB2,
      {
        band: null,
        projected: null,
        dos: makeSampleDosPayload(32, 3.25),
        fermi: { eFermi: 3.25, source: 'sibling-doscar', sourceLabel: 'DOSCAR', nonScfWarning: false },
      },
      {
        backend,
        projectId: indexB.id,
        sourcePaths: ['dos2/DOSCAR'],
        maxTotalElectronicBytes: Math.ceil(perEntry * 2.2),
        estimateStorage: estimateGenerous,
        now: () => 30_200,
      },
    );
    expect(savedB2.saved).toBe(true);
    expect(savedB2.evictedKeys).toContain(elecKeyC);
    expect(
      (await loadElectronicCacheEntry(elecKeyC, { backend, projectId: indexC.id })).data,
    ).toBeNull();
    expect(
      (await loadElectronicCacheEntry(elecKeyB, { backend, projectId: indexB.id })).data,
    ).not.toBeNull();
    expect(
      (await loadElectronicCacheEntry(elecKeyB2, { backend, projectId: indexB.id })).data,
    ).not.toBeNull();
  });
});
