import { describe, expect, it } from 'vitest';
import {
  applyGaussianSmearing,
  buildStandaloneSvgString,
  clampDualRange,
  computeAutoDosMax,
  computeBandGap,
  computeElectronicDataBounds,
  computeElectronicPlotLayout,
  computeMagnifierScreenPosition,
  computeMagnifierViewBox,
  computeMobilePlotStageMetrics,
  computeMobilePlotStageTransform,
  computeSubscriptFontSize,
  createOrbitalBasis,
  estimateSvgTextWidth,
  evaluatePlotCrosshair,
  getBandValueIndex,
  getPartialDosIndex,
  getProjectedWeightIndex,
  parseAxisTitleSegments,
  prepareElectronicPlotDataCache,
  resolveEnergyAxisTitle,
  resolveEnergySliderTrack,
  resolvePlotDimensions,
  type BandStructureData,
  type DosData,
  type PlotProjectionChannel,
  type ProjectedBandData,
  type UnfoldedBandData,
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
    expect(pubLayout.colors.background).not.toBeNull();
    expect(pubSvg).toContain('<rect x="0" y="0" width="960" height="540"');
    expect(pubSvg).toContain('data-panel="band"');
    expect(pubSvg).toContain('data-panel="dos"');
    expect(pubSvg).toContain('data-panel="legend"');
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

  it('supports auto (with dynamic containerSize and 16:9 fallback), 16:9, and 4:3 aspectRatioPreset viewBox sizing and spinDownDashed toggle', () => {
    const bandData = createSyntheticBandData({ spinMode: 2, nBands: 4 });
    const dosData = createSyntheticDosData(2);

    // 1. Default 'auto' without containerSize falls back to 16:9 publication canvas
    const linkedAutoFallback = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        aspectRatioPreset: 'auto',
      },
    );
    expect(linkedAutoFallback.viewBox).toEqual({ width: 960, height: 540 });

    const singleAutoFallback = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'band',
        aspectRatioPreset: 'auto',
      },
    );
    expect(singleAutoFallback.viewBox).toEqual({ width: 880, height: 495 });

    // 2. 'auto' with mobile collapsed portrait containerSize (374x618) matches portrait aspect ratio
    const linkedAutoPortrait = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        aspectRatioPreset: 'auto',
        containerSize: { width: 374, height: 618 },
      },
    );
    expect(linkedAutoPortrait.viewBox.width).toBeGreaterThanOrEqual(580);
    expect(linkedAutoPortrait.viewBox.height).toBeGreaterThan(linkedAutoPortrait.viewBox.width);
    expect(
      linkedAutoPortrait.viewBox.width / linkedAutoPortrait.viewBox.height,
    ).toBeCloseTo(374 / 618, 2);

    // 3. 'auto' with mobile half-sheet containerSize (374x368) matches near-square upper window
    const linkedAutoHalfSheet = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        aspectRatioPreset: 'auto',
        containerSize: { width: 374, height: 368 },
      },
    );
    expect(
      linkedAutoHalfSheet.viewBox.width / linkedAutoHalfSheet.viewBox.height,
    ).toBeCloseTo(374 / 368, 2);

    // 4. 'auto' clamps extreme tall/wide container aspect ratios safely within [0.45, 2.6]
    const extremeTall = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'band',
        aspectRatioPreset: 'auto',
        containerSize: { width: 200, height: 1000 },
      },
    );
    expect(extremeTall.viewBox.width).toBeGreaterThanOrEqual(500);
    expect(extremeTall.viewBox.width / extremeTall.viewBox.height).toBeGreaterThanOrEqual(0.44);

    // 5. Fixed 16:9 and 4:3 presets ignore containerSize
    const linked16x9 = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        aspectRatioPreset: '16:9',
        containerSize: { width: 374, height: 618 },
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
        containerSize: { width: 374, height: 618 },
      },
    );
    expect(linked4x3.viewBox).toEqual({ width: 880, height: 660 });
    expect(linked4x3.viewBox.width / linked4x3.viewBox.height).toBeCloseTo(4 / 3, 4);

    const single4x3 = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'band',
        aspectRatioPreset: '4:3',
      },
    );
    expect(single4x3.viewBox).toEqual({ width: 760, height: 570 });
    expect(single4x3.viewBox.width / single4x3.viewBox.height).toBeCloseTo(4 / 3, 4);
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

    // Bounds and autoDosMax helpers match exact headroom invariant and cached/uncached parity
    const bounds = computeElectronicDataBounds(bandData, dosData, 2.0);
    expect(bounds.energyBounds[0]).toBeLessThan(bounds.energyBounds[1]);
    const autoMax = computeAutoDosMax(dosData, 2.0, [-4, 4], 'both', 0.08, cache);
    const autoMaxUncached = computeAutoDosMax(dosData, 2.0, [-4, 4], 'both', 0.08);
    expect(autoMax).toBeCloseTo(autoMaxUncached, 10);
    let maxSmearedInWindow = 0;
    for (let i = 0; i < dosData.energies.length; i++) {
      const eRel = dosData.energies[i]! - 2.0;
      if (eRel >= -4 && eRel <= 4) {
        const val = cache.totalUpSmeared![i] ?? 0;
        if (val > maxSmearedInWindow) maxSmearedInWindow = val;
      }
    }
    expect(autoMax).toBeGreaterThanOrEqual(maxSmearedInWindow * 1.12 - 1e-6);
    expect(autoMax).toBeLessThanOrEqual(maxSmearedInWindow * 2.5);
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

  it('computes 2.5x vector magnifier viewBox and clamped mobile/desktop screen positions with top-edge lateral dodge', () => {
    const vb = computeMagnifierViewBox(
      480,
      280,
      { width: 960, height: 560 },
      960,
      560,
      176,
    );
    // At 1:1 rendered scale with default 2.5x zoom, 176px lens covers 176 / 2.5 = 70.4 SVG units
    expect(vb.width).toBeCloseTo(176 / 2.5, 2);
    expect(vb.height).toBeCloseTo(176 / 2.5, 2);
    expect(vb.x + vb.width / 2).toBeCloseTo(480, 2);
    expect(vb.y + vb.height / 2).toBeCloseTo(280, 2);

    // Desktop position centered at pointer inside viewport
    const desktopPos = computeMagnifierScreenPosition(300, 250, 960, 560, 176, 0, 8, false);
    expect(desktopPos.left).toBeCloseTo(300 - 88, 1);
    expect(desktopPos.top).toBeCloseTo(250 - 88, 1);

    // Mobile mid-screen position placed directly above finger (radius 78 + 26px clearance = 104px)
    const mobileMid = computeMagnifierScreenPosition(200, 300, 390, 844, 156, -104, 8, true);
    expect(mobileMid.left).toBeCloseTo(200 - 78, 1);
    expect(mobileMid.top).toBeCloseTo(300 - 104 - 78, 1);

    // Mobile top-left edge: top space insufficient -> dodges to right of finger (fingerX < vw / 2)
    // and aligns vertically with finger clamped to edgeMargin (8px)
    const mobileTopLeft = computeMagnifierScreenPosition(60, 80, 390, 844, 156, -104, 8, true);
    expect(mobileTopLeft.left).toBeCloseTo(60 + 78 + 34 - 78, 1);
    expect(mobileTopLeft.top).toBe(8);
    const topLeftCenterX = mobileTopLeft.left + 78;
    const topLeftCenterY = mobileTopLeft.top + 78;
    expect(Math.hypot(topLeftCenterX - 60, topLeftCenterY - 80)).toBeGreaterThan(78 + 24);

    // Mobile top-right edge: top space insufficient -> dodges to left of finger (fingerX >= vw / 2)
    const mobileTopRight = computeMagnifierScreenPosition(320, 40, 390, 844, 156, -104, 8, true);
    expect(mobileTopRight.left).toBeCloseTo(320 - 78 - 34 - 78, 1);
    expect(mobileTopRight.top).toBe(8);
    const topRightCenterX = mobileTopRight.left + 78;
    const topRightCenterY = mobileTopRight.top + 78;
    expect(Math.hypot(topRightCenterX - 320, topRightCenterY - 40)).toBeGreaterThan(78 + 24);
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

  it('assigns distinct default stroke line styles per PDOS orbital shell (tot/s solid, p dashed, d dotted, f dash-dot) across Spin-Up, Spin-Down, Legend, and SVG export', () => {
    const baseDos = createSyntheticDosData(2);
    const orbitalLabelsWithF = ['s', 'p', 'd', 'f'];
    const dosData: DosData = {
      ...baseDos,
      orbitalLabels: orbitalLabelsWithF,
      orbitalBasis: createOrbitalBasis(orbitalLabelsWithF),
      partialUp: new Float32Array(
        baseDos.speciesNames.length * orbitalLabelsWithF.length * baseDos.nGrid,
      ).fill(0.4),
      partialDown: new Float32Array(
        baseDos.speciesNames.length * orbitalLabelsWithF.length * baseDos.nGrid,
      ).fill(0.35),
    };
    const orbitalChannels: readonly PlotProjectionChannel[] = [
      { id: 'Pb:tot', species: 'Pb', orbital: 'tot', label: 'Pb', color: '#2563EB', enabled: true },
      { id: 'Pb:s', species: 'Pb', orbital: 's', label: 'Pb-s', color: '#059669', enabled: true },
      { id: 'Pb:p', species: 'Pb', orbital: 'p', label: 'Pb-p', color: '#DC2626', enabled: true },
      { id: 'Br:d', species: 'Br', orbital: 'd', label: 'Br-d', color: '#D97706', enabled: true },
      { id: 'Pb:f', species: 'Pb', orbital: 'f', label: 'Pb-f', color: '#7C3AED', enabled: true },
    ];

    const layout = computeElectronicPlotLayout(
      { bandData: null, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'dos',
        channels: orbitalChannels,
        dosFillOpacity: 0.22,
      },
    );

    const series = layout.dosPanel!.series;
    const totalUp = series.find((s) => s.id === 'dos-total-up')!;
    const pbTotUp = series.find((s) => s.id === 'pdos-Pb:tot-up')!;
    const pbSUp = series.find((s) => s.id === 'pdos-Pb:s-up')!;
    const pbPUp = series.find((s) => s.id === 'pdos-Pb:p-up')!;
    const pbPDown = series.find((s) => s.id === 'pdos-Pb:p-down')!;
    const brDUp = series.find((s) => s.id === 'pdos-Br:d-up')!;
    const brDDown = series.find((s) => s.id === 'pdos-Br:d-down')!;

    const assertValidDashPattern = (value: string | undefined, minTokens: number) => {
      expect(typeof value).toBe('string');
      const tokens = value!.trim().split(/\s+/);
      expect(tokens.length).toBeGreaterThanOrEqual(minTokens);
      for (const token of tokens) {
        const parsed = Number(token);
        expect(Number.isFinite(parsed)).toBe(true);
        expect(parsed).toBeGreaterThan(0);
      }
      return value!;
    };

    expect(totalUp.lineStyle).toBe('solid');
    expect(totalUp.strokeDasharray).toBeUndefined();

    expect(pbTotUp.lineStyle).toBe('solid');
    expect(pbTotUp.strokeDasharray).toBeUndefined();
    expect(pbSUp.lineStyle).toBe('solid');
    expect(pbSUp.strokeDasharray).toBeUndefined();

    expect(pbPUp.lineStyle).toBe('dashed');
    const dashedPattern = assertValidDashPattern(pbPUp.strokeDasharray, 2);
    // Spin-Down PDOS in ISPIN=2 mirrored mode preserves its orbital line style
    expect(pbPDown.lineStyle).toBe('dashed');
    expect(pbPDown.strokeDasharray).toBe(dashedPattern);

    expect(brDUp.lineStyle).toBe('dotted');
    const dottedPattern = assertValidDashPattern(brDUp.strokeDasharray, 2);
    expect(brDDown.lineStyle).toBe('dotted');
    expect(brDDown.strokeDasharray).toBe(dottedPattern);

    // Legend items preview the orbital line style + subtle fill backing
    const legPbS = layout.legend.items.find((i) => i.id === 'ch-Pb:s')!;
    const legPbP = layout.legend.items.find((i) => i.id === 'ch-Pb:p')!;
    const legBrD = layout.legend.items.find((i) => i.id === 'ch-Br:d')!;
    const legPbF = layout.legend.items.find((i) => i.id === 'ch-Pb:f')!;

    expect(legPbS.kind).toBe('line');
    expect(legPbS.lineStyle).toBe('solid');
    expect(legPbS.strokeDasharray).toBeUndefined();
    expect(legPbS.showFillBacking).toBe(true);

    expect(legPbP.lineStyle).toBe('dashed');
    expect(legPbP.strokeDasharray).toBe(dashedPattern);
    expect(legBrD.lineStyle).toBe('dotted');
    expect(legBrD.strokeDasharray).toBe(dottedPattern);
    expect(legPbF.lineStyle).toBe('dash-dot');
    const dashDotPattern = assertValidDashPattern(legPbF.strokeDasharray, 4);

    // Non-solid line styles must remain mutually distinguishable
    expect(new Set([dashedPattern, dottedPattern, dashDotPattern]).size).toBe(3);

    const svgXml = buildStandaloneSvgString(layout);
    expect(svgXml).toContain(`stroke-dasharray="${dashedPattern}"`);
    expect(svgXml).toContain(`stroke-dasharray="${dottedPattern}"`);
    expect(svgXml).toContain(`stroke-dasharray="${dashDotPattern}"`);
  });

  it('cycles VBM/CBM annotation markers across degenerate pairs via activeGapPairIndex', () => {
    const bandData = createSyntheticBandData({ nBands: 2 });
    // Make k=2 and k=6 both degenerate VBM (-1.0 eV rel) and CBM (+1.2 eV rel)
    const eFermi = 2.0;
    for (let k = 0; k < bandData.nKpoints; k++) {
      const isValley = k === 2 || k === 6;
      bandData.energiesUp[getBandValueIndex(k, 0, 2)] = eFermi + (isValley ? -1.0 : -1.5);
      bandData.energiesUp[getBandValueIndex(k, 1, 2)] = eFermi + (isValley ? 1.2 : 1.8);
    }

    const bandGap = computeBandGap(bandData, eFermi);
    expect(bandGap.overall.degeneratePairs.length).toBe(4); // 2 direct + 2 indirect

    const layoutPair0 = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap, eFermi },
      { layoutMode: 'band', showGapMarkers: true, activeGapPairIndex: 0 },
    );
    const layoutPair1 = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap, eFermi },
      { layoutMode: 'band', showGapMarkers: true, activeGapPairIndex: 1 },
    );
    const layoutPair2 = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap, eFermi },
      { layoutMode: 'band', showGapMarkers: true, activeGapPairIndex: 2 },
    );

    const ann0 = layoutPair0.bandPanel!.gapAnnotation!;
    const ann1 = layoutPair1.bandPanel!.gapAnnotation!;
    const ann2 = layoutPair2.bandPanel!.gapAnnotation!;

    expect(ann0.activePairIndex).toBe(0);
    expect(ann0.totalPairs).toBe(4);
    expect(ann0.isDirect).toBe(true);
    expect(ann0.vbm.x).toBeCloseTo(ann0.cbm.x, 4);

    expect(ann1.activePairIndex).toBe(1);
    expect(ann1.isDirect).toBe(true);
    expect(ann1.vbm.x).toBeGreaterThan(ann0.vbm.x);

    expect(ann2.activePairIndex).toBe(2);
    expect(ann2.isDirect).toBe(false);
    expect(ann2.vbm.x).not.toBeCloseTo(ann2.cbm.x, 2);
  });

  it('implements skipBandGap broken energy axis with proportional >=25% share, dual clipRects, double-slash breakMarks, and accurate crosshair inverse mapping', () => {
    const bandData = createSyntheticBandData({ nBands: 4 });
    const dosData = createSyntheticDosData(1);
    const bandGap = computeBandGap(bandData, 2.0); // VBM = -1.0 eV rel, CBM = +1.2 eV rel (Eg = 2.2 eV)

    // Asymmetric energy window [-2.0, 6.0]:
    // Valence span ~ 1.18 eV, Conduction span ~ 4.98 eV -> proportional share clamps valence to minimum 25% (conduction 75%)
    const brokenLayout = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap, eFermi: 2.0 },
      {
        layoutMode: 'linked',
        energyWindow: [-2.0, 6.0],
        skipBandGap: true,
        showGapMarkers: true,
      },
    );

    expect(brokenLayout.axisBreak.enabled).toBe(true);
    expect(brokenLayout.axisBreak.statusReason).toBe('active');
    expect(brokenLayout.axisBreak.conductionShare).toBeCloseTo(0.75, 4);
    expect(brokenLayout.axisBreak.breakGapPx).toBe(18);
    expect(
      brokenLayout.axisBreak.breakCoordEnd - brokenLayout.axisBreak.breakCoordStart,
    ).toBeCloseTo(18, 4);

    // Both Band and linked vertical DOS have 2 clipRects and 2 border breakMarks (left + right)
    expect(brokenLayout.bandPanel!.clipRects.length).toBe(2);
    expect(brokenLayout.bandPanel!.breakMarks.length).toBe(2);
    expect(brokenLayout.dosPanel!.clipRects.length).toBe(2);
    expect(brokenLayout.dosPanel!.breakMarks.length).toBe(2);

    // Fermi level E_F = 0 lies inside the skipped gap [-0.82, +1.02] -> suppressed
    expect(brokenLayout.bandPanel!.fermiY).toBeNull();
    expect(brokenLayout.dosPanel!.fermiLineCoord).toBeNull();

    // Ticks never appear inside the skipped energy gap
    for (const tick of brokenLayout.bandPanel!.yTicks) {
      const inSkippedGap =
        tick.value > brokenLayout.axisBreak.lowCutEv &&
        tick.value < brokenLayout.axisBreak.highCutEv;
      expect(inSkippedGap).toBe(false);
    }

    // Crosshair inside the break gap returns null; crosshair in conduction/valence inverts accurately
    const bp = brokenLayout.bandPanel!;
    const midX = bp.frame.x + bp.frame.width * 0.5;
    const midGapY =
      (brokenLayout.axisBreak.breakCoordStart + brokenLayout.axisBreak.breakCoordEnd) * 0.5;
    expect(
      evaluatePlotCrosshair(midX, midGapY, brokenLayout, {
        bandData,
        projectedBand: null,
        dosData,
        channels: [],
      }),
    ).toBeNull();

    const conductionY =
      bp.frame.y + (brokenLayout.axisBreak.breakCoordStart - bp.frame.y) * 0.5;
    const hitCond = evaluatePlotCrosshair(midX, conductionY, brokenLayout, {
      bandData,
      projectedBand: null,
      dosData,
      channels: [],
    });
    expect(hitCond).not.toBeNull();
    expect(hitCond!.kind).toBe('band');

    // Standalone SVG serializes both clipRects and axis-break double slashes
    const brokenSvg = buildStandaloneSvgString(brokenLayout);
    expect(brokenSvg).toContain('data-panel="band-axis-break"');
    expect(brokenSvg).toContain('data-panel="dos-axis-break"');

    // Out-of-window energy range falls back gracefully to linear axis
    const outOfWindowLayout = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData, bandGap, eFermi: 2.0 },
      {
        layoutMode: 'band',
        energyWindow: [1.5, 5.0],
        skipBandGap: true,
      },
    );
    expect(outOfWindowLayout.axisBreak.enabled).toBe(false);
    expect(outOfWindowLayout.axisBreak.statusReason).toBe('out-of-window');
    expect(outOfWindowLayout.bandPanel!.clipRects.length).toBe(1);
  });

  it('keeps bottom occupancy monotonic and preserves scale=1 across continuous collapsed <-> half mobile sheet motion in Auto mode', () => {
    const hostW = 390;
    const hostH = 684;
    const innerTop = 8;
    const innerW = 374;
    const innerH = 668; // Constant p-2 wrapper (zero padding change on settle)

    const insets = [0, 14, 28, 42, 56, 72, 120, 180, 240, 292];
    let prevOccupancy = -1;
    let prevAvailH = Number.POSITIVE_INFINITY;

    for (const inset of insets) {
      const preMetrics = computeMobilePlotStageMetrics({
        isPortraitMobile: true,
        aspectRatioPreset: 'auto',
        extraSheetInsetPx: inset,
        isHudHiddenForSheet: false,
        hostWidthPx: hostW,
        hostHeightPx: hostH,
        innerTopOffsetPx: innerTop,
        innerWidthPx: innerW,
        innerHeightPx: innerH,
        viewBox: { width: 580, height: 974 },
      });

      expect(preMetrics.bottomOccupancyPx).toBeGreaterThan(prevOccupancy);
      expect(preMetrics.availableHeightPx).toBeLessThan(prevAvailH);
      if (inset > 0) {
        // Pre-commit drag frame holds pre-drag viewBox and scales smoothly < 1 on the GPU
        expect(preMetrics.scale).toBeLessThan(1);
      }
      prevOccupancy = preMetrics.bottomOccupancyPx;
      prevAvailH = preMetrics.availableHeightPx;

      // Synced viewBox matching (availableWidthPx, availableHeightPx) on settle yields exact scale=1
      const syncedViewBox = resolvePlotDimensions('linked', 'auto', {
        width: preMetrics.availableWidthPx,
        height: preMetrics.availableHeightPx,
      });
      const syncedMetrics = computeMobilePlotStageMetrics({
        isPortraitMobile: true,
        aspectRatioPreset: 'auto',
        extraSheetInsetPx: inset,
        isHudHiddenForSheet: inset >= 292,
        hostWidthPx: hostW,
        hostHeightPx: hostH,
        innerTopOffsetPx: innerTop,
        innerWidthPx: innerW,
        innerHeightPx: innerH,
        viewBox: syncedViewBox,
      });

      expect(syncedMetrics.scale).toBe(1);
      expect(syncedMetrics.availableWidthPx).toBe(374);
      if (inset === 0) {
        expect(syncedMetrics.active).toBe(true);
        expect(syncedMetrics.plotTransformCss).toBe('translate3d(0px, -24px, 0) scale(1)');
        expect(syncedMetrics.hudClearancePx).toBe(48);
        expect(syncedMetrics.bottomOccupancyPx).toBe(48);
        expect(syncedMetrics.availableHeightPx).toBe(620);
        expect(syncedMetrics.hudOpacity).toBe(1);
        expect(syncedMetrics.hudHidden).toBe(false);
        expect(syncedMetrics.shiftYPx).toBe(-24);
      } else if (inset >= 72) {
        expect(syncedMetrics.active).toBe(true);
        expect(syncedMetrics.hudClearancePx).toBe(0);
        expect(syncedMetrics.hudOpacity).toBe(0);
        expect(syncedMetrics.hudHidden).toBe(true);
      }
    }

    // Downward drag (half -> collapsed) while holding shorter half-state viewBox keeps scale <= 1 and centers vertically
    const halfSettledViewBox = resolvePlotDimensions('linked', 'auto', {
      width: 374,
      height: 376,
    });
    const downwardDragFrame = computeMobilePlotStageMetrics({
      isPortraitMobile: true,
      aspectRatioPreset: 'auto',
      extraSheetInsetPx: 40,
      isHudHiddenForSheet: false,
      hostWidthPx: hostW,
      hostHeightPx: hostH,
      innerTopOffsetPx: innerTop,
      innerWidthPx: innerW,
      innerHeightPx: innerH,
      viewBox: halfSettledViewBox,
    });
    expect(downwardDragFrame.scale).toBe(1);
    expect(downwardDragFrame.shiftYPx).toBeLessThan(0);

    // Fixed 16:9 mode contain-scales smoothly when sheet opens without changing viewBox
    const fixedHalf = computeMobilePlotStageMetrics({
      isPortraitMobile: true,
      aspectRatioPreset: '16:9',
      extraSheetInsetPx: 292,
      isHudHiddenForSheet: true,
      hostWidthPx: hostW,
      hostHeightPx: hostH,
      innerTopOffsetPx: innerTop,
      innerWidthPx: innerW,
      innerHeightPx: innerH,
      viewBox: { width: 960, height: 540 },
    });
    expect(fixedHalf.scale).toBe(1); // 374 * 9/16 = 210.4px <= 376px available

    const fixedNarrowTallHalf = computeMobilePlotStageMetrics({
      isPortraitMobile: true,
      aspectRatioPreset: '4:3',
      extraSheetInsetPx: 292,
      isHudHiddenForSheet: true,
      hostWidthPx: hostW,
      hostHeightPx: 480,
      innerTopOffsetPx: innerTop,
      innerWidthPx: innerW,
      innerHeightPx: 464,
      viewBox: { width: 880, height: 660 },
    });
    // availH = 480 - 16 - 292 = 172; naturalH = 374 * 3/4 = 280.5 -> contain scales down cleanly
    expect(fixedNarrowTallHalf.scale).toBeLessThan(1);
    expect(fixedNarrowTallHalf.scale).toBeGreaterThan(0.5);
  });

  it('isolates tall portrait desktop viewports (1080x1920) and collapsed mobile sheets from mobile sheet reframing across Auto, 16:9, and 4:3', () => {
    const presets = ['auto', '16:9', '4:3'] as const;

    for (const preset of presets) {
      // 1. Tall portrait desktop monitor (1080x1920, width >= 768px so isPortraitMobile is false even though height > width)
      const desktopViewBox = resolvePlotDimensions('linked', preset, {
        width: 1048,
        height: 1862,
      });
      const tallDesktopMetrics = computeMobilePlotStageMetrics({
        isPortraitMobile: false,
        aspectRatioPreset: preset,
        extraSheetInsetPx: 292, // Even if a stale inset were passed, desktop pipeline must ignore it
        isHudHiddenForSheet: true,
        hostWidthPx: 1080,
        hostHeightPx: 1920,
        innerTopOffsetPx: 16,
        innerWidthPx: 1048,
        innerHeightPx: 1862,
        viewBox: desktopViewBox,
      });

      expect(tallDesktopMetrics.active).toBe(false);
      expect(tallDesktopMetrics.plotTransformCss).toBe('none');
      expect(tallDesktopMetrics.scale).toBe(1);
      expect(tallDesktopMetrics.shiftYPx).toBe(0);
      expect(tallDesktopMetrics.hudHidden).toBe(false);
      expect(tallDesktopMetrics.hudOpacity).toBe(1);
      expect(tallDesktopMetrics.availableWidthPx).toBe(1048);
      expect(tallDesktopMetrics.availableHeightPx).toBe(1862);

      // Verify computeElectronicPlotLayout produces valid viewBox dimensions for tall portrait desktop
      const bandData = createSyntheticBandData({ spinMode: 1 });
      const dosData = createSyntheticDosData(1);
      const layout = computeElectronicPlotLayout(
        {
          bandData,
          projectedBand: null,
          dosData,
          bandGap: null,
          eFermi: 2.0,
        },
        {
          layoutMode: 'linked',
          aspectRatioPreset: preset,
          containerSize: {
            width: tallDesktopMetrics.availableWidthPx,
            height: tallDesktopMetrics.availableHeightPx,
          },
        },
      );
      expect(layout.viewBox.width).toBe(desktopViewBox.width);
      expect(layout.viewBox.height).toBe(desktopViewBox.height);
      if (preset === 'auto') {
        // 1048 / 1862 = 0.5628 within [0.45, 2.6] -> max bound 1120 height
        expect(layout.viewBox.height).toBe(1120);
        expect(layout.viewBox.width).toBe(Math.round(1120 * (1048 / 1862)));
      } else if (preset === '16:9') {
        expect(layout.viewBox).toEqual({ width: 960, height: 540 });
      } else {
        expect(layout.viewBox).toEqual({ width: 880, height: 660 });
      }

      // 2. Portrait mobile in collapsed resting state (extraSheetInsetPx = 0, isHudHiddenForSheet = false)
      // Retains 48px HUD clearance above the floating absolute PlotCrosshairHud so x-axis labels are never occluded
      const mobileCollapsedViewBox = resolvePlotDimensions('linked', preset, {
        width: 374,
        height: 620,
      });
      const mobileCollapsedMetrics = computeMobilePlotStageMetrics({
        isPortraitMobile: true,
        aspectRatioPreset: preset,
        extraSheetInsetPx: 0,
        isHudHiddenForSheet: false,
        hostWidthPx: 390,
        hostHeightPx: 684,
        innerTopOffsetPx: 8,
        innerWidthPx: 374,
        innerHeightPx: 668,
        viewBox: mobileCollapsedViewBox,
      });

      expect(mobileCollapsedMetrics.active).toBe(true);
      expect(mobileCollapsedMetrics.hudClearancePx).toBe(48);
      expect(mobileCollapsedMetrics.bottomOccupancyPx).toBe(48);
      expect(mobileCollapsedMetrics.plotTransformCss).toBe(
        'translate3d(0px, -24px, 0) scale(1)',
      );
      expect(mobileCollapsedMetrics.scale).toBe(1);
      expect(mobileCollapsedMetrics.shiftYPx).toBe(-24);
      expect(mobileCollapsedMetrics.hudHidden).toBe(false);
      expect(mobileCollapsedMetrics.hudOpacity).toBe(1);
      expect(mobileCollapsedMetrics.availableWidthPx).toBe(374);
      expect(mobileCollapsedMetrics.availableHeightPx).toBe(620);

      // 3. Portrait mobile in expanded half-sheet state (extraSheetInsetPx = 292, isHudHiddenForSheet = true)
      const mobileExpandedMetrics = computeMobilePlotStageMetrics({
        isPortraitMobile: true,
        aspectRatioPreset: preset,
        extraSheetInsetPx: 292,
        isHudHiddenForSheet: true,
        hostWidthPx: 390,
        hostHeightPx: 684,
        innerTopOffsetPx: 8,
        innerWidthPx: 374,
        innerHeightPx: 668,
        viewBox: mobileCollapsedViewBox,
      });

      expect(mobileExpandedMetrics.active).toBe(true);
      expect(mobileExpandedMetrics.plotTransformCss).not.toBe('none');
      expect(mobileExpandedMetrics.shiftYPx).toBeLessThan(0);
      expect(mobileExpandedMetrics.hudHidden).toBe(true);
      expect(mobileExpandedMetrics.hudOpacity).toBe(0);
      expect(mobileExpandedMetrics.availableHeightPx).toBe(376);
    }
  });

  it('resolves symmetric ±8 eV fine energy slider track, auto-expands on out-of-range windows, and clamps narrow or one-sided datasets', () => {
    // 1. Typical wide VASP dataset with default [-4, +4] eV window -> symmetric [-8, +8] eV track
    const wideFine = resolveEnergySliderTrack([-22.5, 16], [-4, 4], 'fine');
    expect(wideFine.mode).toBe('fine');
    expect(wideFine.trackBounds).toEqual([-8, 8]);
    expect(wideFine.fineBounds).toEqual([-8, 8]);
    expect(wideFine.fineHalfSpan).toBe(8);
    expect(wideFine.canUseFine).toBe(true);
    expect(wideFine.canExpandFull).toBe(true);
    expect(wideFine.isAutoExpanded).toBe(false);
    // Default [-4, +4] sits centered at 25% to 75% along [-8, +8]
    const span = wideFine.trackBounds[1] - wideFine.trackBounds[0];
    expect((-4 - wideFine.trackBounds[0]) / span).toBeCloseTo(0.25, 6);
    expect((4 - wideFine.trackBounds[0]) / span).toBeCloseTo(0.75, 6);

    // 2. Narrower asymmetric dataset [-6, 5.5] -> clamped symmetrically to [-5.5, 5.5]
    const narrowAsym = resolveEnergySliderTrack([-6, 5.5], [-4, 4], 'fine');
    expect(narrowAsym.mode).toBe('fine');
    expect(narrowAsym.trackBounds).toEqual([-5.5, 5.5]);
    expect(narrowAsym.fineHalfSpan).toBe(5.5);
    expect(narrowAsym.canUseFine).toBe(true);
    expect(narrowAsym.canExpandFull).toBe(true);
    expect(narrowAsym.isAutoExpanded).toBe(false);

    // 3. Already symmetric narrow dataset [-5, 5] -> fine equals full, toggle not needed
    const narrowSym = resolveEnergySliderTrack([-5, 5], [-4, 4], 'fine');
    expect(narrowSym.mode).toBe('fine');
    expect(narrowSym.trackBounds).toEqual([-5, 5]);
    expect(narrowSym.canUseFine).toBe(true);
    expect(narrowSym.canExpandFull).toBe(false);

    // 4. Out-of-range active/locked window [-12, 4] auto-expands to full dataset bounds
    const autoExpanded = resolveEnergySliderTrack([-22.5, 16], [-12, 4], 'fine');
    expect(autoExpanded.mode).toBe('full');
    expect(autoExpanded.trackBounds).toEqual([-22.5, 16]);
    expect(autoExpanded.isAutoExpanded).toBe(true);
    expect(autoExpanded.canUseFine).toBe(true);
    expect(autoExpanded.canExpandFull).toBe(true);

    // 5. Explicit full mode keeps full bounds even when window is inside [-8, 8]
    const manualFull = resolveEnergySliderTrack([-22.5, 16], [-4, 4], 'full');
    expect(manualFull.mode).toBe('full');
    expect(manualFull.trackBounds).toEqual([-22.5, 16]);
    expect(manualFull.isAutoExpanded).toBe(false);

    // 6. One-sided dataset [1, 10] does not cross 0 eV -> falls back to full bounds
    const oneSided = resolveEnergySliderTrack([1, 10], [2, 8], 'fine');
    expect(oneSided.mode).toBe('full');
    expect(oneSided.canUseFine).toBe(false);
    expect(oneSided.canExpandFull).toBe(false);
    expect(oneSided.fineBounds).toBeNull();
    expect(oneSided.trackBounds).toEqual([1, 10]);
  });
});

