/**
 * Headless SVG plot geometry, layout, crosshair snapping, and standalone XML
 * serializer facade for VASP electronic structures (Band Structure, PROCAR
 * Colorline & Fatband, Total/Partial DOS, and Linked Shared-Y-Axis Band+DOS).
 *
 * Pure TypeScript: zero React, DOM, Three.js, Node, or WASM dependencies.
 * Guarantees 1:1 geometric parity between interactive canvas rendering and
 * offline SVG / high-DPI PNG publication export (ADR-035, ADR-039, ADR-054, ADR-058).
 */
import { buildBandPanelLayout } from './plot/bandGeometry';
import { buildDosPanelLayout, computeAutoDosMax } from './plot/dosGeometry';
import { computePlotFontSizes, getPlotThemeColors } from './plot/paletteAndStyle';
import {
  activeSpinsFor,
  clamp,
  computeResolvedLayoutMode,
  estimateMaxTickLabelWidth,
  estimateSvgTextWidth,
  generateNiceAxisTicks,
  mapEnergyToAxisCoord,
  resolveAxisBreakLayout,
  resolveEnergyAxisTitle,
  resolveEnergyRange,
  round2,
} from './plot/scalesAndTicks';
import { resolvePlotDimensions } from './plot/stageAndMagnifier';
import { buildUnfoldedBandPanelLayout } from './plot/unfoldGeometry';
import type {
  DosOrientation,
  ElectronicPlotInput,
  ElectronicPlotOptions,
  PlotBandPanelLayout,
  PlotDosPanelLayout,
  PlotLayoutResult,
  PlotLegendItem,
  PlotRect,
  PlotThemeMode,
  ResolvedPlotLabels,
  SpinDisplayFilter,
} from './plot/types';

export type {
  AxisBreakStatusReason, AxisTitleSegment, BandCrosshairHit, BandProjectionStyle,
  CrosshairOrbitalContribution, DosCrosshairHit, DosOrientation,
  ElectronicPlotDataCache, ElectronicPlotInput, ElectronicPlotOptions,
  EnergySliderTrackMode, EnergySliderTrackResult, MagnifierViewBoxResult,
  MobilePlotStageMetricsInput, MobilePlotStageMetricsResult,
  MobilePlotStageTransform, PlotAspectRatioPreset, PlotAxisBreakLayout,
  PlotAxisBreakMark, PlotAxisTick, PlotBandCurve, PlotBandPanelLayout,
  PlotBatchedFillPath, PlotBatchedPath, PlotColorlineSegment,
  PlotCrosshairHit, PlotDosPanelLayout, PlotDosSeriesLayout, PlotFatbandRibbon,
  PlotFontSizes, PlotGapAnnotation, PlotKTick, PlotLayoutMode, PlotLayoutResult,
  PlotLegendItem, PlotLegendPosition, PlotLineStyle, PlotProjectionChannel, PlotRect,
  PlotThemeColors, PlotThemeMode, PreparedSmearedPdosEntry, ResolvedPlotLayoutMode,
  SpinDisplayFilter,
} from './plot/types';

export { getStrokeDasharrayForLineStyle, resolveOrbitalLineStyle } from './plot/paletteAndStyle';
export {
  clampDualRange,
  computeElectronicDataBounds,
  computeSubscriptFontSize,
  estimateMaxTickLabelWidth,
  estimateSvgTextWidth,
  parseAxisTitleSegments,
  resolveEnergyAxisTitle,
  resolveEnergySliderTrack,
} from './plot/scalesAndTicks';
export {
  computeMagnifierScreenPosition,
  computeMagnifierViewBox,
  computeMobilePlotStageMetrics,
  computeMobilePlotStageTransform,
  resolvePlotDimensions,
} from './plot/stageAndMagnifier';
export { computeAutoDosMax, prepareElectronicPlotDataCache } from './plot/dosGeometry';
export { evaluatePlotCrosshair } from './plot/hitTesting';
export { buildStandaloneSvgString } from './plot/svgSerializer';
export {
  DEFAULT_UNFOLD_MIN_WEIGHT,
  DEFAULT_UNFOLD_POINT_SCALE,
  MAX_UNFOLD_PATH_BUCKETS,
  resolveUnfoldColormapHex,
} from './plot/unfoldGeometry';

/**
 * Compute complete headless SVG geometry and publication layout from parsed
 * Phase 1 electronic structure data.
 */
