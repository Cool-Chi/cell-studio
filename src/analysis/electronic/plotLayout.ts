/**
 * Headless SVG plot geometry, layout, crosshair snapping, and standalone XML
 * serializer for VASP electronic structures (Band Structure, PROCAR Colorline
 * & Fatband, Total/Partial DOS, and Linked Shared-Y-Axis Band+DOS).
 *
 * Pure TypeScript: zero React, DOM, Three.js, Node, or WASM dependencies.
 * Guarantees 1:1 geometric parity between interactive canvas rendering and
 * offline SVG / high-DPI PNG publication export.
 */
import { applyGaussianSmearing } from './doscarParser';
import {
  getBandValueIndex,
  getOrbitalIndicesForShell,
  getPartialDosIndex,
  getProjectedWeightIndex,
  normalizeOrbitalLabel,
  type BandGapResult,
  type BandStructureData,
  type DosData,
  type OrbitalShell,
  type ProjectedBandData,
} from './types';

export type PlotLayoutMode = 'auto' | 'linked' | 'band' | 'dos';
export type ResolvedPlotLayoutMode = 'linked' | 'band' | 'dos';
export type DosOrientation = 'horizontal' | 'vertical';
export type BandProjectionStyle = 'plain' | 'colorline' | 'fatband';
export type SpinDisplayFilter = 'both' | 'up' | 'down';
export type PlotThemeMode = 'light' | 'dark' | 'publication-light' | 'transparent';
export type PlotAspectRatioPreset = '16:9' | '4:3' | '1:1';

export function resolvePlotDimensions(
  resolvedLayout: ResolvedPlotLayoutMode,
  preset: PlotAspectRatioPreset = '16:9',
): { readonly width: number; readonly height: number } {
  if (resolvedLayout === 'linked') {
    if (preset === '4:3') return { width: 880, height: 660 };
    if (preset === '1:1') return { width: 720, height: 720 };
    return { width: 960, height: 540 };
  }
  if (preset === '4:3') return { width: 760, height: 570 };
  if (preset === '1:1') return { width: 640, height: 640 };
  return { width: 880, height: 495 };
}

export interface PlotProjectionChannel {
  readonly id: string;
  readonly species: string;
  readonly orbital: string;
  readonly label: string;
  readonly color: string;
  readonly enabled: boolean;
}

export interface ElectronicPlotOptions {
  readonly layoutMode?: PlotLayoutMode;
  readonly dosOrientation?: DosOrientation;
  /** Energy window relative to E_F in eV: [eMin, eMax]. Defaults to [-4, 4]. */
  readonly energyWindow?: readonly [number, number];
  /** Optional manual DOS upper limit (states/eV). Null auto-scales with headroom. */
  readonly dosMax?: number | null;
  /** Gaussian smearing sigma in eV for DOS curves (0 = raw). */
  readonly dosSmearing?: number;
  /** DOS area fill opacity [0, 1]. Defaults to 0.22. */
  readonly dosFillOpacity?: number;
  readonly projectionStyle?: BandProjectionStyle;
  /** Multiplier for fatband ribbon half-width. Defaults to 1.0. */
  readonly fatbandScale?: number;
  /** Primary band / DOS curve stroke width in viewBox units. Defaults to 1.7. */
  readonly lineWidth?: number;
  readonly spinDisplay?: SpinDisplayFilter;
  /** When true (default), ISPIN=2 Spin-Down bands use dashed strokes; false uses solid distinct color. */
  readonly spinDownDashed?: boolean;
  readonly aspectRatioPreset?: PlotAspectRatioPreset;
  readonly showGapMarkers?: boolean;
  readonly showLegend?: boolean;
  readonly theme?: PlotThemeMode;
  /** Explicit viewBox width override (default 960 linked, 760 single). */
  readonly width?: number;
  /** Explicit viewBox height override (default 560 linked, 540 single). */
  readonly height?: number;
  /** Font scale factor (every rendered SVG font size is strictly clamped >= 13). */
  readonly fontScale?: number;
  readonly channels?: readonly PlotProjectionChannel[];
  /** Optional Stage A precomputed data cache to skip redundant DOS Gaussian smearing on style/color updates. */
  readonly dataCache?: ElectronicPlotDataCache | null;
  /** Axis title strings (optional, defaults to standard physics journal English). */
  readonly labels?: {
    readonly energyAxisTitle?: string;
    readonly dosAxisTitle?: string;
    readonly totalDosLabel?: string;
    readonly spinUpLabel?: string;
    readonly spinDownLabel?: string;
    readonly directLabel?: string;
    readonly indirectLabel?: string;
  };
}

export interface PlotThemeColors {
  readonly background: string | null;
  readonly frameStroke: string;
  readonly tickStroke: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly gridLine: string;
  readonly fermiLine: string;
  readonly bandUpStroke: string;
  readonly bandDownStroke: string;
  readonly bandNeutral: string;
  readonly totalDosStroke: string;
  readonly totalDosFill: string;
  readonly gapAccent: string;
  readonly vbmFill: string;
  readonly cbmFill: string;
  readonly legendBg: string;
  readonly legendBorder: string;
}

export interface PlotRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PlotAxisTick {
  readonly value: number;
  readonly coord: number;
  readonly label: string;
  readonly isMajor: boolean;
}

export interface PlotKTick {
  readonly kDist: number;
  readonly x: number;
  readonly label: string;
  readonly isDiscontinuity: boolean;
}

export interface PlotBandCurve {
  readonly id: string;
  readonly bandIndex: number;
  readonly spin: 'up' | 'down';
  readonly d: string;
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly dashed: boolean;
  readonly opacity: number;
}

export interface PlotColorlineSegment {
  readonly bandIndex: number;
  readonly spin: 'up' | 'down';
  readonly kIndexStart: number;
  readonly kIndexEnd: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: string;
  readonly strokeWidth: number;
  readonly dashed: boolean;
}

export interface PlotBatchedPath {
  readonly id: string;
  readonly d: string;
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly dashed: boolean;
  readonly opacity: number;
}

export interface PreparedSmearedPdosEntry {
  readonly key: string;
  readonly up: Float32Array;
  readonly down: Float32Array | null;
}

export interface ElectronicPlotDataCache {
  readonly dosData: DosData | null;
  readonly dosSmearing: number;
  readonly totalUpSmeared: Float32Array | null;
  readonly totalDownSmeared: Float32Array | null;
  readonly pdosByKey: ReadonlyMap<string, PreparedSmearedPdosEntry>;
  readonly energyBounds: readonly [number, number];
  readonly defaultEnergyRange: readonly [number, number];
}

export interface PlotFatbandRibbon {
  readonly id: string;
  readonly channelId: string;
  readonly bandIndex: number;
  readonly spin: 'up' | 'down';
  readonly points: string;
  readonly fill: string;
  readonly opacity: number;
}

export interface PlotExtremumMarker {
  readonly kind: 'vbm' | 'cbm';
  readonly x: number;
  readonly y: number;
  readonly energyRel: number;
  readonly kLabel: string | null;
  readonly spin: 'up' | 'down';
}

export interface PlotGapAnnotation {
  readonly vbm: PlotExtremumMarker;
  readonly cbm: PlotExtremumMarker;
  readonly arrowX1: number;
  readonly arrowY1: number;
  readonly arrowX2: number;
  readonly arrowY2: number;
  readonly labelX: number;
  readonly labelY: number;
  readonly labelAnchor: 'start' | 'middle' | 'end';
  readonly labelText: string;
  readonly gapEv: number;
  readonly isDirect: boolean;
}

export interface PlotBandPanelLayout {
  readonly clipId: string;
  readonly frame: PlotRect;
  readonly kMin: number;
  readonly kMax: number;
  readonly yTicks: readonly PlotAxisTick[];
  readonly kTicks: readonly PlotKTick[];
  readonly fermiY: number | null;
  readonly effectiveProjectionStyle: BandProjectionStyle;
  readonly totalBandCount: number;
  readonly renderedBandCount: number;
  readonly curves: readonly PlotBandCurve[];
  readonly batchedCurves: readonly PlotBatchedPath[];
  readonly colorlineSegments: readonly PlotColorlineSegment[];
  readonly batchedColorlinePaths: readonly PlotBatchedPath[];
  readonly fatbandRibbons: readonly PlotFatbandRibbon[];
  readonly gapAnnotation: PlotGapAnnotation | null;
  readonly energyAxisTitle: string;
  readonly energyTitleX: number;
  readonly energyTitleY: number;
}

export interface PlotDosSeriesLayout {
  readonly id: string;
  readonly label: string;
  readonly spin: 'up' | 'down';
  readonly isTotal: boolean;
  readonly stroke: string;
  readonly fill: string;
  readonly fillOpacity: number;
  readonly strokeWidth: number;
  readonly dashed: boolean;
  readonly strokePath: string;
  readonly fillPath: string;
}

export interface PlotDosPanelLayout {
  readonly clipId: string;
  readonly frame: PlotRect;
  readonly orientation: DosOrientation;
  readonly isSpinPolarizedMirrored: boolean;
  readonly showEnergyTickLabels: boolean;
  readonly energyTicks: readonly PlotAxisTick[];
  readonly dosTicks: readonly PlotAxisTick[];
  readonly fermiLineCoord: number | null;
  readonly zeroDosCoord: number;
  readonly series: readonly PlotDosSeriesLayout[];
  readonly energyAxisTitle: string | null;
  readonly dosAxisTitle: string;
  readonly dosTitleX: number;
  readonly dosTitleY: number;
  readonly energyTitleX: number;
  readonly energyTitleY: number;
}

export interface PlotLegendItem {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly dashed: boolean;
  readonly kind: 'line' | 'swatch';
}

export interface PlotFontSizes {
  readonly tick: number;
  readonly axisTitle: number;
  readonly legend: number;
  readonly annotation: number;
}

export interface PlotLayoutResult {
  readonly viewBox: { readonly width: number; readonly height: number };
  readonly resolvedLayout: ResolvedPlotLayoutMode;
  readonly effectiveDosOrientation: DosOrientation;
  readonly energyRange: readonly [number, number];
  readonly dosMax: number;
  readonly eFermi: number;
  readonly theme: PlotThemeMode;
  readonly colors: PlotThemeColors;
  readonly fonts: PlotFontSizes;
  readonly bandPanel: PlotBandPanelLayout | null;
  readonly dosPanel: PlotDosPanelLayout | null;
  readonly legend: {
    readonly visible: boolean;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly items: readonly PlotLegendItem[];
  };
}

export interface CrosshairOrbitalContribution {
  readonly label: string;
  readonly color: string;
  readonly value: number;
  /** Percentage [0, 100] for PROCAR band point or share of visible PDOS. */
  readonly percent: number;
}

