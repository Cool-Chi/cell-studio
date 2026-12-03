import { describe, expect, it } from 'vitest';
import {
  dot3,
  latticeFromParameters,
  norm3,
  sub3,
  type Mat3,
  type Vec3,
} from '../../src/core';
import {
  buildLatticePlane,
  buildLatticePlanes,
  computePlaneDSpacing,
  getPlaneOffsetRange,
  loadSampleStructure,
  type LatticePlaneRule,
} from '../../src/viewer';

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function polygonSignedArea(vertices: readonly Vec3[], normal: Vec3): number {
  let area2 = 0;
  const v0 = vertices[0]!;
  for (let i = 1; i + 1 < vertices.length; i++) {
    const e1 = sub3(vertices[i]!, v0);
    const e2 = sub3(vertices[i + 1]!, v0);
    area2 += dot3(cross3(e1, e2), normal);
  }
  return area2 * 0.5;
}

function makeRule(
  h: number,
  k: number,
  l: number,
  offset: number,
  overrides: Partial<LatticePlaneRule> = {},
): LatticePlaneRule {
  return {
    id: `plane-${h}-${k}-${l}-${offset}`,
    h,
    k,
    l,
    offset,
    colorHex: '#38BDF8',
    opacity: 0.35,
    showBorder: true,
    enabled: true,
    ...overrides,
  };
}

