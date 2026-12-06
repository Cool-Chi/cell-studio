import { describe, expect, it } from 'vitest';
import {
  buildStandaloneSvgString,
  clampDualRange,
  computeAutoDosMax,
  computeBandGap,
  computeElectronicDataBounds,
  computeElectronicPlotLayout,
  computeMagnifierScreenPosition,
  computeMagnifierViewBox,
  computeMobilePlotStageTransform,
  createOrbitalBasis,
  evaluatePlotCrosshair,
  getBandValueIndex,
  getPartialDosIndex,
  getProjectedWeightIndex,
  prepareElectronicPlotDataCache,
  type BandStructureData,
  type DosData,
  type PlotProjectionChannel,
  type ProjectedBandData,
} from '../../../src/analysis/electronic';

function createSyntheticBandData(options?: {
  readonly spinMode?: 1 | 2;
  readonly nBands?: number;
  readonly withBreak?: boolean;
}): BandStructureData {
  const spinMode = options?.spinMode ?? 1;
  const nKpoints = 10;
  const nBands = options?.nBands ?? 4;
  const kDistances = new Float64Array(nKpoints);
  const kPointsFrac = new Float64Array(nKpoints * 3);
  const segmentBreaks = options?.withBreak ? [5] : [];

  for (let k = 0; k < nKpoints; k++) {
    // At a segment break, k=5 shares the same kDist as k=4
    if (options?.withBreak && k >= 5) {
      kDistances[k] = (k - 1) * 0.25;
    } else {
      kDistances[k] = k * 0.25;
    }
    kPointsFrac[k * 3] = k / (nKpoints - 1);
  }

  const ticks = options?.withBreak
    ? [
        { kDist: kDistances[0]!, label: 'Γ', isDiscontinuity: false },
        { kDist: kDistances[4]!, label: 'X|K', isDiscontinuity: true },
        { kDist: kDistances[9]!, label: 'M', isDiscontinuity: false },
      ]
    : [
        { kDist: kDistances[0]!, label: 'Γ', isDiscontinuity: false },
        { kDist: kDistances[5]!, label: 'X', isDiscontinuity: false },
        { kDist: kDistances[9]!, label: 'M', isDiscontinuity: false },
      ];

  const energiesUp = new Float64Array(nKpoints * nBands);
  const energiesDown = spinMode === 2 ? new Float64Array(nKpoints * nBands) : null;
  const occupationsUp = new Float32Array(nKpoints * nBands);
  const occupationsDown = spinMode === 2 ? new Float32Array(nKpoints * nBands) : null;

  // Reference E_F = 2.0 eV
  const eFermi = 2.0;
  for (let b = 0; b < nBands; b++) {
    const isValence = b < Math.floor(nBands / 2);
    // Spread outer bands far away when nBands is large so culling can be tested cleanly
    const centerRel = isValence
      ? -1.0 - (Math.floor(nBands / 2) - 1 - b) * 3.0
      : 1.2 + (b - Math.floor(nBands / 2)) * 3.0;

    for (let k = 0; k < nKpoints; k++) {
      const idx = getBandValueIndex(k, b, nBands);
      const dispersion = isValence ? -0.15 * Math.abs(k - 4) : 0.15 * Math.abs(k - 4);
      const breakJump = options?.withBreak && k >= 5 ? (isValence ? -0.8 : 0.8) : 0;
      energiesUp[idx] = eFermi + centerRel + dispersion + breakJump;
      occupationsUp[idx] = isValence ? 1.0 : 0.0;

      if (energiesDown && occupationsDown) {
        energiesDown[idx] = energiesUp[idx]! + 0.35;
        occupationsDown[idx] = isValence ? 1.0 : 0.0;
      }
    }
  }

  return {
    spinMode,
    nKpoints,
    nBands,
    nElectrons: nBands,
    kPointsFrac,
    kDistances,
    segmentBreaks,
    ticks,
    energiesUp,
    energiesDown,
    occupationsUp,
    occupationsDown,
    reciprocalCorrected: true,
  };
}

