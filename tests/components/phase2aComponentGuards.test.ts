import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CameraSnapshotState } from '../../src/io';
import { findProjectNodeById, scanProjectFiles } from '../../src/project';
import {
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  DEFAULT_VIEWER_SETTINGS,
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

const {
  viewportInstances,
  downloadBlobFileSpy,
  downloadTextFileSpy,
} = vi.hoisted(() => ({
  viewportInstances: [] as Array<{
    readonly setSceneData: ReturnType<typeof vi.fn>;
    readonly setCameraState: ReturnType<typeof vi.fn>;
    readonly setProjection: ReturnType<typeof vi.fn>;
    readonly dispose: ReturnType<typeof vi.fn>;
  }>,
  downloadBlobFileSpy: vi.fn(),
  downloadTextFileSpy: vi.fn(),
}));

vi.mock('../../src/renderer', () => {
  class MockAxisGizmo {
    setLattice = vi.fn();
    setTheme = vi.fn();
    render = vi.fn();
  }
  class MockCrystalViewport {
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
    isUsingSoftwareGl = vi.fn(() => false);
    getRenderFrameCount = vi.fn(() => 0);
    dispose = vi.fn();

    constructor() {
      viewportInstances.push(this);
    }
  }
  return {
    AxisGizmo: MockAxisGizmo,
    CrystalViewport: MockCrystalViewport,
  };
});

vi.mock('../../src/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/platform')>();
  return {
    ...actual,
    downloadBlobFile: downloadBlobFileSpy,
    downloadTextFile: downloadTextFileSpy,
  };
});

import { ViewportCanvas } from '../../src/components/ViewportCanvas';
import { BatchAnalysisModal } from '../../src/components/BatchAnalysisModal';
import { ImportModal } from '../../src/components/ImportModal';
import { VectorOverlaySection } from '../../src/components/VectorOverlaySection';
import { ElectronicExportModal } from '../../src/components/electronic/ElectronicExportModal';
import { DEFAULT_ELECTRONIC_PLOT_SETTINGS, type UseElectronicWorkspaceReturn } from '../../src/hooks';
import { EMPTY_PER_TAB_ANALYSIS_SETTINGS } from '../../src/hooks/useStructureAnalysis';

