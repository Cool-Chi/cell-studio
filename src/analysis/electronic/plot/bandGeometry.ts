/**
 * Band structure panel geometry builder: energy-window culling, k-path
 * discontinuity runs, batched plain/base curves, PROCAR Colorline weighted
 * RGB mixing & quantized path batching, Fatband ribbon polygons, and
 * VBM/CBM degenerate-pair band gap annotation.
 *
 * Pure TypeScript: zero React, DOM, Three.js, Node, or WASM dependencies.
 */
import {
  getBandValueIndex,
  getProjectedWeightIndex,
  type BandGapResult,
  type BandStructureData,
  type ProjectedBandData,
} from '../types';
import {
  matchChannelsToDataset,
  parseHexToRgb,
  rgbToHex,
  rgbToQuantizedHex,
} from './paletteAndStyle';
import {
  activeSpinsFor,
  BAND_CULL_MARGIN_EV,
  buildPanelClipAndBreakMarks,
  buildPolylinePath,
  clamp,
  fmt2,
  generateEnergyAxisTicks,
  round2,
} from './scalesAndTicks';
import type {
  BandProjectionStyle,
  PlotAxisBreakLayout,
  PlotBandCurve,
  PlotBandPanelLayout,
  PlotBatchedPath,
  PlotColorlineSegment,
  PlotFatbandRibbon,
  PlotGapAnnotation,
  PlotKTick,
  PlotLegendItem,
  PlotProjectionChannel,
  PlotRect,
  PlotThemeColors,
  ResolvedChannelMatcher,
  ResolvedPlotLabels,
  SpinDisplayFilter,
} from './types';

function buildClosedPolygonPoints(
  upper: readonly (readonly [number, number])[],
  lower: readonly (readonly [number, number])[],
): string {
  const parts: string[] = [];
  for (let i = 0; i < upper.length; i++) {
    parts.push(`${fmt2(upper[i]![0])},${fmt2(upper[i]![1])}`);
  }
  for (let i = lower.length - 1; i >= 0; i--) {
    parts.push(`${fmt2(lower[i]![0])},${fmt2(lower[i]![1])}`);
  }
  return parts.join(' ');
}

function buildBandRuns(
  nKpoints: number,
  breakSet: ReadonlySet<number>,
): Array<readonly [number, number]> {
  const runs: Array<readonly [number, number]> = [];
  if (nKpoints <= 0) return runs;
  let start = 0;
  for (let k = 1; k < nKpoints; k++) {
    if (breakSet.has(k)) {
      runs.push([start, k - 1]);
      start = k;
    }
  }
  runs.push([start, nKpoints - 1]);
  return runs;
}

export function sumProjectedWeight(
  weights: Float32Array,
  matcher: ResolvedChannelMatcher,
  kIndex: number,
  bandIndex: number,
  nOrbitals: number,
  nKpoints: number,
  nBands: number,
): number {
  let sum = 0;
  for (let i = 0; i < matcher.orbitalIndices.length; i++) {
    const orbIdx = matcher.orbitalIndices[i]!;
    const idx = getProjectedWeightIndex(
      matcher.speciesIndex,
      orbIdx,
      kIndex,
      bandIndex,
      nOrbitals,
      nKpoints,
      nBands,
    );
    sum += weights[idx] ?? 0;
  }
  return Math.max(0, sum);
}

export interface BuildBandGapAnnotationParams {
  readonly showGapMarkers: boolean;
  readonly activeGap: BandGapResult['overall'] | null;
  readonly eFermi: number;
  readonly energyRange: readonly [number, number];
  readonly kToX: (kDist: number) => number;
  readonly energyToVerticalY: (eRel: number) => number;
  readonly bandFrame: PlotRect;
  readonly labels: ResolvedPlotLabels;
  readonly fontScale: number;
  readonly activeGapPairIndex: number;
}

