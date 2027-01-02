/**
 * Headless Popescu & Zunger (2012) O(N_pw) zero-3D-grid band unfolding engine.
 *
 * Uses an inverted supercell k-point outer loop so each supercell band slice in
 * WAVECAR is read at most once even when multiple primitive k-points fold onto it.
 * Supports standard, ISPIN=2, SOC Spinor, Gamma-only ('x'/'z'), non-SOC time-reversal
 * -K0 matching, energy-window pruning, AbortSignal cancellation, and progress reporting.
 */
import { inv3, transpose3 } from '../../../core/math';
import type { Mat3, Vec3 } from '../../../core/types';
import { computeReciprocalKDistances } from '../fermiAndReciprocal';
import {
  DEFAULT_K_MATCH_TOLERANCE,
  DEFAULT_UNFOLD_ENERGY_WINDOW_REL,
} from './vaspConstants';
import {
  derivePrimitiveLattice,
  matchPrimitivePathToSupercellKPoints,
  samplePrimitiveKPath,
  validateTransformMatrix,
} from './unfoldingMath';
import {
  generateMatchedGvectorsForKPoint,
  readWavecarBandCoeffs,
  readWavecarHeader,
} from './wavecarReader';
import {
  UnfoldingError,
  type SampledPrimitiveKPath,
  type UnfoldedBandData,
  type UnfoldingComputationResult,
  type UnfoldingWarning,
  type UnfoldWavecarOptions,
  type WavecarMode,
} from './types';

const G_MATCH_TOL = 1e-5;

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new UnfoldingError('ABORTED', 'Band unfolding was aborted.');
  }
}

function isIntegerProjection(
  gx: number,
  gy: number,
  gz: number,
  invMT: Mat3,
): boolean {
  const d0 = gx * invMT[0][0] + gy * invMT[1][0] + gz * invMT[2][0];
  if (Math.abs(d0 - Math.round(d0)) >= G_MATCH_TOL) return false;
  const d1 = gx * invMT[0][1] + gy * invMT[1][1] + gz * invMT[2][1];
  if (Math.abs(d1 - Math.round(d1)) >= G_MATCH_TOL) return false;
  const d2 = gx * invMT[0][2] + gy * invMT[1][2] + gz * invMT[2][2];
  return Math.abs(d2 - Math.round(d2)) < G_MATCH_TOL;
}

interface MatchedPlaneWavePlan {
  readonly primK: number;
  readonly indices: Int32Array;
  /** Present only for Gamma-only mode: 1.0 (G=0 or both +-G) or 0.5 (single half). */
  readonly gammaFactors: Float32Array | null;
}

function buildMatchedPlan(
  primK: number,
  gShift: Vec3,
  isTimeReversal: boolean,
  gAll: Int32Array,
  invMT: Mat3,
  isGammaOnly: boolean,
): MatchedPlaneWavePlan {
  const nG = gAll.length / 3;
  const sx = gShift[0];
  const sy = gShift[1];
  const sz = gShift[2];

  if (!isGammaOnly) {
    const matched: number[] = [];
    if (!isTimeReversal) {
      for (let j = 0; j < nG; j++) {
        const b = j * 3;
        if (
          isIntegerProjection(
            gAll[b]! - sx,
            gAll[b + 1]! - sy,
            gAll[b + 2]! - sz,
            invMT,
          )
        ) {
          matched.push(j);
        }
      }
    } else {
      // Time-reversal: -K_s - G_s = K_c + g_p M^T => -(G_s + G_eff) * (M^-1)^T in Z^3
      for (let j = 0; j < nG; j++) {
        const b = j * 3;
        if (
          isIntegerProjection(
            -gAll[b]! - sx,
            -gAll[b + 1]! - sy,
            -gAll[b + 2]! - sz,
            invMT,
          )
        ) {
          matched.push(j);
        }
      }
    }
    return {
      primK,
      indices: Int32Array.from(matched),
      gammaFactors: null,
    };
  }

  // Gamma-only half-grid: j = 0 (G = 0) gets 1.0; j >= 1 tests +G_j (0.5) and -G_j (0.5)
  const matched: number[] = [];
  const factors: number[] = [];

  for (let j = 0; j < nG; j++) {
    const b = j * 3;
    const gx = gAll[b]!;
    const gy = gAll[b + 1]!;
    const gz = gAll[b + 2]!;

    if (j === 0 && gx === 0 && gy === 0 && gz === 0) {
      if (isIntegerProjection(-sx, -sy, -sz, invMT)) {
        matched.push(0);
        factors.push(1.0);
      }
      continue;
    }

    let factor = 0;
    if (!isTimeReversal) {
      if (isIntegerProjection(gx - sx, gy - sy, gz - sz, invMT)) {
        factor += 0.5;
      }
      if (isIntegerProjection(-gx - sx, -gy - sy, -gz - sz, invMT)) {
        factor += 0.5;
      }
    } else {
      if (isIntegerProjection(-gx - sx, -gy - sy, -gz - sz, invMT)) {
        factor += 0.5;
      }
      if (isIntegerProjection(gx - sx, gy - sy, gz - sz, invMT)) {
        factor += 0.5;
      }
    }

    if (factor > 0) {
      matched.push(j);
      factors.push(factor);
    }
  }

  return {
    primK,
    indices: Int32Array.from(matched),
    gammaFactors: Float32Array.from(factors),
  };
}