export interface BandCrosshairHit {
  readonly kind: 'band';
  readonly svgX: number;
  readonly svgY: number;
  readonly kIndex: number;
  readonly kDist: number;
  readonly bandIndex: number;
  readonly spin: 'up' | 'down';
  readonly energyRelEv: number;
  readonly kSegmentLabel: string | null;
  readonly topContributions: readonly CrosshairOrbitalContribution[];
}

export interface DosCrosshairHit {
  readonly kind: 'dos';
  readonly svgX: number;
  readonly svgY: number;
  readonly gridIndex: number;
  readonly energyRelEv: number;
  readonly totalUp: number;
  readonly totalDown: number | null;
  readonly topContributions: readonly CrosshairOrbitalContribution[];
}

export type PlotCrosshairHit = BandCrosshairHit | DosCrosshairHit;

const BAND_CULL_MARGIN_EV = 0.5;
const MIN_SVG_FONT_SIZE = 13;
const MAJOR_TICK_LEN = 6;
const MINOR_TICK_LEN = 3.5;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function fmt2(n: number): string {
  const r = round2(n);
  return Object.is(r, -0) ? '0' : String(r);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeZero(v: number): number {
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

function niceNumber(range: number, round: boolean): number {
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

export function getPlotThemeColors(theme: PlotThemeMode): PlotThemeColors {
  if (theme === 'dark') {
    return {
      background: '#0F131A',
      frameStroke: '#D1D5DB',
      tickStroke: '#D1D5DB',
      textPrimary: '#F3F4F6',
      textSecondary: '#9CA3AF',
      gridLine: '#374151',
      fermiLine: '#9CA3AF',
      bandUpStroke: '#60A5FA',
      bandDownStroke: '#F87171',
      bandNeutral: '#6B7280',
      totalDosStroke: '#E5E7EB',
      totalDosFill: '#9CA3AF',
      gapAccent: '#F59E0B',
      vbmFill: '#0F131A',
      cbmFill: '#F59E0B',
      legendBg: '#161B24',
      legendBorder: '#374151',
    };
  }

  if (theme === 'publication-light') {
    return {
      background: '#FFFFFF',
      frameStroke: '#111827',
      tickStroke: '#111827',
      textPrimary: '#111827',
      textSecondary: '#374151',
      gridLine: '#9CA3AF',
      fermiLine: '#4B5563',
      bandUpStroke: '#1D4ED8',
      bandDownStroke: '#DC2626',
      bandNeutral: '#6B7280',
      totalDosStroke: '#111827',
      totalDosFill: '#9CA3AF',
      gapAccent: '#B45309',
      vbmFill: '#FFFFFF',
      cbmFill: '#B45309',
      legendBg: '#FFFFFF',
      legendBorder: '#D1D5DB',
    };
  }

  if (theme === 'transparent') {
    return {
      background: null,
      frameStroke: '#111827',
      tickStroke: '#111827',
      textPrimary: '#111827',
      textSecondary: '#374151',
      gridLine: '#9CA3AF',
      fermiLine: '#4B5563',
      bandUpStroke: '#1D4ED8',
      bandDownStroke: '#DC2626',
      bandNeutral: '#6B7280',
      totalDosStroke: '#111827',
      totalDosFill: '#9CA3AF',
      gapAccent: '#B45309',
      vbmFill: '#FFFFFF',
      cbmFill: '#B45309',
      legendBg: 'rgba(255,255,255,0.88)',
      legendBorder: '#D1D5DB',
    };
  }

  // Default UI light theme
  return {
    background: '#FFFFFF',
    frameStroke: '#18181B',
    tickStroke: '#18181B',
    textPrimary: '#18181B',
    textSecondary: '#52525B',
    gridLine: '#CBD5E1',
    fermiLine: '#52525B',
    bandUpStroke: '#2563EB',
    bandDownStroke: '#DC2626',
    bandNeutral: '#71717A',
    totalDosStroke: '#18181B',
    totalDosFill: '#94A3B8',
    gapAccent: '#D97706',
    vbmFill: '#FFFFFF',
    cbmFill: '#D97706',
    legendBg: '#FFFFFF',
    legendBorder: '#E4E4E7',
  };
}

interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

function parseHexToRgb(hex: string): RgbColor {
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length === 3) {
    const r = Number.parseInt(cleaned[0]! + cleaned[0]!, 16);
    const g = Number.parseInt(cleaned[1]! + cleaned[1]!, 16);
    const b = Number.parseInt(cleaned[2]! + cleaned[2]!, 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return { r, g, b };
    }
  } else if (cleaned.length >= 6) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return { r, g, b };
    }
  }
  return { r: 107, g: 114, b: 128 };
}

function rgbToHex(r: number, g: number, b: number): string {
  const cr = clamp(Math.round(r), 0, 255);
  const cg = clamp(Math.round(g), 0, 255);
  const cb = clamp(Math.round(b), 0, 255);
  return (
    '#' +
    cr.toString(16).padStart(2, '0') +
    cg.toString(16).padStart(2, '0') +
    cb.toString(16).padStart(2, '0')
  );
}

function quantizeByte(v: number, step = 4): number {
  return clamp(Math.round(v / step) * step, 0, 255);
}

function rgbToQuantizedHex(r: number, g: number, b: number, step = 4): string {
  return rgbToHex(
    quantizeByte(r, step),
    quantizeByte(g, step),
    quantizeByte(b, step),
  );
}

function buildPdosCacheKey(species: string, orbital: string): string {
  return `${species.trim().toLowerCase()}:${normalizeOrbitalLabel(orbital)}`;
}

interface ResolvedChannelMatcher {
  readonly channel: PlotProjectionChannel;
  readonly rgb: RgbColor;
  readonly speciesIndex: number;
  readonly orbitalIndices: readonly number[];
}

function matchChannelsToDataset(
  channels: readonly PlotProjectionChannel[],
  speciesNames: readonly string[],
  orbitalLabels: readonly string[],
): ResolvedChannelMatcher[] {
  const out: ResolvedChannelMatcher[] = [];
  const lowerSpecies = speciesNames.map((s) => s.trim().toLowerCase());
  const normalizedOrbitals = orbitalLabels.map(normalizeOrbitalLabel);

  for (const ch of channels) {
    if (!ch.enabled) continue;
    const targetSp = ch.species.trim().toLowerCase();
    let speciesIndex = lowerSpecies.indexOf(targetSp);
    if (speciesIndex < 0 && lowerSpecies.length === 1 && lowerSpecies[0] === 'all') {
      speciesIndex = 0;
    }
    if (speciesIndex < 0) continue;

    const normOrb = normalizeOrbitalLabel(ch.orbital);
    let orbitalIndices: number[] = [];
    if (
      normOrb === 'tot' ||
      normOrb === 'total' ||
      normOrb === 's' ||
      normOrb === 'p' ||
      normOrb === 'd' ||
      normOrb === 'f'
    ) {
      orbitalIndices = getOrbitalIndicesForShell(
        normalizedOrbitals,
        (normOrb === 'total' ? 'tot' : normOrb) as OrbitalShell,
      );
    } else {
      const idx = normalizedOrbitals.indexOf(normOrb);
      if (idx >= 0) orbitalIndices = [idx];
    }

    if (orbitalIndices.length === 0) continue;
    out.push({
      channel: ch,
      rgb: parseHexToRgb(ch.color),
      speciesIndex,
      orbitalIndices,
    });
  }

  return out;
}