export function computeElectronicPlotLayout(
  input: ElectronicPlotInput,
  options: ElectronicPlotOptions = {},
): PlotLayoutResult {
  const { bandData, projectedBand, dosData, bandGap } = input;
  const unfoldedBand = options.unfoldedBand ?? null;
  const isUnfoldedActive =
    Boolean(options.showUnfolded) &&
    unfoldedBand !== null &&
    unfoldedBand.nPrimKpoints > 0 &&
    unfoldedBand.nSuperBands > 0;
  const rawEFermiCandidates = [
    input.eFermi,
    dosData?.eFermi,
    isUnfoldedActive ? unfoldedBand?.eFermiFromWavecar : null,
  ];
  let resolvedRawEFermi: number | null = null;
  for (const candidate of rawEFermiCandidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      resolvedRawEFermi = candidate;
      break;
    }
  }
  const hasFermi = resolvedRawEFermi !== null;
  const eFermi = resolvedRawEFermi ?? 0;

  const hasFoldedBand = bandData !== null && bandData.nKpoints > 0 && bandData.nBands > 0;
  const hasBand = isUnfoldedActive || hasFoldedBand;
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
    options.aspectRatioPreset ?? 'auto',
    options.containerSize,
  );
  const width = Math.max(420, Math.round(options.width ?? defaultDims.width));
  const height = Math.max(320, Math.round(options.height ?? defaultDims.height));

  const fontScale = clamp(options.fontScale ?? 1, 0.9, 1.35);
  const fonts = computePlotFontSizes(fontScale);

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
    hasFoldedBand ? bandData : null,
    hasDos ? dosData : null,
    eFermi,
    isUnfoldedActive ? unfoldedBand : null,
  );
  const [eMin, eMax] = energyRange;

  const resolvedEnergyAxisTitle = resolveEnergyAxisTitle({
    override: options.energyAxisTitleOverride,
    fermiSource: input.fermiSource,
    hasFermi,
    fallbackLabel: options.labels?.energyAxisTitle,
    absoluteFallbackLabel: options.labels?.absoluteEnergyAxisTitle,
  });

  const labels: ResolvedPlotLabels = {
    energyAxisTitle: resolvedEnergyAxisTitle,
    dosAxisTitle: options.labels?.dosAxisTitle ?? 'DOS (states/eV)',
    totalDosLabel: options.labels?.totalDosLabel ?? 'Total DOS',
    spinUpLabel: options.labels?.spinUpLabel ?? 'Spin-Up',
    spinDownLabel: options.labels?.spinDownLabel ?? 'Spin-Down',
    directLabel: options.labels?.directLabel ?? 'Direct',
    indirectLabel: options.labels?.indirectLabel ?? 'Indirect',
  };

  // Dynamic publication margins driven by actual tick widths and font sizes
  const isHorizontalStandaloneDos =
    resolvedLayout === 'dos' && effectiveDosOrientation === 'horizontal';
  const hasXAxisTitle = resolvedLayout === 'dos' || resolvedLayout === 'linked';
  const marginTop = 26;
  const xTickBottomOffset = fonts.tick + 8 + Math.ceil(fonts.tick * 0.28);
  const xTitleOffsetFromBottom = round2(
    xTickBottomOffset + 8 + Math.ceil(fonts.axisTitle * 0.85),
  );
  const xTitleDescenderPad = Math.ceil(fonts.axisTitle * 0.5);
  const marginBottom = hasXAxisTitle
    ? Math.ceil(Math.max(56, xTitleOffsetFromBottom + xTitleDescenderPad + 12))
    : Math.ceil(Math.max(44, xTickBottomOffset + 12));

  // Pre-estimate left Y-axis and rightmost X-axis tick label widths
  const previewEnergyTickLabels = generateNiceAxisTicks(
    eMin,
    eMax,
    6,
    (v) => v,
  )
    .filter((tick) => tick.isMajor && tick.label.length > 0)
    .map((tick) => tick.label);

  const previewDosMax =
    options.dosMax !== undefined &&
    options.dosMax !== null &&
    Number.isFinite(options.dosMax) &&
    options.dosMax > 0
      ? options.dosMax
      : hasDos && dosData
        ? computeAutoDosMax(
            dosData,
            eFermi,
            energyRange,
            spinDisplay,
            dosSmearing,
            options.dataCache,
          )
        : 1;
  const previewDosSpins = hasDos && dosData
    ? activeSpinsFor(dosData.spinMode, spinDisplay)
    : [];
  const previewDosMirrored =
    hasDos &&
    dosData !== null &&
    dosData.spinMode === 2 &&
    dosData.totalDown !== null &&
    previewDosSpins.includes('up') &&
    previewDosSpins.includes('down');
  const previewDosTickLabels = generateNiceAxisTicks(
    previewDosMirrored ? -previewDosMax : 0,
    previewDosMax,
    isHorizontalStandaloneDos ? 5 : 3,
    (v) => v,
    { absLabels: true },
  )
    .filter((tick) => tick.isMajor && tick.label.length > 0)
    .map((tick) => tick.label);

  const leftYTickLabels = isHorizontalStandaloneDos
    ? previewDosTickLabels
    : previewEnergyTickLabels;
  const maxYTickWidth = estimateMaxTickLabelWidth(leftYTickLabels, fonts.tick);
  const yTitleLeftExtent = Math.ceil(fonts.axisTitle * 0.75);
  const yTitleRightExtent = Math.ceil(fonts.axisTitle * 0.62);
  const yAxisTitleX = round2(14 + yTitleLeftExtent);
  const marginLeft = Math.ceil(
    Math.max(74, yAxisTitleX + yTitleRightExtent + 12 + maxYTickWidth + 10),
  );

  let rightmostXTickLabel = '';
  if (resolvedLayout === 'band') {
    const activeKTicks = isUnfoldedActive ? unfoldedBand?.ticks : bandData?.ticks;
    if (activeKTicks && activeKTicks.length > 0) {
      rightmostXTickLabel = activeKTicks[activeKTicks.length - 1]?.label ?? '';
    }
  } else if (isHorizontalStandaloneDos) {
    rightmostXTickLabel =
      previewEnergyTickLabels[previewEnergyTickLabels.length - 1] ?? '';
  } else {
    rightmostXTickLabel =
      previewDosTickLabels[previewDosTickLabels.length - 1] ?? '';
  }
  const marginRight = Math.ceil(
    Math.max(28, estimateSvgTextWidth(rightmostXTickLabel, fonts.tick) * 0.5 + 14),
  );
  const linkedGap = 18;

  const innerWidth = Math.max(180, width - marginLeft - marginRight);
  const innerHeight = Math.max(160, height - marginTop - marginBottom);
  const xAxisTitleY = round2(marginTop + innerHeight + xTitleOffsetFromBottom);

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

  const activeSpinMode =
    (isUnfoldedActive ? unfoldedBand?.spinMode : bandData?.spinMode) ??
    dosData?.spinMode ??
    1;
  const activeGap = bandGap
    ? activeSpinMode === 2 && spinDisplay === 'up'
      ? bandGap.spinUp
      : activeSpinMode === 2 && spinDisplay === 'down' && bandGap.spinDown
        ? bandGap.spinDown
        : bandGap.overall
    : null;

  const axisBreak = resolveAxisBreakLayout({
    requestSkipGap: options.skipBandGap ?? false,
    activeGap,
    eFermi,
    energyRange,
    isVerticalEnergyAxis: !isHorizontalStandaloneDos,
    axisOriginPx: isHorizontalStandaloneDos ? marginLeft : marginTop,
    axisSpanPx: isHorizontalStandaloneDos ? innerWidth : innerHeight,
  });

  const referenceVerticalFrame: PlotRect = bandFrame ??
    dosFrame ?? {
      x: marginLeft,
      y: marginTop,
      width: innerWidth,
      height: innerHeight,
    };

  // Shared vertical energy mapper (used by bandPanel and vertical/linked dosPanel)
  const energyToVerticalY = (eRel: number): number =>
    mapEnergyToAxisCoord(
      eRel,
      referenceVerticalFrame,
      true,
      energyRange,
      axisBreak,
    );

  const isZeroEnergyVisible =
    hasFermi &&
    0 >= eMin - 1e-9 &&
    0 <= eMax + 1e-9 &&
    (!axisBreak.enabled || 0 <= axisBreak.lowCutEv + 1e-9 || 0 >= axisBreak.highCutEv - 1e-9);

  const legendItems: PlotLegendItem[] = [];
  const seenLegendIds = new Set<string>();
  const pushLegendItem = (item: PlotLegendItem) => {
    if (seenLegendIds.has(item.id)) return;
    seenLegendIds.add(item.id);
    legendItems.push(item);
  };

  const hasDosPanel = dosFrame !== null && hasDos && dosData !== null;

  // 1. Band panel layout (unfolded scatter vs folded curves)
  let bandPanel: PlotBandPanelLayout | null = null;
  if (bandFrame && hasBand) {
    if (isUnfoldedActive && unfoldedBand) {
      const unfoldResult = buildUnfoldedBandPanelLayout({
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
        activeGapPairIndex: options.activeGapPairIndex ?? 0,
        energyTitleX: yAxisTitleX,
        unfoldMinWeight: options.unfoldMinWeight,
        unfoldPointScale: options.unfoldPointScale,
        unfoldColorMode: options.unfoldColorMode,
      });
      bandPanel = unfoldResult.panel;
      for (const item of unfoldResult.legendItems) {
        pushLegendItem(item);
      }
    } else if (hasFoldedBand && bandData) {
      const bandResult = buildBandPanelLayout({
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
        spinDownDashed: options.spinDownDashed ?? true,
        requestedProjectionStyle: options.projectionStyle ?? 'plain',
        channels,
        colors,
        labels,
        lineWidth,
        fatbandScale,
        fontScale,
        showGapMarkers,
        activeGapPairIndex: options.activeGapPairIndex ?? 0,
        energyTitleX: yAxisTitleX,
      });
      bandPanel = bandResult.panel;
      for (const item of bandResult.legendItems) {
        pushLegendItem(item);
      }
    }
  }

  // 2. DOS panel layout
  let dosPanel: PlotDosPanelLayout | null = null;
  let resolvedDosMax = 1;
  if (dosFrame && hasDos && dosData) {
    const dosResult = buildDosPanelLayout({
      dosFrame,
      dosData,
      resolvedLayout,
      effectiveDosOrientation,
      eFermi,
      energyRange,
      axisBreak,
      isZeroEnergyVisible,
      spinDisplay,
      dosSmearing,
      dosFillOpacity,
      requestedDosMax: options.dosMax,
      lineWidth,
      channels,
      colors,
      labels,
      dataCache: options.dataCache,
      yAxisTitleX,
      xAxisTitleY,
    });
    dosPanel = dosResult.panel;
    resolvedDosMax = dosResult.resolvedDosMax;
    for (const item of dosResult.legendItems) {
      pushLegendItem(item);
    }
  }

  // 3. Plot-area legend bounds (6px inner inset of active frame or linked union) & (rx, ry) clamping
  const LEGEND_BOUNDS_INSET = 6;
  const fallbackFrame: PlotRect = {
    x: marginLeft,
    y: marginTop,
    width: innerWidth,
    height: innerHeight,
  };
  let rawPlotBounds: PlotRect;
  if (bandPanel && dosPanel) {
    const minX = Math.min(bandPanel.frame.x, dosPanel.frame.x);
    const minY = Math.min(bandPanel.frame.y, dosPanel.frame.y);
    const maxX = Math.max(
      bandPanel.frame.x + bandPanel.frame.width,
      dosPanel.frame.x + dosPanel.frame.width,
    );
    const maxY = Math.max(
      bandPanel.frame.y + bandPanel.frame.height,
      dosPanel.frame.y + dosPanel.frame.height,
    );
    rawPlotBounds = {
      x: round2(minX),
      y: round2(minY),
      width: round2(maxX - minX),
      height: round2(maxY - minY),
    };
  } else {
    rawPlotBounds = bandPanel?.frame ?? dosPanel?.frame ?? fallbackFrame;
  }
  const legendBounds: PlotRect = {
    x: round2(rawPlotBounds.x + LEGEND_BOUNDS_INSET),
    y: round2(rawPlotBounds.y + LEGEND_BOUNDS_INSET),
    width: round2(Math.max(0, rawPlotBounds.width - LEGEND_BOUNDS_INSET * 2)),
    height: round2(Math.max(0, rawPlotBounds.height - LEGEND_BOUNDS_INSET * 2)),
  };

  const legendVisible = showLegend && legendItems.length > 0;
  const legendRowH = Math.max(20, Math.round(fonts.legend * 1.48));
  const longestLabel = legendItems.reduce((acc, item) => Math.max(acc, item.label.length), 6);
  const anchorFrame = dosPanel?.frame ?? bandPanel?.frame ?? fallbackFrame;
  const maxAllowedLegendW = Math.min(
    185,
    legendBounds.width,
    Math.max(88, anchorFrame.width - 12),
  );
  const legendWidth = Math.min(
    maxAllowedLegendW,
    Math.max(88, Math.round(longestLabel * fonts.legend * 0.62 + 38)),
  );
  const legendHeight = legendItems.length * legendRowH + 12;
  const availW = Math.max(0, legendBounds.width - legendWidth);
  const availH = Math.max(0, legendBounds.height - legendHeight);

  let legendX: number;
  let legendY: number;
  if (
    options.legendPosition &&
    Number.isFinite(options.legendPosition.rx) &&
    Number.isFinite(options.legendPosition.ry)
  ) {
    const rx = clamp(options.legendPosition.rx, 0, 1);
    const ry = clamp(options.legendPosition.ry, 0, 1);
    legendX = round2(legendBounds.x + rx * availW);
    legendY = round2(legendBounds.y + ry * availH);
  } else {
    const defaultX = Math.max(
      anchorFrame.x + LEGEND_BOUNDS_INSET,
      anchorFrame.x + anchorFrame.width - legendWidth - 8,
    );
    const defaultY = anchorFrame.y + 10;
    legendX = round2(clamp(defaultX, legendBounds.x, legendBounds.x + availW));
    legendY = round2(clamp(defaultY, legendBounds.y, legendBounds.y + availH));
  }

  return {
    viewBox: { width, height },
    resolvedLayout,
    effectiveDosOrientation,
    energyRange,
    axisBreak,
    dosMax: resolvedDosMax,
    eFermi,
    hasFermi,
    theme,
    colors,
    fonts,
    bandPanel,
    dosPanel,
    legendBounds,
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
