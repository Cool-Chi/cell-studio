import { describe, expect, it } from 'vitest';
import {
  buildStandaloneSvgString,
  computeBandGap,
  computeElectronicPlotLayout,
  createOrbitalBasis,
  DEFAULT_UNFOLD_MIN_WEIGHT,
  evaluatePlotCrosshair,
  getBandValueIndex,
  getPartialDosIndex,
  getProjectedWeightIndex,
  MAX_UNFOLD_PATH_BUCKETS,
  resolveUnfoldColormapHex,
  type BandStructureData,
  type DosData,
  type PlotProjectionChannel,
  type ProjectedBandData,
  type UnfoldedBandData,
} from '../../../src/analysis/electronic';

function createSyntheticUnfoldedBand(options?: {
  readonly nPrimKpoints?: number;
  readonly nSuperBands?: number;
  readonly spinMode?: 1 | 2;
  readonly eFermi?: number;
  readonly primToSuperKIndex?: Int32Array;
  readonly energiesUp?: Float64Array;
  readonly energiesDown?: Float64Array | null;
  readonly weightsUp?: Float32Array;
  readonly weightsDown?: Float32Array | null;
  readonly withBreak?: boolean;
}): UnfoldedBandData {
  const nPrimKpoints = options?.nPrimKpoints ?? 12;
  const nSuperBands = options?.nSuperBands ?? 6;
  const spinMode = options?.spinMode ?? 1;
  const eFermi = options?.eFermi ?? 2.0;
  const breakIdx = options?.withBreak ? Math.floor(nPrimKpoints / 2) : -1;

  const kDistances = new Float64Array(nPrimKpoints);
  const kPointsPrimFrac = new Float64Array(nPrimKpoints * 3);
  for (let k = 0; k < nPrimKpoints; k++) {
    const stepIdx = breakIdx > 0 && k >= breakIdx ? k - 1 : k;
    kDistances[k] = stepIdx * 0.2;
    kPointsPrimFrac[k * 3] = k / Math.max(1, nPrimKpoints - 1);
  }

  const ticks =
    breakIdx > 0
      ? [
          { kDist: kDistances[0]!, label: 'Γ', isDiscontinuity: false },
          { kDist: kDistances[breakIdx - 1]!, label: 'X|K', isDiscontinuity: true },
          { kDist: kDistances[nPrimKpoints - 1]!, label: 'M', isDiscontinuity: false },
        ]
      : [
          { kDist: kDistances[0]!, label: 'Γ', isDiscontinuity: false },
          {
            kDist: kDistances[Math.floor(nPrimKpoints / 2)]!,
            label: 'X',
            isDiscontinuity: false,
          },
          { kDist: kDistances[nPrimKpoints - 1]!, label: 'M', isDiscontinuity: false },
        ];

  const primToSuperKIndex =
    options?.primToSuperKIndex ??
    Int32Array.from({ length: nPrimKpoints }, (_, k) => k);

  const totalStates = nPrimKpoints * nSuperBands;
  const energiesUp = options?.energiesUp ?? new Float64Array(totalStates);
  const energiesDown =
    options?.energiesDown !== undefined
      ? options.energiesDown
      : spinMode === 2
        ? new Float64Array(totalStates)
        : null;
  const weightsUp = options?.weightsUp ?? new Float32Array(totalStates);
  const weightsDown =
    options?.weightsDown !== undefined
      ? options.weightsDown
      : spinMode === 2
        ? new Float32Array(totalStates)
        : null;

  if (!options?.energiesUp || !options?.weightsUp) {
    for (let k = 0; k < nPrimKpoints; k++) {
      const t = k / Math.max(1, nPrimKpoints - 1);
      for (let b = 0; b < nSuperBands; b++) {
        const idx = getBandValueIndex(k, b, nSuperBands);
        const rel = -4.0 + (8.0 * b) / Math.max(1, nSuperBands - 1) + 0.4 * Math.sin(t * Math.PI * 2 + b * 0.3);
        if (!options?.energiesUp) {
          energiesUp[idx] = eFermi + rel;
        }
        if (!options?.weightsUp) {
          // Mix of ghosts (< 0.03), faint, medium, and strong principal weights
          weightsUp[idx] = ((k * 7 + b * 13) % 20) / 19;
        }
        if (energiesDown && !options?.energiesDown) {
          energiesDown[idx] = eFermi + rel + 0.22;
        }
        if (weightsDown && !options?.weightsDown) {
          weightsDown[idx] = ((k * 11 + b * 5) % 20) / 19;
        }
      }
    }
  }

  return {
    spinMode,
    isSpinorSoc: false,
    isGammaOnly: false,
    nPrimKpoints,
    nSuperBands,
    transformMatrix: [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 1],
    ],
    kDistances,
    kPointsPrimFrac,
    segmentBreaks: breakIdx > 0 ? [breakIdx] : [],
    ticks,
    primToSuperKIndex,
    energiesUp,
    energiesDown,
    weightsUp,
    weightsDown,
    eFermiFromWavecar: eFermi,
    computedEnergyWindowRel: [-12, 12],
  };
}

