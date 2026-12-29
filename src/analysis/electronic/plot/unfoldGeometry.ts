/**
 * Headless 100% vector SVG band-unfolding scatter geometry builder:
 * - Triple culling: energy window, axis-break collapsed interval, and ghost-state spectral weight.
 * - Quantized double-arc compound `<path>` bucketing strictly capped `< 60` nodes
 *   so live 2.5x vector magnifier dual-mounting and publication export remain smooth.
 * - Three color modes: monochrome (ISPIN=1/2), theme-adaptive high-contrast scientific
 *   weight colormap (dark ink on light/publication-light, luminous ramp on dark), and
 *   PROCAR weighted RGB mixing via zero-copy `primToSuperKIndex` supercell lookup.
 * - Low-to-high opacity painter's Z-order so high-weight principal bands paint on top.
 *
 * Pure TypeScript: zero React, DOM, Three.js, Worker, Node, or WASM dependencies.
 */
import {
  getBandValueIndex,
  type BandGapResult,
  type ProjectedBandData,
} from '../types';
import type {
  UnfoldedBandData,
  UnfoldingColorMode,
} from '../unfolding/types';
import {
  buildBandGapAnnotation,
  sumProjectedWeight,
} from './bandGeometry';
import {
  matchChannelsToDataset,
  parseHexToRgb,
  rgbToQuantizedHex,
} from './paletteAndStyle';
import {
  activeSpinsFor,
  BAND_CULL_MARGIN_EV,
  buildPanelClipAndBreakMarks,
  clamp,
  fmt2,
  generateEnergyAxisTicks,
  round2,
} from './scalesAndTicks';
import type {
  BandProjectionStyle,
  PlotAxisBreakLayout,
  PlotBandPanelLayout,
  PlotBatchedFillPath,
  PlotKTick,
  PlotLegendItem,
  PlotProjectionChannel,
  PlotRect,
  PlotThemeColors,
  PlotThemeMode,
  ResolvedPlotLabels,
  RgbColor,
  SpinDisplayFilter,
} from './types';

export const DEFAULT_UNFOLD_MIN_WEIGHT = 0.03;
export const DEFAULT_UNFOLD_POINT_SCALE = 1.0;

/** Hard cap strictly below 60 SVG `<path>` elements for 2.5x loupe & export performance. */
export const MAX_UNFOLD_PATH_BUCKETS = 56;

const UNFOLD_RADIUS_MIN = 0.95;
const UNFOLD_RADIUS_MAX = 3.55;
const UNFOLD_RADIUS_GAMMA = 0.65;
const UNFOLD_OPACITY_MIN = 0.18;
const UNFOLD_OPACITY_MAX = 0.95;
const MONO_COLORMAP_OPACITY_BINS = 8;
const PROJECTED_OPACITY_BINS = 6;
const PROJECTED_RGB_QUANT_STEP = 48;

/**
 * High-contrast theme-adaptive scientific colormap ramps (8 discrete stops from low P to P=1.0).
 * - Light / publication-light / transparent: decreasing luminance (cool mist-blue -> deep ink)
 *   for maximum paper/white-background legibility.
 * - Dark: increasing luminance (deep muted indigo -> vivid violet/magenta -> luminous gold)
 *   for crisp contrast on dark canvas.
 */
const LIGHT_WEIGHT_COLORMAP: readonly string[] = [
  '#93C5FD',
  '#60A5FA',
  '#2563EB',
  '#3730A3',
  '#6D28D9',
  '#9F1239',
  '#4C1D42',
  '#0F172A',
];

const DARK_WEIGHT_COLORMAP: readonly string[] = [
  '#312E81',
  '#4F46E5',
  '#7C3AED',
  '#C026D3',
  '#EC4899',
  '#F97316',
  '#FACC15',
  '#FEF08A',
];

export function resolveUnfoldColormapHex(
  weight: number,
  theme: PlotThemeMode,
): string {
  const ramp = theme === 'dark' ? DARK_WEIGHT_COLORMAP : LIGHT_WEIGHT_COLORMAP;
  const w = clamp(Number.isFinite(weight) ? weight : 0, 0, 1);
  const idx = Math.min(ramp.length - 1, Math.floor(w * ramp.length));
  return ramp[idx]!;
}