export function buildBandGapAnnotation(
  params: BuildBandGapAnnotationParams,
): PlotGapAnnotation | null {
  const {
    showGapMarkers,
    activeGap,
    eFermi,
    energyRange,
    kToX,
    energyToVerticalY,
    bandFrame,
    labels,
    fontScale,
    activeGapPairIndex,
  } = params;

  if (!showGapMarkers || !activeGap || activeGap.isMetal || !activeGap.vbm || !activeGap.cbm) {
    return null;
  }

  const [eMin, eMax] = energyRange;
  const pairs = activeGap.degeneratePairs;
  const totalPairs = Math.max(1, pairs.length);
  const requestedPairIdx = Math.max(0, Math.floor(activeGapPairIndex));
  const resolvedPairIndex = requestedPairIdx % totalPairs;
  const selectedPair = pairs[resolvedPairIndex];

  const selectedVbm = selectedPair?.vbm ?? activeGap.vbm;
  const selectedCbm = selectedPair?.cbm ?? activeGap.cbm;
  const selectedGapEv = selectedPair?.gapEv ?? activeGap.gapEv;
  const selectedIsDirect = selectedPair?.isDirect ?? activeGap.isDirect;

  const vbmRel = selectedVbm.energy - eFermi;
  const cbmRel = selectedCbm.energy - eFermi;
  const vbmInWindow = vbmRel >= eMin - 0.15 && vbmRel <= eMax + 0.15;
  const cbmInWindow = cbmRel >= eMin - 0.15 && cbmRel <= eMax + 0.15;

  if (!vbmInWindow || !cbmInWindow) {
    return null;
  }

  const vbmX = round2(kToX(selectedVbm.kDist));
  const vbmY = round2(energyToVerticalY(vbmRel));
  const cbmX = round2(kToX(selectedCbm.kDist));
  const cbmY = round2(energyToVerticalY(cbmRel));

  const midX = (vbmX + cbmX) * 0.5;
  const midY = (vbmY + cbmY) * 0.5;
  const kindText = selectedIsDirect ? labels.directLabel : labels.indirectLabel;
  const labelText = `Eg = ${selectedGapEv.toFixed(2)} eV (${kindText})`;
  const estimatedLabelWidth = Math.max(180, Math.ceil(labelText.length * 7.6 * fontScale));
  const spaceRight = bandFrame.x + bandFrame.width - (midX + 10);
  const spaceLeft = midX - 10 - bandFrame.x;
  const nearRightEdge = spaceRight < estimatedLabelWidth && spaceLeft > spaceRight;
  const labelX = round2(nearRightEdge ? midX - 10 : midX + 10);
  const labelAnchor: 'start' | 'middle' | 'end' = nearRightEdge ? 'end' : 'start';

  return {
    vbm: {
      kind: 'vbm',
      x: vbmX,
      y: vbmY,
      energyRel: vbmRel,
      kLabel: selectedVbm.kLabel,
      spin: selectedVbm.spin,
    },
    cbm: {
      kind: 'cbm',
      x: cbmX,
      y: cbmY,
      energyRel: cbmRel,
      kLabel: selectedCbm.kLabel,
      spin: selectedCbm.spin,
    },
    arrowX1: vbmX,
    arrowY1: vbmY,
    arrowX2: cbmX,
    arrowY2: cbmY,
    labelX,
    labelY: round2(clamp(midY + 4, bandFrame.y + 18, bandFrame.y + bandFrame.height - 12)),
    labelAnchor,
    labelText,
    gapEv: selectedGapEv,
    isDirect: selectedIsDirect,
    activePairIndex: resolvedPairIndex,
    totalPairs,
  };
}

export interface BuildBandPanelParams {
  readonly bandFrame: PlotRect;
  readonly bandData: BandStructureData;
  readonly projectedBand: ProjectedBandData | null;
  readonly activeGap: BandGapResult['overall'] | null;
  readonly eFermi: number;
  readonly energyRange: readonly [number, number];
  readonly axisBreak: PlotAxisBreakLayout;
  readonly energyToVerticalY: (eRel: number) => number;
  readonly isZeroEnergyVisible: boolean;
  readonly hasDosPanel: boolean;
  readonly spinDisplay: SpinDisplayFilter;
  readonly spinDownDashed: boolean;
  readonly requestedProjectionStyle: BandProjectionStyle;
  readonly channels: readonly PlotProjectionChannel[];
  readonly colors: PlotThemeColors;
  readonly labels: ResolvedPlotLabels;
  readonly lineWidth: number;
  readonly fatbandScale: number;
  readonly fontScale: number;
  readonly showGapMarkers: boolean;
  readonly activeGapPairIndex: number;
  readonly energyTitleX: number;
}

