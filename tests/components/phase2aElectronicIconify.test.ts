import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resolveEnergySliderTrack,
  type DosData,
  type UnfoldedBandData,
} from '../../src/analysis/electronic';
import { ElectronicExportModal } from '../../src/components/electronic/ElectronicExportModal';
import { ElectronicAxesSection } from '../../src/components/electronic/sections/ElectronicAxesSection';
import { ElectronicProjectionSection } from '../../src/components/electronic/sections/ElectronicProjectionSection';
import { ElectronicSourceFermiSection } from '../../src/components/electronic/sections/ElectronicSourceFermiSection';
import { ElectronicUnfoldingSection } from '../../src/components/electronic/sections/ElectronicUnfoldingSection';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  type ElectronicPlotSettings,
  type UseElectronicWorkspaceReturn,
} from '../../src/hooks';
import {
  act,
  installTestDomGlobals,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

interface FakeNodeLike {
  readonly tagName?: string;
  readonly childNodes?: readonly FakeNodeLike[];
  readonly nodeValue?: string | null;
  readonly textContent?: string;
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
  return parts.join('').trim();
}

function getAttr(
  el: { readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null },
  name: string,
): unknown {
  return el.props?.[name] ?? el.node.getAttribute?.(name) ?? null;
}

function countHiddenSvgIcons(root: FakeNodeLike): number {
  return collectElements(
    root,
    (node, props) =>
      node.tagName === 'SVG' &&
      (props?.['aria-hidden'] === 'true' ||
        props?.['aria-hidden'] === true ||
        node.getAttribute?.('aria-hidden') === 'true'),
  ).length;
}

function createSampleDosData(): DosData {
  return {
    spinMode: 1,
    nGrid: 5,
    eFermi: 0,
    energies: new Float64Array([-2, -1, 0, 1, 2]),
    totalUp: new Float32Array([1, 2, 0.2, 2, 1]),
    totalDown: null,
    hasPartial: false,
    speciesNames: [],
    orbitalLabels: [],
    orbitalBasis: null,
    partialUp: null,
    partialDown: null,
  };
}

function createSampleUnfoldedBand(): UnfoldedBandData {
  return {
    spinMode: 1,
    isSpinorSoc: false,
    isGammaOnly: false,
    nPrimKpoints: 2,
    nSuperBands: 2,
    transformMatrix: [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 1],
    ],
    kDistances: new Float64Array([0, 1]),
    kPointsPrimFrac: new Float64Array([0, 0, 0, 0.5, 0, 0]),
    segmentBreaks: [],
    ticks: [
      { kDist: 0, label: 'Γ', isDiscontinuity: false },
      { kDist: 1, label: 'X', isDiscontinuity: false },
    ],
    primToSuperKIndex: new Int32Array([0, 1]),
    energiesUp: new Float64Array([0.5, 2.0, 0.4, 2.2]),
    energiesDown: null,
    weightsUp: new Float32Array([0.9, 0.8, 0.85, 0.75]),
    weightsDown: null,
    eFermiFromWavecar: 1.0,
    computedEnergyWindowRel: [-6, 6],
  };
}