describe('latticePlane pure geometry engine', () => {
  const a = 5.87;
  const cubicLattice: Mat3 = [
    [a, 0, 0],
    [0, a, 0],
    [0, 0, a],
  ];

  it('computes cubic (100) @ offset=0.5 as a 4-vertex square with d_100 = a', () => {
    const plane = buildLatticePlane(cubicLattice, makeRule(1, 0, 0, 0.5));
    expect(plane).not.toBeNull();
    expect(plane!.vertices).toHaveLength(4);
    expect(plane!.dSpacing).toBeCloseTo(a, 10);
    expect(plane!.distanceAngstrom).toBeCloseTo(0.5 * a, 10);
    expect(plane!.normal[0]).toBeCloseTo(1, 10);
    expect(plane!.normal[1]).toBeCloseTo(0, 10);
    expect(plane!.normal[2]).toBeCloseTo(0, 10);

    // Every vertex sits at x = 0.5 * a
    for (const v of plane!.vertices) {
      expect(v[0]).toBeCloseTo(0.5 * a, 10);
    }

    // CCW winding around +normal produces positive area equal to a²
    const area = polygonSignedArea(plane!.vertices, plane!.normal);
    expect(area).toBeCloseTo(a * a, 8);
  });

  it('computes cubic (111) @ offset=1 as a 3-vertex equilateral triangle and @ offset=1.5 as a 6-vertex regular hexagon', () => {
    const tri = buildLatticePlane(cubicLattice, makeRule(1, 1, 1, 1));
    expect(tri).not.toBeNull();
    expect(tri!.vertices).toHaveLength(3);
    expect(tri!.dSpacing).toBeCloseTo(a / Math.sqrt(3), 10);
    expect(polygonSignedArea(tri!.vertices, tri!.normal)).toBeCloseTo(
      (Math.sqrt(3) / 2) * a * a,
      8,
    );

    const hex = buildLatticePlane(cubicLattice, makeRule(1, 1, 1, 1.5));
    expect(hex).not.toBeNull();
    expect(hex!.vertices).toHaveLength(6);
    expect(hex!.dSpacing).toBeCloseTo(a / Math.sqrt(3), 10);
    expect(hex!.distanceAngstrom).toBeCloseTo(1.5 * (a / Math.sqrt(3)), 10);

    // Verify all 6 hexagon side lengths are identical (= a / sqrt(2)) and CCW ordered
    const expectedSide = a / Math.SQRT2;
    for (let i = 0; i < 6; i++) {
      const p0 = hex!.vertices[i]!;
      const p1 = hex!.vertices[(i + 1) % 6]!;
      expect(norm3(sub3(p1, p0))).toBeCloseTo(expectedSide, 8);
    }
    expect(polygonSignedArea(hex!.vertices, hex!.normal)).toBeGreaterThan(0);
  });

  it('handles negative Miller indices (-1, 1, 0) @ offset=0 and returns exact getPlaneOffsetRange bounds', () => {
    expect(getPlaneOffsetRange(-1, 1, 0)).toEqual({ min: -1, max: 1 });
    expect(getPlaneOffsetRange(1, 1, 1)).toEqual({ min: 0, max: 3 });
    expect(getPlaneOffsetRange(-2, -1, 3)).toEqual({ min: -3, max: 3 });

    const diag = buildLatticePlane(cubicLattice, makeRule(-1, 1, 0, 0));
    expect(diag).not.toBeNull();
    expect(diag!.vertices).toHaveLength(4);
    expect(diag!.dSpacing).toBeCloseTo(a / Math.SQRT2, 10);
    expect(diag!.distanceAngstrom).toBeCloseTo(0, 10);
    expect(polygonSignedArea(diag!.vertices, diag!.normal)).toBeCloseTo(a * a * Math.SQRT2, 8);
  });

  it('matches analytic d_hkl within < 1e-8 Å on hexagonal and triclinic non-orthogonal cells', () => {
    // Hexagonal cell: a = 3.0, c = 5.0, gamma = 120°
    const hexA = 3.0;
    const hexC = 5.0;
    const hexLattice = latticeFromParameters(hexA, hexA, hexC, 90, 90, 120);
    const h = 1;
    const k = 1;
    const l = 2;
    const analyticHexD =
      1 / Math.sqrt((4 / 3) * ((h * h + h * k + k * k) / (hexA * hexA)) + (l * l) / (hexC * hexC));
    const computedHexD = computePlaneDSpacing(hexLattice, h, k, l);
    expect(computedHexD).not.toBeNull();
    expect(Math.abs(computedHexD! - analyticHexD)).toBeLessThan(1e-8);

    // Triclinic CaTiO3 sample: check against direct reciprocal cross-product basis b_i = (a_j × a_k) / V
    const triclinic = loadSampleStructure('catio3-triclinic');
    const [a1, a2, a3] = triclinic.lattice;
    const vol = dot3(a1, cross3(a2, a3));
    const c1 = cross3(a2, a3);
    const c2 = cross3(a3, a1);
    const c3 = cross3(a1, a2);
    const b1: Vec3 = [c1[0] / vol, c1[1] / vol, c1[2] / vol];
    const b2: Vec3 = [c2[0] / vol, c2[1] / vol, c2[2] / vol];
    const b3: Vec3 = [c3[0] / vol, c3[1] / vol, c3[2] / vol];

    const th = 2;
    const tk = -1;
    const tl = 1;
    const gAnalytic: Vec3 = [
      th * b1[0] + tk * b2[0] + tl * b3[0],
      th * b1[1] + tk * b2[1] + tl * b3[1],
      th * b1[2] + tk * b2[2] + tl * b3[2],
    ];
    const analyticTriD = 1 / norm3(gAnalytic);
    const triPlane = buildLatticePlane(triclinic.lattice, makeRule(th, tk, tl, 0.5));
    expect(triPlane).not.toBeNull();
    expect(Math.abs(triPlane!.dSpacing - analyticTriD)).toBeLessThan(1e-8);
    expect(triPlane!.vertices.length).toBeGreaterThanOrEqual(3);
    expect(triPlane!.vertices.length).toBeLessThanOrEqual(6);
  });

  it('safely skips invalid Miller indices, disabled rules, and out-of-range offsets without throwing', () => {
    const data = buildLatticePlanes(cubicLattice, [
      makeRule(0, 0, 0, 0),
      makeRule(1.5, 0, 0, 0.5),
      makeRule(1, 1, 1, 3.5), // outside [0, 3]
      makeRule(1, 1, 1, 0), // touches only a single corner (0,0,0)
      makeRule(1, 0, 0, 0.5, { enabled: false }),
      makeRule(1, 0, 0, 0.5, { id: 'valid' }),
    ]);

    expect(data.planes).toHaveLength(1);
    expect(data.planes[0]!.id).toBe('valid');
    expect(computePlaneDSpacing(cubicLattice, 0, 0, 0)).toBeNull();
  });
});
