import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeElectronicPlotLayout,
  resolveEnergySliderTrack,
  type BandGapResult,
  type BandStructureData,
  type DosData,
  type PlotLayoutResult,
} from '../../src/analysis/electronic';
import {
  ElectronicExportModal,
  resolveElectronicExportViewBox,
} from '../../src/components/electronic/ElectronicExportModal';
import {
  clampLegendDragOffset,
  hasElectronicLegendItems,
  LEGEND_CORNER_POSITIONS,
  matchesLegendCorner,
} from '../../src/components/electronic/legendDragMath';
import { ElectronicPlotScene, PlotSvgStage } from '../../src/components/electronic/layers/PlotSvgStage';
import { SvgAxisTitleContent } from '../../src/components/electronic/layers/SvgAxisTitleContent';
import { ElectronicAxesSection } from '../../src/components/electronic/sections/ElectronicAxesSection';
import { buildGapClipboardSummary } from '../../src/components/electronic/sections/ElectronicBandGapSection';
import { ElectronicSourceFermiSection } from '../../src/components/electronic/sections/ElectronicSourceFermiSection';
import {
  buildElectronicExportFilename,
  buildElectronicPlotInputsAndOptions,
} from '../../src/components/electronic/useElectronicPlotLayout';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  type ElectronicPlotSettings,
  type UseElectronicWorkspaceReturn,
} from '../../src/hooks';
import { zhTWElectronic } from '../../src/i18n/locales/zh-TW/electronic';
import {
  act,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

type TestDomNode = {
  readonly tagName?: string;
  readonly nodeType?: number;
  readonly nodeValue?: string | null;
  readonly childNodes: TestDomNode[];
  readonly getAttribute?: (name: string) => string | null;
  [key: string]: unknown;
};

function getReactProps(node: TestDomNode): Record<string, unknown> | null {
  for (const key of Object.keys(node)) {
    if (key.startsWith('__reactProps$')) {
      return node[key] as Record<string, unknown>;
    }
  }
  return null;
}

function collectNodes(
  root: TestDomNode,
  predicate: (node: TestDomNode) => boolean,
): TestDomNode[] {
  const out: TestDomNode[] = [];
  const walk = (node: TestDomNode): void => {
    if (predicate(node)) {
      out.push(node);
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };
  walk(root);
  return out;
}

function readNodeText(node: TestDomNode): string {
  if (node.nodeType === 3) {
    return node.nodeValue ?? '';
  }
  if (!node.childNodes || node.childNodes.length === 0) {
    return typeof node.textContent === 'string' ? node.textContent : '';
  }
  let text = '';
  for (const child of node.childNodes) {
    text += readNodeText(child);
  }
  return text;
}

function createSampleDosData(): DosData {
  return {
    spinMode: 1,
    nGrid: 6,
    eFermi: 1.5,
    energies: new Float64Array([-2, -1, 0, 1, 2, 3]),
    totalUp: new Float32Array([1, 2, 0.2, 0.1, 2.5, 1.4]),
    totalDown: null,
    hasPartial: false,
    speciesNames: [],
    orbitalLabels: [],
    orbitalBasis: null,
    partialUp: null,
    partialDown: null,
  };
}

function createSampleBandData(spinMode: 1 | 2 = 1): BandStructureData {
  return {
    spinMode,
    nKpoints: 2,
    nBands: 2,
    nElectrons: 2,
    kPointsFrac: new Float64Array([0, 0, 0, 0.5, 0, 0]),
    kDistances: new Float64Array([0, 1]),
    segmentBreaks: [],
    ticks: [
      { kDist: 0, label: 'Γ', isDiscontinuity: false },
      { kDist: 1, label: 'X', isDiscontinuity: false },
    ],
    energiesUp: new Float64Array([0.5, 2.5, 0.2, 2.9]),
    energiesDown: spinMode === 2 ? new Float64Array([0.4, 2.6, 0.1, 3.0]) : null,
    occupationsUp: null,
    occupationsDown: null,
    reciprocalCorrected: false,
  };
}

function createSampleBandGap(): BandGapResult {
  const vbm = {
    energy: 1.5,
    kIndex: 0,
    kDist: 0,
    kLabel: 'Γ',
    bandIndex: 0,
    spin: 'up' as const,
  };
  const cbm = {
    energy: 3.0,
    kIndex: 1,
    kDist: 1,
    kLabel: 'X',
    bandIndex: 1,
    spin: 'up' as const,
  };
  const spinInfo = {
    isMetal: false,
    gapEv: 1.5,
    isDirect: false,
    vbm,
    cbm,
    vbmCandidates: [vbm],
    cbmCandidates: [cbm],
    degeneratePairs: [{ vbm, cbm, isDirect: false, gapEv: 1.5 }],
  };
  return {
    overall: spinInfo,
    spinUp: spinInfo,
    spinDown: null,
  };
}

function createSampleLayout(): PlotLayoutResult {
  const built = buildElectronicPlotInputsAndOptions({
    workspace: {
      bandData: createSampleBandData(1),
      projectedBand: null,
      dosData: createSampleDosData(),
      bandGap: createSampleBandGap(),
      resolvedFermi: {
        eFermi: 1.5,
        source: 'vbm',
        sourceLabel: 'VBM = 0',
        nonScfWarning: false,
      },
      plotSettings: DEFAULT_ELECTRONIC_PLOT_SETTINGS,
      previewContainerSize: null,
    },
    theme: 'light',
    channels: [],
    labels: {
      energyAxisTitle: 'E - E_F (eV)',
      dosAxisTitle: 'DOS (states/eV)',
      totalDosLabel: 'Total DOS',
      spinUpLabel: 'Spin-Up',
      spinDownLabel: 'Spin-Down',
      directLabel: 'Direct',
      indirectLabel: 'Indirect',
    },
  });
  return computeElectronicPlotLayout(built.input, built.options);
}

describe('Phase 2 Task 1: Energy axis subscripts, VBM auto-sync, and axis title override', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
    vi.restoreAllMocks();
  });

  it('auto-syncs energyAxisTitle to E - E_VBM (eV) under vbm source and honors explicit override', () => {
    const vbmLayout = createSampleLayout();
    expect(vbmLayout.bandPanel?.energyAxisTitle).toBe('E - E_VBM (eV)');

    const overrideBuilt = buildElectronicPlotInputsAndOptions({
      workspace: {
        bandData: createSampleBandData(1),
        projectedBand: null,
        dosData: createSampleDosData(),
        bandGap: null,
        resolvedFermi: {
          eFermi: 1.5,
          source: 'vbm',
          sourceLabel: 'VBM = 0',
          nonScfWarning: false,
        },
        plotSettings: {
          ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
          energyAxisTitleOverride: 'Energy (eV)',
        },
        previewContainerSize: null,
      },
      theme: 'light',
      channels: [],
      labels: {
        energyAxisTitle: 'E - E_F (eV)',
        dosAxisTitle: 'DOS (states/eV)',
        totalDosLabel: 'Total DOS',
        spinUpLabel: 'Spin-Up',
        spinDownLabel: 'Spin-Down',
        directLabel: 'Direct',
        indirectLabel: 'Indirect',
      },
    });
    const overrideLayout = computeElectronicPlotLayout(
      overrideBuilt.input,
      overrideBuilt.options,
    );
    expect(overrideLayout.bandPanel?.energyAxisTitle).toBe('Energy (eV)');
  });

  it('renders <tspan> subscripts with fontSize >= 13 for E - E_VBM (eV) and skips <tspan> for plain titles', async () => {
    const mounted = await renderReactTree(
      createElement(
        'svg',
        null,
        createElement(
          'text',
          { 'data-testid': 'vbm-title' },
          createElement(SvgAxisTitleContent, {
            title: 'E - E_VBM (eV)',
            fontSize: 15,
          }),
        ),
        createElement(
          'text',
          { 'data-testid': 'plain-title' },
          createElement(SvgAxisTitleContent, {
            title: 'Energy (eV)',
            fontSize: 15,
          }),
        ),
      ),
    );

    const vbmText = collectNodes(
      mounted.container as unknown as TestDomNode,
      (n) => n.getAttribute?.('data-testid') === 'vbm-title',
    )[0]!;
    const tspans = collectNodes(vbmText, (n) => n.tagName === 'TSPAN');
    expect(tspans.length).toBe(2);
    expect(readNodeText(tspans[0]!)).toBe('VBM');
    expect(Number(tspans[0]!.getAttribute?.('font-size'))).toBeGreaterThanOrEqual(13);
    expect(Number(tspans[0]!.getAttribute?.('dy'))).toBeGreaterThan(0);
    expect(readNodeText(tspans[1]!)).toBe(' (eV)');
    expect(Number(tspans[1]!.getAttribute?.('dy'))).toBeLessThan(0);
    expect(readNodeText(vbmText)).toBe('E - EVBM (eV)');

    const plainText = collectNodes(
      mounted.container as unknown as TestDomNode,
      (n) => n.getAttribute?.('data-testid') === 'plain-title',
    )[0]!;
    expect(collectNodes(plainText, (n) => n.tagName === 'TSPAN')).toHaveLength(0);
    expect(readNodeText(plainText)).toBe('Energy (eV)');

    await mounted.unmount();
  });

  it('switches gap clipboard summary and source summary prefixes to E_VBM when fermiSource is vbm', async () => {
    const labels = {
      direct: 'Direct gap',
      indirect: 'Indirect gap',
      metal: 'Metallic',
      spinUp: 'Spin-Up',
      spinDown: 'Spin-Down',
      overall: 'Overall',
    };
    const vbmClipboard = buildGapClipboardSummary(
      'Si',
      createSampleBandGap(),
      1.5,
      'VBM = 0',
      0,
      labels,
      'vbm',
    );
    expect(vbmClipboard).toContain('E_VBM = 1.5000 eV (VBM = 0)');
    expect(vbmClipboard).not.toContain('E_F =');

    const doscarClipboard = buildGapClipboardSummary(
      'Si',
      createSampleBandGap(),
      1.5,
      'DOSCAR',
      0,
      labels,
      'local-doscar',
    );
    expect(doscarClipboard).toContain('E_F = 1.5000 eV (DOSCAR)');

    const mounted = await renderReactTree(
      createElement(ElectronicSourceFermiSection, {
        expanded: false,
        onToggle: vi.fn(),
        groupName: 'Si',
        groupId: null,
        activeGroupProp: null,
        projectIndex: null,
        electronicGroups: [],
        groupOverrides: {},
        loadedFiles: [],
        uncachedFiles: [],
        resolvedFermi: {
          eFermi: 1.5,
          source: 'vbm',
          sourceLabel: 'VBM = 0',
          nonScfWarning: false,
        },
        fermiMode: 'vbm',
        manualEFermi: null,
        onSetFermiMode: vi.fn(),
        onSetManualEFermi: vi.fn(),
        onTriggerAddFiles: vi.fn(),
        onClearWorkspace: vi.fn(),
      }),
    );
    expect(readNodeText(mounted.container as unknown as TestDomNode)).toContain(
      'E_VBM 1.50 eV',
    );
    await mounted.unmount();
  });
});