describe('Phase 2A: Electronic control sections and export modal P1 iconification', () => {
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

  it('adds decorative icons to ElectronicAxesSection controls while keeping P2 formula/aspect controls text-only', async () => {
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
      energySliderTrack: resolveEnergySliderTrack([-12, 12], [-4, 4], 'fine'),
      energyWindowActionMode: 'to-full' as const,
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
      onUpdatePlotSettings: vi.fn(),
      onResetAllPlotSettings: vi.fn(),
    };

    const mounted = await renderReactTree(createElement(ElectronicAxesSection, baseProps));

    // DOS orientation SegmentedControl has icons + preserved text on both options
    const dosOrientGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Standalone DOS orientation',
    )[0]!;
    expect(dosOrientGroup).toBeDefined();
    const dosOrientRadios = collectElements(dosOrientGroup.node, (_n, p) => p?.role === 'radio');
    expect(dosOrientRadios).toHaveLength(2);
    for (const radio of dosOrientRadios) {
      expect(countHiddenSvgIcons(radio.node)).toBe(1);
      expect(readAllText(radio.node).length).toBeGreaterThan(0);
    }

    // Energy window action button has icon + text in both to-full and to-auto modes
    const energyBtnFull = findByTestId(mounted.container, 'electronic-energy-action-btn')!;
    expect(countHiddenSvgIcons(energyBtnFull.node)).toBe(1);
    expect(readAllText(energyBtnFull.node)).toBe('Full range');

    await mounted.rerender(
      createElement(ElectronicAxesSection, {
        ...baseProps,
        energyWindowActionMode: 'to-auto',
      }),
    );
    const energyBtnAuto = findByTestId(mounted.container, 'electronic-energy-action-btn')!;
    expect(countHiddenSvgIcons(energyBtnAuto.node)).toBe(1);
    expect(readAllText(energyBtnAuto.node)).toBe('Auto');

    // DOS Max auto button has icon + Auto label
    const autoButtons = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'Auto',
    );
    // Includes energy action Auto, DOS max Auto, and energy axis formula preset Auto
    const dosMaxAutoButtonsWithIcon = autoButtons.filter(
      (btn) =>
        getAttr(btn, 'data-testid') !== 'electronic-energy-action-btn' &&
        countHiddenSvgIcons(btn.node) === 1,
    );
    expect(dosMaxAutoButtonsWithIcon).toHaveLength(1);

    // Legend 4-corner buttons each render an aria-hidden icon + preserved text
    for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      const btn = findByTestId(mounted.container, `electronic-legend-corner-${corner}`)!;
      expect(btn).not.toBeNull();
      expect(countHiddenSvgIcons(btn.node)).toBe(1);
      expect(readAllText(btn.node).length).toBeGreaterThan(0);
    }

    // P2 non-goals remain icon-free: aspect ratio segmented control & energy axis formula presets
    const aspectGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Figure aspect ratio preset',
    )[0]!;
    expect(countHiddenSvgIcons(aspectGroup.node)).toBe(0);

    const formulaPresets = findByTestId(mounted.container, 'electronic-energy-axis-presets')!;
    expect(countHiddenSvgIcons(formulaPresets.node)).toBe(0);

    await mounted.unmount();
  });

  it('renders merged Atom/Orbit projection preset toggle with neutral custom state and icon-free spin filter', async () => {
    const onApplyProjectionPreset = vi.fn();
    const onResetProjectionChannelColors = vi.fn();

    const baseProps = {
      expanded: true,
      onToggle: vi.fn(),
      activeTabKey: 'tab-1',
      hasProjectedBand: true,
      hasPdos: true,
      isSpinPolarized: true,
      useTouchTargetSizing: false,
      plotSettings: DEFAULT_ELECTRONIC_PLOT_SETTINGS,
      activeFatbandScale: 1,
      activeDosFillOpacity: 0.2,
      availableSpecies: ['Cs', 'Pb', 'Br'],
      availableOrbitals: ['s', 'p', 'd'],
      projectionChannels: [],
      activeProjectionPresetMode: 'by-element' as const,
      colorDrafts: {},
      onSchedulePlotSettingsPatch: vi.fn(),
      onUpdatePlotSettings: vi.fn(),
      onApplyProjectionPreset,
      onResetProjectionChannelColors,
      onSetLockProjectionColors: vi.fn(),
      onToggleProjectionChannel: vi.fn(),
      onScheduleChannelColorChange: vi.fn(),
    };

    const mounted = await renderReactTree(createElement(ElectronicProjectionSection, baseProps));

    // Merged projection preset SegmentedControl has icons + preserved labels for By element / By orbital
    const presetGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Projection grouping preset',
    )[0]!;
    expect(presetGroup).toBeDefined();
    const presetRadios = collectElements(presetGroup.node, (_n, p) => p?.role === 'radio');
    expect(presetRadios).toHaveLength(2);
    expect(readAllText(presetRadios[0]!.node)).toBe('By element');
    expect(countHiddenSvgIcons(presetRadios[0]!.node)).toBe(1);
    expect(getAttr(presetRadios[0]!, 'aria-checked')).toBe(true);
    expect(readAllText(presetRadios[1]!.node)).toBe('By orbital');
    expect(countHiddenSvgIcons(presetRadios[1]!.node)).toBe(1);
    expect(getAttr(presetRadios[1]!, 'aria-checked')).toBe(false);

    // Clicking By orbital triggers preset callback
    await act(async () => {
      (presetRadios[1]!.props?.onClick as () => void)();
    });
    expect(onApplyProjectionPreset).toHaveBeenCalledWith('by-shell');

    // Neutral custom state leaves neither side highlighted
    await mounted.rerender(
      createElement(ElectronicProjectionSection, {
        ...baseProps,
        activeProjectionPresetMode: 'custom',
      }),
    );
    const customRadios = collectElements(presetGroup.node, (_n, p) => p?.role === 'radio');
    expect(getAttr(customRadios[0]!, 'aria-checked')).toBe(false);
    expect(getAttr(customRadios[1]!, 'aria-checked')).toBe(false);

    // Reset to palette button retains icon + text
    const resetBtn = findByTestId(mounted.container, 'electronic-reset-colors-btn')!;
    expect(resetBtn).not.toBeNull();
    expect(countHiddenSvgIcons(resetBtn.node)).toBe(1);
    expect(readAllText(resetBtn.node)).toBe('Reset to palette');

    // Legacy Add channel button is completely removed
    expect(findByTestId(mounted.container, 'electronic-add-channel-btn')).toBeNull();

    // P2 spin display segmented control remains icon-free
    const spinGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Spin channel filter',
    )[0]!;
    expect(countHiddenSvgIcons(spinGroup.node)).toBe(0);

    await mounted.unmount();
  });

  it('adds Trash2 and Check icons to ElectronicSourceFermiSection while keeping P2 Fermi mode text-only', async () => {
    const onClearWorkspace = vi.fn();
    const onSetManualEFermi = vi.fn();
    const onSetFermiMode = vi.fn();

    const mounted = await renderReactTree(
      createElement(ElectronicSourceFermiSection, {
        expanded: true,
        onToggle: vi.fn(),
        groupName: 'Si',
        groupId: null,
        activeGroupProp: null,
        projectIndex: null,
        electronicGroups: [],
        groupOverrides: {},
        loadedFiles: [
          {
            role: 'doscar',
            name: 'DOSCAR',
            path: 'DOSCAR',
            size: 2048,
            status: 'loaded',
          },
        ],
        uncachedFiles: [],
        resolvedFermi: {
          eFermi: 2.5,
          source: 'manual',
          sourceLabel: 'Manual',
          nonScfWarning: false,
        },
        fermiMode: 'manual',
        manualEFermi: 2.5,
        onSetFermiMode,
        onSetManualEFermi,
        onTriggerAddFiles: vi.fn(),
        onClearWorkspace,
      }),
    );

    const clearBtn = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'Clear',
    )[0]!;
    expect(clearBtn).toBeDefined();
    expect(countHiddenSvgIcons(clearBtn.node)).toBe(1);
    await act(async () => {
      (clearBtn.props?.onClick as () => void)();
    });
    expect(onClearWorkspace).toHaveBeenCalledTimes(1);

    const applyEvBtn = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'eV',
    )[0]!;
    expect(applyEvBtn).toBeDefined();
    expect(countHiddenSvgIcons(applyEvBtn.node)).toBe(1);
    await act(async () => {
      (applyEvBtn.props?.onClick as () => void)();
    });
    expect(onSetManualEFermi).toHaveBeenCalledWith(2.5);
    expect(onSetFermiMode).toHaveBeenCalledWith('manual');

    // P2 Fermi mode SegmentedControl remains icon-free
    const fermiGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Reference Fermi level mode',
    )[0]!;
    expect(countHiddenSvgIcons(fermiGroup.node)).toBe(0);

    await mounted.unmount();
  });

  it('adds FolderOpen, Trash2, display mode, and color mode icons to ElectronicUnfoldingSection', async () => {
    const onClearUnfolding = vi.fn();

    const mounted = await renderReactTree(
      createElement(ElectronicUnfoldingSection, {
        expanded: true,
        onToggle: vi.fn(),
        activeBundle: null,
        loadedFiles: [],
        projectIndex: null,
        activeStructureLattice: null,
        hasProjectedBand: true,
        unfoldedBand: createSampleUnfoldedBand(),
        unfoldingStatus: 'ready',
        unfoldingError: null,
        unfoldingConfig: null,
        progress: {
          active: false,
          phase: 'reading',
          fileName: null,
          bytesRead: 0,
          totalBytes: null,
          percent: null,
        },
        plotSettings: {
          ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
          showUnfolded: true,
          unfoldColorMode: 'weight-colormap',
        },
        activeUnfoldMinWeight: 0.03,
        activeUnfoldPointScale: 1.0,
        onAttachWavecar: vi.fn(),
        onSetUnfoldingConfig: vi.fn(),
        onRunUnfolding: vi.fn(async () => true),
        onCancelUnfolding: vi.fn(),
        onClearUnfolding,
        onSchedulePlotSettingsPatch: vi.fn(),
        onUpdatePlotSettings: vi.fn(),
      }),
    );

    const localPoscarBtn = collectElements(
      mounted.container,
      (node) => node.tagName === 'BUTTON' && readAllText(node) === 'Local POSCAR',
    )[0]!;
    expect(localPoscarBtn).toBeDefined();
    expect(countHiddenSvgIcons(localPoscarBtn.node)).toBe(1);

    const clearBtn = findByTestId(mounted.container, 'unfolding-clear-btn')!;
    expect(clearBtn).not.toBeNull();
    expect(countHiddenSvgIcons(clearBtn.node)).toBe(1);
    expect(readAllText(clearBtn.node).length).toBeGreaterThan(0);
    await act(async () => {
      (clearBtn.props?.onClick as () => void)();
    });
    expect(onClearUnfolding).toHaveBeenCalledTimes(1);

    const displayGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Band display mode',
    )[0]!;
    const displayRadios = collectElements(displayGroup.node, (_n, p) => p?.role === 'radio');
    expect(displayRadios).toHaveLength(2);
    for (const radio of displayRadios) {
      expect(countHiddenSvgIcons(radio.node)).toBe(1);
      expect(readAllText(radio.node).length).toBeGreaterThan(0);
    }

    const colorGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Unfolded band coloring mode',
    )[0]!;
    const colorRadios = collectElements(colorGroup.node, (_n, p) => p?.role === 'radio');
    expect(colorRadios).toHaveLength(3);
    for (const radio of colorRadios) {
      expect(countHiddenSvgIcons(radio.node)).toBe(1);
      expect(readAllText(radio.node).length).toBeGreaterThan(0);
    }

    await mounted.unmount();
  });

  it('adds FileImage (PNG) and FileCode2 (SVG) icons to ElectronicExportModal format selector while preserving P2 numeric controls', async () => {
    const mockWorkspace = {
      bandData: null,
      projectedBand: null,
      dosData: createSampleDosData(),
      bandGap: null,
      resolvedFermi: {
        eFermi: 0,
        source: 'local-doscar',
        sourceLabel: 'DOSCAR',
        nonScfWarning: false,
      },
      projectionChannels: [],
      plotSettings: DEFAULT_ELECTRONIC_PLOT_SETTINGS as ElectronicPlotSettings,
      previewContainerSize: { width: 800, height: 500 },
      groupName: 'Si',
      unfoldedBand: null,
      updatePlotSettings: vi.fn(),
    } as unknown as UseElectronicWorkspaceReturn;

    const mounted = await renderReactTree(
      createElement(ElectronicExportModal, {
        open: true,
        workspace: mockWorkspace,
        appTheme: 'dark',
        onClose: vi.fn(),
      }),
    );

    const formatGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Export file format',
    )[0]!;
    const formatRadios = collectElements(formatGroup.node, (_n, p) => p?.role === 'radio');
    expect(formatRadios).toHaveLength(2);
    expect(readAllText(formatRadios[0]!.node)).toContain('PNG');
    expect(countHiddenSvgIcons(formatRadios[0]!.node)).toBe(1);
    expect(readAllText(formatRadios[1]!.node)).toContain('SVG');
    expect(countHiddenSvgIcons(formatRadios[1]!.node)).toBe(1);

    // P2 aspect ratio and resolution tier selectors remain icon-free
    const aspectGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Export aspect ratio',
    )[0]!;
    expect(countHiddenSvgIcons(aspectGroup.node)).toBe(0);

    const resolutionGroup = collectElements(
      mounted.container,
      (_n, p) => p?.role === 'radiogroup' && p?.['aria-label'] === 'Export resolution tier',
    )[0]!;
    expect(countHiddenSvgIcons(resolutionGroup.node)).toBe(0);

    await mounted.unmount();
  });
});