function resolveSampledPath(
  options: UnfoldWavecarOptions,
  primitiveLattice: Mat3,
): SampledPrimitiveKPath {
  if (options.sampledPath) {
    // Recompute kDistances against primitiveLattice so distances are always in B_p (1/Angstrom)
    const { kDistances } = computeReciprocalKDistances(
      options.sampledPath.kPointsPrimFrac,
      primitiveLattice,
      options.sampledPath.segmentBreaks,
    );
    const oldDist = options.sampledPath.kDistances;
    const ticks = options.sampledPath.ticks.map((tick) => {
      // Remap tick kDist proportionally if caller passed fractional-only sampledPath
      let bestIdx = 0;
      let bestErr = Infinity;
      for (let i = 0; i < oldDist.length; i++) {
        const err = Math.abs((oldDist[i] ?? 0) - tick.kDist);
        if (err < bestErr) {
          bestErr = err;
          bestIdx = i;
        }
      }
      return {
        ...tick,
        kDist: kDistances[bestIdx] ?? tick.kDist,
      };
    });
    return {
      ...options.sampledPath,
      kDistances,
      ticks,
    };
  }

  if (!options.vertices || options.vertices.length < 2) {
    throw new UnfoldingError(
      'INVALID_KPATH',
      'Either sampledPath or at least 2 primitive k-path vertices must be provided.',
    );
  }

  return samplePrimitiveKPath(
    options.vertices,
    options.pointsPerSegment ?? 20,
    primitiveLattice,
  );
}

/**
 * Unfold a VASP WAVECAR onto a primitive Brillouin zone k-path using the
 * Popescu & Zunger (2012) plane-wave projection method.
 */
