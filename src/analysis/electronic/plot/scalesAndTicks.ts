/**
 * Pure numeric formatting, Heckbert nice ticks, viewBox sizing, energy bounds,
 * +/-8 eV fine energy slider tracks, dual-range clamping, broken energy axis
 * mapping/inversion, and SVG path string helpers.
 *
 * Pure TypeScript: zero React, DOM, Three.js, Node, or WASM dependencies.
 */
import type { BandGapResult, BandStructureData, DosData, FermiSource } from '../types';
import type { UnfoldedBandData } from '../unfolding/types';
import type {
  AxisBreakStatusReason,
  AxisTitleSegment,
  EnergySliderTrackMode,
  EnergySliderTrackResult,
  PlotAxisBreakLayout,
  PlotAxisBreakMark,
  PlotAxisTick,
  PlotLayoutMode,
  PlotRect,
  ResolvedPlotLayoutMode,
  SpinDisplayFilter,
} from './types';

export const BAND_CULL_MARGIN_EV = 0.5;
export const MAJOR_TICK_LEN = 6;
export const MINOR_TICK_LEN = 3.5;
export const MIN_SVG_FONT_SIZE = 13;
const DEFAULT_FINE_ENERGY_HALF_SPAN_EV = 8;

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function fmt2(n: number): string {
  const r = round2(n);
  return Object.is(r, -0) ? '0' : String(r);
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function normalizeZero(v: number): number {
  return Math.abs(v) < 1e-10 ? 0 : v;
}

function formatTickLabel(value: number): string {
  const clean = normalizeZero(value);
  if (Math.abs(clean - Math.round(clean)) < 1e-6) {
    return String(Math.round(clean));
  }
  const fixed2 = clean.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return fixed2 === '-0' ? '0' : fixed2;
}

export function niceNumber(range: number, round: boolean): number {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const exponent = Math.floor(Math.log10(range));
  const fraction = range / Math.pow(10, exponent);
  let niceFraction: number;
  if (round) {
    if (fraction < 1.5) niceFraction = 1;
    else if (fraction < 3) niceFraction = 2;
    else if (fraction < 7) niceFraction = 5;
    else niceFraction = 10;
  } else {
    if (fraction <= 1) niceFraction = 1;
    else if (fraction <= 2) niceFraction = 2;
    else if (fraction <= 5) niceFraction = 5;
    else niceFraction = 10;
  }
  return niceFraction * Math.pow(10, exponent);
}

/**
 * Generate clean major and minor axis ticks using Heckbert Nice Numbers.
 */
export function generateNiceAxisTicks(
  minVal: number,
  maxVal: number,
  targetMajorCount: number,
  toCoord: (v: number) => number,
  options?: { readonly absLabels?: boolean },
): PlotAxisTick[] {
  const span = maxVal - minVal;
  if (!Number.isFinite(span) || span <= 1e-12) {
    const clean = normalizeZero(minVal);
    return [
      {
        value: clean,
        coord: round2(toCoord(clean)),
        label: formatTickLabel(options?.absLabels ? Math.abs(clean) : clean),
        isMajor: true,
      },
    ];
  }

  const step = niceNumber(span / Math.max(2, targetMajorCount), true);
  const eps = step * 1e-4;
  const firstMajor = Math.ceil((minVal - eps) / step) * step;
  const ticks: PlotAxisTick[] = [];
  const majorValues: number[] = [];

  for (let v = firstMajor; v <= maxVal + eps; v += step) {
    const clean = normalizeZero(v);
    if (clean < minVal - eps || clean > maxVal + eps) continue;
    majorValues.push(clean);
    ticks.push({
      value: clean,
      coord: round2(toCoord(clean)),
      label: formatTickLabel(options?.absLabels ? Math.abs(clean) : clean),
      isMajor: true,
    });
  }

  // Minor subdivision: 2 sub-intervals (1 midpoint tick) for clean journal appearance
  const minorStep = step / 2;
  const firstMinor = Math.ceil((minVal - eps) / minorStep) * minorStep;
  for (let v = firstMinor; v <= maxVal + eps; v += minorStep) {
    const clean = normalizeZero(v);
    if (clean < minVal - eps || clean > maxVal + eps) continue;
    const isMajor = majorValues.some((m) => Math.abs(m - clean) < minorStep * 0.25);
    if (isMajor) continue;
    ticks.push({
      value: clean,
      coord: round2(toCoord(clean)),
      label: '',
      isMajor: false,
    });
  }

  ticks.sort((a, b) => a.value - b.value);
  return ticks;
}

export function resolveEnergyRange(
  requested: readonly [number, number] | undefined,
  bandData: BandStructureData | null,
  dosData: DosData | null,
  eFermi: number,
  unfoldedBand?: UnfoldedBandData | null,
): readonly [number, number] {
  const reqMin = requested ? Math.min(requested[0], requested[1]) : -4;
  const reqMax = requested ? Math.max(requested[0], requested[1]) : 4;
  const safeReq: readonly [number, number] =
    Number.isFinite(reqMin) && Number.isFinite(reqMax) && reqMax - reqMin > 1e-4
      ? [reqMin, reqMax]
      : [-4, 4];

  // If explicitly passed by caller, honor it strictly
  if (requested !== undefined) {
    return safeReq;
  }

  // For default [-4, 4], check whether any data intersects the window; otherwise auto-fit
  let dataMin = Number.POSITIVE_INFINITY;
  let dataMax = Number.NEGATIVE_INFINITY;
  let hasPointInDefault = false;

  const scanEnergies = (arr: Float64Array | null | undefined) => {
    if (!arr) return;
    for (let i = 0; i < arr.length; i++) {
      const e = (arr[i] ?? 0) - eFermi;
      if (e < dataMin) dataMin = e;
      if (e > dataMax) dataMax = e;
      if (e >= safeReq[0] && e <= safeReq[1]) hasPointInDefault = true;
    }
  };

  if (unfoldedBand && unfoldedBand.nPrimKpoints > 0 && unfoldedBand.nSuperBands > 0) {
    scanEnergies(unfoldedBand.energiesUp);
    scanEnergies(unfoldedBand.energiesDown);
  } else if (bandData) {
    scanEnergies(bandData.energiesUp);
    scanEnergies(bandData.energiesDown);
  }

  if (dosData) {
    for (let i = 0; i < dosData.nGrid; i++) {
      const e = (dosData.energies[i] ?? 0) - eFermi;
      if (e < dataMin) dataMin = e;
      if (e > dataMax) dataMax = e;
      if (e >= safeReq[0] && e <= safeReq[1]) hasPointInDefault = true;
    }
  }

  if (hasPointInDefault || !Number.isFinite(dataMin) || !Number.isFinite(dataMax)) {
    return safeReq;
  }

  const span = Math.max(1, dataMax - dataMin);
  const pad = span * 0.08;
  return [round2(dataMin - pad), round2(dataMax + pad)];
}

/**
 * Compute clean relative energy bounds [min, max] (eV) covering the loaded
 * band/DOS dataset for Dual-Thumb Range Slider limits, alongside the default
 * smart energy window.
 */
export function computeElectronicDataBounds(
  bandData: BandStructureData | null,
  dosData: DosData | null,
  eFermi: number | null,
  unfoldedBand?: UnfoldedBandData | null,
): {
  readonly energyBounds: readonly [number, number];
  readonly defaultEnergyRange: readonly [number, number];
} {
  const ef =
    typeof eFermi === 'number' && Number.isFinite(eFermi)
      ? eFermi
      : dosData !== null && Number.isFinite(dosData.eFermi)
        ? dosData.eFermi
        : 0;
  const defaultEnergyRange = resolveEnergyRange(undefined, bandData, dosData, ef, unfoldedBand);

  let rawMin = Number.POSITIVE_INFINITY;
  let rawMax = Number.NEGATIVE_INFINITY;

  const scanArr = (arr: Float64Array | null | undefined) => {
    if (!arr) return;
    for (let i = 0; i < arr.length; i++) {
      const e = (arr[i] ?? 0) - ef;
      if (e < rawMin) rawMin = e;
      if (e > rawMax) rawMax = e;
    }
  };

  if (unfoldedBand && unfoldedBand.nPrimKpoints > 0 && unfoldedBand.nSuperBands > 0) {
    scanArr(unfoldedBand.energiesUp);
    scanArr(unfoldedBand.energiesDown);
  } else if (bandData && bandData.nKpoints > 0 && bandData.nBands > 0) {
    scanArr(bandData.energiesUp);
    scanArr(bandData.energiesDown);
  }

  if (dosData && dosData.nGrid > 0) {
    for (let i = 0; i < dosData.nGrid; i++) {
      const e = (dosData.energies[i] ?? 0) - ef;
      if (e < rawMin) rawMin = e;
      if (e > rawMax) rawMax = e;
    }
  }

  if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax) || rawMax - rawMin < 0.5) {
    return {
      energyBounds: [-12, 12],
      defaultEnergyRange,
    };
  }

  // Round cleanly to 0.5 eV steps and guarantee bounds enclose the default window
  const boundMin = Math.min(Math.floor(rawMin * 2) / 2, Math.floor(defaultEnergyRange[0] * 2) / 2);
  const boundMax = Math.max(Math.ceil(rawMax * 2) / 2, Math.ceil(defaultEnergyRange[1] * 2) / 2);

  if (boundMax - boundMin < 1.0) {
    const mid = round2((boundMin + boundMax) * 0.5);
    return {
      energyBounds: [round2(mid - 2), round2(mid + 2)],
      defaultEnergyRange,
    };
  }

  return {
    energyBounds: [round2(boundMin), round2(boundMax)],
    defaultEnergyRange,
  };
}

