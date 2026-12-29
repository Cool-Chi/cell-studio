import type {
  BandProjectionStyle,
  BandStructureData,
  PlotLayoutResult,
  PlotLegendPosition,
  PlotRect,
  ProjectedBandData,
  UnfoldedBandData,
  UnfoldingColorMode,
} from '../../analysis/electronic';

export type LegendCornerKey =
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

export const LEGEND_CORNER_POSITIONS: Readonly<
  Record<LegendCornerKey, PlotLegendPosition>
> = {
  'top-left': { rx: 0, ry: 0 },
  'top-right': { rx: 1, ry: 0 },
  'bottom-left': { rx: 0, ry: 1 },
  'bottom-right': { rx: 1, ry: 1 },
};

export interface ClampLegendDragParams {
  readonly legend: Pick<PlotLayoutResult['legend'], 'x' | 'y' | 'width' | 'height'>;
  readonly legendBounds: PlotRect;
  readonly rawDx: number;
  readonly rawDy: number;
}

export interface ClampedLegendDragResult {
  readonly dx: number;
  readonly dy: number;
  readonly clampedX: number;
  readonly clampedY: number;
  readonly position: PlotLegendPosition;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

/**
 * Clamp a raw SVG-space legend drag delta inside `legendBounds` and project the
 * resulting top-left anchor back to normalized relative coordinates `(rx, ry)` in `[0, 1]`.
 */
export function clampLegendDragOffset({
  legend,
  legendBounds,
  rawDx,
  rawDy,
}: ClampLegendDragParams): ClampedLegendDragResult {
  const safeRawDx = Number.isFinite(rawDx) ? rawDx : 0;
  const safeRawDy = Number.isFinite(rawDy) ? rawDy : 0;
  const availW = Math.max(0, legendBounds.width - legend.width);
  const availH = Math.max(0, legendBounds.height - legend.height);
  const minX = legendBounds.x;
  const maxX = legendBounds.x + availW;
  const minY = legendBounds.y;
  const maxY = legendBounds.y + availH;

  const clampedX = Math.min(maxX, Math.max(minX, legend.x + safeRawDx));
  const clampedY = Math.min(maxY, Math.max(minY, legend.y + safeRawDy));

  const rx = availW > 1e-6 ? round4(clamp01((clampedX - minX) / availW)) : 0;
  const ry = availH > 1e-6 ? round4(clamp01((clampedY - minY) / availH)) : 0;

  return {
    dx: round2(clampedX - legend.x),
    dy: round2(clampedY - legend.y),
    clampedX: round2(clampedX),
    clampedY: round2(clampedY),
    position: { rx, ry },
  };
}

export function matchesLegendCorner(
  position: PlotLegendPosition | null,
  corner: LegendCornerKey,
): boolean {
  if (!position) return false;
  const target = LEGEND_CORNER_POSITIONS[corner];
  return (
    Math.abs(position.rx - target.rx) < 1e-3 &&
    Math.abs(position.ry - target.ry) < 1e-3
  );
}

export interface ElectronicLegendAvailabilityParams {
  readonly resolvedLayout: 'linked' | 'band' | 'dos';
  readonly hasDos: boolean;
  readonly bandData: BandStructureData | null;
  readonly projectedBand: ProjectedBandData | null;
  readonly unfoldedBand: UnfoldedBandData | null;
  readonly showUnfolded: boolean;
  readonly unfoldColorMode: UnfoldingColorMode;
  readonly projectionStyle: BandProjectionStyle;
  readonly enabledChannelSpecies: readonly string[];
}

/**
 * Pure helper mirroring plot geometry legend item generation so the Axes panel
 * only shows legend corner/reset controls when at least one legend item is rendered.
 */
export function hasElectronicLegendItems({
  resolvedLayout,
  hasDos,
  bandData,
  projectedBand,
  unfoldedBand,
  showUnfolded,
  unfoldColorMode,
  projectionStyle,
  enabledChannelSpecies,
}: ElectronicLegendAvailabilityParams): boolean {
  if ((resolvedLayout === 'dos' || resolvedLayout === 'linked') && hasDos) {
    return true;
  }

  const hasMatchingProjectedChannel =
    projectedBand !== null &&
    enabledChannelSpecies.some((sp) => projectedBand.speciesNames.includes(sp));

  const hasActiveUnfolded = Boolean(
    showUnfolded &&
      unfoldedBand &&
      unfoldedBand.nPrimKpoints > 0 &&
      unfoldedBand.nSuperBands > 0,
  );

  if (hasActiveUnfolded && unfoldedBand) {
    if (unfoldColorMode === 'weight-colormap') return true;
    if (unfoldColorMode === 'projected' && hasMatchingProjectedChannel) return true;
    return unfoldedBand.spinMode === 2;
  }

  if (bandData) {
    if (projectionStyle !== 'plain' && hasMatchingProjectedChannel) return true;
    return bandData.spinMode === 2;
  }

  return false;
}