export interface BuildBandPanelResult {
  readonly panel: PlotBandPanelLayout;
  readonly legendItems: readonly PlotLegendItem[];
}

export function buildBandPanelLayout(
  params: BuildBandPanelParams,
): BuildBandPanelResult {
  const {
    bandFrame,
    bandData,
    projectedBand,
    activeGap,
    eFermi,
    energyRange,
    axisBreak,
    energyToVerticalY,
    isZeroEnergyVisible,
    hasDosPanel,
    spinDisplay,
    spinDownDashed,
    requestedProjectionStyle,
    channels,
    colors,
    labels,
    lineWidth,
    fatbandScale,
    fontScale,
    showGapMarkers,
    activeGapPairIndex,
    energyTitleX,
  } = params;

  const [eMin, eMax] = energyRange;
  const kMin = bandData.kDistances[0] ?? 0;
  const kMaxRaw = bandData.kDistances[bandData.nKpoints - 1] ?? 1;
  const kMax = kMaxRaw > kMin + 1e-9 ? kMaxRaw : kMin + 1;
  const kSpan = kMax - kMin;

  const kToX = (kDist: number): number =>
    bandFrame.x + ((kDist - kMin) / kSpan) * bandFrame.width;

  const yTicks = generateEnergyAxisTicks(energyRange, axisBreak, energyToVerticalY);
  const kTicks: PlotKTick[] = bandData.ticks.map((tick) => ({
    kDist: tick.kDist,
    x: round2(kToX(tick.kDist)),
    label: tick.label,
    isDiscontinuity: tick.isDiscontinuity,
  }));

  const fermiY = isZeroEnergyVisible ? round2(energyToVerticalY(0)) : null;

  const bandSpins = activeSpinsFor(bandData.spinMode, spinDisplay);
  const breakSet = new Set<number>(bandData.segmentBreaks);
  const kRuns = buildBandRuns(bandData.nKpoints, breakSet);

  const hasValidProcar =
    projectedBand !== null &&
    projectedBand.nKpoints === bandData.nKpoints &&
    projectedBand.nBands === bandData.nBands;

  const matchedProcarChannels = hasValidProcar
    ? matchChannelsToDataset(
        channels,
        projectedBand.speciesNames,
        projectedBand.orbitalLabels,
      )
    : [];

  const effectiveProjectionStyle: BandProjectionStyle =
    requestedProjectionStyle !== 'plain' &&
    hasValidProcar &&
    matchedProcarChannels.length > 0
      ? requestedProjectionStyle
      : 'plain';

  const cullMin = eMin - BAND_CULL_MARGIN_EV;
  const cullMax = eMax + BAND_CULL_MARGIN_EV;

  const curves: PlotBandCurve[] = [];
  const colorlineSegments: PlotColorlineSegment[] = [];
  const fatbandRibbons: PlotFatbandRibbon[] = [];

  // Batched Colorline path buckets: key = `${quantizedHex}|${dashed ? 1 : 0}|${strokeWidth}`
  interface ColorlineBucket {
    readonly stroke: string;
    readonly strokeWidth: number;
    readonly dashed: boolean;
    readonly parts: string[];
    lastX: number;
    lastY: number;
    hasLast: boolean;
  }
  const colorlineBuckets = new Map<string, ColorlineBucket>();

  const totalBandCount = bandData.nBands * bandSpins.length;
  let renderedBandCount = 0;

  const neutralRgb = parseHexToRgb(colors.bandNeutral);

  for (const spin of bandSpins) {
    const energies =
      spin === 'down' && bandData.energiesDown
        ? bandData.energiesDown
        : bandData.energiesUp;
    const weights =
      hasValidProcar && projectedBand
        ? spin === 'down' && projectedBand.weightsDown
          ? projectedBand.weightsDown
          : projectedBand.weightsUp
        : null;
    const isDashed = spin === 'down' && bandData.spinMode === 2 && spinDownDashed;

    for (let b = 0; b < bandData.nBands; b++) {
      // Energy window band culling
      let bandMin = Number.POSITIVE_INFINITY;
      let bandMax = Number.NEGATIVE_INFINITY;
      for (let k = 0; k < bandData.nKpoints; k++) {
        const eRel = (energies[getBandValueIndex(k, b, bandData.nBands)] ?? 0) - eFermi;
        if (eRel < bandMin) bandMin = eRel;
        if (eRel > bandMax) bandMax = eRel;
      }
      if (bandMax < cullMin || bandMin > cullMax) {
        continue;
      }

      renderedBandCount += 1;

      // Plain curves OR thin base curves underneath fatband ribbons
      if (effectiveProjectionStyle === 'plain' || effectiveProjectionStyle === 'fatband') {
        const pathParts: string[] = [];
        for (const [runStart, runEnd] of kRuns) {
          const pts: Array<readonly [number, number]> = [];
          for (let k = runStart; k <= runEnd; k++) {
            const eRel =
              (energies[getBandValueIndex(k, b, bandData.nBands)] ?? 0) - eFermi;
            pts.push([kToX(bandData.kDistances[k] ?? 0), energyToVerticalY(eRel)]);
          }
          const seg = buildPolylinePath(pts);
          if (seg) pathParts.push(seg);
        }

        if (pathParts.length > 0) {
          const isBaseUnderFatband = effectiveProjectionStyle === 'fatband';
          const strokeColor = isBaseUnderFatband
            ? colors.bandNeutral
            : spin === 'down'
              ? colors.bandDownStroke
              : colors.bandUpStroke;
          curves.push({
            id: `band-${spin}-${b}`,
            bandIndex: b,
            spin,
            d: pathParts.join(' '),
            stroke: strokeColor,
            strokeWidth: isBaseUnderFatband ? Math.max(0.9, lineWidth * 0.55) : lineWidth,
            dashed: isDashed,
            opacity: isBaseUnderFatband ? 0.65 : 1,
          });
        }
      }

      // PROCAR Colorline weighted RGB mixing per k-segment (never bridges segmentBreaks)
      if (effectiveProjectionStyle === 'colorline' && weights && projectedBand) {
        const nOrb = projectedBand.orbitalLabels.length;
        const segStrokeWidth = round2(lineWidth * 1.1);
        for (const [runStart, runEnd] of kRuns) {
          for (let k = runStart; k < runEnd; k++) {
            const e1 =
              (energies[getBandValueIndex(k, b, bandData.nBands)] ?? 0) - eFermi;
            const e2 =
              (energies[getBandValueIndex(k + 1, b, bandData.nBands)] ?? 0) - eFermi;
            if ((e1 < cullMin && e2 < cullMin) || (e1 > cullMax && e2 > cullMax)) {
              continue;
            }

            let sumW = 0;
            let mixR = 0;
            let mixG = 0;
            let mixB = 0;

            for (let c = 0; c < matchedProcarChannels.length; c++) {
              const matcher = matchedProcarChannels[c]!;
              const w1 = sumProjectedWeight(
                weights,
                matcher,
                k,
                b,
                nOrb,
                bandData.nKpoints,
                bandData.nBands,
              );
              const w2 = sumProjectedWeight(
                weights,
                matcher,
                k + 1,
                b,
                nOrb,
                bandData.nKpoints,
                bandData.nBands,
              );
              const wMid = 0.5 * (w1 + w2);
              if (wMid > 1e-6) {
                sumW += wMid;
                mixR += wMid * matcher.rgb.r;
                mixG += wMid * matcher.rgb.g;
                mixB += wMid * matcher.rgb.b;
              }
            }

            let segColor = colors.bandNeutral;
            let bucketColor = colors.bandNeutral;
            if (sumW > 1e-5) {
              const normR = mixR / sumW;
              const normG = mixG / sumW;
              const normB = mixB / sumW;
              // Smoothly blend toward neutral when orbital weight is very weak
              const alpha = clamp(sumW / 0.25, 0, 1);
              const finalR = neutralRgb.r * (1 - alpha) + normR * alpha;
              const finalG = neutralRgb.g * (1 - alpha) + normG * alpha;
              const finalB = neutralRgb.b * (1 - alpha) + normB * alpha;
              segColor = rgbToHex(finalR, finalG, finalB);
              bucketColor = rgbToQuantizedHex(finalR, finalG, finalB, 4);
            }

            const x1 = round2(kToX(bandData.kDistances[k] ?? 0));
            const y1 = round2(energyToVerticalY(e1));
            const x2 = round2(kToX(bandData.kDistances[k + 1] ?? 0));
            const y2 = round2(energyToVerticalY(e2));

            colorlineSegments.push({
              bandIndex: b,
              spin,
              kIndexStart: k,
              kIndexEnd: k + 1,
              x1,
              y1,
              x2,
              y2,
              color: segColor,
              strokeWidth: segStrokeWidth,
              dashed: isDashed,
            });

            const bucketKey = `${bucketColor}|${isDashed ? 1 : 0}|${segStrokeWidth}`;
            let bucket = colorlineBuckets.get(bucketKey);
            if (!bucket) {
              bucket = {
                stroke: bucketColor,
                strokeWidth: segStrokeWidth,
                dashed: isDashed,
                parts: [],
                lastX: 0,
                lastY: 0,
                hasLast: false,
              };
              colorlineBuckets.set(bucketKey, bucket);
            }
            if (
              bucket.hasLast &&
              Math.abs(bucket.lastX - x1) < 0.01 &&
              Math.abs(bucket.lastY - y1) < 0.01
            ) {
              bucket.parts.push(`L ${fmt2(x2)} ${fmt2(y2)}`);
            } else {
              bucket.parts.push(`M ${fmt2(x1)} ${fmt2(y1)} L ${fmt2(x2)} ${fmt2(y2)}`);
            }
            bucket.lastX = x2;
            bucket.lastY = y2;
            bucket.hasLast = true;
          }
        }
      }

      // PROCAR Fatband ribbon polygons (skipping segmentBreaks)
      if (effectiveProjectionStyle === 'fatband' && weights && projectedBand) {
        const nOrb = projectedBand.orbitalLabels.length;
        const maxHalfWidth = 5.5 * fatbandScale;

        for (let c = 0; c < matchedProcarChannels.length; c++) {
          const matcher = matchedProcarChannels[c]!;
          for (let rIdx = 0; rIdx < kRuns.length; rIdx++) {
            const [runStart, runEnd] = kRuns[rIdx]!;
            const upper: Array<readonly [number, number]> = [];
            const lower: Array<readonly [number, number]> = [];
            let hasVisibleWeight = false;

            for (let k = runStart; k <= runEnd; k++) {
              const eRel =
                (energies[getBandValueIndex(k, b, bandData.nBands)] ?? 0) - eFermi;
              const x = kToX(bandData.kDistances[k] ?? 0);
              const y = energyToVerticalY(eRel);
              const w = sumProjectedWeight(
                weights,
                matcher,
                k,
                b,
                nOrb,
                bandData.nKpoints,
                bandData.nBands,
              );
              const halfW = clamp(w, 0, 1.35) * maxHalfWidth;
              if (halfW > 0.15) hasVisibleWeight = true;
              upper.push([x, y - halfW]);
              lower.push([x, y + halfW]);
            }

            if (!hasVisibleWeight || upper.length === 0) continue;

            if (upper.length === 1) {
              const [cx, uy] = upper[0]!;
              const [, ly] = lower[0]!;
              const halfH = Math.max(0.8, (ly - uy) * 0.5);
              const cy = (uy + ly) * 0.5;
              fatbandRibbons.push({
                id: `fat-${matcher.channel.id}-${spin}-${b}-${rIdx}`,
                channelId: matcher.channel.id,
                bandIndex: b,
                spin,
                points: `${fmt2(cx - halfH)},${fmt2(cy)} ${fmt2(cx)},${fmt2(cy - halfH)} ${fmt2(cx + halfH)},${fmt2(cy)} ${fmt2(cx)},${fmt2(cy + halfH)}`,
                fill: matcher.channel.color,
                opacity: 0.48,
              });
            } else {
              fatbandRibbons.push({
                id: `fat-${matcher.channel.id}-${spin}-${b}-${rIdx}`,
                channelId: matcher.channel.id,
                bandIndex: b,
                spin,
                points: buildClosedPolygonPoints(upper, lower),
                fill: matcher.channel.color,
                opacity: 0.45,
              });
            }
          }
        }
      }
    }
  }

  // Legend entries for band channels or spin modes
  const legendItems: PlotLegendItem[] = [];
  if (effectiveProjectionStyle !== 'plain') {
    for (const matcher of matchedProcarChannels) {
      if (hasDosPanel) continue; // When DOS panel is also active, PDOS legend items carry orbital line styles
      legendItems.push({
        id: `ch-${matcher.channel.id}`,
        label: matcher.channel.label,
        color: matcher.channel.color,
        dashed: false,
        kind: effectiveProjectionStyle === 'fatband' ? 'swatch' : 'line',
        lineStyle: 'solid',
      });
    }
  } else if (bandData.spinMode === 2) {
    if (bandSpins.includes('up')) {
      legendItems.push({
        id: 'spin-up',
        label: labels.spinUpLabel,
        color: colors.bandUpStroke,
        dashed: false,
        kind: 'line',
        lineStyle: 'solid',
      });
    }
    if (bandSpins.includes('down')) {
      legendItems.push({
        id: 'spin-down',
        label: labels.spinDownLabel,
        color: colors.bandDownStroke,
        dashed: spinDownDashed,
        kind: 'line',
        lineStyle: spinDownDashed ? 'dashed' : 'solid',
        strokeDasharray: spinDownDashed ? '5 3' : undefined,
      });
    }
  }

  // VBM / CBM markers & Band Gap arrow (using active degenerate pair)
  const gapAnnotation = buildBandGapAnnotation({
    showGapMarkers,
    activeGap,
    eFermi,
    energyRange,
    kToX,
    energyToVerticalY,
    bandFrame,
    labels,
    fontScale,
    activeGapPairIndex,
  });

  // Merge same-style plain/base band curves into minimal <path> elements
  const curveBatchMap = new Map<
    string,
    {
      readonly stroke: string;
      readonly strokeWidth: number;
      readonly dashed: boolean;
      readonly opacity: number;
      readonly parts: string[];
    }
  >();
  for (const c of curves) {
    const key = `${c.stroke}|${c.strokeWidth}|${c.dashed ? 1 : 0}|${c.opacity}`;
    let entry = curveBatchMap.get(key);
    if (!entry) {
      entry = {
        stroke: c.stroke,
        strokeWidth: c.strokeWidth,
        dashed: c.dashed,
        opacity: c.opacity,
        parts: [],
      };
      curveBatchMap.set(key, entry);
    }
    entry.parts.push(c.d);
  }
  const batchedCurves: PlotBatchedPath[] = [];
  let cbIdx = 0;
  for (const entry of curveBatchMap.values()) {
    batchedCurves.push({
      id: `band-batch-${cbIdx++}`,
      d: entry.parts.join(' '),
      stroke: entry.stroke,
      strokeWidth: entry.strokeWidth,
      dashed: entry.dashed,
      opacity: entry.opacity,
    });
  }

  const batchedColorlinePaths: PlotBatchedPath[] = [];
  let clIdx = 0;
  for (const bucket of colorlineBuckets.values()) {
    batchedColorlinePaths.push({
      id: `colorline-batch-${clIdx++}`,
      d: bucket.parts.join(' '),
      stroke: bucket.stroke,
      strokeWidth: bucket.strokeWidth,
      dashed: bucket.dashed,
      opacity: 1,
    });
  }

  const { clipRects, breakMarks } = buildPanelClipAndBreakMarks(
    bandFrame,
    true,
    axisBreak,
  );

  return {
    panel: {
      clipId: 'cellstudio-band-clip',
      outerClipId: 'cellstudio-band-outer-clip',
      clipRects,
      breakMarks,
      frame: bandFrame,
      kMin,
      kMax,
      yTicks,
      kTicks,
      fermiY,
      effectiveProjectionStyle,
      totalBandCount,
      renderedBandCount,
      curves,
      batchedCurves,
      colorlineSegments,
      batchedColorlinePaths,
      fatbandRibbons,
      gapAnnotation,
      energyAxisTitle: labels.energyAxisTitle,
      energyTitleX: round2(energyTitleX),
      energyTitleY: round2(bandFrame.y + bandFrame.height * 0.5),
    },
    legendItems,
  };
}