/**
 * Resolve the effective energy-window DualRangeSlider track bounds.
 *
 * Defaults to a symmetric 0 eV-centered fine range `[-8, +8]` eV (clamped symmetrically
 * when the dataset itself is narrower) so the default `-4 to +4 eV` window sits cleanly
 * centered at 25% to 75% of the track for high-precision 0.1 eV adjustment. Automatically
 * expands to full dataset bounds whenever the active or locked energy window exceeds
 * the symmetric fine limits.
 */
export function resolveEnergySliderTrack(
  energyBounds: readonly [number, number],
  currentWindow: readonly [number, number],
  preferredMode: EnergySliderTrackMode = 'fine',
  fineHalfSpanCap: number = DEFAULT_FINE_ENERGY_HALF_SPAN_EV,
  minGap: number = 0.5,
): EnergySliderTrackResult {
  const fullMin = round2(Math.min(energyBounds[0], energyBounds[1]));
  const fullMax = round2(Math.max(energyBounds[0], energyBounds[1]));
  const fullBounds: readonly [number, number] = [fullMin, fullMax];

  const safeCap = Number.isFinite(fineHalfSpanCap) && fineHalfSpanCap > 0
    ? fineHalfSpanCap
    : DEFAULT_FINE_ENERGY_HALF_SPAN_EV;
  const safeMinGap = Number.isFinite(minGap) && minGap > 0 ? minGap : 0.5;

  let fineHalfSpan: number | null = null;
  let fineBounds: readonly [number, number] | null = null;

  if (fullMin < 0 && fullMax > 0) {
    const rawHalf = Math.min(safeCap, Math.abs(fullMin), fullMax);
    const quantizedHalf = rawHalf >= 1 ? Math.floor(rawHalf * 2) / 2 : round2(rawHalf);
    if (quantizedHalf * 2 >= safeMinGap) {
      fineHalfSpan = round2(quantizedHalf);
      fineBounds = [round2(-quantizedHalf), round2(quantizedHalf)];
    }
  }

  const canUseFine = fineBounds !== null;
  const canExpandFull =
    canUseFine &&
    fineBounds !== null &&
    (fullMin < fineBounds[0] - 1e-6 || fullMax > fineBounds[1] + 1e-6);

  const winMin = Math.min(currentWindow[0], currentWindow[1]);
  const winMax = Math.max(currentWindow[0], currentWindow[1]);
  const exceedsFine =
    fineBounds !== null &&
    (winMin < fineBounds[0] - 1e-6 || winMax > fineBounds[1] + 1e-6);

  const isAutoExpanded = canUseFine && exceedsFine;
  const mode: EnergySliderTrackMode =
    !canUseFine || exceedsFine || preferredMode === 'full' ? 'full' : 'fine';
  const trackBounds = mode === 'fine' && fineBounds ? fineBounds : fullBounds;

  return {
    mode,
    trackBounds,
    fineBounds,
    fineHalfSpan,
    canUseFine,
    canExpandFull,
    isAutoExpanded,
  };
}

