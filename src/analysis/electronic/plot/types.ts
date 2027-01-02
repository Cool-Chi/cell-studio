/**
 * Headless plot layout, geometry, crosshair, stage, and magnifier contracts
 * for VASP electronic structure rendering and publication SVG export.
 *
 * Pure TypeScript type definitions: zero runtime dependencies.
 */
import type {
  BandGapResult,
  BandStructureData,
  DosData,
  FermiSource,
  ProjectedBandData,
} from '../types';
import type {
  UnfoldedBandData,
  UnfoldingColorMode,
} from '../unfolding/types';

export type PlotLayoutMode = 'auto' | 'linked' | 'band' | 'dos';
export type ResolvedPlotLayoutMode = 'linked' | 'band' | 'dos';
export type DosOrientation = 'horizontal' | 'vertical';
export type BandProjectionStyle = 'plain' | 'colorline' | 'fatband';
export type SpinDisplayFilter = 'both' | 'up' | 'down';
export type PlotThemeMode = 'light' | 'dark' | 'publication-light' | 'transparent';
export type PlotAspectRatioPreset = 'auto' | '16:9' | '4:3';
export type PlotLineStyle = 'solid' | 'dashed' | 'dotted' | 'dash-dot';

export interface MobilePlotStageMetricsInput {
  readonly isPortraitMobile: boolean;
  readonly aspectRatioPreset: PlotAspectRatioPreset;
  readonly extraSheetInsetPx: number;
  readonly isHudHiddenForSheet: boolean;
  readonly hostWidthPx: number;
  readonly hostHeightPx: number;
  readonly innerTopOffsetPx: number;
  readonly innerWidthPx: number;
  readonly innerHeightPx: number;
  readonly viewBox: { readonly width: number; readonly height: number };
}

export interface MobilePlotStageMetricsResult {
  readonly active: boolean;
  readonly availableWidthPx: number;
  readonly availableHeightPx: number;
  readonly hudClearancePx: number;
  readonly bottomOccupancyPx: number;
  readonly scale: number;
  readonly shiftYPx: number;
  readonly plotTransformCss: string;
  readonly hudOpacity: number;
  readonly hudHidden: boolean;
  readonly hudTransformCss: string;
}

export interface MobilePlotStageTransform {
  readonly active: boolean;
  readonly shiftY: number;
  readonly scale: number;
  readonly hudShiftY: number;
  readonly plotTransformCss: string;
  readonly hudTransformCss: string;
}

export interface MagnifierViewBoxResult {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly viewBoxAttr: string;
}

export interface PlotProjectionChannel {
  readonly id: string;
  readonly species: string;
  readonly orbital: string;
  readonly label: string;
  readonly color: string;
  readonly enabled: boolean;
}

export interface AxisTitleSegment {
  readonly text: string;
  readonly subscript: boolean;
}

export interface PlotLegendPosition {
  readonly rx: number;
  readonly ry: number;
}