describe('Phase 2 Task 2: Zero-rerender legend drag, clamping, event short-circuit, and corner shortcuts', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
    vi.restoreAllMocks();
  });

  it('clamps raw legend drag deltas strictly inside legendBounds and projects normalized (rx, ry)', () => {
    const bounds = { x: 80, y: 20, width: 600, height: 400 };
    const legend = { x: 540, y: 30, width: 120, height: 60 };

    // Pushing far past top-left corner clamps to (0, 0)
    const toTopLeft = clampLegendDragOffset({
      legend,
      legendBounds: bounds,
      rawDx: -1000,
      rawDy: -500,
    });
    expect(toTopLeft.clampedX).toBe(80);
    expect(toTopLeft.clampedY).toBe(20);
    expect(toTopLeft.position).toEqual({ rx: 0, ry: 0 });

    // Pushing far past bottom-right corner clamps to (1, 1)
    const toBottomRight = clampLegendDragOffset({
      legend,
      legendBounds: bounds,
      rawDx: 900,
      rawDy: 900,
    });
    expect(toBottomRight.clampedX).toBe(560);
    expect(toBottomRight.clampedY).toBe(360);
    expect(toBottomRight.position).toEqual({ rx: 1, ry: 1 });

    // Degenerate zero-slack bounds never emit NaN
    const tight = clampLegendDragOffset({
      legend: { x: 10, y: 10, width: 120, height: 60 },
      legendBounds: { x: 10, y: 10, width: 100, height: 50 },
      rawDx: 40,
      rawDy: 40,
    });
    expect(tight.position).toEqual({ rx: 0, ry: 0 });
    expect(Number.isFinite(tight.dx)).toBe(true);
    expect(Number.isFinite(tight.dy)).toBe(true);
  });

  it('determines legend item availability accurately across DOS, plain band, and spin-polarized band', () => {
    expect(
      hasElectronicLegendItems({
        resolvedLayout: 'dos',
        hasDos: true,
        bandData: null,
        projectedBand: null,
        unfoldedBand: null,
        showUnfolded: false,
        unfoldColorMode: 'weight-colormap',
        projectionStyle: 'plain',
        enabledChannelSpecies: [],
      }),
    ).toBe(true);

    expect(
      hasElectronicLegendItems({
        resolvedLayout: 'band',
        hasDos: false,
        bandData: createSampleBandData(1),
        projectedBand: null,
        unfoldedBand: null,
        showUnfolded: false,
        unfoldColorMode: 'monochrome',
        projectionStyle: 'plain',
        enabledChannelSpecies: [],
      }),
    ).toBe(false);

    expect(
      hasElectronicLegendItems({
        resolvedLayout: 'band',
        hasDos: false,
        bandData: createSampleBandData(2),
        projectedBand: null,
        unfoldedBand: null,
        showUnfolded: false,
        unfoldColorMode: 'monochrome',
        projectionStyle: 'plain',
        enabledChannelSpecies: [],
      }),
    ).toBe(true);

    expect(matchesLegendCorner(LEGEND_CORNER_POSITIONS['bottom-left'], 'bottom-left')).toBe(
      true,
    );
    expect(matchesLegendCorner(null, 'top-right')).toBe(false);
  });

  it('drags live legend via DOM transform with zero mid-drag commits, short-circuits crosshair/loupe, and keeps loupe legend non-interactive', async () => {
    const layout = createSampleLayout();
    const onPointerSvgMove = vi.fn();
    const onPointerSvgLeave = vi.fn();
    const onLoupeActiveChange = vi.fn();
    const onLegendCommitPosition = vi.fn();

    const mounted = await renderReactTree(
      createElement(PlotSvgStage, {
        layout,
        crosshair: null,
        ariaLabel: 'Plot',
        loupeAriaLabel: 'Loupe',
        onPointerSvgMove,
        onPointerSvgLeave,
        onLoupeActiveChange,
        onLegendCommitPosition,
      }),
    );

    const svgNode = collectNodes(
      mounted.container as unknown as TestDomNode,
      (n) => n.getAttribute?.('data-testid') === 'electronic-plot-svg',
    )[0]!;
    // Give SVG a 1:1 bounding rect matching its viewBox for exact client -> SVG mapping
    svgNode.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: layout.viewBox.width,
      bottom: layout.viewBox.height,
      width: layout.viewBox.width,
      height: layout.viewBox.height,
    });

    const legendNode = collectNodes(
      svgNode,
      (n) => n.getAttribute?.('data-panel') === 'legend',
    )[0]!;
    expect(legendNode.getAttribute?.('data-legend-draggable')).toBe('true');
    expect(legendNode.getAttribute?.('data-no-drawer-swipe')).toBe('true');
    expect(legendNode.getAttribute?.('pointer-events')).toBe('auto');

    // Simulate pointerdown on legend (stops propagation, cancels crosshair/loupe)
    const legendProps = getReactProps(legendNode);
    const stopPropagation = vi.fn();
    const preventDefault = vi.fn();
    await act(async () => {
      (legendProps?.onPointerDown as (e: unknown) => void)({
        pointerId: 7,
        pointerType: 'touch',
        button: 0,
        clientX: layout.legend.x + 10,
        clientY: layout.legend.y + 10,
        target: legendNode,
        currentTarget: legendNode,
        stopPropagation,
        preventDefault,
      });
    });

    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onPointerSvgLeave).toHaveBeenCalled();
    expect(onPointerSvgMove).not.toHaveBeenCalled();

    // Drag across window via capture-phase pointermove -> updates DOM transform directly, 0 commits
    const moveStopProp = vi.fn();
    window.dispatchEvent({
      type: 'pointermove',
      pointerId: 7,
      clientX: layout.legend.x - 90,
      clientY: layout.legend.y + 50,
      defaultPrevented: false,
      returnValue: undefined,
      preventDefault: vi.fn(),
      stopPropagation: moveStopProp,
    } as unknown as Event);

    const transformAttr = legendNode.getAttribute?.('transform');
    expect(transformAttr).toMatch(/^translate\(-?\d+(\.\d+)? -?\d+(\.\d+)?\)$/);
    expect(onLegendCommitPosition).toHaveBeenCalledTimes(0);

    // Release via pointerup -> commits final (rx, ry) exactly once
    window.dispatchEvent({
      type: 'pointerup',
      pointerId: 7,
      defaultPrevented: false,
      returnValue: undefined,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as Event);

    expect(onLegendCommitPosition).toHaveBeenCalledTimes(1);
    const committedPos = onLegendCommitPosition.mock.calls[0]![0] as {
      rx: number;
      ry: number;
    };
    expect(committedPos.rx).toBeGreaterThanOrEqual(0);
    expect(committedPos.rx).toBeLessThanOrEqual(1);
    expect(committedPos.ry).toBeGreaterThanOrEqual(0);
    expect(committedPos.ry).toBeLessThanOrEqual(1);

    // Loupe scene replica must stay strictly non-interactive
    const loupeMounted = await renderReactTree(
      createElement(
        'svg',
        null,
        createElement(ElectronicPlotScene, {
          layout,
          clipPrefix: 'loupe',
          onLegendCommitPosition,
        }),
      ),
    );
    const loupeLegend = collectNodes(
      loupeMounted.container as unknown as TestDomNode,
      (n) => n.getAttribute?.('data-panel') === 'legend',
    )[0]!;
    expect(loupeLegend.getAttribute?.('data-legend-draggable')).toBe('false');
    expect(loupeLegend.getAttribute?.('pointer-events')).toBe('none');

    await loupeMounted.unmount();
    await mounted.unmount();
  });

  it('shows 4-corner legend shortcuts and reset button only when showLegend && hasLegendItems', async () => {
    const onUpdatePlotSettings = vi.fn();
    const baseProps = {
      expanded: true,
      onToggle: vi.fn(),
      resolvedLayout: 'dos' as const,
      hasDos: true,
      hasBandGap: false,
      hasLegendItems: true,
      fermiSource: 'vbm' as const,
      activeSpinGap: null,
      plotSettings: {
        ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
        showLegend: true,
        legendPosition: null,
      },
      activeEnergyWindow: [-4, 4] as const,
      energySliderTrack: resolveEnergySliderTrack([-8, 8], [-4, 4], 'fine'),
      energyWindowActionMode: 'auto-idle' as const,
      skipBandGapHint: null,
      activeDosMaxValue: 20,
      isDosMaxAuto: true,
      autoDosMax: 20,
      activeSmearing: 0.05,
      activeLineWidth: 1.8,
      activeDosFillOpacity: 0.22,
      activeFontScale: 1,
      onEnergyWindowAction: vi.fn(),
      onSchedulePlotSettingsPatch: vi.fn(),
      onUpdatePlotSettings,
      onResetAllPlotSettings: vi.fn(),
    };

    const mounted = await renderReactTree(createElement(ElectronicAxesSection, baseProps));
    const controls = collectNodes(
      mounted.container as unknown as TestDomNode,
      (n) => n.getAttribute?.('data-testid') === 'electronic-legend-position-controls',
    );
    expect(controls).toHaveLength(1);

    const topLeftBtn = collectNodes(
      mounted.container as unknown as TestDomNode,
      (n) => n.getAttribute?.('data-testid') === 'electronic-legend-corner-top-left',
    )[0]!;
    await act(async () => {
      (getReactProps(topLeftBtn)?.onClick as () => void)();
    });
    expect(onUpdatePlotSettings).toHaveBeenCalledWith({
      legendPosition: { rx: 0, ry: 0 },
    });

    // Preset axis title button writes exact override string
    const vbmPresetBtn = collectNodes(
      mounted.container as unknown as TestDomNode,
      (n) =>
        n.getAttribute?.('data-testid') ===
        'electronic-energy-axis-preset-E - E_VBM (eV)',
    )[0]!;
    await act(async () => {
      (getReactProps(vbmPresetBtn)?.onClick as () => void)();
    });
    expect(onUpdatePlotSettings).toHaveBeenCalledWith({
      energyAxisTitleOverride: 'E - E_VBM (eV)',
    });

    // Hidden when hasLegendItems is false
    await mounted.rerender(
      createElement(ElectronicAxesSection, { ...baseProps, hasLegendItems: false }),
    );
    expect(
      collectNodes(
        mounted.container as unknown as TestDomNode,
        (n) => n.getAttribute?.('data-testid') === 'electronic-legend-position-controls',
      ),
    ).toHaveLength(0);

    await mounted.unmount();
  });
});