/**
 * Clamp a dual-thumb range [minVal, maxVal] strictly inside [boundMin, boundMax]
 * while preserving a minimum non-crossover gap.
 */
export function clampDualRange(
  minVal: number,
  maxVal: number,
  boundMin: number,
  boundMax: number,
  minGap: number,
  activeThumb?: 'min' | 'max',
): readonly [number, number] {
  const safeBoundMin = Number.isFinite(boundMin) ? boundMin : -12;
  const safeBoundMax =
    Number.isFinite(boundMax) && boundMax > safeBoundMin ? boundMax : safeBoundMin + 1;
  const safeGap = Math.min(Math.max(0.01, minGap), (safeBoundMax - safeBoundMin) * 0.5);

  let lo = clamp(Number.isFinite(minVal) ? minVal : safeBoundMin, safeBoundMin, safeBoundMax);
  let hi = clamp(Number.isFinite(maxVal) ? maxVal : safeBoundMax, safeBoundMin, safeBoundMax);

  if (activeThumb === 'min') {
    lo = Math.min(lo, hi - safeGap);
    if (lo < safeBoundMin) {
      lo = safeBoundMin;
      hi = Math.min(safeBoundMax, lo + safeGap);
    }
  } else if (activeThumb === 'max') {
    hi = Math.max(hi, lo + safeGap);
    if (hi > safeBoundMax) {
      hi = safeBoundMax;
      lo = Math.max(safeBoundMin, hi - safeGap);
    }
  } else {
    if (lo > hi) {
      const tmp = lo;
      lo = hi;
      hi = tmp;
    }
    if (hi - lo < safeGap) {
      const mid = clamp((lo + hi) * 0.5, safeBoundMin + safeGap * 0.5, safeBoundMax - safeGap * 0.5);
      lo = mid - safeGap * 0.5;
      hi = mid + safeGap * 0.5;
    }
  }

  return [round2(lo), round2(hi)];
}