function createSupercellProjectedBand(options: {
  readonly nSuperKpoints: number;
  readonly nSuperBands: number;
  readonly spinMode?: 1 | 2;
  readonly pattern?: 'split-by-k' | 'rainbow';
}): ProjectedBandData {
  const { nSuperKpoints, nSuperBands } = options;
  const spinMode = options.spinMode ?? 1;
  const speciesNames = ['Pb', 'Br', 'Cs'];
  const orbitalLabels = ['s', 'p', 'd'];
  const orbitalBasis = createOrbitalBasis(orbitalLabels);
  const totalLen =
    speciesNames.length * orbitalLabels.length * nSuperKpoints * nSuperBands;
  const weightsUp = new Float32Array(totalLen);
  const weightsDown = spinMode === 2 ? new Float32Array(totalLen) : null;

  for (let k = 0; k < nSuperKpoints; k++) {
    for (let b = 0; b < nSuperBands; b++) {
      let pbP = 0;
      let brP = 0;
      let csS = 0;
      if (options.pattern === 'rainbow') {
        const phase = (k * 3 + b * 7) % 12;
        pbP = phase / 11;
        brP = 1 - pbP;
        csS = ((k + b) % 5) / 4;
      } else {
        // Supercell k-point 0..2: pure Pb-p, 3..5: mixed Pb-p + Br-p + Cs-s, >=6: pure Br-p
        if (k < 3) {
          pbP = 1.0;
        } else if (k < 6) {
          pbP = 0.5;
          brP = 0.35;
          csS = 0.15;
        } else {
          brP = 1.0;
        }
      }

      const pbPIdx = getProjectedWeightIndex(
        0,
        1,
        k,
        b,
        orbitalLabels.length,
        nSuperKpoints,
        nSuperBands,
      );
      const brPIdx = getProjectedWeightIndex(
        1,
        1,
        k,
        b,
        orbitalLabels.length,
        nSuperKpoints,
        nSuperBands,
      );
      const csSIdx = getProjectedWeightIndex(
        2,
        0,
        k,
        b,
        orbitalLabels.length,
        nSuperKpoints,
        nSuperBands,
      );
      weightsUp[pbPIdx] = pbP;
      weightsUp[brPIdx] = brP;
      weightsUp[csSIdx] = csS;

      if (weightsDown) {
        weightsDown[pbPIdx] = brP;
        weightsDown[brPIdx] = pbP;
        weightsDown[csSIdx] = csS;
      }
    }
  }

  return {
    spinMode,
    nKpoints: nSuperKpoints,
    nBands: nSuperBands,
    speciesNames,
    orbitalLabels,
    orbitalBasis,
    weightsUp,
    weightsDown,
  };
}

function createSyntheticDosData(eFermi = 2.0): DosData {
  const nGrid = 31;
  const energies = new Float64Array(nGrid);
  const totalUp = new Float32Array(nGrid);
  const speciesNames = ['Pb', 'Br'];
  const orbitalLabels = ['s', 'p', 'd'];
  const partialUp = new Float32Array(speciesNames.length * orbitalLabels.length * nGrid);

  for (let g = 0; g < nGrid; g++) {
    const eRel = -4 + (g / (nGrid - 1)) * 8;
    energies[g] = eFermi + eRel;
    totalUp[g] = 2.5 * Math.exp(-((eRel + 1.2) ** 2) / 0.6) + 1.8 * Math.exp(-((eRel - 1.5) ** 2) / 0.6);
    const pbIdx = getPartialDosIndex(0, 1, g, orbitalLabels.length, nGrid);
    partialUp[pbIdx] = totalUp[g]! * 0.6;
  }

  return {
    spinMode: 1,
    nGrid,
    eFermi,
    energies,
    totalUp,
    totalDown: null,
    hasPartial: true,
    speciesNames,
    orbitalLabels,
    orbitalBasis: createOrbitalBasis(orbitalLabels),
    partialUp,
    partialDown: null,
  };
}

