/**
 * Headless linear algebra, matrix validation/inference, primitive-to-supercell
 * k-point folding, periodic wrap matching, and reciprocal k-path construction.
 *
 * Row-vector convention (aligned with src/core/math.ts):
 * - Lattice rows are a1, a2, a3 (Angstrom)
 * - Supercell transformation: A_S = M * A_p
 * - Reciprocal basis: B = 2*pi * (A^-1)^T, so B_p = M^T * B_S
 * - Folding: K_c = k_p * M^T, G_0 = round(K_c), K_0 = K_c - G_0
 */
import { det3, inv3, mulMat3, transpose3, vecMat3 } from '../../../core/math';
import type { Mat3, Vec3 } from '../../../core/types';
import { computeReciprocalKDistances, normalizeKLabel } from '../fermiAndReciprocal';
import type { KPathTick } from '../types';
import {
  DEFAULT_K_MATCH_TOLERANCE,
  NON_INTEGER_MATRIX_RESIDUAL_THRESHOLD,
} from './vaspConstants';
import {
  UnfoldingError,
  type FoldedKPoint,
  type MatrixInferenceResult,
  type SampledPrimitiveKPath,
  type SupercellKMatchResult,
  type UnfoldingKPathVertex,
  type UnfoldingWarning,
} from './types';

function cleanZero(x: number): number {
  return x === 0 ? 0 : x;
}

/**
 * Validate a 3x3 integer supercell transformation matrix M (A_S = M * A_p).
 * Throws UnfoldingError('MATRIX_SINGULAR') if non-finite, non-integer, or det(M) === 0.
 */
export function validateTransformMatrix(matrix: Mat3): {
  readonly matrix: Mat3;
  readonly determinant: number;
} {
  const rows: [number, number, number][] = [];
  for (let r = 0; r < 3; r++) {
    const row = matrix[r];
    if (!row || row.length !== 3) {
      throw new UnfoldingError('MATRIX_SINGULAR', 'Transformation matrix must be 3x3.');
    }
    const cleanRow: [number, number, number] = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const val = row[c];
      if (val === undefined || !Number.isFinite(val)) {
        throw new UnfoldingError(
          'MATRIX_SINGULAR',
          `Transformation matrix entry (${r}, ${c}) is not finite.`,
        );
      }
      const rounded = Math.round(val);
      if (Math.abs(val - rounded) > 1e-6) {
        throw new UnfoldingError(
          'MATRIX_SINGULAR',
          `Transformation matrix entry (${r}, ${c}) must be an integer (got ${val}).`,
        );
      }
      cleanRow[c] = cleanZero(rounded);
    }
    rows.push(cleanRow);
  }

  const normalized: Mat3 = [rows[0]!, rows[1]!, rows[2]!];
  const determinant = Math.round(det3(normalized));
  if (determinant === 0) {
    throw new UnfoldingError(
      'MATRIX_SINGULAR',
      'Transformation matrix M is singular (det(M) = 0).',
    );
  }
  return { matrix: normalized, determinant };
}

/**
 * Infer the 3x3 integer transformation matrix M = round(A_S * A_p^-1) from
 * supercell and primitive lattice matrices (row-vector convention).
 * Emits a warning if max |M_raw - M| > 0.05; throws MATRIX_SINGULAR if either
 * lattice or the rounded integer matrix is singular.
 */