function createSyntheticProjectedBand(bandData: BandStructureData): ProjectedBandData {
  const speciesNames = ['Pb', 'Br'];
  const orbitalLabels = ['s', 'p', 'd'];
  const orbitalBasis = createOrbitalBasis(orbitalLabels);
  const totalLen =
    speciesNames.length * orbitalLabels.length * bandData.nKpoints * bandData.nBands;
  const weightsUp = new Float32Array(totalLen);
  const weightsDown = bandData.spinMode === 2 ? new Float32Array(totalLen) : null;

  for (let k = 0; k < bandData.nKpoints; k++) {
    for (let b = 0; b < bandData.nBands; b++) {
      // k=0..2 pure Pb-p, k=3..5 equal Pb-p & Br-p, k=6..9 pure Br-p
      const pbW = k <= 2 ? 1.0 : k <= 5 ? 0.5 : 0.0;
      const brW = k <= 2 ? 0.0 : k <= 5 ? 0.5 : 1.0;

      const pbPIdx = getProjectedWeightIndex(
        0,
        1,
        k,
        b,
        orbitalLabels.length,
        bandData.nKpoints,
        bandData.nBands,
      );
      const brPIdx = getProjectedWeightIndex(
        1,
        1,
        k,
        b,
        orbitalLabels.length,
        bandData.nKpoints,
        bandData.nBands,
      );
      const pbSIdx = getProjectedWeightIndex(
        0,
        0,
        k,
        b,
        orbitalLabels.length,
        bandData.nKpoints,
        bandData.nBands,
      );
      weightsUp[pbPIdx] = pbW;
      weightsUp[brPIdx] = brW;
      weightsUp[pbSIdx] = k === 4 ? 0.25 : 0.0;

      if (weightsDown) {
        weightsDown[pbPIdx] = brW;
        weightsDown[brPIdx] = pbW;
      }
    }
  }

  return {
    spinMode: bandData.spinMode,
    nKpoints: bandData.nKpoints,
    nBands: bandData.nBands,
    speciesNames,
    orbitalLabels,
    orbitalBasis,
    weightsUp,
    weightsDown,
  };
}

function createSyntheticDosData(spinMode: 1 | 2 = 1): DosData {
  const nGrid = 41;
  const eFermi = 2.0;
  const energies = new Float64Array(nGrid);
  const totalUp = new Float32Array(nGrid);
  const totalDown = spinMode === 2 ? new Float32Array(nGrid) : null;

  const speciesNames = ['Pb', 'Br'];
  const orbitalLabels = ['s', 'p', 'd'];
  const partialUp = new Float32Array(speciesNames.length * orbitalLabels.length * nGrid);
  const partialDown =
    spinMode === 2
      ? new Float32Array(speciesNames.length * orbitalLabels.length * nGrid)
      : null;

  for (let g = 0; g < nGrid; g++) {
    const eRel = -4 + (g / (nGrid - 1)) * 8;
    energies[g] = eFermi + eRel;
    const peakVal =
      3.0 * Math.exp(-((eRel + 1.5) ** 2) / 0.5) +
      2.4 * Math.exp(-((eRel - 1.8) ** 2) / 0.6);
    totalUp[g] = peakVal;
    if (totalDown) {
      totalDown[g] = peakVal;
    }

    const pbIdx = getPartialDosIndex(0, 1, g, orbitalLabels.length, nGrid);
    const brIdx = getPartialDosIndex(1, 1, g, orbitalLabels.length, nGrid);
    partialUp[pbIdx] = peakVal * 0.35;
    partialUp[brIdx] = peakVal * 0.65;
    if (partialDown) {
      partialDown[pbIdx] = peakVal * 0.4;
      partialDown[brIdx] = peakVal * 0.6;
    }
  }

  return {
    spinMode,
    nGrid,
    eFermi,
    energies,
    totalUp,
    totalDown,
    hasPartial: true,
    speciesNames,
    orbitalLabels,
    orbitalBasis: createOrbitalBasis(orbitalLabels),
    partialUp,
    partialDown,
  };
}

const TEST_CHANNELS: readonly PlotProjectionChannel[] = [
  { id: 'Pb:p', species: 'Pb', orbital: 'p', label: 'Pb-p', color: '#FF0000', enabled: true },
  { id: 'Br:p', species: 'Br', orbital: 'p', label: 'Br-p', color: '#0000FF', enabled: true },
];

