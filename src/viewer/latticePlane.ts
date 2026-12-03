/**
 * Pure TypeScript Miller-index (hkl) lattice plane geometry engine.
 *
 * Computes reciprocal normal g_hkl = [h, k, l] · (A⁻¹)^T under VASP row-vector convention,
 * interplanar spacing d_hkl = 1 / ||g_hkl||, intersection with the 12 unit-cell edges,
 * deduplication, and CCW convex polygon ordering around the outward normal.
 *
 * Architecture invariant: zero Three.js, React, DOM, Node.js, or WASM dependencies.
 */
import {
  dot3,
  fracToCart,
  inv3,
  norm3,
  sub3,
  transpose3,
  vecMat3,
  type Mat3,
  type Vec3,
} from '../core';
import type {
  LatticePlaneRule,
  RenderLatticePlane,
  RenderLatticePlanesData,
} from './types';

const UNIT_CELL_EDGES_FRAC: readonly (readonly [Vec3, Vec3])[] = [
  // Along a1
  [[0, 0, 0], [1, 0, 0]],
  [[0, 1, 0], [1, 1, 0]],
  [[0, 0, 1], [1, 0, 1]],
  [[0, 1, 1], [1, 1, 1]],
  // Along a2
  [[0, 0, 0], [0, 1, 0]],
  [[1, 0, 0], [1, 1, 0]],
  [[0, 0, 1], [0, 1, 1]],
  [[1, 0, 1], [1, 1, 1]],
  // Along a3
  [[0, 0, 0], [0, 0, 1]],
  [[1, 0, 0], [1, 0, 1]],
  [[0, 1, 0], [0, 1, 1]],
  [[1, 1, 0], [1, 1, 1]],
];

const EDGE_T_EPS = 1e-9;
const PARALLEL_EPS = 1e-12;
const FRAC_DEDUP_EPS = 1e-6;
const MIN_POLYGON_AREA = 1e-10;

const noNegZero = (x: number): number => (x === 0 ? 0 : x);