export function inferTransformMatrix(
  supercellLattice: Mat3,
  primitiveLattice: Mat3,
): MatrixInferenceResult {
  let invPrim: Mat3;
  try {
    invPrim = inv3(primitiveLattice);
  } catch {
    throw new UnfoldingError(
      'MATRIX_SINGULAR',
      'Primitive lattice matrix is singular or ill-conditioned.',
    );
  }

  // Verify supercell lattice is also invertible
  try {
    inv3(supercellLattice);
  } catch {
    throw new UnfoldingError(
      'MATRIX_SINGULAR',
      'Supercell lattice matrix is singular or ill-conditioned.',
    );
  }

  const rawMatrix = mulMat3(supercellLattice, invPrim);
  let maxResidual = 0;
  const intRows: [number, number, number][] = [];

  for (let r = 0; r < 3; r++) {
    const row: [number, number, number] = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const raw = rawMatrix[r][c];
      const rounded = cleanZero(Math.round(raw));
      const residual = Math.abs(raw - rounded);
      if (residual > maxResidual) {
        maxResidual = residual;
      }
      row[c] = rounded;
    }
    intRows.push(row);
  }

  const integerMatrix: Mat3 = [intRows[0]!, intRows[1]!, intRows[2]!];
  const determinant = Math.round(det3(integerMatrix));
  if (determinant === 0) {
    throw new UnfoldingError(
      'MATRIX_SINGULAR',
      'Inferred integer transformation matrix M is singular (det(M) = 0).',
    );
  }

  const isNearInteger = maxResidual <= NON_INTEGER_MATRIX_RESIDUAL_THRESHOLD;
  const warning: UnfoldingWarning | null = isNearInteger
    ? null
    : {
        code: 'NON_INTEGER_SUPERCELL_MATRIX',
        message: `Inferred supercell matrix deviates from integers (max residual ${maxResidual.toFixed(4)} > ${NON_INTEGER_MATRIX_RESIDUAL_THRESHOLD}).`,
        details: {
          maxResidual,
          threshold: NON_INTEGER_MATRIX_RESIDUAL_THRESHOLD,
        },
      };

  return {
    rawMatrix,
    integerMatrix,
    determinant,
    maxResidual,
    isNearInteger,
    warning,
  };
}

/** Derive primitive lattice A_p = M^-1 * A_S from supercell lattice A_S and valid integer M. */
export function derivePrimitiveLattice(supercellLattice: Mat3, transformMatrix: Mat3): Mat3 {
  const { matrix } = validateTransformMatrix(transformMatrix);
  let invM: Mat3;
  try {
    invM = inv3(matrix);
  } catch {
    throw new UnfoldingError('MATRIX_SINGULAR', 'Transformation matrix M is singular.');
  }
  return mulMat3(invM, supercellLattice);
}

/**
 * Fold a single primitive fractional k-point k_p into the supercell BZ:
 *   K_c = k_p * M^T
 *   G_0 = round(K_c)
 *   K_0 = K_c - G_0 in [-0.5, 0.5]^3
 */
export function foldPrimitiveKPoint(primFrac: Vec3, transformMatrix: Mat3): FoldedKPoint {
  const mT = transpose3(transformMatrix);
  const kc = vecMat3(primFrac, mT);
  const g0: Vec3 = [
    cleanZero(Math.round(kc[0])),
    cleanZero(Math.round(kc[1])),
    cleanZero(Math.round(kc[2])),
  ];
  const k0: Vec3 = [
    cleanZero(kc[0] - g0[0]),
    cleanZero(kc[1] - g0[1]),
    cleanZero(kc[2] - g0[2]),
  ];
  return {
    primFrac,
    superContinuous: [cleanZero(kc[0]), cleanZero(kc[1]), cleanZero(kc[2])],
    g0,
    superFolded: k0,
  };
}

/**
 * Periodic wrapped comparison between two fractional supercell k-points:
 *   Delta = (K_a - K_b) - round(K_a - K_b)
 *   equivalent iff max_d |Delta_d| < tolerance.
 */
export function areSuperKPointsEquivalent(
  ka: Vec3,
  kb: Vec3,
  tolerance = DEFAULT_K_MATCH_TOLERANCE,
): boolean {
  const d0 = ka[0] - kb[0];
  const d1 = ka[1] - kb[1];
  const d2 = ka[2] - kb[2];
  return (
    Math.abs(d0 - Math.round(d0)) < tolerance &&
    Math.abs(d1 - Math.round(d1)) < tolerance &&
    Math.abs(d2 - Math.round(d2)) < tolerance
  );
}

/**
 * Sample a primitive high-symmetry k-path from vertices and compute cumulative
 * reciprocal distances (in primitive B_p), segment breaks, and tick labels.
 */