export function buildPolylinePath(points: readonly (readonly [number, number])[]): string {
  if (points.length === 0) return '';
  let d = `M ${fmt2(points[0]![0])} ${fmt2(points[0]![1])}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${fmt2(points[i]![0])} ${fmt2(points[i]![1])}`;
  }
  return d;
}

export function computeResolvedLayoutMode(
  requested: PlotLayoutMode,
  hasBand: boolean,
  hasDos: boolean,
): ResolvedPlotLayoutMode {
  if (requested === 'band' && hasBand) return 'band';
  if (requested === 'dos' && hasDos) return 'dos';
  if (requested === 'linked' && hasBand && hasDos) return 'linked';
  if (hasBand && hasDos) return 'linked';
  if (hasBand) return 'band';
  return 'dos';
}

export function activeSpinsFor(
  spinMode: 1 | 2,
  filter: SpinDisplayFilter,
): readonly ('up' | 'down')[] {
  if (spinMode === 1) return ['up'];
  if (filter === 'up') return ['up'];
  if (filter === 'down') return ['down'];
  return ['up', 'down'];
}

export function resolveAxisBreakLayout(input: {
  readonly requestSkipGap: boolean;
  readonly activeGap: BandGapResult['overall'] | null;
  readonly eFermi: number;
  readonly energyRange: readonly [number, number];
  readonly isVerticalEnergyAxis: boolean;
  readonly axisOriginPx: number;
  readonly axisSpanPx: number;
}): PlotAxisBreakLayout {
  const [eMin, eMax] = input.energyRange;
  const disabled = (statusReason: AxisBreakStatusReason): PlotAxisBreakLayout => ({
    enabled: false,
    statusReason,
    lowCutEv: 0,
    highCutEv: 0,
    breakGapPx: 0,
    breakCoordStart: 0,
    breakCoordEnd: 0,
    valenceShare: 0.5,
    conductionShare: 0.5,
  });

  if (!input.requestSkipGap) {
    return disabled('off');
  }
  const gap = input.activeGap;
  if (!gap) {
    return disabled('no-gap-data');
  }
  if (gap.isMetal || !gap.vbm || !gap.cbm || gap.gapEv <= 0) {
    return disabled('metal');
  }

  const vbmRel = gap.vbm.energy - input.eFermi;
  const cbmRel = gap.cbm.energy - input.eFermi;
  const padEv = clamp(gap.gapEv * 0.12, 0.12, 0.25);
  const lowCutEv = round2(vbmRel + padEv);
  const highCutEv = round2(cbmRel - padEv);

  if (highCutEv - lowCutEv < 0.35) {
    return disabled('gap-too-narrow');
  }
  if (lowCutEv - eMin < 0.25 || eMax - highCutEv < 0.25) {
    return disabled('out-of-window');
  }

  const dEv = lowCutEv - eMin;
  const dEc = eMax - highCutEv;
  const conductionShare = round2(clamp(dEc / (dEv + dEc), 0.25, 0.75));
  const valenceShare = round2(1 - conductionShare);
  const breakGapPx = 18;
  const usableSpan = Math.max(40, input.axisSpanPx - breakGapPx);

  let breakCoordStart: number;
  let breakCoordEnd: number;
  if (input.isVerticalEnergyAxis) {
    const condH = round2(usableSpan * conductionShare);
    breakCoordStart = round2(input.axisOriginPx + condH);
    breakCoordEnd = round2(breakCoordStart + breakGapPx);
  } else {
    const valW = round2(usableSpan * valenceShare);
    breakCoordStart = round2(input.axisOriginPx + valW);
    breakCoordEnd = round2(breakCoordStart + breakGapPx);
  }

  return {
    enabled: true,
    statusReason: 'active',
    lowCutEv,
    highCutEv,
    breakGapPx,
    breakCoordStart,
    breakCoordEnd,
    valenceShare,
    conductionShare,
  };
}