export interface ResolvedPlotLabels {
  readonly energyAxisTitle: string;
  readonly dosAxisTitle: string;
  readonly totalDosLabel: string;
  readonly spinUpLabel: string;
  readonly spinDownLabel: string;
  readonly directLabel: string;
  readonly indirectLabel: string;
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
  /** Optional measured preview container dimensions (px) used when `aspectRatioPreset === 'auto'`. */
  readonly containerSize?: { readonly width: number; readonly height: number } | null;
  readonly showGapMarkers?: boolean;
  /** Zero-based index into SpinGapInfo.degeneratePairs for cycling degenerate VBM/CBM pairs. */
  readonly activeGapPairIndex?: number;
  /** When true, collapses the band-gap energy interval using a broken energy axis for non-metals. */
  readonly skipBandGap?: boolean;
  readonly showLegend?: boolean;
  /** Optional relative position [0, 1] x [0, 1] inside legendBounds; null uses default top-right. */
  readonly legendPosition?: PlotLegendPosition | null;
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
  /** Optional band unfolding payload (Popescu & Zunger spectral weights). */
  readonly unfoldedBand?: UnfoldedBandData | null;
  /** When true and `unfoldedBand` is provided, renders unfolded spectral-weight scatter instead of folded curves. */
  readonly showUnfolded?: boolean;
  /** Minimum spectral weight P threshold for unfolded dot culling (default 0.03). */
  readonly unfoldMinWeight?: number;
  /** Multiplier for unfolded scatter dot radius scaling (default 1.0). */
  readonly unfoldPointScale?: number;
  /** Color mode for unfolded scatter dots (defaults to 'projected' when compatible PROCAR is active, else 'monochrome'). */
  readonly unfoldColorMode?: UnfoldingColorMode;
  /** Optional user override for the energy axis title; empty/blank falls back to auto VBM/E_F title. */
  readonly energyAxisTitleOverride?: string;
  /** Axis title strings (optional, defaults to standard physics journal English). */
  readonly labels?: {
    readonly energyAxisTitle?: string;
    readonly absoluteEnergyAxisTitle?: string;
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

export interface PlotBatchedFillPath {
  readonly id: string;
  readonly d: string;
  readonly fill: string;
  readonly fillOpacity: number;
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
  readonly activePairIndex: number;
  readonly totalPairs: number;
}

export interface PlotAxisBreakMark {
  readonly x: number;
  readonly y: number;
  readonly orientation: 'vertical-axis' | 'horizontal-axis';
}

export type AxisBreakStatusReason =
  | 'active'
  | 'off'
  | 'metal'
  | 'no-gap-data'
  | 'out-of-window'
  | 'gap-too-narrow';

export interface PlotAxisBreakLayout {
  readonly enabled: boolean;
  readonly statusReason: AxisBreakStatusReason;
  readonly lowCutEv: number;
  readonly highCutEv: number;
  readonly breakGapPx: number;
  readonly breakCoordStart: number;
  readonly breakCoordEnd: number;
  readonly valenceShare: number;
  readonly conductionShare: number;
}

export interface PlotBandPanelLayout {
  readonly clipId: string;
  readonly outerClipId: string;
  readonly clipRects: readonly PlotRect[];
  readonly breakMarks: readonly PlotAxisBreakMark[];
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
  readonly isUnfolded?: boolean;
  readonly batchedUnfoldDots?: readonly PlotBatchedFillPath[];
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
  readonly lineStyle: PlotLineStyle;
  readonly strokeDasharray?: string;
  readonly strokePath: string;
  readonly fillPath: string;
}

export interface PlotDosPanelLayout {
  readonly clipId: string;
  readonly clipRects: readonly PlotRect[];
  readonly breakMarks: readonly PlotAxisBreakMark[];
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
  readonly lineStyle?: PlotLineStyle;
  readonly strokeDasharray?: string;
  readonly showFillBacking?: boolean;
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
  readonly axisBreak: PlotAxisBreakLayout;
  readonly dosMax: number;
  readonly eFermi: number;
  /** True when a valid finite E_F source was resolved; false when plotting absolute energy (zero-shift fallback). */
  readonly hasFermi: boolean;
  readonly theme: PlotThemeMode;
  readonly colors: PlotThemeColors;
  readonly fonts: PlotFontSizes;
  readonly bandPanel: PlotBandPanelLayout | null;
  readonly dosPanel: PlotDosPanelLayout | null;
  readonly legendBounds: PlotRect;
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
  readonly spectralWeight?: number;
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

export type EnergySliderTrackMode = 'fine' | 'full';

export interface EnergySliderTrackResult {
  readonly mode: EnergySliderTrackMode;
  readonly trackBounds: readonly [number, number];
  readonly fineBounds: readonly [number, number] | null;
  readonly fineHalfSpan: number | null;
  readonly canUseFine: boolean;
  readonly canExpandFull: boolean;
  readonly isAutoExpanded: boolean;
}

/** Internal RGB triplet used for PROCAR Colorline weighted mixing. */
export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** Internal resolved channel-to-dataset index binding. */
export interface ResolvedChannelMatcher {
  readonly channel: PlotProjectionChannel;
  readonly rgb: RgbColor;
  readonly speciesIndex: number;
  readonly orbitalIndices: readonly number[];
}

/** Internal input bundle shared by the top-level plot layout coordinator. */
export interface ElectronicPlotInput {
  readonly bandData: BandStructureData | null;
  readonly projectedBand: ProjectedBandData | null;
  readonly dosData: DosData | null;
  readonly bandGap: BandGapResult | null;
  readonly eFermi: number | null;
  readonly fermiSource?: FermiSource | null;
}
