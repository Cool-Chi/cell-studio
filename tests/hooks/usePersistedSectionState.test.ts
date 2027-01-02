import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeStructure } from '../../src/analysis';
import { AnalysisPanel } from '../../src/components/AnalysisPanel';
import { ControlPanel } from '../../src/components/ControlPanel';
import { ElectronicControlPanel } from '../../src/components/electronic/ElectronicControlPanel';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  PANEL_SECTIONS_STORAGE_KEY,
  readAllPersistedPanelSections,
  readPersistedSectionOverrides,
  usePersistedSectionState,
  writePersistedSectionOverrides,
  type UseElectronicWorkspaceReturn,
} from '../../src/hooks';
import {
  createWebPlatformBridge,
  setPlatformBridgeForTesting,
  type PlatformBridge,
  type PlatformStorage,
} from '../../src/platform';
import { DEFAULT_VIEWER_SETTINGS, loadSampleStructure } from '../../src/viewer';
import {
  act,
  installTestDomGlobals,
  renderHook,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

const NOOP = (): void => {};

function getElementReactProps(node: unknown): Record<string, unknown> | null {
  const record = node as Record<string, unknown> | null;
  if (!record) return null;
  for (const key of Object.keys(record)) {
    if (key.startsWith('__reactProps$')) {
      return (record[key] as Record<string, unknown>) ?? null;
    }
  }
  return null;
}

function createMemoryStorageSpy(): {
  readonly storage: PlatformStorage;
  readonly store: Map<string, string>;
  readonly setItemSpy: ReturnType<typeof vi.fn>;
} {
  const store = new Map<string, string>();
  const setItemSpy = vi.fn((key: string, value: string) => {
    store.set(key, value);
    return true;
  });
  const storage: PlatformStorage = {
    getItem: (key) => (store.has(key) ? (store.get(key) ?? null) : null),
    setItem: setItemSpy,
    removeItem: (key) => {
      store.delete(key);
      return true;
    },
  };
  return { storage, store, setItemSpy };
}

function installTestPlatformStorage(storage: PlatformStorage): void {
  const base: PlatformBridge = createWebPlatformBridge();
  setPlatformBridgeForTesting({
    ...base,
    storage,
  });
}

function getSectionExpandedAttr(container: HTMLElement | { querySelector: (s: string) => unknown }, testId: string): string | null {
  const section = container.querySelector(`[data-testid="${testId}"]`) as {
    querySelector: (s: string) => { getAttribute: (name: string) => string | null } | null;
  } | null;
  const headerBtn = section?.querySelector('button');
  return headerBtn?.getAttribute('aria-expanded') ?? null;
}

async function clickSectionToggle(
  container: HTMLElement | { querySelector: (s: string) => unknown },
  testId: string,
): Promise<void> {
  const section = container.querySelector(`[data-testid="${testId}"]`) as {
    querySelector: (s: string) => unknown;
  } | null;
  const headerBtn = section?.querySelector('button');
  expect(headerBtn).not.toBeNull();
  await act(async () => {
    (getElementReactProps(headerBtn)?.onClick as (() => void) | undefined)?.();
  });
}

function makeMinimalElectronicWorkspace(
  hasData: boolean,
): UseElectronicWorkspaceReturn {
  const fakeDos = hasData
    ? ({
        eFermi: 0,
        spinMode: 1 as const,
        nGrid: 3,
        energies: new Float32Array([-2, 0, 2]),
        totalUp: new Float32Array([1, 0, 1]),
        totalDown: null,
        hasPartial: false,
        partialUp: null,
        partialDown: null,
        atomCount: 0,
        speciesNames: [],
        orbitalLabels: [],
      } as unknown as UseElectronicWorkspaceReturn['dosData'])
    : null;

  return {
    status: hasData ? 'ready' : 'idle',
    sourceMode: hasData ? 'project' : 'none',
    groupId: hasData ? 'g1' : null,
    groupName: hasData ? 'CsPbBr3' : null,
    structureFormula: hasData ? 'CsPbBr3' : null,
    activeGroup: null,
    activeBundle: null,
    activeSourcePaths: [],
    loadedFromBinaryCache: false,
    needsHandleReconnect: false,
    loadedFiles: [],
    uncachedFiles: [],
    progress: {
      active: false,
      phase: 'pairing',
      fileName: null,
      bytesRead: 0,
      totalBytes: null,
      percent: null,
    },
    errorMessage: null,
    warningMessages: [],
    bandData: null,
    projectedBand: null,
    dosData: fakeDos,
    unfoldedBand: null,
    unfoldingStatus: 'idle',
    unfoldingError: null,
    unfoldingConfig: null,
    unfoldingDiagnostics: null,
    bandGap: null,
    fermiMode: 'auto',
    setFermiMode: NOOP,
    manualEFermi: 0,
    setManualEFermi: NOOP,
    resolvedFermi: { eFermi: 0, source: null, sourceLabel: 'DOSCAR', nonScfWarning: false },
    availableSpecies: [],
    availableOrbitals: [],
    projectionChannels: [],
    activeProjectionPresetMode: 'custom',
    electronicTabs: [],
    electronicTabGroups: [],
    activeElectronicTabId: null,
    canAddElectronicTab: true,
    switchElectronicTab: async () => false,
    closeElectronicTab: NOOP,
    reorderElectronicTabs: NOOP,
    createElectronicTabGroup: () => null,
    addElectronicTabToGroup: NOOP,
    removeElectronicTabFromGroup: NOOP,
    toggleElectronicTabGroupCollapsed: NOOP,
    renameElectronicTabGroup: NOOP,
    recolorElectronicTabGroup: NOOP,
    ungroupElectronicTabGroup: NOOP,
    ensureActiveTabHydrated: async () => false,
    captureTabsState: () => ({
      tabs: [],
      tabGroups: [],
      activeTabId: null,
    }),
    restoreTabsState: NOOP,
    invalidateHotCacheByPaths: () => [],
    evictHotCacheForProject: () => [],
    loadElectronicFromProjectNode: async () => false,
    loadElectronicFromGroup: async () => false,
    reloadActiveElectronic: async () => false,
    loadStandaloneElectronicFiles: async () => false,
    loadElectronicFolder: async () => false,
    cancelElectronicLoad: NOOP,
    clearElectronicWorkspace: NOOP,
    runBandUnfolding: async () => false,
    cancelBandUnfolding: NOOP,
    clearBandUnfolding: NOOP,
    attachStandaloneWavecar: async () => false,
    setUnfoldingConfig: NOOP,
    setUnfoldingGammaHalfAxis: NOOP,
    toggleProjectionChannel: NOOP,
    addProjectionChannel: NOOP,
    removeProjectionChannel: NOOP,
    setProjectionChannelColor: NOOP,
    resetProjectionChannelColors: NOOP,
    applyProjectionPreset: NOOP,
    setLockProjectionColors: NOOP,
    plotSettings: DEFAULT_ELECTRONIC_PLOT_SETTINGS,
    updatePlotSettings: NOOP,
    cycleGapMarkerPair: NOOP,
    resetPlotSettings: NOOP,
    previewContainerSize: null,
    setPreviewContainerSize: NOOP,
  };
}

describe('hooks/usePersistedSectionState (ADR-068 pure storage & sparse manual overrides)', () => {
  let storageMock: ReturnType<typeof createMemoryStorageSpy>;

  beforeEach(() => {
    installTestDomGlobals();
    storageMock = createMemoryStorageSpy();
    installTestPlatformStorage(storageMock.storage);
  });

  afterEach(() => {
    setPlatformBridgeForTesting(null);
    uninstallTestDomGlobals();
  });

  it('validates stored JSON strictly, ignores corrupt/non-boolean entries, and isolates namespaces', () => {
    // Corrupt JSON degrades safely
    storageMock.store.set(PANEL_SECTIONS_STORAGE_KEY, '{not-valid-json');
    expect(readAllPersistedPanelSections(storageMock.storage)).toEqual({});

    // Non-object root degrades safely
    storageMock.store.set(PANEL_SECTIONS_STORAGE_KEY, '["array"]');
    expect(readAllPersistedPanelSections(storageMock.storage)).toEqual({});

    // Mixed valid/invalid entries are filtered to strict booleans and allowedKeys
    storageMock.store.set(
      PANEL_SECTIONS_STORAGE_KEY,
      JSON.stringify({
        display: { rendering: true, geometry: 'yes', unknownKey: false },
        analysis: { lattice: true },
        broken: 'nope',
      }),
    );
    expect(
      readPersistedSectionOverrides('display', ['rendering', 'geometry'] as const, storageMock.storage),
    ).toEqual({ rendering: true });

    // Writing to analysis preserves display namespace
    writePersistedSectionOverrides('analysis', { lattice: false, bonds: false }, storageMock.storage);
    expect(readAllPersistedPanelSections(storageMock.storage)).toEqual({
      display: { rendering: true, unknownKey: false },
      analysis: { lattice: false, bonds: false },
    });
  });

  it('performs strictly 1 storage write per toggle under React 19 StrictMode (ADR-068 zero updater side effects)', async () => {
    const keys = ['rendering', 'geometry'] as const;
    const countSectionWrites = () =>
      storageMock.setItemSpy.mock.calls.filter(([key]) => key === PANEL_SECTIONS_STORAGE_KEY).length;

    const mounted = await renderHook(
      () => usePersistedSectionState('display', keys),
      { strictMode: true },
    );

    expect(mounted.result.current.overrides).toEqual({});
    expect(countSectionWrites()).toBe(0);

    await act(async () => {
      mounted.result.current.toggleSection('rendering', false);
    });
    expect(mounted.result.current.overrides).toEqual({ rendering: true });
    expect(countSectionWrites()).toBe(1);

    // Calling setSection with identical value is a no-op (0 extra writes)
    await act(async () => {
      mounted.result.current.setSection('rendering', true);
    });
    expect(countSectionWrites()).toBe(1);

    await mounted.unmount();

    // Fresh remount hydrates only the manually toggled key; untouched 'geometry' remains undefined
    const remounted = await renderHook(
      () => usePersistedSectionState('display', keys),
      { strictMode: true },
    );
    expect(remounted.result.current.overrides).toEqual({ rendering: true });
    expect(remounted.result.current.overrides.geometry).toBeUndefined();
    await remounted.unmount();
  });

  it('persists ControlPanel Display sections across unmount/remount (Display -> Inspect -> Display) while untouched sections keep defaults', async () => {
    const structure = loadSampleStructure('cspbbr3');
    const makeControlPanel = () =>
      createElement(ControlPanel, {
        structure,
        settings: DEFAULT_VIEWER_SETTINGS,
        selectedAtomIds: new Set<string>(),
        vectorField: null,
        renderedVectorCount: 0,
        maxVectorMagnitude: 0,
        xyzVacuumPadding: 10,
        globalElementColors: {},
        applyElementColorGlobally: false,
        onUpdateSettings: NOOP,
        onUpdateBondSpec: NOOP,
        onAddBondSpec: NOOP,
        onRemoveBondSpec: NOOP,
        onResetBondSpecsAuto: NOOP,
        onChangeVectorField: NOOP,
        onSetApplyElementColorGlobally: NOOP,
        onSetElementColor: NOOP,
        onResetElementColor: NOOP,
        onResetAllElementColors: NOOP,
      });

    const first = await renderReactTree(makeControlPanel());
    expect(getSectionExpandedAttr(first.container, 'display-section-rendering')).toBe('false');
    expect(getSectionExpandedAttr(first.container, 'display-section-geometry')).toBe('true');
    expect(getSectionExpandedAttr(first.container, 'display-section-bond-rules')).toBe('true');

    // Expand rendering (default false -> true) and collapse geometry (default true -> false)
    await clickSectionToggle(first.container, 'display-section-rendering');
    await clickSectionToggle(first.container, 'display-section-geometry');
    expect(getSectionExpandedAttr(first.container, 'display-section-rendering')).toBe('true');
    expect(getSectionExpandedAttr(first.container, 'display-section-geometry')).toBe('false');

    // Simulate switching away to Inspect tab (unmounts ControlPanel) then returning to Display
    await first.unmount();
    const second = await renderReactTree(makeControlPanel());
    expect(getSectionExpandedAttr(second.container, 'display-section-rendering')).toBe('true');
    expect(getSectionExpandedAttr(second.container, 'display-section-geometry')).toBe('false');
    expect(getSectionExpandedAttr(second.container, 'display-section-bond-rules')).toBe('true');
    await second.unmount();
  });

  it('persists AnalysisPanel toggled sections across tab switches while untouched sections keep smart defaults (Q2)', async () => {
    const perovskiteReport = analyzeStructure(loadSampleStructure('cspbbr3'), undefined, {
      structureName: 'CsPbBr3',
    });
    const nonPerovskiteReport = analyzeStructure(loadSampleStructure('mg-hcp'), undefined, {
      structureName: 'Mg',
    });

    const makeAnalysisPanel = (report: typeof perovskiteReport) =>
      createElement(AnalysisPanel, {
        report,
        sourceLabel: report.structureName,
        analysisTabs: [],
        referenceSelectValue: '',
        isSelfReference: false,
        selfReferenceKind: null,
        projectReferenceOption: null,
        siblingPoscarOption: null,
        isLoadingReference: false,
        referenceLoadError: null,
        sharedSettings: {
          referenceTabId: null,
          shannonPresetOverrides: {},
          shannonRadiusOverrides: {},
        },
        activeTabSettings: { pairCutoffOverrides: {}, siteAssignments: {} },
        selectedAtomIds: new Set<string>(),
        onSelectReferenceValue: NOOP,
        onSetFormulaUnitsZ: NOOP,
        onSetCutoffMode: NOOP,
        onSetPairCutoffOverride: NOOP,
        onClearPairCutoffOverrides: NOOP,
        onSetCovalentScale: NOOP,
        onSetSiteAssignment: NOOP,
        onClearSiteAssignments: NOOP,
        onSetShannonPresetOverride: NOOP,
        onSetShannonRadiusOverride: NOOP,
        onClearShannonOverrides: NOOP,
        onSelectAtoms: NOOP,
      });

    const first = await renderReactTree(makeAnalysisPanel(perovskiteReport));
    // Smart defaults: perovskite expanded for CsPbBr3, lattice collapsed, bonds expanded
    expect(getSectionExpandedAttr(first.container, 'analysis-section-perovskite')).toBe('true');
    expect(getSectionExpandedAttr(first.container, 'analysis-section-lattice')).toBe('false');
    expect(getSectionExpandedAttr(first.container, 'analysis-section-bonds')).toBe('true');

    // Manually expand lattice only; leave perovskite untouched
    await clickSectionToggle(first.container, 'analysis-section-lattice');
    expect(getSectionExpandedAttr(first.container, 'analysis-section-lattice')).toBe('true');

    // Unmount (switch to Symmetry tab) and remount with a non-perovskite structure:
    // manually toggled lattice stays expanded, untouched perovskite follows smart default (false)
    await first.unmount();
    const second = await renderReactTree(makeAnalysisPanel(nonPerovskiteReport));
    expect(getSectionExpandedAttr(second.container, 'analysis-section-lattice')).toBe('true');
    expect(getSectionExpandedAttr(second.container, 'analysis-section-perovskite')).toBe('false');
    expect(getSectionExpandedAttr(second.container, 'analysis-section-bonds')).toBe('true');
    await second.unmount();
  });

  it('persists ElectronicControlPanel toggled sections while keeping smart !hasData default for untouched Source (Q2)', async () => {
    const findElectronicToggleButtons = (
      container: { querySelectorAll: (s: string) => unknown[] },
    ) => {
      const buttons = container.querySelectorAll('[aria-expanded]') as Array<{
        getAttribute: (name: string) => string | null;
      }>;
      return buttons;
    };

    const makePanel = (hasData: boolean) =>
      createElement(ElectronicControlPanel, {
        workspace: makeMinimalElectronicWorkspace(hasData),
        inspectorMode: 'docked',
        open: true,
        onCloseOverlay: NOOP,
        mobileSheetSnap: 'collapsed',
        onChangeMobileSheetSnap: NOOP,
      });

    // Empty workspace: Unfolding (index 0, default false when !hasWavecar) and Source (index 1, smart default true when !hasData)
    const emptyTree = await renderReactTree(makePanel(false));
    const emptyBtns = findElectronicToggleButtons(emptyTree.container);
    expect(emptyBtns).toHaveLength(2);
    expect(emptyBtns[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(emptyBtns[1]!.getAttribute('aria-expanded')).toBe('true');
    await emptyTree.unmount();

    // Loaded workspace (Unfolding & Source untouched): Axes (0 -> true), Unfolding (1 -> false), Source (2 -> false)
    const loadedTree = await renderReactTree(makePanel(true));
    const loadedBtns = findElectronicToggleButtons(loadedTree.container);
    expect(loadedBtns).toHaveLength(3);
    expect(loadedBtns[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(loadedBtns[1]!.getAttribute('aria-expanded')).toBe('false');
    expect(loadedBtns[2]!.getAttribute('aria-expanded')).toBe('false');

    // User manually collapses Axes (0) and manually expands Source (2); leave Unfolding (1) untouched
    await act(async () => {
      (getElementReactProps(loadedBtns[0])?.onClick as (() => void) | undefined)?.();
    });
    await act(async () => {
      (getElementReactProps(loadedBtns[2])?.onClick as (() => void) | undefined)?.();
    });
    expect(loadedBtns[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(loadedBtns[1]!.getAttribute('aria-expanded')).toBe('false');
    expect(loadedBtns[2]!.getAttribute('aria-expanded')).toBe('true');
    await loadedTree.unmount();

    // Remounting loaded workspace remembers both manual choices while untouched Unfolding stays collapsed
    const remountedTree = await renderReactTree(makePanel(true));
    const remountedBtns = findElectronicToggleButtons(remountedTree.container);
    expect(remountedBtns).toHaveLength(3);
    expect(remountedBtns[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(remountedBtns[1]!.getAttribute('aria-expanded')).toBe('false');
    expect(remountedBtns[2]!.getAttribute('aria-expanded')).toBe('true');
    await remountedTree.unmount();

    // Legacy persisted electronic section overrides (without 'unfolding' key) preserve old choices & default Unfolding to hasWavecar
    writePersistedSectionOverrides('electronic', { axes: false, source: true }, storageMock.storage);
    const wavecarWs = {
      ...makeMinimalElectronicWorkspace(true),
      loadedFiles: [
        {
          role: 'wavecar' as const,
          name: 'WAVECAR',
          path: 'band/WAVECAR',
          size: 1024,
          status: 'loaded' as const,
        },
      ],
    };
    const wavecarTree = await renderReactTree(
      createElement(ElectronicControlPanel, {
        workspace: wavecarWs,
        inspectorMode: 'docked',
        open: true,
        onCloseOverlay: NOOP,
        mobileSheetSnap: 'collapsed',
        onChangeMobileSheetSnap: NOOP,
      }),
    );
    const wavecarBtns = findElectronicToggleButtons(wavecarTree.container);
    expect(wavecarBtns).toHaveLength(3);
    expect(wavecarBtns[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(wavecarBtns[1]!.getAttribute('aria-expanded')).toBe('true');
    expect(wavecarBtns[2]!.getAttribute('aria-expanded')).toBe('true');
    await wavecarTree.unmount();
  });
});
