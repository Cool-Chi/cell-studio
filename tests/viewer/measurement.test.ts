import { describe, expect, it } from 'vitest';
import { latticeFromParameters, type Vec3 } from '../../src/core';
import {
  ANGLE_ARC_SEGMENTS,
  DEFAULT_VIEWER_SETTINGS,
  buildMeasurementCanonicalKey,
  buildMeasurementLabelDescriptors,
  buildRenderScene,
  collectHighlightedMeasurementAtoms,
  computeAngleArcPoints,
  formatAngleLabel,
  formatDistanceLabel,
  loadSampleStructure,
  measureAngle,
  measureDistance,
  pruneMeasurementsForInstances,
  resolveMeasurements,
  type MeasurementRecord,
  type RenderAtomInstance,
} from '../../src/viewer';
import { expectClose, expectVecClose, makeState } from '../core/helpers';

function makeInstance(cart: Vec3, id = '0:0,0,0'): RenderAtomInstance {
  return {
    instanceKey: id,
    atomIndex: 0,
    atomId: 'a1',
    element: 'C',
    rawLabel: 'C',
    frac: [0, 0, 0],
    cart,
    imageShift: [0, 0, 0],
    isBoundaryImage: false,
    radius: 0.4,
    colorHex: '#909090',
    isSelected: false,
    isFixed: false,
  };
}

describe('measureDistance', () => {
  it('computes exact distance, deltaCart, and midpoint across orthogonal PBC boundary images', () => {
    const state = loadSampleStructure('cspbbr3');
    const scene = buildRenderScene(state, DEFAULT_VIEWER_SETTINGS);

    const pb = scene.atoms.find((a) => a.element === 'Pb')!;
    // Br at (0.5, 0.5, 0) expanded across z=+1 to (0.5, 0.5, 1)
    const brTop = scene.atoms.find(
      (a) => a.element === 'Br' && Math.abs(a.frac[2] - 1) < 1e-9,
    )!;
    expect(brTop).toBeDefined();

    const m = measureDistance(pb, brTop);
    expectClose(m.distance, 2.935, 1e-10);
    expectVecClose(m.deltaCart, [0, 0, 2.935], 1e-10);
    expectVecClose(m.midpoint, [2.935, 2.935, 4.4025], 1e-10);
  });

  it('computes exact distance across non-orthogonal hexagonal boundary images', () => {
    const hexLattice = latticeFromParameters(3.0, 3.0, 5.0, 90, 90, 120);
    const state = makeState(hexLattice, [['Mg', [0, 0, 0]]]);
    const scene = buildRenderScene(state, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
    });

    const origin = scene.atoms.find((a) => a.instanceKey === '0:0,0,0')!;
    const shiftA = scene.atoms.find((a) => a.instanceKey === '0:1,0,0')!;
    const shiftB = scene.atoms.find((a) => a.instanceKey === '0:0,1,0')!;
    const shiftAB = scene.atoms.find((a) => a.instanceKey === '0:1,1,0')!;

    expectClose(measureDistance(origin, shiftA).distance, 3.0, 1e-10);
    expectClose(measureDistance(origin, shiftB).distance, 3.0, 1e-10);
    // |a1 + a2| for gamma = 120 deg equals a = 3.0 Å!
    expectClose(measureDistance(origin, shiftAB).distance, 3.0, 1e-10);
  });
});