export async function unfoldWavecar(
  options: UnfoldWavecarOptions,
): Promise<UnfoldingComputationResult> {
  const { reader, signal, onProgress } = options;
  throwIfAborted(signal);

  const { matrix: validM } = validateTransformMatrix(options.transformMatrix);
  let invMT: Mat3;
  try {
    invMT = transpose3(inv3(validM));
  } catch {
    throw new UnfoldingError('MATRIX_SINGULAR', 'Transformation matrix M is singular.');
  }

  onProgress?.({
    phase: 'header',
    completedSuperKpoints: 0,
    totalSuperKpoints: 0,
    fraction: 0,
  });

  const header = await readWavecarHeader(reader, {
    gammaHalfAxis: options.gammaHalfAxis ?? 'auto',
    signal,
  });

  const warnings: UnfoldingWarning[] = [];
  if (header.usedFallbackHsqdtm) {
    warnings.push({
      code: 'FALLBACK_HSQDTM_USED',
      message: 'Secondary WaveTrans cutoff constant was used to match WAVECAR sphere boundary.',
    });
  }

  const primitiveLattice =
    options.primitiveLattice ?? derivePrimitiveLattice(header.lattice, validM);
  const sampledPath = resolveSampledPath(options, primitiveLattice);
  const nPrimKpoints = sampledPath.nPrimKpoints;
  const nSuperBands = header.nBands;

  const matchResult = matchPrimitivePathToSupercellKPoints(
    sampledPath.kPointsPrimFrac,
    validM,
    header.kPointsFrac,
    {
      allowTimeReversal: !header.isSpinorSoc,
      tolerance: options.kMatchTolerance ?? DEFAULT_K_MATCH_TOLERANCE,
      ...(options.scfKpointOffset !== undefined
        ? { scfKpointOffset: options.scfKpointOffset }
        : {}),
    },
  );
  warnings.push(...matchResult.warnings);

  const totalEntries = nPrimKpoints * nSuperBands;
  const energiesUp = new Float64Array(totalEntries);
  const energiesDown = header.spinMode === 2 ? new Float64Array(totalEntries) : null;
  const weightsUp = new Float32Array(totalEntries);
  const weightsDown = header.spinMode === 2 ? new Float32Array(totalEntries) : null;

  // Group matched primitive k-points by supercell k-point index (inverted loop)
  interface SuperKGroupItem {
    readonly primK: number;
    readonly gShift: Vec3;
    readonly isTimeReversal: boolean;
  }
  const superKGroups = new Map<number, SuperKGroupItem[]>();

  for (let p = 0; p < nPrimKpoints; p++) {
    const superK = matchResult.primToSuperKIndex[p] ?? -1;
    const primRow = p * nSuperBands;

    if (superK < 0) {
      energiesUp.fill(Number.NaN, primRow, primRow + nSuperBands);
      if (energiesDown) {
        energiesDown.fill(Number.NaN, primRow, primRow + nSuperBands);
      }
      continue;
    }

    // Copy eigenvalues for matched k-point
    const superRow = superK * nSuperBands;
    energiesUp.set(
      header.energiesUp.subarray(superRow, superRow + nSuperBands),
      primRow,
    );
    if (energiesDown && header.energiesDown) {
      energiesDown.set(
        header.energiesDown.subarray(superRow, superRow + nSuperBands),
        primRow,
      );
    }

    const gBase = p * 3;
    const item: SuperKGroupItem = {
      primK: p,
      gShift: [
        matchResult.gShiftPerPrimK[gBase] ?? 0,
        matchResult.gShiftPerPrimK[gBase + 1] ?? 0,
        matchResult.gShiftPerPrimK[gBase + 2] ?? 0,
      ],
      isTimeReversal: matchResult.matchedByTimeReversal[p] === 1,
    };

    let list = superKGroups.get(superK);
    if (!list) {
      list = [];
      superKGroups.set(superK, list);
    }
    list.push(item);
  }

  // Energy-window pruning bounds
  const computedEnergyWindowRel: readonly [number, number] | null =
    options.energyWindowRel === undefined
      ? DEFAULT_UNFOLD_ENERGY_WINDOW_REL
      : options.energyWindowRel;

  const refEFermi =
    options.referenceEFermi !== undefined &&
    options.referenceEFermi !== null &&
    Number.isFinite(options.referenceEFermi)
      ? options.referenceEFermi
      : header.eFermi;

  const minAbsEnergy =
    computedEnergyWindowRel !== null
      ? refEFermi + Math.min(computedEnergyWindowRel[0], computedEnergyWindowRel[1])
      : -Infinity;
  const maxAbsEnergy =
    computedEnergyWindowRel !== null
      ? refEFermi + Math.max(computedEnergyWindowRel[0], computedEnergyWindowRel[1])
      : Infinity;

  const totalSuperKpoints = superKGroups.size;
  let completedSuperKpoints = 0;

  onProgress?.({
    phase: 'unfolding',
    completedSuperKpoints: 0,
    totalSuperKpoints,
    fraction: totalSuperKpoints === 0 ? 1 : 0,
  });

  // Inverted outer loop: each supercell k-point G-list and band slice is processed at most once
  for (const [superK, groupItems] of superKGroups) {
    throwIfAborted(signal);

    const gAll = generateMatchedGvectorsForKPoint(header, superK);
    const nG = gAll.length / 3;
    const plans: MatchedPlaneWavePlan[] = groupItems.map((item) =>
      buildMatchedPlan(
        item.primK,
        item.gShift,
        item.isTimeReversal,
        gAll,
        invMT,
        header.isGammaOnly,
      ),
    );

    const superRow = superK * nSuperBands;

    for (let ispin = 0; ispin < header.spinMode; ispin++) {
      const sourceEnergies = ispin === 0 ? header.energiesUp : header.energiesDown!;
      const targetWeights = ispin === 0 ? weightsUp : weightsDown!;

      for (let iband = 0; iband < nSuperBands; iband++) {
        throwIfAborted(signal);

        const energy = sourceEnergies[superRow + iband] ?? 0;
        if (energy < minAbsEnergy || energy > maxAbsEnergy) {
          continue;
        }

        const coeffs = await readWavecarBandCoeffs(
          reader,
          header,
          ispin,
          superK,
          iband,
        );

        // Compute total squared norm over all stored complex entries (covers 2*nG for SOC)
        let normSq = 0;
        for (let i = 0; i < coeffs.length; i += 2) {
          const re = coeffs[i]!;
          const im = coeffs[i + 1]!;
          normSq += re * re + im * im;
        }
        if (normSq <= 0 || !Number.isFinite(normSq)) {
          continue;
        }
        const invNormSq = 1 / normSq;

        for (let pIdx = 0; pIdx < plans.length; pIdx++) {
          const plan = plans[pIdx]!;
          const matchedIndices = plan.indices;
          let matchedSq = 0;

          if (header.isSpinorSoc) {
            const dnOffset = nG * 2;
            for (let m = 0; m < matchedIndices.length; m++) {
              const j2 = matchedIndices[m]! * 2;
              const reUp = coeffs[j2]!;
              const imUp = coeffs[j2 + 1]!;
              const reDn = coeffs[dnOffset + j2]!;
              const imDn = coeffs[dnOffset + j2 + 1]!;
              matchedSq += reUp * reUp + imUp * imUp + reDn * reDn + imDn * imDn;
            }
          } else if (plan.gammaFactors) {
            const factors = plan.gammaFactors;
            for (let m = 0; m < matchedIndices.length; m++) {
              const j2 = matchedIndices[m]! * 2;
              const re = coeffs[j2]!;
              const im = coeffs[j2 + 1]!;
              matchedSq += factors[m]! * (re * re + im * im);
            }
          } else {
            for (let m = 0; m < matchedIndices.length; m++) {
              const j2 = matchedIndices[m]! * 2;
              const re = coeffs[j2]!;
              const im = coeffs[j2 + 1]!;
              matchedSq += re * re + im * im;
            }
          }

          const weight = matchedSq * invNormSq;
          const clamped = weight < 0 ? 0 : weight > 1 ? 1 : weight;
          targetWeights[plan.primK * nSuperBands + iband] = clamped;
        }
      }
    }

    completedSuperKpoints++;
    onProgress?.({
      phase: 'unfolding',
      completedSuperKpoints,
      totalSuperKpoints,
      fraction: totalSuperKpoints > 0 ? completedSuperKpoints / totalSuperKpoints : 1,
    });
  }

  const unfolded: UnfoldedBandData = {
    spinMode: header.spinMode,
    isSpinorSoc: header.isSpinorSoc,
    isGammaOnly: header.isGammaOnly,
    ...(header.gammaHalfAxis ? { gammaHalfAxis: header.gammaHalfAxis } : {}),
    nPrimKpoints,
    nSuperBands,
    transformMatrix: [
      [validM[0][0], validM[0][1], validM[0][2]],
      [validM[1][0], validM[1][1], validM[1][2]],
      [validM[2][0], validM[2][1], validM[2][2]],
    ],
    kDistances: sampledPath.kDistances,
    kPointsPrimFrac: sampledPath.kPointsPrimFrac,
    segmentBreaks: sampledPath.segmentBreaks,
    ticks: sampledPath.ticks,
    primToSuperKIndex: matchResult.primToSuperKIndex,
    energiesUp,
    energiesDown,
    weightsUp,
    weightsDown,
    eFermiFromWavecar: Number.isFinite(header.eFermi) ? header.eFermi : null,
    computedEnergyWindowRel,
  };

  const wavecarMode: WavecarMode = header.isSpinorSoc
    ? 'soc'
    : header.isGammaOnly
      ? 'gamma'
      : 'standard';

  return {
    unfolded,
    header,
    warnings,
    matchedKpoints: matchResult.matchedCount,
    missingKpoints: matchResult.missingCount,
    timeReversalKpoints: matchResult.timeReversalCount,
    wavecarMode,
    gammaHalfAxis: header.gammaHalfAxis,
  };
}
