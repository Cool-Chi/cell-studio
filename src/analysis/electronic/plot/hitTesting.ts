/**
 * Interactive crosshair snapping and Top-3 orbital/element contribution
 * readouts for Band Structure and DOS panels in SVG viewBox coordinates.
 *
 * Pure TypeScript: zero React, DOM, Three.js, Node, or WASM dependencies.
 */
import { applyGaussianSmearing } from '../doscarParser';
import {
  getBandValueIndex,
  getOrbitalIndicesForShell,
  getPartialDosIndex,
  getProjectedWeightIndex,
  type BandStructureData,
  type DosData,
  type KPathTick,
  type OrbitalShell,
  type ProjectedBandData,
} from '../types';
import type { UnfoldedBandData } from '../unfolding/types';
import { buildPdosCacheKey, extractPdosSeries } from './dosGeometry';
import { matchChannelsToDataset } from './paletteAndStyle';
import {
  activeSpinsFor,
  BAND_CULL_MARGIN_EV,
  clamp,
  invertAxisCoordToEnergy,
  mapEnergyToAxisCoord,
  round2,
} from './scalesAndTicks';
import { DEFAULT_UNFOLD_MIN_WEIGHT } from './unfoldGeometry';
import type {
  CrosshairOrbitalContribution,
  ElectronicPlotDataCache,
  PlotCrosshairHit,
  PlotLayoutResult,
  PlotProjectionChannel,
  PlotRect,
  SpinDisplayFilter,
} from './types';

/**
 * When multiple unfolded bands at the same primitive k-point lie within this vertical
 * SVG distance of the closest band, prefer the higher spectral weight state so principal
 * bands win over near-degenerate weak background states.
 */
