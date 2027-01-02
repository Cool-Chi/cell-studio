import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resolveActiveSpinGap,
  type BandEdgeAnalysisResult,
  type BandEdgeOrbitalCharacterResult,
  type BandExtremum,
  type BandGapResult,
  type CarrierEffectiveMassResult,
  type EffectiveMassBranchResult,
  type EffectiveMassStatus,
  type OrbitalCharacterStatus,
  type SpinGapInfo,
} from '../../../src/analysis/electronic';
import {
  buildGapClipboardSummary,
  ElectronicBandGapSection,
  type ElectronicBandGapSectionProps,
} from '../../../src/components/electronic/sections/ElectronicBandGapSection';
import {
  useElectronicWorkspace,
  type UseElectronicWorkspaceOptions,
  type UseElectronicWorkspaceReturn,
} from '../../../src/hooks';
import {
  act,
  installTestDomGlobals,
  renderHook,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../../helpers/reactHookHarness';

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
  const found: Array<{ readonly node: FakeNodeLike; readonly props: Record<string, unknown> | null }> =
    [];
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

const SAMPLE_VBM: BandExtremum = {
  energy: 1.2,
  kIndex: 0,
  kDist: 0,
  kLabel: 'R',
  bandIndex: 0,
  spin: 'up',
};

const SAMPLE_CBM: BandExtremum = {
  energy: 2.985,
  kIndex: 0,
  kDist: 0,
  kLabel: 'R',
  bandIndex: 1,
  spin: 'up',
};

function createSampleSpinGap(isMetal = false): SpinGapInfo {
  if (isMetal) {
    return {
      isMetal: true,
      gapEv: 0,
      isDirect: false,
      vbm: null,
      cbm: null,
      vbmCandidates: [],
      cbmCandidates: [],
      degeneratePairs: [],
    };
  }
  return {
    isMetal: false,
    gapEv: 1.785,
    isDirect: true,
    vbm: SAMPLE_VBM,
    cbm: SAMPLE_CBM,
    vbmCandidates: [SAMPLE_VBM],
    cbmCandidates: [SAMPLE_CBM],
    degeneratePairs: [{ vbm: SAMPLE_VBM, cbm: SAMPLE_CBM, isDirect: true, gapEv: 1.785 }],
  };
}

function createSampleBandGap(isMetal = false): BandGapResult {
  const spinInfo = createSampleSpinGap(isMetal);
  return {
    overall: spinInfo,
    spinUp: spinInfo,
    spinDown: null,
  };
}

function createBranch(
  overrides: Partial<EffectiveMassBranchResult> = {},
): EffectiveMassBranchResult {
  const base: EffectiveMassBranchResult = {
    bandIndex: 0,
    status: 'ok',
    massRatio: 0.24,
    curvatureEvA2: -15.87,
    linearSlopeEvA: 0,
    interceptEv: 1.2,
    rSquared: 0.999,
    rmseEv: 0.0005,
    dkVertex: 0,
    fitPointCount: 5,
    deltaKMax: 0.12,
    quality: 'good',
    side: 'left',
    directionLabel: 'R -> M',
    sampleKIndices: [0, 1, 2, 3, 4],
    degenerateBandFits: [],
    ...overrides,
  };
  return base;
}

function createMassResult(
  carrier: 'hole' | 'electron',
  status: EffectiveMassStatus,
  branches: readonly EffectiveMassBranchResult[] = [],
  degenerateBandCount = 1,
): CarrierEffectiveMassResult {
  return {
    carrier,
    status,
    extremum: carrier === 'hole' ? SAMPLE_VBM : SAMPLE_CBM,
    spin: 'up',
    degenerateBandCount,
    degenerateBandIndices: Array.from({ length: degenerateBandCount }, (_, i) => i),
    branches,
  };
}

function createOrbitalResult(
  status: OrbitalCharacterStatus,
  options: {
    readonly extremum?: BandExtremum | null;
    readonly lorbit?: 10 | 11 | null;
    readonly degenerateBandCount?: number;
    readonly bySpeciesShell?: BandEdgeOrbitalCharacterResult['bySpeciesShell'];
    readonly bySpeciesOrbital?: BandEdgeOrbitalCharacterResult['bySpeciesOrbital'];
  } = {},
): BandEdgeOrbitalCharacterResult {
  return {
    status,
    extremum: options.extremum ?? SAMPLE_VBM,
    spin: 'up',
    aggregation: 'degenerate-group',
    lorbit: options.lorbit ?? 11,
    bandIndices: [0],
    degenerateBandCount: options.degenerateBandCount ?? 1,
    totalProjectedWeight: status === 'ok' ? 1 : 0,
    bySpecies: [],
    bySpeciesShell: options.bySpeciesShell ?? [],
    bySpeciesOrbital: options.bySpeciesOrbital ?? [],
  };
}

function createRichBandEdgeAnalysis(lorbit: 10 | 11 = 11): BandEdgeAnalysisResult {
  const spinGap = createSampleSpinGap(false);
  return {
    activeSpinGap: spinGap,
    activeGapPair: spinGap.degeneratePairs[0] ?? null,
    isUnfolded: false,
    holeMass: createMassResult(
      'hole',
      'ok',
      [
        createBranch({
          side: 'left',
          directionLabel: 'R -> M',
          massRatio: 0.24,
          rSquared: 0.999,
          quality: 'good',
        }),
        createBranch({
          side: 'right',
          directionLabel: 'R -> Γ',
          massRatio: 0.19,
          rSquared: 0.912,
          quality: 'poor',
        }),
      ],
      2,
    ),
    electronMass: createMassResult(
      'electron',
      'ok',
      [
        createBranch({
          bandIndex: 1,
          side: 'symmetric',
          directionLabel: 'Γ <-> X',
          massRatio: 0.21,
          curvatureEvA2: 18.14,
          rSquared: 0.998,
          quality: 'good',
        }),
      ],
      1,
    ),
    vbmOrbital: createOrbitalResult('ok', {
      extremum: SAMPLE_VBM,
      lorbit,
      degenerateBandCount: 2,
      bySpeciesShell: [
        { species: 'Br', shell: 'p', label: 'Br-p', fraction: 0.682, percent: 68.2, rawWeight: 0.682 },
        { species: 'Pb', shell: 's', label: 'Pb-s', fraction: 0.314, percent: 31.4, rawWeight: 0.314 },
        { species: 'Cs', shell: 's', label: 'Cs-s', fraction: 0.003, percent: 0.3, rawWeight: 0.003 },
        { species: 'Pb', shell: 'd', label: 'Pb-d', fraction: 0.001, percent: 0.1, rawWeight: 0.001 },
      ],
      bySpeciesOrbital:
        lorbit === 11
          ? [
              { species: 'Br', shell: 'p', orbital: 'px', label: 'Br-px', fraction: 0.341, percent: 34.1, rawWeight: 0.341 },
              { species: 'Br', shell: 'p', orbital: 'py', label: 'Br-py', fraction: 0.341, percent: 34.1, rawWeight: 0.341 },
              { species: 'Pb', shell: 's', orbital: 's', label: 'Pb-s', fraction: 0.314, percent: 31.4, rawWeight: 0.314 },
              { species: 'Cs', shell: 's', orbital: 's', label: 'Cs-s', fraction: 0.002, percent: 0.2, rawWeight: 0.002 },
              { species: 'Pb', shell: 'd', orbital: 'dz2', label: 'Pb-dz2', fraction: 0.001, percent: 0.1, rawWeight: 0.001 },
              { species: 'Pb', shell: 'd', orbital: 'dxy', label: 'Pb-dxy', fraction: 0.001, percent: 0.1, rawWeight: 0.001 },
            ]
          : [],
    }),
    cbmOrbital: createOrbitalResult('ok', {
      extremum: SAMPLE_CBM,
      lorbit,
      degenerateBandCount: 3,
      bySpeciesShell: [
        { species: 'Pb', shell: 'p', label: 'Pb-p', fraction: 0.745, percent: 74.5, rawWeight: 0.745 },
        { species: 'Br', shell: 'p', label: 'Br-p', fraction: 0.255, percent: 25.5, rawWeight: 0.255 },
      ],
      bySpeciesOrbital:
        lorbit === 11
          ? [
              { species: 'Pb', shell: 'p', orbital: 'px', label: 'Pb-px', fraction: 0.25, percent: 25.0, rawWeight: 0.25 },
              { species: 'Pb', shell: 'p', orbital: 'py', label: 'Pb-py', fraction: 0.25, percent: 25.0, rawWeight: 0.25 },
              { species: 'Pb', shell: 'p', orbital: 'pz', label: 'Pb-pz', fraction: 0.245, percent: 24.5, rawWeight: 0.245 },
              { species: 'Br', shell: 'p', orbital: 'pz', label: 'Br-pz', fraction: 0.255, percent: 25.5, rawWeight: 0.255 },
            ]
          : [],
    }),
  };
}

function createSectionProps(
  overrides: Partial<ElectronicBandGapSectionProps> = {},
): ElectronicBandGapSectionProps {
  const bandGap = overrides.bandGap ?? createSampleBandGap(false);
  return {
    expanded: true,
    onToggle: vi.fn(),
    groupName: 'CsPbBr3',
    bandGap,
    activeSpinGap: overrides.activeSpinGap ?? bandGap.overall,
    bandEdgeAnalysis: createRichBandEdgeAnalysis(11),
    activeGapPairIndex: 0,
    showGapMarkers: true,
    eFermi: 1.2,
    fermiSource: 'vbm',
    fermiSourceLabel: 'VBM = 0',
    onCycleGapMarkerPair: vi.fn(),
    ...overrides,
  };
}

function makeSpinPolarizedParabolicEigenval(): string {
  // Cubic a = 5.0 A => b = 2*pi/5.0 = 1.256637 A^-1
  // 5 k-points along (t, 0, 0) for t in [0.00, 0.02, 0.04, 0.06, 0.08]
  // dk = t * b (A^-1)
  // Spin-up: VBM at t=0, E_v = -20*dk^2; CBM at t=0, E_c = 1.5 + 15*dk^2
  // Spin-down: VBM at t=0, E_v = -0.1 - 10*dk^2; CBM at t=0, E_c = 1.8 + 12*dk^2
  const b = (2 * Math.PI) / 5.0;
  const ts = [0.0, 0.02, 0.04, 0.06, 0.08];
  const lines = [
    '    1    1    1    2',
    '  0.1250000E+03  0.5000000E-09  0.5000000E-09  0.5000000E-09  0.5000000E-15',
    '  1.0000000E-04',
    '  CAR',
    '  SpinParabolic',
    `    2    ${ts.length}    2`,
  ];
  for (const t of ts) {
    const dk = t * b;
    const evUp = -20.0 * dk * dk;
    const ecUp = 1.5 + 15.0 * dk * dk;
    const evDn = -0.1 - 10.0 * dk * dk;
    const ecDn = 1.8 + 12.0 * dk * dk;
    lines.push('');
    lines.push(
      `  ${t.toExponential(7)}  0.0000000E+00  0.0000000E+00  0.2000000E+00`,
    );
    lines.push(
      `    1   ${evUp.toFixed(6)}   ${evDn.toFixed(6)}   1.000000   1.000000`,
    );
    lines.push(
      `    2   ${ecUp.toFixed(6)}   ${ecDn.toFixed(6)}   0.000000   0.000000`,
    );
  }
  return lines.join('\n');
}

const CUBIC_POSCAR = [
  'CubicCell',
  '1.0',
  '5.00 0.00 0.00',
  '0.00 5.00 0.00',
  '0.00 0.00 5.00',
  'Si',
  '1',
  'Direct',
  '0.0 0.0 0.0',
].join('\n');

const LINE_KPOINTS_5 = [
  'G-X',
  '5',
  'Line-mode',
  'Reciprocal',
  '0.00 0.00 0.00 ! G',
  '0.08 0.00 0.00 ! X',
].join('\n');

describe('ElectronicBandGapSection (carrier effective mass, band-edge orbitals, LORBIT=11 lm toggle, clipboard)', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
    vi.restoreAllMocks();
  });

  it('renders VBM m_h* and CBM m_e* directional masses, R^2, degeneracy note, and non-parabolic poor-fit warning', async () => {
    const mounted = await renderReactTree(
      createElement(ElectronicBandGapSection, createSectionProps()),
    );

    const massSection = findByTestId(mounted.container, 'band-edge-effective-mass-section')!;
    expect(massSection).not.toBeNull();
    const massText = readAllText(massSection.node);
    expect(massText).toContain('Carrier effective mass');
    expect(massText).toContain('m*/m_e');

    const holeBlock = findByTestId(massSection.node, 'effective-mass-hole-block')!;
    expect(readAllText(holeBlock.node)).toContain('VBM (m_h*)');
    expect(readAllText(findByTestId(holeBlock.node, 'effective-mass-hole-block-degenerate')!.node)).toBe(
      '(2-fold)',
    );

    const leftBranch = findByTestId(holeBlock.node, 'effective-mass-branch-hole-left')!;
    expect(readAllText(leftBranch.node)).toContain('R -> M');
    expect(readAllText(leftBranch.node)).toContain('0.24');
    expect(readAllText(leftBranch.node)).toContain('R^2 0.999');
    expect(findByTestId(holeBlock.node, 'effective-mass-poor-hint-hole-left')).toBeNull();

    const rightBranch = findByTestId(holeBlock.node, 'effective-mass-branch-hole-right')!;
    expect(readAllText(rightBranch.node)).toContain('R -> Γ');
    expect(readAllText(rightBranch.node)).toContain('0.19');
    expect(readAllText(rightBranch.node)).toContain('R^2 0.912');
    const poorHint = findByTestId(holeBlock.node, 'effective-mass-poor-hint-hole-right')!;
    expect(poorHint).not.toBeNull();
    expect(readAllText(poorHint.node)).toContain('Non-parabolic fit');

    const electronBlock = findByTestId(massSection.node, 'effective-mass-electron-block')!;
    expect(readAllText(electronBlock.node)).toContain('CBM (m_e*)');
    expect(readAllText(electronBlock.node)).toContain('Γ <-> X');
    expect(readAllText(electronBlock.node)).toContain('0.21');
    expect(readAllText(electronBlock.node)).toContain('R^2 0.998');

    await mounted.unmount();
  });

  it('renders top-3 species-shell band-edge orbitals, degeneracy count, and expands LORBIT=11 lm sub-orbitals via aria-expanded toggle', async () => {
    const mounted = await renderReactTree(
      createElement(ElectronicBandGapSection, createSectionProps()),
    );

    const orbSection = findByTestId(mounted.container, 'band-edge-orbital-section')!;
    expect(orbSection).not.toBeNull();

    const vbmRow = findByTestId(orbSection.node, 'band-edge-orbital-vbm')!;
    const vbmText = readAllText(vbmRow.node);
    expect(vbmText).toContain('VBM');
    expect(vbmText).toContain('(2-fold)');
    expect(vbmText).toContain('Br-p 68.2% · Pb-s 31.4% · Cs-s 0.3%');
    // 4th species-shell item is omitted from the compact top-3 summary
    expect(vbmText).not.toContain('Pb-d');

    const cbmRow = findByTestId(orbSection.node, 'band-edge-orbital-cbm')!;
    const cbmText = readAllText(cbmRow.node);
    expect(cbmText).toContain('CBM');
    expect(cbmText).toContain('(3-fold)');
    expect(cbmText).toContain('Pb-p 74.5% · Br-p 25.5%');

    const lmToggle = findByTestId(orbSection.node, 'band-edge-lm-toggle')!;
    expect(lmToggle).not.toBeNull();
    expect(getAttr(lmToggle, 'aria-expanded')).toBe(false);
    expect(findByTestId(orbSection.node, 'band-edge-lm-panel')).toBeNull();

    await act(async () => {
      (lmToggle.props?.onClick as () => void)();
    });

    const expandedToggle = findByTestId(mounted.container, 'band-edge-lm-toggle')!;
    expect(getAttr(expandedToggle, 'aria-expanded')).toBe(true);
    const lmPanel = findByTestId(mounted.container, 'band-edge-lm-panel')!;
    expect(lmPanel).not.toBeNull();

    const lmVbmText = readAllText(findByTestId(lmPanel.node, 'band-edge-lm-vbm')!.node);
    expect(lmVbmText).toContain('Br-px 34.1% · Br-py 34.1% · Pb-s 31.4% · Cs-s 0.2% · Pb-dz2 0.1%');
    // 6th lm sub-orbital item is capped at top 5
    expect(lmVbmText).not.toContain('Pb-dxy');

    const lmCbmText = readAllText(findByTestId(lmPanel.node, 'band-edge-lm-cbm')!.node);
    expect(lmCbmText).toContain('Pb-px 25.0% · Pb-py 25.0% · Pb-pz 24.5% · Br-pz 25.5%');

    // LORBIT=10 omits lm sub-orbital toggle entirely
    await mounted.rerender(
      createElement(
        ElectronicBandGapSection,
        createSectionProps({
          bandEdgeAnalysis: createRichBandEdgeAnalysis(10),
        }),
      ),
    );
    expect(findByTestId(mounted.container, 'band-edge-lm-toggle')).toBeNull();
    expect(findByTestId(mounted.container, 'band-edge-lm-panel')).toBeNull();

    await mounted.unmount();
  });

  it('renders concise degraded status hints for unfolded mode, missing PROCAR, metallic bands, and per-branch failures', async () => {
    // 1. Unfolded mode + missing PROCAR
    const baseAnalysis = createRichBandEdgeAnalysis(10);
    const unfoldedNoProcar: BandEdgeAnalysisResult = {
      ...baseAnalysis,
      isUnfolded: true,
      holeMass: createMassResult('hole', 'unfolded-unsupported'),
      electronMass: createMassResult('electron', 'unfolded-unsupported'),
      vbmOrbital: createOrbitalResult('no-procar', { lorbit: null }),
      cbmOrbital: createOrbitalResult('no-procar', { lorbit: null }),
    };

    const mounted = await renderReactTree(
      createElement(
        ElectronicBandGapSection,
        createSectionProps({ bandEdgeAnalysis: unfoldedNoProcar }),
      ),
    );

    const massHint = findByTestId(mounted.container, 'effective-mass-status-hint')!;
    expect(massHint).not.toBeNull();
    expect(getAttr(massHint, 'data-status')).toBe('unfolded-unsupported');
    expect(readAllText(massHint.node)).toContain('unfolded');

    const orbHint = findByTestId(mounted.container, 'band-edge-orbital-status-hint')!;
    expect(orbHint).not.toBeNull();
    expect(getAttr(orbHint, 'data-status')).toBe('no-procar');
    expect(readAllText(orbHint.node)).toContain('PROCAR');

    // 2. Uncorrected k-axis + PROCAR mismatch
    await mounted.rerender(
      createElement(
        ElectronicBandGapSection,
        createSectionProps({
          bandEdgeAnalysis: {
            ...baseAnalysis,
            holeMass: createMassResult('hole', 'uncorrected-k-axis'),
            electronMass: createMassResult('electron', 'uncorrected-k-axis'),
            vbmOrbital: createOrbitalResult('procar-mismatch', { lorbit: 10 }),
            cbmOrbital: createOrbitalResult('procar-mismatch', { lorbit: 10 }),
          },
        }),
      ),
    );
    expect(
      getAttr(findByTestId(mounted.container, 'effective-mass-status-hint')!, 'data-status'),
    ).toBe('uncorrected-k-axis');
    expect(
      getAttr(findByTestId(mounted.container, 'band-edge-orbital-status-hint')!, 'data-status'),
    ).toBe('procar-mismatch');

    // 3. Per-branch flat-band, invalid-curvature, and insufficient-points statuses
    await mounted.rerender(
      createElement(
        ElectronicBandGapSection,
        createSectionProps({
          bandEdgeAnalysis: {
            ...baseAnalysis,
            holeMass: createMassResult('hole', 'flat-band', [
              createBranch({
                side: 'left',
                status: 'flat-band',
                massRatio: null,
              }),
              createBranch({
                side: 'right',
                status: 'invalid-curvature',
                massRatio: null,
              }),
            ]),
            electronMass: createMassResult('electron', 'insufficient-points'),
          },
        }),
      ),
    );
    expect(
      getAttr(
        findByTestId(mounted.container, 'effective-mass-branch-status-hole-left')!,
        'data-status',
      ),
    ).toBe('flat-band');
    expect(
      getAttr(
        findByTestId(mounted.container, 'effective-mass-branch-status-hole-right')!,
        'data-status',
      ),
    ).toBe('invalid-curvature');
    expect(
      getAttr(
        findByTestId(mounted.container, 'effective-mass-carrier-status-electron')!,
        'data-status',
      ),
    ).toBe('insufficient-points');

    // 4. Metallic state: shows concise metallic mass hint and hides orbital sub-section
    const metalGap = createSampleBandGap(true);
    await mounted.rerender(
      createElement(
        ElectronicBandGapSection,
        createSectionProps({
          bandGap: metalGap,
          activeSpinGap: metalGap.overall,
          bandEdgeAnalysis: {
            activeSpinGap: metalGap.overall,
            activeGapPair: null,
            isUnfolded: false,
            holeMass: createMassResult('hole', 'metallic'),
            electronMass: createMassResult('electron', 'metallic'),
            vbmOrbital: createOrbitalResult('no-extremum', { extremum: null, lorbit: null }),
            cbmOrbital: createOrbitalResult('no-extremum', { extremum: null, lorbit: null }),
          },
        }),
      ),
    );
    expect(
      getAttr(findByTestId(mounted.container, 'effective-mass-status-hint')!, 'data-status'),
    ).toBe('metallic');
    expect(findByTestId(mounted.container, 'band-edge-orbital-section')).toBeNull();

    await mounted.unmount();
  });

  it('appends effective mass and orbital character details to buildGapClipboardSummary while keeping 7-arg calls backward compatible', () => {
    const labels = {
      direct: 'Direct gap',
      indirect: 'Indirect gap',
      metal: 'Metallic',
      spinUp: 'Spin-Up',
      spinDown: 'Spin-Down',
      overall: 'Overall',
    };
    const gap = createSampleBandGap(false);

    const legacySummary = buildGapClipboardSummary('CsPbBr3', gap, 1.2, 'VBM = 0', 0, labels, 'vbm');
    expect(legacySummary).not.toContain('m_h*');
    expect(legacySummary).not.toContain('VBM Orbitals');

    const richSummary = buildGapClipboardSummary(
      'CsPbBr3',
      gap,
      1.2,
      'VBM = 0',
      0,
      labels,
      'vbm',
      createRichBandEdgeAnalysis(11),
    );
    expect(richSummary).toContain(
      'm_h* (2-fold) (m*/m_e): R -> M 0.24 (R^2=0.999), R -> Γ 0.19 (R^2=0.912, non-parabolic)',
    );
    expect(richSummary).toContain('m_e* (m*/m_e): Γ <-> X 0.21 (R^2=0.998)');
    expect(richSummary).toContain(
      'VBM Orbitals (2-fold): Br-p 68.2%, Pb-s 31.4%, Cs-s 0.3% | lm: Br-px 34.1%, Br-py 34.1%, Pb-s 31.4%, Cs-s 0.2%, Pb-dz2 0.1%',
    );
    expect(richSummary).toContain(
      'CBM Orbitals (3-fold): Pb-p 74.5%, Br-p 25.5% | lm: Pb-px 25.0%, Pb-py 25.0%, Pb-pz 24.5%, Br-pz 25.5%',
    );
  });
});