export function mapEnergyToAxisCoord(
  eRel: number,
  frame: PlotRect,
  isVerticalEnergyAxis: boolean,
  energyRange: readonly [number, number],
  axisBreak: PlotAxisBreakLayout,
): number {
  const [eMin, eMax] = energyRange;
  if (!axisBreak.enabled) {
    const t = (eRel - eMin) / Math.max(1e-9, eMax - eMin);
    if (isVerticalEnergyAxis) {
      return frame.y + frame.height * (1 - t);
    }
    return frame.x + frame.width * t;
  }

  const { lowCutEv, highCutEv, breakCoordStart, breakCoordEnd } = axisBreak;
  const dEv = Math.max(1e-6, lowCutEv - eMin);
  const dEc = Math.max(1e-6, eMax - highCutEv);
  const dGap = Math.max(1e-6, highCutEv - lowCutEv);

  if (isVerticalEnergyAxis) {
    const condH = Math.max(1, breakCoordStart - frame.y);
    const valH = Math.max(1, frame.y + frame.height - breakCoordEnd);
    const gapH = Math.max(1, breakCoordEnd - breakCoordStart);
    if (eRel >= highCutEv) {
      return breakCoordStart - ((eRel - highCutEv) / dEc) * condH;
    }
    if (eRel <= lowCutEv) {
      return frame.y + frame.height - ((eRel - eMin) / dEv) * valH;
    }
    return breakCoordEnd - ((eRel - lowCutEv) / dGap) * gapH;
  }

  const valW = Math.max(1, breakCoordStart - frame.x);
  const condW = Math.max(1, frame.x + frame.width - breakCoordEnd);
  const gapW = Math.max(1, breakCoordEnd - breakCoordStart);
  if (eRel <= lowCutEv) {
    return frame.x + ((eRel - eMin) / dEv) * valW;
  }
  if (eRel >= highCutEv) {
    return breakCoordEnd + ((eRel - highCutEv) / dEc) * condW;
  }
  return breakCoordStart + ((eRel - lowCutEv) / dGap) * gapW;
}

