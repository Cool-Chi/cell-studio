import { createElement, createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraControlBar } from '../../src/components/CameraControlBar';
import { HitDisambiguationMenu } from '../../src/components/HitDisambiguationMenu';
import {
  InspectorPanel,
  type InspectorAnalysisSlice,
  type InspectorDisplaySlice,
  type InspectorInspectSlice,
  type InspectorLayoutSlice,
  type InspectorSymmetrySlice,
} from '../../src/components/InspectorPanel';
import {
  MeasurementOverlayLayer,
  type MeasurementOverlayLayerHandle,
} from '../../src/components/MeasurementOverlayLayer';
import { ShortcutsModal } from '../../src/components/ShortcutsModal';
import {
  buildRenderScene,
  DEFAULT_VIEWER_SETTINGS,
  loadSampleStructure,
  resolveMeasurements,
} from '../../src/viewer';
import {
  act,
  createTestEvent,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
  type InstalledTestDom,
} from '../helpers/reactHookHarness';

interface FakeNodeLike {
  readonly tagName?: string;
  readonly childNodes?: readonly FakeNodeLike[];
  readonly nodeValue?: string | null;
  readonly textContent?: string;
  readonly style?: Record<string, unknown>;
  readonly getAttribute?: (name: string) => string | null;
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
  const matches = collectElements(
    root,
    (node, props) =>
      props?.['data-testid'] === testId || node.getAttribute?.('data-testid') === testId,
  );
  return matches[0] ?? null;
}

function readText(node: FakeNodeLike): string {
  if (typeof node.textContent === 'string' && node.textContent.length > 0) {
    return node.textContent;
  }
  if (typeof node.nodeValue === 'string') return node.nodeValue;
  return (node.childNodes ?? []).map(readText).join('');
}

function dispatchKeyDown(
  dom: InstalledTestDom,
  opts: { readonly key: string; readonly ctrlKey?: boolean; readonly metaKey?: boolean; readonly altKey?: boolean },
) {
  const stopPropagation = vi.fn();
  const event = Object.assign(createTestEvent('keydown'), {
    key: opts.key,
    ctrlKey: opts.ctrlKey ?? false,
    metaKey: opts.metaKey ?? false,
    altKey: opts.altKey ?? false,
    isComposing: false,
    stopPropagation,
  });
  dom.window.dispatchEvent(event);
  return event;
}

