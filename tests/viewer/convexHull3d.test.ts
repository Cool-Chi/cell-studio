import { describe, expect, it } from 'vitest';
import { add3, dot3, sub3, type Vec3 } from '../../src/core';
import { computeConvexHull3D } from '../../src/viewer';
import { expectClose } from '../core/helpers';

function cross3(u: Vec3, v: Vec3): Vec3 {
  return [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
}

function assertAllNormalsOutward(vertices: readonly Vec3[], triangleIndices: readonly number[]): void {
  // Compute centroid of all vertices referenced by hull triangles.
  const used = new Set(triangleIndices);
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const idx of used) {
    const v = vertices[idx]!;
    cx += v[0];
    cy += v[1];
    cz += v[2];
  }
  const centroid: Vec3 = [cx / used.size, cy / used.size, cz / used.size];

  expect(triangleIndices.length % 3).toBe(0);
  for (let t = 0; t < triangleIndices.length; t += 3) {
    const vi = vertices[triangleIndices[t]!]!;
    const vj = vertices[triangleIndices[t + 1]!]!;
    const vk = vertices[triangleIndices[t + 2]!]!;
    const normal = cross3(sub3(vj, vi), sub3(vk, vi));
    const faceCenter: Vec3 = [
      (vi[0] + vj[0] + vk[0]) / 3,
      (vi[1] + vj[1] + vk[1]) / 3,
      (vi[2] + vj[2] + vk[2]) / 3,
    ];
    const outwardDot = dot3(normal, sub3(faceCenter, centroid));
    expect(outwardDot).toBeGreaterThan(0);
  }
}

describe('computeConvexHull3D', () => {
  it('computes a regular tetrahedron with 4 outward triangles, 6 edges, and exact volume', () => {
    const points: readonly Vec3[] = [
      [1, 1, 1],
      [1, -1, -1],
      [-1, 1, -1],
      [-1, -1, 1],
    ];
    const hull = computeConvexHull3D(points);
    expect(hull).not.toBeNull();
    expect(hull!.triangleIndices).toHaveLength(4 * 3);
    expect(hull!.edgeIndices).toHaveLength(6 * 2);
    // Tetrahedron inscribed in cube [-1, 1]^3 has volume 8 / 3.
    expectClose(hull!.volume, 8 / 3, 1e-10);
    assertAllNormalsOutward(hull!.vertices, hull!.triangleIndices);
  });

  it('computes a regular octahedron with exact volume (4/3)r^3 and strictly outward normals', () => {
    const r = 2.935;
    const points: readonly Vec3[] = [
      [r, 0, 0],
      [-r, 0, 0],
      [0, r, 0],
      [0, -r, 0],
      [0, 0, r],
      [0, 0, -r],
    ];
    const hull = computeConvexHull3D(points);
    expect(hull).not.toBeNull();
    expect(hull!.triangleIndices).toHaveLength(8 * 3);
    expect(hull!.edgeIndices).toHaveLength(12 * 2);
    expectClose(hull!.volume, (4 / 3) * r * r * r, 1e-9);
    assertAllNormalsOutward(hull!.vertices, hull!.triangleIndices);
  });

  it('filters coplanar face diagonals on a cube (12 triangles, exactly 12 outer edges)', () => {
    const cube: readonly Vec3[] = [
      [-1, -1, -1],
      [1, -1, -1],
      [-1, 1, -1],
      [1, 1, -1],
      [-1, -1, 1],
      [1, -1, 1],
      [-1, 1, 1],
      [1, 1, 1],
    ];
    const hull = computeConvexHull3D(cube);
    expect(hull).not.toBeNull();
    expect(hull!.triangleIndices).toHaveLength(12 * 3);
    expect(hull!.edgeIndices).toHaveLength(12 * 2);
    expectClose(hull!.volume, 8, 1e-10);
    assertAllNormalsOutward(hull!.vertices, hull!.triangleIndices);

    // Every remaining outer edge of [-1, 1]^3 must have exact length 2 (no sqrt(8) face diagonals).
    for (let e = 0; e < hull!.edgeIndices.length; e += 2) {
      const a = hull!.vertices[hull!.edgeIndices[e]!]!;
      const b = hull!.vertices[hull!.edgeIndices[e + 1]!]!;
      const d = sub3(b, a);
      const len = Math.sqrt(dot3(d, d));
      expectClose(len, 2, 1e-10);
    }
  });

  it('handles shifted coordinates and interior points accurately', () => {
    const offset: Vec3 = [120.5, -45.25, 33.75];
    const r = 2.0;
    const base: readonly Vec3[] = [
      [r, 0, 0],
      [-r, 0, 0],
      [0, r, 0],
      [0, -r, 0],
      [0, 0, r],
      [0, 0, -r],
      [0, 0, 0], // interior point should be ignored by the hull
      [0.2, -0.3, 0.1], // another interior point
    ];
    const shifted = base.map((p) => add3(p, offset));
    const hull = computeConvexHull3D(shifted);
    expect(hull).not.toBeNull();
    expect(hull!.triangleIndices).toHaveLength(8 * 3);
    expect(hull!.edgeIndices).toHaveLength(12 * 2);
    expectClose(hull!.volume, (4 / 3) * r * r * r, 1e-9);
    assertAllNormalsOutward(hull!.vertices, hull!.triangleIndices);
  });

  it('safely returns null for < 4 points, coplanar points, collinear points, or NaN', () => {
    expect(computeConvexHull3D([])).toBeNull();
    expect(
      computeConvexHull3D([
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
      ]),
    ).toBeNull();

    // 4 coplanar points on z = 1.5
    expect(
      computeConvexHull3D([
        [0, 0, 1.5],
        [2, 0, 1.5],
        [2, 2, 1.5],
        [0, 2, 1.5],
      ]),
    ).toBeNull();

    // 5 collinear points
    expect(
      computeConvexHull3D([
        [0, 0, 0],
        [1, 1, 1],
        [2, 2, 2],
        [3, 3, 3],
        [4, 4, 4],
      ]),
    ).toBeNull();

    // Non-finite input
    expect(
      computeConvexHull3D([
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, Number.NaN],
      ]),
    ).toBeNull();
  });
});
