import { describe, expect, it } from 'vitest';
import {
  MAX_CACHED_ELECTRONIC_FILE_BYTES,
  MAX_CACHED_FILE_BYTES,
  MAX_PROJECT_CACHE_BYTES,
  clearPersistedProject,
  createMemoryProjectStorage,
  findProjectNodeById,
  isCacheableElectronicFileName,
  loadCachedProjectFile,
  loadPersistedProject,
  planStructureCacheSelection,
  savePersistedProject,
  scanProjectFiles,
  updatePersistedProjectUiState,
  type CachedProjectFileRecord,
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