function quantizeOpacityBin(
  weight: number,
  minWeight: number,
  binCount: number,
): { readonly bin: number; readonly opacity: number } {
  const span = Math.max(1e-6, 1 - minWeight);
  const t = clamp((weight - minWeight) / span, 0, 1);
  const bin = Math.min(binCount - 1, Math.floor(t * binCount));
  const denom = Math.max(1, binCount - 1);
  const opacity = round2(
    UNFOLD_OPACITY_MIN + (bin / denom) * (UNFOLD_OPACITY_MAX - UNFOLD_OPACITY_MIN),
  );
  return { bin, opacity };
}

function appendDoubleArcDot(
  parts: string[],
  cx: number,
  cy: number,
  radius: number,
): void {
  const r = Math.max(0.4, round2(radius));
  const rStr = fmt2(r);
  const dPos = fmt2(2 * r);
  const dNeg = fmt2(-2 * r);
  parts.push(
    `M ${fmt2(cx - r)} ${fmt2(cy)} a ${rStr} ${rStr} 0 1 0 ${dPos} 0 a ${rStr} ${rStr} 0 1 0 ${dNeg} 0`,
  );
}

interface UnfoldDotBucket {
  readonly opacityBin: number;
  readonly fillOpacity: number;
  readonly fill: string;
  readonly rgb: RgbColor;
  readonly parts: string[];
}

function rgbDistSq(a: RgbColor, b: RgbColor): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return dr * dr + dg * dg + db * db;
}

/**
 * Consolidate overflow buckets strictly within identical opacity bins using nearest
 * Euclidean RGB color matching so painter's Z-order is preserved and total paths
 * never exceed `MAX_UNFOLD_PATH_BUCKETS` (< 60).
 */
function consolidateUnfoldBuckets(
  buckets: readonly UnfoldDotBucket[],
  maxBuckets: number,
): UnfoldDotBucket[] {
  if (buckets.length <= maxBuckets) {
    return [...buckets];
  }

  const byBin = new Map<number, UnfoldDotBucket[]>();
  for (const b of buckets) {
    let list = byBin.get(b.opacityBin);
    if (!list) {
      list = [];
      byBin.set(b.opacityBin, list);
    }
    list.push(b);
  }

  const activeBins = Array.from(byBin.keys()).sort((a, b) => a - b);
  const quotas = new Map<number, number>();
  // Guarantee at least 1 bucket per active opacity bin first
  let remaining = Math.max(0, maxBuckets - activeBins.length);
  for (const bin of activeBins) {
    quotas.set(bin, 1);
  }

  // Distribute remaining budget proportionally to overflow bins (round-robin largest first)
  while (remaining > 0) {
    let bestBin = -1;
    let bestOverflow = 0;
    for (const bin of activeBins) {
      const listLen = byBin.get(bin)!.length;
      const curQuota = quotas.get(bin)!;
      const overflow = listLen - curQuota;
      if (overflow > bestOverflow) {
        bestOverflow = overflow;
        bestBin = bin;
      }
    }
    if (bestBin < 0) break;
    quotas.set(bestBin, quotas.get(bestBin)! + 1);
    remaining -= 1;
  }

  const consolidated: UnfoldDotBucket[] = [];
  for (const bin of activeBins) {
    const list = byBin.get(bin)!;
    const quota = quotas.get(bin) ?? 1;
    if (list.length <= quota) {
      consolidated.push(...list);
      continue;
    }

    // Keep the most populated color buckets in this opacity tier
    const sortedByCount = [...list].sort(
      (a, b) => b.parts.length - a.parts.length || a.fill.localeCompare(b.fill),
    );
    const kept: UnfoldDotBucket[] = sortedByCount.slice(0, quota).map((b) => ({
      ...b,
      parts: [...b.parts],
    }));

    for (let i = quota; i < sortedByCount.length; i++) {
      const orphan = sortedByCount[i]!;
      let nearestIdx = 0;
      let nearestDist = Number.POSITIVE_INFINITY;
      for (let j = 0; j < kept.length; j++) {
        const d = rgbDistSq(orphan.rgb, kept[j]!.rgb);
        if (d < nearestDist) {
          nearestDist = d;
          nearestIdx = j;
        }
      }
      const target = kept[nearestIdx]!;
      for (let p = 0; p < orphan.parts.length; p++) {
        target.parts.push(orphan.parts[p]!);
      }
    }
    consolidated.push(...kept);
  }

  return consolidated;
}