export function invertAxisCoordToEnergy(
  coord: number,
  frame: PlotRect,
  isVerticalEnergyAxis: boolean,
  energyRange: readonly [number, number],
  axisBreak: PlotAxisBreakLayout,
): number {
  const [eMin, eMax] = energyRange;
  if (!axisBreak.enabled) {
    if (isVerticalEnergyAxis) {
      return eMin + (1 - (coord - frame.y) / Math.max(1, frame.height)) * (eMax - eMin);
    }
    return eMin + ((coord - frame.x) / Math.max(1, frame.width)) * (eMax - eMin);
  }

  const { lowCutEv, highCutEv, breakCoordStart, breakCoordEnd } = axisBreak;
  const breakMid = 0.5 * (breakCoordStart + breakCoordEnd);

  if (isVerticalEnergyAxis) {
    const condH = Math.max(1, breakCoordStart - frame.y);
    const valH = Math.max(1, frame.y + frame.height - breakCoordEnd);
    if (coord <= breakCoordStart) {
      return highCutEv + ((breakCoordStart - coord) / condH) * (eMax - highCutEv);
    }
    if (coord >= breakCoordEnd) {
      return eMin + ((frame.y + frame.height - coord) / valH) * (lowCutEv - eMin);
    }
    return coord < breakMid ? highCutEv : lowCutEv;
  }

  const valW = Math.max(1, breakCoordStart - frame.x);
  const condW = Math.max(1, frame.x + frame.width - breakCoordEnd);
  if (coord <= breakCoordStart) {
    return eMin + ((coord - frame.x) / valW) * (lowCutEv - eMin);
  }
  if (coord >= breakCoordEnd) {
    return highCutEv + ((coord - breakCoordEnd) / condW) * (eMax - highCutEv);
  }
  return coord < breakMid ? lowCutEv : highCutEv;
}

export function generateEnergyAxisTicks(
  energyRange: readonly [number, number],
  axisBreak: PlotAxisBreakLayout,
  toCoord: (eRel: number) => number,
): PlotAxisTick[] {
  const [eMin, eMax] = energyRange;
  if (!axisBreak.enabled) {
    return generateNiceAxisTicks(eMin, eMax, 6, toCoord);
  }

  const valenceTarget = Math.max(2, Math.round(6 * axisBreak.valenceShare));
  const conductionTarget = Math.max(2, Math.round(6 * axisBreak.conductionShare));
  const valTicks = generateNiceAxisTicks(
    eMin,
    axisBreak.lowCutEv,
    valenceTarget,
    toCoord,
  );
  const condTicks = generateNiceAxisTicks(
    axisBreak.highCutEv,
    eMax,
    conductionTarget,
    toCoord,
  );

  const minBreakClearancePx = 9;
  const combined = [...valTicks, ...condTicks].filter(
    (tick) =>
      Math.abs(tick.coord - axisBreak.breakCoordStart) >= minBreakClearancePx &&
      Math.abs(tick.coord - axisBreak.breakCoordEnd) >= minBreakClearancePx,
  );
  combined.sort((a, b) => a.value - b.value);
  return combined;
}

