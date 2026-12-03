/**
 * Deterministic pure TypeScript 3D Convex Hull engine for coordination polyhedra (4–24 vertices).
 *
 * Guarantees:
 * - Outward-facing triangle winding: `(v_j - v_i) × (v_k - v_i)` has strictly positive dot product
 *   with `(faceCenter - hullCenter)`.
 * - Deduplicated outer edges with coplanar diagonals filtered out (`n1 · n2 < 1 - 1e-4`).
 * - Safe `null` return for `< 4` points, non-finite inputs, collinear, or coplanar point sets
 *   (volume `< 1e-6 Å³`).
 *
 * Architecture invariant: zero Three.js, React, DOM, Node.js, or WASM dependencies.
 */
import { dot3, norm3, sub3, type Vec3 } from '../core';

export interface ConvexHull3DResult {
  /** Clean vertex array indexed by `triangleIndices` and `edgeIndices`. */
  readonly vertices: readonly Vec3[];
  /** Flat triangle index triplets `[i0, i1, i2, ...]` with outward-facing winding. */
  readonly triangleIndices: readonly number[];
  /** Flat deduplicated outer-edge index pairs `[a0, b0, ...]` without coplanar diagonals. */
  readonly edgeIndices: readonly number[];
  /** Exact enclosed polyhedron volume in Å³. */
  readonly volume: number;
}

interface HullFace {
  a: number;
  b: number;
  c: number;
  normal: Vec3;
}

const MIN_VOLUME_EPS = 1e-6;
const COPLANAR_NORMAL_DOT_THRESHOLD = 1 - 1e-4;