interface FakeNodeLike {
  readonly tagName?: string;
  readonly childNodes?: readonly FakeNodeLike[];
  readonly nodeValue?: string | null;
  readonly textContent?: string;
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

function readAllText(root: FakeNodeLike): string {
  const parts: string[] = [];
  const walk = (node: FakeNodeLike) => {
    if (typeof node.nodeValue === 'string') {
      parts.push(node.nodeValue);
    } else if ((!node.childNodes || node.childNodes.length === 0) && typeof node.textContent === 'string' && node.textContent.length > 0) {
      parts.push(node.textContent);
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return parts.join('');
}

const RELAXED_POSCAR = [
  'CsPbBr3 relaxed',
  '1.0',
  '5.87 0.00 0.00',
  '0.00 5.87 0.00',
  '0.00 0.00 5.87',
  'Cs Pb Br',
  '1 1 3',
  'Direct',
  '0.00 0.00 0.00',
  '0.51 0.50 0.50',
  '0.50 0.50 0.00',
  '0.50 0.00 0.50',
  '0.00 0.50 0.50',
].join('\n');

describe('Phase 2A component StrictMode and async lifecycle guards', () => {
  beforeEach(() => {
    installTestDomGlobals();
    viewportInstances.length = 0;
    downloadBlobFileSpy.mockReset();
    downloadTextFileSpy.mockReset();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('preserves one-shot restored camera state across React 19 StrictMode double-mount in ViewportCanvas', async () => {
    const structure = loadSampleStructure('cspbbr3');
    const sceneData = buildRenderScene(structure, DEFAULT_VIEWER_SETTINGS, new Set());
    const savedCamera: CameraSnapshotState = {
      projection: 'perspective',
      position: [12, 8, 15],
      target: [2.9, 2.9, 2.9],
      up: [0, 1, 0],
      orthoHalfHeight: 7.5,
      fov: 45,
    };

    let pending: CameraSnapshotState | null = savedCamera;
    const consumePendingCameraState = vi.fn(() => {
      const next = pending;
      pending = null;
      return next;
    });

    const baseProps = {
      sceneData,
      lattice: structure.lattice,
      structureKey: 1,
      cameraResetKey: 1,
      theme: 'dark' as const,
      projection: 'perspective' as const,
      showUnitCell: true,
      showSelectiveDynamics: false,
      showPolyhedra: false,
      polyhedronOpacity: 0.45,
      showPolyhedronEdges: true,
      latticePlanesData: { planes: [] },
      latticePlaneRules: [],
      vectorFieldData: { vectors: [], maxMagnitude: 0 },
      vectorOverlaySettings: DEFAULT_VECTOR_OVERLAY_SETTINGS,
      measurementAtoms: [],
      interactionMode: 'inspect' as const,
      onPick: vi.fn(),
      consumePendingCameraState,
    };

    const mounted = await renderReactTree(
      createElement(ViewportCanvas, baseProps),
      'en',
      { strictMode: true },
    );

    // StrictMode mounts, disposes, and remounts CrystalViewport
    expect(viewportInstances.length).toBe(2);
    const activeViewport = viewportInstances[1]!;

    // Surviving 2nd mount MUST restore savedCamera instead of resetting to default framing
    expect(activeViewport.setCameraState).toHaveBeenCalledWith(savedCamera);
    expect(activeViewport.setSceneData).toHaveBeenCalledWith(sceneData, false);
    expect(activeViewport.setSceneData).not.toHaveBeenCalledWith(sceneData, true);

    // Loading a subsequent structure with no pending camera must perform normal reset
    await mounted.rerender(
      createElement(ViewportCanvas, {
        ...baseProps,
        structureKey: 2,
      }),
    );
    expect(activeViewport.setSceneData).toHaveBeenCalledWith(sceneData, true);

    await mounted.unmount();
  });

  it('recovers from per-node throws in BatchAnalysisModal and does not re-parse on activeProjectNodeId switch', async () => {
    const projectIndex = scanProjectFiles(
      [
        { path: 'Series/NodeBad/relax/CONTCAR', size: 1000 },
        { path: 'Series/NodeGood/relax/CONTCAR', size: 1000 },
      ],
      { projectName: 'Series', sourceType: 'folder', projectId: 'batch-1' },
    );
    const selectedIds = new Set(['NodeBad/relax', 'NodeGood/relax']);
    const goodStructure = loadSampleStructure('cspbbr3');

    const loadProjectNodeStructure = vi.fn(async (nodeId: string) => {
      if (nodeId === 'NodeBad/relax') {
        throw new Error('Corrupt POSCAR IO failure');
      }
      const goodNode = findProjectNodeById(projectIndex.rootNodes, 'NodeGood/relax')!;
      return {
        ok: true as const,
        structure: goodStructure,
        node: goodNode,
        fileEntry: goodNode.calculation!.structureFiles[0]!,
        ioWarnings: [] as const,
        usedEmptyContcarFallback: false,
      };
    });

    const baseProps = {
      open: true,
      initialSource: 'project-nodes' as const,
      analysisTabs: [],
      activeTabId: 'tab-1',
      referenceTabId: null,
      maxTabs: 12,
      initialCutoffMode: 'halide-fixed' as const,
      sharedSettings: {
        referenceTabId: null,
        shannonPresetOverrides: {},
        shannonRadiusOverrides: {},
      },
      perTabSettingsByTabId: { 'tab-1': EMPTY_PER_TAB_ANALYSIS_SETTINGS },
      projectIndex,
      selectedProjectNodeIds: selectedIds,
      projectReferenceNodeId: null,
      activeProjectNodeId: 'NodeGood/relax' as string | null,
      loadProjectNodeStructure,
      onClose: vi.fn(),
      onSetReferenceTabId: vi.fn(),
      onSelectTab: vi.fn(),
    };

    const mounted = await renderReactTree(createElement(BatchAnalysisModal, baseProps));
    await act(async () => {
      await flushMicrotasks(12);
    });

    expect(loadProjectNodeStructure).toHaveBeenCalledTimes(2);
    const renderedText = readAllText(mounted.container);
    // Throwing node is recorded as skipped, good node parsed, and progress finished
    expect(renderedText).toContain('Skipped 1 unreadable or uncached node(s): NodeBad/relax');
    expect(renderedText).toContain('NodeGood/relax');
    expect(renderedText).not.toContain('Loading project structures');

    // Switching activeProjectNodeId must NOT re-trigger batch structure parsing
    await mounted.rerender(
      createElement(BatchAnalysisModal, {
        ...baseProps,
        activeProjectNodeId: 'NodeBad/relax',
      }),
    );
    await act(async () => {
      await flushMicrotasks(8);
    });
    expect(loadProjectNodeStructure).toHaveBeenCalledTimes(2);

    await mounted.unmount();
  });

  it('guards ImportModal against isZipSignature throws and stale file reads after modal closes', async () => {
    const onLoadText = vi.fn(() => true);
    const onClose = vi.fn();
    const onImportProjectZip = vi.fn(async () => true);

    const baseProps = {
      open: true,
      activeSampleId: null,
      parseError: null,
      importTarget: 'replace' as const,
      canAddTab: true,
      maxTabs: 12,
      onChangeImportTarget: vi.fn(),
      xyzVacuumPadding: 5,
      onChangeXyzVacuumPadding: vi.fn(),
      onClose,
      onLoadText,
      onSelectSample: vi.fn(() => true),
      onImportProjectZip,
    };

    const mounted = await renderReactTree(createElement(ImportModal, baseProps));

    const fileInputs = collectElements(
      mounted.container,
      (node, props) => node.tagName === 'INPUT' && props?.type === 'file',
    );
    expect(fileInputs.length).toBeGreaterThanOrEqual(1);
    const singleFileInput = fileInputs[0]!;
    const onChange = singleFileInput.props?.onChange as (e: unknown) => void;

    // 1. Throwing inside isZipSignature (file.slice().arrayBuffer()) is caught and displays errReadFile
    const throwingZipCheckFile = {
      name: 'POSCAR',
      slice: () => ({
        arrayBuffer: () => Promise.reject(new Error('Permission denied')),
      }),
      text: () => Promise.resolve(RELAXED_POSCAR),
    } as unknown as File;

    await act(async () => {
      onChange({ target: { files: [throwingZipCheckFile], value: 'POSCAR' } });
      await flushMicrotasks(8);
    });
    expect(onLoadText).not.toHaveBeenCalled();
    expect(readAllText(mounted.container)).toContain('Failed to read');

    // 2. Closing modal while file.text() is pending discards stale onLoadText and onClose
    const textDeferred = createDeferred<string>();
    const slowFile = {
      name: 'POSCAR',
      slice: () => ({
        arrayBuffer: () => Promise.resolve(new Uint8Array([0x43, 0x73, 0x50, 0x62]).buffer),
      }),
      text: () => textDeferred.promise,
    } as unknown as File;

    await act(async () => {
      onChange({ target: { files: [slowFile], value: 'POSCAR' } });
      await flushMicrotasks(4);
    });

    await mounted.rerender(createElement(ImportModal, { ...baseProps, open: false }));

    await act(async () => {
      textDeferred.resolve(RELAXED_POSCAR);
      await flushMicrotasks(8);
    });

    expect(onLoadText).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await mounted.unmount();
  });

  it('discards stale diff vector load in VectorOverlaySection when structure switches mid-read', async () => {
    const structureA = loadSampleStructure('cspbbr3');
    const structureB = loadSampleStructure('mg-hcp');
    const onChangeVectorField = vi.fn();
    const onUpdateSettings = vi.fn();

    const baseProps = {
      structure: structureA,
      settings: DEFAULT_VIEWER_SETTINGS,
      selectedAtomIds: new Set<string>(),
      vectorField: null,
      renderedVectorCount: 0,
      maxMagnitude: 0,
      xyzVacuumPadding: 5,
      onUpdateSettings,
      onChangeVectorField,
    };

    const mounted = await renderReactTree(createElement(VectorOverlaySection, baseProps));

    // Switch to the 'diff' input tab so the diff file input is rendered
    const diffTabButtons = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node).includes('Relaxation diff'),
    );
    expect(diffTabButtons.length).toBeGreaterThanOrEqual(1);
    const clickDiffTab = diffTabButtons[0]!.props?.onClick as () => void;
    await act(async () => {
      clickDiffTab();
    });

    const fileInputs = collectElements(
      mounted.container,
      (node, props) => node.tagName === 'INPUT' && props?.type === 'file',
    );
    expect(fileInputs.length).toBe(1);
    const onChange = fileInputs[0]!.props?.onChange as (e: unknown) => void;

    const diffDeferred = createDeferred<string>();
    const diffFile = {
      name: 'CONTCAR',
      text: () => diffDeferred.promise,
    } as unknown as File;

    await act(async () => {
      onChange({ target: { files: [diffFile], value: 'CONTCAR' } });
      await flushMicrotasks(4);
    });

    // Switch structure (simulating active tab switch) before file.text() resolves
    await mounted.rerender(
      createElement(VectorOverlaySection, {
        ...baseProps,
        structure: structureB,
      }),
    );

    await act(async () => {
      diffDeferred.resolve(RELAXED_POSCAR);
      await flushMicrotasks(8);
    });

    expect(onChangeVectorField).not.toHaveBeenCalled();

    await mounted.unmount();
  });

  it('cancels ElectronicExportModal PNG download when modal closes before rasterization completes', async () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const originalImage = globalThis.Image;
    const imageLoadDeferred = createDeferred<void>();

    URL.createObjectURL = vi.fn(() => 'blob:mock-svg');
    URL.revokeObjectURL = vi.fn();

    class FakeImage {
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        void imageLoadDeferred.promise.then(() => {
          this.onload?.();
        });
      }
    }
    Object.defineProperty(globalThis, 'Image', {
      value: FakeImage,
      configurable: true,
      writable: true,
    });

    const originalCreateElement = document.createElement.bind(document);
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = originalCreateElement(tag) as unknown as Record<string, unknown>;
      if (tag === 'canvas') {
        el.width = 0;
        el.height = 0;
        el.getContext = () => ({
          fillStyle: '',
          fillRect: vi.fn(),
          drawImage: vi.fn(),
        });
        el.toBlob = (cb: (blob: Blob | null) => void) => {
          cb(new Blob(['png-bytes'], { type: 'image/png' }));
        };
      }
      return el as unknown as HTMLElement;
    });

    try {
      const mockWorkspace = {
        bandData: null,
        dosData: {
          spinMode: 1,
          eFermi: 0,
          energies: new Float32Array([-2, -1, 0, 1, 2]),
          totalUp: new Float32Array([1, 2, 0, 2, 1]),
          totalDown: null,
          hasPartial: false,
          speciesNames: [],
          orbitals: [],
          pdosUp: null,
          pdosDown: null,
        },
        projectedData: null,
        resolvedFermi: { eFermi: 0, source: 'doscar' },
        bandGap: null,
        projectionChannels: [],
        plotSettings: DEFAULT_ELECTRONIC_PLOT_SETTINGS,
        groupName: 'CsPbBr3',
      } as unknown as UseElectronicWorkspaceReturn;

      const mounted = await renderReactTree(
        createElement(ElectronicExportModal, {
          open: true,
          workspace: mockWorkspace,
          appTheme: 'dark',
          onClose: vi.fn(),
        }),
      );

      // Select PNG format
      const pngButtons = collectElements(
        mounted.container,
        (node) => node.tagName === 'BUTTON' && readAllText(node).includes('PNG'),
      );
      expect(pngButtons.length).toBeGreaterThanOrEqual(1);
      await act(async () => {
        (pngButtons[0]!.props?.onClick as () => void)();
      });

      // Click Download button to start async PNG rasterization
      const downloadButtons = collectElements(
        mounted.container,
        (node) => node.tagName === 'BUTTON' && readAllText(node).includes('Download'),
      );
      expect(downloadButtons.length).toBeGreaterThanOrEqual(1);
      await act(async () => {
        (downloadButtons[0]!.props?.onClick as () => void)();
        await flushMicrotasks(4);
      });

      // Close modal while PNG rasterization is still pending
      await mounted.rerender(
        createElement(ElectronicExportModal, {
          open: false,
          workspace: mockWorkspace,
          appTheme: 'dark',
          onClose: vi.fn(),
        }),
      );

      await act(async () => {
        imageLoadDeferred.resolve();
        await flushMicrotasks(12);
      });

      expect(downloadBlobFileSpy).not.toHaveBeenCalled();

      await mounted.unmount();
    } finally {
      createElementSpy.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      if (originalImage === undefined) {
        delete (globalThis as Record<string, unknown>).Image;
      } else {
        Object.defineProperty(globalThis, 'Image', {
          value: originalImage,
          configurable: true,
          writable: true,
        });
      }
    }
  });
});