export interface BuildUnfoldedBandPanelParams {
  readonly bandFrame: PlotRect;
  readonly unfoldedBand: UnfoldedBandData;
  readonly projectedBand: ProjectedBandData | null;
  readonly activeGap: BandGapResult['overall'] | null;
  readonly eFermi: number;
  readonly energyRange: readonly [number, number];
  readonly axisBreak: PlotAxisBreakLayout;
  readonly energyToVerticalY: (eRel: number) => number;
  readonly isZeroEnergyVisible: boolean;
  readonly hasDosPanel: boolean;
  readonly spinDisplay: SpinDisplayFilter;
  readonly channels: readonly PlotProjectionChannel[];
  readonly theme: PlotThemeMode;
  readonly colors: PlotThemeColors;
  readonly labels: ResolvedPlotLabels;
  readonly fontScale: number;
  readonly showGapMarkers: boolean;
  readonly activeGapPairIndex: number;
  readonly energyTitleX: number;
  readonly unfoldMinWeight?: number;
  readonly unfoldPointScale?: number;
  readonly unfoldColorMode?: UnfoldingColorMode;
}

export interface BuildUnfoldedBandPanelResult {
  readonly panel: PlotBandPanelLayout;
  readonly legendItems: readonly PlotLegendItem[];
}