export function buildPanelClipAndBreakMarks(
  frame: PlotRect,
  isVerticalEnergyAxis: boolean,
  axisBreak: PlotAxisBreakLayout,
): {
  readonly clipRects: readonly PlotRect[];
  readonly breakMarks: readonly PlotAxisBreakMark[];
} {
  if (!axisBreak.enabled) {
    return {
      clipRects: [frame],
      breakMarks: [],
    };
  }

  if (isVerticalEnergyAxis) {
    const condRect: PlotRect = {
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: round2(Math.max(1, axisBreak.breakCoordStart - frame.y)),
    };
    const valRect: PlotRect = {
      x: frame.x,
      y: axisBreak.breakCoordEnd,
      width: frame.width,
      height: round2(Math.max(1, frame.y + frame.height - axisBreak.breakCoordEnd)),
    };
    const midY = round2(0.5 * (axisBreak.breakCoordStart + axisBreak.breakCoordEnd));
    return {
      clipRects: [condRect, valRect],
      breakMarks: [
        { x: frame.x, y: midY, orientation: 'vertical-axis' },
        { x: round2(frame.x + frame.width), y: midY, orientation: 'vertical-axis' },
      ],
    };
  }

  const valRect: PlotRect = {
    x: frame.x,
    y: frame.y,
    width: round2(Math.max(1, axisBreak.breakCoordStart - frame.x)),
    height: frame.height,
  };
  const condRect: PlotRect = {
    x: axisBreak.breakCoordEnd,
    y: frame.y,
    width: round2(Math.max(1, frame.x + frame.width - axisBreak.breakCoordEnd)),
    height: frame.height,
  };
  const midX = round2(0.5 * (axisBreak.breakCoordStart + axisBreak.breakCoordEnd));
  return {
    clipRects: [valRect, condRect],
    breakMarks: [
      { x: midX, y: frame.y, orientation: 'horizontal-axis' },
      { x: midX, y: round2(frame.y + frame.height), orientation: 'horizontal-axis' },
    ],
  };
}

/**
 * Resolve energy axis title with four-tier priority:
 * 1. Non-empty custom `override` (after trim)
 * 2. Automatic `'E - E_VBM (eV)'` when `fermiSource === 'vbm'`
 * 3. Absolute energy label (`absoluteFallbackLabel` or `'Absolute Energy (eV)'`) when `hasFermi === false`
 * 4. Non-empty `fallbackLabel` (after trim) or `'E - E_F (eV)'`
 */
export function resolveEnergyAxisTitle(params: {
  readonly override?: string;
  readonly fermiSource?: FermiSource | null;
  readonly hasFermi?: boolean;
  readonly fallbackLabel?: string;
  readonly absoluteFallbackLabel?: string;
}): string {
  const trimmedOverride = params.override?.trim();
  if (trimmedOverride) return trimmedOverride;
  if (params.fermiSource === 'vbm') return 'E - E_VBM (eV)';
  if (params.hasFermi === false) {
    const trimmedAbsolute = params.absoluteFallbackLabel?.trim();
    return trimmedAbsolute || 'Absolute Energy (eV)';
  }
  const trimmedFallback = params.fallbackLabel?.trim();
  return trimmedFallback || 'E - E_F (eV)';
}

/**
 * Compute subscript `<tspan>` font size strictly clamped >= 13px (ADR-039).
 */