describe('Phase 2 measurement UI, closable 2D overlay, and Alt+Click disambiguation (ADR-084)', () => {
  let dom: InstalledTestDom;

  beforeEach(() => {
    dom = installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('supports 1-9 keyboard quick-pick and Escape dismissal in HitDisambiguationMenu', async () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const candidates = [
      {
        instanceKey: '0:0,0,0',
        atomIndex: 0,
        atomId: 'a0',
        element: 'Cs',
        rawLabel: 'Cs',
        frac: [0, 0, 0] as const,
        imageShift: [0, 0, 0] as const,
        cameraDistance: 1.5,
      },
      {
        instanceKey: '1:0,0,0',
        atomIndex: 1,
        atomId: 'a1',
        element: 'Pb',
        rawLabel: 'Pb',
        frac: [0.5, 0.5, 0.5] as const,
        imageShift: [0, 0, 0] as const,
        cameraDistance: 3.2,
      },
    ];

    const mounted = await renderReactTree(
      createElement(HitDisambiguationMenu, {
        open: true,
        anchorX: 200,
        anchorY: 160,
        candidates,
        onSelect,
        onClose,
      }),
    );

    expect(findByTestId(mounted.container, 'hit-disambiguation-menu')).not.toBeNull();
    expect(readText(findByTestId(mounted.container, 'disambiguation-key-1')!.node)).toBe('1');
    expect(readText(findByTestId(mounted.container, 'disambiguation-key-2')!.node)).toBe('2');
    expect(findByTestId(mounted.container, 'disambiguation-hint')).not.toBeNull();

    // Out-of-range digit and modifier combos are ignored
    expect(dispatchKeyDown(dom, { key: '9' }).defaultPrevented).toBe(false);
    expect(dispatchKeyDown(dom, { key: '1', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();

    // Pressing '2' selects the 2nd overlapping candidate
    const key2 = dispatchKeyDown(dom, { key: '2' });
    expect(key2.defaultPrevented).toBe(true);
    expect(key2.stopPropagation).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(candidates[1]);

    // Escape dismisses menu
    const esc = dispatchKeyDown(dom, { key: 'Escape' });
    expect(esc.defaultPrevented).toBe(true);
    expect(esc.stopPropagation).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    await mounted.unmount();
  });

  it('renders closable 2D measurement badges with stopPropagation, hides close button in Zen mode, and updates positions via DOM ref without re-rendering', async () => {
    const onRemoveMeasurement = vi.fn();
    const layerRef = createRef<MeasurementOverlayLayerHandle>();

    const mounted = await renderReactTree(
      createElement(MeasurementOverlayLayer, {
        ref: layerRef,
        zenMode: false,
        onRemoveMeasurement,
      }),
    );

    await act(async () => {
      layerRef.current?.syncOverlays([
        {
          id: 'dist-m1',
          measurementId: 'm1',
          kind: 'distance',
          text: '2.915 Å',
          x: 120,
          y: 80,
        },
        {
          id: 'pending-pt-0',
          kind: 'point',
          text: '1',
          x: 60,
          y: 40,
        },
      ]);
    });

    const distBadge = findByTestId(mounted.container, 'measurement-label-m1')!;
    expect(distBadge).not.toBeNull();
    expect(readText(distBadge.node)).toContain('2.915 Å');

    const closeBtn = findByTestId(mounted.container, 'measurement-label-close-m1')!;
    expect(closeBtn).not.toBeNull();
    expect(typeof closeBtn.props?.['aria-label']).toBe('string');

    // Pending point badges must not have a close button
    expect(findByTestId(mounted.container, 'measurement-point-pending-pt-0')).not.toBeNull();
    expect(findByTestId(mounted.container, 'measurement-label-close-pending-pt-0')).toBeNull();

    // PointerDown on close button must stop propagation so OrbitControls/WebGL picking never triggers
    const pointerStop = vi.fn();
    (closeBtn.props?.onPointerDown as (ev: { stopPropagation: () => void }) => void)({
      stopPropagation: pointerStop,
    });
    expect(pointerStop).toHaveBeenCalledTimes(1);

    // Click removes only the target measurement id
    const clickStop = vi.fn();
    (closeBtn.props?.onClick as (ev: { stopPropagation: () => void }) => void)({
      stopPropagation: clickStop,
    });
    expect(clickStop).toHaveBeenCalledTimes(1);
    expect(onRemoveMeasurement).toHaveBeenCalledWith('m1');

    // Camera-orbit position-only update mutates DOM style.transform directly via ref
    layerRef.current?.syncOverlays([
      {
        id: 'dist-m1',
        measurementId: 'm1',
        kind: 'distance',
        text: '2.915 Å',
        x: 245,
        y: 175,
      },
      {
        id: 'pending-pt-0',
        kind: 'point',
        text: '1',
        x: 90,
        y: 70,
      },
    ]);
    const transformStr = String(distBadge.node.style?.transform ?? '');
    expect(transformStr).toContain('245px');
    expect(transformStr).toContain('175px');

    // Zen mode hides close button while preserving the measurement label
    await mounted.rerender(
      createElement(MeasurementOverlayLayer, {
        ref: layerRef,
        zenMode: true,
        onRemoveMeasurement,
      }),
    );
    expect(findByTestId(mounted.container, 'measurement-label-m1')).not.toBeNull();
    expect(findByTestId(mounted.container, 'measurement-label-close-m1')).toBeNull();

    await mounted.unmount();
  });

  it('shows measurement sub-bar in measure mode and top-left clear button across both modes in CameraControlBar', async () => {
    const onChangeMeasurementMode = vi.fn();
    const onClearAllMeasurements = vi.fn();

    const baseProps = {
      projection: 'orthographic' as const,
      activeAxisPreset: null,
      isCompactAxisBar: true,
      useTouchTargetSizing: true,
      onChangeProjection: vi.fn(),
      onAxisClick: vi.fn(),
      onResetView: vi.fn(),
      onChangeMeasurementMode,
      onClearAllMeasurements,
    };

    // Inspect mode with 0 measurements: no measure sub-bar or clear button
    const mounted = await renderReactTree(
      createElement(CameraControlBar, {
        ...baseProps,
        interactionMode: 'inspect',
        measurementMode: 'distance',
        measurementCount: 0,
        pendingMeasurementCount: 0,
      }),
    );
    expect(findByTestId(mounted.container, 'measure-subbar')).toBeNull();
    expect(findByTestId(mounted.container, 'clear-measurements-btn')).toBeNull();

    // Measure mode (angle) with 1 completed and 2 pending in compact bar: single-line, short labels, 2/3 progress, count-only clear
    await mounted.rerender(
      createElement(CameraControlBar, {
        ...baseProps,
        interactionMode: 'measure',
        measurementMode: 'angle',
        measurementCount: 1,
        pendingMeasurementCount: 2,
      }),
    );
    const measureSubbar = findByTestId(mounted.container, 'measure-subbar')!;
    expect(measureSubbar).not.toBeNull();
    expect(measureSubbar.props?.['data-single-line']).toBe('true');

    const submodeControl = findByTestId(mounted.container, 'measure-submode-control')!;
    expect(submodeControl).not.toBeNull();
    const submodeRadios = collectElements(submodeControl.node, (_n, p) => p?.role === 'radio');
    expect(submodeRadios).toHaveLength(2);
    expect(readText(submodeRadios[0]!.node)).toBe('Length');
    expect(submodeRadios[0]!.props?.['aria-label']).toBe('Length (2)');
    expect(submodeRadios[0]!.props?.title).toBe('Length (2)');
    expect(readText(submodeRadios[1]!.node)).toBe('Angle');
    expect(submodeRadios[1]!.props?.['aria-label']).toBe('Angle (3)');
    expect(submodeRadios[1]!.props?.title).toBe('Angle (3)');

    const pendingProgress = findByTestId(mounted.container, 'measure-pending-progress')!;
    expect(readText(pendingProgress.node)).toBe('2/3');
    expect(pendingProgress.props?.['aria-label']).toBe('2/3 pts');
    expect(pendingProgress.props?.title).toBe('2/3 pts');

    const clearBtnMeasure = findByTestId(mounted.container, 'clear-measurements-btn')!;
    expect(clearBtnMeasure).not.toBeNull();
    expect(readText(clearBtnMeasure.node)).toBe('1');
    expect(clearBtnMeasure.props?.['data-touch-target']).toBe('true');
    expect(typeof clearBtnMeasure.props?.['aria-label']).toBe('string');
    expect(typeof clearBtnMeasure.props?.title).toBe('string');
    (clearBtnMeasure.props?.onClick as () => void)();
    expect(onClearAllMeasurements).toHaveBeenCalledTimes(1);

    // Compact bar with 0 completed and 1 pending: clear button renders icon-only with accessible label/title
    await mounted.rerender(
      createElement(CameraControlBar, {
        ...baseProps,
        interactionMode: 'measure',
        measurementMode: 'distance',
        measurementCount: 0,
        pendingMeasurementCount: 1,
      }),
    );
    const clearBtnPendingOnly = findByTestId(mounted.container, 'clear-measurements-btn')!;
    expect(clearBtnPendingOnly).not.toBeNull();
    expect(readText(clearBtnPendingOnly.node)).toBe('');
    expect(typeof clearBtnPendingOnly.props?.['aria-label']).toBe('string');
    expect(typeof clearBtnPendingOnly.props?.title).toBe('string');

    // Compact axes drawer toggle coexists cleanly with measure subbar
    const axesToggle = findByTestId(mounted.container, 'camera-axes-toggle-btn')!;
    await act(async () => {
      (axesToggle.props?.onClick as () => void)();
    });
    expect(findByTestId(mounted.container, 'measure-subbar')).not.toBeNull();

    // Wide bar preserves full labels, progress suffix, and full clear text
    await mounted.rerender(
      createElement(CameraControlBar, {
        ...baseProps,
        isCompactAxisBar: false,
        useTouchTargetSizing: false,
        interactionMode: 'measure',
        measurementMode: 'angle',
        measurementCount: 1,
        pendingMeasurementCount: 2,
      }),
    );
    const wideSubmodeRadios = collectElements(
      findByTestId(mounted.container, 'measure-submode-control')!.node,
      (_n, p) => p?.role === 'radio',
    );
    expect(readText(wideSubmodeRadios[0]!.node)).toBe('Length (2)');
    expect(readText(wideSubmodeRadios[1]!.node)).toBe('Angle (3)');
    expect(readText(findByTestId(mounted.container, 'measure-pending-progress')!.node)).toBe(
      '2/3 pts',
    );
    expect(readText(findByTestId(mounted.container, 'clear-measurements-btn')!.node)).toBe(
      'Clear (1)',
    );

    // Inspect mode with existing persisted measurements: hides sub-mode bar, keeps compact clear button
    await mounted.rerender(
      createElement(CameraControlBar, {
        ...baseProps,
        interactionMode: 'inspect',
        measurementMode: 'distance',
        measurementCount: 2,
        pendingMeasurementCount: 0,
      }),
    );
    expect(findByTestId(mounted.container, 'measure-subbar')).toBeNull();
    expect(findByTestId(mounted.container, 'measure-clear-bar')).not.toBeNull();
    const clearBtnInspect = findByTestId(mounted.container, 'clear-measurements-btn')!;
    expect(clearBtnInspect).not.toBeNull();
    (clearBtnInspect.props?.onClick as () => void)();
    expect(onClearAllMeasurements).toHaveBeenCalledTimes(2);

    await mounted.unmount();
  });

  it('lists all persisted measurements with per-item removal and ADR-026 mobile bottom summary in InspectorPanel', async () => {
    const structure = loadSampleStructure('cspbbr3');
    const sceneData = buildRenderScene(structure, DEFAULT_VIEWER_SETTINGS, new Set());
    const atomByKey = new Map(sceneData.atoms.map((atom) => [atom.instanceKey, atom] as const));
    const resolvedMeasurements = resolveMeasurements(
      [
        { id: 'm-dist', kind: 'distance', instanceKeys: ['0:0,0,0', '1:0,0,0'] },
        { id: 'm-ang', kind: 'angle', instanceKeys: ['0:0,0,0', '1:0,0,0', '2:0,0,0'] },
      ],
      atomByKey,
    );
    const onClearMeasurement = vi.fn();
    const onRemoveMeasurement = vi.fn();

    const layout: InspectorLayoutSlice = {
      inspectorMode: 'bottom-sheet',
      open: true,
      onCloseOverlay: vi.fn(),
      mobileSheetSnap: 'half',
      onChangeMobileSheetSnap: vi.fn(),
    };
    const inspect: InspectorInspectSlice = {
      structure,
      formula: 'CsPbBr3',
      sourceLabel: 'POSCAR',
      sceneData,
      interactionMode: 'measure',
      measurementMode: 'angle',
      selectedAtomIds: new Set(),
      lastPickedAtom: null,
      measurementAtoms: [],
      resolvedMeasurements,
      pendingMeasurementAtoms: [sceneData.atoms[0]!],
      onClearMeasurement,
      onRemoveMeasurement,
      onSubstitute: vi.fn(),
      onSetPosition: vi.fn(),
      onBatchShift: vi.fn(),
      onSetSelectiveDynamics: vi.fn(),
      onClearSelection: vi.fn(),
    };
    const display: InspectorDisplaySlice = {
      settings: DEFAULT_VIEWER_SETTINGS,
      vectorField: null,
      renderedVectorCount: 0,
      maxVectorMagnitude: 0,
      xyzVacuumPadding: 10,
      globalElementColors: {},
      applyElementColorGlobally: true,
      onUpdateSettings: vi.fn(),
      onUpdateBondSpec: vi.fn(),
      onAddBondSpec: vi.fn(),
      onRemoveBondSpec: vi.fn(),
      onResetBondSpecsAuto: vi.fn(),
      onChangeVectorField: vi.fn(),
      onSetApplyElementColorGlobally: vi.fn(),
      onSetElementColor: vi.fn(),
      onResetElementColor: vi.fn(),
      onResetAllElementColors: vi.fn(),
    };
    const symmetry: InspectorSymmetrySlice = {
      symprec: 1e-2,
      symmetryAnalysis: null,
      isSymmetryAnalyzing: false,
      isSymmetryOutdated: false,
      isStandardizing: false,
      symmetryError: null,
      onChangeSymprec: vi.fn(),
      onAnalyzeSymmetry: vi.fn(),
      onSelectWyckoffOrbit: vi.fn(),
      onStandardizeCell: vi.fn(),
    };
    const analysis: InspectorAnalysisSlice = {
      analysisReport: null,
      analysisTabs: [],
      referenceSelectValue: 'self',
      isSelfReference: true,
      selfReferenceKind: null,
      projectReferenceOption: null,
      siblingPoscarOption: null,
      isLoadingReference: false,
      referenceLoadError: null,
      sharedAnalysisSettings: {
        referenceTabId: null,
        shannonPresetOverrides: {},
        shannonRadiusOverrides: {},
      },
      activeTabAnalysisSettings: {
        pairCutoffOverrides: {},
        siteAssignments: {},
      },
      onSelectReferenceValue: vi.fn(),
      onSetFormulaUnitsZ: vi.fn(),
      onSetCutoffMode: vi.fn(),
      onSetPairCutoffOverride: vi.fn(),
      onClearPairCutoffOverrides: vi.fn(),
      onSetCovalentScale: vi.fn(),
      onSetSiteAssignment: vi.fn(),
      onClearSiteAssignments: vi.fn(),
      onSetShannonPresetOverride: vi.fn(),
      onSetShannonRadiusOverride: vi.fn(),
      onClearShannonOverrides: vi.fn(),
      onSelectAnalysisAtoms: vi.fn(),
    };

    const mounted = await renderReactTree(
      createElement(InspectorPanel, { layout, inspect, display, symmetry, analysis }),
    );

    expect(findByTestId(mounted.container, 'inspector-measurement-list')).not.toBeNull();
    expect(findByTestId(mounted.container, 'inspector-measurement-item-m-dist')).not.toBeNull();
    expect(findByTestId(mounted.container, 'inspector-measurement-item-m-ang')).not.toBeNull();
    expect(findByTestId(mounted.container, 'inspector-pending-measurements')).not.toBeNull();

    // Per-item remove button triggers onRemoveMeasurement with the exact record id
    const removeBtn = findByTestId(mounted.container, 'inspector-remove-measurement-m-dist')!;
    expect(removeBtn).not.toBeNull();
    (removeBtn.props?.onClick as () => void)();
    expect(onRemoveMeasurement).toHaveBeenCalledWith('m-dist');

    // Clear-all button triggers onClearMeasurement
    const clearBtn = findByTestId(mounted.container, 'inspector-clear-measurements-btn')!;
    (clearBtn.props?.onClick as () => void)();
    expect(onClearMeasurement).toHaveBeenCalledTimes(1);

    // ADR-026 mobile bottom sheet status displays latest measurement value + total count
    const mobileStatus = findByTestId(mounted.container, 'mobile-sheet-status')!;
    expect(mobileStatus).not.toBeNull();
    const statusText = readText(mobileStatus.node);
    expect(statusText).toContain('(2)');
    expect(statusText).toContain('°');

    await mounted.unmount();
  });

  it('documents M, Alt+Click, and 1-9 shortcuts in ShortcutsModal', async () => {
    const mounted = await renderReactTree(
      createElement(ShortcutsModal, {
        open: true,
        onClose: vi.fn(),
      }),
    );

    const grid = findByTestId(mounted.container, 'shortcuts-modal-grid')!;
    expect(grid).not.toBeNull();
    const text = readText(grid.node);
    expect(text).toContain('M');
    expect(text).toContain('Alt+Click');
    expect(text).toContain('1-9');

    await mounted.unmount();
  });
});
