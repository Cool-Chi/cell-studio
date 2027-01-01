import { useMemo, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorState } from '../../src/editor';
import {
  BUILT_IN_PROJECT_DEMOS,
  BuiltInDemoLoadError,
  DEFAULT_BUILT_IN_PROJECT_DEMO_ID,
  buildBuiltInDemoAssetUrl,
  createInitialWorkspaceTabsState,
  evaluateColdStartDemoGuard,
  fetchBuiltInProjectDemoFiles,
  getBuiltInDemoProjectId,
  normalizeDemoBaseUrl,
  normalizeManifestRelativePath,
  parseBuiltInDemoManifest,
  resolveBuiltInDemoElectronicGroup,
  resolveBuiltInDemoStructureTarget,
  useElectronicWorkspace,
  useProjectWorkspace,
  useWorkspaceTabs,
  type BuiltInProjectDemoManifest,
} from '../../src/hooks';
import { collectFilesFromList } from '../../src/hooks/project/projectWorkspaceHelpers';
import {
  useProjectElectronicBridge,
  type WorkspaceMainView,
} from '../../src/hooks/useProjectElectronicBridge';
import {
  useWorkspaceChromeLayout,
  type ViewportBottomInsetTarget,
} from '../../src/hooks/useWorkspaceChromeLayout';
import type { ProjectTreeMode } from '../../src/hooks/deviceProfile';
import {
  buildElectronicGroups,
  createMemoryProjectStorage,
  savePersistedProject,
  scanProjectFiles,
  type ProjectStorageBackend,
} from '../../src/project';
import {
  DEFAULT_SAMPLE_ID,
  DEFAULT_VIEWER_SETTINGS,
  getSampleById,
  loadSampleStructure,
  type ViewerSettings,
} from '../../src/viewer';
import { createDeferred, flushMicrotasks } from '../helpers/deferred';
import {
  act,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

const SAMPLE_POSCAR = [
  'CsPbBr3 cubic demo',
  '1.0',
  '5.87 0.0 0.0',
  '0.0 5.87 0.0',
  '0.0 0.0 5.87',
  'Cs Pb Br',
  '1 1 3',
  'Direct',
  '0.0 0.0 0.0',
  '0.5 0.5 0.5',
  '0.5 0.5 0.0',
  '0.5 0.0 0.5',
  '0.0 0.5 0.5',
].join('\n');

const SAMPLE_KPOINTS = [
  'k-points along high symmetry lines',
  '2',
  'Line-mode',
  'rec',
  '0.0 0.0 0.0 ! Gamma',
  '0.5 0.5 0.5 ! R',
].join('\n');

const SAMPLE_EIGENVAL = [
  '    5    5    1    1',
  '  0.2022E+03  0.5870E-09  0.5870E-09  0.5870E-09  0.5000E-15',
  '  1.0000E-04',
  '  CAR',
  ' CsPbBr3 demo',
  '    4    2    2',
  '',
  '  0.0000000E+00  0.0000000E+00  0.0000000E+00  0.5000000E+00',
  '   1       1.200000   1.000000',
  '   2       3.600000   0.000000',
  '',
  '  0.5000000E+00  0.5000000E+00  0.5000000E+00  0.5000000E+00',
  '   1       1.800000   1.000000',
  '   2       3.400000   0.000000',
].join('\n');

const SAMPLE_PROCAR = [
  'PROCAR lm decomposed',
  '# of k-points:    2         # of bands:    2         # of ions:    5',
  '',
  ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 0.50000000',
  '',
  'band   1 # energy    1.20000000 # occ.  2.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.050 0.000 0.000  0.050',
  '  2  0.250 0.050 0.000  0.300',
  '  3  0.000 0.250 0.000  0.250',
  '  4  0.000 0.200 0.000  0.200',
  '  5  0.000 0.200 0.000  0.200',
  'tot  0.300 0.700 0.000  1.000',
  '',
  'band   2 # energy    3.60000000 # occ.  0.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.020 0.000 0.000  0.020',
  '  2  0.080 0.700 0.000  0.780',
  '  3  0.000 0.080 0.000  0.080',
  '  4  0.000 0.060 0.000  0.060',
  '  5  0.000 0.060 0.000  0.060',
  'tot  0.100 0.900 0.000  1.000',
  '',
  ' k-point    2 :    0.50000000 0.50000000 0.50000000     weight = 0.50000000',
  '',
  'band   1 # energy    1.80000000 # occ.  2.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.040 0.000 0.000  0.040',
  '  2  0.260 0.050 0.000  0.310',
  '  3  0.000 0.250 0.000  0.250',
  '  4  0.000 0.200 0.000  0.200',
  '  5  0.000 0.200 0.000  0.200',
  'tot  0.300 0.700 0.000  1.000',
  '',
  'band   2 # energy    3.40000000 # occ.  0.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.020 0.000 0.000  0.020',
  '  2  0.080 0.720 0.000  0.800',
  '  3  0.000 0.060 0.000  0.060',
  '  4  0.000 0.060 0.000  0.060',
  '  5  0.000 0.060 0.000  0.060',
  'tot  0.100 0.900 0.000  1.000',
].join('\n');

const SAMPLE_DOSCAR = [
  '    5    5    1    0',
  '  0.2022E+03  0.5870E-09  0.5870E-09  0.5870E-09  0.5000E-15',
  '  1.0000E-04',
  '  CAR',
  ' CsPbBr3 demo',
  '      5.0000     0.0000     3     2.5000     1.0000',
  '     0.000  0.5000E+00  0.0000E+00',
  '     2.500  0.0000E+00  2.0000E+00',
  '     5.000  1.2000E+00  4.0000E+00',
].join('\n');

const SAMPLE_OUTCAR = [
  ' vasp.6.4.2',
  ' E-fermi :   2.5000     XC(G=0):  -3.1000     alpha+bet : -2.2000',
].join('\n');

const DEMO_MANIFEST: BuiltInProjectDemoManifest = {
  id: 'cspbbr3-demo',
  name: 'CsPbBr3 Perovskite Demo',
  description: 'Cubic CsPbBr3 band structure and DOS VASP calculation.',
  defaultStructurePath: 'band/POSCAR',
  defaultElectronicGroupHint: 'CsPbBr3',
  files: [
    'band/POSCAR',
    'band/KPOINTS',
    'band/EIGENVAL',
    'band/PROCAR',
    'band/OUTCAR',
    'dos/POSCAR',
    'dos/DOSCAR',
    'dos/OUTCAR',
  ],
};

const DEMO_FILE_CONTENTS: Readonly<Record<string, string>> = {
  'band/POSCAR': SAMPLE_POSCAR,
  'band/KPOINTS': SAMPLE_KPOINTS,
  'band/EIGENVAL': SAMPLE_EIGENVAL,
  'band/PROCAR': SAMPLE_PROCAR,
  'band/OUTCAR': SAMPLE_OUTCAR,
  'dos/POSCAR': SAMPLE_POSCAR,
  'dos/DOSCAR': SAMPLE_DOSCAR,
  'dos/OUTCAR': SAMPLE_OUTCAR,
};

function createDemoFetchMock(
  baseUrl: string,
  options?: {
    readonly manifest?: unknown;
    readonly missingPath?: string;
    readonly gate?: Promise<void>;
    readonly onRequest?: (url: string) => void;
  },
): typeof fetch {
  const normalizedBase = normalizeDemoBaseUrl(baseUrl);
  const manifestPayload = options?.manifest ?? DEMO_MANIFEST;
  const manifestUrl = `${normalizedBase}samples/cspbbr3-demo/manifest.json`;

  const mockFetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    options?.onRequest?.(url);

    if (init?.signal?.aborted) {
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    if (options?.gate) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        };
        init?.signal?.addEventListener('abort', onAbort, { once: true });
        void options.gate!.then(() => {
          init?.signal?.removeEventListener('abort', onAbort);
          resolve();
        });
      });
    }

    if (url === manifestUrl) {
      if (options?.missingPath === 'manifest.json') {
        return new Response('Not Found', { status: 404 });
      }
      const body =
        typeof manifestPayload === 'string'
          ? manifestPayload
          : JSON.stringify(manifestPayload);
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const prefix = `${normalizedBase}samples/cspbbr3-demo/`;
    if (url.startsWith(prefix)) {
      const relPath = url.slice(prefix.length);
      if (options?.missingPath === relPath) {
        return new Response('Not Found', { status: 404 });
      }
      const text = DEMO_FILE_CONTENTS[relPath];
      if (text !== undefined) {
        return new Response(text, {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
      }
    }

    return new Response('Not Found', { status: 404 });
  };

  return mockFetch as typeof fetch;
}

interface SpyStorageCounters {
  saveProject: number;
  updateMeta: number;
  putFileRecord: number;
  deleteFileRecord: number;
  clearProjectFiles: number;
  clear: number;
  saveHandle: number;
  clearHandle: number;
  putElectronicCache: number;
  deleteElectronicCache: number;
  clearElectronicCache: number;
  setActiveProjectId: number;
  putProjectRegistryEntry: number;
  deleteProjectData: number;
  getFileText: number;
  getElectronicCache: number;
}

function createSpyProjectStorageBackend(): {
  readonly backend: ProjectStorageBackend;
  readonly counters: SpyStorageCounters;
  readonly totalWrites: () => number;
  readonly resetCounters: () => void;
} {
  const inner = createMemoryProjectStorage();
  const counters: SpyStorageCounters = {
    saveProject: 0,
    updateMeta: 0,
    putFileRecord: 0,
    deleteFileRecord: 0,
    clearProjectFiles: 0,
    clear: 0,
    saveHandle: 0,
    clearHandle: 0,
    putElectronicCache: 0,
    deleteElectronicCache: 0,
    clearElectronicCache: 0,
    setActiveProjectId: 0,
    putProjectRegistryEntry: 0,
    deleteProjectData: 0,
    getFileText: 0,
    getElectronicCache: 0,
  };

  const backend: ProjectStorageBackend = {
    mode: inner.mode,
    loadMeta: (projectId) => inner.loadMeta(projectId),
    saveProject: async (state, files) => {
      counters.saveProject += 1;
      await inner.saveProject(state, files);
    },
    updateMeta: async (state, projectId) => {
      counters.updateMeta += 1;
      await inner.updateMeta(state, projectId);
    },
    getFileText: async (path, projectId) => {
      counters.getFileText += 1;
      return inner.getFileText(path, projectId);
    },
    putFileRecord: async (record, projectId) => {
      counters.putFileRecord += 1;
      await inner.putFileRecord?.(record, projectId);
    },
    deleteFileRecord: async (storageKey) => {
      counters.deleteFileRecord += 1;
      await inner.deleteFileRecord?.(storageKey);
    },
    listFileRecordsMeta: (projectId) =>
      inner.listFileRecordsMeta ? inner.listFileRecordsMeta(projectId) : Promise.resolve([]),
    listAllFileRecordsMeta: () =>
      inner.listAllFileRecordsMeta ? inner.listAllFileRecordsMeta() : Promise.resolve([]),
    clearProjectFiles: async (projectId) => {
      counters.clearProjectFiles += 1;
      await inner.clearProjectFiles?.(projectId);
    },
    clear: async () => {
      counters.clear += 1;
      await inner.clear();
    },
    loadHandle: (projectId) =>
      inner.loadHandle ? inner.loadHandle(projectId) : Promise.resolve(null),
    listHandles: () => (inner.listHandles ? inner.listHandles() : Promise.resolve([])),
    saveHandle: async (record, projectId) => {
      counters.saveHandle += 1;
      await inner.saveHandle?.(record, projectId);
    },
    clearHandle: async (projectId) => {
      counters.clearHandle += 1;
      await inner.clearHandle?.(projectId);
    },
    getElectronicCache: async (key) => {
      counters.getElectronicCache += 1;
      return inner.getElectronicCache ? inner.getElectronicCache(key) : null;
    },
    putElectronicCache: async (record) => {
      counters.putElectronicCache += 1;
      await inner.putElectronicCache?.(record);
    },
    deleteElectronicCache: async (key) => {
      counters.deleteElectronicCache += 1;
      await inner.deleteElectronicCache?.(key);
    },
    listElectronicCacheMeta: (projectId) =>
      inner.listElectronicCacheMeta
        ? inner.listElectronicCacheMeta(projectId)
        : Promise.resolve([]),
    clearElectronicCache: async (projectId) => {
      counters.clearElectronicCache += 1;
      await inner.clearElectronicCache?.(projectId);
    },
    getActiveProjectId: () =>
      inner.getActiveProjectId ? inner.getActiveProjectId() : Promise.resolve(null),
    setActiveProjectId: async (projectId) => {
      counters.setActiveProjectId += 1;
      await inner.setActiveProjectId?.(projectId);
    },
    listProjects: () => (inner.listProjects ? inner.listProjects() : Promise.resolve([])),
    getProjectRegistryEntry: (projectId) =>
      inner.getProjectRegistryEntry
        ? inner.getProjectRegistryEntry(projectId)
        : Promise.resolve(null),
    putProjectRegistryEntry: async (entry) => {
      counters.putProjectRegistryEntry += 1;
      await inner.putProjectRegistryEntry?.(entry);
    },
    deleteProjectData: async (projectId) => {
      counters.deleteProjectData += 1;
      await inner.deleteProjectData?.(projectId);
    },
  };

  const totalWrites = (): number =>
    counters.saveProject +
    counters.updateMeta +
    counters.putFileRecord +
    counters.deleteFileRecord +
    counters.clearProjectFiles +
    counters.clear +
    counters.saveHandle +
    counters.clearHandle +
    counters.putElectronicCache +
    counters.deleteElectronicCache +
    counters.clearElectronicCache +
    counters.setActiveProjectId +
    counters.putProjectRegistryEntry +
    counters.deleteProjectData;

  const resetCounters = () => {
    for (const key of Object.keys(counters) as Array<keyof SpyStorageCounters>) {
      counters[key] = 0;
    }
  };

  return { backend, counters, totalWrites, resetCounters };
}

function makeFolderFile(relativePath: string, content: string): File {
  const segments = relativePath.split('/');
  const fileName = segments[segments.length - 1] ?? relativePath;
  const file = new File([content], fileName, { type: 'application/octet-stream' });
  Object.defineProperty(file, 'webkitRelativePath', {
    value: relativePath,
    configurable: true,
    enumerable: true,
  });
  return file;
}

describe('hooks/project/builtInDemoLoader manifest contract & fetch-to-File[] loader', () => {
  it('registers cspbbr3-demo in BUILT_IN_PROJECT_DEMOS and builds deterministic project IDs', () => {
    expect(BUILT_IN_PROJECT_DEMOS.some((item) => item.id === 'cspbbr3-demo')).toBe(true);
    expect(getBuiltInDemoProjectId('cspbbr3-demo')).toBe('builtin-demo-cspbbr3-demo');
  });

  it('normalizes BASE_URL for both "/" and "/cell-studio/" without double slashes (ADR-009)', () => {
    expect(normalizeDemoBaseUrl('/')).toBe('/');
    expect(normalizeDemoBaseUrl('')).toBe('/');
    expect(normalizeDemoBaseUrl('/cell-studio/')).toBe('/cell-studio/');
    expect(normalizeDemoBaseUrl('/cell-studio')).toBe('/cell-studio/');

    expect(buildBuiltInDemoAssetUrl('cspbbr3-demo', 'manifest.json', '/')).toBe(
      '/samples/cspbbr3-demo/manifest.json',
    );
    expect(buildBuiltInDemoAssetUrl('cspbbr3-demo', 'manifest.json', '/cell-studio/')).toBe(
      '/cell-studio/samples/cspbbr3-demo/manifest.json',
    );
    expect(buildBuiltInDemoAssetUrl('cspbbr3-demo', 'band/POSCAR', '/cell-studio')).toBe(
      '/cell-studio/samples/cspbbr3-demo/band/POSCAR',
    );
  });

  it('validates manifest schema strictly and rejects unsafe paths or missing defaultStructurePath', () => {
    const parsed = parseBuiltInDemoManifest(
      {
        id: ' cspbbr3-demo ',
        name: ' CsPbBr3 Perovskite Demo ',
        description: ' Demo ',
        defaultStructurePath: 'band\\POSCAR',
        defaultElectronicGroupHint: ' CsPbBr3 ',
        files: ['band\\POSCAR', 'dos/DOSCAR'],
      },
      'cspbbr3-demo',
    );
    expect(parsed).toEqual({
      id: 'cspbbr3-demo',
      name: 'CsPbBr3 Perovskite Demo',
      description: 'Demo',
      defaultStructurePath: 'band/POSCAR',
      defaultElectronicGroupHint: 'CsPbBr3',
      files: ['band/POSCAR', 'dos/DOSCAR'],
    });

    expect(normalizeManifestRelativePath('../secret/POSCAR')).toBeNull();
    expect(normalizeManifestRelativePath('/abs/POSCAR')).toBeNull();
    expect(normalizeManifestRelativePath('C:\\vasp\\POSCAR')).toBeNull();
    expect(normalizeManifestRelativePath('band//POSCAR')).toBeNull();

    const invalidCases: unknown[] = [
      null,
      [],
      { ...DEMO_MANIFEST, id: '' },
      { ...DEMO_MANIFEST, id: 'other-demo' },
      { ...DEMO_MANIFEST, name: '   ' },
      { ...DEMO_MANIFEST, description: '' },
      { ...DEMO_MANIFEST, defaultElectronicGroupHint: '   ' },
      { ...DEMO_MANIFEST, files: [] },
      { ...DEMO_MANIFEST, files: ['band/POSCAR', '../escape/OUTCAR'] },
      { ...DEMO_MANIFEST, files: ['band/POSCAR', 'band/POSCAR'] },
      { ...DEMO_MANIFEST, defaultStructurePath: 'relax/POSCAR' },
    ];
    for (const invalid of invalidCases) {
      expect(() => parseBuiltInDemoManifest(invalid, 'cspbbr3-demo')).toThrow(
        BuiltInDemoLoadError,
      );
    }
  });

  it('fetches manifest and files concurrently under "/" and "/cell-studio/", injecting webkitRelativePath', async () => {
    for (const baseUrl of ['/', '/cell-studio/']) {
      const requestedUrls: string[] = [];
      const fetched = await fetchBuiltInProjectDemoFiles('cspbbr3-demo', baseUrl, {
        fetchImpl: createDemoFetchMock(baseUrl, {
          onRequest: (url) => requestedUrls.push(url),
        }),
      });

      const prefix = `${normalizeDemoBaseUrl(baseUrl)}samples/cspbbr3-demo/`;
      expect(requestedUrls[0]).toBe(`${prefix}manifest.json`);
      expect(requestedUrls).toHaveLength(1 + DEMO_MANIFEST.files.length);
      expect(fetched.manifest).toEqual(DEMO_MANIFEST);
      expect(fetched.files).toHaveLength(DEMO_MANIFEST.files.length);

      for (let i = 0; i < DEMO_MANIFEST.files.length; i += 1) {
        const relPath = DEMO_MANIFEST.files[i]!;
        const file = fetched.files[i]!;
        expect(file.webkitRelativePath).toBe(`cspbbr3-demo/${relPath}`);
        expect(await file.text()).toBe(DEMO_FILE_CONTENTS[relPath]);
      }

      // Seamless compatibility with existing folder scanner + electronic grouping pipeline
      const collected = collectFilesFromList(fetched.files);
      const scanned = scanProjectFiles(
        collected.map((item) => ({ path: item.sourcePath, size: item.file.size })),
        { projectName: fetched.manifest.name, sourceType: 'folder' },
      );
      const groups = buildElectronicGroups(scanned);
      expect(scanned.calculationCount).toBe(2);
      expect(groups).toHaveLength(1);
      expect(groups[0]!.bandNodeId).toBe('band');
      expect(groups[0]!.dosNodeId).toBe('dos');

      const structureTarget = resolveBuiltInDemoStructureTarget(
        scanned,
        fetched.manifest.defaultStructurePath,
      );
      expect(structureTarget).toEqual({ nodeId: 'band', filePath: 'band/POSCAR' });
      expect(
        resolveBuiltInDemoElectronicGroup(groups, fetched.manifest.defaultElectronicGroupHint)?.id,
      ).toBe(groups[0]!.id);
    }
  });

  it('throws structured BuiltInDemoLoadError on 404, invalid JSON, AbortSignal, and timeout', async () => {
    await expect(
      fetchBuiltInProjectDemoFiles('cspbbr3-demo', '/', {
        fetchImpl: createDemoFetchMock('/', { missingPath: 'manifest.json' }),
      }),
    ).rejects.toMatchObject({ code: 'http-error', status: 404 });

    await expect(
      fetchBuiltInProjectDemoFiles('cspbbr3-demo', '/', {
        fetchImpl: createDemoFetchMock('/', { missingPath: 'band/PROCAR' }),
      }),
    ).rejects.toMatchObject({ code: 'http-error', status: 404 });

    await expect(
      fetchBuiltInProjectDemoFiles('cspbbr3-demo', '/', {
        fetchImpl: createDemoFetchMock('/', { manifest: '{not-valid-json' }),
      }),
    ).rejects.toMatchObject({ code: 'invalid-manifest' });

    const externalAbort = new AbortController();
    const pendingGate = createDeferred<void>();
    const abortPromise = fetchBuiltInProjectDemoFiles('cspbbr3-demo', '/', {
      signal: externalAbort.signal,
      fetchImpl: createDemoFetchMock('/', { gate: pendingGate.promise }),
    });
    externalAbort.abort();
    await expect(abortPromise).rejects.toMatchObject({ code: 'aborted' });

    const hangGate = createDeferred<void>();
    await expect(
      fetchBuiltInProjectDemoFiles('cspbbr3-demo', '/', {
        timeoutMs: 25,
        fetchImpl: createDemoFetchMock('/', { gate: hangGate.promise }),
      }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('evaluates all 4 layers of evaluateColdStartDemoGuard deterministically', () => {
    const base = {
      isHydrating: false,
      hasActiveProject: false,
      registeredProjectCount: 0,
      importSeqUnchanged: true,
      isSingleUntouchedDefaultTab: true,
      liveActive3DDirty: false,
    };

    expect(evaluateColdStartDemoGuard(base)).toEqual({ allowed: true });
    expect(evaluateColdStartDemoGuard({ ...base, isHydrating: true })).toEqual({
      allowed: false,
      reason: 'hydrating',
    });
    expect(evaluateColdStartDemoGuard({ ...base, hasActiveProject: true })).toEqual({
      allowed: false,
      reason: 'active-project-exists',
    });
    expect(evaluateColdStartDemoGuard({ ...base, registeredProjectCount: 1 })).toEqual({
      allowed: false,
      reason: 'registered-projects-exist',
    });
    expect(evaluateColdStartDemoGuard({ ...base, importSeqUnchanged: false })).toEqual({
      allowed: false,
      reason: 'import-seq-changed',
    });
    expect(
      evaluateColdStartDemoGuard({ ...base, isSingleUntouchedDefaultTab: false }),
    ).toEqual({
      allowed: false,
      reason: 'tab-modified',
    });
    expect(evaluateColdStartDemoGuard({ ...base, liveActive3DDirty: true })).toEqual({
      allowed: false,
      reason: 'tab-modified',
    });
  });
});

describe('hooks/useProjectWorkspace pure-memory session import (persistToStorage: false)', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('imports built-in demo in memory with strictly zero storage writes across import, UI patches, reads, and removal', async () => {
    const spyStorage = createSpyProjectStorageBackend();
    const fetched = await fetchBuiltInProjectDemoFiles('cspbbr3-demo', '/', {
      fetchImpl: createDemoFetchMock('/'),
    });

    const mounted = await renderHook(() => {
      const storageOptions = useMemo(() => ({ backend: spyStorage.backend }), []);
      return useProjectWorkspace({ storageOptions });
    });

    await act(async () => {
      await flushMicrotasks(8);
    });
    expect(mounted.result.current.isHydrating).toBe(false);
    spyStorage.resetCounters();

    await act(async () => {
      const idx = await mounted.result.current.importProjectFromFolder(
        fetched.files,
        fetched.manifest.name,
        {
          persistToStorage: false,
          isBuiltInDemo: true,
          projectId: getBuiltInDemoProjectId(fetched.manifest.id),
          silentProgress: true,
        },
      );
      expect(idx).not.toBeNull();
      expect(idx!.id).toBe('builtin-demo-cspbbr3-demo');
      expect(idx!.name).toBe('CsPbBr3 Perovskite Demo');
    });

    expect(mounted.result.current.isEphemeralProject).toBe(true);
    expect(mounted.result.current.storageMode).toBe('memory');
    expect(mounted.result.current.registeredProjects).toHaveLength(0);
    expect(spyStorage.totalWrites()).toBe(0);

    // UI mutations must NOT trigger persistUiPatch writes
    await act(async () => {
      mounted.result.current.setActiveNodeId('band');
      mounted.result.current.toggleNodeExpanded('band');
      mounted.result.current.setProjectReferenceNodeId('dos');
      mounted.result.current.setGroupOverride('group-1', { fermiNodeId: 'dos' });
      await flushMicrotasks(4);
    });
    expect(spyStorage.totalWrites()).toBe(0);

    // Full 3D structure load, OUTCAR tail read, PROCAR stream, and file preview work from RAM with 0 DB lookups
    const structRes = await mounted.result.current.loadNodeStructure('band', 'band/POSCAR');
    expect(structRes.ok).toBe(true);
    if (structRes.ok) {
      expect(structRes.structure.atoms).toHaveLength(5);
    }

    const tailRes = await mounted.result.current.readProjectFileTailText('dos', 'dos/OUTCAR');
    expect(tailRes.ok).toBe(true);
    if (tailRes.ok) {
      expect(tailRes.text).toContain('E-fermi :   2.5000');
    }

    const streamRes = await mounted.result.current.openProjectFileStream('band', 'band/PROCAR');
    expect(streamRes.ok).toBe(true);
    if (streamRes.ok) {
      const chunks: Uint8Array[] = [];
      for await (const chunk of streamRes.stream) {
        chunks.push(chunk);
      }
      const totalBytes = chunks.reduce((acc, c) => acc + c.byteLength, 0);
      expect(totalBytes).toBe(SAMPLE_PROCAR.length);
    }

    expect(spyStorage.counters.getFileText).toBe(0);
    expect(spyStorage.totalWrites()).toBe(0);

    // Removing the ephemeral demo clears memory state without touching storage
    await act(async () => {
      const removed = await mounted.result.current.removeProject('builtin-demo-cspbbr3-demo');
      expect(removed).toBe(true);
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.projectIndex).toBeNull();
    expect(mounted.result.current.isEphemeralProject).toBe(false);
    expect(spyStorage.totalWrites()).toBe(0);

    await mounted.unmount();
  });
});

interface BridgeHarnessProps {
  readonly backend: ProjectStorageBackend;
  readonly projectTreeMode: ProjectTreeMode;
  readonly fetchImpl: typeof fetch;
  readonly baseUrl?: string;
  readonly initialDirty?: boolean;
  readonly disableColdStart?: boolean;
}

function useColdStartBridgeHarness({
  backend,
  projectTreeMode,
  fetchImpl,
  baseUrl = '/cell-studio/',
  initialDirty = false,
  disableColdStart = false,
}: BridgeHarnessProps) {
  const [mainView, setMainView] = useState<WorkspaceMainView>('3d');
  const [operationError, setOperationError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [liveDirty, setLiveDirty] = useState<boolean>(initialDirty);
  const viewportRef = useRef<ViewportBottomInsetTarget | null>(null);

  const initialTab = useMemo(() => {
    const initial = createInitialWorkspaceTabsState();
    return initial.tabs[0]!;
  }, []);

  const [editor, setEditor] = useState(() => initialTab.editor);
  const [sourceLabel, setSourceLabel] = useState<string>(initialTab.sourceLabel);
  const [activeSampleId, setActiveSampleId] = useState<string | null>(
    initialTab.activeSampleId,
  );
  const [settings, setSettings] = useState<ViewerSettings>(() => DEFAULT_VIEWER_SETTINGS);

  const editorWithDirty = useMemo(
    () => (liveDirty ? { ...editor, isDirty: true } : editor),
    [editor, liveDirty],
  );

  const workspaceTabs = useWorkspaceTabs({
    initialTab,
    viewportRef: { current: null },
    editor: editorWithDirty,
    formula: 'CsPbBr3',
    sourceLabel,
    activeSampleId,
    ioWarnings: [],
    settings,
    polyhedraAutoEnabled: false,
    globalColorPalette: 'cpk',
    hasCustomColorPalette: false,
    vectorField: null,
    interactionMode: 'inspect',
    measurementKeys: [],
    measurementMode: 'distance',
    measurements: [],
    pendingMeasurementKeys: [],
    activeAxisPreset: null,
    symprec: 1e-2,
    symmetryAnalysis: null,
    hydrateEditorSession: (payload) => {
      setEditor(payload.editor);
      setSourceLabel(payload.sourceLabel);
      setActiveSampleId(payload.activeSampleId);
      setLiveDirty(payload.editor.isDirty);
    },
    hydrateViewportSession: (payload) => {
      setSettings(payload.settings);
    },
    hydrateSymmetryState: () => {},
    parseTextToAction: () => null,
    requestLoadAction: () => {},
    onCloseImportModal: () => {},
    onInfoNotice: setInfoNotice,
    getTabLimitNotice: (max) => `Limit ${max}`,
  });

  const storageOptions = useMemo(() => ({ backend }), [backend]);
  const projectWorkspace = useProjectWorkspace({ storageOptions });

  const electronicCacheOptions = useMemo(() => ({ backend }), [backend]);
  const electronicWorkspace = useElectronicWorkspace({
    projectIndex: projectWorkspace.projectIndex,
    readNodeFileText: projectWorkspace.readNodeFileText,
    readProjectFileTailText: projectWorkspace.readProjectFileTailText,
    openProjectFileStream: projectWorkspace.openProjectFileStream,
    openProjectBinarySource: projectWorkspace.openProjectBinarySource,
    resolveEffectiveElementColor: () => '#3b82f6',
    electronicGroups: projectWorkspace.electronicGroups,
    groupOverrides: projectWorkspace.groupOverrides,
    electronicCacheGuard: projectWorkspace.electronicCacheGuard,
    electronicCacheOptions,
    disablePersistentElectronicCache: projectWorkspace.isEphemeralProject,
    plotPrefsStorage: null,
  });

  const chrome = useWorkspaceChromeLayout({
    projectTreeMode,
    inspectorMode: projectTreeMode === 'docked' ? 'docked' : 'bottom-sheet',
    electronicPlotPipeline: projectTreeMode === 'docked' ? 'desktop-resize' : 'mobile-sheet-flip',
    isProjectHydrating: projectWorkspace.isHydrating,
    hasActiveProject: projectWorkspace.projectIndex !== null,
    hasMobileSelectionBar: false,
    viewportRef,
  });

  const activeWorkspaceTabItem =
    workspaceTabs.tabItems.find((tab) => tab.isActive) ?? null;

  const bridge = useProjectElectronicBridge({
    mainView,
    setMainView,
    projectWorkspace,
    electronicWorkspace,
    activeTreeNodeId: activeWorkspaceTabItem?.projectNodeId ?? projectWorkspace.activeNodeId,
    activeTreeFilePath: activeWorkspaceTabItem?.projectFilePath ?? null,
    activeWorkspaceTabItem,
    tabItems: workspaceTabs.tabItems,
    tabsState: workspaceTabs.tabsState,
    liveActive3DDirty: editorWithDirty.isDirty,
    theme: settings.theme ?? 'light',
    globalColorPalette: 'cpk',
    handleSwitchTab: workspaceTabs.handleSwitchTab,
    handleOpenProjectPinnedTab: workspaceTabs.handleOpenProjectPinnedTab,
    captureWorkspaceTabsState: workspaceTabs.captureWorkspaceTabsState,
    replaceWorkspaceTabsState: workspaceTabs.replaceWorkspaceTabsState,
    pendingRemoveProject: null,
    onOpenPendingRemoveProject: () => {},
    onClosePendingRemoveProject: () => {},
    requestLoadAction: () => {},
    dismissInfoWarnings: () => {},
    onCloseImportModal: () => {},
    revealProjectTreePanel: chrome.revealProjectTreePanel,
    closeProjectTreePanels: chrome.closeProjectTreePanels,
    onOperationError: setOperationError,
    onInfoNotice: setInfoNotice,
    builtInDemoBaseUrl: baseUrl,
    builtInDemoFetchImpl: fetchImpl,
    disableColdStartBuiltInDemo: disableColdStart,
  });

  return {
    mainView,
    operationError,
    infoNotice,
    setLiveDirty,
    editor: editorWithDirty,
    workspaceTabs,
    projectWorkspace,
    electronicWorkspace,
    chrome,
    bridge,
  };
}

describe('hooks/useProjectElectronicBridge cold-start 4-layer guard, mobile drawer & silent degradation', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('auto-loads built-in demo on desktop docked cold start with isDirty: false, expands tree, switches to Band & DOS, and performs 0 IDB writes', async () => {
    const spyStorage = createSpyProjectStorageBackend();
    const fetchImpl = createDemoFetchMock('/cell-studio/');

    const mounted = await renderHook(() =>
      useColdStartBridgeHarness({
        backend: spyStorage.backend,
        projectTreeMode: 'docked',
        fetchImpl,
      }),
    );

    await act(async () => {
      await flushMicrotasks(24);
    });

    expect(mounted.result.current.bridge.builtInDemoStatus).toBe('ready');
    expect(mounted.result.current.projectWorkspace.projectIndex?.id).toBe(
      'builtin-demo-cspbbr3-demo',
    );
    expect(mounted.result.current.projectWorkspace.projectIndex?.name).toBe(
      'CsPbBr3 Perovskite Demo',
    );
    expect(mounted.result.current.projectWorkspace.isEphemeralProject).toBe(true);
    expect(mounted.result.current.chrome.projectTreeOpen).toBe(true);
    expect(mounted.result.current.operationError).toBeNull();

    // Default startup tab replaced in place with band/POSCAR and isDirty === false (ADR-066)
    const tabs = mounted.result.current.workspaceTabs.tabItems;
    expect(tabs).toHaveLength(1);
    expect(tabs[0]!.projectNodeId).toBe('band');
    expect(tabs[0]!.projectFilePath).toBe('band/POSCAR');
    expect(tabs[0]!.isDirty).toBe(false);
    expect(mounted.result.current.editor.isDirty).toBe(false);

    // Switching to Band & DOS automatically loads the demo electronic group from RAM with 0 IDB writes
    await act(async () => {
      mounted.result.current.bridge.handleChangeMainView('electronic');
      await flushMicrotasks(24);
    });

    expect(mounted.result.current.mainView).toBe('electronic');
    expect(mounted.result.current.electronicWorkspace.status).toBe('ready');
    expect(mounted.result.current.electronicWorkspace.bandData?.nKpoints).toBe(2);
    expect(mounted.result.current.electronicWorkspace.dosData?.nGrid).toBe(3);
    expect(mounted.result.current.electronicWorkspace.projectedBand).not.toBeNull();
    expect(spyStorage.totalWrites()).toBe(0);
    expect(spyStorage.counters.putElectronicCache).toBe(0);
    expect(spyStorage.counters.getElectronicCache).toBe(0);

    await mounted.unmount();
  });

  it('keeps mobile overlay-drawer collapsed after cold-start auto-load (mobile anti-occlusion)', async () => {
    const spyStorage = createSpyProjectStorageBackend();
    const fetchImpl = createDemoFetchMock('/cell-studio/');

    const mounted = await renderHook(() =>
      useColdStartBridgeHarness({
        backend: spyStorage.backend,
        projectTreeMode: 'overlay-drawer',
        fetchImpl,
      }),
    );

    await act(async () => {
      await flushMicrotasks(24);
    });

    expect(mounted.result.current.bridge.builtInDemoStatus).toBe('ready');
    expect(mounted.result.current.chrome.projectTreeOpen).toBe(false);
    expect(mounted.result.current.chrome.overlayProjectTreeOpen).toBe(false);
    expect(spyStorage.totalWrites()).toBe(0);

    await mounted.unmount();
  });

  it('skips cold-start auto-load when user already has a persisted project (Guard #2)', async () => {
    const spyStorage = createSpyProjectStorageBackend();
    const existingIndex = scanProjectFiles(
      [{ path: 'existing/POSCAR', size: SAMPLE_POSCAR.length }],
      { projectName: 'MyUserProject', sourceType: 'folder', projectId: 'user-proj-1' },
    );
    await savePersistedProject(
      {
        index: existingIndex,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
        groupOverrides: {},
      },
      new Map([['POSCAR', SAMPLE_POSCAR]]),
      { backend: spyStorage.backend, projectId: 'user-proj-1' },
    );
    spyStorage.resetCounters();

    const fetchSpy = vi.fn(createDemoFetchMock('/cell-studio/'));

    const mounted = await renderHook(() =>
      useColdStartBridgeHarness({
        backend: spyStorage.backend,
        projectTreeMode: 'docked',
        fetchImpl: fetchSpy as unknown as typeof fetch,
      }),
    );

    await act(async () => {
      await flushMicrotasks(16);
    });

    expect(mounted.result.current.bridge.builtInDemoStatus).toBe('skipped');
    expect(mounted.result.current.projectWorkspace.projectIndex?.id).toBe('user-proj-1');
    expect(fetchSpy).not.toHaveBeenCalled();

    await mounted.unmount();
  });

  it('aborts cold-start auto-load when user imports a folder mid-fetch (Guard #3)', async () => {
    const spyStorage = createSpyProjectStorageBackend();
    const gate = createDeferred<void>();
    const fetchImpl = createDemoFetchMock('/cell-studio/', { gate: gate.promise });

    const mounted = await renderHook(() =>
      useColdStartBridgeHarness({
        backend: spyStorage.backend,
        projectTreeMode: 'docked',
        fetchImpl,
      }),
    );

    await act(async () => {
      await flushMicrotasks(8);
    });
    expect(mounted.result.current.bridge.builtInDemoStatus).toBe('loading');

    await act(async () => {
      const imported = await mounted.result.current.bridge.handleImportProjectFolder([
        makeFolderFile('user-calc/POSCAR', SAMPLE_POSCAR),
      ]);
      expect(imported).toBe(true);
    });

    gate.resolve();
    await act(async () => {
      await flushMicrotasks(12);
    });

    expect(mounted.result.current.projectWorkspace.projectIndex?.name).toBe('user-calc');
    expect(mounted.result.current.projectWorkspace.isEphemeralProject).toBe(false);
    expect(mounted.result.current.bridge.builtInDemoStatus).not.toBe('ready');

    await mounted.unmount();
  });

  it('skips commit when user edits the default CsPbBr3 tab mid-fetch (Guard #4)', async () => {
    const spyStorage = createSpyProjectStorageBackend();
    const gate = createDeferred<void>();
    const fetchImpl = createDemoFetchMock('/cell-studio/', { gate: gate.promise });

    const mounted = await renderHook(() =>
      useColdStartBridgeHarness({
        backend: spyStorage.backend,
        projectTreeMode: 'docked',
        fetchImpl,
      }),
    );

    await act(async () => {
      await flushMicrotasks(8);
    });
    expect(mounted.result.current.bridge.builtInDemoStatus).toBe('loading');

    // User modifies the active 3D structure while demo fetch is still in flight
    await act(async () => {
      mounted.result.current.setLiveDirty(true);
    });

    gate.resolve();
    await act(async () => {
      await flushMicrotasks(16);
    });

    expect(mounted.result.current.bridge.builtInDemoStatus).toBe('skipped');
    expect(mounted.result.current.projectWorkspace.projectIndex).toBeNull();
    expect(mounted.result.current.workspaceTabs.tabsState.tabs[0]!.activeSampleId).toBe(
      getSampleById(DEFAULT_SAMPLE_ID).id,
    );
    expect(spyStorage.totalWrites()).toBe(0);

    await mounted.unmount();
  });

  it('degrades silently on cold-start 404 without error banner, while manual load reports bilingual error', async () => {
    const spyStorage = createSpyProjectStorageBackend();
    const failingFetch = createDemoFetchMock('/cell-studio/', {
      missingPath: 'manifest.json',
    });

    const mounted = await renderHook(() =>
      useColdStartBridgeHarness({
        backend: spyStorage.backend,
        projectTreeMode: 'docked',
        fetchImpl: failingFetch,
      }),
    );

    await act(async () => {
      await flushMicrotasks(16);
    });

    // Silent cold-start fallback keeps synchronous CsPbBr3 without error UI
    expect(mounted.result.current.bridge.builtInDemoStatus).toBe('error');
    expect(mounted.result.current.operationError).toBeNull();
    expect(mounted.result.current.projectWorkspace.importProgress.errorMessage).toBeNull();
    expect(mounted.result.current.projectWorkspace.projectIndex).toBeNull();
    expect(mounted.result.current.workspaceTabs.tabItems).toHaveLength(1);
    expect(mounted.result.current.workspaceTabs.tabItems[0]!.isDirty).toBe(false);

    // Manual trigger (Phase 2 ImportModal path) reports friendly error
    await act(async () => {
      const ok = await mounted.result.current.bridge.loadBuiltInProjectDemo(
        DEFAULT_BUILT_IN_PROJECT_DEMO_ID,
        { silent: false },
      );
      expect(ok).toBe(false);
    });

    expect(mounted.result.current.bridge.builtInDemoStatus).toBe('error');
    expect(mounted.result.current.operationError).not.toBeNull();
    expect(mounted.result.current.operationError).toContain('CsPbBr3');
    expect(spyStorage.totalWrites()).toBe(0);

    await mounted.unmount();
  });

  it('preserves dirty tabs in outgoing session when manually loading built-in demo', async () => {
    const spyStorage = createSpyProjectStorageBackend();
    const fetchImpl = createDemoFetchMock('/cell-studio/');

    const mounted = await renderHook(() =>
      useColdStartBridgeHarness({
        backend: spyStorage.backend,
        projectTreeMode: 'docked',
        fetchImpl,
        initialDirty: true,
        disableColdStart: true,
      }),
    );

    await act(async () => {
      await flushMicrotasks(8);
    });
    expect(mounted.result.current.editor.isDirty).toBe(true);

    // Manually load demo via ImportModal path
    await act(async () => {
      const ok = await mounted.result.current.bridge.loadBuiltInProjectDemo(
        DEFAULT_BUILT_IN_PROJECT_DEMO_ID,
        { silent: false },
      );
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });

    expect(mounted.result.current.bridge.builtInDemoStatus).toBe('ready');
    expect(mounted.result.current.projectWorkspace.projectIndex?.id).toBe(
      'builtin-demo-cspbbr3-demo',
    );
    expect(mounted.result.current.infoNotice).toContain('CsPbBr3 Perovskite Demo');
    expect(mounted.result.current.workspaceTabs.tabItems[0]!.projectFilePath).toBe(
      'band/POSCAR',
    );
    expect(mounted.result.current.editor.isDirty).toBe(false);
    expect(spyStorage.totalWrites()).toBe(0);

    // Also verify createEditorState clean baseline invariant
    const freshEditor = createEditorState(loadSampleStructure());
    expect(freshEditor.isDirty).toBe(false);

    await mounted.unmount();
  });
});
