import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnfoldedBandData, UnfoldingDiagnostics } from '../../src/analysis/electronic';
import { ElectronicControlPanel } from '../../src/components/electronic/ElectronicControlPanel';
import {
  classifyUnfoldingDiagnosticsBanner,
  ElectronicUnfoldingSection,
  type ElectronicUnfoldingSectionProps,
} from '../../src/components/electronic/sections/ElectronicUnfoldingSection';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  type ElectronicTabUnfoldingConfig,
  type RunBandUnfoldingInput,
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
  readonly value?: string;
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
  const found: Array<{
    readonly node: FakeNodeLike;
    readonly props: Record<string, unknown> | null;
  }> = [];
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

function createSampleUnfoldedBand(
  overrides?: Partial<UnfoldedBandData>,
): UnfoldedBandData {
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
    ...overrides,
  };
}

function createBaseConfig(
  overrides?: Partial<ElectronicTabUnfoldingConfig>,
): ElectronicTabUnfoldingConfig {
  return {
    enabled: true,
    matrix: [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 1],
    ],
    kpathSpec: {
      vertices: [
        { label: 'Γ', frac: [0, 0, 0] },
        { label: 'X', frac: [0.5, 0, 0] },
      ],
      pointsPerSegment: 20,
    },
    wavecarPath: 'band/WAVECAR',
    unfoldedCacheKey: null,
    ...overrides,
  };
}

function createSectionProps(
  overrides?: Partial<ElectronicUnfoldingSectionProps>,
): ElectronicUnfoldingSectionProps {
  return {
    expanded: true,
    onToggle: vi.fn(),
    activeBundle: null,
    loadedFiles: [
      {
        role: 'wavecar',
        name: 'WAVECAR',
        path: 'band/WAVECAR',
        size: 1024 * 1024,
        sizeKnown: true,
        status: 'loaded',
      },
    ],
    projectIndex: null,
    activeStructureLattice: null,
    hasProjectedBand: false,
    unfoldedBand: createSampleUnfoldedBand(),
    unfoldingStatus: 'ready',
    unfoldingError: null,
    unfoldingConfig: createBaseConfig(),
    unfoldingDiagnostics: null,
    progress: {
      active: false,
      phase: 'unfolding',
      fileName: null,
      bytesRead: 0,
      totalBytes: null,
      percent: null,
    },
    plotSettings: {
      ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
      showUnfolded: true,
    },
    activeUnfoldMinWeight: 0.03,
    activeUnfoldPointScale: 1.0,
    onAttachWavecar: vi.fn(),
    onSetUnfoldingConfig: vi.fn(),
    onSetGammaHalfAxis: vi.fn(),
    onRunUnfolding: vi.fn(async () => true),
    onCancelUnfolding: vi.fn(),
    onClearUnfolding: vi.fn(),
    onSchedulePlotSettingsPatch: vi.fn(),
    onUpdatePlotSettings: vi.fn(),
    ...overrides,
  };
}

