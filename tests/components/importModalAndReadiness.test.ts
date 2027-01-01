import { createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CrystalViewportCallbacks } from '../../src/renderer';
import {
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  DEFAULT_VIEWER_SETTINGS,
  SAMPLE_STRUCTURES,
  buildRenderScene,
  loadSampleStructure,
} from '../../src/viewer';
import { createDeferred, flushMicrotasks } from '../helpers/deferred';
import {
  act,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

const { mockViewportState } = vi.hoisted(() => ({
  mockViewportState: {
    softwareGl: false,
    instances: [] as Array<{
      readonly container: HTMLElement;
      readonly callbacks: CrystalViewportCallbacks;
      readonly dispose: ReturnType<typeof vi.fn>;
    }>,
  },
}));

vi.mock('../../src/renderer', () => {
  class MockAxisGizmo {
    setLattice = vi.fn();
    setTheme = vi.fn();
    render = vi.fn();
  }
  class MockCrystalViewport {
    readonly container: HTMLElement;
    readonly callbacks: CrystalViewportCallbacks;
    private readonly softwareGlFlag: boolean;
    private frameCount = 0;

    setSceneData = vi.fn();
    setCameraState = vi.fn();
    setProjection = vi.fn();
    setTheme = vi.fn();
    setShowUnitCell = vi.fn();
    setShowSelectiveDynamics = vi.fn();
    setPolyhedraStyle = vi.fn();
    setShadingStyle = vi.fn();
    setSilhouetteOutline = vi.fn();
    setDepthCueing = vi.fn();
    setLatticePlanes = vi.fn();
    setLatticePlanesStyle = vi.fn();
    setVectorField = vi.fn();
    setMeasurementAtoms = vi.fn();
    setMeasurements = vi.fn();
    setHighlightAnnotations = vi.fn();
    setInteractionMode = vi.fn();
    setBoxSelectMode = vi.fn();
    setMultiSelectMode = vi.fn();
    setViewportBottomInset = vi.fn();
    alignToAxis = vi.fn();
    resetView = vi.fn();
    getCameraState = vi.fn(() => null);
    captureSnapshot = vi.fn();
    getViewportSize = vi.fn(() => ({ width: 1280, height: 720 }));
    getMaxRenderSize = vi.fn(() => 4096);
    isUsingSoftwareGl = vi.fn(() => this.softwareGlFlag);
    getRenderFrameCount = vi.fn(() => this.frameCount);
    dispose = vi.fn();

    constructor(container: HTMLElement, callbacks: CrystalViewportCallbacks) {
      this.container = container;
      this.callbacks = callbacks;
      this.softwareGlFlag = mockViewportState.softwareGl;
      mockViewportState.instances.push({
        container,
        callbacks,
        dispose: this.dispose,
      });
    }
  }
  return {
    AxisGizmo: MockAxisGizmo,
    CrystalViewport: MockCrystalViewport,
  };
});

import { ImportModal, type ImportModalProps } from '../../src/components/ImportModal';
import { ViewportCanvas, type ViewportCanvasProps } from '../../src/components/ViewportCanvas';
import { ElectronicPlotCanvas } from '../../src/components/electronic/ElectronicPlotCanvas';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  getBuiltInDemoProjectId,
  type UseElectronicWorkspaceReturn,
} from '../../src/hooks';
import type { DosData } from '../../src/analysis/electronic';

interface FakeNodeLike {
  readonly tagName?: string;
  readonly childNodes?: readonly FakeNodeLike[];
  readonly nodeValue?: string | null;
  readonly textContent?: string;
  readonly getAttribute?: (name: string) => string | null;
  readonly hasAttribute?: (name: string) => boolean;
}

function getReactProps(node: FakeNodeLike): Record<string, unknown> | null {
  const record = node as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key.startsWith('__reactProps$')) {
      return (record[key] as Record<string, unknown>) ?? null;
    }
  }
  return null;
}