export function buildUnfoldedBandPanelLayout(
  params: BuildUnfoldedBandPanelParams,
): BuildUnfoldedBandPanelResult {
  const {
    bandFrame,
    unfoldedBand,
    projectedBand,
    activeGap,
    eFermi,
    energyRange,
    axisBreak,
    energyToVerticalY,
    isZeroEnergyVisible,
    hasDosPanel,
    spinDisplay,
    channels,
    theme,
    colors,
    labels,
    fontScale,
    showGapMarkers,
    activeGapPairIndex,
    energyTitleX,
  } = params;

  const [eMin, eMax] = energyRange;
  const kMin = unfoldedBand.kDistances[0] ?? 0;
  const kMaxRaw = unfoldedBand.kDistances[unfoldedBand.nPrimKpoints - 1] ?? 1;
  const kMax = kMaxRaw > kMin + 1e-9 ? kMaxRaw : kMin + 1;
  const kSpan = kMax - kMin;

  const kToX = (kDist: number): number =>
    bandFrame.x + ((kDist - kMin) / kSpan) * bandFrame.width;

  const yTicks = generateEnergyAxisTicks(energyRange, axisBreak, energyToVerticalY);
  const kTicks: PlotKTick[] = unfoldedBand.ticks.map((tick) => ({
    kDist: tick.kDist,
    x: round2(kToX(tick.kDist)),
    label: tick.label,
    isDiscontinuity: tick.isDiscontinuity,
  }));

  const fermiY = isZeroEnergyVisible ? round2(energyToVerticalY(0)) : null;

  const bandSpins = activeSpinsFor(unfoldedBand.spinMode, spinDisplay);
  const minWeight = clamp(
    params.unfoldMinWeight ?? DEFAULT_UNFOLD_MIN_WEIGHT,
    0,
    1,
  );
  const pointScale = clamp(
    params.unfoldPointScale ?? DEFAULT_UNFOLD_POINT_SCALE,
    0.3,
    3.0,
  );

  // Supercell PROCAR compatibility only requires nBands match (k-points are mapped via primToSuperKIndex)
  const hasCompatibleProcar =
    projectedBand !== null && projectedBand.nBands === unfoldedBand.nSuperBands;
  const matchedProcarChannels = hasCompatibleProcar
    ? matchChannelsToDataset(
        channels,
        projectedBand.speciesNames,
        projectedBand.orbitalLabels,
      )
    : [];
  const canUseProjected = hasCompatibleProcar && matchedProcarChannels.length > 0;

  const requestedColorMode: UnfoldingColorMode =
    params.unfoldColorMode ?? (canUseProjected ? 'projected' : 'monochrome');
  const effectiveColorMode: UnfoldingColorMode =
    requestedColorMode === 'projected' && !canUseProjected
      ? 'monochrome'
      : requestedColorMode;

  const cullMin = eMin - BAND_CULL_MARGIN_EV;
  const cullMax = eMax + BAND_CULL_MARGIN_EV;

  const opacityBinCount =
    effectiveColorMode === 'projected'
      ? PROJECTED_OPACITY_BINS
      : MONO_COLORMAP_OPACITY_BINS;

  const neutralRgb = parseHexToRgb(colors.bandNeutral);
  const bucketMap = new Map<string, UnfoldDotBucket>();
  const renderedBandKeys = new Set<string>();
  const nSuperBands = unfoldedBand.nSuperBands;
  const nPrimKpoints = unfoldedBand.nPrimKpoints;

  for (const spin of bandSpins) {
    const energies =
      spin === 'down' && unfoldedBand.energiesDown
        ? unfoldedBand.energiesDown
        : unfoldedBand.energiesUp;
    const weights =
      spin === 'down' && unfoldedBand.weightsDown
        ? unfoldedBand.weightsDown
        : unfoldedBand.weightsUp;
    const procarWeights =
      effectiveColorMode === 'projected' && projectedBand
        ? spin === 'down' && projectedBand.weightsDown
          ? projectedBand.weightsDown
          : projectedBand.weightsUp
        : null;
    const nOrb = projectedBand?.orbitalLabels.length ?? 0;
    const monoHex =
      spin === 'down' && unfoldedBand.spinMode === 2
        ? colors.bandDownStroke
        : colors.bandUpStroke;

    for (let k = 0; k < nPrimKpoints; k++) {
      const cx = kToX(unfoldedBand.kDistances[k] ?? 0);
      const superK = unfoldedBand.primToSuperKIndex[k] ?? -1;
      const validSuperK =
        procarWeights !== null &&
        projectedBand !== null &&
        superK >= 0 &&
        superK < projectedBand.nKpoints;

      for (let b = 0; b < nSuperBands; b++) {
        const idx = getBandValueIndex(k, b, nSuperBands);
        const rawWeight = weights[idx] ?? 0;
        if (!Number.isFinite(rawWeight) || rawWeight < minWeight) {
          continue;
        }

        const eRel = (energies[idx] ?? 0) - eFermi;
        if (!Number.isFinite(eRel) || eRel < cullMin || eRel > cullMax) {
          continue;
        }
        if (
          axisBreak.enabled &&
          eRel > axisBreak.lowCutEv &&
          eRel < axisBreak.highCutEv
        ) {
          continue;
        }

        const wClamped = clamp(rawWeight, 0, 1);
        const cy = energyToVerticalY(eRel);
        const radius =
          (UNFOLD_RADIUS_MIN +
            (UNFOLD_RADIUS_MAX - UNFOLD_RADIUS_MIN) *
              Math.pow(wClamped, UNFOLD_RADIUS_GAMMA)) *
          pointScale;

        const { bin, opacity } = quantizeOpacityBin(
          wClamped,
          minWeight,
          opacityBinCount,
        );

        let fillHex: string;
        if (effectiveColorMode === 'weight-colormap') {
          fillHex = resolveUnfoldColormapHex(wClamped, theme);
        } else if (effectiveColorMode === 'projected' && validSuperK && procarWeights && projectedBand) {
          let sumW = 0;
          let mixR = 0;
          let mixG = 0;
          let mixB = 0;
          for (let c = 0; c < matchedProcarChannels.length; c++) {
            const matcher = matchedProcarChannels[c]!;
            const pw = sumProjectedWeight(
              procarWeights,
              matcher,
              superK,
              b,
              nOrb,
              projectedBand.nKpoints,
              projectedBand.nBands,
            );
            if (pw > 1e-6) {
              sumW += pw;
              mixR += pw * matcher.rgb.r;
              mixG += pw * matcher.rgb.g;
              mixB += pw * matcher.rgb.b;
            }
          }
          if (sumW > 1e-5) {
            const normR = mixR / sumW;
            const normG = mixG / sumW;
            const normB = mixB / sumW;
            const alpha = clamp(sumW / 0.25, 0, 1);
            const finalR = neutralRgb.r * (1 - alpha) + normR * alpha;
            const finalG = neutralRgb.g * (1 - alpha) + normG * alpha;
            const finalB = neutralRgb.b * (1 - alpha) + normB * alpha;
            fillHex = rgbToQuantizedHex(
              finalR,
              finalG,
              finalB,
              PROJECTED_RGB_QUANT_STEP,
            );
          } else {
            fillHex = colors.bandNeutral;
          }
        } else if (effectiveColorMode === 'projected') {
          fillHex = colors.bandNeutral;
        } else {
          fillHex = monoHex;
        }

        const bucketKey = `${bin}|${fillHex}`;
        let bucket = bucketMap.get(bucketKey);
        if (!bucket) {
          bucket = {
            opacityBin: bin,
            fillOpacity: opacity,
            fill: fillHex,
            rgb: parseHexToRgb(fillHex),
            parts: [],
          };
          bucketMap.set(bucketKey, bucket);
        }

        appendDoubleArcDot(bucket.parts, cx, cy, radius);
        renderedBandKeys.add(`${spin}:${b}`);
      }
    }
  }

  const consolidated = consolidateUnfoldBuckets(
    Array.from(bucketMap.values()),
    MAX_UNFOLD_PATH_BUCKETS,
  );
  // Strict low-to-high opacity painter's Z-order so high-weight principal bands stay on top
  consolidated.sort(
    (a, b) =>
      a.opacityBin - b.opacityBin ||
      a.fillOpacity - b.fillOpacity ||
      a.fill.localeCompare(b.fill),
  );

  const batchedUnfoldDots: PlotBatchedFillPath[] = consolidated.map((bucket, idx) => ({
    id: `unfold-dots-${idx}`,
    d: bucket.parts.join(' '),
    fill: bucket.fill,
    fillOpacity: bucket.fillOpacity,
  }));

  // Legend items integrated cleanly into existing legend box (font sizes clamped >= 13)
  const legendItems: PlotLegendItem[] = [];
  if (effectiveColorMode === 'weight-colormap') {
    legendItems.push(
      {
        id: 'unfold-weight-high',
        label: 'P = 1.0',
        color: resolveUnfoldColormapHex(1.0, theme),
        dashed: false,
        kind: 'swatch',
      },
      {
        id: 'unfold-weight-mid',
        label: 'P = 0.5',
        color: resolveUnfoldColormapHex(0.5, theme),
        dashed: false,
        kind: 'swatch',
      },
      {
        id: 'unfold-weight-low',
        label: 'P = 0.1',
        color: resolveUnfoldColormapHex(0.1, theme),
        dashed: false,
        kind: 'swatch',
      },
    );
  } else if (effectiveColorMode === 'projected') {
    if (!hasDosPanel) {
      for (const matcher of matchedProcarChannels) {
        legendItems.push({
          id: `ch-${matcher.channel.id}`,
          label: matcher.channel.label,
          color: matcher.channel.color,
          dashed: false,
          kind: 'swatch',
        });
      }
    }
  } else if (unfoldedBand.spinMode === 2) {
    if (bandSpins.includes('up')) {
      legendItems.push({
        id: 'spin-up',
        label: labels.spinUpLabel,
        color: colors.bandUpStroke,
        dashed: false,
        kind: 'swatch',
      });
    }
    if (bandSpins.includes('down')) {
      legendItems.push({
        id: 'spin-down',
        label: labels.spinDownLabel,
        color: colors.bandDownStroke,
        dashed: false,
        kind: 'swatch',
      });
    }
  }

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

  const { clipRects, breakMarks } = buildPanelClipAndBreakMarks(
    bandFrame,
    true,
    axisBreak,
  );

  const effectiveProjectionStyle: BandProjectionStyle =
    effectiveColorMode === 'projected' ? 'colorline' : 'plain';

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
      totalBandCount: nSuperBands * bandSpins.length,
      renderedBandCount: renderedBandKeys.size,
      curves: [],
      batchedCurves: [],
      colorlineSegments: [],
      batchedColorlinePaths: [],
      fatbandRibbons: [],
      isUnfolded: true,
      batchedUnfoldDots,
      gapAnnotation,
      energyAxisTitle: labels.energyAxisTitle,
      energyTitleX: round2(energyTitleX),
      energyTitleY: round2(bandFrame.y + bandFrame.height * 0.5),
    },
    legendItems,
  };
}