describe('plotLayout (headless SVG geometry, projection & XML serializer)', () => {
  it('culls out-of-window bands outside [eMin - 0.5, eMax + 0.5]', () => {
    const bandData = createSyntheticBandData({ nBands: 16 });
    const layout = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'band', energyWindow: [-2.5, 2.5] },
    );

    expect(layout.resolvedLayout).toBe('band');
    expect(layout.bandPanel).not.toBeNull();
    expect(layout.bandPanel!.totalBandCount).toBe(16);
    // Only the innermost valence & conduction bands intersect [-3.0, 3.0]
    expect(layout.bandPanel!.renderedBandCount).toBeLessThan(6);
    expect(layout.bandPanel!.curves.length).toBe(layout.bandPanel!.renderedBandCount);
  });

  it('never connects discontinuous k-path segments across segmentBreaks in plain, colorline, and fatband modes', () => {
    const bandData = createSyntheticBandData({ nBands: 2, withBreak: true });
    const projectedBand = createSyntheticProjectedBand(bandData);

    // 1. Plain mode: each curve path `d` must have 2 `M` commands (split at k=5)
    const plainLayout = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'band', energyWindow: [-4, 4], projectionStyle: 'plain' },
    );
    expect(plainLayout.bandPanel!.curves.length).toBe(2);
    for (const curve of plainLayout.bandPanel!.curves) {
      const moveCount = (curve.d.match(/\bM\s/g) ?? []).length;
      expect(moveCount).toBe(2);
    }

    // 2. Colorline mode: zero segments bridge k=4 -> k=5
    const colorlineLayout = computeElectronicPlotLayout(
      { bandData, projectedBand, dosData: null, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'band',
        energyWindow: [-4, 4],
        projectionStyle: 'colorline',
        channels: TEST_CHANNELS,
      },
    );
    expect(colorlineLayout.bandPanel!.effectiveProjectionStyle).toBe('colorline');
    expect(colorlineLayout.bandPanel!.colorlineSegments.length).toBeGreaterThan(0);
    const bridgesBreak = colorlineLayout.bandPanel!.colorlineSegments.some(
      (seg) => seg.kIndexStart === 4 && seg.kIndexEnd === 5,
    );
    expect(bridgesBreak).toBe(false);

    // Check weighted RGB mixing: k=0..1 pure red, k=3..4 equal mix purple, k=6..7 pure blue
    const segPurePb = colorlineLayout.bandPanel!.colorlineSegments.find(
      (s) => s.bandIndex === 0 && s.kIndexStart === 0,
    )!;
    const segMix = colorlineLayout.bandPanel!.colorlineSegments.find(
      (s) => s.bandIndex === 0 && s.kIndexStart === 3,
    )!;
    const segPureBr = colorlineLayout.bandPanel!.colorlineSegments.find(
      (s) => s.bandIndex === 0 && s.kIndexStart === 6,
    )!;
    expect(segPurePb.color.toLowerCase()).toBe('#ff0000');
    expect(segMix.color.toLowerCase()).toBe('#800080');
    expect(segPureBr.color.toLowerCase()).toBe('#0000ff');

    // 3. Fatband mode: emits muted base curves + split ribbons (never spanning k=4..5 in one polygon)
    const fatbandLayout = computeElectronicPlotLayout(
      { bandData, projectedBand, dosData: null, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'band',
        energyWindow: [-4, 4],
        projectionStyle: 'fatband',
        fatbandScale: 1.2,
        channels: TEST_CHANNELS,
      },
    );
    expect(fatbandLayout.bandPanel!.effectiveProjectionStyle).toBe('fatband');
    expect(fatbandLayout.bandPanel!.curves.length).toBe(2);
    expect(fatbandLayout.bandPanel!.fatbandRibbons.length).toBeGreaterThanOrEqual(4);
    for (const ribbon of fatbandLayout.bandPanel!.fatbandRibbons) {
      // Each run has 5 k-points -> 10 vertices per closed polygon (not 20)
      expect(ribbon.points.split(' ').length).toBe(10);
    }
  });

  it('aligns Band (72%) and flipped vertical DOS (28%) on an identical shared Y-axis in linked mode', () => {
    const bandData = createSyntheticBandData({ nBands: 4 });
    const dosData = createSyntheticDosData(1);
    const bandGap = computeBandGap(bandData, 2.0);

    const layout = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap, eFermi: 2.0 },
      { layoutMode: 'auto', energyWindow: [-4, 4], showGapMarkers: true },
    );

    expect(layout.resolvedLayout).toBe('linked');
    expect(layout.effectiveDosOrientation).toBe('vertical');
    expect(layout.viewBox).toEqual({ width: 960, height: 540 });

    const bp = layout.bandPanel!;
    const dp = layout.dosPanel!;
    expect(bp).not.toBeNull();
    expect(dp).not.toBeNull();

    // Exact shared Y bounds & Fermi line
    expect(bp.frame.y).toBe(dp.frame.y);
    expect(bp.frame.height).toBe(dp.frame.height);
    expect(bp.fermiY).not.toBeNull();
    expect(dp.fermiLineCoord).toBe(bp.fermiY);
    expect(dp.showEnergyTickLabels).toBe(false);

    // 72% / 28% width split
    const ratio = bp.frame.width / (bp.frame.width + dp.frame.width);
    expect(ratio).toBeGreaterThan(0.7);
    expect(ratio).toBeLessThan(0.74);

    // Gap annotation present with VBM / CBM markers
    expect(bp.gapAnnotation).not.toBeNull();
    expect(bp.gapAnnotation!.gapEv).toBeCloseTo(2.2, 2);
    expect(bp.gapAnnotation!.labelText).toContain('Eg = 2.20 eV');
  });

  it('defaults standalone DOS to horizontal energy axis and mirrors ISPIN=2 symmetrically', () => {
    const bandData = createSyntheticBandData({ spinMode: 2, nBands: 4 });
    const dosData = createSyntheticDosData(2);

    // Standalone DOS horizontal
    const dosOnly = computeElectronicPlotLayout(
      { bandData: null, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'auto', energyWindow: [-4, 4] },
    );
    expect(dosOnly.resolvedLayout).toBe('dos');
    expect(dosOnly.effectiveDosOrientation).toBe('horizontal');
    expect(dosOnly.viewBox).toEqual({ width: 880, height: 495 });
    expect(dosOnly.dosPanel!.showEnergyTickLabels).toBe(true);
    expect(dosOnly.dosPanel!.isSpinPolarizedMirrored).toBe(true);
    // Zero mirror axis sits cleanly at vertical midpoint of frame
    const midY = dosOnly.dosPanel!.frame.y + dosOnly.dosPanel!.frame.height / 2;
    expect(dosOnly.dosPanel!.zeroDosCoord).toBeCloseTo(midY, 1);

    const totalUp = dosOnly.dosPanel!.series.find((s) => s.id === 'dos-total-up')!;
    const totalDown = dosOnly.dosPanel!.series.find((s) => s.id === 'dos-total-down')!;
    expect(totalUp.fillPath).toContain('Z');
    expect(totalDown.fillPath).toContain('Z');

    // ISPIN=2 Band: solid Spin-Up, dashed Spin-Down
    const spinBand = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'linked', energyWindow: [-4, 4] },
    );
    const upCurves = spinBand.bandPanel!.curves.filter((c) => c.spin === 'up');
    const downCurves = spinBand.bandPanel!.curves.filter((c) => c.spin === 'down');
    expect(upCurves.length).toBeGreaterThan(0);
    expect(downCurves.length).toBeGreaterThan(0);
    expect(upCurves.every((c) => c.dashed === false)).toBe(true);
    expect(downCurves.every((c) => c.dashed === true)).toBe(true);
  });

  it('evaluates crosshair snapping and Top-3 orbital contribution percentages for both Band and DOS', () => {
    const bandData = createSyntheticBandData({ nBands: 4 });
    const projectedBand = createSyntheticProjectedBand(bandData);
    const dosData = createSyntheticDosData(1);

    const layout = computeElectronicPlotLayout(
      { bandData, projectedBand, dosData, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'linked', energyWindow: [-4, 4], channels: TEST_CHANNELS },
    );

    const bp = layout.bandPanel!;
    // Pointer near k=4 (center of k-path) and valence band energy (~ -1.0 eV)
    const targetX = bp.frame.x + (bandData.kDistances[4]! / bp.kMax) * bp.frame.width;
    const targetY = bp.frame.y + bp.frame.height * (1 - (-1.0 - -4) / 8);

    const bandHit = evaluatePlotCrosshair(targetX, targetY, layout, {
      bandData,
      projectedBand,
      dosData,
      channels: TEST_CHANNELS,
    });
    expect(bandHit).not.toBeNull();
    expect(bandHit!.kind).toBe('band');
    if (bandHit && bandHit.kind === 'band') {
      expect(bandHit.kIndex).toBe(4);
      expect(bandHit.energyRelEv).toBeCloseTo(-1.0, 2);
      expect(bandHit.kSegmentLabel).toBe('Γ -> X');
      // At k=4: Pb-p=0.5, Br-p=0.5, Pb-s=0.25 -> total=1.25 -> 40%, 40%, 20%
      expect(bandHit.topContributions.length).toBe(3);
      expect(bandHit.topContributions[0]!.percent).toBeCloseTo(40, 0);
      expect(bandHit.topContributions[2]!.label).toBe('Pb-s');
      expect(bandHit.topContributions[2]!.percent).toBeCloseTo(20, 0);
    }

    // Pointer inside DOS panel near E - E_F = -1.6 eV (exact grid point on 0.2 eV mesh)
    const dp = layout.dosPanel!;
    const dosX = dp.frame.x + dp.frame.width * 0.5;
    const dosY = dp.frame.y + dp.frame.height * (1 - (-1.6 - -4) / 8);
    const dosHit = evaluatePlotCrosshair(dosX, dosY, layout, {
      bandData,
      projectedBand,
      dosData,
      channels: TEST_CHANNELS,
    });
    expect(dosHit).not.toBeNull();
    expect(dosHit!.kind).toBe('dos');
    if (dosHit && dosHit.kind === 'dos') {
      expect(dosHit.energyRelEv).toBeCloseTo(-1.6, 2);
      expect(dosHit.totalUp).toBeGreaterThan(2.5);
      expect(dosHit.topContributions[0]!.label).toBe('Br-p');
    }
  });

  it('builds valid standalone XML SVG with publication-light styling, transparent option, and all font sizes >= 13', () => {
    const bandData = createSyntheticBandData({ nBands: 4, withBreak: true });
    const projectedBand = createSyntheticProjectedBand(bandData);
    const dosData = createSyntheticDosData(2);
    const bandGap = computeBandGap(bandData, 2.0);

    const pubLayout = computeElectronicPlotLayout(
      { bandData, projectedBand, dosData, bandGap, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        projectionStyle: 'colorline',
        theme: 'publication-light',
        fontScale: 0.5, // Even with low scale request, every font-size must clamp >= 13
        channels: TEST_CHANNELS,
      },
    );

    const pubSvg = buildStandaloneSvgString(pubLayout);
    expect(pubSvg.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(pubSvg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(pubSvg).toContain('viewBox="0 0 960 540"');
    expect(pubSvg).toContain('<style>');
    expect(pubSvg).toContain('fill="#FFFFFF"');
    expect(pubSvg).toContain('stroke="#111827"');
    expect(pubSvg.trimEnd().endsWith('</svg>')).toBe(true);

    // Every rendered font-size attribute must be >= 13
    const fontMatches = Array.from(pubSvg.matchAll(/font-size="(\d+(?:\.\d+)?)"/g));
    expect(fontMatches.length).toBeGreaterThan(5);
    for (const match of fontMatches) {
      expect(Number(match[1])).toBeGreaterThanOrEqual(13);
    }

    // Transparent theme omits full-canvas background rect
    const transparentLayout = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap, eFermi: 2.0 },
      { layoutMode: 'linked', theme: 'transparent' },
    );
    const transparentSvg = buildStandaloneSvgString(transparentLayout);
    expect(transparentSvg).not.toContain('<rect x="0" y="0" width="960" height="540"');
  });

  it('supports 16:9, 4:3, and 1:1 aspectRatioPreset viewBox sizing and spinDownDashed toggle', () => {
    const bandData = createSyntheticBandData({ spinMode: 2, nBands: 4 });
    const dosData = createSyntheticDosData(2);

    const linked16x9 = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        aspectRatioPreset: '16:9',
        spinDownDashed: false,
      },
    );
    expect(linked16x9.viewBox).toEqual({ width: 960, height: 540 });
    expect(linked16x9.viewBox.width / linked16x9.viewBox.height).toBeCloseTo(16 / 9, 4);
    expect(linked16x9.bandPanel!.curves.every((c) => c.dashed === false)).toBe(true);
    expect(linked16x9.dosPanel!.series.every((s) => s.dashed === false)).toBe(true);

    const linked4x3 = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        aspectRatioPreset: '4:3',
      },
    );
    expect(linked4x3.viewBox).toEqual({ width: 880, height: 660 });
    expect(linked4x3.viewBox.width / linked4x3.viewBox.height).toBeCloseTo(4 / 3, 4);

    const linked1x1 = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        aspectRatioPreset: '1:1',
      },
    );
    expect(linked1x1.viewBox).toEqual({ width: 720, height: 720 });

    const single4x3 = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'band',
        aspectRatioPreset: '4:3',
      },
    );
    expect(single4x3.viewBox).toEqual({ width: 760, height: 570 });
    expect(single4x3.viewBox.width / single4x3.viewBox.height).toBeCloseTo(4 / 3, 4);

    const single1x1 = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'band',
        aspectRatioPreset: '1:1',
      },
    );
    expect(single1x1.viewBox).toEqual({ width: 640, height: 640 });
  });

  it('batches plain curves and quantized Colorline segments into significantly fewer compound SVG paths', () => {
    const bandData = createSyntheticBandData({ nBands: 8 });
    const projectedBand = createSyntheticProjectedBand(bandData);

    const plainLayout = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'band', energyWindow: [-10, 10], projectionStyle: 'plain' },
    );
    expect(plainLayout.bandPanel!.curves.length).toBe(8);
    // All 8 same-style Spin-Up plain curves collapse into 1 compound <path>
    expect(plainLayout.bandPanel!.batchedCurves.length).toBe(1);

    const colorlineLayout = computeElectronicPlotLayout(
      { bandData, projectedBand, dosData: null, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'band',
        energyWindow: [-10, 10],
        projectionStyle: 'colorline',
        channels: TEST_CHANNELS,
      },
    );
    const bp = colorlineLayout.bandPanel!;
    expect(bp.colorlineSegments.length).toBeGreaterThan(20);
    // Quantized Colorline batches collapse dozens of segments into only a handful of <path> nodes
    expect(bp.batchedColorlinePaths.length).toBeLessThan(bp.colorlineSegments.length / 4);

    // Standalone XML SVG uses batched <path> nodes instead of per-segment <line> nodes
    const svgXml = buildStandaloneSvgString(colorlineLayout);
    expect(svgXml).toContain('<path d="M ');
    expect(svgXml).not.toContain('stroke-linecap="round" /><line');
  });

  it('reuses Stage A smeared DOS cache cleanly across channel color changes', () => {
    const bandData = createSyntheticBandData({ nBands: 4 });
    const dosData = createSyntheticDosData(1);

    const cache = prepareElectronicPlotDataCache({
      bandData,
      dosData,
      eFermi: 2.0,
      dosSmearing: 0.08,
      channels: TEST_CHANNELS,
    });
    expect(cache.totalUpSmeared).not.toBeNull();
    expect(cache.pdosByKey.has('pb:p')).toBe(true);
    expect(cache.pdosByKey.has('br:p')).toBe(true);

    const layoutUncached = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        dosSmearing: 0.08,
        channels: TEST_CHANNELS,
      },
    );
    const layoutCached = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        dosSmearing: 0.08,
        channels: TEST_CHANNELS,
        dataCache: cache,
      },
    );

    expect(layoutCached.dosPanel!.series).toEqual(layoutUncached.dosPanel!.series);

    // Changing only color hexes keeps exact geometry while updating stroke/fill colors
    const recoloredChannels: readonly PlotProjectionChannel[] = [
      { ...TEST_CHANNELS[0]!, color: '#10B981' },
      { ...TEST_CHANNELS[1]!, color: '#F59E0B' },
    ];
    const layoutRecolored = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        dosSmearing: 0.08,
        channels: recoloredChannels,
        dataCache: cache,
      },
    );
    const pbSeries = layoutRecolored.dosPanel!.series.find((s) => s.label === 'Pb-p')!;
    expect(pbSeries.stroke).toBe('#10B981');
    expect(pbSeries.strokePath).toBe(
      layoutCached.dosPanel!.series.find((s) => s.label === 'Pb-p')!.strokePath,
    );

    // Bounds and autoDosMax helpers remain finite and consistent
    const bounds = computeElectronicDataBounds(bandData, dosData, 2.0);
    expect(bounds.energyBounds[0]).toBeLessThan(bounds.energyBounds[1]);
    const autoMax = computeAutoDosMax(dosData, 2.0, [-4, 4], 'both', 0.08, cache);
    expect(autoMax).toBeGreaterThan(0);
  });

  it('clamps dual-range slider bounds without thumb crossover', () => {
    // Normal valid range
    expect(clampDualRange(-4, 4, -10, 10, 0.5)).toEqual([-4, 4]);

    // Lower thumb dragged past upper thumb stops at upper - minGap
    expect(clampDualRange(5, 3, -10, 10, 0.5, 'min')).toEqual([2.5, 3]);

    // Upper thumb dragged below lower thumb stops at lower + minGap
    expect(clampDualRange(-2, -4, -10, 10, 0.5, 'max')).toEqual([-2, -1.5]);

    // Out-of-bounds values clamp cleanly within [boundMin, boundMax]
    expect(clampDualRange(-25, 30, -10, 10, 0.5)).toEqual([-10, 10]);
  });

  it('computes 2.8x vector magnifier viewBox and clamped mobile/desktop screen positions', () => {
    const vb = computeMagnifierViewBox(
      480,
      280,
      { width: 960, height: 560 },
      960,
      560,
      176,
      2.8,
    );
    // At 1:1 rendered scale with 2.8x zoom, 176px lens covers 176 / 2.8 = ~62.857 SVG units
    expect(vb.width).toBeCloseTo(176 / 2.8, 2);
    expect(vb.height).toBeCloseTo(176 / 2.8, 2);
    expect(vb.x + vb.width / 2).toBeCloseTo(480, 2);
    expect(vb.y + vb.height / 2).toBeCloseTo(280, 2);

    // Desktop position centered at pointer inside container
    const desktopPos = computeMagnifierScreenPosition(300, 250, 960, 560, 176, 0, 8);
    expect(desktopPos.left).toBeCloseTo(300 - 88, 1);
    expect(desktopPos.top).toBeCloseTo(250 - 88, 1);

    // Mobile position shifted 84px upward to avoid finger occlusion, clamped near top edge
    const mobileMid = computeMagnifierScreenPosition(200, 300, 390, 500, 156, -84, 8);
    expect(mobileMid.top).toBeCloseTo(300 - 84 - 78, 1);

    const mobileTopEdge = computeMagnifierScreenPosition(20, 40, 390, 500, 156, -84, 8);
    expect(mobileTopEdge.left).toBe(8);
    expect(mobileTopEdge.top).toBe(8);
  });

  it('computes mobile half-sheet upward translation and scale-to-fit transform', () => {
    // Collapsed sheet or desktop viewport -> identity transform
    const collapsed = computeMobilePlotStageTransform({
      isPortraitMobile: true,
      sheetInsetPx: 0,
      stageWidthPx: 374,
      stageHeightPx: 660,
      viewBox: { width: 960, height: 540 },
    });
    expect(collapsed.active).toBe(false);
    expect(collapsed.shiftY).toBe(0);
    expect(collapsed.scale).toBe(1);

    // Half-sheet open on portrait mobile (340px inset) -> shifts upward & scales down
    const half16x9 = computeMobilePlotStageTransform({
      isPortraitMobile: true,
      sheetInsetPx: 340,
      stageWidthPx: 374,
      stageHeightPx: 660,
      viewBox: { width: 960, height: 540 },
    });
    expect(half16x9.active).toBe(true);
    expect(half16x9.shiftY).toBe(-170);
    expect(half16x9.hudShiftY).toBe(-340);
    expect(half16x9.scale).toBeLessThan(1);
    expect(half16x9.scale).toBeGreaterThanOrEqual(0.52);

    // 1:1 square figure scales down further to fit inside the remaining upper preview window
    const half1x1 = computeMobilePlotStageTransform({
      isPortraitMobile: true,
      sheetInsetPx: 340,
      stageWidthPx: 374,
      stageHeightPx: 660,
      viewBox: { width: 720, height: 720 },
    });
    expect(half1x1.active).toBe(true);
    expect(half1x1.shiftY).toBe(-170);
    expect(half1x1.scale).toBeLessThan(half16x9.scale);
  });
});