function collectElements(
  root: FakeNodeLike,
  predicate: (node: FakeNodeLike, props: Record<string, unknown> | null) => boolean,
): Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> {
  const found: Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> = [];
  const walk = (node: FakeNodeLike) => {
    const props = getReactProps(node);
    if (predicate(node, props)) {
      found.push({ node, props });
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return found;
}

function findByTestId(
  root: FakeNodeLike,
  testId: string,
): { readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null } | null {
  return (
    collectElements(
      root,
      (node, props) =>
        props?.['data-testid'] === testId || node.getAttribute?.('data-testid') === testId,
    )[0] ?? null
  );
}

function readAllText(root: FakeNodeLike): string {
  const parts: string[] = [];
  const walk = (node: FakeNodeLike) => {
    if (typeof node.nodeValue === 'string') {
      parts.push(node.nodeValue);
    } else if (
      (!node.childNodes || node.childNodes.length === 0) &&
      typeof node.textContent === 'string' &&
      node.textContent.length > 0
    ) {
      parts.push(node.textContent);
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return parts.join('');
}

function makeImportModalProps(overrides: Partial<ImportModalProps> = {}): ImportModalProps {
  return {
    open: true,
    activeSampleId: 'cspbbr3',
    activeProjectId: null,
    builtInDemoStatus: 'idle',
    parseError: null,
    xyzVacuumPadding: 10,
    importTarget: 'replace',
    canAddTab: true,
    maxTabs: 16,
    onChangeImportTarget: vi.fn(),
    onChangeXyzVacuumPadding: vi.fn(),
    onClose: vi.fn(),
    onLoadText: vi.fn(() => true),
    onSelectSample: vi.fn(() => true),
    onImportProjectZip: vi.fn(async () => true),
    onImportProjectFolder: vi.fn(async () => true),
    onLoadBuiltInProjectDemo: vi.fn(async () => true),
    ...overrides,
  };
}

async function switchImportModalToProjectTab(root: FakeNodeLike): Promise<void> {
  const projectTabRadio = collectElements(
    root,
    (_node, props) => props?.role === 'radio',
  )[1];
  expect(projectTabRadio).toBeDefined();
  await act(async () => {
    (projectTabRadio!.props?.onClick as (e: unknown) => void)?.({});
  });
}

function makeElectronicWorkspace(
  overrides: Partial<UseElectronicWorkspaceReturn> = {},
): UseElectronicWorkspaceReturn {
  return {
    status: 'idle',
    errorMessage: null,
    groupId: null,
    groupName: null,
    activeGroup: null,
    loadedFiles: [],
    uncachedFiles: [],
    needsHandleReconnect: false,
    progress: {
      active: false,
      phase: 'reading',
      fileName: null,
      bytesRead: 0,
      totalBytes: null,
      percent: null,
    },
    bandData: null,
    dosData: null,
    projectedBand: null,
    projectedData: null,
    resolvedFermi: { eFermi: 0, source: 'doscar' },
    bandGap: null,
    projectionChannels: [],
    plotSettings: DEFAULT_ELECTRONIC_PLOT_SETTINGS,
    previewContainerSize: { width: 800, height: 500 },
    setPreviewContainerSize: vi.fn(),
    updatePlotSettings: vi.fn(),
    resetPlotSettings: vi.fn(),
    cycleGapMarkerPair: vi.fn(),
    loadElectronicFromGroup: vi.fn(async () => true),
    loadElectronicFromProjectNode: vi.fn(async () => true),
    loadStandaloneElectronicFiles: vi.fn(async () => true),
    loadElectronicFolder: vi.fn(async () => true),
    cancelElectronicLoad: vi.fn(),
    clearElectronicWorkspace: vi.fn(),
    reloadActiveElectronic: vi.fn(async () => true),
    unfoldedBand: null,
    unfoldingStatus: 'idle',
    unfoldingError: null,
    unfoldingProgress: null,
    unfoldingMetadata: null,
    runBandUnfolding: vi.fn(async () => true),
    cancelBandUnfolding: vi.fn(),
    clearBandUnfolding: vi.fn(),
    electronicTabs: [],
    electronicTabGroups: [],
    activeElectronicTabId: null,
    canAddElectronicTab: true,
    switchElectronicTab: vi.fn(),
    closeElectronicTab: vi.fn(),
    ensureActiveTabHydrated: vi.fn(async () => true),
    reorderElectronicTabs: vi.fn(),
    createElectronicTabGroup: vi.fn(() => null),
    addElectronicTabToGroup: vi.fn(),
    removeElectronicTabFromGroup: vi.fn(),
    toggleElectronicTabGroupCollapsed: vi.fn(),
    renameElectronicTabGroup: vi.fn(),
    recolorElectronicTabGroup: vi.fn(),
    ungroupElectronicTabGroup: vi.fn(),
    captureTabsState: vi.fn(),
    restoreTabsState: vi.fn(),
    evictHotCacheForProject: vi.fn(),
    ...overrides,
  } as unknown as UseElectronicWorkspaceReturn;
}

const SAMPLE_DOS_DATA: DosData = {
  spinMode: 1,
  nGrid: 7,
  eFermi: 0,
  energies: new Float64Array([-3, -2, -1, 0, 1, 2, 3]),
  totalUp: new Float32Array([0.5, 1.4, 2.0, 0.0, 1.8, 1.2, 0.4]),
  totalDown: null,
  hasPartial: false,
  speciesNames: [],
  orbitalLabels: [],
  orbitalBasis: null,
  partialUp: null,
  partialDown: null,
};

describe('Phase 2 ImportModal built-in VASP project templates and readiness signals', () => {
  beforeEach(() => {
    installTestDomGlobals();
    mockViewportState.softwareGl = false;
    mockViewportState.instances.length = 0;
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('preserves single-tab 3 synchronous SAMPLE_STRUCTURES and renders bilingual built-in project template with zero file accept filters', async () => {
    for (const locale of ['en', 'zh-TW'] as const) {
      const mounted = await renderReactTree(
        createElement(ImportModal, makeImportModalProps()),
        locale,
      );

      // Single tab keeps all 3 built-in demonstration structures and zero accept= filters
      const singleText = readAllText(mounted.container);
      for (const sample of SAMPLE_STRUCTURES) {
        expect(singleText).toContain(sample.formula);
      }
      const singleFileInputs = collectElements(
        mounted.container,
        (node, props) => node.tagName === 'INPUT' && props?.type === 'file',
      );
      expect(singleFileInputs.length).toBeGreaterThanOrEqual(1);
      for (const input of singleFileInputs) {
        expect(input.props?.accept).toBeUndefined();
        expect(input.node.getAttribute?.('accept')).toBeNull();
      }

      // Switch to Project tab and verify built-in CsPbBr3 VASP demo button and description
      await switchImportModalToProjectTab(mounted.container);
      const demoBtn = findByTestId(mounted.container, 'import-builtin-project-demo-btn');
      expect(demoBtn).not.toBeNull();
      expect(demoBtn!.node.tagName).toBe('BUTTON');
      expect(demoBtn!.props?.disabled).toBe(false);

      const demoText = readAllText(demoBtn!.node);
      expect(demoText).toContain('CsPbBr3');
      expect(demoText).toContain('band/');
      expect(demoText).toContain('dos/');
      expect(demoText).toContain('LORBIT=11');

      const projectFileInputs = collectElements(
        mounted.container,
        (node, props) => node.tagName === 'INPUT' && props?.type === 'file',
      );
      expect(projectFileInputs.length).toBeGreaterThanOrEqual(1);
      for (const input of projectFileInputs) {
        expect(input.props?.accept).toBeUndefined();
        expect(input.node.getAttribute?.('accept')).toBeNull();
      }

      await mounted.unmount();
    }
  });

  it('handles built-in project template loading state, active indicator, success close, error alert, and stale close guard', async () => {
    const loadDeferred = createDeferred<boolean>();
    const onLoadBuiltInProjectDemo = vi.fn(() => loadDeferred.promise);
    const onClose = vi.fn();

    const baseProps = makeImportModalProps({
      activeProjectId: getBuiltInDemoProjectId('cspbbr3-demo'),
      onLoadBuiltInProjectDemo,
      onClose,
    });
    const mounted = await renderReactTree(createElement(ImportModal, baseProps), 'en');
    await switchImportModalToProjectTab(mounted.container);

    const activeDemoBtn = findByTestId(mounted.container, 'import-builtin-project-demo-btn')!;
    expect(readAllText(activeDemoBtn.node)).toContain('Active');

    // Click to load: enters disabled / aria-busy loading state until promise resolves
    await act(async () => {
      (activeDemoBtn.props?.onClick as () => void)();
      await flushMicrotasks(2);
    });

    expect(onLoadBuiltInProjectDemo).toHaveBeenCalledWith('cspbbr3-demo', { silent: false });
    const loadingBtn = findByTestId(mounted.container, 'import-builtin-project-demo-btn')!;
    expect(loadingBtn.props?.disabled).toBe(true);
    expect(loadingBtn.props?.['aria-busy']).toBe(true);
    expect(readAllText(loadingBtn.node)).toContain('Loading...');
    expect(onClose).not.toHaveBeenCalled();

    // Resolve true -> closes modal
    await act(async () => {
      loadDeferred.resolve(true);
      await flushMicrotasks(6);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Resolve false -> stays open and displays role="alert" bilingual error message
    const failLoader = vi.fn(async () => false);
    const onCloseFail = vi.fn();
    await mounted.rerender(
      createElement(
        ImportModal,
        makeImportModalProps({
          onLoadBuiltInProjectDemo: failLoader,
          onClose: onCloseFail,
        }),
      ),
    );
    const retryBtn = findByTestId(mounted.container, 'import-builtin-project-demo-btn')!;
    await act(async () => {
      (retryBtn.props?.onClick as () => void)();
      await flushMicrotasks(6);
    });
    expect(onCloseFail).not.toHaveBeenCalled();
    const alerts = collectElements(mounted.container, (_n, p) => p?.role === 'alert');
    expect(alerts).toHaveLength(1);
    expect(readAllText(alerts[0]!.node)).toContain('Failed to load the built-in project template');

    // Closing modal while load is pending suppresses stale onClose
    const staleDeferred = createDeferred<boolean>();
    const onCloseStale = vi.fn();
    await mounted.rerender(
      createElement(
        ImportModal,
        makeImportModalProps({
          onLoadBuiltInProjectDemo: vi.fn(() => staleDeferred.promise),
          onClose: onCloseStale,
        }),
      ),
    );
    const staleBtn = findByTestId(mounted.container, 'import-builtin-project-demo-btn')!;
    await act(async () => {
      (staleBtn.props?.onClick as () => void)();
      await flushMicrotasks(2);
    });
    await mounted.rerender(
      createElement(
        ImportModal,
        makeImportModalProps({
          open: false,
          onClose: onCloseStale,
        }),
      ),
    );
    await act(async () => {
      staleDeferred.resolve(true);
      await flushMicrotasks(6);
    });
    expect(onCloseStale).not.toHaveBeenCalled();

    // External builtInDemoStatus='loading' disables template button immediately
    await mounted.rerender(
      createElement(
        ImportModal,
        makeImportModalProps({
          open: true,
          builtInDemoStatus: 'loading',
        }),
      ),
    );
    const externalLoadingBtn = findByTestId(
      mounted.container,
      'import-builtin-project-demo-btn',
    )!;
    expect(externalLoadingBtn.props?.disabled).toBe(true);
    expect(externalLoadingBtn.props?.['aria-busy']).toBe(true);

    await mounted.unmount();
  });

  it('updates ViewportCanvas data-webgl-ready, data-render-frame, and data-software-gl via DOM ref with zero React rerenders per frame (ADR-015, ADR-092)', async () => {
    mockViewportState.softwareGl = true;
    const structure = loadSampleStructure('cspbbr3');
    const sceneData = buildRenderScene(structure, DEFAULT_VIEWER_SETTINGS, new Set());

    let parentRenderCount = 0;
    function ViewportProbe(props: ViewportCanvasProps): ReactElement {
      parentRenderCount += 1;
      return createElement(ViewportCanvas, props);
    }

    const baseProps: ViewportCanvasProps = {
      sceneData,
      lattice: structure.lattice,
      structureKey: 1,
      cameraResetKey: 1,
      theme: 'dark',
      projection: 'perspective',
      showUnitCell: true,
      showSelectiveDynamics: false,
      showPolyhedra: false,
      polyhedronOpacity: 0.42,
      showPolyhedronEdges: true,
      latticePlanesData: { planes: [] },
      latticePlaneRules: [],
      vectorFieldData: { vectors: [], maxMagnitude: 0 },
      vectorOverlaySettings: DEFAULT_VECTOR_OVERLAY_SETTINGS,
      measurementAtoms: [],
      interactionMode: 'inspect',
      onPick: vi.fn(),
    };

    const mounted = await renderReactTree(createElement(ViewportProbe, baseProps));
    const rootMatch = findByTestId(mounted.container, 'crystal-viewport');
    expect(rootMatch).not.toBeNull();
    const rootNode = rootMatch!.node;

    expect(rootNode.getAttribute?.('data-webgl-ready')).toBe('false');
    expect(rootNode.getAttribute?.('data-render-frame')).toBe('0');
    expect(rootNode.getAttribute?.('data-software-gl')).toBe('true');

    const viewportInstance = mockViewportState.instances[0]!;
    expect(viewportInstance).toBeDefined();

    const rendersBeforeFrames = parentRenderCount;
    for (let frame = 1; frame <= 5; frame += 1) {
      viewportInstance.callbacks.onFrameRendered?.(frame);
    }

    expect(rootNode.getAttribute?.('data-webgl-ready')).toBe('true');
    expect(rootNode.getAttribute?.('data-render-frame')).toBe('5');
    expect(rootNode.getAttribute?.('data-software-gl')).toBe('true');
    // Strictly zero React rerenders caused by per-frame updates
    expect(parentRenderCount).toBe(rendersBeforeFrames);

    // Subsequent React prop rerender must NOT clobber imperative DOM readiness attributes
    await mounted.rerender(
      createElement(ViewportProbe, {
        ...baseProps,
        theme: 'light',
      }),
    );
    expect(rootNode.getAttribute?.('data-webgl-ready')).toBe('true');
    expect(rootNode.getAttribute?.('data-render-frame')).toBe('5');
    expect(rootNode.getAttribute?.('data-software-gl')).toBe('true');

    // WebGL context lost flips data-webgl-ready back to 'false' until a post-restore frame renders
    await act(async () => {
      viewportInstance.callbacks.onContextLostChange?.(true);
    });
    expect(rootNode.getAttribute?.('data-webgl-ready')).toBe('false');
    expect(rootNode.getAttribute?.('data-render-frame')).toBe('5');

    await act(async () => {
      viewportInstance.callbacks.onContextLostChange?.(false);
    });
    expect(rootNode.getAttribute?.('data-webgl-ready')).toBe('false');

    viewportInstance.callbacks.onFrameRendered?.(6);
    expect(rootNode.getAttribute?.('data-webgl-ready')).toBe('true');
    expect(rootNode.getAttribute?.('data-render-frame')).toBe('6');

    await mounted.unmount();
    expect(rootNode.getAttribute?.('data-webgl-ready')).toBe('false');
  });

  it('exposes accurate data-electronic-status and data-plot-ready across ElectronicPlotCanvas states (ADR-092)', async () => {
    const cases: Array<{
      readonly label: string;
      readonly workspace: UseElectronicWorkspaceReturn;
      readonly expectedStatus: string;
      readonly expectedReady: 'true' | 'false';
    }> = [
      {
        label: 'idle empty',
        workspace: makeElectronicWorkspace({ status: 'idle', dosData: null, bandData: null }),
        expectedStatus: 'idle',
        expectedReady: 'false',
      },
      {
        label: 'loading',
        workspace: makeElectronicWorkspace({ status: 'loading', dosData: null, bandData: null }),
        expectedStatus: 'loading',
        expectedReady: 'false',
      },
      {
        label: 'ready without layout data',
        workspace: makeElectronicWorkspace({ status: 'ready', dosData: null, bandData: null }),
        expectedStatus: 'ready',
        expectedReady: 'false',
      },
      {
        label: 'ready with valid DOS layout',
        workspace: makeElectronicWorkspace({
          status: 'ready',
          dosData: SAMPLE_DOS_DATA,
          bandData: null,
        }),
        expectedStatus: 'ready',
        expectedReady: 'true',
      },
      {
        label: 'error state',
        workspace: makeElectronicWorkspace({
          status: 'error',
          errorMessage: 'Failed to parse DOSCAR',
          dosData: null,
          bandData: null,
        }),
        expectedStatus: 'error',
        expectedReady: 'false',
      },
    ];

    for (const c of cases) {
      const mounted = await renderReactTree(
        createElement(ElectronicPlotCanvas, {
          workspace: c.workspace,
          projectIndex: null,
          theme: 'dark',
        }),
      );
      const canvasEl = findByTestId(mounted.container, 'electronic-workspace-canvas');
      expect(canvasEl, c.label).not.toBeNull();
      expect(canvasEl!.props?.['data-electronic-status'], c.label).toBe(c.expectedStatus);
      expect(canvasEl!.props?.['data-plot-ready'], c.label).toBe(c.expectedReady);
      await mounted.unmount();
    }
  });
});