export function samplePrimitiveKPath(
  vertices: readonly UnfoldingKPathVertex[],
  pointsPerSegment: number,
  primitiveLattice?: Mat3 | null,
): SampledPrimitiveKPath {
  if (vertices.length < 2) {
    throw new UnfoldingError(
      'INVALID_KPATH',
      'Primitive k-path requires at least 2 high-symmetry vertices.',
    );
  }
  const nseg = Math.floor(pointsPerSegment);
  if (!Number.isSafeInteger(nseg) || nseg < 1) {
    throw new UnfoldingError(
      'INVALID_KPATH',
      `Invalid pointsPerSegment (${pointsPerSegment}); must be a positive integer.`,
    );
  }

  const coords: number[] = [];
  const segmentBreaks: number[] = [];
  const pointLabels: string[] = [];

  interface PendingTick {
    readonly kIndex: number;
    readonly label: string;
    readonly isDiscontinuity: boolean;
  }
  const pendingTicks: PendingTick[] = [];

  const pushPoint = (frac: Vec3, label: string): number => {
    const idx = coords.length / 3;
    coords.push(cleanZero(frac[0]), cleanZero(frac[1]), cleanZero(frac[2]));
    pointLabels.push(label);
    return idx;
  };

  let chainStart = 0;
  for (let v = 1; v <= vertices.length; v++) {
    const isChainEnd = v === vertices.length || Boolean(vertices[v]?.breakBefore);
    if (!isChainEnd) continue;

    const chain = vertices.slice(chainStart, v);
    if (chain.length < 2) {
      throw new UnfoldingError(
        'INVALID_KPATH',
        `Disconnected k-path sub-chain starting at vertex ${chainStart} must have at least 2 vertices.`,
      );
    }

    const isAfterBreak = chainStart > 0;
    const firstVertex = chain[0]!;
    const firstLabel = normalizeKLabel(firstVertex.label) || `k${coords.length / 3}`;

    if (isAfterBreak) {
      const breakIndex = coords.length / 3;
      segmentBreaks.push(breakIndex);
      // Merge previous chain end tick label with new chain start label ("A|B")
      const prevTick = pendingTicks.pop();
      const leftLabel = prevTick?.label ?? '?';
      const mergedLabel = leftLabel === firstLabel ? leftLabel : `${leftLabel}|${firstLabel}`;
      pendingTicks.push({
        kIndex: breakIndex,
        label: mergedLabel,
        isDiscontinuity: true,
      });
    } else {
      pendingTicks.push({
        kIndex: 0,
        label: firstLabel,
        isDiscontinuity: false,
      });
    }

    for (let s = 0; s < chain.length - 1; s++) {
      const startV = chain[s]!;
      const endV = chain[s + 1]!;
      const startLabel = normalizeKLabel(startV.label);
      const endLabel = normalizeKLabel(endV.label);

      const startStep = s === 0 ? 0 : 1;
      for (let step = startStep; step <= nseg; step++) {
        const t = step / nseg;
        const frac: Vec3 = [
          startV.frac[0] + (endV.frac[0] - startV.frac[0]) * t,
          startV.frac[1] + (endV.frac[1] - startV.frac[1]) * t,
          startV.frac[2] + (endV.frac[2] - startV.frac[2]) * t,
        ];
        const ptLabel = step === 0 ? startLabel : step === nseg ? endLabel : '';
        const ptIdx = pushPoint(frac, ptLabel);
        if (step === nseg) {
          pendingTicks.push({
            kIndex: ptIdx,
            label: endLabel || `k${ptIdx}`,
            isDiscontinuity: false,
          });
        }
      }
    }

    chainStart = v;
  }

  const nPrimKpoints = coords.length / 3;
  const kPointsPrimFrac = new Float64Array(coords);
  const { kDistances } = computeReciprocalKDistances(
    kPointsPrimFrac,
    primitiveLattice ?? null,
    segmentBreaks,
  );

  const ticks: KPathTick[] = pendingTicks.map((t) => ({
    kDist: kDistances[t.kIndex] ?? 0,
    label: t.label,
    isDiscontinuity: t.isDiscontinuity,
  }));

  return {
    nPrimKpoints,
    kPointsPrimFrac,
    kDistances,
    segmentBreaks,
    ticks,
    pointLabels,
  };
}

