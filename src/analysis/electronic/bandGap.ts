/**
 * Headless band gap, VBM/CBM extremum, metallic crossing, and direct/indirect classifier.
 *
 * Supports both occupation-based classification (threshold 0.5) and Fermi-level
 * crossing classification, with native ISPIN=2 spinUp / spinDown / overall reporting.
 */
import {
  getBandValueIndex,
  type BandExtremum,
  type BandGapPair,
  type BandGapResult,
  type BandStructureData,
  type SpinGapInfo,
} from './types';

export interface BandGapOptions {
  /** Classification strategy: 'auto' prefers valid occupations and falls back to eFermi. */
  readonly method?: 'auto' | 'occupation' | 'fermi';
  /** Occupation threshold separating valence (>= threshold) from conduction (< threshold). Default 0.5. */
  readonly occThreshold?: number;
  /** Tolerance for direct vs indirect k-point coincidence (1/Angstrom or fractional). Default 1e-4. */
  readonly directTolerance?: number;
  /** Energy tolerance (eV) for collecting degenerate VBM / CBM extrema across the k-path. Default 1e-3. */
  readonly degeneracyTolerance?: number;
  /** Optional unfolded spectral weights for spin-up channel ([k * nBands + b]). */
  readonly spectralWeightsUp?: Float32Array | null;
  /** Optional unfolded spectral weights for spin-down channel ([k * nBands + b]). */
  readonly spectralWeightsDown?: Float32Array | null;
  /** Minimum spectral weight P to include a state when spectral weights are supplied. Default 0.05. */
  readonly minSpectralWeight?: number;
}

const DEFAULT_OCC_THRESHOLD = 0.5;
const DEFAULT_DIRECT_TOLERANCE = 1e-4;
const DEFAULT_DEGENERACY_TOLERANCE = 1e-3;
const DEFAULT_MIN_SPECTRAL_WEIGHT = 0.05;
const MAX_DEGENERATE_PAIRS = 16;

function isStateVisible(
  spectralWeights: Float32Array | null,
  idx: number,
  minSpectralWeight: number,
): boolean {
  if (!spectralWeights) return true;
  const weight = spectralWeights[idx] ?? 0;
  return Number.isFinite(weight) && weight >= minSpectralWeight;
}

function emptySpinGapInfo(
  isMetal: boolean,
  vbm: BandExtremum | null = null,
  cbm: BandExtremum | null = null,
): SpinGapInfo {
  return {
    isMetal,
    gapEv: 0,
    isDirect: false,
    vbm,
    cbm,
    vbmCandidates: [],
    cbmCandidates: [],
    degeneratePairs: [],
  };
}

function resolveKLabel(
  bandData: BandStructureData,
  kIndex: number,
  kDist: number,
  tolerance: number,
): string | null {
  for (const tick of bandData.ticks) {
    if (Math.abs(tick.kDist - kDist) <= tolerance) {
      if (tick.isDiscontinuity && tick.label.includes('|')) {
        const parts = tick.label.split('|');
        const isBreakStart = bandData.segmentBreaks.includes(kIndex);
        return (isBreakStart ? parts[1] : parts[0]) ?? tick.label;
      }
      return tick.label;
    }
  }
  return null;
}

function areEquivalentKPoints(
  bandData: BandStructureData,
  kIndexA: number,
  kIndexB: number,
  kDistA: number,
  kDistB: number,
  tolerance: number,
): boolean {
  if (kIndexA === kIndexB) return true;
  if (Math.abs(kDistA - kDistB) <= tolerance) return true;

  const baseA = kIndexA * 3;
  const baseB = kIndexB * 3;
  const dk0 = (bandData.kPointsFrac[baseA] ?? 0) - (bandData.kPointsFrac[baseB] ?? 0);
  const dk1 = (bandData.kPointsFrac[baseA + 1] ?? 0) - (bandData.kPointsFrac[baseB + 1] ?? 0);
  const dk2 = (bandData.kPointsFrac[baseA + 2] ?? 0) - (bandData.kPointsFrac[baseB + 2] ?? 0);

  return (
    Math.abs(dk0 - Math.round(dk0)) <= tolerance &&
    Math.abs(dk1 - Math.round(dk1)) <= tolerance &&
    Math.abs(dk2 - Math.round(dk2)) <= tolerance
  );
}

