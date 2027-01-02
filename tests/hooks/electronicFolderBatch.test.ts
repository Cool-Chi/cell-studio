import { createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../src/i18n';
import {
  MAX_ELECTRONIC_HOT_CACHE,
  MAX_ELECTRONIC_TABS,
  planElectronicFolderBatch,
  useElectronicWorkspace,
  type UseElectronicWorkspaceReturn,
} from '../../src/hooks/useElectronicWorkspace';
import {
  createElectronicGroupLoaderController,
} from '../../src/hooks/electronic/electronicGroupLoader';
import { createEmptyStash } from '../../src/hooks/electronic/electronicLoadHelpers';
import {
  createElectronicSessionActionsController,
} from '../../src/hooks/electronic/electronicSessionActions';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  EMPTY_RAW_FERMI_INPUTS,
  type ElectronicWorkspaceRuntimeContext,
} from '../../src/hooks/electronic/electronicWorkspaceTypes';
import {
  createElectronicHotCachePool,
  createEmptyElectronicTabsState,
} from '../../src/hooks/electronic/electronicTabs';
import {
  createMemoryProjectStorage,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
} from '../../src/project';
import {
  act,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

function makeMinimalEigenval(eFermiShift = 0): string {
  const v1 = (-0.8 + eFermiShift).toFixed(6);
  const c1 = (1.2 + eFermiShift).toFixed(6);
  const v2 = (-0.5 + eFermiShift).toFixed(6);
  const c2 = (1.5 + eFermiShift).toFixed(6);
  return [
    '    2    2    1    1',
    '  0.1000000E+02  0.5000000E-09  0.5000000E-09  0.5000000E-09  0.5000000E-15',
    '  1.000000000000000E-004',
    '  CAR',
    ' Test Material',
    '    4    2    2',
    '',
    '  0.0000000E+00  0.0000000E+00  0.0000000E+00  0.5000000E+00',
    `    1   ${v1}   1.000000`,
    `    2   ${c1}   0.000000`,
    '',
    '  0.5000000E+00  0.0000000E+00  0.0000000E+00  0.5000000E+00',
    `    1   ${v2}   1.000000`,
    `    2   ${c2}   0.000000`,
    '',
  ].join('\n');
}

const MINIMAL_KPOINTS_LINE = [
  'K-Path for Band Structure',
  '2',
  'Line-mode',
  'Reciprocal',
  '0.0 0.0 0.0 ! Gamma',
  '0.5 0.0 0.0 ! X',
  '',
].join('\n');

const MINIMAL_POSCAR = [
  'Si diamond',
  '1.0',
  '5.43 0.0 0.0',
  '0.0 5.43 0.0',
  '0.0 0.0 5.43',
  'Si',
  '2',
  'Direct',
  '0.0 0.0 0.0',
  '0.25 0.25 0.25',
  '',
].join('\n');

interface MockFileSpec {
  readonly kind: 'file';
  readonly content: string | Uint8Array;
  readonly onGetFile?: () => void;
  readonly onSlice?: (start: number, end: number) => void;
}

interface MockDirSpec {
  readonly kind: 'directory';
  readonly children: Readonly<Record<string, MockFileSpec | MockDirSpec>>;
}

function createMockFileHandle(name: string, spec: MockFileSpec): FileSystemFileHandleLike {
  const bytes =
    typeof spec.content === 'string'
      ? new TextEncoder().encode(spec.content)
      : spec.content;
  const arrayBuffer = bytes.slice().buffer;

  return {
    kind: 'file',
    name,
    getFile: vi.fn(async () => {
      spec.onGetFile?.();
      const baseFile = new File([arrayBuffer], name, { lastModified: 1700000000000 });
      if (!spec.onSlice) {
        return baseFile;
      }
      const origSlice = baseFile.slice.bind(baseFile);
      Object.defineProperty(baseFile, 'slice', {
        configurable: true,
        value: (start?: number, end?: number, contentType?: string) => {
          spec.onSlice?.(start ?? 0, end ?? baseFile.size);
          return origSlice(start, end, contentType);
        },
      });
      return baseFile;
    }),
  };
}

function createMockDirHandle(name: string, spec: MockDirSpec): FileSystemDirectoryHandleLike {
  const childHandles = new Map<string, FileSystemFileHandleLike | FileSystemDirectoryHandleLike>();
  for (const [childName, childSpec] of Object.entries(spec.children)) {
    if (childSpec.kind === 'file') {
      childHandles.set(childName, createMockFileHandle(childName, childSpec));
    } else {
      childHandles.set(childName, createMockDirHandle(childName, childSpec));
    }
  }

  return {
    kind: 'directory',
    name,
    async *entries() {
      for (const [childName, handle] of childHandles.entries()) {
        yield [childName, handle] as const;
      }
    },
    async getDirectoryHandle(childName: string) {
      const child = childHandles.get(childName);
      if (child && child.kind === 'directory') return child;
      throw new DOMException(`Directory "${childName}" not found`, 'NotFoundError');
    },
    async getFileHandle(childName: string) {
      const child = childHandles.get(childName);
      if (child && child.kind === 'file') return child;
      throw new DOMException(`File "${childName}" not found`, 'NotFoundError');
    },
  };
}

function makeFileWithRelativePath(relPath: string, content: string): File {
  const parts = relPath.split('/');
  const filename = parts[parts.length - 1] ?? 'file';
  const file = new File([content], filename, { lastModified: 1700000000000 });
  Object.defineProperty(file, 'webkitRelativePath', {
    configurable: true,
    value: relPath,
  });
  return file;
}

async function mountElectronicWorkspaceHook(options?: {
  readonly onInfoNotice?: (message: string) => void;
}) {
  const electronicCacheBackend = createMemoryProjectStorage();
  let latest: UseElectronicWorkspaceReturn | null = null;

  function Harness() {
    const ws = useElectronicWorkspace({
      projectIndex: null,
      readNodeFileText: async () => ({ ok: false, code: 'read-failed', message: 'unused' }),
      readProjectFileTailText: async () => ({ ok: false, code: 'read-failed', message: 'unused' }),
      openProjectFileStream: async () => ({ ok: false, code: 'read-failed', message: 'unused' }),
      resolveEffectiveElementColor: () => '#2563EB',
      electronicCacheOptions: { backend: electronicCacheBackend },
      plotPrefsStorage: null,
      onInfoNotice: options?.onInfoNotice,
    });
    latest = ws;
    return null;
  }

  const tree: ReactElement = createElement(I18nProvider, null, createElement(Harness));
  const mounted = await renderReactTree(tree);

  return {
    get workspace(): UseElectronicWorkspaceReturn {
      if (!latest) throw new Error('Workspace hook not mounted');
      return latest;
    },
    electronicCacheBackend,
    async unmount() {
      await mounted.unmount();
    },
  };
}

describe('hooks/electronic/electronicFolderBatch', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });
  it('auto-splits multi-subdirectory handle into primary groups, ignores auxiliary when primary exists, and keeps 0 WAVECAR getFile() calls', async () => {
    const wavecarGetFile = vi.fn();
    const eigenvalAGetFile = vi.fn();
    const eigenvalBGetFile = vi.fn();

    const rootDir = createMockDirHandle('CalcRoot', {
      kind: 'directory',
      children: {
        MatA: {
          kind: 'directory',
          children: {
            band: {
              kind: 'directory',
              children: {
                EIGENVAL: { kind: 'file', content: makeMinimalEigenval(0), onGetFile: eigenvalAGetFile },
                KPOINTS: { kind: 'file', content: MINIMAL_KPOINTS_LINE },
                POSCAR: { kind: 'file', content: MINIMAL_POSCAR },
                WAVECAR: {
                  kind: 'file',
                  content: new Uint8Array(1024),
                  onGetFile: wavecarGetFile,
                },
              },
            },
          },
        },
        MatB: {
          kind: 'directory',
          children: {
            band: {
              kind: 'directory',
              children: {
                EIGENVAL: { kind: 'file', content: makeMinimalEigenval(0.3), onGetFile: eigenvalBGetFile },
                KPOINTS: { kind: 'file', content: MINIMAL_KPOINTS_LINE },
                POSCAR: { kind: 'file', content: MINIMAL_POSCAR },
              },
            },
          },
        },
        conv_test: {
          kind: 'directory',
          children: {
            band: {
              kind: 'directory',
              children: {
                EIGENVAL: { kind: 'file', content: makeMinimalEigenval(0.5) },
                KPOINTS: { kind: 'file', content: MINIMAL_KPOINTS_LINE },
              },
            },
          },
        },
      },
    });

    const plan = await planElectronicFolderBatch({
      kind: 'directory-handles',
      handles: [rootDir],
    });

    expect(plan.status).toBe('ready');
    if (plan.status === 'ready') {
      expect(plan.usedAuxiliaryFallback).toBe(false);
      expect(plan.items.map((item) => item.group.displayName)).toEqual(['MatA', 'MatB']);
      expect(plan.items[0]!.bundle.wavecar?.entry.relativePath).toBe('MatA/band/WAVECAR');
    }
    // ADR-075: Zero getFile() calls on WAVECAR during directory scan
    expect(wavecarGetFile).not.toHaveBeenCalled();
    // Scan phase must not read EIGENVAL payloads either
    expect(eigenvalAGetFile).not.toHaveBeenCalled();
    expect(eigenvalBGetFile).not.toHaveBeenCalled();
  });

  it('falls back to auxiliary groups when no primary groups exist in the directory', async () => {
    const files = [
      makeFileWithRelativePath('BenchRoot/scf/EIGENVAL', makeMinimalEigenval(0)),
      makeFileWithRelativePath('BenchRoot/scf/POSCAR', MINIMAL_POSCAR),
    ];

    const plan = await planElectronicFolderBatch({
      kind: 'file-list',
      files,
    });

    expect(plan.status).toBe('ready');
    if (plan.status === 'ready') {
      expect(plan.usedAuxiliaryFallback).toBe(true);
      expect(plan.items).toHaveLength(1);
      expect(plan.items[0]!.group.tier).toBe('auxiliary');
    }
  });

  it('classifies vasprun.xml-only folders explicitly and emits friendly bilingual notice', async () => {
    const notices: string[] = [];
    const mounted = await mountElectronicWorkspaceHook({
      onInfoNotice: (msg) => notices.push(msg),
    });

    const vasprunOnlyDir = createMockDirHandle('OnlyVasprun', {
      kind: 'directory',
      children: {
        'vasprun.xml': { kind: 'file', content: '<modeling><generator/></modeling>' },
      },
    });

    const plan = await planElectronicFolderBatch({
      kind: 'directory-handles',
      handles: [vasprunOnlyDir],
    });
    expect(plan.status).toBe('vasprun-only');

    let ok = true;
    await act(async () => {
      ok = await mounted.workspace.loadElectronicFolder({
        kind: 'directory-handles',
        handles: [vasprunOnlyDir],
      });
    });

    expect(ok).toBe(false);
    expect(mounted.workspace.electronicTabs).toHaveLength(0);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('vasprun.xml');
    expect(notices[0]).toContain('EIGENVAL');

    await mounted.unmount();
  });

  it('reads only the trailing 256 KB slice of large OUTCAR files (ADR-037)', async () => {
    const slices: Array<{ start: number; end: number }> = [];
    const padding = ' '.repeat(600 * 1024);
    const tailText = '\n E-fermi :   3.4215     XC(G=0):  -5.1234     alpha+bet : -4.0000\n';
    const bigOutcarContent = `${padding}${tailText}`;

    const rootDir = createMockDirHandle('OutcarTailTest', {
      kind: 'directory',
      children: {
        MatTail: {
          kind: 'directory',
          children: {
            band: {
              kind: 'directory',
              children: {
                EIGENVAL: { kind: 'file', content: makeMinimalEigenval(3.4215) },
                KPOINTS: { kind: 'file', content: MINIMAL_KPOINTS_LINE },
              },
            },
            scf: {
              kind: 'directory',
              children: {
                OUTCAR: {
                  kind: 'file',
                  content: bigOutcarContent,
                  onSlice: (start, end) => slices.push({ start, end }),
                },
              },
            },
          },
        },
      },
    });

    const plan = await planElectronicFolderBatch({
      kind: 'directory-handles',
      handles: [rootDir],
    });
    expect(plan.status).toBe('ready');
    if (plan.status !== 'ready') return;

    const outcarCandidate = plan.items[0]!.bundle.primaryFermiCandidate;
    const outcarPath = outcarCandidate?.source.entry.relativePath;
    expect(outcarPath).toBe('scf/OUTCAR');
    const tailResult = await plan.items[0]!.tabSource.readProjectFileTailText(
      outcarCandidate?.source.nodeId ?? '',
      outcarPath!,
      256 * 1024,
    );
    expect(tailResult.ok).toBe(true);
    if (tailResult.ok) {
      expect(tailResult.text).toContain('E-fermi :   3.4215');
    }
    expect(slices.length).toBe(1);
    expect(slices[0]!.end - slices[0]!.start).toBeLessThanOrEqual(256 * 1024);
    expect(slices[0]!.start).toBeGreaterThan(0);
  });

  it('eagerly parses ONLY tab 0, keeps remaining tabs cold until clicked, manages 4-slot LRU, and keeps 0 WAVECAR getFile() calls', async () => {
    const eigenvalSpies: Record<string, ReturnType<typeof vi.fn>> = {};
    const wavecarSpy = vi.fn();
    const children: Record<string, MockDirSpec> = {};

    for (let i = 1; i <= 5; i += 1) {
      const name = `Mat${i}`;
      eigenvalSpies[name] = vi.fn();
      children[name] = {
        kind: 'directory',
        children: {
          band: {
            kind: 'directory',
            children: {
              EIGENVAL: {
                kind: 'file',
                content: makeMinimalEigenval(i * 0.1),
                onGetFile: eigenvalSpies[name],
              },
              KPOINTS: { kind: 'file', content: MINIMAL_KPOINTS_LINE },
              POSCAR: { kind: 'file', content: MINIMAL_POSCAR },
              ...(i === 1
                ? {
                    WAVECAR: {
                      kind: 'file' as const,
                      content: new Uint8Array(2048),
                      onGetFile: wavecarSpy,
                    },
                  }
                : {}),
            },
          },
        },
      };
    }

    const rootDir = createMockDirHandle('FiveMaterials', {
      kind: 'directory',
      children,
    });

    const mounted = await mountElectronicWorkspaceHook();

    let ok = false;
    await act(async () => {
      ok = await mounted.workspace.loadElectronicFolder({
        kind: 'directory-handles',
        handles: [rootDir],
      });
    });

    expect(ok).toBe(true);
    expect(mounted.workspace.electronicTabs).toHaveLength(5);
    expect(mounted.workspace.electronicTabs.map((t) => t.title)).toEqual([
      'Mat1',
      'Mat2',
      'Mat3',
      'Mat4',
      'Mat5',
    ]);
    // Tab 0 is active and ready; tabs 1..4 remain lightweight idle cold tabs
    expect(mounted.workspace.electronicTabs[0]!.isActive).toBe(true);
    expect(mounted.workspace.electronicTabs[0]!.status).toBe('ready');
    for (let idx = 1; idx < 5; idx += 1) {
      expect(mounted.workspace.electronicTabs[idx]!.status).toBe('idle');
    }

    // ONLY Mat1 EIGENVAL was read; Mat2..Mat5 had 0 reads, and WAVECAR had 0 getFile() calls
    expect(eigenvalSpies['Mat1']!).toHaveBeenCalled();
    expect(eigenvalSpies['Mat2']!).not.toHaveBeenCalled();
    expect(eigenvalSpies['Mat3']!).not.toHaveBeenCalled();
    expect(eigenvalSpies['Mat4']!).not.toHaveBeenCalled();
    expect(eigenvalSpies['Mat5']!).not.toHaveBeenCalled();
    expect(wavecarSpy).not.toHaveBeenCalled();

    // Switch through Mat2..Mat5 (exceeding MAX_ELECTRONIC_HOT_CACHE = 4)
    expect(MAX_ELECTRONIC_HOT_CACHE).toBe(4);
    for (let idx = 1; idx < 5; idx += 1) {
      const targetTab = mounted.workspace.electronicTabs[idx]!;
      await act(async () => {
        const switched = await mounted.workspace.switchElectronicTab(targetTab.id);
        expect(switched).toBe(true);
      });
      expect(eigenvalSpies[`Mat${idx + 1}`]!).toHaveBeenCalled();
      expect(mounted.workspace.electronicTabs[idx]!.isActive).toBe(true);
      expect(mounted.workspace.electronicTabs[idx]!.status).toBe('ready');
    }

    // Switch back to Mat1 (which was evicted from 4-slot RAM LRU) -> lazily re-hydrates from folder source
    const firstTabId = mounted.workspace.electronicTabs[0]!.id;
    await act(async () => {
      const rehydrated = await mounted.workspace.switchElectronicTab(firstTabId);
      expect(rehydrated).toBe(true);
    });
    expect(mounted.workspace.activeElectronicTabId).toBe(firstTabId);
    expect(mounted.workspace.status).toBe('ready');
    expect(wavecarSpy).not.toHaveBeenCalled();

    await mounted.unmount();
  });

  it('truncates gracefully at MAX_ELECTRONIC_TABS (16) without overwriting existing tabs and emits bilingual notice', async () => {
    const notices: string[] = [];
    const mounted = await mountElectronicWorkspaceHook({
      onInfoNotice: (msg) => notices.push(msg),
    });

    // Open initial 14 tabs via folder batch
    const initialChildren: Record<string, MockDirSpec> = {};
    for (let i = 1; i <= 14; i += 1) {
      const pad = String(i).padStart(2, '0');
      initialChildren[`Sys${pad}`] = {
        kind: 'directory',
        children: {
          band: {
            kind: 'directory',
            children: {
              EIGENVAL: { kind: 'file', content: makeMinimalEigenval(0) },
              KPOINTS: { kind: 'file', content: MINIMAL_KPOINTS_LINE },
            },
          },
        },
      };
    }
    const batch1 = createMockDirHandle('Batch14', {
      kind: 'directory',
      children: initialChildren,
    });
    await act(async () => {
      const ok = await mounted.workspace.loadElectronicFolder({
        kind: 'directory-handles',
        handles: [batch1],
      });
      expect(ok).toBe(true);
    });
    expect(mounted.workspace.electronicTabs).toHaveLength(14);
    expect(notices).toHaveLength(0);

    // Append a 5-group folder -> only 2 remaining slots fit (total 16), preserving all 14 existing tabs
    const extraChildren: Record<string, MockDirSpec> = {};
    for (let i = 1; i <= 5; i += 1) {
      extraChildren[`Extra${i}`] = {
        kind: 'directory',
        children: {
          band: {
            kind: 'directory',
            children: {
              EIGENVAL: { kind: 'file', content: makeMinimalEigenval(0.2) },
              KPOINTS: { kind: 'file', content: MINIMAL_KPOINTS_LINE },
            },
          },
        },
      };
    }
    const batch5 = createMockDirHandle('Batch5', {
      kind: 'directory',
      children: extraChildren,
    });

    await act(async () => {
      const ok = await mounted.workspace.loadElectronicFolder({
        kind: 'directory-handles',
        handles: [batch5],
      });
      expect(ok).toBe(true);
    });

    expect(mounted.workspace.electronicTabs).toHaveLength(MAX_ELECTRONIC_TABS);
    // First 14 tabs remain completely intact
    expect(mounted.workspace.electronicTabs[0]!.title).toBe('Sys01');
    expect(mounted.workspace.electronicTabs[13]!.title).toBe('Sys14');
    expect(mounted.workspace.electronicTabs[14]!.title).toBe('Extra1');
    expect(mounted.workspace.electronicTabs[15]!.title).toBe('Extra2');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('5');
    expect(notices[0]).toContain('2');
    expect(notices[0]).toContain(String(MAX_ELECTRONIC_TABS));

    // At 16 tabs, another folder load opens 0 tabs and emits limit-reached notice
    await act(async () => {
      const ok = await mounted.workspace.loadElectronicFolder({
        kind: 'directory-handles',
        handles: [batch5],
      });
      expect(ok).toBe(false);
    });
    expect(mounted.workspace.electronicTabs).toHaveLength(MAX_ELECTRONIC_TABS);
    expect(notices).toHaveLength(2);
    expect(notices[1]).toContain(String(MAX_ELECTRONIC_TABS));

    await mounted.unmount();
  });

  it('releases retained pendingFolderSourcesRef entries on closeElectronicTab and clearElectronicWorkspace', async () => {
    const pendingFolderSourcesRef = { current: new Map() };
    const hotCache = createElectronicHotCachePool(MAX_ELECTRONIC_HOT_CACHE);
    const makeSetter = <T,>() => (_next: T | ((prev: T) => T)) => {};

    const runtimeCtx: ElectronicWorkspaceRuntimeContext = {
      refs: {
        tRef: { current: (k: string) => k },
        onInfoNoticeRef: { current: undefined },
        plotPrefsStorageRef: { current: null },
        projectIndexRef: { current: null },
        readNodeFileTextRef: {
          current: async () => ({ ok: false, code: 'read-failed', message: 'noop' }),
        },
        readProjectFileTailTextRef: {
          current: async () => ({ ok: false, code: 'read-failed', message: 'noop' }),
        },
        openProjectFileStreamRef: {
          current: async () => ({ ok: false, code: 'read-failed', message: 'noop' }),
        },
        openProjectBinarySourceRef: { current: undefined },
        unfoldingWorkerFactoryRef: { current: undefined },
        forceUnfoldingFallbackRef: { current: false },
        isHandleMountedRef: { current: false },
        mountedHandleKindRef: { current: null },
        handlePermissionRef: { current: 'none' },
        electronicCacheOptionsRef: { current: undefined },
        electronicCacheGuardRef: { current: undefined },
        groupOverridesRef: { current: undefined },
        effectiveGroupsRef: { current: [] },
        plotSettingsRef: { current: { ...DEFAULT_ELECTRONIC_PLOT_SETTINGS } },
        tabsStateRef: { current: createEmptyElectronicTabsState() },
        hotCacheRef: { current: hotCache },
        pendingFolderSourcesRef,
        activeLoadedTabIdRef: { current: null },
        previousCommittedTabIdRef: { current: null },
        stashRef: { current: createEmptyStash() },
        loadedGroupIdRef: { current: null },
        activeProjectTargetRef: { current: null },
        committedSessionSnapshotRef: { current: null },
        abortControllerRef: { current: null },
        requestSeqRef: { current: 0 },
        unfoldingAbortControllerRef: { current: null },
        unfoldingSeqRef: { current: 0 },
        unfoldingWorkerClientRef: { current: null },
        committedUnfoldingSnapshotRef: { current: null },
        statusRef: { current: 'idle' },
        sourceModeRef: { current: 'none' },
        groupIdRef: { current: null },
        groupNameRef: { current: null },
        activeGroupRef: { current: null },
        activeBundleRef: { current: null },
        bandDataRef: { current: null },
        projectedBandRef: { current: null },
        dosDataRef: { current: null },
        unfoldedBandRef: { current: null },
        unfoldingStatusRef: { current: 'idle' },
        unfoldingErrorRef: { current: null },
        unfoldingConfigRef: { current: null },
        unfoldingDiagnosticsRef: { current: null },
        rawFermiInputsRef: { current: EMPTY_RAW_FERMI_INPUTS },
        structureFormulaRef: { current: null },
        channelsStateRef: { current: [] },
        colorOverridesRef: { current: EMPTY_ELECTRONIC_COLOR_OVERRIDES },
        lockedColorOverridesRef: { current: EMPTY_ELECTRONIC_COLOR_OVERRIDES },
        lockSnapshotPendingRef: { current: false },
        resolveEffectiveElementColorRef: { current: () => '#2563EB' },
        bandGapRef: { current: null },
        loadedFilesRef: { current: [] },
        uncachedFilesRef: { current: [] },
        availableSpeciesRef: { current: [] },
        availableOrbitalsRef: { current: [] },
      },
      setters: {
        setTabsState: makeSetter(),
        setStatus: makeSetter(),
        setSourceMode: makeSetter(),
        setGroupId: makeSetter(),
        setGroupName: makeSetter(),
        setStructureFormula: makeSetter(),
        setActiveGroup: makeSetter(),
        setActiveBundle: makeSetter(),
        setLoadedFromBinaryCache: makeSetter(),
        setNeedsHandleReconnect: makeSetter(),
        setLoadedFiles: makeSetter(),
        setUncachedFiles: makeSetter(),
        setProgress: makeSetter(),
        setErrorMessage: makeSetter(),
        setWarningMessages: makeSetter(),
        setBandData: makeSetter(),
        setProjectedBand: makeSetter(),
        setDosData: makeSetter(),
        setUnfoldedBand: makeSetter(),
        setUnfoldingStatus: makeSetter(),
        setUnfoldingError: makeSetter(),
        setUnfoldingConfig: makeSetter(),
        setUnfoldingDiagnostics: makeSetter(),
        setFermiMode: makeSetter(),
        setManualEFermi: makeSetter(),
        setRawFermiInputs: makeSetter(),
        setChannelsState: makeSetter(),
        setColorOverrides: makeSetter(),
        setPlotSettings: makeSetter(),
        setPreviewContainerSizeState: makeSetter(),
      },
    };

    const groupLoader = createElectronicGroupLoaderController(runtimeCtx);
    const actions = createElectronicSessionActionsController(runtimeCtx, groupLoader);

    const files = [
      makeFileWithRelativePath('ReleaseTest/MatA/band/EIGENVAL', makeMinimalEigenval(0)),
      makeFileWithRelativePath('ReleaseTest/MatA/band/KPOINTS', MINIMAL_KPOINTS_LINE),
      makeFileWithRelativePath('ReleaseTest/MatB/band/EIGENVAL', makeMinimalEigenval(0.1)),
      makeFileWithRelativePath('ReleaseTest/MatB/band/KPOINTS', MINIMAL_KPOINTS_LINE),
    ];

    const ok = await actions.loadElectronicFolder({ kind: 'file-list', files });
    expect(ok).toBe(true);
    expect(runtimeCtx.refs.tabsStateRef.current.tabs).toHaveLength(2);
    expect(pendingFolderSourcesRef.current.size).toBe(2);

    const [tabA, tabB] = runtimeCtx.refs.tabsStateRef.current.tabs;
    actions.closeElectronicTab(tabB!.id);
    expect(pendingFolderSourcesRef.current.has(tabB!.id)).toBe(false);
    expect(pendingFolderSourcesRef.current.has(tabA!.id)).toBe(true);

    actions.clearElectronicWorkspace();
    expect(pendingFolderSourcesRef.current.size).toBe(0);
  });
});