describe('Phase 2 Task 3 & Task 4: Decoupled ElectronicExportModal presets and zh-TW terminology', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    installTestDomGlobals();
    URL.createObjectURL = vi.fn(() => 'blob:mock-preview');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    uninstallTestDomGlobals();
    vi.restoreAllMocks();
  });

  it('aligns standard export viewBox 1:1 with imageExportPresets low matrix and formats pixel PNG filenames', () => {
    expect(resolveElectronicExportViewBox('1:1', { width: 3200, height: 3200 })).toEqual({
      width: 800,
      height: 800,
    });
    expect(resolveElectronicExportViewBox('16:9', { width: 1920, height: 1080 })).toEqual({
      width: 960,
      height: 540,
    });
    expect(resolveElectronicExportViewBox('4:3', { width: 1600, height: 1200 })).toEqual({
      width: 800,
      height: 600,
    });
    expect(resolveElectronicExportViewBox('3:2', { width: 3600, height: 2400 })).toEqual({
      width: 900,
      height: 600,
    });

    const customVb = resolveElectronicExportViewBox('custom', {
      width: 1200,
      height: 800,
    });
    expect(customVb.width / customVb.height).toBeCloseTo(1.5, 2);

    expect(
      buildElectronicExportFilename({
        groupName: 'Si',
        resolvedLayout: 'linked',
        isUnfolded: false,
        format: 'png',
        dimensions: { width: 960, height: 540 },
      }),
    ).toBe('Si_band_dos_960x540.png');
  });

  it('defaults ElectronicExportModal to low-res 16:9 PNG (960x540) and never mutates workspace.plotSettings', async () => {
    const updatePlotSettings = vi.fn();
    const mockWorkspace = {
      bandData: createSampleBandData(1),
      projectedBand: null,
      dosData: createSampleDosData(),
      bandGap: null,
      resolvedFermi: {
        eFermi: 1.5,
        source: 'local-doscar',
        sourceLabel: 'DOSCAR',
        nonScfWarning: false,
      },
      projectionChannels: [],
      plotSettings: {
        ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
        aspectRatioPreset: 'auto',
      } as ElectronicPlotSettings,
      previewContainerSize: { width: 820, height: 500 },
      groupName: 'Si',
      unfoldedBand: null,
      updatePlotSettings,
    } as unknown as UseElectronicWorkspaceReturn;

    const mounted = await renderReactTree(
      createElement(ElectronicExportModal, {
        open: true,
        workspace: mockWorkspace,
        appTheme: 'dark',
        onClose: vi.fn(),
      }),
    );

    const filenameEl = collectNodes(
      mounted.container as unknown as TestDomNode,
      (n) => n.getAttribute?.('data-testid') === 'electronic-export-filename',
    )[0]!;
    expect(readNodeText(filenameEl)).toBe('Si_band_dos_960x540.png');

    const readoutEl = collectNodes(
      mounted.container as unknown as TestDomNode,
      (n) => n.getAttribute?.('data-testid') === 'electronic-export-dims-readout',
    )[0]!;
    expect(readNodeText(readoutEl)).toBe('960 × 540 px');

    // Switch aspect ratio to 1:1 and resolution tier to Medium -> 1600x1600, 0 writes to plotSettings
    const ratio1x1Btn = collectNodes(
      mounted.container as unknown as TestDomNode,
      (n) => n.tagName === 'BUTTON' && readNodeText(n).trim() === '1:1',
    )[0]!;
    await act(async () => {
      (getReactProps(ratio1x1Btn)?.onClick as () => void)();
    });
    expect(readNodeText(filenameEl)).toBe('Si_band_dos_800x800.png');

    const mediumBtn = collectNodes(
      mounted.container as unknown as TestDomNode,
      (n) => n.tagName === 'BUTTON' && readNodeText(n).trim() === 'Medium',
    )[0]!;
    await act(async () => {
      (getReactProps(mediumBtn)?.onClick as () => void)();
    });
    expect(readNodeText(filenameEl)).toBe('Si_band_dos_1600x1600.png');

    // Switch format to SVG -> hides raster resolution tier group and switches extension to .svg
    const svgBtn = collectNodes(
      mounted.container as unknown as TestDomNode,
      (n) => n.tagName === 'BUTTON' && readNodeText(n).includes('SVG'),
    )[0]!;
    await act(async () => {
      (getReactProps(svgBtn)?.onClick as () => void)();
    });
    expect(readNodeText(filenameEl)).toBe('Si_band_dos.svg');
    expect(
      collectNodes(
        mounted.container as unknown as TestDomNode,
        (n) => n.getAttribute?.('aria-label') === 'Export resolution tier',
      ),
    ).toHaveLength(0);

    // Zero writes to live canvas plotSettings across all ratio/tier/format changes
    expect(updatePlotSettings).not.toHaveBeenCalled();

    await mounted.unmount();
  });

  it('contains zero legacy 帶隙 strings in zh-TW electronic locale and uses unified 能隙 terminology', () => {
    const entries = Object.entries(zhTWElectronic);
    const legacyHits = entries.filter(([, value]) => value.includes('帶隙'));
    expect(legacyHits).toEqual([]);
    expect(zhTWElectronic['electronic.gapLabel']).toBe('能隙 (E_g)');
    expect(zhTWElectronic['electronic.gapDirect']).toBe('直接能隙');
    expect(zhTWElectronic['electronic.gapIndirect']).toBe('間接能隙');
  });
});