function sumProjectedWeight(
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

function extractPdosSeries(
  partial: Float32Array,
  matcher: ResolvedChannelMatcher,
  nOrbitals: number,
  nGrid: number,
): Float32Array {
  const out = new Float32Array(nGrid);
  for (let i = 0; i < matcher.orbitalIndices.length; i++) {
    const orbIdx = matcher.orbitalIndices[i]!;
    const base = getPartialDosIndex(matcher.speciesIndex, orbIdx, 0, nOrbitals, nGrid);
    for (let g = 0; g < nGrid; g++) {
      out[g] = (out[g] ?? 0) + (partial[base + g] ?? 0);
    }
  }
  return out;
}

function resolveEnergyRange(
  requested: readonly [number, number] | undefined,
  bandData: BandStructureData | null,
  dosData: DosData | null,
  eFermi: number,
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

  if (bandData) {
    for (let i = 0; i < bandData.energiesUp.length; i++) {
      const e = (bandData.energiesUp[i] ?? 0) - eFermi;
      if (e < dataMin) dataMin = e;
      if (e > dataMax) dataMax = e;
      if (e >= safeReq[0] && e <= safeReq[1]) hasPointInDefault = true;
    }
    if (bandData.energiesDown) {
      for (let i = 0; i < bandData.energiesDown.length; i++) {
        const e = (bandData.energiesDown[i] ?? 0) - eFermi;
        if (e < dataMin) dataMin = e;
        if (e > dataMax) dataMax = e;
        if (e >= safeReq[0] && e <= safeReq[1]) hasPointInDefault = true;
      }
    }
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
): {
  readonly energyBounds: readonly [number, number];
  readonly defaultEnergyRange: readonly [number, number];
} {
  const ef = eFermi ?? dosData?.eFermi ?? 0;
  const defaultEnergyRange = resolveEnergyRange(undefined, bandData, dosData, ef);

  let rawMin = Number.POSITIVE_INFINITY;
  let rawMax = Number.NEGATIVE_INFINITY;

  if (bandData && bandData.nKpoints > 0 && bandData.nBands > 0) {
    for (let i = 0; i < bandData.energiesUp.length; i++) {
      const e = (bandData.energiesUp[i] ?? 0) - ef;
      if (e < rawMin) rawMin = e;
      if (e > rawMax) rawMax = e;
    }
    if (bandData.energiesDown) {
      for (let i = 0; i < bandData.energiesDown.length; i++) {
        const e = (bandData.energiesDown[i] ?? 0) - ef;
        if (e < rawMin) rawMin = e;
        if (e > rawMax) rawMax = e;
      }
    }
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
 * Stage A headless cache builder: precomputes Gaussian-smeared Total & Partial
 * DOS arrays and dataset energy bounds once per (dataset, smearing, enabled
 * channel topology), completely decoupled from colors, line widths, and themes.
 */
export function prepareElectronicPlotDataCache(input: {
  readonly bandData: BandStructureData | null;
  readonly dosData: DosData | null;
  readonly eFermi: number | null;
  readonly dosSmearing?: number;
  readonly channels?: readonly Pick<
    PlotProjectionChannel,
    'species' | 'orbital' | 'enabled'
  >[];
}): ElectronicPlotDataCache {
  const { bandData, dosData } = input;
  const dosSmearing = Math.max(0, input.dosSmearing ?? 0);
  const { energyBounds, defaultEnergyRange } = computeElectronicDataBounds(
    bandData,
    dosData,
    input.eFermi,
  );

  if (!dosData || dosData.nGrid <= 1) {
    return {
      dosData: dosData ?? null,
      dosSmearing,
      totalUpSmeared: null,
      totalDownSmeared: null,
      pdosByKey: new Map(),
      energyBounds,
      defaultEnergyRange,
    };
  }

  const totalUpSmeared =
    dosSmearing > 0
      ? applyGaussianSmearing(dosData.totalUp, dosData.energies, dosSmearing)
      : dosData.totalUp;
  const totalDownSmeared =
    dosData.totalDown !== null
      ? dosSmearing > 0
        ? applyGaussianSmearing(dosData.totalDown, dosData.energies, dosSmearing)
        : dosData.totalDown
      : null;

  const pdosByKey = new Map<string, PreparedSmearedPdosEntry>();
  if (dosData.hasPartial && dosData.partialUp && input.channels && input.channels.length > 0) {
    const dummyChannels: PlotProjectionChannel[] = input.channels.map((ch, idx) => ({
      id: `cache-${idx}`,
      species: ch.species,
      orbital: ch.orbital,
      label: '',
      color: '#000000',
      enabled: ch.enabled,
    }));
    const matchers = matchChannelsToDataset(
      dummyChannels,
      dosData.speciesNames,
      dosData.orbitalLabels,
    );
    const nOrb = dosData.orbitalLabels.length;
    for (const matcher of matchers) {
      const key = buildPdosCacheKey(matcher.channel.species, matcher.channel.orbital);
      if (pdosByKey.has(key)) continue;
      const rawUp = extractPdosSeries(dosData.partialUp, matcher, nOrb, dosData.nGrid);
      const up =
        dosSmearing > 0
          ? applyGaussianSmearing(rawUp, dosData.energies, dosSmearing)
          : rawUp;
      let down: Float32Array | null = null;
      if (dosData.partialDown) {
        const rawDown = extractPdosSeries(
          dosData.partialDown,
          matcher,
          nOrb,
          dosData.nGrid,
        );
        down =
          dosSmearing > 0
            ? applyGaussianSmearing(rawDown, dosData.energies, dosSmearing)
            : rawDown;
      }
      pdosByKey.set(key, { key, up, down });
    }
  }

  return {
    dosData,
    dosSmearing,
    totalUpSmeared,
    totalDownSmeared,
    pdosByKey,
    energyBounds,
    defaultEnergyRange,
  };
}

/**
 * Compute the auto-scaled DOS axis upper bound (states/eV) within the active
 * energy window, reusing Stage A smeared arrays when provided.
 */
export function computeAutoDosMax(
  dosData: DosData | null,
  eFermi: number | null,
  energyRange: readonly [number, number],
  spinDisplay: SpinDisplayFilter = 'both',
  dosSmearing = 0,
  dataCache?: ElectronicPlotDataCache | null,
): number {
  if (!dosData || dosData.nGrid <= 1) return 1;
  const ef = eFermi ?? dosData.eFermi ?? 0;
  const [eMin, eMax] = energyRange;
  const dosSpins = activeSpinsFor(dosData.spinMode, spinDisplay);
  const useCache =
    dataCache !== undefined &&
    dataCache !== null &&
    dataCache.dosData === dosData &&
    Math.abs(dataCache.dosSmearing - Math.max(0, dosSmearing)) < 1e-9 &&
    dataCache.totalUpSmeared !== null;

  const totalUpSmeared = useCache
    ? dataCache.totalUpSmeared!
    : dosSmearing > 0
      ? applyGaussianSmearing(dosData.totalUp, dosData.energies, dosSmearing)
      : dosData.totalUp;
  const totalDownSmeared = useCache
    ? dataCache.totalDownSmeared
    : dosData.totalDown !== null
      ? dosSmearing > 0
        ? applyGaussianSmearing(dosData.totalDown, dosData.energies, dosSmearing)
        : dosData.totalDown
      : null;

  let maxPeak = 0;
  let foundInWindow = false;
  for (let g = 0; g < dosData.nGrid; g++) {
    const eRel = (dosData.energies[g] ?? 0) - ef;
    if (eRel < eMin - 0.15 || eRel > eMax + 0.15) continue;
    foundInWindow = true;
    if (dosSpins.includes('up')) {
      maxPeak = Math.max(maxPeak, Math.abs(totalUpSmeared[g] ?? 0));
    }
    if (dosSpins.includes('down') && totalDownSmeared) {
      maxPeak = Math.max(maxPeak, Math.abs(totalDownSmeared[g] ?? 0));
    }
  }

  if (!foundInWindow) {
    for (let g = 0; g < dosData.nGrid; g++) {
      if (dosSpins.includes('up')) {
        maxPeak = Math.max(maxPeak, Math.abs(totalUpSmeared[g] ?? 0));
      }
      if (dosSpins.includes('down') && totalDownSmeared) {
        maxPeak = Math.max(maxPeak, Math.abs(totalDownSmeared[g] ?? 0));
      }
    }
  }

  return maxPeak > 1e-8 ? niceNumber(maxPeak * 1.12, false) : 1;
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

export interface MagnifierViewBoxResult {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly viewBoxAttr: string;
}

/**
 * Compute cropped SVG viewBox centered precisely on (focusSvgX, focusSvgY)
 * for a circular vector Magnifier Loupe at exact visual zoom factor (default 2.8x).
 */
export function computeMagnifierViewBox(
  focusSvgX: number,
  focusSvgY: number,
  plotViewBox: { readonly width: number; readonly height: number },
  renderedWidthPx: number,
  renderedHeightPx: number,
  lensDiameterPx: number,
  zoom = 2.8,
): MagnifierViewBoxResult {
  const safeZoom = Math.max(1.2, zoom);
  const safeLens = Math.max(64, lensDiameterPx);
  const safeRenderW = Math.max(1, renderedWidthPx);
  const safeRenderH = Math.max(1, renderedHeightPx);

  // SVG preserveAspectRatio="xMidYMid meet" uses uniform scale = min(renderW/vbW, renderH/vbH)
  const pxPerSvgUnit = Math.min(
    safeRenderW / Math.max(1, plotViewBox.width),
    safeRenderH / Math.max(1, plotViewBox.height),
  );
  const svgUnitsPerPx = pxPerSvgUnit > 1e-6 ? 1 / pxPerSvgUnit : 1;

  const width = round2((safeLens * svgUnitsPerPx) / safeZoom);
  const height = round2((safeLens * svgUnitsPerPx) / safeZoom);
  const x = round2(focusSvgX - width * 0.5);
  const y = round2(focusSvgY - height * 0.5);

  return {
    x,
    y,
    width,
    height,
    viewBoxAttr: `${fmt2(x)} ${fmt2(y)} ${fmt2(width)} ${fmt2(height)}`,
  };
}

/**
 * Compute clamped top-left screen coordinates for the circular Magnifier Loupe
 * inside its host container (centered on desktop, offset upward on mobile touch).
 */
export function computeMagnifierScreenPosition(
  pointerX: number,
  pointerY: number,
  containerWidth: number,
  containerHeight: number,
  lensDiameterPx: number,
  offsetY = 0,
  padding = 8,
): { readonly left: number; readonly top: number } {
  const half = lensDiameterPx * 0.5;
  const maxLeft = Math.max(padding, containerWidth - lensDiameterPx - padding);
  const maxTop = Math.max(padding, containerHeight - lensDiameterPx - padding);
  const rawLeft = pointerX - half;
  const rawTop = pointerY + offsetY - half;
  return {
    left: round2(clamp(rawLeft, padding, maxLeft)),
    top: round2(clamp(rawTop, padding, maxTop)),
  };
}

export interface MobilePlotStageTransform {
  readonly active: boolean;
  readonly shiftY: number;
  readonly scale: number;
  readonly hudShiftY: number;
  readonly plotTransformCss: string;
  readonly hudTransformCss: string;
}

/**
 * Compute GPU-composited upward translation (`translate3d`) and scale-to-fit
 * (`scale`) for the electronic plot stage and bottom-edge floating HUD when the
 * portrait mobile bottom sheet expands toward `half` state.
 */
export function computeMobilePlotStageTransform(input: {
  readonly isPortraitMobile: boolean;
  readonly sheetInsetPx: number;
  readonly stageWidthPx: number;
  readonly stageHeightPx: number;
  readonly viewBox: { readonly width: number; readonly height: number };
  readonly hudReservedPx?: number;
}): MobilePlotStageTransform {
  if (
    !input.isPortraitMobile ||
    !Number.isFinite(input.sheetInsetPx) ||
    input.sheetInsetPx <= 0.5
  ) {
    return {
      active: false,
      shiftY: 0,
      scale: 1,
      hudShiftY: 0,
      plotTransformCss: 'translate3d(0px, 0px, 0) scale(1)',
      hudTransformCss: 'translate3d(0px, 0px, 0)',
    };
  }

  const hudReserved = Math.max(0, input.hudReservedPx ?? 44);
  const stageW = Math.max(220, input.stageWidthPx > 0 ? input.stageWidthPx : 374);
  const stageH = Math.max(240, input.stageHeightPx > 0 ? input.stageHeightPx : 640);
  const basePlotH = Math.max(140, stageH - hudReserved);

  const maxInset = Math.max(0, basePlotH - 110);
  const effectiveInset = clamp(input.sheetInsetPx, 0, maxInset);
  const availPlotH = Math.max(104, basePlotH - effectiveInset);

  const vbW = Math.max(1, input.viewBox.width);
  const vbH = Math.max(1, input.viewBox.height);
  const baseScale = Math.min(stageW / vbW, basePlotH / vbH);
  const naturalPlotH = Math.max(1, vbH * baseScale);

  const targetH = Math.max(96, availPlotH - 8);
  const fitScale = targetH / naturalPlotH;
  const comfortScale =
    1 - Math.min(0.12, (effectiveInset / Math.max(1, basePlotH)) * 0.18);
  const rawScale = Math.min(comfortScale, fitScale);
  const scale = Math.round(clamp(rawScale, 0.52, 1) * 10000) / 10000;

  const shiftY = round2(-effectiveInset * 0.5);
  const hudShiftY = round2(-effectiveInset);

  return {
    active: true,
    shiftY,
    scale,
    hudShiftY,
    plotTransformCss: `translate3d(0px, ${fmt2(shiftY)}px, 0) scale(${scale})`,
    hudTransformCss: `translate3d(0px, ${fmt2(hudShiftY)}px, 0)`,
  };
}

function buildPolylinePath(points: readonly (readonly [number, number])[]): string {
  if (points.length === 0) return '';
  let d = `M ${fmt2(points[0]![0])} ${fmt2(points[0]![1])}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${fmt2(points[i]![0])} ${fmt2(points[i]![1])}`;
  }
  return d;
}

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

function buildBandRuns(nKpoints: number, breakSet: ReadonlySet<number>): Array<readonly [number, number]> {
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

function computeResolvedLayoutMode(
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

function activeSpinsFor(
  spinMode: 1 | 2,
  filter: SpinDisplayFilter,
): readonly ('up' | 'down')[] {
  if (spinMode === 1) return ['up'];
  if (filter === 'up') return ['up'];
  if (filter === 'down') return ['down'];
  return ['up', 'down'];
}

/**
 * Compute complete headless SVG geometry and publication layout from parsed
 * Phase 1 electronic structure data.
 */
export function computeElectronicPlotLayout(
  input: {
    readonly bandData: BandStructureData | null;
    readonly projectedBand: ProjectedBandData | null;
    readonly dosData: DosData | null;
    readonly bandGap: BandGapResult | null;
    readonly eFermi: number | null;
  },
  options: ElectronicPlotOptions = {},
): PlotLayoutResult {
  const { bandData, projectedBand, dosData, bandGap } = input;
  const eFermi = input.eFermi ?? dosData?.eFermi ?? 0;

  const hasBand = bandData !== null && bandData.nKpoints > 0 && bandData.nBands > 0;
  const hasDos = dosData !== null && dosData.nGrid > 1;
  const resolvedLayout = computeResolvedLayoutMode(
    options.layoutMode ?? 'auto',
    hasBand,
    hasDos,
  );
  const effectiveDosOrientation: DosOrientation =
    resolvedLayout === 'linked'
      ? 'vertical'
      : (options.dosOrientation ?? 'horizontal');

  const defaultDims = resolvePlotDimensions(
    resolvedLayout,
    options.aspectRatioPreset ?? '16:9',
  );
  const width = Math.max(420, Math.round(options.width ?? defaultDims.width));
  const height = Math.max(320, Math.round(options.height ?? defaultDims.height));

  const fontScale = clamp(options.fontScale ?? 1, 0.9, 1.35);
  const fonts: PlotFontSizes = {
    tick: Math.max(MIN_SVG_FONT_SIZE, Math.round(14 * fontScale)),
    axisTitle: Math.max(MIN_SVG_FONT_SIZE, Math.round(16 * fontScale)),
    legend: Math.max(MIN_SVG_FONT_SIZE, Math.round(13.5 * fontScale)),
    annotation: Math.max(MIN_SVG_FONT_SIZE, Math.round(13 * fontScale)),
  };

  const theme: PlotThemeMode = options.theme ?? 'light';
  const colors = getPlotThemeColors(theme);
  const lineWidth = clamp(options.lineWidth ?? 1.7, 0.8, 4);
  const dosFillOpacity = clamp(options.dosFillOpacity ?? 0.22, 0, 0.75);
  const dosSmearing = Math.max(0, options.dosSmearing ?? 0);
  const fatbandScale = clamp(options.fatbandScale ?? 1, 0.3, 3.0);
  const spinDisplay: SpinDisplayFilter = options.spinDisplay ?? 'both';
  const showGapMarkers = options.showGapMarkers ?? true;
  const showLegend = options.showLegend ?? true;
  const channels = options.channels ?? [];

  const energyRange = resolveEnergyRange(
    options.energyWindow,
    hasBand ? bandData : null,
    hasDos ? dosData : null,
    eFermi,
  );
  const [eMin, eMax] = energyRange;

  const labels = {
    energyAxisTitle: options.labels?.energyAxisTitle ?? 'E - E_F (eV)',
    dosAxisTitle: options.labels?.dosAxisTitle ?? 'DOS (states/eV)',
    totalDosLabel: options.labels?.totalDosLabel ?? 'Total DOS',
    spinUpLabel: options.labels?.spinUpLabel ?? 'Spin-Up',
    spinDownLabel: options.labels?.spinDownLabel ?? 'Spin-Down',
    directLabel: options.labels?.directLabel ?? 'Direct',
    indirectLabel: options.labels?.indirectLabel ?? 'Indirect',
  };

  // Margins (generous publication proportions, keeping titles clear of ticks)
  const marginTop = 26;
  const marginBottom = resolvedLayout === 'dos' && effectiveDosOrientation === 'horizontal' ? 62 : 56;
  const marginLeft = 74;
  const marginRight = 28;
  const linkedGap = 18;

  const innerWidth = Math.max(180, width - marginLeft - marginRight);
  const innerHeight = Math.max(160, height - marginTop - marginBottom);

  let bandFrame: PlotRect | null = null;
  let dosFrame: PlotRect | null = null;

  if (resolvedLayout === 'linked') {
    const usable = innerWidth - linkedGap;
    const bandW = Math.round(usable * 0.72);
    const dosW = Math.max(100, usable - bandW);
    bandFrame = { x: marginLeft, y: marginTop, width: bandW, height: innerHeight };
    dosFrame = {
      x: marginLeft + bandW + linkedGap,
      y: marginTop,
      width: dosW,
      height: innerHeight,
    };
  } else if (resolvedLayout === 'band') {
    bandFrame = { x: marginLeft, y: marginTop, width: innerWidth, height: innerHeight };
  } else {
    dosFrame = { x: marginLeft, y: marginTop, width: innerWidth, height: innerHeight };
  }

  // Shared vertical energy mapper (used by bandPanel and vertical/linked dosPanel)
  const energyToVerticalY = (eRel: number): number => {
    const t = (eRel - eMin) / (eMax - eMin);
    return marginTop + innerHeight * (1 - t);
  };

  const legendItems: PlotLegendItem[] = [];
  const seenLegendIds = new Set<string>();
  const pushLegendItem = (item: PlotLegendItem) => {
    if (seenLegendIds.has(item.id)) return;
    seenLegendIds.add(item.id);
    legendItems.push(item);
  };

  // =========================================================================
  // 1. BAND PANEL LAYOUT
  // =========================================================================
  let bandPanel: PlotBandPanelLayout | null = null;

  if (bandFrame && hasBand && bandData) {
    const kMin = bandData.kDistances[0] ?? 0;
    const kMaxRaw = bandData.kDistances[bandData.nKpoints - 1] ?? 1;
    const kMax = kMaxRaw > kMin + 1e-9 ? kMaxRaw : kMin + 1;
    const kSpan = kMax - kMin;

    const kToX = (kDist: number): number =>
      bandFrame.x + ((kDist - kMin) / kSpan) * bandFrame.width;

    const yTicks = generateNiceAxisTicks(eMin, eMax, 6, energyToVerticalY);
    const kTicks: PlotKTick[] = bandData.ticks.map((tick) => ({
      kDist: tick.kDist,
      x: round2(kToX(tick.kDist)),
      label: tick.label,
      isDiscontinuity: tick.isDiscontinuity,
    }));

    const fermiY =
      0 >= eMin - 1e-9 && 0 <= eMax + 1e-9 ? round2(energyToVerticalY(0)) : null;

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

    const requestedProj = options.projectionStyle ?? 'plain';
    const effectiveProjectionStyle: BandProjectionStyle =
      requestedProj !== 'plain' && hasValidProcar && matchedProcarChannels.length > 0
        ? requestedProj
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
      const isDashed =
        spin === 'down' && bandData.spinMode === 2 && (options.spinDownDashed ?? true);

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
              if (
                (e1 < cullMin && e2 < cullMin) ||
                (e1 > cullMax && e2 > cullMax)
              ) {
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
    if (effectiveProjectionStyle !== 'plain') {
      for (const matcher of matchedProcarChannels) {
        pushLegendItem({
          id: `ch-${matcher.channel.id}`,
          label: matcher.channel.label,
          color: matcher.channel.color,
          dashed: false,
          kind: effectiveProjectionStyle === 'fatband' ? 'swatch' : 'line',
        });
      }
    } else if (bandData.spinMode === 2) {
      if (bandSpins.includes('up')) {
        pushLegendItem({
          id: 'spin-up',
          label: labels.spinUpLabel,
          color: colors.bandUpStroke,
          dashed: false,
          kind: 'line',
        });
      }
      if (bandSpins.includes('down')) {
        pushLegendItem({
          id: 'spin-down',
          label: labels.spinDownLabel,
          color: colors.bandDownStroke,
          dashed: options.spinDownDashed ?? true,
          kind: 'line',
        });
      }
    }

    // VBM / CBM markers & Band Gap arrow
    let gapAnnotation: PlotGapAnnotation | null = null;
    if (showGapMarkers && bandGap) {
      const activeGap =
        bandData.spinMode === 2 && spinDisplay === 'up'
          ? bandGap.spinUp
          : bandData.spinMode === 2 && spinDisplay === 'down' && bandGap.spinDown
            ? bandGap.spinDown
            : bandGap.overall;

      if (!activeGap.isMetal && activeGap.vbm && activeGap.cbm) {
        const vbmRel = activeGap.vbm.energy - eFermi;
        const cbmRel = activeGap.cbm.energy - eFermi;
        const vbmInWindow = vbmRel >= eMin - 0.15 && vbmRel <= eMax + 0.15;
        const cbmInWindow = cbmRel >= eMin - 0.15 && cbmRel <= eMax + 0.15;

        if (vbmInWindow && cbmInWindow) {
          const vbmX = round2(kToX(activeGap.vbm.kDist));
          const vbmY = round2(energyToVerticalY(vbmRel));
          const cbmX = round2(kToX(activeGap.cbm.kDist));
          const cbmY = round2(energyToVerticalY(cbmRel));

          const midX = (vbmX + cbmX) * 0.5;
          const midY = (vbmY + cbmY) * 0.5;
          const nearRightEdge = midX > bandFrame.x + bandFrame.width - 140;
          const labelX = round2(nearRightEdge ? midX - 10 : midX + 10);
          const labelAnchor: 'start' | 'middle' | 'end' = nearRightEdge ? 'end' : 'start';
          const kindText = activeGap.isDirect ? labels.directLabel : labels.indirectLabel;

          gapAnnotation = {
            vbm: {
              kind: 'vbm',
              x: vbmX,
              y: vbmY,
              energyRel: vbmRel,
              kLabel: activeGap.vbm.kLabel,
              spin: activeGap.vbm.spin,
            },
            cbm: {
              kind: 'cbm',
              x: cbmX,
              y: cbmY,
              energyRel: cbmRel,
              kLabel: activeGap.cbm.kLabel,
              spin: activeGap.cbm.spin,
            },
            arrowX1: vbmX,
            arrowY1: vbmY,
            arrowX2: cbmX,
            arrowY2: cbmY,
            labelX,
            labelY: round2(clamp(midY + 4, bandFrame.y + 18, bandFrame.y + bandFrame.height - 12)),
            labelAnchor,
            labelText: `Eg = ${activeGap.gapEv.toFixed(2)} eV (${kindText})`,
            gapEv: activeGap.gapEv,
            isDirect: activeGap.isDirect,
          };
        }
      }
    }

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

    bandPanel = {
      clipId: 'cellstudio-band-clip',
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
      energyTitleX: 22,
      energyTitleY: round2(bandFrame.y + bandFrame.height * 0.5),
    };
  }

  // =========================================================================
  // 2. DOS PANEL LAYOUT
  // =========================================================================
  let dosPanel: PlotDosPanelLayout | null = null;
  let resolvedDosMax = 1;

  if (dosFrame && hasDos && dosData) {
    const dosSpins = activeSpinsFor(dosData.spinMode, spinDisplay);
    const isMirrored =
      dosData.spinMode === 2 &&
      dosData.totalDown !== null &&
      dosSpins.includes('up') &&
      dosSpins.includes('down');

    const cacheMatchesDos =
      options.dataCache !== undefined &&
      options.dataCache !== null &&
      options.dataCache.dosData === dosData &&
      Math.abs(options.dataCache.dosSmearing - dosSmearing) < 1e-9 &&
      options.dataCache.totalUpSmeared !== null;

    const totalUpSmeared = cacheMatchesDos
      ? options.dataCache!.totalUpSmeared!
      : dosSmearing > 0
        ? applyGaussianSmearing(dosData.totalUp, dosData.energies, dosSmearing)
        : dosData.totalUp;
    const totalDownSmeared = cacheMatchesDos
      ? options.dataCache!.totalDownSmeared
      : dosData.totalDown !== null
        ? dosSmearing > 0
          ? applyGaussianSmearing(dosData.totalDown, dosData.energies, dosSmearing)
          : dosData.totalDown
        : null;

    // Collect indices inside visible energy window (plus 1 point buffer on each edge)
    const visibleIndices: number[] = [];
    for (let i = 0; i < dosData.nGrid; i++) {
      const eRel = (dosData.energies[i] ?? 0) - eFermi;
      if (eRel >= eMin - 0.15 && eRel <= eMax + 0.15) {
        visibleIndices.push(i);
      }
    }
    if (visibleIndices.length === 0) {
      for (let i = 0; i < dosData.nGrid; i++) {
        visibleIndices.push(i);
      }
    }

    // Match enabled PDOS channels
    const matchedPdosChannels =
      dosData.hasPartial && dosData.partialUp
        ? matchChannelsToDataset(channels, dosData.speciesNames, dosData.orbitalLabels)
        : [];

    interface PreparedDosChannel {
      readonly matcher: ResolvedChannelMatcher;
      readonly up: Float32Array;
      readonly down: Float32Array | null;
    }

    const preparedPdos: PreparedDosChannel[] = [];
    if (dosData.hasPartial && dosData.partialUp) {
      const nOrb = dosData.orbitalLabels.length;
      for (const matcher of matchedPdosChannels) {
        const cacheKey = buildPdosCacheKey(
          matcher.channel.species,
          matcher.channel.orbital,
        );
        const cachedEntry = cacheMatchesDos
          ? options.dataCache!.pdosByKey.get(cacheKey)
          : undefined;
        if (cachedEntry) {
          preparedPdos.push({
            matcher,
            up: cachedEntry.up,
            down: cachedEntry.down,
          });
          continue;
        }
        const rawUp = extractPdosSeries(dosData.partialUp, matcher, nOrb, dosData.nGrid);
        const up =
          dosSmearing > 0
            ? applyGaussianSmearing(rawUp, dosData.energies, dosSmearing)
            : rawUp;
        let down: Float32Array | null = null;
        if (dosData.partialDown) {
          const rawDown = extractPdosSeries(
            dosData.partialDown,
            matcher,
            nOrb,
            dosData.nGrid,
          );
          down =
            dosSmearing > 0
              ? applyGaussianSmearing(rawDown, dosData.energies, dosSmearing)
              : rawDown;
        }
        preparedPdos.push({ matcher, up, down });
      }
    }

    // Auto-scale DOS peak inside visible energy window
    let maxPeak = 0;
    for (let k = 0; k < visibleIndices.length; k++) {
      const g = visibleIndices[k]!;
      if (dosSpins.includes('up')) {
        maxPeak = Math.max(maxPeak, Math.abs(totalUpSmeared[g] ?? 0));
      }
      if (dosSpins.includes('down') && totalDownSmeared) {
        maxPeak = Math.max(maxPeak, Math.abs(totalDownSmeared[g] ?? 0));
      }
    }
    const autoMax = maxPeak > 1e-8 ? niceNumber(maxPeak * 1.12, false) : 1;
    resolvedDosMax =
      options.dosMax !== undefined &&
      options.dosMax !== null &&
      Number.isFinite(options.dosMax) &&
      options.dosMax > 0
        ? options.dosMax
        : autoMax;

    const dosMinVal = isMirrored ? -resolvedDosMax : 0;
    const dosMaxVal = resolvedDosMax;

    const isVertical = effectiveDosOrientation === 'vertical';

    const dosToCoord = (val: number): number => {
      if (isVertical) {
        const t = (val - dosMinVal) / (dosMaxVal - dosMinVal);
        return dosFrame.x + t * dosFrame.width;
      }
      const t = (val - dosMinVal) / (dosMaxVal - dosMinVal);
      return dosFrame.y + dosFrame.height * (1 - t);
    };

    const energyToDosCoord = (eRel: number): number => {
      if (isVertical) {
        return energyToVerticalY(eRel);
      }
      const t = (eRel - eMin) / (eMax - eMin);
      return dosFrame.x + t * dosFrame.width;
    };

    const zeroDosCoord = round2(dosToCoord(0));
    const fermiLineCoord =
      0 >= eMin - 1e-9 && 0 <= eMax + 1e-9 ? round2(energyToDosCoord(0)) : null;

    const energyTicks = generateNiceAxisTicks(eMin, eMax, 6, energyToDosCoord);
    const dosTickTarget = isVertical
      ? dosFrame.width < 185
        ? 3
        : isMirrored
          ? 4
          : 3
      : 5;
    const dosTicks = generateNiceAxisTicks(dosMinVal, dosMaxVal, dosTickTarget, dosToCoord, {
      absLabels: true,
    });

    const buildDosPaths = (
      values: Float32Array,
      sign: 1 | -1,
    ): { readonly strokePath: string; readonly fillPath: string } => {
      const pts: Array<readonly [number, number]> = [];
      for (let i = 0; i < visibleIndices.length; i++) {
        const g = visibleIndices[i]!;
        const eRel = (dosData.energies[g] ?? 0) - eFermi;
        const v = Math.abs(values[g] ?? 0) * sign;
        if (isVertical) {
          pts.push([dosToCoord(v), energyToDosCoord(eRel)]);
        } else {
          pts.push([energyToDosCoord(eRel), dosToCoord(v)]);
        }
      }
      const strokePath = buildPolylinePath(pts);
      if (pts.length < 2) {
        return { strokePath, fillPath: '' };
      }

      const first = pts[0]!;
      const last = pts[pts.length - 1]!;
      const fillPath = isVertical
        ? `${strokePath} L ${fmt2(zeroDosCoord)} ${fmt2(last[1])} L ${fmt2(zeroDosCoord)} ${fmt2(first[1])} Z`
        : `${strokePath} L ${fmt2(last[0])} ${fmt2(zeroDosCoord)} L ${fmt2(first[0])} ${fmt2(zeroDosCoord)} Z`;
      return { strokePath, fillPath };
    };

    const series: PlotDosSeriesLayout[] = [];

    // Total DOS (Up and optional mirrored Down)
    if (dosSpins.includes('up')) {
      const { strokePath, fillPath } = buildDosPaths(totalUpSmeared, 1);
      series.push({
        id: 'dos-total-up',
        label: labels.totalDosLabel,
        spin: 'up',
        isTotal: true,
        stroke: colors.totalDosStroke,
        fill: colors.totalDosFill,
        fillOpacity: round2(dosFillOpacity * 0.75),
        strokeWidth: round2(lineWidth * 0.95),
        dashed: false,
        strokePath,
        fillPath,
      });
    }
    if (dosSpins.includes('down') && totalDownSmeared) {
      const sign: 1 | -1 = isMirrored ? -1 : 1;
      const { strokePath, fillPath } = buildDosPaths(totalDownSmeared, sign);
      series.push({
        id: 'dos-total-down',
        label: `${labels.totalDosLabel} (${labels.spinDownLabel})`,
        spin: 'down',
        isTotal: true,
        stroke: colors.totalDosStroke,
        fill: colors.totalDosFill,
        fillOpacity: round2(dosFillOpacity * 0.65),
        strokeWidth: round2(lineWidth * 0.95),
        dashed: !isMirrored,
        strokePath,
        fillPath,
      });
    }

    pushLegendItem({
      id: 'dos-total',
      label: labels.totalDosLabel,
      color: colors.totalDosStroke,
      dashed: false,
      kind: 'line',
    });

    // Partial DOS (PDOS) channels
    for (const item of preparedPdos) {
      if (dosSpins.includes('up')) {
        const { strokePath, fillPath } = buildDosPaths(item.up, 1);
        series.push({
          id: `pdos-${item.matcher.channel.id}-up`,
          label: item.matcher.channel.label,
          spin: 'up',
          isTotal: false,
          stroke: item.matcher.channel.color,
          fill: item.matcher.channel.color,
          fillOpacity: dosFillOpacity,
          strokeWidth: round2(lineWidth * 0.9),
          dashed: false,
          strokePath,
          fillPath,
        });
      }
      if (dosSpins.includes('down') && item.down) {
        const sign: 1 | -1 = isMirrored ? -1 : 1;
        const { strokePath, fillPath } = buildDosPaths(item.down, sign);
        series.push({
          id: `pdos-${item.matcher.channel.id}-down`,
          label: item.matcher.channel.label,
          spin: 'down',
          isTotal: false,
          stroke: item.matcher.channel.color,
          fill: item.matcher.channel.color,
          fillOpacity: round2(dosFillOpacity * 0.85),
          strokeWidth: round2(lineWidth * 0.9),
          dashed: !isMirrored,
          strokePath,
          fillPath,
        });
      }
      pushLegendItem({
        id: `ch-${item.matcher.channel.id}`,
        label: item.matcher.channel.label,
        color: item.matcher.channel.color,
        dashed: false,
        kind: 'swatch',
      });
    }

    const showEnergyTickLabels = resolvedLayout !== 'linked';

    dosPanel = {
      clipId: 'cellstudio-dos-clip',
      frame: dosFrame,
      orientation: effectiveDosOrientation,
      isSpinPolarizedMirrored: isMirrored,
      showEnergyTickLabels,
      energyTicks,
      dosTicks,
      fermiLineCoord,
      zeroDosCoord,
      series,
      energyAxisTitle: showEnergyTickLabels ? labels.energyAxisTitle : null,
      dosAxisTitle: labels.dosAxisTitle,
      dosTitleX: isVertical
        ? round2(dosFrame.x + dosFrame.width * 0.5)
        : 22,
      dosTitleY: isVertical
        ? round2(dosFrame.y + dosFrame.height + 44)
        : round2(dosFrame.y + dosFrame.height * 0.5),
      energyTitleX: isVertical
        ? 22
        : round2(dosFrame.x + dosFrame.width * 0.5),
      energyTitleY: isVertical
        ? round2(dosFrame.y + dosFrame.height * 0.5)
        : round2(dosFrame.y + dosFrame.height + 46),
    };
  }

  // =========================================================================
  // 3. COMPACT LEGEND BOX PLACEMENT (TOP-RIGHT INSIDE ACTIVE FRAME)
  // =========================================================================
  const legendVisible = showLegend && legendItems.length > 0;
  const legendRowH = Math.max(20, Math.round(fonts.legend * 1.48));
  const longestLabel = legendItems.reduce((acc, item) => Math.max(acc, item.label.length), 6);
  const legendWidth = Math.min(185, Math.max(96, Math.round(longestLabel * fonts.legend * 0.62 + 40)));
  const legendHeight = legendItems.length * legendRowH + 12;
  const anchorFrame = dosPanel?.frame ?? bandPanel?.frame ?? {
    x: marginLeft,
    y: marginTop,
    width: innerWidth,
    height: innerHeight,
  };
  const legendX = round2(anchorFrame.x + anchorFrame.width - legendWidth - 10);
  const legendY = round2(anchorFrame.y + 10);

  return {
    viewBox: { width, height },
    resolvedLayout,
    effectiveDosOrientation,
    energyRange,
    dosMax: resolvedDosMax,
    eFermi,
    theme,
    colors,
    fonts,
    bandPanel,
    dosPanel,
    legend: {
      visible: legendVisible,
      x: legendX,
      y: legendY,
      width: legendWidth,
      height: legendHeight,
      items: legendItems,
    },
  };
}

function binarySearchNearest(arr: Float64Array, target: number): number {
  const n = arr.length;
  if (n <= 1) return 0;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((arr[mid] ?? 0) < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0) {
    const dPrev = Math.abs((arr[lo - 1] ?? 0) - target);
    const dCurr = Math.abs((arr[lo] ?? 0) - target);
    if (dPrev <= dCurr) return lo - 1;
  }
  return lo;
}

function resolveKSegmentLabel(
  bandData: BandStructureData,
  kDist: number,
): string | null {
  const ticks = bandData.ticks;
  if (ticks.length === 0) return null;
  if (ticks.length === 1) return ticks[0]!.label;

  for (let i = 0; i < ticks.length; i++) {
    if (Math.abs(ticks[i]!.kDist - kDist) < 1e-4) {
      return ticks[i]!.label;
    }
  }

  for (let i = 0; i < ticks.length - 1; i++) {
    const left = ticks[i]!;
    const right = ticks[i + 1]!;
    if (kDist >= left.kDist - 1e-6 && kDist <= right.kDist + 1e-6) {
      const leftName = left.label.includes('|')
        ? left.label.split('|').pop() ?? left.label
        : left.label;
      const rightName = right.label.includes('|')
        ? right.label.split('|')[0] ?? right.label
        : right.label;
      return `${leftName} -> ${rightName}`;
    }
  }
  return ticks[ticks.length - 1]!.label;
}

function isPointInsideRect(x: number, y: number, rect: PlotRect): boolean {
  return (
    x >= rect.x &&
    x <= rect.x + rect.width &&
    y >= rect.y &&
    y <= rect.y + rect.height
  );
}

/**
 * Evaluate interactive crosshair snapping and Top-3 orbital/element contribution
 * readouts for a pointer position in SVG viewBox coordinates.
 */
export function evaluatePlotCrosshair(
  svgX: number,
  svgY: number,
  layout: PlotLayoutResult,
  data: {
    readonly bandData: BandStructureData | null;
    readonly projectedBand: ProjectedBandData | null;
    readonly dosData: DosData | null;
    readonly channels: readonly PlotProjectionChannel[];
    readonly spinDisplay?: SpinDisplayFilter;
    readonly dosSmearing?: number;
    readonly dataCache?: ElectronicPlotDataCache | null;
  },
): PlotCrosshairHit | null {
  const [eMin, eMax] = layout.energyRange;
  const spinDisplay = data.spinDisplay ?? 'both';

  // 1. Band panel snap
  if (layout.bandPanel && data.bandData && isPointInsideRect(svgX, svgY, layout.bandPanel.frame)) {
    const { frame, kMin, kMax } = layout.bandPanel;
    const kSpan = Math.max(1e-9, kMax - kMin);
    const targetK = kMin + ((svgX - frame.x) / frame.width) * kSpan;
    const kIndex = binarySearchNearest(data.bandData.kDistances, targetK);
    const snappedKDist = data.bandData.kDistances[kIndex] ?? 0;
    const snappedX = round2(frame.x + ((snappedKDist - kMin) / kSpan) * frame.width);

    const energyToY = (eRel: number): number =>
      frame.y + frame.height * (1 - (eRel - eMin) / (eMax - eMin));

    const bandSpins = activeSpinsFor(data.bandData.spinMode, spinDisplay);
    let bestBand = 0;
    let bestSpin: 'up' | 'down' = bandSpins[0] ?? 'up';
    let bestEnergyRel = 0;
    let bestY = svgY;
    let bestDistY = Number.POSITIVE_INFINITY;

    for (const spin of bandSpins) {
      const energies =
        spin === 'down' && data.bandData.energiesDown
          ? data.bandData.energiesDown
          : data.bandData.energiesUp;

      for (let b = 0; b < data.bandData.nBands; b++) {
        const eRel =
          (energies[getBandValueIndex(kIndex, b, data.bandData.nBands)] ?? 0) -
          layout.eFermi;
        if (eRel < eMin - BAND_CULL_MARGIN_EV || eRel > eMax + BAND_CULL_MARGIN_EV) {
          continue;
        }
        const y = energyToY(eRel);
        const dist = Math.abs(y - svgY);
        if (dist < bestDistY) {
          bestDistY = dist;
          bestBand = b;
          bestSpin = spin;
          bestEnergyRel = eRel;
          bestY = round2(clamp(y, frame.y, frame.y + frame.height));
        }
      }
    }

    if (!Number.isFinite(bestDistY)) {
      return null;
    }

    // Top-3 orbital contributions from PROCAR
    const topContributions: CrosshairOrbitalContribution[] = [];
    const proj = data.projectedBand;
    if (
      proj &&
      proj.nKpoints === data.bandData.nKpoints &&
      proj.nBands === data.bandData.nBands
    ) {
      const weights =
        bestSpin === 'down' && proj.weightsDown ? proj.weightsDown : proj.weightsUp;
      const nOrb = proj.orbitalLabels.length;

      // Compute total site-projected weight at (kIndex, bestBand) for percentage denominator
      let totalStateWeight = 0;
      for (let sp = 0; sp < proj.speciesNames.length; sp++) {
        for (let orb = 0; orb < nOrb; orb++) {
          const idx = getProjectedWeightIndex(
            sp,
            orb,
            kIndex,
            bestBand,
            nOrb,
            proj.nKpoints,
            proj.nBands,
          );
          totalStateWeight += Math.max(0, weights[idx] ?? 0);
        }
      }

      if (totalStateWeight > 1e-6) {
        // Evaluate per-(species, shell) breakdown so users always see orbital detail (e.g. Br-p, Pb-s)
        const shells: readonly OrbitalShell[] = ['s', 'p', 'd', 'f'];
        const colorBySpecies = new Map<string, string>();
        for (const ch of data.channels) {
          if (!colorBySpecies.has(ch.species)) {
            colorBySpecies.set(ch.species, ch.color);
          }
        }
        const rawEntries: Array<{ label: string; color: string; weight: number }> = [];

        for (let sp = 0; sp < proj.speciesNames.length; sp++) {
          const spName = proj.speciesNames[sp]!;
          const spColor = colorBySpecies.get(spName) ?? layout.colors.bandUpStroke;
          for (const shell of shells) {
            const indices = getOrbitalIndicesForShell(proj.orbitalLabels, shell);
            if (indices.length === 0) continue;
            let wSum = 0;
            for (const orbIdx of indices) {
              const idx = getProjectedWeightIndex(
                sp,
                orbIdx,
                kIndex,
                bestBand,
                nOrb,
                proj.nKpoints,
                proj.nBands,
              );
              wSum += Math.max(0, weights[idx] ?? 0);
            }
            if (wSum > 1e-5) {
              rawEntries.push({
                label: `${spName}-${shell}`,
                color: spColor,
                weight: wSum,
              });
            }
          }
        }

        rawEntries.sort((a, b) => b.weight - a.weight);
        for (let i = 0; i < Math.min(3, rawEntries.length); i++) {
          const entry = rawEntries[i]!;
          topContributions.push({
            label: entry.label,
            color: entry.color,
            value: entry.weight,
            percent: round2((entry.weight / totalStateWeight) * 100),
          });
        }
      }
    }

    return {
      kind: 'band',
      svgX: snappedX,
      svgY: bestY,
      kIndex,
      kDist: snappedKDist,
      bandIndex: bestBand + 1,
      spin: bestSpin,
      energyRelEv: bestEnergyRel,
      kSegmentLabel: resolveKSegmentLabel(data.bandData, snappedKDist),
      topContributions,
    };
  }

  // 2. DOS panel snap
  if (layout.dosPanel && data.dosData && isPointInsideRect(svgX, svgY, layout.dosPanel.frame)) {
    const { frame, orientation } = layout.dosPanel;
    const isVertical = orientation === 'vertical';
    const targetEnergyRel = isVertical
      ? eMin + (1 - (svgY - frame.y) / frame.height) * (eMax - eMin)
      : eMin + ((svgX - frame.x) / frame.width) * (eMax - eMin);

    const gridIndex = binarySearchNearest(
      data.dosData.energies,
      targetEnergyRel + layout.eFermi,
    );
    const snappedEnergyRel = (data.dosData.energies[gridIndex] ?? 0) - layout.eFermi;

    const smearing = Math.max(0, data.dosSmearing ?? 0);
    const cacheMatches =
      data.dataCache !== undefined &&
      data.dataCache !== null &&
      data.dataCache.dosData === data.dosData &&
      Math.abs(data.dataCache.dosSmearing - smearing) < 1e-9 &&
      data.dataCache.totalUpSmeared !== null;
    const totalUpArr = cacheMatches
      ? data.dataCache!.totalUpSmeared!
      : smearing > 0
        ? applyGaussianSmearing(data.dosData.totalUp, data.dosData.energies, smearing)
        : data.dosData.totalUp;
    const totalDownArr = cacheMatches
      ? data.dataCache!.totalDownSmeared
      : data.dosData.totalDown !== null
        ? smearing > 0
          ? applyGaussianSmearing(data.dosData.totalDown, data.dosData.energies, smearing)
          : data.dosData.totalDown
        : null;

    const totalUp = Math.abs(totalUpArr[gridIndex] ?? 0);
    const totalDown = totalDownArr ? Math.abs(totalDownArr[gridIndex] ?? 0) : null;

    const snappedEnergyCoord = isVertical
      ? round2(frame.y + frame.height * (1 - (snappedEnergyRel - eMin) / (eMax - eMin)))
      : round2(frame.x + ((snappedEnergyRel - eMin) / (eMax - eMin)) * frame.width);

    const topContributions: CrosshairOrbitalContribution[] = [];
    if (data.dosData.hasPartial && data.dosData.partialUp) {
      const matchers = matchChannelsToDataset(
        data.channels,
        data.dosData.speciesNames,
        data.dosData.orbitalLabels,
      );
      const nOrb = data.dosData.orbitalLabels.length;
      const entries: Array<{ label: string; color: string; value: number }> = [];
      let sumChannels = 0;

      for (const matcher of matchers) {
        let val = 0;
        for (const orbIdx of matcher.orbitalIndices) {
          const idx = getPartialDosIndex(
            matcher.speciesIndex,
            orbIdx,
            gridIndex,
            nOrb,
            data.dosData.nGrid,
          );
          val += Math.abs(data.dosData.partialUp[idx] ?? 0);
          if (data.dosData.partialDown && spinDisplay !== 'up') {
            val += Math.abs(data.dosData.partialDown[idx] ?? 0);
          }
        }
        if (val > 1e-6) {
          sumChannels += val;
          entries.push({
            label: matcher.channel.label,
            color: matcher.channel.color,
            value: val,
          });
        }
      }

      entries.sort((a, b) => b.value - a.value);
      const denom = Math.max(sumChannels, totalUp + (totalDown ?? 0), 1e-6);
      for (let i = 0; i < Math.min(3, entries.length); i++) {
        const entry = entries[i]!;
        topContributions.push({
          label: entry.label,
          color: entry.color,
          value: round2(entry.value),
          percent: round2((entry.value / denom) * 100),
        });
      }
    }

    return {
      kind: 'dos',
      svgX: isVertical ? round2(clamp(svgX, frame.x, frame.x + frame.width)) : snappedEnergyCoord,
      svgY: isVertical ? snappedEnergyCoord : round2(clamp(svgY, frame.y, frame.y + frame.height)),
      gridIndex,
      energyRelEv: snappedEnergyRel,
      totalUp: round2(totalUp),
      totalDown: totalDown !== null ? round2(totalDown) : null,
      topContributions,
    };
  }

  return null;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Serialize a PlotLayoutResult into a self-contained, valid XML SVG string
 * suitable for direct lossless .svg download or offscreen Canvas PNG rasterization.
 */
export function buildStandaloneSvgString(layout: PlotLayoutResult): string {
  const { width, height } = layout.viewBox;
  const { colors, fonts } = layout;
  const parts: string[] = [];

  parts.push('<?xml version="1.0" encoding="UTF-8"?>');
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">`,
  );
  parts.push(
    `<style>` +
      `.cs-txt{font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;}` +
      `.cs-num{font-variant-numeric:tabular-nums;}` +
      `</style>`,
  );

  // Defs: ClipPaths + Gap Arrowhead
  parts.push('<defs>');
  if (layout.bandPanel) {
    const f = layout.bandPanel.frame;
    parts.push(
      `<clipPath id="${escapeXml(layout.bandPanel.clipId)}"><rect x="${fmt2(f.x)}" y="${fmt2(f.y)}" width="${fmt2(f.width)}" height="${fmt2(f.height)}" /></clipPath>`,
    );
  }
  if (layout.dosPanel) {
    const f = layout.dosPanel.frame;
    parts.push(
      `<clipPath id="${escapeXml(layout.dosPanel.clipId)}"><rect x="${fmt2(f.x)}" y="${fmt2(f.y)}" width="${fmt2(f.width)}" height="${fmt2(f.height)}" /></clipPath>`,
    );
  }
  parts.push(
    `<marker id="cs-gap-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">` +
      `<path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="${escapeXml(colors.gapAccent)}" />` +
      `</marker>`,
  );
  parts.push('</defs>');

  // Optional background rect (omitted for transparent export)
  if (colors.background !== null) {
    parts.push(
      `<rect x="0" y="0" width="${width}" height="${height}" fill="${escapeXml(colors.background)}" />`,
    );
  }

  // Band Panel
  if (layout.bandPanel) {
    const bp = layout.bandPanel;
    const f = bp.frame;
    parts.push(`<g data-panel="band">`);

    // Clipped plot interior
    parts.push(`<g clip-path="url(#${escapeXml(bp.clipId)})">`);

    // High-symmetry vertical dashed lines
    for (const tick of bp.kTicks) {
      if (tick.x <= f.x + 0.5 || tick.x >= f.x + f.width - 0.5) continue;
      parts.push(
        `<line x1="${fmt2(tick.x)}" y1="${fmt2(f.y)}" x2="${fmt2(tick.x)}" y2="${fmt2(f.y + f.height)}" stroke="${escapeXml(colors.gridLine)}" stroke-width="1" stroke-dasharray="4 3" />`,
      );
    }

    // E_F = 0 horizontal dashed line
    if (bp.fermiY !== null) {
      parts.push(
        `<line x1="${fmt2(f.x)}" y1="${fmt2(bp.fermiY)}" x2="${fmt2(f.x + f.width)}" y2="${fmt2(bp.fermiY)}" stroke="${escapeXml(colors.fermiLine)}" stroke-width="1.2" stroke-dasharray="5 4" />`,
      );
    }

    // Fatband ribbons
    for (const rib of bp.fatbandRibbons) {
      parts.push(
        `<polygon points="${escapeXml(rib.points)}" fill="${escapeXml(rib.fill)}" fill-opacity="${fmt2(rib.opacity)}" stroke="none" />`,
      );
    }

    // Plain or base band curves (batched compound paths)
    for (const curve of bp.batchedCurves) {
      const dashAttr = curve.dashed ? ' stroke-dasharray="5 3"' : '';
      const opAttr = curve.opacity < 1 ? ` stroke-opacity="${fmt2(curve.opacity)}"` : '';
      parts.push(
        `<path d="${escapeXml(curve.d)}" fill="none" stroke="${escapeXml(curve.stroke)}" stroke-width="${fmt2(curve.strokeWidth)}" stroke-linejoin="round" stroke-linecap="round"${dashAttr}${opAttr} />`,
      );
    }

    // Colorline segments (quantized batched paths)
    for (const batch of bp.batchedColorlinePaths) {
      const dashAttr = batch.dashed ? ' stroke-dasharray="5 3"' : '';
      parts.push(
        `<path d="${escapeXml(batch.d)}" fill="none" stroke="${escapeXml(batch.stroke)}" stroke-width="${fmt2(batch.strokeWidth)}" stroke-linejoin="round" stroke-linecap="round"${dashAttr} />`,
      );
    }

    // VBM / CBM markers and Band Gap arrow
    if (bp.gapAnnotation) {
      const ga = bp.gapAnnotation;
      parts.push(
        `<line x1="${fmt2(ga.arrowX1)}" y1="${fmt2(ga.arrowY1)}" x2="${fmt2(ga.arrowX2)}" y2="${fmt2(ga.arrowY2)}" stroke="${escapeXml(colors.gapAccent)}" stroke-width="1.4" stroke-dasharray="4 3" marker-end="url(#cs-gap-arrow)" />`,
      );
      parts.push(
        `<circle cx="${fmt2(ga.vbm.x)}" cy="${fmt2(ga.vbm.y)}" r="4.5" fill="${escapeXml(colors.vbmFill)}" stroke="${escapeXml(colors.gapAccent)}" stroke-width="2" />`,
      );
      parts.push(
        `<circle cx="${fmt2(ga.cbm.x)}" cy="${fmt2(ga.cbm.y)}" r="4.5" fill="${escapeXml(colors.cbmFill)}" stroke="${escapeXml(colors.gapAccent)}" stroke-width="1.6" />`,
      );
      parts.push(
        `<text class="cs-txt cs-num" x="${fmt2(ga.labelX)}" y="${fmt2(ga.labelY)}" text-anchor="${ga.labelAnchor}" font-size="${fonts.annotation}" font-weight="600" fill="${escapeXml(colors.gapAccent)}">${escapeXml(ga.labelText)}</text>`,
      );
    }

    parts.push('</g>');

    // Full 4-side box frame
    parts.push(
      `<rect x="${fmt2(f.x)}" y="${fmt2(f.y)}" width="${fmt2(f.width)}" height="${fmt2(f.height)}" fill="none" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1.4" />`,
    );

    // Inward Y ticks (left and right) + left numeric labels
    for (const tick of bp.yTicks) {
      const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
      parts.push(
        `<line x1="${fmt2(f.x)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
      );
      parts.push(
        `<line x1="${fmt2(f.x + f.width)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + f.width - len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
      );
      if (tick.isMajor && tick.label) {
        parts.push(
          `<text class="cs-txt cs-num" x="${fmt2(f.x - 10)}" y="${fmt2(tick.coord + fonts.tick * 0.35)}" text-anchor="end" font-size="${fonts.tick}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
        );
      }
    }

    // High-symmetry K ticks (bottom and top inward) + labels
    for (const tick of bp.kTicks) {
      parts.push(
        `<line x1="${fmt2(tick.x)}" y1="${fmt2(f.y + f.height)}" x2="${fmt2(tick.x)}" y2="${fmt2(f.y + f.height - MAJOR_TICK_LEN)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
      );
      parts.push(
        `<line x1="${fmt2(tick.x)}" y1="${fmt2(f.y)}" x2="${fmt2(tick.x)}" y2="${fmt2(f.y + MAJOR_TICK_LEN)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
      );
      parts.push(
        `<text class="cs-txt" x="${fmt2(tick.x)}" y="${fmt2(f.y + f.height + fonts.tick + 8)}" text-anchor="middle" font-size="${fonts.tick}" font-weight="500" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
      );
    }

    // Rotated Y energy axis title
    parts.push(
      `<text class="cs-txt" x="${fmt2(bp.energyTitleX)}" y="${fmt2(bp.energyTitleY)}" text-anchor="middle" font-size="${fonts.axisTitle}" font-weight="500" fill="${escapeXml(colors.textPrimary)}" transform="rotate(-90 ${fmt2(bp.energyTitleX)} ${fmt2(bp.energyTitleY)})">${escapeXml(bp.energyAxisTitle)}</text>`,
    );

    parts.push('</g>');
  }

  // DOS Panel
  if (layout.dosPanel) {
    const dp = layout.dosPanel;
    const f = dp.frame;
    const isVertical = dp.orientation === 'vertical';
    parts.push(`<g data-panel="dos">`);

    // Clipped plot interior
    parts.push(`<g clip-path="url(#${escapeXml(dp.clipId)})">`);

    // Zero DOS mirror axis for ISPIN=2
    if (dp.isSpinPolarizedMirrored) {
      if (isVertical) {
        parts.push(
          `<line x1="${fmt2(dp.zeroDosCoord)}" y1="${fmt2(f.y)}" x2="${fmt2(dp.zeroDosCoord)}" y2="${fmt2(f.y + f.height)}" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1" />`,
        );
      } else {
        parts.push(
          `<line x1="${fmt2(f.x)}" y1="${fmt2(dp.zeroDosCoord)}" x2="${fmt2(f.x + f.width)}" y2="${fmt2(dp.zeroDosCoord)}" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1" />`,
        );
      }
    }

    // E_F = 0 reference dashed line
    if (dp.fermiLineCoord !== null) {
      if (isVertical) {
        parts.push(
          `<line x1="${fmt2(f.x)}" y1="${fmt2(dp.fermiLineCoord)}" x2="${fmt2(f.x + f.width)}" y2="${fmt2(dp.fermiLineCoord)}" stroke="${escapeXml(colors.fermiLine)}" stroke-width="1.2" stroke-dasharray="5 4" />`,
        );
      } else {
        parts.push(
          `<line x1="${fmt2(dp.fermiLineCoord)}" y1="${fmt2(f.y)}" x2="${fmt2(dp.fermiLineCoord)}" y2="${fmt2(f.y + f.height)}" stroke="${escapeXml(colors.fermiLine)}" stroke-width="1.2" stroke-dasharray="5 4" />`,
        );
      }
    }

    // DOS area fills first, then crisp strokes
    for (const s of dp.series) {
      if (s.fillPath && s.fillOpacity > 0) {
        parts.push(
          `<path d="${escapeXml(s.fillPath)}" fill="${escapeXml(s.fill)}" fill-opacity="${fmt2(s.fillOpacity)}" stroke="none" />`,
        );
      }
    }
    for (const s of dp.series) {
      if (!s.strokePath) continue;
      const dashAttr = s.dashed ? ' stroke-dasharray="5 3"' : '';
      parts.push(
        `<path d="${escapeXml(s.strokePath)}" fill="none" stroke="${escapeXml(s.stroke)}" stroke-width="${fmt2(s.strokeWidth)}" stroke-linejoin="round"${dashAttr} />`,
      );
    }

    parts.push('</g>');

    // Full 4-side box frame
    parts.push(
      `<rect x="${fmt2(f.x)}" y="${fmt2(f.y)}" width="${fmt2(f.width)}" height="${fmt2(f.height)}" fill="none" stroke="${escapeXml(colors.frameStroke)}" stroke-width="1.4" />`,
    );

    if (isVertical) {
      // Energy axis is vertical (Y)
      for (const tick of dp.energyTicks) {
        const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
        parts.push(
          `<line x1="${fmt2(f.x)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        parts.push(
          `<line x1="${fmt2(f.x + f.width)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + f.width - len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        if (dp.showEnergyTickLabels && tick.isMajor && tick.label) {
          parts.push(
            `<text class="cs-txt cs-num" x="${fmt2(f.x - 10)}" y="${fmt2(tick.coord + fonts.tick * 0.35)}" text-anchor="end" font-size="${fonts.tick}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
          );
        }
      }
      // DOS axis is horizontal (X)
      for (const tick of dp.dosTicks) {
        const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
        parts.push(
          `<line x1="${fmt2(tick.coord)}" y1="${fmt2(f.y + f.height)}" x2="${fmt2(tick.coord)}" y2="${fmt2(f.y + f.height - len)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        parts.push(
          `<line x1="${fmt2(tick.coord)}" y1="${fmt2(f.y)}" x2="${fmt2(tick.coord)}" y2="${fmt2(f.y + len)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        if (tick.isMajor && tick.label) {
          parts.push(
            `<text class="cs-txt cs-num" x="${fmt2(tick.coord)}" y="${fmt2(f.y + f.height + fonts.tick + 8)}" text-anchor="middle" font-size="${fonts.tick}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
          );
        }
      }
      parts.push(
        `<text class="cs-txt" x="${fmt2(dp.dosTitleX)}" y="${fmt2(dp.dosTitleY)}" text-anchor="middle" font-size="${fonts.axisTitle}" font-weight="500" fill="${escapeXml(colors.textPrimary)}">${escapeXml(dp.dosAxisTitle)}</text>`,
      );
      if (dp.energyAxisTitle) {
        parts.push(
          `<text class="cs-txt" x="${fmt2(dp.energyTitleX)}" y="${fmt2(dp.energyTitleY)}" text-anchor="middle" font-size="${fonts.axisTitle}" font-weight="500" fill="${escapeXml(colors.textPrimary)}" transform="rotate(-90 ${fmt2(dp.energyTitleX)} ${fmt2(dp.energyTitleY)})">${escapeXml(dp.energyAxisTitle)}</text>`,
        );
      }
    } else {
      // Horizontal standalone DOS: Energy on X, DOS on Y
      for (const tick of dp.energyTicks) {
        const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
        parts.push(
          `<line x1="${fmt2(tick.coord)}" y1="${fmt2(f.y + f.height)}" x2="${fmt2(tick.coord)}" y2="${fmt2(f.y + f.height - len)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        parts.push(
          `<line x1="${fmt2(tick.coord)}" y1="${fmt2(f.y)}" x2="${fmt2(tick.coord)}" y2="${fmt2(f.y + len)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        if (tick.isMajor && tick.label) {
          parts.push(
            `<text class="cs-txt cs-num" x="${fmt2(tick.coord)}" y="${fmt2(f.y + f.height + fonts.tick + 8)}" text-anchor="middle" font-size="${fonts.tick}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
          );
        }
      }
      for (const tick of dp.dosTicks) {
        const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
        parts.push(
          `<line x1="${fmt2(f.x)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        parts.push(
          `<line x1="${fmt2(f.x + f.width)}" y1="${fmt2(tick.coord)}" x2="${fmt2(f.x + f.width - len)}" y2="${fmt2(tick.coord)}" stroke="${escapeXml(colors.tickStroke)}" stroke-width="1.2" />`,
        );
        if (tick.isMajor && tick.label) {
          parts.push(
            `<text class="cs-txt cs-num" x="${fmt2(f.x - 10)}" y="${fmt2(tick.coord + fonts.tick * 0.35)}" text-anchor="end" font-size="${fonts.tick}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(tick.label)}</text>`,
          );
        }
      }
      if (dp.energyAxisTitle) {
        parts.push(
          `<text class="cs-txt" x="${fmt2(dp.energyTitleX)}" y="${fmt2(dp.energyTitleY)}" text-anchor="middle" font-size="${fonts.axisTitle}" font-weight="500" fill="${escapeXml(colors.textPrimary)}">${escapeXml(dp.energyAxisTitle)}</text>`,
        );
      }
      parts.push(
        `<text class="cs-txt" x="${fmt2(dp.dosTitleX)}" y="${fmt2(dp.dosTitleY)}" text-anchor="middle" font-size="${fonts.axisTitle}" font-weight="500" fill="${escapeXml(colors.textPrimary)}" transform="rotate(-90 ${fmt2(dp.dosTitleX)} ${fmt2(dp.dosTitleY)})">${escapeXml(dp.dosAxisTitle)}</text>`,
      );
    }

    parts.push('</g>');
  }

  // Legend
  if (layout.legend.visible && layout.legend.items.length > 0) {
    const leg = layout.legend;
    const rowH = Math.max(20, Math.round(fonts.legend * 1.48));
    parts.push('<g data-panel="legend">');
    parts.push(
      `<rect x="${fmt2(leg.x)}" y="${fmt2(leg.y)}" width="${fmt2(leg.width)}" height="${fmt2(leg.height)}" rx="3" fill="${escapeXml(colors.legendBg)}" fill-opacity="0.92" stroke="${escapeXml(colors.legendBorder)}" stroke-width="1" />`,
    );
    for (let i = 0; i < leg.items.length; i++) {
      const item = leg.items[i]!;
      const cy = leg.y + 6 + (i + 0.5) * rowH;
      if (item.kind === 'swatch') {
        parts.push(
          `<rect x="${fmt2(leg.x + 10)}" y="${fmt2(cy - 5)}" width="14" height="10" rx="1.5" fill="${escapeXml(item.color)}" fill-opacity="0.72" stroke="${escapeXml(item.color)}" stroke-width="1" />`,
        );
      } else {
        const dashAttr = item.dashed ? ' stroke-dasharray="4 2.5"' : '';
        parts.push(
          `<line x1="${fmt2(leg.x + 9)}" y1="${fmt2(cy)}" x2="${fmt2(leg.x + 25)}" y2="${fmt2(cy)}" stroke="${escapeXml(item.color)}" stroke-width="2.2"${dashAttr} />`,
        );
      }
      parts.push(
        `<text class="cs-txt" x="${fmt2(leg.x + 31)}" y="${fmt2(cy + fonts.legend * 0.35)}" font-size="${fonts.legend}" fill="${escapeXml(colors.textPrimary)}">${escapeXml(item.label)}</text>`,
      );
    }
    parts.push('</g>');
  }

  parts.push('</svg>');
  return parts.join('\n');
}