function buildContinuousKRuns(
  nKpoints: number,
  segmentBreaks: readonly number[],
): Array<readonly [number, number]> {
  const runs: Array<readonly [number, number]> = [];
  if (nKpoints <= 0) return runs;
  const breakSet = new Set<number>(segmentBreaks);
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

function deduplicateExtremaByKDist(
  candidates: readonly BandExtremum[],
  kind: 'vbm' | 'cbm',
  directTolerance: number,
): BandExtremum[] {
  const result: BandExtremum[] = [];
  for (const cand of candidates) {
    const existingIdx = result.findIndex(
      (item) =>
        item.spin === cand.spin &&
        Math.abs(item.kDist - cand.kDist) <= directTolerance,
    );
    if (existingIdx < 0) {
      result.push(cand);
    } else {
      const existing = result[existingIdx]!;
      const isBetter =
        kind === 'vbm'
          ? cand.energy > existing.energy + 1e-9 ||
            (Math.abs(cand.energy - existing.energy) <= 1e-9 &&
              cand.kIndex < existing.kIndex)
          : cand.energy < existing.energy - 1e-9 ||
            (Math.abs(cand.energy - existing.energy) <= 1e-9 &&
              cand.kIndex < existing.kIndex);
      if (isBetter) {
        result[existingIdx] = cand;
      }
    }
  }
  result.sort((a, b) => a.kDist - b.kDist || a.kIndex - b.kIndex);
  return result;
}

function buildDegeneratePairs(
  bandData: BandStructureData,
  vbmCandidates: readonly BandExtremum[],
  cbmCandidates: readonly BandExtremum[],
  directTolerance: number,
): BandGapPair[] {
  const pairs: BandGapPair[] = [];
  for (const vCand of vbmCandidates) {
    for (const cCand of cbmCandidates) {
      const gapEv = cCand.energy - vCand.energy;
      if (gapEv <= 0) continue;
      const isDirect = areEquivalentKPoints(
        bandData,
        vCand.kIndex,
        cCand.kIndex,
        vCand.kDist,
        cCand.kDist,
        directTolerance,
      );
      pairs.push({
        vbm: vCand,
        cbm: cCand,
        isDirect,
        gapEv,
      });
    }
  }

  pairs.sort((a, b) => {
    if (a.isDirect !== b.isDirect) {
      return a.isDirect ? -1 : 1;
    }
    if (a.isDirect && b.isDirect) {
      const sameDistA = Math.abs(a.vbm.kDist - a.cbm.kDist) <= directTolerance ? 0 : 1;
      const sameDistB = Math.abs(b.vbm.kDist - b.cbm.kDist) <= directTolerance ? 0 : 1;
      if (sameDistA !== sameDistB) return sameDistA - sameDistB;
    }
    if (Math.abs(a.vbm.kDist - b.vbm.kDist) > directTolerance) {
      return a.vbm.kDist - b.vbm.kDist;
    }
    if (Math.abs(a.cbm.kDist - b.cbm.kDist) > directTolerance) {
      return a.cbm.kDist - b.cbm.kDist;
    }
    if (a.vbm.kIndex !== b.vbm.kIndex) {
      return a.vbm.kIndex - b.vbm.kIndex;
    }
    return a.cbm.kIndex - b.cbm.kIndex;
  });

  return pairs.slice(0, MAX_DEGENERATE_PAIRS);
}

function hasInformativeOccupations(
  occupations: Float32Array | null,
  occThreshold: number,
  spectralWeights: Float32Array | null,
  minSpectralWeight: number,
): boolean {
  if (!occupations || occupations.length === 0) return false;
  let hasOccupied = false;
  let hasUnoccupied = false;
  for (let i = 0; i < occupations.length; i++) {
    if (spectralWeights && !isStateVisible(spectralWeights, i, minSpectralWeight)) {
      continue;
    }
    const occ = occupations[i] ?? 0;
    if (occ >= occThreshold) {
      hasOccupied = true;
    } else {
      hasUnoccupied = true;
    }
    if (hasOccupied && hasUnoccupied) return true;
  }
  return false;
}

function evaluateSpinChannel(
  bandData: BandStructureData,
  spin: 'up' | 'down',
  energies: Float64Array,
  occupations: Float32Array | null,
  spectralWeights: Float32Array | null,
  eFermi: number | null | undefined,
  options: BandGapOptions,
): SpinGapInfo {
  const { nKpoints, nBands, kDistances } = bandData;
  if (nKpoints === 0 || nBands === 0) {
    return emptySpinGapInfo(false);
  }

  const method = options.method ?? 'auto';
  const occThreshold = options.occThreshold ?? DEFAULT_OCC_THRESHOLD;
  const directTolerance = options.directTolerance ?? DEFAULT_DIRECT_TOLERANCE;
  const degeneracyTolerance =
    options.degeneracyTolerance ?? DEFAULT_DEGENERACY_TOLERANCE;
  const minSpectralWeight =
    options.minSpectralWeight ?? DEFAULT_MIN_SPECTRAL_WEIGHT;
  const finiteFermi =
    eFermi !== null && eFermi !== undefined && Number.isFinite(eFermi) ? eFermi : null;

  let useOccupation = false;
  if (method === 'occupation') {
    useOccupation = occupations !== null;
  } else if (method === 'fermi') {
    useOccupation = false;
  } else {
    // 'auto': prefer informative occupations, otherwise fall back to eFermi
    if (
      hasInformativeOccupations(
        occupations,
        occThreshold,
        spectralWeights,
        minSpectralWeight,
      )
    ) {
      useOccupation = true;
    } else if (finiteFermi !== null) {
      useOccupation = false;
    } else {
      useOccupation = occupations !== null;
    }
  }

  if (!useOccupation && finiteFermi === null) {
    return emptySpinGapInfo(false);
  }

  let isMetal = false;
  let vbmEnergy = -Infinity;
  let vbmK = -1;
  let vbmBand = -1;

  let cbmEnergy = Infinity;
  let cbmK = -1;
  let cbmBand = -1;

  const valenceBands: number[] = [];
  const conductionBands: number[] = [];

  for (let b = 0; b < nBands; b++) {
    let bandMinE = Infinity;
    let bandMinK = -1;
    let bandMaxE = -Infinity;
    let bandMaxK = -1;
    let hasOcc = false;
    let hasUnocc = false;
    let hasValidState = false;

    for (let k = 0; k < nKpoints; k++) {
      const idx = getBandValueIndex(k, b, nBands);
      if (spectralWeights && !isStateVisible(spectralWeights, idx, minSpectralWeight)) {
        continue;
      }
      const energy = energies[idx] ?? 0;
      if (spectralWeights && !Number.isFinite(energy)) {
        continue;
      }
      hasValidState = true;

      if (energy < bandMinE) {
        bandMinE = energy;
        bandMinK = k;
      }
      if (energy > bandMaxE) {
        bandMaxE = energy;
        bandMaxK = k;
      }

      if (useOccupation && occupations) {
        const occ = occupations[idx] ?? 0;
        if (occ >= occThreshold) {
          hasOcc = true;
        } else {
          hasUnocc = true;
        }
      }
    }

    if (!hasValidState) {
      continue;
    }

    if (useOccupation) {
      if (hasOcc && hasUnocc) {
        isMetal = true;
      } else if (hasOcc) {
        valenceBands.push(b);
        if (bandMaxE > vbmEnergy) {
          vbmEnergy = bandMaxE;
          vbmK = bandMaxK;
          vbmBand = b;
        }
      } else if (hasUnocc) {
        conductionBands.push(b);
        if (bandMinE < cbmEnergy) {
          cbmEnergy = bandMinE;
          cbmK = bandMinK;
          cbmBand = b;
        }
      }
    } else {
      const ef = finiteFermi!;
      if (bandMinE < ef && bandMaxE > ef) {
        isMetal = true;
      } else if (bandMaxE <= ef) {
        valenceBands.push(b);
        if (bandMaxE > vbmEnergy) {
          vbmEnergy = bandMaxE;
          vbmK = bandMaxK;
          vbmBand = b;
        }
      } else {
        conductionBands.push(b);
        if (bandMinE < cbmEnergy) {
          cbmEnergy = bandMinE;
          cbmK = bandMinK;
          cbmBand = b;
        }
      }
    }
  }

  if (isMetal) {
    return emptySpinGapInfo(true);
  }

  const vbm: BandExtremum | null =
    vbmK >= 0
      ? {
          energy: vbmEnergy,
          kIndex: vbmK,
          kDist: kDistances[vbmK] ?? 0,
          kLabel: resolveKLabel(bandData, vbmK, kDistances[vbmK] ?? 0, directTolerance),
          bandIndex: vbmBand,
          spin,
        }
      : null;

  const cbm: BandExtremum | null =
    cbmK >= 0
      ? {
          energy: cbmEnergy,
          kIndex: cbmK,
          kDist: kDistances[cbmK] ?? 0,
          kLabel: resolveKLabel(bandData, cbmK, kDistances[cbmK] ?? 0, directTolerance),
          bandIndex: cbmBand,
          spin,
        }
      : null;

  if (!vbm || !cbm) {
    return emptySpinGapInfo(false, vbm, cbm);
  }

  const gapEv = cbm.energy - vbm.energy;
  if (gapEv <= 0) {
    // Indirect band overlap (semimetal / metal)
    return emptySpinGapInfo(true, vbm, cbm);
  }

  // Collect all degenerate local-extremum VBM and CBM candidates within degeneracyTolerance
  const kRuns = buildContinuousKRuns(nKpoints, bandData.segmentBreaks);
  const rawVbmCandidates: BandExtremum[] = [vbm];
  for (const b of valenceBands) {
    for (const [runStart, runEnd] of kRuns) {
      for (let k = runStart; k <= runEnd; k++) {
        const idx = getBandValueIndex(k, b, nBands);
        if (spectralWeights && !isStateVisible(spectralWeights, idx, minSpectralWeight)) {
          continue;
        }
        const energy = energies[idx] ?? 0;
        if (spectralWeights && !Number.isFinite(energy)) continue;
        if (vbmEnergy - energy > degeneracyTolerance) continue;
        const kDist = kDistances[k] ?? 0;

        let prevK = k - 1;
        while (
          prevK >= runStart &&
          (Math.abs((kDistances[prevK] ?? 0) - kDist) <= directTolerance ||
            (spectralWeights !== null &&
              !isStateVisible(
                spectralWeights,
                getBandValueIndex(prevK, b, nBands),
                minSpectralWeight,
              )))
        ) {
          prevK--;
        }
        let nextK = k + 1;
        while (
          nextK <= runEnd &&
          (Math.abs((kDistances[nextK] ?? 0) - kDist) <= directTolerance ||
            (spectralWeights !== null &&
              !isStateVisible(
                spectralWeights,
                getBandValueIndex(nextK, b, nBands),
                minSpectralWeight,
              )))
        ) {
          nextK++;
        }

        const prevE =
          prevK >= runStart
            ? (energies[getBandValueIndex(prevK, b, nBands)] ?? -Infinity)
            : -Infinity;
        const nextE =
          nextK <= runEnd
            ? (energies[getBandValueIndex(nextK, b, nBands)] ?? -Infinity)
            : -Infinity;
        // Require local peak (or flat-top plateau) relative to distinct-kDist neighbors
        const isLocalMax = energy >= prevE - 1e-7 && energy >= nextE - 1e-7;
        if (!isLocalMax) continue;
        rawVbmCandidates.push({
          energy,
          kIndex: k,
          kDist,
          kLabel: resolveKLabel(bandData, k, kDist, directTolerance),
          bandIndex: b,
          spin,
        });
      }
    }
  }

  const rawCbmCandidates: BandExtremum[] = [cbm];
  for (const b of conductionBands) {
    for (const [runStart, runEnd] of kRuns) {
      for (let k = runStart; k <= runEnd; k++) {
        const idx = getBandValueIndex(k, b, nBands);
        if (spectralWeights && !isStateVisible(spectralWeights, idx, minSpectralWeight)) {
          continue;
        }
        const energy = energies[idx] ?? 0;
        if (spectralWeights && !Number.isFinite(energy)) continue;
        if (energy - cbmEnergy > degeneracyTolerance) continue;
        const kDist = kDistances[k] ?? 0;

        let prevK = k - 1;
        while (
          prevK >= runStart &&
          (Math.abs((kDistances[prevK] ?? 0) - kDist) <= directTolerance ||
            (spectralWeights !== null &&
              !isStateVisible(
                spectralWeights,
                getBandValueIndex(prevK, b, nBands),
                minSpectralWeight,
              )))
        ) {
          prevK--;
        }
        let nextK = k + 1;
        while (
          nextK <= runEnd &&
          (Math.abs((kDistances[nextK] ?? 0) - kDist) <= directTolerance ||
            (spectralWeights !== null &&
              !isStateVisible(
                spectralWeights,
                getBandValueIndex(nextK, b, nBands),
                minSpectralWeight,
              )))
        ) {
          nextK++;
        }

        const prevE =
          prevK >= runStart
            ? (energies[getBandValueIndex(prevK, b, nBands)] ?? Infinity)
            : Infinity;
        const nextE =
          nextK <= runEnd
            ? (energies[getBandValueIndex(nextK, b, nBands)] ?? Infinity)
            : Infinity;
        // Require local valley (or flat-bottom plateau) relative to distinct-kDist neighbors
        const isLocalMin = energy <= prevE + 1e-7 && energy <= nextE + 1e-7;
        if (!isLocalMin) continue;
        rawCbmCandidates.push({
          energy,
          kIndex: k,
          kDist,
          kLabel: resolveKLabel(bandData, k, kDist, directTolerance),
          bandIndex: b,
          spin,
        });
      }
    }
  }

  const vbmCandidates = deduplicateExtremaByKDist(
    rawVbmCandidates,
    'vbm',
    directTolerance,
  );
  const cbmCandidates = deduplicateExtremaByKDist(
    rawCbmCandidates,
    'cbm',
    directTolerance,
  );
  const degeneratePairs = buildDegeneratePairs(
    bandData,
    vbmCandidates,
    cbmCandidates,
    directTolerance,
  );

  const primaryPair = degeneratePairs[0];
  const primaryVbm = primaryPair?.vbm ?? vbm;
  const primaryCbm = primaryPair?.cbm ?? cbm;
  const isDirect =
    primaryPair?.isDirect ??
    areEquivalentKPoints(
      bandData,
      primaryVbm.kIndex,
      primaryCbm.kIndex,
      primaryVbm.kDist,
      primaryCbm.kDist,
      directTolerance,
    );

  return {
    isMetal: false,
    gapEv,
    isDirect,
    vbm: primaryVbm,
    cbm: primaryCbm,
    vbmCandidates,
    cbmCandidates,
    degeneratePairs,
  };
}

/**
 * Compute band gap, direct/indirect transition character, and VBM/CBM extrema.
 * For ISPIN=2, computes spinUp, spinDown, and cross-spin overall gap results.
 */
export function computeBandGap(
  bandData: BandStructureData,
  eFermi?: number | null,
  options: BandGapOptions = {},
): BandGapResult {
  const directTolerance = options.directTolerance ?? DEFAULT_DIRECT_TOLERANCE;
  const degeneracyTolerance =
    options.degeneracyTolerance ?? DEFAULT_DEGENERACY_TOLERANCE;
  const spinUp = evaluateSpinChannel(
    bandData,
    'up',
    bandData.energiesUp,
    bandData.occupationsUp,
    options.spectralWeightsUp ?? null,
    eFermi,
    options,
  );

  if (bandData.spinMode === 1 || !bandData.energiesDown) {
    return {
      overall: spinUp,
      spinUp,
      spinDown: null,
    };
  }

  const spinDown = evaluateSpinChannel(
    bandData,
    'down',
    bandData.energiesDown,
    bandData.occupationsDown,
    options.spectralWeightsDown ?? null,
    eFermi,
    options,
  );

  if (spinUp.isMetal || spinDown.isMetal) {
    return {
      overall: emptySpinGapInfo(true),
      spinUp,
      spinDown,
    };
  }

  let overallVbm: BandExtremum | null = null;
  if (spinUp.vbm && spinDown.vbm) {
    overallVbm = spinUp.vbm.energy >= spinDown.vbm.energy ? spinUp.vbm : spinDown.vbm;
  } else {
    overallVbm = spinUp.vbm ?? spinDown.vbm;
  }

  let overallCbm: BandExtremum | null = null;
  if (spinUp.cbm && spinDown.cbm) {
    overallCbm = spinUp.cbm.energy <= spinDown.cbm.energy ? spinUp.cbm : spinDown.cbm;
  } else {
    overallCbm = spinUp.cbm ?? spinDown.cbm;
  }

  if (!overallVbm || !overallCbm) {
    return {
      overall: emptySpinGapInfo(false, overallVbm, overallCbm),
      spinUp,
      spinDown,
    };
  }

  const overallGap = overallCbm.energy - overallVbm.energy;
  if (overallGap <= 0) {
    return {
      overall: emptySpinGapInfo(true, overallVbm, overallCbm),
      spinUp,
      spinDown,
    };
  }

  const overallVbmCandidates = deduplicateExtremaByKDist(
    [...spinUp.vbmCandidates, ...spinDown.vbmCandidates].filter(
      (c) => overallVbm!.energy - c.energy <= degeneracyTolerance,
    ),
    'vbm',
    directTolerance,
  );
  const overallCbmCandidates = deduplicateExtremaByKDist(
    [...spinUp.cbmCandidates, ...spinDown.cbmCandidates].filter(
      (c) => c.energy - overallCbm!.energy <= degeneracyTolerance,
    ),
    'cbm',
    directTolerance,
  );
  const overallDegeneratePairs = buildDegeneratePairs(
    bandData,
    overallVbmCandidates,
    overallCbmCandidates,
    directTolerance,
  );

  const primaryOverallPair = overallDegeneratePairs[0];
  const resolvedOverallVbm = primaryOverallPair?.vbm ?? overallVbm;
  const resolvedOverallCbm = primaryOverallPair?.cbm ?? overallCbm;
  const overallDirect =
    primaryOverallPair?.isDirect ??
    areEquivalentKPoints(
      bandData,
      resolvedOverallVbm.kIndex,
      resolvedOverallCbm.kIndex,
      resolvedOverallVbm.kDist,
      resolvedOverallCbm.kDist,
      directTolerance,
    );

  return {
    overall: {
      isMetal: false,
      gapEv: overallGap,
      isDirect: overallDirect,
      vbm: resolvedOverallVbm,
      cbm: resolvedOverallCbm,
      vbmCandidates: overallVbmCandidates,
      cbmCandidates: overallCbmCandidates,
      degeneratePairs: overallDegeneratePairs,
    },
    spinUp,
    spinDown,
  };
}