describe('Phase 1 Task 1: Energy axis auto-linkage, subscripts, and dynamic margins', () => {
  it('resolves energy axis title priority: override > fermiSource vbm > fallback > E - E_F (eV)', () => {
    const bandData = createSyntheticBandData();

    // Auto VBM mode
    const vbmLayout = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0, fermiSource: 'vbm' },
      { layoutMode: 'band' },
    );
    expect(vbmLayout.bandPanel?.energyAxisTitle).toBe('E - E_VBM (eV)');

    // Non-VBM Fermi sources fall back to E_F
    for (const src of ['local-doscar', 'sibling-outcar', 'manual', null] as const) {
      const efLayout = computeElectronicPlotLayout(
        { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0, fermiSource: src },
        { layoutMode: 'band' },
      );
      expect(efLayout.bandPanel?.energyAxisTitle).toBe('E - E_F (eV)');
    }

    // Custom override takes highest priority even when fermiSource === 'vbm'
    const overrideLayout = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0, fermiSource: 'vbm' },
      { layoutMode: 'band', energyAxisTitleOverride: '  Binding Energy (eV)  ' },
    );
    expect(overrideLayout.bandPanel?.energyAxisTitle).toBe('Binding Energy (eV)');

    // Blank override falls back cleanly to automatic VBM title
    const blankOverrideLayout = computeElectronicPlotLayout(
      { bandData, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0, fermiSource: 'vbm' },
      { layoutMode: 'band', energyAxisTitleOverride: '   ' },
    );
    expect(blankOverrideLayout.bandPanel?.energyAxisTitle).toBe('E - E_VBM (eV)');

    // Direct helper check for labels fallback when neither override nor vbm applies
    expect(
      resolveEnergyAxisTitle({
        override: '',
        fermiSource: 'local-doscar',
        fallbackLabel: 'Custom Fallback (eV)',
      }),
    ).toBe('Custom Fallback (eV)');
  });

  it('parses inline subscripts and serializes SVG <tspan> with baseline reset and font-size >= 13', () => {
    expect(parseAxisTitleSegments('E - E_F (eV)')).toEqual([
      { text: 'E - E', subscript: false },
      { text: 'F', subscript: true },
      { text: ' (eV)', subscript: false },
    ]);
    expect(parseAxisTitleSegments('E - E_VBM (eV)')).toEqual([
      { text: 'E - E', subscript: false },
      { text: 'VBM', subscript: true },
      { text: ' (eV)', subscript: false },
    ]);
    expect(parseAxisTitleSegments('E - E_{VBM} (eV)')).toEqual([
      { text: 'E - E', subscript: false },
      { text: 'VBM', subscript: true },
      { text: ' (eV)', subscript: false },
    ]);
    expect(parseAxisTitleSegments('DOS (states/eV)')).toEqual([
      { text: 'DOS (states/eV)', subscript: false },
    ]);

    // Subscript font size strictly clamped >= 13 even for tiny base sizes
    expect(computeSubscriptFontSize(10)).toBe(13);
    expect(computeSubscriptFontSize(14)).toBe(13);
    expect(computeSubscriptFontSize(18)).toBe(15);

    const bandData = createSyntheticBandData();
    const dosData = createSyntheticDosData();

    for (const fontScale of [0.5, 1.0, 1.3]) {
      const layout = computeElectronicPlotLayout(
        { bandData, projectedBand: null, dosData, bandGap: null, eFermi: 2.0, fermiSource: 'vbm' },
        { layoutMode: 'linked', fontScale },
      );
      const svg = buildStandaloneSvgString(layout);
      expect(svg).toContain('<tspan font-size="');
      expect(svg).toContain('>VBM</tspan><tspan dy="-');

      // Every rendered SVG <text> and <tspan> font-size must be >= 13
      const fontMatches = Array.from(svg.matchAll(/font-size="([0-9.]+)"/g));
      expect(fontMatches.length).toBeGreaterThan(0);
      for (const m of fontMatches) {
        expect(Number(m[1])).toBeGreaterThanOrEqual(13);
      }
    }
  });

  it('prevents axis title / tick collisions and edge clipping at fontScale 1.0 and 1.3 with long ticks (-12.5, 200, K|U)', () => {
    const baseBand = createSyntheticBandData();
    const bandWithLongLastTick: BandStructureData = {
      ...baseBand,
      ticks: [
        { kDist: baseBand.kDistances[0]!, label: 'Γ', isDiscontinuity: false },
        { kDist: baseBand.kDistances[5]!, label: 'X|W', isDiscontinuity: true },
        { kDist: baseBand.kDistances[9]!, label: 'K|U', isDiscontinuity: false },
      ],
    };
    const dosData = createSyntheticDosData();

    for (const fontScale of [1.0, 1.3]) {
      // 1. Linked Band + DOS with [-12.5, 12.5] Y ticks and 200 DOS X ticks
      const linked = computeElectronicPlotLayout(
        { bandData: bandWithLongLastTick, projectedBand: null, dosData, bandGap: null, eFermi: 2.0, fermiSource: 'vbm' },
        { layoutMode: 'linked', energyWindow: [-12.5, 12.5], dosMax: 200, fontScale },
      );
      const bp = linked.bandPanel!;
      const dp = linked.dosPanel!;
      const { fonts } = linked;

      const yTitleLeftEdge = bp.energyTitleX - Math.ceil(fonts.axisTitle * 0.75);
      const yTitleRightEdge = bp.energyTitleX + Math.ceil(fonts.axisTitle * 0.62);
      expect(yTitleLeftEdge).toBeGreaterThanOrEqual(14);

      const longestYTickW = bp.yTicks
        .filter((t) => t.isMajor && t.label.length > 0)
        .reduce((acc, t) => Math.max(acc, estimateSvgTextWidth(t.label, fonts.tick)), 0);
      const yTickLeftEdge = bp.frame.x - 10 - longestYTickW;
      expect(yTickLeftEdge - yTitleRightEdge).toBeGreaterThanOrEqual(10);

      // X-axis DOS title clear of ticks and >= 12px above bottom canvas edge
      const xTickBottom = dp.frame.y + dp.frame.height + fonts.tick + 8 + Math.ceil(fonts.tick * 0.28);
      const xTitleTop = dp.dosTitleY - Math.ceil(fonts.axisTitle * 0.78);
      const xTitleBottom = dp.dosTitleY + Math.ceil(fonts.axisTitle * 0.5);
      expect(xTitleTop).toBeGreaterThan(xTickBottom);
      expect(linked.viewBox.height - xTitleBottom).toBeGreaterThanOrEqual(12);

      // Rightmost DOS tick ('200') fits inside viewBox width
      const lastDosTick = dp.dosTicks.filter((t) => t.isMajor && t.label).at(-1)!;
      const lastDosTickHalfW = estimateSvgTextWidth(lastDosTick.label, fonts.tick) * 0.5;
      expect(lastDosTick.coord + lastDosTickHalfW).toBeLessThanOrEqual(linked.viewBox.width);

      // 2. Standalone pure Band with rightmost tick 'K|U'
      const pureBand = computeElectronicPlotLayout(
        { bandData: bandWithLongLastTick, projectedBand: null, dosData: null, bandGap: null, eFermi: 2.0 },
        { layoutMode: 'band', energyWindow: [-12.5, 12.5], fontScale },
      );
      const lastKTick = pureBand.bandPanel!.kTicks.at(-1)!;
      const lastKHalfW = estimateSvgTextWidth(lastKTick.label, pureBand.fonts.tick) * 0.5;
      expect(lastKTick.x + lastKHalfW).toBeLessThanOrEqual(pureBand.viewBox.width);

      // 3. Standalone horizontal DOS with dosMax = 200 on Y axis and [-12.5, 12.5] on X axis
      const horizDos = computeElectronicPlotLayout(
        { bandData: null, projectedBand: null, dosData, bandGap: null, eFermi: 2.0, fermiSource: 'vbm' },
        { layoutMode: 'dos', dosOrientation: 'horizontal', energyWindow: [-12.5, 12.5], dosMax: 200, fontScale },
      );
      const hdp = horizDos.dosPanel!;
      const hYTitleLeft = hdp.dosTitleX - Math.ceil(horizDos.fonts.axisTitle * 0.75);
      const hYTitleRight = hdp.dosTitleX + Math.ceil(horizDos.fonts.axisTitle * 0.62);
      expect(hYTitleLeft).toBeGreaterThanOrEqual(14);
      const hLongestYTickW = hdp.dosTicks
        .filter((t) => t.isMajor && t.label.length > 0)
        .reduce((acc, t) => Math.max(acc, estimateSvgTextWidth(t.label, horizDos.fonts.tick)), 0);
      expect(hdp.frame.x - 10 - hLongestYTickW - hYTitleRight).toBeGreaterThanOrEqual(10);

      const hXTickBottom = hdp.frame.y + hdp.frame.height + horizDos.fonts.tick + 8 + Math.ceil(horizDos.fonts.tick * 0.28);
      const hXTitleTop = hdp.energyTitleY - Math.ceil(horizDos.fonts.axisTitle * 0.78);
      const hXTitleBottom = hdp.energyTitleY + Math.ceil(horizDos.fonts.axisTitle * 0.5);
      expect(hXTitleTop).toBeGreaterThan(hXTickBottom);
      expect(horizDos.viewBox.height - hXTitleBottom).toBeGreaterThanOrEqual(12);
    }
  });
});

