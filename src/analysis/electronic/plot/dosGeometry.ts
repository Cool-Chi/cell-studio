/**
 * DOS and Partial DOS (PDOS) geometry builder, Stage A Gaussian-smearing
 * data cache, auto DOS upper-bound solver, ISPIN=2 mirrored layout, and
 * orbital line-styled SVG stroke/fill path assembly.
 *
 * Pure TypeScript: zero React, DOM, Three.js, Node, or WASM dependencies.
 */
import { applyGaussianSmearing } from '../doscarParser';
import {
  getPartialDosIndex,
  normalizeOrbitalLabel,
  type BandStructureData,
  type DosData,
} from '../types';
import {
  getStrokeDasharrayForLineStyle,
  matchChannelsToDataset,
  resolveOrbitalLineStyle,
} from './paletteAndStyle';
import {
  activeSpinsFor,
  buildPanelClipAndBreakMarks,
  buildPolylinePath,
  computeElectronicDataBounds,
  fmt2,
  generateEnergyAxisTicks,
  generateNiceAxisTicks,
  mapEnergyToAxisCoord,
  niceNumber,
  round2,
} from './scalesAndTicks';
import type {
  DosOrientation,
  ElectronicPlotDataCache,
  PlotAxisBreakLayout,
  PlotDosPanelLayout,
  PlotDosSeriesLayout,
  PlotLegendItem,
  PlotProjectionChannel,
  PlotRect,
  PlotThemeColors,
  PreparedSmearedPdosEntry,
  ResolvedChannelMatcher,
  ResolvedPlotLabels,
  ResolvedPlotLayoutMode,
  SpinDisplayFilter,
} from './types';

export function buildPdosCacheKey(species: string, orbital: string): string {
  return `${species.trim().toLowerCase()}:${normalizeOrbitalLabel(orbital)}`;
}