/**
 * Deduplicate folded supercell k-points using periodic wrapped equivalence.
 * Preserves first-seen order and returns unique supercell points plus the
 * primitive-to-unique-supercell index map.
 */
export function deduplicateSupercellKPoints(
  kPointsPrimFrac: Float64Array,
  transformMatrix: Mat3,
  pointLabels?: readonly string[],
  tolerance = DEFAULT_K_MATCH_TOLERANCE,
): {
  readonly uniqueSuperKpoints: readonly { readonly frac: Vec3; readonly label?: string }[];
  readonly primToUniqueSuperIndex: Int32Array;
} {
  const nPrim = Math.floor(kPointsPrimFrac.length / 3);
  const primToUniqueSuperIndex = new Int32Array(nPrim);
  const uniqueSuperKpoints: Array<{ frac: Vec3; label?: string }> = [];

  for (let i = 0; i < nPrim; i++) {
    const base = i * 3;
    const primFrac: Vec3 = [
      kPointsPrimFrac[base] ?? 0,
      kPointsPrimFrac[base + 1] ?? 0,
      kPointsPrimFrac[base + 2] ?? 0,
    ];
    const { superFolded } = foldPrimitiveKPoint(primFrac, transformMatrix);

    let foundIdx = -1;
    for (let u = 0; u < uniqueSuperKpoints.length; u++) {
      if (areSuperKPointsEquivalent(superFolded, uniqueSuperKpoints[u]!.frac, tolerance)) {
        foundIdx = u;
        break;
      }
    }

    const label = pointLabels?.[i]?.trim() || undefined;
    if (foundIdx >= 0) {
      primToUniqueSuperIndex[i] = foundIdx;
      if (label && !uniqueSuperKpoints[foundIdx]!.label) {
        uniqueSuperKpoints[foundIdx]!.label = label;
      }
    } else {
      const nextIdx = uniqueSuperKpoints.length;
      uniqueSuperKpoints.push(label ? { frac: superFolded, label } : { frac: superFolded });
      primToUniqueSuperIndex[i] = nextIdx;
    }
  }

  return {
    uniqueSuperKpoints,
    primToUniqueSuperIndex,
  };
}

/**
 * Match every primitive k-point on a path to its corresponding supercell k-point
 * in a WAVECAR (handles deduplicated paths, Hybrid/HSE06 SCF prefixes, and wrapped
 * coordinates in [0, 1)^3).
 *
 * Per confirmed design decision:
 * - First checks direct +K_s match modulo Z^3 (G_eff = round(K_c - K_s)).
 * - If absent and `allowTimeReversal` is true (non-SOC), falls back to -K_s
 *   modulo Z^3 (G_eff = round(K_c + K_s)) and records a warning.
 * - For SOC (`allowTimeReversal === false`), missing +K_0 stays -1.
 */