export function computeSubscriptFontSize(axisTitleFontSize: number): number {
  const safeBase = Number.isFinite(axisTitleFontSize)
    ? axisTitleFontSize
    : MIN_SVG_FONT_SIZE;
  return Math.max(MIN_SVG_FONT_SIZE, Math.round(safeBase * 0.82));
}

function isWordSubscriptChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) // a-z
  );
}

/**
 * Parse inline subscript syntax (`E_F`, `E_VBM`, `E_{VBM}`) into flat segments
 * shared between the standalone SVG serializer and interactive React SVG layer (ADR-035).
 */
export function parseAxisTitleSegments(title: string): readonly AxisTitleSegment[] {
  if (!title) return [];
  const segments: AxisTitleSegment[] = [];
  let plainBuf = '';

  const flushPlain = (): void => {
    if (plainBuf.length > 0) {
      segments.push({ text: plainBuf, subscript: false });
      plainBuf = '';
    }
  };

  let i = 0;
  while (i < title.length) {
    const ch = title[i]!;
    const prev = i > 0 ? title[i - 1]! : '';
    const hasNonSpacePrev = prev.length > 0 && !/\s/.test(prev);

    if (ch === '_' && hasNonSpacePrev && i + 1 < title.length) {
      const next = title[i + 1]!;
      if (next === '{') {
        const closeIdx = title.indexOf('}', i + 2);
        if (closeIdx > i + 2) {
          flushPlain();
          segments.push({
            text: title.slice(i + 2, closeIdx),
            subscript: true,
          });
          i = closeIdx + 1;
          continue;
        }
      } else if (isWordSubscriptChar(next)) {
        let end = i + 2;
        while (end < title.length && isWordSubscriptChar(title[end]!)) {
          end += 1;
        }
        flushPlain();
        segments.push({
          text: title.slice(i + 1, end),
          subscript: true,
        });
        i = end;
        continue;
      }
    }

    plainBuf += ch;
    i += 1;
  }

  flushPlain();
  return segments;
}

const NARROW_GLYPH_CHARS = new Set([
  '.',
  ',',
  ':',
  ';',
  '!',
  '|',
  ' ',
  "'",
  '"',
  '(',
  ')',
  '[',
  ']',
  'i',
  'l',
  'I',
  'j',
  't',
  'r',
  'f',
]);

/**
 * Estimate rendered SVG horizontal width in viewBox px for sans-serif tick labels
 * without touching the browser DOM (headless pure TypeScript).
 */
export function estimateSvgTextWidth(text: string, fontSize: number): number {
  if (!text) return 0;
  const safeSize = Math.max(
    MIN_SVG_FONT_SIZE,
    Number.isFinite(fontSize) ? fontSize : MIN_SVG_FONT_SIZE,
  );
  let units = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (NARROW_GLYPH_CHARS.has(ch)) {
      units += 0.38;
    } else if (
      (cp >= 0x30 && cp <= 0x39) ||
      ch === '-' ||
      ch === '+' ||
      ch === '\u2212' ||
      ch === '='
    ) {
      units += 0.62;
    } else if (
      (cp >= 0x41 && cp <= 0x5a) ||
      (cp >= 0x0370 && cp <= 0x03ff) ||
      ch === '\u00d7'
    ) {
      units += 0.74;
    } else if (
      (cp >= 0x2e80 && cp <= 0x9fff) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xff00 && cp <= 0xffef)
    ) {
      units += 1.0;
    } else {
      units += 0.58;
    }
  }
  return round2(units * safeSize);
}

export function estimateMaxTickLabelWidth(
  labels: readonly string[],
  fontSize: number,
): number {
  let maxW = 0;
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    if (!label) continue;
    const w = estimateSvgTextWidth(label, fontSize);
    if (w > maxW) maxW = w;
  }
  return round2(maxW);
}
