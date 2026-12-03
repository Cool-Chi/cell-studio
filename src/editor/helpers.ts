/**
 * Pure crystallographic editing geometry helpers and safety checks.
 *
 * Architecture invariant: zero Three.js, React, DOM, or Node.js dependencies;
 * delegates all lattice math, MIC distance, and atom mutations directly to `../core`.
 */
import {
  add3,
  cartToFrac,
  cellVolume,
  det3,
  fracToCart,
  latticeParameters,
  micDistance,
  mulMat3,
  scale3,
  setAtomPosition,
  wrapFrac,
  type Mat3,
  type StructureState,
  type Vec3,
} from '../core';
import type { LatticeSummary } from '../viewer';

const HEAVY_SUPERCELL_THRESHOLD = 2000;

const noNegZero = (x: number): number => (x === 0 ? 0 : x);

function cleanVec3(v: Vec3): Vec3 {
  return [noNegZero(v[0]), noNegZero(v[1]), noNegZero(v[2])];
}

export interface CentroidResult {
  readonly frac: Vec3;
  readonly cart: Vec3;
}

export interface OverlapCheckResult {
  readonly hasOverlap: boolean;
  readonly minFound: number;
  readonly nearestIndex: number | null;
}

export interface SupercellEstimate {
  readonly determinant: number;
  readonly isValid: boolean;
  readonly resultingAtoms: number;
  readonly isHeavy: boolean;
  readonly newLatticeParams: LatticeSummary | null;
}

/**
 * Compute the periodic minimum-image centroid of selected atoms.
 *
 * - Deduplicates `indices` and ignores out-of-range or non-integer entries;
 *   returns `null` if no valid atoms remain.
 * - Uses the first valid atom `ref` as origin and averages `micDistance(ref.frac, atom.frac, lattice).deltaCart`
 *   (which equals `r(atom + imageShift) - r(ref)`), ensuring atoms straddling the 0/1 boundary
 *   (both symmetric like 0.98/0.02 -> 0.00 and asymmetric like 0.95/0.03 -> 0.99) resolve accurately.
 */
export function computeSelectionCentroid(
  state: StructureState,
  indices: readonly number[],
): CentroidResult | null {
  const uniqueIndices: number[] = [];
  const seen = new Set<number>();

  for (const idx of indices) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= state.atoms.length) {
      continue;
    }
    if (seen.has(idx)) continue;
    seen.add(idx);
    uniqueIndices.push(idx);
  }

  if (uniqueIndices.length === 0) {
    return null;
  }

  const refIdx = uniqueIndices[0]!;
  const refAtom = state.atoms[refIdx]!;
  let sumDelta: Vec3 = [0, 0, 0];

  for (let i = 1; i < uniqueIndices.length; i++) {
    const atom = state.atoms[uniqueIndices[i]!]!;
    const { deltaCart } = micDistance(refAtom.frac, atom.frac, state.lattice);
    sumDelta = add3(sumDelta, deltaCart);
  }

  const avgDelta = scale3(sumDelta, 1 / uniqueIndices.length);
  const refCart = fracToCart(refAtom.frac, state.lattice);
  const rawCentroidCart = add3(refCart, avgDelta);
  const frac = cleanVec3(wrapFrac(cartToFrac(rawCentroidCart, state.lattice)));
  const cart = cleanVec3(fracToCart(frac, state.lattice));

  return { frac, cart };
}

/**
 * Check whether a candidate fractional position overlaps any existing atom
 * under exact non-orthogonal Minimum Image Convention (MIC) distance.
 */
export function checkOverlap(
  state: StructureState,
  candidateFrac: Vec3,
  minDistance = 0.8,
  excludeIndices?: ReadonlySet<number>,
): OverlapCheckResult {
  let minFound = Infinity;
  let nearestIndex: number | null = null;

  for (let i = 0; i < state.atoms.length; i++) {
    if (excludeIndices?.has(i)) continue;
    const { distance } = micDistance(candidateFrac, state.atoms[i]!.frac, state.lattice);
    if (distance < minFound) {
      minFound = distance;
      nearestIndex = i;
    }
  }

  return {
    hasOverlap: nearestIndex !== null && minFound < minDistance,
    minFound,
    nearestIndex,
  };
}

/**
 * Validate a 3×3 integer supercell matrix `P` and estimate resulting atom count,
 * heavy-structure threshold (`> 2000`), and new lattice parameters without building the supercell.
 */
export function estimateSupercellSize(state: StructureState, P: Mat3): SupercellEstimate {
  let allIntegers = true;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      if (!Number.isInteger(P[r]![c])) {
        allIntegers = false;
      }
    }
  }

  const rawDet = det3(P);
  if (!allIntegers || !Number.isFinite(rawDet)) {
    return {
      determinant: Number.isFinite(rawDet) ? rawDet : 0,
      isValid: false,
      resultingAtoms: 0,
      isHeavy: false,
      newLatticeParams: null,
    };
  }

  const determinant = Math.round(rawDet);
  if (determinant <= 0) {
    return {
      determinant,
      isValid: false,
      resultingAtoms: 0,
      isHeavy: false,
      newLatticeParams: null,
    };
  }

  const resultingAtoms = state.atoms.length * determinant;
  const newLattice = mulMat3(P, state.lattice);
  const lp = latticeParameters(newLattice);
  const newLatticeParams: LatticeSummary = {
    a: lp.a,
    b: lp.b,
    c: lp.c,
    alpha: lp.alpha,
    beta: lp.beta,
    gamma: lp.gamma,
    volume: Math.abs(cellVolume(newLattice)),
  };

  return {
    determinant,
    isValid: true,
    resultingAtoms,
    isHeavy: resultingAtoms > HEAVY_SUPERCELL_THRESHOLD,
    newLatticeParams,
  };
}

/**
 * Translate a batch of atoms by a uniform relative vector `delta` in Direct or Cartesian coordinates.
 *
 * Returns the original `state` reference unchanged when `indices` is empty or `delta` is `[0, 0, 0]`,
 * preventing no-op entries in Undo history.
 */
export function batchShiftAtoms(
  state: StructureState,
  indices: readonly number[],
  delta: Vec3,
  mode: 'Direct' | 'Cartesian',
): StructureState {
  if (indices.length === 0) {
    return state;
  }
  if (delta[0] === 0 && delta[1] === 0 && delta[2] === 0) {
    return state;
  }

  const uniqueIndices = Array.from(new Set(indices));
  let next = state;

  for (const idx of uniqueIndices) {
    const atom = next.atoms[idx];
    if (!atom) {
      // Delegate out-of-range validation error consistently to core `setAtomPosition`.
      next = setAtomPosition(next, idx, delta, mode);
      continue;
    }

    const nextCoord =
      mode === 'Cartesian'
        ? add3(fracToCart(atom.frac, next.lattice), delta)
        : add3(atom.frac, delta);
    next = setAtomPosition(next, idx, nextCoord, mode);
  }

  return next;
}