export function matchPrimitivePathToSupercellKPoints(
  kPointsPrimFrac: Float64Array,
  transformMatrix: Mat3,
  superKPointsFrac: Float64Array,
  options: {
    readonly allowTimeReversal: boolean;
    readonly tolerance?: number;
    readonly scfKpointOffset?: number;
  },
): SupercellKMatchResult {
  const tolerance = options.tolerance ?? DEFAULT_K_MATCH_TOLERANCE;
  const nPrim = Math.floor(kPointsPrimFrac.length / 3);
  const nSuper = Math.floor(superKPointsFrac.length / 3);
  const rawOffset = options.scfKpointOffset ?? 0;
  const scfOffset =
    typeof rawOffset === 'number' && Number.isFinite(rawOffset) && rawOffset > 0
      ? Math.trunc(rawOffset)
      : 0;
  const searchStart = scfOffset;

  const primToSuperKIndex = new Int32Array(nPrim).fill(-1);
  const matchedByTimeReversal = new Uint8Array(nPrim);
  const gShiftPerPrimK = new Int32Array(nPrim * 3);

  let matchedCount = 0;
  let timeReversalCount = 0;
  let missingCount = 0;

  for (let p = 0; p < nPrim; p++) {
    const pBase = p * 3;
    const primFrac: Vec3 = [
      kPointsPrimFrac[pBase] ?? 0,
      kPointsPrimFrac[pBase + 1] ?? 0,
      kPointsPrimFrac[pBase + 2] ?? 0,
    ];
    const { superContinuous: kc, superFolded: k0 } = foldPrimitiveKPoint(
      primFrac,
      transformMatrix,
    );

    // 1. Direct periodic match strictly within [searchStart, nSuper): K_s == K_0 (mod Z^3)
    let matchedIdx = -1;
    for (let s = searchStart; s < nSuper; s++) {
      const sBase = s * 3;
      const ks: Vec3 = [
        superKPointsFrac[sBase] ?? 0,
        superKPointsFrac[sBase + 1] ?? 0,
        superKPointsFrac[sBase + 2] ?? 0,
      ];
      if (areSuperKPointsEquivalent(k0, ks, tolerance)) {
        matchedIdx = s;
        gShiftPerPrimK[pBase] = cleanZero(Math.round(kc[0] - ks[0]));
        gShiftPerPrimK[pBase + 1] = cleanZero(Math.round(kc[1] - ks[1]));
        gShiftPerPrimK[pBase + 2] = cleanZero(Math.round(kc[2] - ks[2]));
        break;
      }
    }

    if (matchedIdx >= 0) {
      primToSuperKIndex[p] = matchedIdx;
      matchedCount++;
      continue;
    }

    // 2. Time-reversal fallback for non-SOC strictly within [searchStart, nSuper): -K_s == K_0 (mod Z^3)
    if (options.allowTimeReversal) {
      let trIdx = -1;
      for (let s = searchStart; s < nSuper; s++) {
        const sBase = s * 3;
        const ks: Vec3 = [
          superKPointsFrac[sBase] ?? 0,
          superKPointsFrac[sBase + 1] ?? 0,
          superKPointsFrac[sBase + 2] ?? 0,
        ];
        const negKs: Vec3 = [-ks[0], -ks[1], -ks[2]];
        if (areSuperKPointsEquivalent(k0, negKs, tolerance)) {
          trIdx = s;
          gShiftPerPrimK[pBase] = cleanZero(Math.round(kc[0] + ks[0]));
          gShiftPerPrimK[pBase + 1] = cleanZero(Math.round(kc[1] + ks[1]));
          gShiftPerPrimK[pBase + 2] = cleanZero(Math.round(kc[2] + ks[2]));
          break;
        }
      }

      if (trIdx >= 0) {
        primToSuperKIndex[p] = trIdx;
        matchedByTimeReversal[p] = 1;
        matchedCount++;
        timeReversalCount++;
        continue;
      }
    }

    missingCount++;
  }

  const warnings: UnfoldingWarning[] = [];
  if (scfOffset > 0 && scfOffset >= nSuper) {
    warnings.push({
      code: 'SCF_OFFSET_OUT_OF_RANGE',
      message: `SCF k-point offset (${scfOffset}) meets or exceeds WAVECAR k-point count (${nSuper}); 0-weight band section is empty.`,
      details: { scfKpointOffset: scfOffset, totalSuperKpoints: nSuper },
    });
  }
  if (timeReversalCount > 0) {
    warnings.push({
      code: 'TIME_REVERSAL_KPOINT_MATCH',
      message: `${timeReversalCount} primitive k-point(s) matched via time-reversal symmetry (-K0) in WAVECAR.`,
      details: { timeReversalCount },
    });
  }
  if (missingCount > 0) {
    warnings.push({
      code: 'MISSING_SUPERCELL_KPOINT',
      message: `${missingCount} of ${nPrim} primitive k-point(s) had no matching supercell k-point in WAVECAR.`,
      details: { missingCount, totalPrimKpoints: nPrim },
    });
  }

  return {
    primToSuperKIndex,
    matchedByTimeReversal,
    gShiftPerPrimK,
    matchedCount,
    timeReversalCount,
    missingCount,
    warnings,
  };
}
