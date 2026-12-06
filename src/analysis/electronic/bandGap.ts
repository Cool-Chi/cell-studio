/**
 * Headless band gap, VBM/CBM extremum, metallic crossing, and direct/indirect classifier.
 *
 * Supports both occupation-based classification (threshold 0.5) and Fermi-level
 * crossing classification, with native ISPIN=2 spinUp / spinDown / overall reporting.
 */
import {
  getBandValueIndex,
  type BandExtremum,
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
}

const DEFAULT_OCC_THRESHOLD = 0.5;
const DEFAULT_DIRECT_TOLERANCE = 1e-4;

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

function hasInformativeOccupations(
  occupations: Float32Array | null,
  occThreshold: number,
): boolean {
  if (!occupations || occupations.length === 0) return false;
  let hasOccupied = false;
  let hasUnoccupied = false;
  for (let i = 0; i < occupations.length; i++) {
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
  eFermi: number | null | undefined,
  options: BandGapOptions,
): SpinGapInfo {
  const { nKpoints, nBands, kDistances } = bandData;
  if (nKpoints === 0 || nBands === 0) {
    return { isMetal: false, gapEv: 0, isDirect: false, vbm: null, cbm: null };
  }

  const method = options.method ?? 'auto';
  const occThreshold = options.occThreshold ?? DEFAULT_OCC_THRESHOLD;
  const directTolerance = options.directTolerance ?? DEFAULT_DIRECT_TOLERANCE;
  const finiteFermi =
    eFermi !== null && eFermi !== undefined && Number.isFinite(eFermi) ? eFermi : null;

  let useOccupation = false;
  if (method === 'occupation') {
    useOccupation = occupations !== null;
  } else if (method === 'fermi') {
    useOccupation = false;
  } else {
    // 'auto': prefer informative occupations, otherwise fall back to eFermi
    if (hasInformativeOccupations(occupations, occThreshold)) {
      useOccupation = true;
    } else if (finiteFermi !== null) {
      useOccupation = false;
    } else {
      useOccupation = occupations !== null;
    }
  }

  if (!useOccupation && finiteFermi === null) {
    return { isMetal: false, gapEv: 0, isDirect: false, vbm: null, cbm: null };
  }

  let isMetal = false;
  let vbmEnergy = -Infinity;
  let vbmK = -1;
  let vbmBand = -1;

  let cbmEnergy = Infinity;
  let cbmK = -1;
  let cbmBand = -1;

  for (let b = 0; b < nBands; b++) {
    let bandMinE = Infinity;
    let bandMinK = -1;
    let bandMaxE = -Infinity;
    let bandMaxK = -1;
    let hasOcc = false;
    let hasUnocc = false;

    for (let k = 0; k < nKpoints; k++) {
      const idx = getBandValueIndex(k, b, nBands);
      const energy = energies[idx] ?? 0;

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

    if (useOccupation) {
      if (hasOcc && hasUnocc) {
        isMetal = true;
      } else if (hasOcc) {
        if (bandMaxE > vbmEnergy) {
          vbmEnergy = bandMaxE;
          vbmK = bandMaxK;
          vbmBand = b;
        }
      } else if (hasUnocc) {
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
        if (bandMaxE > vbmEnergy) {
          vbmEnergy = bandMaxE;
          vbmK = bandMaxK;
          vbmBand = b;
        }
      } else {
        if (bandMinE < cbmEnergy) {
          cbmEnergy = bandMinE;
          cbmK = bandMinK;
          cbmBand = b;
        }
      }
    }
  }

  if (isMetal) {
    return {
      isMetal: true,
      gapEv: 0,
      isDirect: false,
      vbm: null,
      cbm: null,
    };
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
    return { isMetal: false, gapEv: 0, isDirect: false, vbm, cbm };
  }

  const gapEv = cbm.energy - vbm.energy;
  if (gapEv <= 0) {
    // Indirect band overlap (semimetal / metal)
    return {
      isMetal: true,
      gapEv: 0,
      isDirect: false,
      vbm,
      cbm,
    };
  }

  const isDirect = areEquivalentKPoints(
    bandData,
    vbm.kIndex,
    cbm.kIndex,
    vbm.kDist,
    cbm.kDist,
    directTolerance,
  );

  return {
    isMetal: false,
    gapEv,
    isDirect,
    vbm,
    cbm,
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
  const spinUp = evaluateSpinChannel(
    bandData,
    'up',
    bandData.energiesUp,
    bandData.occupationsUp,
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
    eFermi,
    options,
  );

  if (spinUp.isMetal || spinDown.isMetal) {
    return {
      overall: {
        isMetal: true,
        gapEv: 0,
        isDirect: false,
        vbm: null,
        cbm: null,
      },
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
      overall: {
        isMetal: false,
        gapEv: 0,
        isDirect: false,
        vbm: overallVbm,
        cbm: overallCbm,
      },
      spinUp,
      spinDown,
    };
  }

  const overallGap = overallCbm.energy - overallVbm.energy;
  if (overallGap <= 0) {
    return {
      overall: {
        isMetal: true,
        gapEv: 0,
        isDirect: false,
        vbm: overallVbm,
        cbm: overallCbm,
      },
      spinUp,
      spinDown,
    };
  }

  const overallDirect = areEquivalentKPoints(
    bandData,
    overallVbm.kIndex,
    overallCbm.kIndex,
    overallVbm.kDist,
    overallCbm.kDist,
    directTolerance,
  );

  return {
    overall: {
      isMetal: false,
      gapEv: overallGap,
      isDirect: overallDirect,
      vbm: overallVbm,
      cbm: overallCbm,
    },
    spinUp,
    spinDown,
  };
}