function cleanVec3(v: Vec3): Vec3 {
  return [noNegZero(v[0]), noNegZero(v[1]), noNegZero(v[2])];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function isValidMillerIndex(h: number, k: number, l: number): boolean {
  return (
    Number.isInteger(h) &&
    Number.isInteger(k) &&
    Number.isInteger(l) &&
    (h !== 0 || k !== 0 || l !== 0)
  );
}

/**
 * Valid offset range [min, max] for plane equation h*f1 + k*f2 + l*f3 = offset
 * that intersects the unit cube [0, 1]³.
 */
export function getPlaneOffsetRange(
  h: number,
  k: number,
  l: number,
): { readonly min: number; readonly max: number } {
  if (!Number.isFinite(h) || !Number.isFinite(k) || !Number.isFinite(l)) {
    return { min: 0, max: 0 };
  }
  const min = noNegZero(Math.min(h, 0) + Math.min(k, 0) + Math.min(l, 0));
  const max = noNegZero(Math.max(h, 0) + Math.max(k, 0) + Math.max(l, 0));
  return { min, max };
}

/**
 * Compute reciprocal lattice normal g_hkl = [h, k, l] · (A⁻¹)^T and interplanar spacing d_hkl (Å).
 * Returns null if (h, k, l) is invalid or lattice is singular.
 */
function computePlaneNormalAndSpacing(
  lattice: Mat3,
  h: number,
  k: number,
  l: number,
): { readonly normal: Vec3; readonly dSpacing: number } | null {
  if (!isValidMillerIndex(h, k, l)) {
    return null;
  }

  let invA: Mat3;
  try {
    invA = inv3(lattice);
  } catch {
    return null;
  }

  const invAT = transpose3(invA);
  const g = vecMat3([h, k, l], invAT);
  const gNorm = norm3(g);
  if (!Number.isFinite(gNorm) || gNorm <= 1e-12) {
    return null;
  }

  return {
    normal: cleanVec3([g[0] / gNorm, g[1] / gNorm, g[2] / gNorm]),
    dSpacing: 1 / gNorm,
  };
}

/**
 * Compute interplanar spacing d_hkl (Å) for Miller indices (h, k, l) on `lattice`.
 * Returns null when (h, k, l) is invalid (e.g. (0, 0, 0) or non-integer) or lattice is singular.
 */
export function computePlaneDSpacing(
  lattice: Mat3,
  h: number,
  k: number,
  l: number,
): number | null {
  const res = computePlaneNormalAndSpacing(lattice, h, k, l);
  return res ? res.dSpacing : null;
}

/**
 * Intersect a single Miller-index plane rule with the unit cell [0, 1]³ and return a
 * CCW-ordered Cartesian convex polygon, or null if disabled/invalid/non-intersecting.
 */
export function buildLatticePlane(
  lattice: Mat3,
  rule: LatticePlaneRule,
): RenderLatticePlane | null {
  if (!rule.enabled) {
    return null;
  }
  const { h, k, l, offset } = rule;
  if (!Number.isFinite(offset) || !isValidMillerIndex(h, k, l)) {
    return null;
  }

  const normalInfo = computePlaneNormalAndSpacing(lattice, h, k, l);
  if (!normalInfo) {
    return null;
  }
  const { normal, dSpacing } = normalInfo;

  // 1. Intersect h*f1 + k*f2 + l*f3 = offset against all 12 unit-cube edges
  const rawFracPoints: Vec3[] = [];
  for (const [p0, p1] of UNIT_CELL_EDGES_FRAC) {
    const s0 = h * p0[0] + k * p0[1] + l * p0[2] - offset;
    const s1 = h * p1[0] + k * p1[1] + l * p1[2] - offset;
    const denom = s1 - s0;

    if (Math.abs(denom) <= PARALLEL_EPS) {
      if (Math.abs(s0) <= EDGE_T_EPS) {
        rawFracPoints.push(p0, p1);
      }
      continue;
    }

    const tRaw = -s0 / denom;
    if (tRaw >= -EDGE_T_EPS && tRaw <= 1 + EDGE_T_EPS) {
      const t = Math.max(0, Math.min(1, tRaw));
      rawFracPoints.push([
        p0[0] + t * (p1[0] - p0[0]),
        p0[1] + t * (p1[1] - p0[1]),
        p0[2] + t * (p1[2] - p0[2]),
      ]);
    }
  }

  // 2. Deduplicate fractional intersections within FRAC_DEDUP_EPS
  const uniqueFrac: Vec3[] = [];
  const dedupSq = FRAC_DEDUP_EPS * FRAC_DEDUP_EPS;
  for (const pt of rawFracPoints) {
    let duplicate = false;
    for (const existing of uniqueFrac) {
      const dx = pt[0] - existing[0];
      const dy = pt[1] - existing[1];
      const dz = pt[2] - existing[2];
      if (dx * dx + dy * dy + dz * dz <= dedupSq) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) {
      uniqueFrac.push(pt);
    }
  }

  if (uniqueFrac.length < 3) {
    return null;
  }

  // 3. Transform to Cartesian coordinates and compute centroid
  const cartPoints = uniqueFrac.map((f) => cleanVec3(fracToCart(f, lattice)));
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of cartPoints) {
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  const invCount = 1 / cartPoints.length;
  const centroid: Vec3 = [cx * invCount, cy * invCount, cz * invCount];

  // 4. Construct right-handed orthonormal tangent basis (u, v) with u × v = normal
  const ax = Math.abs(normal[0]);
  const ay = Math.abs(normal[1]);
  const az = Math.abs(normal[2]);
  const refAxis: Vec3 =
    ax <= ay && ax <= az ? [1, 0, 0] : ay <= az ? [0, 1, 0] : [0, 0, 1];
  const uRaw = cross3(normal, refAxis);
  const uNorm = norm3(uRaw);
  if (uNorm <= 1e-12) {
    return null;
  }
  const u: Vec3 = [uRaw[0] / uNorm, uRaw[1] / uNorm, uRaw[2] / uNorm];
  const v = cross3(normal, u);

  // 5. Sort vertices in CCW polar-angle order around `normal`
  const ordered = cartPoints
    .map((pt) => {
      const rel = sub3(pt, centroid);
      const angle = Math.atan2(dot3(rel, v), dot3(rel, u));
      return { pt, angle };
    })
    .sort((a, b) => a.angle - b.angle)
    .map((entry) => entry.pt);

  // 6. Reject degenerate (zero-area / collinear) polygons
  let doubleArea = 0;
  const v0 = ordered[0]!;
  for (let i = 1; i + 1 < ordered.length; i++) {
    const e1 = sub3(ordered[i]!, v0);
    const e2 = sub3(ordered[i + 1]!, v0);
    doubleArea += dot3(cross3(e1, e2), normal);
  }
  if (Math.abs(doubleArea) * 0.5 < MIN_POLYGON_AREA) {
    return null;
  }

  const clampedOpacity = Number.isFinite(rule.opacity)
    ? Math.max(0.05, Math.min(0.9, rule.opacity))
    : 0.35;

  return {
    id: rule.id,
    hkl: [h, k, l],
    offset: noNegZero(offset),
    dSpacing,
    distanceAngstrom: noNegZero(Math.abs(offset) * dSpacing),
    colorHex: rule.colorHex,
    opacity: clampedOpacity,
    showBorder: rule.showBorder,
    vertices: ordered,
    normal,
  };
}

/**
 * Build renderable lattice plane polygons for all enabled, intersecting rules.
 */
export function buildLatticePlanes(
  lattice: Mat3,
  rules: readonly LatticePlaneRule[] | undefined,
): RenderLatticePlanesData {
  if (!rules || rules.length === 0) {
    return { planes: [] };
  }

  const planes: RenderLatticePlane[] = [];
  for (const rule of rules) {
    const built = buildLatticePlane(lattice, rule);
    if (built) {
      planes.push(built);
    }
  }
  return { planes };
}