export function extractPdosSeries(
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

export interface BuildDosPanelParams {
  readonly dosFrame: PlotRect;
  readonly dosData: DosData;
  readonly resolvedLayout: ResolvedPlotLayoutMode;
  readonly effectiveDosOrientation: DosOrientation;
  readonly eFermi: number;
  readonly energyRange: readonly [number, number];
  readonly axisBreak: PlotAxisBreakLayout;
  readonly isZeroEnergyVisible: boolean;
  readonly spinDisplay: SpinDisplayFilter;
  readonly dosSmearing: number;
  readonly dosFillOpacity: number;
  readonly requestedDosMax?: number | null;
  readonly lineWidth: number;
  readonly channels: readonly PlotProjectionChannel[];
  readonly colors: PlotThemeColors;
  readonly labels: ResolvedPlotLabels;
  readonly dataCache?: ElectronicPlotDataCache | null;
  readonly yAxisTitleX: number;
  readonly xAxisTitleY: number;
}

export interface BuildDosPanelResult {
  readonly panel: PlotDosPanelLayout;
  readonly resolvedDosMax: number;
  readonly legendItems: readonly PlotLegendItem[];
}

export function buildDosPanelLayout(
  params: BuildDosPanelParams,
): BuildDosPanelResult {
  const {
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
    requestedDosMax,
    lineWidth,
    channels,
    colors,
    labels,
    dataCache,
    yAxisTitleX,
    xAxisTitleY,
  } = params;

  const [eMin, eMax] = energyRange;
  const dosSpins = activeSpinsFor(dosData.spinMode, spinDisplay);
  const isMirrored =
    dosData.spinMode === 2 &&
    dosData.totalDown !== null &&
    dosSpins.includes('up') &&
    dosSpins.includes('down');

  const matchedCache =
    dataCache &&
    dataCache.dosData === dosData &&
    Math.abs(dataCache.dosSmearing - dosSmearing) < 1e-9 &&
    dataCache.totalUpSmeared !== null
      ? dataCache
      : null;
  const cachedTotalUp = matchedCache?.totalUpSmeared ?? null;

  const totalUpSmeared =
    cachedTotalUp !== null
      ? cachedTotalUp
      : dosSmearing > 0
        ? applyGaussianSmearing(dosData.totalUp, dosData.energies, dosSmearing)
        : dosData.totalUp;
  const totalDownSmeared =
    matchedCache !== null
      ? matchedCache.totalDownSmeared
      : dosData.totalDown !== null
        ? dosSmearing > 0
          ? applyGaussianSmearing(dosData.totalDown, dosData.energies, dosSmearing)
          : dosData.totalDown
        : null;

  // Collect indices inside visible energy window (plus 0.15 eV buffer on each edge)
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
      const cachedEntry = matchedCache
        ? matchedCache.pdosByKey.get(cacheKey)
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
    const eRel = (dosData.energies[g] ?? 0) - eFermi;
    if (axisBreak.enabled && eRel > axisBreak.lowCutEv && eRel < axisBreak.highCutEv) {
      continue;
    }
    if (dosSpins.includes('up')) {
      maxPeak = Math.max(maxPeak, Math.abs(totalUpSmeared[g] ?? 0));
    }
    if (dosSpins.includes('down') && totalDownSmeared) {
      maxPeak = Math.max(maxPeak, Math.abs(totalDownSmeared[g] ?? 0));
    }
  }
  const autoMax = maxPeak > 1e-8 ? niceNumber(maxPeak * 1.12, false) : 1;
  const resolvedDosMax =
    requestedDosMax !== undefined &&
    requestedDosMax !== null &&
    Number.isFinite(requestedDosMax) &&
    requestedDosMax > 0
      ? requestedDosMax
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

  const energyToDosCoord = (eRel: number): number =>
    mapEnergyToAxisCoord(eRel, dosFrame, isVertical, energyRange, axisBreak);

  const zeroDosCoord = round2(dosToCoord(0));
  const fermiLineCoord = isZeroEnergyVisible ? round2(energyToDosCoord(0)) : null;

  const energyTicks = generateEnergyAxisTicks(
    energyRange,
    axisBreak,
    energyToDosCoord,
  );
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
  const legendItems: PlotLegendItem[] = [];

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
      lineStyle: 'solid',
      strokeDasharray: undefined,
      strokePath,
      fillPath,
    });
  }
  if (dosSpins.includes('down') && totalDownSmeared) {
    const sign: 1 | -1 = isMirrored ? -1 : 1;
    const { strokePath, fillPath } = buildDosPaths(totalDownSmeared, sign);
    const isDownDashed = !isMirrored;
    series.push({
      id: 'dos-total-down',
      label: `${labels.totalDosLabel} (${labels.spinDownLabel})`,
      spin: 'down',
      isTotal: true,
      stroke: colors.totalDosStroke,
      fill: colors.totalDosFill,
      fillOpacity: round2(dosFillOpacity * 0.65),
      strokeWidth: round2(lineWidth * 0.95),
      dashed: isDownDashed,
      lineStyle: isDownDashed ? 'dashed' : 'solid',
      strokeDasharray: isDownDashed ? '5 3' : undefined,
      strokePath,
      fillPath,
    });
  }

  legendItems.push({
    id: 'dos-total',
    label: labels.totalDosLabel,
    color: colors.totalDosStroke,
    dashed: false,
    kind: 'line',
    lineStyle: 'solid',
    strokeDasharray: undefined,
  });

  // Partial DOS (PDOS) channels with orbital-specific default line styles
  for (const item of preparedPdos) {
    const orbLineStyle = resolveOrbitalLineStyle(item.matcher.channel.orbital);
    const orbDasharray = getStrokeDasharrayForLineStyle(orbLineStyle);
    const isPatterned = orbLineStyle !== 'solid';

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
        strokeWidth: round2(lineWidth * 0.92),
        dashed: isPatterned,
        lineStyle: orbLineStyle,
        strokeDasharray: orbDasharray,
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
        strokeWidth: round2(lineWidth * 0.92),
        dashed: isPatterned,
        lineStyle: orbLineStyle,
        strokeDasharray: orbDasharray,
        strokePath,
        fillPath,
      });
    }
    legendItems.push({
      id: `ch-${item.matcher.channel.id}`,
      label: item.matcher.channel.label,
      color: item.matcher.channel.color,
      dashed: isPatterned,
      kind: 'line',
      lineStyle: orbLineStyle,
      strokeDasharray: orbDasharray,
      showFillBacking: dosFillOpacity > 0,
    });
  }

  const showEnergyTickLabels = resolvedLayout !== 'linked';
  const { clipRects, breakMarks } = buildPanelClipAndBreakMarks(
    dosFrame,
    isVertical,
    axisBreak,
  );

  return {
    panel: {
      clipId: 'cellstudio-dos-clip',
      clipRects,
      breakMarks,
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
      dosTitleX: isVertical ? round2(dosFrame.x + dosFrame.width * 0.5) : round2(yAxisTitleX),
      dosTitleY: isVertical
        ? round2(xAxisTitleY)
        : round2(dosFrame.y + dosFrame.height * 0.5),
      energyTitleX: isVertical
        ? round2(yAxisTitleX)
        : round2(dosFrame.x + dosFrame.width * 0.5),
      energyTitleY: isVertical
        ? round2(dosFrame.y + dosFrame.height * 0.5)
        : round2(xAxisTitleY),
    },
    resolvedDosMax,
    legendItems,
  };
}