function createSemiconductorBandForGap(eFermi = 2.0): BandStructureData {
  const nKpoints = 6;
  const nBands = 2;
  const kDistances = Float64Array.from({ length: nKpoints }, (_, k) => k * 0.25);
  const kPointsFrac = new Float64Array(nKpoints * 3);
  const energiesUp = new Float64Array(nKpoints * nBands);
  const occupationsUp = new Float32Array(nKpoints * nBands);

  for (let k = 0; k < nKpoints; k++) {
    energiesUp[getBandValueIndex(k, 0, nBands)] = eFermi - 1.2 - 0.1 * Math.abs(k - 2);
    occupationsUp[getBandValueIndex(k, 0, nBands)] = 1.0;
    energiesUp[getBandValueIndex(k, 1, nBands)] = eFermi + 1.4 + 0.1 * Math.abs(k - 2);
    occupationsUp[getBandValueIndex(k, 1, nBands)] = 0.0;
  }

  return {
    spinMode: 1,
    nKpoints,
    nBands,
    nElectrons: 2,
    kPointsFrac,
    kDistances,
    segmentBreaks: [],
    ticks: [
      { kDist: 0, label: 'Γ', isDiscontinuity: false },
      { kDist: kDistances[nKpoints - 1]!, label: 'X', isDiscontinuity: false },
    ],
    energiesUp,
    energiesDown: null,
    occupationsUp,
    occupationsDown: null,
    reciprocalCorrected: true,
  };
}

function countDoubleArcSubpaths(paths: readonly { readonly d: string }[]): number {
  let count = 0;
  for (const p of paths) {
    const matches = p.d.match(/\bM\s/g);
    if (matches) count += matches.length;
  }
  return count;
}

function extractFirstArcRadius(d: string): number {
  const match = /\ba\s+([0-9.]+)\s+([0-9.]+)\s+0\s+1\s+0\b/.exec(d);
  return match ? Number(match[1]) : NaN;
}

const PROJECTION_CHANNELS: readonly PlotProjectionChannel[] = [
  { id: 'Pb:p', species: 'Pb', orbital: 'p', label: 'Pb-p', color: '#E11D48', enabled: true },
  { id: 'Br:p', species: 'Br', orbital: 'p', label: 'Br-p', color: '#2563EB', enabled: true },
  { id: 'Cs:s', species: 'Cs', orbital: 's', label: 'Cs-s', color: '#D97706', enabled: true },
];