describe('useElectronicWorkspace bandEdgeAnalysis decoupled memo and resolveActiveSpinGap alignment', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
    vi.restoreAllMocks();
  });

  it('keeps bandEdgeAnalysis reference stable across plotting slider updates and updates on spinDisplay changes', async () => {
    const options: UseElectronicWorkspaceOptions = {
      projectIndex: null,
      readNodeFileText: vi.fn(async () => ({
        ok: false as const,
        code: 'node-not-found' as const,
        message: 'unused',
      })),
      readProjectFileTailText: vi.fn(async () => ({
        ok: false as const,
        code: 'node-not-found' as const,
        message: 'unused',
      })),
      openProjectFileStream: vi.fn(async () => ({
        ok: false as const,
        code: 'node-not-found' as const,
        message: 'unused',
      })),
      resolveEffectiveElementColor: () => '#2563EB',
      disablePersistentElectronicCache: true,
      forceParserFallback: true,
    };

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      { initialProps: options },
    );

    const eigenvalFile = new File([makeSpinPolarizedParabolicEigenval()], 'EIGENVAL');
    const poscarFile = new File([CUBIC_POSCAR], 'POSCAR');
    const kpointsFile = new File([LINE_KPOINTS_5], 'KPOINTS');

    await act(async () => {
      await mounted.result.current.loadStandaloneElectronicFiles([
        eigenvalFile,
        poscarFile,
        kpointsFile,
      ]);
    });

    const initialAnalysis = mounted.result.current.bandEdgeAnalysis;
    expect(initialAnalysis).not.toBeNull();
    expect(initialAnalysis!.holeMass.status).toBe('ok');
    expect(initialAnalysis!.electronMass.status).toBe('ok');
    // Analytical m* = (hbar^2 / m_e) / (2 * |a|) with a_v = -20, a_c = 15
    expect(initialAnalysis!.holeMass.branches[0]!.massRatio!).toBeCloseTo(
      7.619964231073853 / 40,
      3,
    );
    expect(initialAnalysis!.electronMass.branches[0]!.massRatio!).toBeCloseTo(
      7.619964231073853 / 30,
      3,
    );

    // Dragging plotting sliders (energyWindow, dosSmearing, lineWidth) must NOT recompute bandEdgeAnalysis
    await act(async () => {
      mounted.result.current.updatePlotSettings({
        energyWindow: [-3, 3],
        dosSmearing: 0.12,
        lineWidth: 2.4,
      });
    });
    expect(mounted.result.current.bandEdgeAnalysis).toBe(initialAnalysis);

    // Switching spinDisplay to 'down' updates bandEdgeAnalysis via resolveActiveSpinGap
    await act(async () => {
      mounted.result.current.updatePlotSettings({ spinDisplay: 'down' });
    });
    const spinDownAnalysis = mounted.result.current.bandEdgeAnalysis;
    expect(spinDownAnalysis).not.toBe(initialAnalysis);
    expect(spinDownAnalysis!.activeSpinGap).toBe(
      resolveActiveSpinGap(mounted.result.current.bandGap, 'down'),
    );
    // Spin-down curvature a_v = -10, a_c = 12
    expect(spinDownAnalysis!.holeMass.branches[0]!.massRatio!).toBeCloseTo(
      7.619964231073853 / 20,
      3,
    );
    expect(spinDownAnalysis!.electronMass.branches[0]!.massRatio!).toBeCloseTo(
      7.619964231073853 / 24,
      3,
    );

    await mounted.unmount();
  });
});
