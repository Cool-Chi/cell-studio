/**
 * 3×3 linear algebra, coordinate conversion and periodic geometry.
 *
 * Row-vector convention: lattice rows are a1, a2, a3; r = f·A, f = r·A⁻¹.
 */
import { StructureOperationError } from './errors';
import type { Mat3, NeighborResult, StructureState, Vec3 } from './types';

const noNegZero = (x: number): number => (x === 0 ? 0 : x);

export function add3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale3(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function norm3(v: Vec3): number {
  return Math.sqrt(dot3(v, v));
}

/** Row vector times matrix: v·M. */
export function vecMat3(v: Vec3, m: Mat3): Vec3 {
  return [
    v[0] * m[0][0] + v[1] * m[1][0] + v[2] * m[2][0],
    v[0] * m[0][1] + v[1] * m[1][1] + v[2] * m[2][1],
    v[0] * m[0][2] + v[1] * m[1][2] + v[2] * m[2][2],
  ];
}

/** Matrix product a·b. */
export function mulMat3(a: Mat3, b: Mat3): Mat3 {
  return [vecMat3(a[0], b), vecMat3(a[1], b), vecMat3(a[2], b)];
}

export function transpose3(m: Mat3): Mat3 {
  return [
    [m[0][0], m[1][0], m[2][0]],
    [m[0][1], m[1][1], m[2][1]],
    [m[0][2], m[1][2], m[2][2]],
  ];
}

export function det3(m: Mat3): number {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

/**
 * Inverse via the adjugate. Throws SINGULAR_MATRIX when
 * |det| ≤ 1e-12 · ‖r1‖‖r2‖‖r3‖ (scale-invariant singularity test).
 */
export function inv3(m: Mat3): Mat3 {
  const d = det3(m);
  const scale = norm3(m[0]) * norm3(m[1]) * norm3(m[2]);
  if (!Number.isFinite(d) || scale === 0 || Math.abs(d) <= 1e-12 * scale) {
    throw new StructureOperationError('SINGULAR_MATRIX', 'Matrix is singular or ill-conditioned');
  }
  const [[a, b, c], [e, f, g], [h, i, j]] = m;
  return [
    [(f * j - g * i) / d, (c * i - b * j) / d, (b * g - c * f) / d],
    [(g * h - e * j) / d, (a * j - c * h) / d, (c * e - a * g) / d],
    [(e * i - f * h) / d, (b * h - a * i) / d, (a * f - b * e) / d],
  ];
}

export function fracToCart(frac: Vec3, lattice: Mat3): Vec3 {
  return vecMat3(frac, lattice);
}

export function cartToFrac(cart: Vec3, lattice: Mat3): Vec3 {
  return vecMat3(cart, inv3(lattice));
}

/** Signed cell volume det(A) (Å³); negative for left-handed lattices. */
export function cellVolume(lattice: Mat3): number {
  return det3(lattice);
}

const DEG = Math.PI / 180;

function cosDeg(angle: number): number {
  if (angle === 90) return 0;
  if (angle === 60) return 0.5;
  if (angle === 120) return -0.5;
  return Math.cos(angle * DEG);
}

/**
 * Build a lattice from parameters (Å, degrees) in the standard orientation:
 * a1 ∥ x, a2 in the xy-plane.
 */
export function latticeFromParameters(
  a: number,
  b: number,
  c: number,
  alpha: number,
  beta: number,
  gamma: number,
): Mat3 {
  const ca = cosDeg(alpha);
  const cb = cosDeg(beta);
  const cg = cosDeg(gamma);
  const sg = Math.sqrt(1 - cg * cg);
  const cy = (ca - cb * cg) / sg;
  const cz = Math.sqrt(1 - cb * cb - cy * cy);
  if (!Number.isFinite(cz) || sg === 0) {
    throw new StructureOperationError('INVALID_ARGUMENT', 'Lattice angles do not form a valid cell');
  }
  return [
    [a, 0, 0],
    [b * cg, b * sg, 0],
    [c * cb, c * cy, c * cz],
  ];
}

export interface LatticeParameters {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly alpha: number;
  readonly beta: number;
  readonly gamma: number;
}

/** Lattice lengths (Å) and angles (degrees). */
export function latticeParameters(lattice: Mat3): LatticeParameters {
  const [a1, a2, a3] = lattice;
  const a = norm3(a1);
  const b = norm3(a2);
  const c = norm3(a3);
  const angle = (u: Vec3, v: Vec3, nu: number, nv: number): number =>
    Math.acos(Math.min(1, Math.max(-1, dot3(u, v) / (nu * nv)))) / DEG;
  return {
    a,
    b,
    c,
    alpha: angle(a2, a3, b, c),
    beta: angle(a1, a3, a, c),
    gamma: angle(a1, a2, a, b),
  };
}

function wrap1(x: number, eps: number): number {
  let y = x - Math.floor(x);
  if (y >= 1 - eps || Math.abs(y) < eps) y = 0;
  return noNegZero(y);
}

/** Map fractional coordinates into [0, 1), snapping values within `eps` of 0 or 1 to 0. */
export function wrapFrac(frac: Vec3, eps = 1e-12): Vec3 {
  return [wrap1(frac[0], eps), wrap1(frac[1], eps), wrap1(frac[2], eps)];
}

/** Norms of the columns of A⁻¹ (reciprocal vectors without 2π): |f_i| ≤ |r|·‖b_i‖. */
function reciprocalNorms(inv: Mat3): Vec3 {
  const col = (i: 0 | 1 | 2): number =>
    Math.sqrt(inv[0][i] * inv[0][i] + inv[1][i] * inv[1][i] + inv[2][i] * inv[2][i]);
  return [col(0), col(1), col(2)];
}

export interface MicResult {
  readonly distance: number;
  /** Integer shift applied to f2: nearest image = f2 + imageShift. */
  readonly imageShift: Vec3;
  /** r(f2 + imageShift) − r(f1) (Å). */
  readonly deltaCart: Vec3;
}

/**
 * Minimum-image distance for arbitrary (non-orthogonal) cells.
 *
 * 1. Δf = f2 − f1, m = floor(Δf + 0.5), Δf₀ = Δf − m ∈ [−0.5, 0.5).
 * 2. d₀ = ‖Δf₀·A‖. Any shorter image needs |Δf₀ᵢ + nᵢ| ≤ d₀‖bᵢ‖, so we search
 *    nᵢ ∈ [−kᵢ, kᵢ] with kᵢ = max(1, ceil(d₀‖bᵢ‖ + 0.5)): at least the 27 images
 *    required by the spec, expanded automatically for highly skewed cells.
 */
export function micDistance(f1: Vec3, f2: Vec3, lattice: Mat3): MicResult {
  const inv = inv3(lattice);
  const df = sub3(f2, f1);
  const m: Vec3 = [Math.floor(df[0] + 0.5), Math.floor(df[1] + 0.5), Math.floor(df[2] + 0.5)];
  const df0 = sub3(df, m);
  let bestCart = vecMat3(df0, lattice);
  let best = norm3(bestCart);
  let bestN: Vec3 = [0, 0, 0];
  const bn = reciprocalNorms(inv);
  const k = bn.map((b) => Math.max(1, Math.ceil(best * b + 0.5)));
  const k0 = k[0] as number;
  const k1 = k[1] as number;
  const k2 = k[2] as number;
  for (let n0 = -k0; n0 <= k0; n0++) {
    for (let n1 = -k1; n1 <= k1; n1++) {
      for (let n2 = -k2; n2 <= k2; n2++) {
        const cart = vecMat3([df0[0] + n0, df0[1] + n1, df0[2] + n2], lattice);
        const dist = norm3(cart);
        if (dist < best - 1e-12) {
          best = dist;
          bestCart = cart;
          bestN = [n0, n1, n2];
        }
      }
    }
  }
  return {
    distance: best,
    imageShift: [
      noNegZero(-m[0] + bestN[0]),
      noNegZero(-m[1] + bestN[1]),
      noNegZero(-m[2] + bestN[2]),
    ],
    deltaCart: bestCart,
  };
}

/**
 * All periodic images of all atoms within `cutoff` (Å) of atom `atomIndex`,
 * including images of the center atom itself when the cutoff exceeds the cell.
 * Sorted by distance, then index, then image shift.
 */
export function findNeighbors(
  state: StructureState,
  atomIndex: number,
  cutoff: number,
): NeighborResult[] {
  const { atoms, lattice } = state;
  if (!Number.isInteger(atomIndex) || atomIndex < 0 || atomIndex >= atoms.length) {
    throw new StructureOperationError('INDEX_OUT_OF_RANGE', `Atom index ${atomIndex} is out of range`);
  }
  if (!Number.isFinite(cutoff) || cutoff <= 0) {
    throw new StructureOperationError('INVALID_ARGUMENT', 'Cutoff must be a positive finite number');
  }
  const inv = inv3(lattice);
  const bn = reciprocalNorms(inv);
  const center = atoms[atomIndex]!.frac;
  const out: NeighborResult[] = [];
  const TOL = 1e-9;

  atoms.forEach((atom, j) => {
    const df = sub3(atom.frac, center);
    const m: Vec3 = [Math.floor(df[0] + 0.5), Math.floor(df[1] + 0.5), Math.floor(df[2] + 0.5)];
    const df0 = sub3(df, m);
    const lo = [0, 1, 2].map((i) => Math.ceil(-cutoff * bn[i]! - df0[i]! - TOL));
    const hi = [0, 1, 2].map((i) => Math.floor(cutoff * bn[i]! - df0[i]! + TOL));
    for (let n0 = lo[0]!; n0 <= hi[0]!; n0++) {
      for (let n1 = lo[1]!; n1 <= hi[1]!; n1++) {
        for (let n2 = lo[2]!; n2 <= hi[2]!; n2++) {
          const cart = vecMat3([df0[0] + n0, df0[1] + n1, df0[2] + n2], lattice);
          const dist = norm3(cart);
          if (dist > cutoff) continue;
          if (j === atomIndex && dist < 1e-8) continue;
          out.push({
            index: j,
            id: atom.id,
            element: atom.element,
            distance: dist,
            imageShift: [noNegZero(n0 - m[0]), noNegZero(n1 - m[1]), noNegZero(n2 - m[2])],
            deltaCart: cart,
          });
        }
      }
    }
  });

  return out.sort(
    (p, q) =>
      (Math.abs(p.distance - q.distance) > 1e-12 ? p.distance - q.distance : 0) ||
      p.index - q.index ||
      p.imageShift[0] - q.imageShift[0] ||
      p.imageShift[1] - q.imageShift[1] ||
      p.imageShift[2] - q.imageShift[2],
  );
}