describe('unfoldPlotLayout (Phase 3 vector scatter geometry, culling, hit-testing, and SVG parity)', () => {
  it('compresses 200 kpts x 120 bands into < 60 double-arc compound <path> nodes sorted low-to-high opacity with zero <circle> explosion', () => {
    const unfoldedBand = createSyntheticUnfoldedBand({
      nPrimKpoints: 200,
      nSuperBands: 120,
      spinMode: 1,
    });
    const projectedBand = createSupercellProjectedBand({
      nSuperKpoints: 200,
      nSuperBands: 120,
      pattern: 'rainbow',
    });

    const modes = ['monochrome', 'weight-colormap', 'projected'] as const;
    for (const unfoldColorMode of modes) {
      const layout = computeElectronicPlotLayout(
        {
          bandData: null,
          projectedBand: unfoldColorMode === 'projected' ? projectedBand : null,
          dosData: null,
          bandGap: null,
          eFermi: 2.0,
        },
        {
          layoutMode: 'band',
          energyWindow: [-4, 4],
          showUnfolded: true,
          unfoldedBand,
          unfoldColorMode,
          showGapMarkers: false,
          channels: PROJECTION_CHANNELS,
          theme: 'publication-light',
        },
      );

      expect(layout.resolvedLayout).toBe('band');
      const bp = layout.bandPanel!;
      expect(bp).not.toBeNull();
      expect(bp.isUnfolded).toBe(true);

      // Folded curve/ribbon arrays must be completely cleared in unfolded mode
      expect(bp.curves).toEqual([]);
      expect(bp.batchedCurves).toEqual([]);
      expect(bp.colorlineSegments).toEqual([]);
      expect(bp.batchedColorlinePaths).toEqual([]);
      expect(bp.fatbandRibbons).toEqual([]);

      const dots = bp.batchedUnfoldDots ?? [];
      expect(dots.length).toBeGreaterThan(0);
      expect(dots.length).toBeLessThanOrEqual(MAX_UNFOLD_PATH_BUCKETS);
      expect(dots.length).toBeLessThan(60);

      // Monotonic low-to-high opacity Z-order ensures high-weight principal bands paint on top
      for (let i = 1; i < dots.length; i++) {
        expect(dots[i]!.fillOpacity).toBeGreaterThanOrEqual(dots[i - 1]!.fillOpacity);
      }

      // Every compound path uses closed double-arc geometry
      for (const dotPath of dots) {
        expect(dotPath.d).toMatch(/M\s+-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+a\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+0\s+1\s+0\s+\d+(?:\.\d+)?\s+0\s+a\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+0\s+1\s+0\s+-\d+(?:\.\d+)?\s+0/);
      }

      // Standalone SVG serializes all batched paths with zero <circle> explosion and all font-size >= 13
      const svgXml = buildStandaloneSvgString(layout);
      expect(svgXml).not.toContain('<circle');
      for (const dotPath of dots) {
        const expectedOpacity = Number(dotPath.fillOpacity.toFixed(2)).toString();
        expect(svgXml).toContain(`fill="${dotPath.fill}"`);
        expect(svgXml).toContain(`fill-opacity="${expectedOpacity}"`);
      }

      const fontMatches = Array.from(svgXml.matchAll(/font-size="(\d+(?:\.\d+)?)"/g));
      expect(fontMatches.length).toBeGreaterThan(3);
      for (const match of fontMatches) {
        expect(Number(match[1])).toBeGreaterThanOrEqual(13);
      }
    }
  });

  it('applies triple culling (energy window, axisBreak skipped gap, and unfoldMinWeight) and scales arc radius with unfoldPointScale', () => {
    const eFermi = 2.0;
    const nPrimKpoints = 4;
    const nSuperBands = 5;
    // 5 bands at each k:
    // b=0: eRel = -8.0 (outside [-2, 6] window -> culled)
    // b=1: eRel = -1.5, P = 0.85 (visible valence)
    // b=2: eRel =  0.1, P = 0.90 (inside skipped band gap [-1.02, +1.22] when skipBandGap=true)
    // b=3: eRel = +2.0, P = 0.02 (ghost weight < default 0.03 -> culled)
    // b=4: eRel = +2.5, P = 0.70 (visible conduction)
    const bandEnergiesRel = [-8.0, -1.5, 0.1, 2.0, 2.5];
    const bandWeights = [0.95, 0.85, 0.9, 0.02, 0.7];

    const energiesUp = new Float64Array(nPrimKpoints * nSuperBands);
    const weightsUp = new Float32Array(nPrimKpoints * nSuperBands);
    for (let k = 0; k < nPrimKpoints; k++) {
      for (let b = 0; b < nSuperBands; b++) {
        const idx = getBandValueIndex(k, b, nSuperBands);
        energiesUp[idx] = eFermi + bandEnergiesRel[b]!;
        weightsUp[idx] = bandWeights[b]!;
      }
    }

    const unfoldedBand = createSyntheticUnfoldedBand({
      nPrimKpoints,
      nSuperBands,
      eFermi,
      energiesUp,
      weightsUp,
    });
    const gapBand = createSemiconductorBandForGap(eFermi);
    const bandGap = computeBandGap(gapBand, eFermi);

    // 1. Linear axis with default unfoldMinWeight=0.03: b=0 (energy) and b=3 (weight) culled -> 3 * 4 = 12 dots
    const linearLayout = computeElectronicPlotLayout(
      { bandData: gapBand, projectedBand: null, dosData: null, bandGap, eFermi },
      {
        layoutMode: 'band',
        energyWindow: [-2, 6],
        showUnfolded: true,
        unfoldedBand,
        unfoldMinWeight: DEFAULT_UNFOLD_MIN_WEIGHT,
        unfoldPointScale: 1.0,
        unfoldColorMode: 'monochrome',
      },
    );
    expect(countDoubleArcSubpaths(linearLayout.bandPanel!.batchedUnfoldDots ?? [])).toBe(12);

    // 2. Lower threshold (0.01) admits b=3 ghost states -> 4 * 4 = 16 dots
    const lowThresholdLayout = computeElectronicPlotLayout(
      { bandData: gapBand, projectedBand: null, dosData: null, bandGap, eFermi },
      {
        layoutMode: 'band',
        energyWindow: [-2, 6],
        showUnfolded: true,
        unfoldedBand,
        unfoldMinWeight: 0.01,
        unfoldColorMode: 'monochrome',
      },
    );
    expect(countDoubleArcSubpaths(lowThresholdLayout.bandPanel!.batchedUnfoldDots ?? [])).toBe(16);

    // 3. Active axisBreak (skipBandGap: true) additionally culls b=2 inside the skipped gap -> 2 * 4 = 8 dots
    const brokenLayout = computeElectronicPlotLayout(
      { bandData: gapBand, projectedBand: null, dosData: null, bandGap, eFermi },
      {
        layoutMode: 'band',
        energyWindow: [-2, 6],
        skipBandGap: true,
        showUnfolded: true,
        unfoldedBand,
        unfoldMinWeight: DEFAULT_UNFOLD_MIN_WEIGHT,
        unfoldColorMode: 'monochrome',
      },
    );
    expect(brokenLayout.axisBreak.enabled).toBe(true);
    expect(countDoubleArcSubpaths(brokenLayout.bandPanel!.batchedUnfoldDots ?? [])).toBe(8);

    // 4. unfoldPointScale=2.0 doubles rendered double-arc radius compared to 1.0
    const scaledLayout = computeElectronicPlotLayout(
      { bandData: gapBand, projectedBand: null, dosData: null, bandGap, eFermi },
      {
        layoutMode: 'band',
        energyWindow: [-2, 6],
        showUnfolded: true,
        unfoldedBand,
        unfoldPointScale: 2.0,
        unfoldColorMode: 'monochrome',
      },
    );
    const rBase = extractFirstArcRadius(linearLayout.bandPanel!.batchedUnfoldDots![0]!.d);
    const rDouble = extractFirstArcRadius(scaledLayout.bandPanel!.batchedUnfoldDots![0]!.d);
    expect(rDouble).toBeCloseTo(rBase * 2, 1);
  });

  it('supports monochrome ISPIN=2 spin filtering, theme-adaptive weight-colormap with discrete legend swatches, and supercell PROCAR projected coloring via primToSuperKIndex', () => {
    const eFermi = 2.0;

    // 1. Monochrome ISPIN=2 spinDisplay filtering
    const spinUnfolded = createSyntheticUnfoldedBand({
      nPrimKpoints: 8,
      nSuperBands: 4,
      spinMode: 2,
      eFermi,
    });
    const bothSpin = computeElectronicPlotLayout(
      { bandData: null, projectedBand: null, dosData: null, bandGap: null, eFermi },
      {
        layoutMode: 'band',
        energyWindow: [-5, 5],
        showUnfolded: true,
        unfoldedBand: spinUnfolded,
        unfoldColorMode: 'monochrome',
        spinDisplay: 'both',
      },
    );
    const upOnlySpin = computeElectronicPlotLayout(
      { bandData: null, projectedBand: null, dosData: null, bandGap: null, eFermi },
      {
        layoutMode: 'band',
        energyWindow: [-5, 5],
        showUnfolded: true,
        unfoldedBand: spinUnfolded,
        unfoldColorMode: 'monochrome',
        spinDisplay: 'up',
      },
    );
    const downOnlySpin = computeElectronicPlotLayout(
      { bandData: null, projectedBand: null, dosData: null, bandGap: null, eFermi },
      {
        layoutMode: 'band',
        energyWindow: [-5, 5],
        showUnfolded: true,
        unfoldedBand: spinUnfolded,
        unfoldColorMode: 'monochrome',
        spinDisplay: 'down',
      },
    );

    expect(
      bothSpin.bandPanel!.batchedUnfoldDots!.some((p) => p.fill === bothSpin.colors.bandUpStroke),
    ).toBe(true);
    expect(
      bothSpin.bandPanel!.batchedUnfoldDots!.some((p) => p.fill === bothSpin.colors.bandDownStroke),
    ).toBe(true);
    expect(
      upOnlySpin.bandPanel!.batchedUnfoldDots!.every(
        (p) => p.fill === upOnlySpin.colors.bandUpStroke,
      ),
    ).toBe(true);
    expect(
      downOnlySpin.bandPanel!.batchedUnfoldDots!.every(
        (p) => p.fill === downOnlySpin.colors.bandDownStroke,
      ),
    ).toBe(true);
    expect(bothSpin.legend.items.some((item) => item.id === 'spin-up')).toBe(true);
    expect(bothSpin.legend.items.some((item) => item.id === 'spin-down')).toBe(true);

    // 2. Theme-adaptive weight-colormap (light/publication-light vs dark) + discrete P legend steps
    expect(resolveUnfoldColormapHex(1.0, 'publication-light')).not.toBe(
      resolveUnfoldColormapHex(1.0, 'dark'),
    );
    expect(resolveUnfoldColormapHex(0.2, 'light')).toBe(
      resolveUnfoldColormapHex(0.2, 'publication-light'),
    );

    const cmapLight = computeElectronicPlotLayout(
      { bandData: null, projectedBand: null, dosData: null, bandGap: null, eFermi },
      {
        layoutMode: 'band',
        energyWindow: [-5, 5],
        showUnfolded: true,
        unfoldedBand: spinUnfolded,
        unfoldColorMode: 'weight-colormap',
        theme: 'publication-light',
      },
    );
    const cmapDark = computeElectronicPlotLayout(
      { bandData: null, projectedBand: null, dosData: null, bandGap: null, eFermi },
      {
        layoutMode: 'band',
        energyWindow: [-5, 5],
        showUnfolded: true,
        unfoldedBand: spinUnfolded,
        unfoldColorMode: 'weight-colormap',
        theme: 'dark',
      },
    );
    const legendLabels = cmapLight.legend.items.map((item) => item.label);
    expect(legendLabels).toEqual(['P = 1.0', 'P = 0.5', 'P = 0.1']);
    expect(cmapLight.legend.items.every((item) => item.kind === 'swatch')).toBe(true);
    expect(cmapLight.legend.items[0]!.color).not.toBe(cmapDark.legend.items[0]!.color);

    // 3. Projected mode default auto-selection with mismatched k-point counts (Hybrid SCF offset + dedup + -1 missing)
    const primToSuperKIndex = new Int32Array([1, 7, -1, 4]);
    const energiesUp = new Float64Array(4 * 2).fill(eFermi);
    const weightsUp = new Float32Array(4 * 2).fill(0.85);
    const hybridUnfolded = createSyntheticUnfoldedBand({
      nPrimKpoints: 4,
      nSuperBands: 2,
      spinMode: 1,
      eFermi,
      primToSuperKIndex,
      energiesUp,
      weightsUp,
    });
    // Supercell PROCAR has 10 k-points (!== 4 primitive k-points)
    const superProcar = createSupercellProjectedBand({
      nSuperKpoints: 10,
      nSuperBands: 2,
      spinMode: 1,
      pattern: 'split-by-k',
    });

    // Omit unfoldColorMode to verify automatic default to 'projected' when compatible PROCAR is present
    const projectedLayout = computeElectronicPlotLayout(
      { bandData: null, projectedBand: superProcar, dosData: null, bandGap: null, eFermi },
      {
        layoutMode: 'band',
        energyWindow: [-4, 4],
        showUnfolded: true,
        unfoldedBand: hybridUnfolded,
        channels: PROJECTION_CHANNELS,
      },
    );
    const projDots = projectedLayout.bandPanel!.batchedUnfoldDots ?? [];
    expect(countDoubleArcSubpaths(projDots)).toBe(8);
    // Distinct colors for superK=1 (Pb-p), superK=7 (Br-p), superK=4 (mixed), and superK=-1 (neutral fallback)
    const uniqueColors = new Set(projDots.map((d) => d.fill));
    expect(uniqueColors.size).toBeGreaterThanOrEqual(3);
    expect(uniqueColors.has(projectedLayout.colors.bandNeutral)).toBe(true);
  });

  it('filters ghost states in crosshair hit-testing, prefers higher spectralWeight on near-degenerate ties, and resolves supercell PROCAR Top-3 via primToSuperKIndex', () => {
    const eFermi = 2.0;
    const nPrimKpoints = 4;
    const nSuperBands = 3;
    // k=0 -> superK=4 (Pb-p=0.5, Br-p=0.35, Cs-s=0.15)
    // k=1 -> superK=1 (Pb-p=1.0)
    // k=2 -> superK=-1 (missing supercell k-point -> empty contributions)
    // k=3 -> superK=7 (all states ghosts -> crosshair returns null)
    const primToSuperKIndex = new Int32Array([4, 1, -1, 7]);
    const energiesUp = new Float64Array(nPrimKpoints * nSuperBands);
    const weightsUp = new Float32Array(nPrimKpoints * nSuperBands);

    // At k=0 (near-degenerate tie + ghost test):
    // b=0: eRel =  0.00, P = 0.01 (ghost < 0.03 -> MUST BE IGNORED even if pointer is exactly at 0.00)
    // b=1: eRel =  0.02, P = 0.08 (visible, slightly closer to pointer at 0.00)
    // b=2: eRel =  0.05, P = 0.88 (visible, within 6 SVG px of b=1, MUCH higher spectral weight -> MUST WIN!)
    energiesUp[getBandValueIndex(0, 0, nSuperBands)] = eFermi + 0.0;
    weightsUp[getBandValueIndex(0, 0, nSuperBands)] = 0.01;
    energiesUp[getBandValueIndex(0, 1, nSuperBands)] = eFermi + 0.02;
    weightsUp[getBandValueIndex(0, 1, nSuperBands)] = 0.08;
    energiesUp[getBandValueIndex(0, 2, nSuperBands)] = eFermi + 0.05;
    weightsUp[getBandValueIndex(0, 2, nSuperBands)] = 0.88;

    // At k=1: single strong band at eRel = -1.0, P = 0.72
    energiesUp[getBandValueIndex(1, 0, nSuperBands)] = eFermi - 1.0;
    weightsUp[getBandValueIndex(1, 0, nSuperBands)] = 0.72;
    energiesUp[getBandValueIndex(1, 1, nSuperBands)] = eFermi + 2.0;
    weightsUp[getBandValueIndex(1, 1, nSuperBands)] = 0.005;
    energiesUp[getBandValueIndex(1, 2, nSuperBands)] = eFermi + 3.0;
    weightsUp[getBandValueIndex(1, 2, nSuperBands)] = 0.005;

    // At k=2 (superK = -1): visible state at eRel = 0.5, P = 0.64
    energiesUp[getBandValueIndex(2, 0, nSuperBands)] = eFermi + 0.5;
    weightsUp[getBandValueIndex(2, 0, nSuperBands)] = 0.64;
    energiesUp[getBandValueIndex(2, 1, nSuperBands)] = eFermi + 2.0;
    weightsUp[getBandValueIndex(2, 1, nSuperBands)] = 0.0;
    energiesUp[getBandValueIndex(2, 2, nSuperBands)] = eFermi + 3.0;
    weightsUp[getBandValueIndex(2, 2, nSuperBands)] = 0.0;

    // At k=3: all states are below unfoldMinWeight (ghosts only)
    for (let b = 0; b < nSuperBands; b++) {
      energiesUp[getBandValueIndex(3, b, nSuperBands)] = eFermi + b * 0.5;
      weightsUp[getBandValueIndex(3, b, nSuperBands)] = 0.01;
    }

    const unfoldedBand = createSyntheticUnfoldedBand({
      nPrimKpoints,
      nSuperBands,
      spinMode: 1,
      eFermi,
      primToSuperKIndex,
      energiesUp,
      weightsUp,
    });
    const superProcar = createSupercellProjectedBand({
      nSuperKpoints: 10,
      nSuperBands,
      spinMode: 1,
      pattern: 'split-by-k',
    });

    const layout = computeElectronicPlotLayout(
      { bandData: null, projectedBand: superProcar, dosData: null, bandGap: null, eFermi },
      {
        layoutMode: 'band',
        energyWindow: [-4, 4],
        showUnfolded: true,
        unfoldedBand,
        unfoldMinWeight: 0.03,
        channels: PROJECTION_CHANNELS,
      },
    );
    const bp = layout.bandPanel!;
    const xOfK = (k: number) =>
      bp.frame.x + (unfoldedBand.kDistances[k]! / bp.kMax) * bp.frame.width;
    const yOfRel = (eRel: number) =>
      bp.frame.y + bp.frame.height * (1 - (eRel - -4) / 8);

    // 1. Near-degenerate tie at k=0: ghost b=0 ignored, principal b=2 (P=0.88) beats faint b=1 (P=0.08)
    const hit0 = evaluatePlotCrosshair(xOfK(0), yOfRel(0.0), layout, {
      bandData: null,
      projectedBand: superProcar,
      dosData: null,
      channels: PROJECTION_CHANNELS,
      unfoldedBand,
      showUnfolded: true,
      unfoldMinWeight: 0.03,
    });
    expect(hit0).not.toBeNull();
    expect(hit0!.kind).toBe('band');
    if (hit0 && hit0.kind === 'band') {
      expect(hit0.kIndex).toBe(0);
      // BandCrosshairHit.bandIndex is 1-based (b = 2 -> band #3)
      expect(hit0.bandIndex).toBe(3);
      expect(hit0.spectralWeight).toBeCloseTo(0.88, 2);
      // superK=4 -> Pb-p (50%), Br-p (35%), Cs-s (15%)
      expect(hit0.topContributions.length).toBe(3);
      expect(hit0.topContributions[0]!.label).toBe('Pb-p');
      expect(hit0.topContributions[0]!.percent).toBeCloseTo(50, 0);
      expect(hit0.topContributions[1]!.label).toBe('Br-p');
      expect(hit0.topContributions[1]!.percent).toBeCloseTo(35, 0);
      expect(hit0.topContributions[2]!.label).toBe('Cs-s');
      expect(hit0.topContributions[2]!.percent).toBeCloseTo(15, 0);
    }

    // 2. Missing supercell k-point (superK = -1) at k=2 returns spectralWeight cleanly with empty Top-3
    const hit2 = evaluatePlotCrosshair(xOfK(2), yOfRel(0.5), layout, {
      bandData: null,
      projectedBand: superProcar,
      dosData: null,
      channels: PROJECTION_CHANNELS,
      unfoldedBand,
      showUnfolded: true,
      unfoldMinWeight: 0.03,
    });
    expect(hit2).not.toBeNull();
    if (hit2 && hit2.kind === 'band') {
      expect(hit2.kIndex).toBe(2);
      expect(hit2.spectralWeight).toBeCloseTo(0.64, 2);
      expect(hit2.topContributions).toEqual([]);
    }

    // 3. All-ghost k-point (k=3) returns null (never snaps to invisible culled points)
    const hit3 = evaluatePlotCrosshair(xOfK(3), yOfRel(0.0), layout, {
      bandData: null,
      projectedBand: superProcar,
      dosData: null,
      channels: PROJECTION_CHANNELS,
      unfoldedBand,
      showUnfolded: true,
      unfoldMinWeight: 0.03,
    });
    expect(hit3).toBeNull();
  });

  it('aligns standalone unfolded Band + vertical DOS on an identical shared Y-axis in linked mode even when bandData is null', () => {
    const eFermi = 2.0;
    const unfoldedBand = createSyntheticUnfoldedBand({
      nPrimKpoints: 20,
      nSuperBands: 8,
      eFermi,
    });
    const dosData = createSyntheticDosData(eFermi);

    const linkedLayout = computeElectronicPlotLayout(
      { bandData: null, projectedBand: null, dosData, bandGap: null, eFermi: null },
      {
        layoutMode: 'auto',
        energyWindow: [-4, 4],
        showUnfolded: true,
        unfoldedBand,
      },
    );

    expect(linkedLayout.resolvedLayout).toBe('linked');
    expect(linkedLayout.bandPanel).not.toBeNull();
    expect(linkedLayout.dosPanel).not.toBeNull();
    expect(linkedLayout.bandPanel!.isUnfolded).toBe(true);
    expect(linkedLayout.bandPanel!.frame.y).toBe(linkedLayout.dosPanel!.frame.y);
    expect(linkedLayout.bandPanel!.frame.height).toBe(linkedLayout.dosPanel!.frame.height);
    expect(linkedLayout.bandPanel!.fermiY).toBe(linkedLayout.dosPanel!.fermiLineCoord);
    expect((linkedLayout.bandPanel!.batchedUnfoldDots ?? []).length).toBeGreaterThan(0);
  });
});