describe('measureAngle', () => {
  it('computes 60, 90, 120, and 180 degree angles within 1e-6 degrees', () => {
    const v = makeInstance([0, 0, 0], 'v');
    const a = makeInstance([1, 0, 0], 'a');

    // 60 deg
    const c60 = makeInstance([0.5, Math.sqrt(3) / 2, 0], 'c60');
    const r60 = measureAngle(a, v, c60);
    expect(r60.degenerate).toBe(false);
    expectClose(r60.angleDeg, 60, 1e-6);
    expectClose(r60.d12, 1, 1e-12);
    expectClose(r60.d23, 1, 1e-12);

    // 90 deg
    const c90 = makeInstance([0, 2, 0], 'c90');
    const r90 = measureAngle(a, v, c90);
    expect(r90.degenerate).toBe(false);
    expectClose(r90.angleDeg, 90, 1e-6);
    expectClose(r90.d12, 1, 1e-12);
    expectClose(r90.d23, 2, 1e-12);

    // 120 deg
    const c120 = makeInstance([-0.5, Math.sqrt(3) / 2, 0], 'c120');
    const r120 = measureAngle(a, v, c120);
    expect(r120.degenerate).toBe(false);
    expectClose(r120.angleDeg, 120, 1e-6);

    // 180 deg (collinear opposite)
    const c180 = makeInstance([-3, 0, 0], 'c180');
    const r180 = measureAngle(a, v, c180);
    expect(r180.degenerate).toBe(false);
    expectClose(r180.angleDeg, 180, 1e-6);

    // 0 deg (collinear same direction)
    const c0 = makeInstance([2.5, 0, 0], 'c0');
    const r0 = measureAngle(a, v, c0);
    expect(r0.degenerate).toBe(false);
    expectClose(r0.angleDeg, 0, 1e-6);
  });

  it('computes accurate 90 and 180 degree octahedral angles across PBC in CsPbBr3 and 60/120 in hexagonal cell', () => {
    const csPbBr3 = loadSampleStructure('cspbbr3');
    const scene = buildRenderScene(csPbBr3, DEFAULT_VIEWER_SETTINGS);

    const pb = scene.atoms.find((a) => a.element === 'Pb')!;
    const brZ0 = scene.atoms.find(
      (a) => a.element === 'Br' && Math.abs(a.frac[2]) < 1e-9,
    )!;
    const brZ1 = scene.atoms.find(
      (a) => a.element === 'Br' && Math.abs(a.frac[2] - 1) < 1e-9,
    )!;
    const brX0 = scene.atoms.find(
      (a) => a.element === 'Br' && Math.abs(a.frac[0]) < 1e-9,
    )!;

    const axial = measureAngle(brZ0, pb, brZ1);
    expect(axial.degenerate).toBe(false);
    expectClose(axial.angleDeg, 180, 1e-6);

    const cis = measureAngle(brZ0, pb, brX0);
    expect(cis.degenerate).toBe(false);
    expectClose(cis.angleDeg, 90, 1e-6);

    // Hexagonal basal plane: angle between +a and +b is 120 deg; between +a and +(a+b) is 60 deg
    const hexLattice = latticeFromParameters(3.0, 3.0, 5.0, 90, 90, 120);
    const hexScene = buildRenderScene(makeState(hexLattice, [['Mg', [0, 0, 0]]]), {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
    });
    const o = hexScene.atoms.find((x) => x.instanceKey === '0:0,0,0')!;
    const pA = hexScene.atoms.find((x) => x.instanceKey === '0:1,0,0')!;
    const pB = hexScene.atoms.find((x) => x.instanceKey === '0:0,1,0')!;
    const pAB = hexScene.atoms.find((x) => x.instanceKey === '0:1,1,0')!;

    expectClose(measureAngle(pA, o, pB).angleDeg, 120, 1e-6);
    expectClose(measureAngle(pA, o, pAB).angleDeg, 60, 1e-6);
  });

  it('handles coincident and near-zero degenerate points without returning NaN', () => {
    const p = makeInstance([1.5, -2.0, 3.25], 'p');
    const q = makeInstance([4.0, 1.0, -0.5], 'q');
    const nearP = makeInstance([1.5 + 1e-14, -2.0, 3.25], 'nearP');

    const deg1 = measureAngle(p, p, q);
    expect(deg1.degenerate).toBe(true);
    expect(deg1.angleDeg).toBe(0);
    expect(Number.isNaN(deg1.angleDeg)).toBe(false);

    const deg2 = measureAngle(q, p, p);
    expect(deg2.degenerate).toBe(true);
    expect(deg2.angleDeg).toBe(0);
    expect(Number.isNaN(deg2.angleDeg)).toBe(false);

    const deg3 = measureAngle(p, p, p);
    expect(deg3.degenerate).toBe(true);
    expect(deg3.angleDeg).toBe(0);
    expect(Number.isNaN(deg3.angleDeg)).toBe(false);

    const deg4 = measureAngle(nearP, p, q);
    expect(deg4.degenerate).toBe(true);
    expect(deg4.angleDeg).toBe(0);
    expect(Number.isNaN(deg4.angleDeg)).toBe(false);
  });
});