describe('ElectronicUnfoldingSection diagnostics banners and conditional vasp_gam axis override', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
    vi.restoreAllMocks();
  });

  it('classifies diagnostic banner severity with strict tiered precedence', () => {
    expect(classifyUnfoldingDiagnosticsBanner(null)).toBeNull();
    expect(
      classifyUnfoldingDiagnosticsBanner({
        warnings: [],
        matchedKpoints: 20,
        missingKpoints: 0,
        timeReversalKpoints: 0,
        wavecarMode: 'standard',
        gammaHalfAxis: undefined,
      }),
    ).toBeNull();

    const allMissing = classifyUnfoldingDiagnosticsBanner({
      warnings: [
        {
          code: 'SCF_OFFSET_OUT_OF_RANGE',
          message: 'offset out of range',
          details: { scfKpointOffset: 12, totalSuperKpoints: 10 },
        },
        {
          code: 'MISSING_SUPERCELL_KPOINT',
          message: '20 missing',
          details: { missingCount: 20, totalPrimKpoints: 20 },
        },
      ],
      matchedKpoints: 0,
      missingKpoints: 20,
      timeReversalKpoints: 0,
      wavecarMode: 'standard',
      gammaHalfAxis: undefined,
    });
    expect(allMissing?.kind).toBe('all-missing');
    expect(allMissing?.role).toBe('alert');
    expect(allMissing?.scfOffsetDetail).toEqual({ offset: 12, total: 10 });

    const partial = classifyUnfoldingDiagnosticsBanner({
      warnings: [
        {
          code: 'TIME_REVERSAL_KPOINT_MATCH',
          message: 'tr',
          details: { timeReversalCount: 3 },
        },
        {
          code: 'MISSING_SUPERCELL_KPOINT',
          message: '5 missing',
          details: { missingCount: 5, totalPrimKpoints: 20 },
        },
      ],
      matchedKpoints: 15,
      missingKpoints: 5,
      timeReversalKpoints: 3,
      wavecarMode: 'standard',
      gammaHalfAxis: undefined,
    });
    expect(partial?.kind).toBe('partial-missing');
    expect(partial?.role).toBe('status');

    const infoOnly = classifyUnfoldingDiagnosticsBanner({
      warnings: [{ code: 'FALLBACK_HSQDTM_USED', message: 'fallback' }],
      matchedKpoints: 20,
      missingKpoints: 0,
      timeReversalKpoints: 0,
      wavecarMode: 'soc',
      gammaHalfAxis: undefined,
    });
    expect(infoOnly?.kind).toBe('info-only');
    expect(infoOnly?.role).toBe('status');
    expect(infoOnly?.hasFallbackHsqdtm).toBe(true);
  });

  it('renders role="alert" banner for full k-point miss including M^T, ISYM = -1, and SCF offset details', async () => {
    const diagnostics: UnfoldingDiagnostics = {
      warnings: [
        {
          code: 'SCF_OFFSET_OUT_OF_RANGE',
          message: 'SCF offset out of range',
          details: { scfKpointOffset: 12, totalSuperKpoints: 10 },
        },
        {
          code: 'MISSING_SUPERCELL_KPOINT',
          message: '20 missing',
          details: { missingCount: 20, totalPrimKpoints: 20 },
        },
      ],
      matchedKpoints: 0,
      missingKpoints: 20,
      timeReversalKpoints: 0,
      wavecarMode: 'standard',
      gammaHalfAxis: undefined,
    };

    const mounted = await renderReactTree(
      createElement(ElectronicUnfoldingSection, createSectionProps({ unfoldingDiagnostics: diagnostics })),
    );

    const alertEl = findByTestId(mounted.container, 'unfolding-diag-alert');
    expect(alertEl).not.toBeNull();
    expect(getAttr(alertEl!, 'role')).toBe('alert');
    const text = readAllText(alertEl!.node);
    expect(text).toContain('20/20');
    expect(text).toContain('M^T');
    expect(text).toContain('ISYM = -1');
    expect(text).toContain('12');
    expect(text).toContain('10');

    expect(findByTestId(mounted.container, 'unfolding-diag-warning')).toBeNull();
    expect(findByTestId(mounted.container, 'unfolding-diag-info')).toBeNull();
    await mounted.unmount();
  });

  it('renders non-blocking role="status" warning for partial k-point miss and suppresses secondary info row', async () => {
    const diagnostics: UnfoldingDiagnostics = {
      warnings: [
        {
          code: 'TIME_REVERSAL_KPOINT_MATCH',
          message: 'time reversal',
          details: { timeReversalCount: 2 },
        },
        {
          code: 'FALLBACK_HSQDTM_USED',
          message: 'fallback hsqdtm',
        },
        {
          code: 'MISSING_SUPERCELL_KPOINT',
          message: '5 missing',
          details: { missingCount: 5, totalPrimKpoints: 20 },
        },
      ],
      matchedKpoints: 15,
      missingKpoints: 5,
      timeReversalKpoints: 2,
      wavecarMode: 'standard',
      gammaHalfAxis: undefined,
    };

    const mounted = await renderReactTree(
      createElement(ElectronicUnfoldingSection, createSectionProps({ unfoldingDiagnostics: diagnostics })),
    );

    const warnEl = findByTestId(mounted.container, 'unfolding-diag-warning');
    expect(warnEl).not.toBeNull();
    expect(getAttr(warnEl!, 'role')).toBe('status');
    const text = readAllText(warnEl!.node);
    expect(text).toContain('15/20');
    expect(text).toContain('5');
    expect(text).toContain('ISYM = -1');

    expect(findByTestId(mounted.container, 'unfolding-diag-alert')).toBeNull();
    expect(findByTestId(mounted.container, 'unfolding-diag-info')).toBeNull();
    await mounted.unmount();
  });

  it('renders concise role="status" info note for TIME_REVERSAL_KPOINT_MATCH and/or FALLBACK_HSQDTM_USED only when no k-points are missing', async () => {
    const trOnly: UnfoldingDiagnostics = {
      warnings: [
        {
          code: 'TIME_REVERSAL_KPOINT_MATCH',
          message: 'tr',
          details: { timeReversalCount: 4 },
        },
      ],
      matchedKpoints: 20,
      missingKpoints: 0,
      timeReversalKpoints: 4,
      wavecarMode: 'standard',
      gammaHalfAxis: undefined,
    };

    const mounted = await renderReactTree(
      createElement(ElectronicUnfoldingSection, createSectionProps({ unfoldingDiagnostics: trOnly })),
    );

    const infoTr = findByTestId(mounted.container, 'unfolding-diag-info');
    expect(infoTr).not.toBeNull();
    expect(getAttr(infoTr!, 'role')).toBe('status');
    expect(readAllText(infoTr!.node)).toContain('4');
    expect(readAllText(infoTr!.node)).toContain('-K0');
    expect(findByTestId(mounted.container, 'unfolding-diag-alert')).toBeNull();
    expect(findByTestId(mounted.container, 'unfolding-diag-warning')).toBeNull();

    const hsqdtmOnly: UnfoldingDiagnostics = {
      warnings: [{ code: 'FALLBACK_HSQDTM_USED', message: 'fallback' }],
      matchedKpoints: 20,
      missingKpoints: 0,
      timeReversalKpoints: 0,
      wavecarMode: 'soc',
      gammaHalfAxis: undefined,
    };

    await mounted.rerender(
      createElement(ElectronicUnfoldingSection, createSectionProps({ unfoldingDiagnostics: hsqdtmOnly })),
    );
    const infoHsqdtm = findByTestId(mounted.container, 'unfolding-diag-info');
    expect(infoHsqdtm).not.toBeNull();
    expect(getAttr(infoHsqdtm!, 'role')).toBe('status');
    expect(readAllText(infoHsqdtm!.node)).toContain('HSQDTM');

    const bothInfo: UnfoldingDiagnostics = {
      warnings: [
        {
          code: 'TIME_REVERSAL_KPOINT_MATCH',
          message: 'tr',
          details: { timeReversalCount: 6 },
        },
        { code: 'FALLBACK_HSQDTM_USED', message: 'fallback' },
      ],
      matchedKpoints: 20,
      missingKpoints: 0,
      timeReversalKpoints: 6,
      wavecarMode: 'standard',
      gammaHalfAxis: undefined,
    };

    await mounted.rerender(
      createElement(ElectronicUnfoldingSection, createSectionProps({ unfoldingDiagnostics: bothInfo })),
    );
    const infoBoth = findByTestId(mounted.container, 'unfolding-diag-info');
    expect(infoBoth).not.toBeNull();
    expect(readAllText(infoBoth!.node)).toContain('6');
    expect(readAllText(infoBoth!.node)).toContain('HSQDTM');

    await mounted.unmount();
  });

  it('renders zero diagnostic banners when clean, null, or computing', async () => {
    const cleanDiagnostics: UnfoldingDiagnostics = {
      warnings: [],
      matchedKpoints: 20,
      missingKpoints: 0,
      timeReversalKpoints: 0,
      wavecarMode: 'standard',
      gammaHalfAxis: undefined,
    };

    const mounted = await renderReactTree(
      createElement(
        ElectronicUnfoldingSection,
        createSectionProps({ unfoldingDiagnostics: cleanDiagnostics }),
      ),
    );
    expect(findByTestId(mounted.container, 'unfolding-diag-alert')).toBeNull();
    expect(findByTestId(mounted.container, 'unfolding-diag-warning')).toBeNull();
    expect(findByTestId(mounted.container, 'unfolding-diag-info')).toBeNull();

    await mounted.rerender(
      createElement(ElectronicUnfoldingSection, createSectionProps({ unfoldingDiagnostics: null })),
    );
    expect(findByTestId(mounted.container, 'unfolding-diag-alert')).toBeNull();
    expect(findByTestId(mounted.container, 'unfolding-diag-warning')).toBeNull();
    expect(findByTestId(mounted.container, 'unfolding-diag-info')).toBeNull();

    const alertWhileComputing: UnfoldingDiagnostics = {
      warnings: [{ code: 'MISSING_SUPERCELL_KPOINT', message: 'missing' }],
      matchedKpoints: 0,
      missingKpoints: 10,
      timeReversalKpoints: 0,
      wavecarMode: 'standard',
      gammaHalfAxis: undefined,
    };
    await mounted.rerender(
      createElement(
        ElectronicUnfoldingSection,
        createSectionProps({
          unfoldingStatus: 'computing',
          unfoldingDiagnostics: alertWhileComputing,
        }),
      ),
    );
    expect(findByTestId(mounted.container, 'unfolding-diag-alert')).toBeNull();
    expect(findByTestId(mounted.container, 'unfolding-diag-warning')).toBeNull();
    expect(findByTestId(mounted.container, 'unfolding-diag-info')).toBeNull();

    await mounted.unmount();
  });

  it('shows NGXhalf / NGZhalf dropdown strictly for wavecarMode === "gamma" and hides it for "standard" and "soc"', async () => {
    const standardDiag: UnfoldingDiagnostics = {
      warnings: [],
      matchedKpoints: 10,
      missingKpoints: 0,
      timeReversalKpoints: 0,
      wavecarMode: 'standard',
      gammaHalfAxis: undefined,
    };
    const socDiag: UnfoldingDiagnostics = {
      ...standardDiag,
      wavecarMode: 'soc',
    };
    const gammaDiag: UnfoldingDiagnostics = {
      warnings: [],
      matchedKpoints: 1,
      missingKpoints: 0,
      timeReversalKpoints: 0,
      wavecarMode: 'gamma',
      gammaHalfAxis: 'x',
    };

    const mounted = await renderReactTree(
      createElement(
        ElectronicUnfoldingSection,
        createSectionProps({ unfoldingDiagnostics: standardDiag }),
      ),
    );
    expect(findByTestId(mounted.container, 'unfolding-gamma-axis-control')).toBeNull();
    expect(findByTestId(mounted.container, 'unfolding-gamma-axis-select')).toBeNull();

    await mounted.rerender(
      createElement(
        ElectronicUnfoldingSection,
        createSectionProps({ unfoldingDiagnostics: socDiag }),
      ),
    );
    expect(findByTestId(mounted.container, 'unfolding-gamma-axis-control')).toBeNull();

    await mounted.rerender(
      createElement(
        ElectronicUnfoldingSection,
        createSectionProps({
          unfoldingDiagnostics: gammaDiag,
          unfoldedBand: createSampleUnfoldedBand({ isGammaOnly: true, gammaHalfAxis: 'x' }),
        }),
      ),
    );

    const selectEl = findByTestId(mounted.container, 'unfolding-gamma-axis-select');
    expect(selectEl).not.toBeNull();
    expect(getAttr(selectEl!, 'aria-label')).toBe('Select vasp_gam half-grid axis override');
    expect(getAttr(selectEl!, 'value')).toBe('auto');

    const options = collectElements(selectEl!.node, (node) => node.tagName === 'OPTION');
    expect(options).toHaveLength(3);
    expect(options.map((opt) => getAttr(opt, 'value'))).toEqual(['auto', 'x', 'z']);
    expect(options.map((opt) => readAllText(opt.node))).toEqual([
      'Auto (NGXhalf)',
      'NGXhalf (x)',
      'NGZhalf (z)',
    ]);

    await mounted.unmount();
  });

  it('invokes onSetGammaHalfAxis, shows recompute hint without auto-running, and passes updated axis on Recompute', async () => {
    const onSetGammaHalfAxis = vi.fn();
    const onRunUnfolding = vi.fn<(input?: RunBandUnfoldingInput) => Promise<boolean>>(
      async () => true,
    );
    const gammaDiag: UnfoldingDiagnostics = {
      warnings: [],
      matchedKpoints: 1,
      missingKpoints: 0,
      timeReversalKpoints: 0,
      wavecarMode: 'gamma',
      gammaHalfAxis: 'x',
    };

    const mounted = await renderReactTree(
      createElement(
        ElectronicUnfoldingSection,
        createSectionProps({
          unfoldingDiagnostics: gammaDiag,
          unfoldedBand: createSampleUnfoldedBand({ isGammaOnly: true, gammaHalfAxis: 'x' }),
          onSetGammaHalfAxis,
          onRunUnfolding,
        }),
      ),
    );

    expect(findByTestId(mounted.container, 'unfolding-gamma-recompute-hint')).toBeNull();

    const selectEl = findByTestId(mounted.container, 'unfolding-gamma-axis-select')!;
    await act(async () => {
      (selectEl.props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'z' },
      });
    });

    expect(onSetGammaHalfAxis).toHaveBeenCalledTimes(1);
    expect(onSetGammaHalfAxis).toHaveBeenCalledWith('z');
    expect(onRunUnfolding).not.toHaveBeenCalled();

    const hintEl = findByTestId(mounted.container, 'unfolding-gamma-recompute-hint');
    expect(hintEl).not.toBeNull();
    expect(getAttr(hintEl!, 'role')).toBe('status');
    expect(readAllText(hintEl!.node)).toContain('Recompute');

    // Simulate parent updating unfoldingConfig with gammaHalfAxis: 'z' and ensure no false metadata seed notice
    await mounted.rerender(
      createElement(
        ElectronicUnfoldingSection,
        createSectionProps({
          unfoldingDiagnostics: gammaDiag,
          unfoldedBand: createSampleUnfoldedBand({ isGammaOnly: true, gammaHalfAxis: 'x' }),
          unfoldingConfig: createBaseConfig({
            kpathSpec: {
              vertices: [
                { label: 'Γ', frac: [0, 0, 0] },
                { label: 'X', frac: [0.5, 0, 0] },
              ],
              pointsPerSegment: 20,
              gammaHalfAxis: 'z',
            },
          }),
          onSetGammaHalfAxis,
          onRunUnfolding,
        }),
      ),
    );
    expect(readAllText(mounted.container)).not.toContain('Seeded matrix M');

    const runBtn = findByTestId(mounted.container, 'unfolding-run-btn')!;
    await act(async () => {
      (runBtn.props?.onClick as () => void)();
    });

    expect(onRunUnfolding).toHaveBeenCalledTimes(1);
    const runArg = onRunUnfolding.mock.calls[0]?.[0];
    expect(runArg?.gammaHalfAxis).toBe('z');
    expect(runArg?.kpathSpec?.gammaHalfAxis).toBe('z');
    expect(findByTestId(mounted.container, 'unfolding-gamma-recompute-hint')).toBeNull();

    await mounted.unmount();
  });

  it('forwards unfoldingDiagnostics and setUnfoldingGammaHalfAxis through ElectronicControlPanel', async () => {
    const setUnfoldingGammaHalfAxis = vi.fn();
    const gammaPartialDiag: UnfoldingDiagnostics = {
      warnings: [
        {
          code: 'MISSING_SUPERCELL_KPOINT',
          message: 'missing',
          details: { missingCount: 3, totalPrimKpoints: 10 },
        },
      ],
      matchedKpoints: 7,
      missingKpoints: 3,
      timeReversalKpoints: 0,
      wavecarMode: 'gamma',
      gammaHalfAxis: 'x',
    };

    const mockWorkspace = {
      status: 'ready',
      sourceMode: 'standalone',
      groupId: null,
      groupName: 'GammaCell',
      structureFormula: 'Si8',
      activeGroup: null,
      activeBundle: null,
      activeSourcePaths: [],
      loadedFromBinaryCache: false,
      needsHandleReconnect: false,
      loadedFiles: [
        {
          role: 'wavecar',
          name: 'WAVECAR',
          path: 'WAVECAR',
          size: 4096,
          sizeKnown: true,
          status: 'loaded',
        },
      ],
      uncachedFiles: [],
      progress: {
        active: false,
        phase: 'unfolding',
        fileName: null,
        bytesRead: 0,
        totalBytes: null,
        percent: null,
      },
      errorMessage: null,
      warningMessages: [],
      bandData: null,
      projectedBand: null,
      dosData: null,
      unfoldedBand: createSampleUnfoldedBand({ isGammaOnly: true, gammaHalfAxis: 'x' }),
      unfoldingStatus: 'ready',
      unfoldingError: null,
      unfoldingConfig: createBaseConfig(),
      unfoldingDiagnostics: gammaPartialDiag,
      bandGap: null,
      fermiMode: 'auto',
      setFermiMode: vi.fn(),
      manualEFermi: null,
      setManualEFermi: vi.fn(),
      resolvedFermi: {
        eFermi: 0,
        source: 'local-outcar',
        sourceLabel: 'WAVECAR',
        nonScfWarning: false,
      },
      availableSpecies: [],
      availableOrbitals: [],
      projectionChannels: [],
      activeProjectionPresetMode: 'by-element',
      electronicTabs: [],
      electronicTabGroups: [],
      activeElectronicTabId: 'tab-gamma',
      canAddElectronicTab: true,
      switchElectronicTab: vi.fn(async () => true),
      closeElectronicTab: vi.fn(),
      reorderElectronicTabs: vi.fn(),
      createElectronicTabGroup: vi.fn(() => null),
      addElectronicTabToGroup: vi.fn(),
      removeElectronicTabFromGroup: vi.fn(),
      toggleElectronicTabGroupCollapsed: vi.fn(),
      renameElectronicTabGroup: vi.fn(),
      recolorElectronicTabGroup: vi.fn(),
      ungroupElectronicTabGroup: vi.fn(),
      ensureActiveTabHydrated: vi.fn(async () => true),
      captureTabsState: vi.fn(() => ({ tabs: [], tabGroups: [], activeTabId: null })),
      restoreTabsState: vi.fn(),
      invalidateHotCacheByPaths: vi.fn(() => []),
      evictHotCacheForProject: vi.fn(() => []),
      loadElectronicFromProjectNode: vi.fn(async () => true),
      loadElectronicFromGroup: vi.fn(async () => true),
      reloadActiveElectronic: vi.fn(async () => true),
      loadStandaloneElectronicFiles: vi.fn(async () => true),
      loadElectronicFolder: vi.fn(async () => true),
      runBandUnfolding: vi.fn(async () => true),
      cancelBandUnfolding: vi.fn(),
      clearBandUnfolding: vi.fn(),
      attachStandaloneWavecar: vi.fn(),
      setUnfoldingConfig: vi.fn(),
      setUnfoldingGammaHalfAxis,
      cancelElectronicLoad: vi.fn(),
      clearElectronicWorkspace: vi.fn(),
      toggleProjectionChannel: vi.fn(),
      addProjectionChannel: vi.fn(),
      removeProjectionChannel: vi.fn(),
      setProjectionChannelColor: vi.fn(),
      resetProjectionChannelColors: vi.fn(),
      applyProjectionPreset: vi.fn(),
      setLockProjectionColors: vi.fn(),
      plotSettings: {
        ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
        showUnfolded: true,
      },
      updatePlotSettings: vi.fn(),
      cycleGapMarkerPair: vi.fn(),
      resetPlotSettings: vi.fn(),
      previewContainerSize: null,
      setPreviewContainerSize: vi.fn(),
    } as unknown as UseElectronicWorkspaceReturn;

    const mounted = await renderReactTree(
      createElement(ElectronicControlPanel, {
        workspace: mockWorkspace,
        inspectorMode: 'docked',
        open: true,
        onCloseOverlay: vi.fn(),
        mobileSheetSnap: 'collapsed',
        onChangeMobileSheetSnap: vi.fn(),
      }),
    );

    const warnEl = findByTestId(mounted.container, 'unfolding-diag-warning');
    expect(warnEl).not.toBeNull();
    expect(readAllText(warnEl!.node)).toContain('7/10');

    const selectEl = findByTestId(mounted.container, 'unfolding-gamma-axis-select');
    expect(selectEl).not.toBeNull();
    await act(async () => {
      (selectEl!.props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'x' },
      });
    });
    expect(setUnfoldingGammaHalfAxis).toHaveBeenCalledWith('x');

    await mounted.unmount();
  });
});