describe('Phase 1 Task 2: Pure-band multi-series legend fix and Plot Area (rx, ry) clamping', () => {
  const sampleChannels: PlotProjectionChannel[] = [
    { id: 'Pb:p', species: 'Pb', orbital: 'p', label: 'Pb-p', color: '#2563EB', enabled: true },
    { id: 'Br:p', species: 'Br', orbital: 'p', label: 'Br-p', color: '#DC2626', enabled: true },
  ];

  it('shows projected and unfolded legends in pure band layout even when DOS data is loaded, while keeping single-spin plain band legend empty', () => {
    const bandData = createSyntheticBandData({ spinMode: 1 });
    const projectedBand = createSyntheticProjectedBand(bandData);
    const dosData = createSyntheticDosData(1);

    // 1. Colorline pure band when project also has DOS -> legend must be visible with PROCAR channels
    const colorlinePure = computeElectronicPlotLayout(
      { bandData, projectedBand, dosData, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'band', projectionStyle: 'colorline', channels: sampleChannels },
    );
    expect(colorlinePure.resolvedLayout).toBe('band');
    expect(colorlinePure.dosPanel).toBeNull();
    expect(colorlinePure.legend.visible).toBe(true);
    expect(colorlinePure.legend.items.map((item) => item.label)).toEqual(['Pb-p', 'Br-p']);

    // 2. Fatband pure band when project also has DOS -> legend must be visible with swatch items
    const fatbandPure = computeElectronicPlotLayout(
      { bandData, projectedBand, dosData, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'band', projectionStyle: 'fatband', channels: sampleChannels },
    );
    expect(fatbandPure.legend.visible).toBe(true);
    expect(fatbandPure.legend.items.map((item) => item.kind)).toEqual(['swatch', 'swatch']);

    // 3. Unfolded projected pure band when project also has DOS -> legend must be visible
    const unfoldedBand: UnfoldedBandData = {
      spinMode: 1,
      isSpinorSoc: false,
      isGammaOnly: false,
      nPrimKpoints: bandData.nKpoints,
      nSuperBands: bandData.nBands,
      transformMatrix: [
        [2, 0, 0],
        [0, 2, 0],
        [0, 0, 1],
      ],
      kDistances: bandData.kDistances,
      kPointsPrimFrac: bandData.kPointsFrac,
      segmentBreaks: bandData.segmentBreaks,
      ticks: bandData.ticks,
      primToSuperKIndex: Int32Array.from({ length: bandData.nKpoints }, (_, i) => i),
      energiesUp: bandData.energiesUp,
      energiesDown: null,
      weightsUp: new Float32Array(bandData.nKpoints * bandData.nBands).fill(0.85),
      weightsDown: null,
      eFermiFromWavecar: 2.0,
      computedEnergyWindowRel: [-6, 6],
    };
    const unfoldedPure = computeElectronicPlotLayout(
      { bandData, projectedBand, dosData, bandGap: null, eFermi: 2.0 },
      {
        layoutMode: 'band',
        unfoldedBand,
        showUnfolded: true,
        unfoldColorMode: 'projected',
        channels: sampleChannels,
      },
    );
    expect(unfoldedPure.legend.visible).toBe(true);
    expect(unfoldedPure.legend.items.map((item) => item.label)).toEqual(['Pb-p', 'Br-p']);

    // 4. Plain non-spin-polarized band -> still no legend
    const plainSingleSpin = computeElectronicPlotLayout(
      { bandData, projectedBand, dosData, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'band', projectionStyle: 'plain', channels: sampleChannels },
    );
    expect(plainSingleSpin.legend.items).toHaveLength(0);
    expect(plainSingleSpin.legend.visible).toBe(false);

    // 5. Spin-polarized plain band -> Spin-Up / Spin-Down legend still shown
    const spinBand = createSyntheticBandData({ spinMode: 2 });
    const spinPlain = computeElectronicPlotLayout(
      { bandData: spinBand, projectedBand: null, dosData, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'band', projectionStyle: 'plain' },
    );
    expect(spinPlain.legend.visible).toBe(true);
    expect(spinPlain.legend.items.map((item) => item.id)).toEqual(['spin-up', 'spin-down']);
  });

  it('computes legendBounds (6px inset) and clamps (rx, ry) across (0,0), (1,1), (-0.5,2) with SVG coordinate parity', () => {
    const bandData = createSyntheticBandData({ spinMode: 1 });
    const projectedBand = createSyntheticProjectedBand(bandData);
    const dosData = createSyntheticDosData(1);

    // Single-panel legendBounds check
    const singleLayout = computeElectronicPlotLayout(
      { bandData, projectedBand, dosData: null, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'band', projectionStyle: 'colorline', channels: sampleChannels },
    );
    const bf = singleLayout.bandPanel!.frame;
    expect(singleLayout.legendBounds).toEqual({
      x: bf.x + 6,
      y: bf.y + 6,
      width: bf.width - 12,
      height: bf.height - 12,
    });

    // Linked-mode union legendBounds check
    const linkedBase = computeElectronicPlotLayout(
      { bandData, projectedBand, dosData, bandGap: null, eFermi: 2.0 },
      { layoutMode: 'linked', projectionStyle: 'colorline', channels: sampleChannels },
    );
    const lbf = linkedBase.bandPanel!.frame;
    const ldf = linkedBase.dosPanel!.frame;
    const unionMaxX = Math.max(lbf.x + lbf.width, ldf.x + ldf.width);
    const unionMaxY = Math.max(lbf.y + lbf.height, ldf.y + ldf.height);
    expect(linkedBase.legendBounds).toEqual({
      x: lbf.x + 6,
      y: lbf.y + 6,
      width: unionMaxX - lbf.x - 12,
      height: unionMaxY - lbf.y - 12,
    });

    // Relative positioning & strict clamping inside legendBounds
    const positions = [
      { rx: 0, ry: 0, expectLeft: true, expectTop: true },
      { rx: 1, ry: 1, expectRight: true, expectBottom: true },
      { rx: -0.5, ry: 2, expectLeft: true, expectBottom: true },
      { rx: 0.5, ry: 0.5 },
    ] as const;

    for (const pos of positions) {
      const laidOut = computeElectronicPlotLayout(
        { bandData, projectedBand, dosData, bandGap: null, eFermi: 2.0 },
        {
          layoutMode: 'linked',
          projectionStyle: 'colorline',
          channels: sampleChannels,
          legendPosition: { rx: pos.rx, ry: pos.ry },
        },
      );
      const { legend, legendBounds } = laidOut;
      expect(legend.x).toBeGreaterThanOrEqual(legendBounds.x - 0.01);
      expect(legend.y).toBeGreaterThanOrEqual(legendBounds.y - 0.01);
      expect(legend.x + legend.width).toBeLessThanOrEqual(legendBounds.x + legendBounds.width + 0.01);
      expect(legend.y + legend.height).toBeLessThanOrEqual(legendBounds.y + legendBounds.height + 0.01);

      if ('expectLeft' in pos && pos.expectLeft) {
        expect(legend.x).toBeCloseTo(legendBounds.x, 2);
      }
      if ('expectTop' in pos && pos.expectTop) {
        expect(legend.y).toBeCloseTo(legendBounds.y, 2);
      }
      if ('expectRight' in pos && pos.expectRight) {
        expect(legend.x + legend.width).toBeCloseTo(legendBounds.x + legendBounds.width, 2);
      }
      if ('expectBottom' in pos && pos.expectBottom) {
        expect(legend.y + legend.height).toBeCloseTo(legendBounds.y + legendBounds.height, 2);
      }

      // Serialized SVG legend rect coordinates match PlotLayoutResult.legend.{x, y}
      const svg = buildStandaloneSvgString(laidOut);
      const legMatch = svg.match(
        /<g data-panel="legend">\s*<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/,
      );
      expect(legMatch).not.toBeNull();
      expect(Number(legMatch![1])).toBeCloseTo(legend.x, 2);
      expect(Number(legMatch![2])).toBeCloseTo(legend.y, 2);
      expect(Number(legMatch![3])).toBeCloseTo(legend.width, 2);
      expect(Number(legMatch![4])).toBeCloseTo(legend.height, 2);
    }
  });

  it('isolates spin-down PDOS in evaluatePlotCrosshair and matches Gaussian-smeared PDOS with or without dataCache', () => {
    const nGrid = 41;
    const energies = new Float64Array(nGrid);
    const totalUp = new Float32Array(nGrid);
    const totalDown = new Float32Array(nGrid);
    const orbitalLabels = ['s', 'p', 'd'];
    const orbitalBasis = createOrbitalBasis(orbitalLabels);
    const nSpecies = 2; // Pb (0), Br (1)
    const nOrbitals = orbitalLabels.length; // s (0), p (1), d (2)
    const partialUp = new Float32Array(nSpecies * nOrbitals * nGrid);
    const partialDown = new Float32Array(nSpecies * nOrbitals * nGrid);

    for (let i = 0; i < nGrid; i++) {
      // E_rel = energies[i] - eFermi spans [-4, 4] in steps of 0.2 eV; i=20 is E_rel = 0.0 eV
      const eRel = -4 + i * 0.2;
      energies[i] = eRel;
      // Sharp spike at i=20 (E_rel = 0) to verify Gaussian smearing parity cleanly
      const spike = i === 20 ? 10.0 : 0.2;
      const pbPUp = spike * 0.8; // Spin-up dominated by Pb-p (8.0 at E=0)
      const brPUp = spike * 0.2; // Spin-up minor Br-p (2.0 at E=0)
      const pbPDown = spike * 0.1; // Spin-down minor Pb-p (1.0 at E=0)
      const brPDown = spike * 0.6; // Spin-down dominated by Br-p (6.0 at E=0)

      partialUp[getPartialDosIndex(0, 1, i, nOrbitals, nGrid)] = pbPUp;
      partialUp[getPartialDosIndex(1, 1, i, nOrbitals, nGrid)] = brPUp;
      partialDown[getPartialDosIndex(0, 1, i, nOrbitals, nGrid)] = pbPDown;
      partialDown[getPartialDosIndex(1, 1, i, nOrbitals, nGrid)] = brPDown;

      totalUp[i] = pbPUp + brPUp;
      totalDown[i] = pbPDown + brPDown;
    }

    const asymDos: DosData = {
      spinMode: 2,
      nGrid,
      eFermi: 0,
      energies,
      totalUp,
      totalDown,
      hasPartial: true,
      speciesNames: ['Pb', 'Br'],
      orbitalLabels,
      orbitalBasis,
      partialUp,
      partialDown,
    };

    const layoutData = { bandData: null, projectedBand: null, dosData: asymDos, bandGap: null, eFermi: 0 };

    // 1. spinDisplay='down' (unsmeared): MUST exclude partialUp completely
    const downConfig = {
      layoutMode: 'dos' as const,
      energyWindow: [-4, 4] as const,
      spinDisplay: 'down' as const,
      dosSmearing: 0,
      channels: TEST_CHANNELS,
    };
    const downLayout = computeElectronicPlotLayout(layoutData, downConfig);
    const df = downLayout.dosPanel!.frame;
    const hitDown = evaluatePlotCrosshair(
      df.x + df.width * 0.5, // E_rel = 0.0 (index 20, standalone DOS has horizontal energy axis)
      df.y + df.height * 0.5,
      downLayout,
      {
        bandData: null,
        projectedBand: null,
        dosData: asymDos,
        channels: TEST_CHANNELS,
        spinDisplay: 'down',
        dosSmearing: 0,
      },
    );
    expect(hitDown).not.toBeNull();
    expect(hitDown!.kind).toBe('dos');
    if (hitDown && hitDown.kind === 'dos') {
      expect(hitDown.gridIndex).toBe(20);
      expect(hitDown.totalDown).toBeCloseTo(7.0, 2);
      // Ranking must reflect spin-down only: Br-p (6.0) > Pb-p (1.0), NOT polluted by Pb-p up (8.0)
      expect(hitDown.topContributions.map((c) => c.label)).toEqual(['Br-p', 'Pb-p']);
      expect(hitDown.topContributions[0]!.value).toBeCloseTo(6.0, 2);
      expect(hitDown.topContributions[1]!.value).toBeCloseTo(1.0, 2);
      expect(hitDown.topContributions[0]!.percent).toBeCloseTo((6.0 / 7.0) * 100, 1);
      expect(hitDown.topContributions[1]!.percent).toBeCloseTo((1.0 / 7.0) * 100, 1);
    }

    // 2. spinDisplay='up' (unsmeared): MUST exclude partialDown completely
    const upConfig = { ...downConfig, spinDisplay: 'up' as const };
    const upLayout = computeElectronicPlotLayout(layoutData, upConfig);
    const hitUp = evaluatePlotCrosshair(
      upLayout.dosPanel!.frame.x + upLayout.dosPanel!.frame.width * 0.5,
      upLayout.dosPanel!.frame.y + upLayout.dosPanel!.frame.height * 0.5,
      upLayout,
      {
        bandData: null,
        projectedBand: null,
        dosData: asymDos,
        channels: TEST_CHANNELS,
        spinDisplay: 'up',
        dosSmearing: 0,
      },
    );
    expect(hitUp?.kind).toBe('dos');
    if (hitUp && hitUp.kind === 'dos') {
      expect(hitUp.totalUp).toBeCloseTo(10.0, 2);
      expect(hitUp.topContributions.map((c) => c.label)).toEqual(['Pb-p', 'Br-p']);
      expect(hitUp.topContributions[0]!.value).toBeCloseTo(8.0, 2);
      expect(hitUp.topContributions[1]!.value).toBeCloseTo(2.0, 2);
    }

    // 3. dosSmearing=0.25 with spinDisplay='down': crosshair PDOS must match applyGaussianSmearing
    //    both with and without Stage A dataCache
    const sigma = 0.25;
    const rawBrPDown = new Float32Array(nGrid);
    const rawPbPDown = new Float32Array(nGrid);
    for (let i = 0; i < nGrid; i++) {
      rawBrPDown[i] = partialDown[getPartialDosIndex(1, 1, i, nOrbitals, nGrid)]!;
      rawPbPDown[i] = partialDown[getPartialDosIndex(0, 1, i, nOrbitals, nGrid)]!;
    }
    const expectedTotalDownSmeared = applyGaussianSmearing(totalDown, energies, sigma)[20]!;
    const expectedBrPDownSmeared = applyGaussianSmearing(rawBrPDown, energies, sigma)[20]!;
    const expectedPbPDownSmeared = applyGaussianSmearing(rawPbPDown, energies, sigma)[20]!;

    const smearedUncachedConfig = { ...downConfig, dosSmearing: sigma };
    const smearedUncachedLayout = computeElectronicPlotLayout(layoutData, smearedUncachedConfig);
    const hitSmearedUncached = evaluatePlotCrosshair(
      smearedUncachedLayout.dosPanel!.frame.x + smearedUncachedLayout.dosPanel!.frame.width * 0.5,
      smearedUncachedLayout.dosPanel!.frame.y + smearedUncachedLayout.dosPanel!.frame.height * 0.5,
      smearedUncachedLayout,
      {
        bandData: null,
        projectedBand: null,
        dosData: asymDos,
        channels: TEST_CHANNELS,
        spinDisplay: 'down',
        dosSmearing: sigma,
      },
    );
    expect(hitSmearedUncached?.kind).toBe('dos');
    if (hitSmearedUncached && hitSmearedUncached.kind === 'dos') {
      expect(hitSmearedUncached.totalDown).toBeCloseTo(expectedTotalDownSmeared, 2);
      expect(hitSmearedUncached.topContributions[0]!.label).toBe('Br-p');
      expect(hitSmearedUncached.topContributions[0]!.value).toBeCloseTo(expectedBrPDownSmeared, 2);
      expect(hitSmearedUncached.topContributions[1]!.label).toBe('Pb-p');
      expect(hitSmearedUncached.topContributions[1]!.value).toBeCloseTo(expectedPbPDownSmeared, 2);
    }

    const cache = prepareElectronicPlotDataCache({
      bandData: null,
      dosData: asymDos,
      eFermi: 0,
      dosSmearing: sigma,
      channels: TEST_CHANNELS,
    });
    const smearedCachedConfig = { ...smearedUncachedConfig, dataCache: cache };
    const smearedCachedLayout = computeElectronicPlotLayout(layoutData, smearedCachedConfig);
    const hitSmearedCached = evaluatePlotCrosshair(
      smearedCachedLayout.dosPanel!.frame.x + smearedCachedLayout.dosPanel!.frame.width * 0.5,
      smearedCachedLayout.dosPanel!.frame.y + smearedCachedLayout.dosPanel!.frame.height * 0.5,
      smearedCachedLayout,
      {
        bandData: null,
        projectedBand: null,
        dosData: asymDos,
        channels: TEST_CHANNELS,
        spinDisplay: 'down',
        dosSmearing: sigma,
        dataCache: cache,
      },
    );
    expect(hitSmearedCached?.kind).toBe('dos');
    if (hitSmearedCached && hitSmearedCached.kind === 'dos') {
      expect(hitSmearedCached.totalDown).toBeCloseTo(expectedTotalDownSmeared, 2);
      expect(hitSmearedCached.topContributions[0]!.value).toBeCloseTo(expectedBrPDownSmeared, 2);
      expect(hitSmearedCached.topContributions[1]!.value).toBeCloseTo(expectedPbPDownSmeared, 2);
    }
  });

  it('falls back safely to zero-shift absolute energy axis without NaN when eFermi is null or non-finite', () => {
    const baseBand = createSyntheticBandData({ spinMode: 1 });
    // Shift all raw band energies to [4.5, 9.5] eV to verify absolute energy auto-windowing
    const shiftedEnergies = new Float64Array(baseBand.energiesUp.length);
    for (let i = 0; i < baseBand.energiesUp.length; i++) {
      shiftedEnergies[i] = baseBand.energiesUp[i]! + 6.0;
    }
    const metalBand: BandStructureData = {
      ...baseBand,
      energiesUp: shiftedEnergies,
    };

    const enLayout = computeElectronicPlotLayout(
      { bandData: metalBand, projectedBand: null, dosData: null, bandGap: null, eFermi: null, fermiSource: null },
      { layoutMode: 'band' },
    );
    expect(enLayout.hasFermi).toBe(false);
    expect(enLayout.eFermi).toBe(0);
    expect(enLayout.bandPanel).not.toBeNull();
    expect(enLayout.bandPanel!.fermiY).toBeNull();
    expect(enLayout.bandPanel!.energyAxisTitle).toBe('Absolute Energy (eV)');
    expect(Number.isFinite(enLayout.energyRange[0])).toBe(true);
    expect(Number.isFinite(enLayout.energyRange[1])).toBe(true);
    for (const tick of enLayout.bandPanel!.yTicks) {
      expect(Number.isFinite(tick.value)).toBe(true);
      expect(Number.isFinite(tick.coord)).toBe(true);
    }

    const enSvg = buildStandaloneSvgString(enLayout);
    expect(enSvg).toContain('Absolute Energy (eV)');
    expect(enSvg).not.toContain('E - E_F');
    expect(enSvg).not.toContain('NaN');

    // Bilingual zh-TW label flows into both layout and standalone SVG
    const zhLayout = computeElectronicPlotLayout(
      { bandData: metalBand, projectedBand: null, dosData: null, bandGap: null, eFermi: null, fermiSource: null },
      {
        layoutMode: 'band',
        labels: {
          energyAxisTitle: 'E - E_F (eV)',
          absoluteEnergyAxisTitle: '絕對能量 (eV)',
        },
      },
    );
    expect(zhLayout.hasFermi).toBe(false);
    expect(zhLayout.bandPanel!.energyAxisTitle).toBe('絕對能量 (eV)');
    const zhSvg = buildStandaloneSvgString(zhLayout);
    expect(zhSvg).toContain('絕對能量 (eV)');
    expect(zhSvg).not.toContain('NaN');

    // Custom user override still takes highest priority even when hasFermi === false
    const overrideLayout = computeElectronicPlotLayout(
      { bandData: metalBand, projectedBand: null, dosData: null, bandGap: null, eFermi: null, fermiSource: null },
      {
        layoutMode: 'band',
        energyAxisTitleOverride: 'Kohn-Sham Energy (eV)',
        labels: { absoluteEnergyAxisTitle: '絕對能量 (eV)' },
      },
    );
    expect(overrideLayout.bandPanel!.energyAxisTitle).toBe('Kohn-Sham Energy (eV)');

    // Non-finite eFermi (NaN) degrades cleanly to absolute energy without NaN coordinates
    const nanLayout = computeElectronicPlotLayout(
      { bandData: metalBand, projectedBand: null, dosData: null, bandGap: null, eFermi: Number.NaN, fermiSource: null },
      { layoutMode: 'band' },
    );
    expect(nanLayout.hasFermi).toBe(false);
    expect(nanLayout.eFermi).toBe(0);
    expect(nanLayout.bandPanel!.fermiY).toBeNull();
    expect(nanLayout.bandPanel!.energyAxisTitle).toBe('Absolute Energy (eV)');
    expect(buildStandaloneSvgString(nanLayout)).not.toContain('NaN');

    // Direct helper priority verification
    expect(
      resolveEnergyAxisTitle({
        hasFermi: false,
        fermiSource: null,
        fallbackLabel: 'E - E_F (eV)',
        absoluteFallbackLabel: '絕對能量 (eV)',
      }),
    ).toBe('絕對能量 (eV)');
  });
});
