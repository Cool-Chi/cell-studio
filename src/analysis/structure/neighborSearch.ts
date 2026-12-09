import { dot3, norm3, vecMat3 } from '../../core/math';
import type { Mat3, StructureState, Vec3 } from '../../core/types';
import type { PeriodicNeighbor } from './types';

const DISTANCE_TOL = 1e-9;
const SORT_TIE_TOL = 1e-12;

export interface PeriodicShellLatticeInfo {
  readonly lattice: Mat3;
  readonly volume: number;
  readonly planeSpacings: readonly [number, number, number];
  readonly valid: boolean;
}

function noNegZero(x: number): number {
  return x === 0 ? 0 : x;
}

function cross3(u: Vec3, v: Vec3): Vec3 {
  return [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
}

/**
 * Precompute cell volume and perpendicular interplanar spacings h1, h2, h3
 * for dynamic periodic image shell search.
 */
export function computeShellLatticeInfo(lattice: Mat3): PeriodicShellLatticeInfo {
  const [a1, a2, a3] = lattice;
  const c23 = cross3(a2, a3);
  const c31 = cross3(a3, a1);
  const c12 = cross3(a1, a2);
  const area1 = norm3(c23);
  const area2 = norm3(c31);
  const area3 = norm3(c12);
  const volume = Math.abs(dot3(a1, c23));
  const scale = norm3(a1) * norm3(a2) * norm3(a3);

  if (
    !Number.isFinite(volume) ||
    scale === 0 ||
    volume <= 1e-12 * scale ||
    area1 === 0 ||
    area2 === 0 ||
    area3 === 0
  ) {
    return {
      lattice,
      volume: 0,
      planeSpacings: [0, 0, 0],
      valid: false,
    };
  }

  return {
    lattice,
    volume,
    planeSpacings: [volume / area1, volume / area2, volume / area3],
    valid: true,
  };
}

export const MAX_ANALYSIS_SHELL_HALF_WIDTH = 24;

/**
 * Compute dynamic shell search half-widths N_i = min(MAX_ANALYSIS_SHELL_HALF_WIDTH, ceil(R_cut / h_i + 0.5)).
 */
export function computeShellBounds(
  info: PeriodicShellLatticeInfo,
  cutoff: number,
): readonly [number, number, number] {
  if (!info.valid || !Number.isFinite(cutoff) || cutoff <= 0) {
    return [0, 0, 0];
  }
  const [h1, h2, h3] = info.planeSpacings;
  return [
    Math.min(MAX_ANALYSIS_SHELL_HALF_WIDTH, Math.ceil(cutoff / h1 + 0.5)),
    Math.min(MAX_ANALYSIS_SHELL_HALF_WIDTH, Math.ceil(cutoff / h2 + 0.5)),
    Math.min(MAX_ANALYSIS_SHELL_HALF_WIDTH, Math.ceil(cutoff / h3 + 0.5)),
  ];
}

/**
 * Dynamic Periodic Image Shell Search around a single center atom.
 *
 * - Folds fractional differences df = f_j - f_i into [-0.5, 0.5) and tracks integer folding shift.
 * - Scans (n1, n2, n3) in [-N1, N1] x [-N2, N2] x [-N3, N3] with N_i = ceil(R_cut / h_i + 0.5).
 * - Excludes self strictly when atomIndex === centerIndex && totalShift === [0, 0, 0],
 *   ensuring periodic self-images in small cells (e.g. 5-atom primitive CsPbBr3) are retained.
 */
export function findPeriodicNeighbors(
  structure: StructureState,
  centerIndex: number,
  cutoff: number,
  precomputedLattice?: PeriodicShellLatticeInfo,
): readonly PeriodicNeighbor[] {
  const { atoms, lattice } = structure;
  if (
    !Number.isInteger(centerIndex) ||
    centerIndex < 0 ||
    centerIndex >= atoms.length ||
    !Number.isFinite(cutoff) ||
    cutoff <= 0
  ) {
    return [];
  }

  const info = precomputedLattice ?? computeShellLatticeInfo(lattice);
  if (!info.valid) {
    return [];
  }

  const [n1Max, n2Max, n3Max] = computeShellBounds(info, cutoff);
  const centerFrac = atoms[centerIndex]!.frac;
  const maxAllowed = cutoff + DISTANCE_TOL;
  const neighbors: PeriodicNeighbor[] = [];

  for (let j = 0; j < atoms.length; j++) {
    const target = atoms[j]!;
    const df0Raw = target.frac[0] - centerFrac[0];
    const df1Raw = target.frac[1] - centerFrac[1];
    const df2Raw = target.frac[2] - centerFrac[2];

    const m0 = Math.floor(df0Raw + 0.5);
    const m1 = Math.floor(df1Raw + 0.5);
    const m2 = Math.floor(df2Raw + 0.5);

    const df0 = df0Raw - m0;
    const df1 = df1Raw - m1;
    const df2 = df2Raw - m2;

    for (let n0 = -n1Max; n0 <= n1Max; n0++) {
      const shift0 = noNegZero(n0 - m0);
      const u0 = df0 + n0;
      for (let n1 = -n2Max; n1 <= n2Max; n1++) {
        const shift1 = noNegZero(n1 - m1);
        const u1 = df1 + n1;
        for (let n2 = -n3Max; n2 <= n3Max; n2++) {
          const shift2 = noNegZero(n2 - m2);

          if (j === centerIndex && shift0 === 0 && shift1 === 0 && shift2 === 0) {
            continue;
          }

          const u2 = df2 + n2;
          const deltaCart = vecMat3([u0, u1, u2], lattice);
          const distance = norm3(deltaCart);

          if (distance > maxAllowed) {
            continue;
          }

          neighbors.push({
            atomIndex: j,
            atomId: target.id,
            element: target.element,
            distance,
            deltaCart: [noNegZero(deltaCart[0]), noNegZero(deltaCart[1]), noNegZero(deltaCart[2])],
            imageShift: [shift0, shift1, shift2],
          });
        }
      }
    }
  }

  neighbors.sort(
    (p, q) =>
      (Math.abs(p.distance - q.distance) > SORT_TIE_TOL ? p.distance - q.distance : 0) ||
      p.atomIndex - q.atomIndex ||
      p.imageShift[0] - q.imageShift[0] ||
      p.imageShift[1] - q.imageShift[1] ||
      p.imageShift[2] - q.imageShift[2],
  );

  return neighbors;
}

/**
 * Convenience helper computing periodic neighbor lists for all atoms within a uniform cutoff.
 */
export function findAllPeriodicNeighbors(
  structure: StructureState,
  cutoff: number,
): readonly (readonly PeriodicNeighbor[])[] {
  const info = computeShellLatticeInfo(structure.lattice);
  if (!info.valid || !Number.isFinite(cutoff) || cutoff <= 0) {
    return structure.atoms.map(() => []);
  }
  return structure.atoms.map((_, idx) => findPeriodicNeighbors(structure, idx, cutoff, info));
}