const UNFOLD_CROSSHAIR_PROXIMITY_TIE_PX = 6;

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
  ticks: readonly KPathTick[],
  kDist: number,
): string | null {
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

function computeTopBandOrbitalContributions(
  proj: ProjectedBandData | null,
  projKIndex: number,
  bestBand: number,
  bestSpin: 'up' | 'down',
  channels: readonly PlotProjectionChannel[],
  fallbackColor: string,
): CrosshairOrbitalContribution[] {
  const topContributions: CrosshairOrbitalContribution[] = [];
  if (
    !proj ||
    projKIndex < 0 ||
    projKIndex >= proj.nKpoints ||
    bestBand < 0 ||
    bestBand >= proj.nBands
  ) {
    return topContributions;
  }

  const weights =
    bestSpin === 'down' && proj.weightsDown ? proj.weightsDown : proj.weightsUp;
  const nOrb = proj.orbitalLabels.length;

  let totalStateWeight = 0;
  for (let sp = 0; sp < proj.speciesNames.length; sp++) {
    for (let orb = 0; orb < nOrb; orb++) {
      const idx = getProjectedWeightIndex(
        sp,
        orb,
        projKIndex,
        bestBand,
        nOrb,
        proj.nKpoints,
        proj.nBands,
      );
      totalStateWeight += Math.max(0, weights[idx] ?? 0);
    }
  }

  if (totalStateWeight <= 1e-6) {
    return topContributions;
  }

  const shells: readonly OrbitalShell[] = ['s', 'p', 'd', 'f'];
  const colorBySpecies = new Map<string, string>();
  for (const ch of channels) {
    if (!colorBySpecies.has(ch.species)) {
      colorBySpecies.set(ch.species, ch.color);
    }
  }
  const rawEntries: Array<{ label: string; color: string; weight: number }> = [];

  for (let sp = 0; sp < proj.speciesNames.length; sp++) {
    const spName = proj.speciesNames[sp]!;
    const spColor = colorBySpecies.get(spName) ?? fallbackColor;
    for (const shell of shells) {
      const indices = getOrbitalIndicesForShell(proj.orbitalLabels, shell);
      if (indices.length === 0) continue;
      let wSum = 0;
      for (const orbIdx of indices) {
        const idx = getProjectedWeightIndex(
          sp,
          orbIdx,
          projKIndex,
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

  return topContributions;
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
    readonly unfoldedBand?: UnfoldedBandData | null;
    readonly showUnfolded?: boolean;
    readonly unfoldMinWeight?: number;
  },
): PlotCrosshairHit | null {
  const [eMin, eMax] = layout.energyRange;
  const spinDisplay = data.spinDisplay ?? 'both';
  const axisBreak = layout.axisBreak;

  const unfoldedBand = data.unfoldedBand ?? null;
  const isUnfoldedBandHit =
    Boolean(layout.bandPanel?.isUnfolded || data.showUnfolded) &&
    unfoldedBand !== null &&
    unfoldedBand.nPrimKpoints > 0 &&
    unfoldedBand.nSuperBands > 0;

  // 1a. Unfolded band panel snap (ghost-state culling + near-degenerate weight preference)
  if (
    layout.bandPanel &&
    isUnfoldedBandHit &&
    unfoldedBand &&
    isPointInsideRect(svgX, svgY, layout.bandPanel.frame)
  ) {
    if (
      axisBreak.enabled &&
      svgY > axisBreak.breakCoordStart &&
      svgY < axisBreak.breakCoordEnd
    ) {
      return null;
    }

    const { frame, kMin, kMax } = layout.bandPanel;
    const kSpan = Math.max(1e-9, kMax - kMin);
    const targetK = kMin + ((svgX - frame.x) / frame.width) * kSpan;
    const kIndex = binarySearchNearest(unfoldedBand.kDistances, targetK);
    const snappedKDist = unfoldedBand.kDistances[kIndex] ?? 0;
    const snappedX = round2(frame.x + ((snappedKDist - kMin) / kSpan) * frame.width);

    const energyToY = (eRel: number): number =>
      mapEnergyToAxisCoord(eRel, frame, true, layout.energyRange, axisBreak);

    const minWeight = clamp(
      data.unfoldMinWeight ?? DEFAULT_UNFOLD_MIN_WEIGHT,
      0,
      1,
    );
    const bandSpins = activeSpinsFor(unfoldedBand.spinMode, spinDisplay);
    const nSuperBands = unfoldedBand.nSuperBands;

    interface UnfoldSnapCandidate {
      readonly band: number;
      readonly spin: 'up' | 'down';
      readonly energyRel: number;
      readonly y: number;
      readonly distY: number;
      readonly weight: number;
    }

    const candidates: UnfoldSnapCandidate[] = [];
    let minDistY = Number.POSITIVE_INFINITY;

    for (const spin of bandSpins) {
      const energies =
        spin === 'down' && unfoldedBand.energiesDown
          ? unfoldedBand.energiesDown
          : unfoldedBand.energiesUp;
      const weights =
        spin === 'down' && unfoldedBand.weightsDown
          ? unfoldedBand.weightsDown
          : unfoldedBand.weightsUp;

      for (let b = 0; b < nSuperBands; b++) {
        const idx = getBandValueIndex(kIndex, b, nSuperBands);
        const rawWeight = weights[idx] ?? 0;
        if (!Number.isFinite(rawWeight) || rawWeight < minWeight) {
          continue;
        }
        const eRel = (energies[idx] ?? 0) - layout.eFermi;
        if (
          !Number.isFinite(eRel) ||
          eRel < eMin - BAND_CULL_MARGIN_EV ||
          eRel > eMax + BAND_CULL_MARGIN_EV
        ) {
          continue;
        }
        if (
          axisBreak.enabled &&
          eRel > axisBreak.lowCutEv &&
          eRel < axisBreak.highCutEv
        ) {
          continue;
        }
        const y = energyToY(eRel);
        const distY = Math.abs(y - svgY);
        if (distY < minDistY) {
          minDistY = distY;
        }
        candidates.push({
          band: b,
          spin,
          energyRel: eRel,
          y: round2(clamp(y, frame.y, frame.y + frame.height)),
          distY,
          weight: clamp(rawWeight, 0, 1),
        });
      }
    }

    if (candidates.length === 0 || !Number.isFinite(minDistY)) {
      return null;
    }

    // Order-independent tie-breaker: within proximity band of closest state, pick highest P
    const tieCutoff = minDistY + UNFOLD_CROSSHAIR_PROXIMITY_TIE_PX;
    let best: UnfoldSnapCandidate | null = null;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i]!;
      if (cand.distY > tieCutoff) continue;
      if (
        !best ||
        cand.weight > best.weight + 1e-6 ||
        (Math.abs(cand.weight - best.weight) <= 1e-6 && cand.distY < best.distY)
      ) {
        best = cand;
      }
    }

    if (!best) {
      return null;
    }

    const superK = unfoldedBand.primToSuperKIndex[kIndex] ?? -1;
    const proj = data.projectedBand;
    const topContributions =
      proj && proj.nBands === unfoldedBand.nSuperBands && superK >= 0 && superK < proj.nKpoints
        ? computeTopBandOrbitalContributions(
            proj,
            superK,
            best.band,
            best.spin,
            data.channels,
            layout.colors.bandUpStroke,
          )
        : [];

    return {
      kind: 'band',
      svgX: snappedX,
      svgY: best.y,
      kIndex,
      kDist: snappedKDist,
      bandIndex: best.band + 1,
      spin: best.spin,
      energyRelEv: best.energyRel,
      kSegmentLabel: resolveKSegmentLabel(unfoldedBand.ticks, snappedKDist),
      spectralWeight: best.weight,
      topContributions,
    };
  }

  // 1b. Folded band panel snap
  if (layout.bandPanel && data.bandData && isPointInsideRect(svgX, svgY, layout.bandPanel.frame)) {
    if (
      axisBreak.enabled &&
      svgY > axisBreak.breakCoordStart &&
      svgY < axisBreak.breakCoordEnd
    ) {
      return null;
    }
    const { frame, kMin, kMax } = layout.bandPanel;
    const kSpan = Math.max(1e-9, kMax - kMin);
    const targetK = kMin + ((svgX - frame.x) / frame.width) * kSpan;
    const kIndex = binarySearchNearest(data.bandData.kDistances, targetK);
    const snappedKDist = data.bandData.kDistances[kIndex] ?? 0;
    const snappedX = round2(frame.x + ((snappedKDist - kMin) / kSpan) * frame.width);

    const energyToY = (eRel: number): number =>
      mapEnergyToAxisCoord(eRel, frame, true, layout.energyRange, axisBreak);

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
        if (axisBreak.enabled && eRel > axisBreak.lowCutEv && eRel < axisBreak.highCutEv) {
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
    const proj = data.projectedBand;
    const topContributions =
      proj &&
      proj.nKpoints === data.bandData.nKpoints &&
      proj.nBands === data.bandData.nBands
        ? computeTopBandOrbitalContributions(
            proj,
            kIndex,
            bestBand,
            bestSpin,
            data.channels,
            layout.colors.bandUpStroke,
          )
        : [];

    return {
      kind: 'band',
      svgX: snappedX,
      svgY: bestY,
      kIndex,
      kDist: snappedKDist,
      bandIndex: bestBand + 1,
      spin: bestSpin,
      energyRelEv: bestEnergyRel,
      kSegmentLabel: resolveKSegmentLabel(data.bandData.ticks, snappedKDist),
      topContributions,
    };
  }

  // 2. DOS panel snap
  if (layout.dosPanel && data.dosData && isPointInsideRect(svgX, svgY, layout.dosPanel.frame)) {
    const { frame, orientation } = layout.dosPanel;
    const isVertical = orientation === 'vertical';
    const energyAxisCoord = isVertical ? svgY : svgX;
    if (
      axisBreak.enabled &&
      energyAxisCoord > axisBreak.breakCoordStart &&
      energyAxisCoord < axisBreak.breakCoordEnd
    ) {
      return null;
    }
    const targetEnergyRel = invertAxisCoordToEnergy(
      energyAxisCoord,
      frame,
      isVertical,
      layout.energyRange,
      axisBreak,
    );

    const gridIndex = binarySearchNearest(
      data.dosData.energies,
      targetEnergyRel + layout.eFermi,
    );
    const snappedEnergyRel = (data.dosData.energies[gridIndex] ?? 0) - layout.eFermi;

    const smearing = Math.max(0, data.dosSmearing ?? 0);
    const matchedCache =
      data.dataCache &&
      data.dataCache.dosData === data.dosData &&
      Math.abs(data.dataCache.dosSmearing - smearing) < 1e-9 &&
      data.dataCache.totalUpSmeared !== null
        ? data.dataCache
        : null;
    const cachedTotalUp = matchedCache?.totalUpSmeared ?? null;
    const totalUpArr =
      cachedTotalUp !== null
        ? cachedTotalUp
        : smearing > 0
          ? applyGaussianSmearing(data.dosData.totalUp, data.dosData.energies, smearing)
          : data.dosData.totalUp;
    const totalDownArr =
      matchedCache !== null
        ? matchedCache.totalDownSmeared
        : data.dosData.totalDown !== null
          ? smearing > 0
            ? applyGaussianSmearing(data.dosData.totalDown, data.dosData.energies, smearing)
            : data.dosData.totalDown
          : null;

    const totalUp = Math.abs(totalUpArr[gridIndex] ?? 0);
    const totalDown = totalDownArr ? Math.abs(totalDownArr[gridIndex] ?? 0) : null;

    const snappedEnergyCoord = round2(
      mapEnergyToAxisCoord(
        snappedEnergyRel,
        frame,
        isVertical,
        layout.energyRange,
        axisBreak,
      ),
    );

    const topContributions: CrosshairOrbitalContribution[] = [];
    const includeUp = spinDisplay !== 'down';
    const includeDown = data.dosData.partialDown !== null && spinDisplay !== 'up';
    if (data.dosData.hasPartial && data.dosData.partialUp && (includeUp || includeDown)) {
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
        const cacheKey = buildPdosCacheKey(
          matcher.channel.species,
          matcher.channel.orbital,
        );
        const cachedEntry = matchedCache
          ? matchedCache.pdosByKey.get(cacheKey)
          : undefined;

        if (cachedEntry) {
          if (includeUp) {
            val += Math.abs(cachedEntry.up[gridIndex] ?? 0);
          }
          if (includeDown && cachedEntry.down) {
            val += Math.abs(cachedEntry.down[gridIndex] ?? 0);
          }
        } else if (smearing > 0) {
          if (includeUp) {
            const rawUp = extractPdosSeries(
              data.dosData.partialUp,
              matcher,
              nOrb,
              data.dosData.nGrid,
            );
            const smearedUp = applyGaussianSmearing(rawUp, data.dosData.energies, smearing);
            val += Math.abs(smearedUp[gridIndex] ?? 0);
          }
          if (includeDown && data.dosData.partialDown) {
            const rawDown = extractPdosSeries(
              data.dosData.partialDown,
              matcher,
              nOrb,
              data.dosData.nGrid,
            );
            const smearedDown = applyGaussianSmearing(
              rawDown,
              data.dosData.energies,
              smearing,
            );
            val += Math.abs(smearedDown[gridIndex] ?? 0);
          }
        } else {
          for (const orbIdx of matcher.orbitalIndices) {
            const idx = getPartialDosIndex(
              matcher.speciesIndex,
              orbIdx,
              gridIndex,
              nOrb,
              data.dosData.nGrid,
            );
            if (includeUp) {
              val += Math.abs(data.dosData.partialUp[idx] ?? 0);
            }
            if (includeDown && data.dosData.partialDown) {
              val += Math.abs(data.dosData.partialDown[idx] ?? 0);
            }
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
      const activeTotalDos =
        (includeUp ? totalUp : 0) + (includeDown && totalDown !== null ? totalDown : 0);
      const denom = Math.max(sumChannels, activeTotalDos, 1e-6);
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