function cross3(u: Vec3, v: Vec3): Vec3 {
  return [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
}

function isFiniteVec3(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

function createOutwardFace(
  verts: readonly Vec3[],
  a: number,
  b: number,
  c: number,
  interiorPoint: Vec3,
): HullFace | null {
  const va = verts[a]!;
  const vb = verts[b]!;
  const vc = verts[c]!;
  const rawNormal = cross3(sub3(vb, va), sub3(vc, va));
  const area2 = norm3(rawNormal);
  if (!Number.isFinite(area2) || area2 <= 1e-12) {
    return null;
  }

  let na = rawNormal[0] / area2;
  let nb = rawNormal[1] / area2;
  let nc = rawNormal[2] / area2;

  const faceCenter: Vec3 = [
    (va[0] + vb[0] + vc[0]) / 3,
    (va[1] + vb[1] + vc[1]) / 3,
    (va[2] + vb[2] + vc[2]) / 3,
  ];
  const outwardDir = sub3(faceCenter, interiorPoint);
  const sign = na * outwardDir[0] + nb * outwardDir[1] + nc * outwardDir[2];

  if (sign < 0) {
    return { a, b: c, c: b, normal: [-na, -nb, -nc] };
  }
  return { a, b, c, normal: [na, nb, nc] };
}

function computeHullCentroid(verts: readonly Vec3[], faces: readonly HullFace[]): Vec3 {
  const used = new Set<number>();
  for (const f of faces) {
    used.add(f.a);
    used.add(f.b);
    used.add(f.c);
  }
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const idx of used) {
    const v = verts[idx]!;
    sx += v[0];
    sy += v[1];
    sz += v[2];
  }
  const n = used.size || 1;
  return [sx / n, sy / n, sz / n];
}

function signedPlaneDistance(verts: readonly Vec3[], face: HullFace, pointIdx: number): number {
  const delta = sub3(verts[pointIdx]!, verts[face.a]!);
  return dot3(face.normal, delta);
}

/**
 * Compute a deterministic 3D convex hull from a set of Cartesian 3D points.
 * Returns `null` if the points are degenerate (`< 4`, collinear, coplanar, or volume `< 1e-6 Å³`).
 */
export function computeConvexHull3D(points: readonly Vec3[]): ConvexHull3DResult | null {
  if (points.length < 4) return null;

  for (const p of points) {
    if (!isFiniteVec3(p)) return null;
  }

  // Copy points defensively as clean tuples so input arrays are never mutated.
  const verts: Vec3[] = points.map((p) => [p[0], p[1], p[2]]);
  const n = verts.length;

  // Step 1: Build an initial maximally well-conditioned tetrahedron (i0, i1, i2, i3).
  const i0 = 0;
  let i1 = -1;
  let maxDist = 0;
  for (let i = 1; i < n; i++) {
    const d = norm3(sub3(verts[i]!, verts[i0]!));
    if (d > maxDist) {
      maxDist = d;
      i1 = i;
    }
  }
  if (i1 < 0 || maxDist < 1e-7) return null;

  const scale = maxDist;
  const eps = 1e-9 * scale;

  const edge01 = sub3(verts[i1]!, verts[i0]!);
  let i2 = -1;
  let maxArea2 = 0;
  for (let i = 0; i < n; i++) {
    if (i === i0 || i === i1) continue;
    const area2 = norm3(cross3(edge01, sub3(verts[i]!, verts[i0]!)));
    if (area2 > maxArea2) {
      maxArea2 = area2;
      i2 = i;
    }
  }
  if (i2 < 0 || maxArea2 <= 1e-8 * scale * scale) return null;

  const rawBaseNormal = cross3(edge01, sub3(verts[i2]!, verts[i0]!));
  const baseNormalNorm = norm3(rawBaseNormal);
  const baseNormal: Vec3 = [
    rawBaseNormal[0] / baseNormalNorm,
    rawBaseNormal[1] / baseNormalNorm,
    rawBaseNormal[2] / baseNormalNorm,
  ];

  let i3 = -1;
  let maxHeight = 0;
  for (let i = 0; i < n; i++) {
    if (i === i0 || i === i1 || i === i2) continue;
    const h = Math.abs(dot3(baseNormal, sub3(verts[i]!, verts[i0]!)));
    if (h > maxHeight) {
      maxHeight = h;
      i3 = i;
    }
  }
  if (i3 < 0 || maxHeight <= 1e-7 * scale) return null;

  let interior: Vec3 = [
    (verts[i0]![0] + verts[i1]![0] + verts[i2]![0] + verts[i3]![0]) / 4,
    (verts[i0]![1] + verts[i1]![1] + verts[i2]![1] + verts[i3]![1]) / 4,
    (verts[i0]![2] + verts[i1]![2] + verts[i2]![2] + verts[i3]![2]) / 4,
  ];

  const initTriplets: readonly [number, number, number][] = [
    [i0, i1, i2],
    [i0, i1, i3],
    [i0, i2, i3],
    [i1, i2, i3],
  ];

  let faces: HullFace[] = [];
  for (const [a, b, c] of initTriplets) {
    const face = createOutwardFace(verts, a, b, c, interior);
    if (!face) return null;
    faces.push(face);
  }

  // Step 2: Incremental Quickhull (farthest outside point first for numerical stability).
  const processed = new Set<number>([i0, i1, i2, i3]);
  const remaining: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!processed.has(i)) remaining.push(i);
  }

  const directedKey = (u: number, v: number): string => `${u},${v}`;

  while (remaining.length > 0) {
    // Select the remaining point with maximum positive distance to any current face.
    let bestRemIdx = -1;
    let bestDist = eps;
    for (let r = 0; r < remaining.length; r++) {
      const pIdx = remaining[r]!;
      let maxFaceDist = -Infinity;
      for (const face of faces) {
        const d = signedPlaneDistance(verts, face, pIdx);
        if (d > maxFaceDist) maxFaceDist = d;
      }
      if (maxFaceDist > bestDist) {
        bestDist = maxFaceDist;
        bestRemIdx = r;
      }
    }

    if (bestRemIdx < 0) {
      // All remaining points lie inside or on the current hull boundary.
      break;
    }

    const pIdx = remaining[bestRemIdx]!;
    remaining.splice(bestRemIdx, 1);

    // Mark all faces strictly visible from pIdx.
    const visible = new Set<number>();
    for (let fIdx = 0; fIdx < faces.length; fIdx++) {
      if (signedPlaneDistance(verts, faces[fIdx]!, pIdx) > eps) {
        visible.add(fIdx);
      }
    }
    if (visible.size === 0) continue;

    // Expand visible set if any horizon edge is collinear with pIdx (prevents zero-area slivers).
    const areaEps = 1e-9 * scale * scale;
    let horizonEdges: [number, number][] = [];
    for (let iter = 0; iter < faces.length; iter++) {
      // Build directed half-edge -> owner face map for non-visible faces.
      const nonVisibleHalfEdges = new Map<string, number>();
      for (let fIdx = 0; fIdx < faces.length; fIdx++) {
        if (visible.has(fIdx)) continue;
        const f = faces[fIdx]!;
        nonVisibleHalfEdges.set(directedKey(f.a, f.b), fIdx);
        nonVisibleHalfEdges.set(directedKey(f.b, f.c), fIdx);
        nonVisibleHalfEdges.set(directedKey(f.c, f.a), fIdx);
      }

      const candidateHorizon: [number, number][] = [];
      let expanded = false;

      for (const fIdx of visible) {
        const f = faces[fIdx]!;
        const edges: readonly [number, number][] = [
          [f.a, f.b],
          [f.b, f.c],
          [f.c, f.a],
        ];
        for (const [u, v] of edges) {
          const twinOwner = nonVisibleHalfEdges.get(directedKey(v, u));
          if (twinOwner !== undefined) {
            // Check whether triangle (u, v, pIdx) would be degenerate (collinear).
            const triArea2 = norm3(cross3(sub3(verts[v]!, verts[u]!), sub3(verts[pIdx]!, verts[u]!)));
            if (triArea2 <= areaEps) {
              visible.add(twinOwner);
              expanded = true;
            } else {
              candidateHorizon.push([u, v]);
            }
          }
        }
      }

      if (!expanded) {
        horizonEdges = candidateHorizon;
        break;
      }
    }

    // Keep non-visible faces and stitch horizon edges to pIdx.
    const nextFaces: HullFace[] = [];
    for (let fIdx = 0; fIdx < faces.length; fIdx++) {
      if (!visible.has(fIdx)) {
        nextFaces.push(faces[fIdx]!);
      }
    }

    for (const [u, v] of horizonEdges) {
      const created = createOutwardFace(verts, u, v, pIdx, interior);
      if (created) {
        nextFaces.push(created);
      }
    }

    faces = nextFaces;
    interior = computeHullCentroid(verts, faces);
  }

  if (faces.length < 4) return null;

  // Step 3: Re-verify strict outward orientation relative to final hull centroid and compute volume.
  const finalCentroid = computeHullCentroid(verts, faces);
  const orientedFaces: HullFace[] = [];
  let signedVolume6 = 0;

  for (const f of faces) {
    const oriented = createOutwardFace(verts, f.a, f.b, f.c, finalCentroid);
    if (!oriented) continue;
    orientedFaces.push(oriented);

    const da = sub3(verts[oriented.a]!, finalCentroid);
    const db = sub3(verts[oriented.b]!, finalCentroid);
    const dc = sub3(verts[oriented.c]!, finalCentroid);
    signedVolume6 += dot3(da, cross3(db, dc));
  }

  const volume = signedVolume6 / 6;
  if (!Number.isFinite(volume) || volume < MIN_VOLUME_EPS) {
    return null;
  }

  // Step 4: Flatten triangle indices and deduplicate outer edges with coplanar diagonal filtering.
  const triangleIndices: number[] = [];
  const edgeFaceNormals = new Map<string, { u: number; v: number; normals: Vec3[] }>();

  const registerEdge = (u: number, v: number, normal: Vec3): void => {
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const key = `${a}:${b}`;
    let entry = edgeFaceNormals.get(key);
    if (!entry) {
      entry = { u: a, v: b, normals: [] };
      edgeFaceNormals.set(key, entry);
    }
    entry.normals.push(normal);
  };

  for (const f of orientedFaces) {
    triangleIndices.push(f.a, f.b, f.c);
    registerEdge(f.a, f.b, f.normal);
    registerEdge(f.b, f.c, f.normal);
    registerEdge(f.c, f.a, f.normal);
  }

  const outerEdges: { u: number; v: number }[] = [];
  for (const entry of edgeFaceNormals.values()) {
    if (entry.normals.length === 1) {
      outerEdges.push({ u: entry.u, v: entry.v });
    } else if (entry.normals.length >= 2) {
      const n1 = entry.normals[0]!;
      const n2 = entry.normals[1]!;
      if (dot3(n1, n2) < COPLANAR_NORMAL_DOT_THRESHOLD) {
        outerEdges.push({ u: entry.u, v: entry.v });
      }
    }
  }

  outerEdges.sort((e1, e2) => e1.u - e2.u || e1.v - e2.v);

  const edgeIndices: number[] = [];
  for (const e of outerEdges) {
    edgeIndices.push(e.u, e.v);
  }

  return {
    vertices: verts,
    triangleIndices,
    edgeIndices,
    volume,
  };
}