describe('multi-measurement geometry, deduplication, pruning, and label descriptors', () => {
  it('samples analytic constant-radius coplanar 3D angle arcs including asymmetric triclinic cells', () => {
    const v: Vec3 = [1, -2, 0.5];
    const p1: Vec3 = [3.5, -2, 0.5]; // d12 = 2.5 along +x
    const p3: Vec3 = [1, 2.0, 0.5]; // d23 = 4.0 along +y (exact 90 deg)

    const arc = computeAngleArcPoints(p1, v, p3, ANGLE_ARC_SEGMENTS);
    expect(arc.length).toBe(ANGLE_ARC_SEGMENTS + 1);
    const radius = Math.hypot(arc[0]![0] - v[0], arc[0]![1] - v[1], arc[0]![2] - v[2]);
    expect(radius).toBeGreaterThanOrEqual(0.25);
    expect(radius).toBeLessThanOrEqual(2.5 * 0.45 + 1e-12);

    // Endpoints align strictly with unit rays u12 = (+1,0,0) and u23 = (0,+1,0)
    expectVecClose(arc[0]!, [v[0] + radius, v[1], v[2]], 1e-10);
    expectVecClose(arc[arc.length - 1]!, [v[0], v[1] + radius, v[2]], 1e-10);

    for (let i = 0; i < arc.length; i += 1) {
      const pt = arc[i]!;
      const dx = pt[0] - v[0];
      const dy = pt[1] - v[1];
      const dz = pt[2] - v[2];
      // Constant radius from vertex and coplanar in z = v[2]
      expectClose(Math.hypot(dx, dy, dz), radius, 1e-10);
      expectClose(dz, 0, 1e-12);
      // Equal angular steps from 0 to pi/2
      const expectedAngle = (i / ANGLE_ARC_SEGMENTS) * (Math.PI / 2);
      expectClose(Math.atan2(dy, dx), expectedAngle, 1e-10);
    }

    // Asymmetric non-orthogonal triclinic cell (M != M^T) across periodic images
    const triclinic = latticeFromParameters(3.2, 3.7, 4.5, 78, 84, 112);
    const triScene = buildRenderScene(makeState(triclinic, [['Si', [0, 0, 0]]]), {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: true,
    });
    const o = triScene.atoms.find((a) => a.instanceKey === '0:0,0,0')!;
    const aImg = triScene.atoms.find((a) => a.instanceKey === '0:1,0,0')!;
    const cImg = triScene.atoms.find((a) => a.instanceKey === '0:0,0,1')!;
    const triSegments = 12;
    const triArc = computeAngleArcPoints(aImg.cart, o.cart, cImg.cart, triSegments);
    expect(triArc.length).toBe(triSegments + 1);

    // Analytic normal = (aImg - o) x (cImg - o), exact beta = 84 deg
    const u1 = [aImg.cart[0] - o.cart[0], aImg.cart[1] - o.cart[1], aImg.cart[2] - o.cart[2]];
    const u2 = [cImg.cart[0] - o.cart[0], cImg.cart[1] - o.cart[1], cImg.cart[2] - o.cart[2]];
    const nx = u1[1]! * u2[2]! - u1[2]! * u2[1]!;
    const ny = u1[2]! * u2[0]! - u1[0]! * u2[2]!;
    const nz = u1[0]! * u2[1]! - u1[1]! * u2[0]!;
    const nLen = Math.hypot(nx, ny, nz);
    const triRadius = Math.hypot(
      triArc[0]![0] - o.cart[0],
      triArc[0]![1] - o.cart[1],
      triArc[0]![2] - o.cart[2],
    );
    expect(triRadius).toBeGreaterThanOrEqual(0.25);
    expect(triRadius).toBeLessThanOrEqual(3.2 * 0.45 + 1e-12);

    const expectedStepCos = Math.cos(((84 * Math.PI) / 180) / triSegments);
    for (let i = 0; i < triArc.length; i += 1) {
      const pt = triArc[i]!;
      const rx = pt[0] - o.cart[0];
      const ry = pt[1] - o.cart[1];
      const rz = pt[2] - o.cart[2];
      expectClose(Math.hypot(rx, ry, rz), triRadius, 1e-10);
      expectClose((rx * nx + ry * ny + rz * nz) / nLen, 0, 1e-10);
      if (i > 0) {
        const prev = triArc[i - 1]!;
        const px = prev[0] - o.cart[0];
        const py = prev[1] - o.cart[1];
        const pz = prev[2] - o.cart[2];
        const stepCos = (rx * px + ry * py + rz * pz) / (triRadius * triRadius);
        expectClose(stepCos, expectedStepCos, 1e-10);
      }
    }

    // Collinear (0 deg, 180 deg) and coincident degenerate points return empty arc without NaN
    expect(computeAngleArcPoints([2, 0, 0], [0, 0, 0], [-3, 0, 0])).toEqual([]);
    expect(computeAngleArcPoints([2, 0, 0], [0, 0, 0], [4, 0, 0])).toEqual([]);
    expect(computeAngleArcPoints([0, 0, 0], [0, 0, 0], [2, 0, 0])).toEqual([]);
  });

  it('canonicalizes undirected distance and angle keys while distinguishing angle vertices', () => {
    expect(buildMeasurementCanonicalKey('distance', ['0:0,0,0', '1:0,0,0'])).toBe(
      buildMeasurementCanonicalKey('distance', ['1:0,0,0', '0:0,0,0']),
    );
    expect(buildMeasurementCanonicalKey('angle', ['0:0,0,0', '1:0,0,0', '2:0,0,0'])).toBe(
      buildMeasurementCanonicalKey('angle', ['2:0,0,0', '1:0,0,0', '0:0,0,0']),
    );
    expect(buildMeasurementCanonicalKey('angle', ['0:0,0,0', '1:0,0,0', '2:0,0,0'])).not.toBe(
      buildMeasurementCanonicalKey('angle', ['1:0,0,0', '0:0,0,0', '2:0,0,0']),
    );
  });

  it('prunes only invalid records, resolves multi-measurements, deduplicates highlights, and emits Q2-compliant descriptors', () => {
    const atoms: readonly RenderAtomInstance[] = [
      makeInstance([0, 0, 0], '0:0,0,0'),
      makeInstance([2.5, 0, 0], '1:0,0,0'),
      makeInstance([2.5, 2.5, 0], '2:0,0,0'),
      makeInstance([0, 0, 3.0], '3:0,0,0'),
    ];
    const records: readonly MeasurementRecord[] = [
      { id: 'm-dist-1', kind: 'distance', instanceKeys: ['0:0,0,0', '1:0,0,0'] },
      { id: 'm-angle-1', kind: 'angle', instanceKeys: ['0:0,0,0', '1:0,0,0', '2:0,0,0'] },
      { id: 'm-stale', kind: 'distance', instanceKeys: ['0:0,0,0', '99:0,0,0'] },
    ];

    const validKeys = new Set(atoms.map((a) => a.instanceKey));
    const pruned = pruneMeasurementsForInstances(records, validKeys);
    expect(pruned.map((r) => r.id)).toEqual(['m-dist-1', 'm-angle-1']);
    // No-op prune preserves reference identity
    expect(pruneMeasurementsForInstances(pruned, validKeys)).toBe(pruned);

    const atomMap = new Map(atoms.map((a) => [a.instanceKey, a]));
    const resolved = resolveMeasurements(pruned, atomMap);
    expect(resolved).toHaveLength(2);
    expect(resolved[0]!.kind).toBe('distance');
    expect(resolved[1]!.kind).toBe('angle');
    if (resolved[0]!.kind === 'distance') {
      expectClose(resolved[0]!.distance.distance, 2.5, 1e-12);
      expect(formatDistanceLabel(resolved[0]!.distance.distance)).toBe('2.500 Å');
    }
    if (resolved[1]!.kind === 'angle') {
      expectClose(resolved[1]!.angle.angleDeg, 90, 1e-6);
      expect(formatAngleLabel(resolved[1]!.angle)).toBe('90.00°');
      expect(resolved[1]!.arcPoints.length).toBe(ANGLE_ARC_SEGMENTS + 1);
    }

    // Highlight deduplication: 0:0,0,0 and 1:0,0,0 are shared across m-dist-1 and m-angle-1, plus pending 3:0,0,0
    const pendingAtoms = [atoms[3]!];
    const highlighted = collectHighlightedMeasurementAtoms(resolved, pendingAtoms);
    expect(highlighted.map((a) => a.instanceKey)).toEqual([
      '0:0,0,0',
      '1:0,0,0',
      '2:0,0,0',
      '3:0,0,0',
    ]);

    // Label descriptors (Q2): point markers ONLY for pending, angle record emits ONLY angle badge (no leg distances)
    const descriptors = buildMeasurementLabelDescriptors(resolved, pendingAtoms);
    const pointBadges = descriptors.filter((d) => d.kind === 'point');
    const distBadges = descriptors.filter((d) => d.kind === 'distance');
    const angleBadges = descriptors.filter((d) => d.kind === 'angle');

    expect(pointBadges).toHaveLength(1);
    expect(pointBadges[0]!.text).toBe('1');
    expect(pointBadges[0]!.measurementId).toBeUndefined();

    expect(distBadges).toHaveLength(1);
    expect(distBadges[0]!.measurementId).toBe('m-dist-1');
    expect(distBadges[0]!.text).toBe('2.500 Å');

    expect(angleBadges).toHaveLength(1);
    expect(angleBadges[0]!.measurementId).toBe('m-angle-1');
    expect(angleBadges[0]!.text).toBe('90.00°');
  });
});

