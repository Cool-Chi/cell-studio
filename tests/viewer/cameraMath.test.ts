import { describe, expect, it } from 'vitest';
import {
  dot3,
  latticeFromParameters,
  norm3,
  parsePoscar,
  sub3,
  type Mat3,
  type Vec3,
} from '../../src/core';
import {
  computeAxisCameraPose,
  loadSampleStructure,
  orthoHalfHeightFromPerspective,
  perspectiveDistanceFromOrtho,
  type AxisPreset,
} from '../../src/viewer';
import { expectClose, expectVecClose, loadFixture } from '../core/helpers';

const ALL_PRESETS: readonly AxisPreset[] = [
  '+a',
  '-a',
  '+b',
  '-b',
  '+c',
  '-c',
  '+a*',
  '-a*',
  '+b*',
  '-b*',
  '+c*',
  '-c*',
];

function unitViewDir(position: Vec3, target: Vec3): Vec3 {
  const d = sub3(position, target);
  const n = norm3(d);
  return [d[0] / n, d[1] / n, d[2] / n];
}

describe('orthoHalfHeightFromPerspective & perspectiveDistanceFromOrtho', () => {
  it('are exact mathematical inverses across distances and FOVs', () => {
    const fovs = [20, 35, 45, 60, 75, 90];
    const distances = [1.5, 10, 24.75, 100];

    for (const fov of fovs) {
      for (const dist of distances) {
        const halfH = orthoHalfHeightFromPerspective(dist, fov);
        expect(halfH).toBeGreaterThan(0);
        const recoveredDist = perspectiveDistanceFromOrtho(halfH, fov);
        expectClose(recoveredDist, dist, 1e-12);
      }
    }

    // At fov = 90 deg, tan(45 deg) = 1 -> halfHeight === distance
    expectClose(orthoHalfHeightFromPerspective(12.5, 90), 12.5, 1e-12);
    expectClose(perspectiveDistanceFromOrtho(12.5, 90), 12.5, 1e-12);
  });
});

describe('computeAxisCameraPose', () => {
  const hexLattice = latticeFromParameters(3.0, 3.0, 5.0, 90, 90, 120);
  const triclinicLattice = loadSampleStructure('catio3-triclinic').lattice;
  const cubicLattice: Mat3 = [
    [5, 0, 0],
    [0, 5, 0],
    [0, 0, 5],
  ];
  const leftHandedLattice = parsePoscar(loadFixture('left_handed.vasp')).lattice;

  it('aligns +a*/+b*/+c* strictly orthogonal to corresponding crystal planes on hexagonal and triclinic lattices', () => {
    const center: Vec3 = [1.2, -0.5, 2.3];
    const distance = 15;

    for (const lattice of [hexLattice, triclinicLattice, leftHandedLattice]) {
      const [a1, a2, a3] = lattice;

      const poseAStar = computeAxisCameraPose(lattice, center, '+a*', distance);
      const dirAStar = unitViewDir(poseAStar.position, poseAStar.target);
      expect(Math.abs(dot3(dirAStar, a2))).toBeLessThan(1e-10);
      expect(Math.abs(dot3(dirAStar, a3))).toBeLessThan(1e-10);
      expect(dot3(dirAStar, a1)).toBeGreaterThan(0);

      const poseBStar = computeAxisCameraPose(lattice, center, '+b*', distance);
      const dirBStar = unitViewDir(poseBStar.position, poseBStar.target);
      expect(Math.abs(dot3(dirBStar, a3))).toBeLessThan(1e-10);
      expect(Math.abs(dot3(dirBStar, a1))).toBeLessThan(1e-10);
      expect(dot3(dirBStar, a2)).toBeGreaterThan(0);

      const poseCStar = computeAxisCameraPose(lattice, center, '+c*', distance);
      const dirCStar = unitViewDir(poseCStar.position, poseCStar.target);
      expect(Math.abs(dot3(dirCStar, a1))).toBeLessThan(1e-10);
      expect(Math.abs(dot3(dirCStar, a2))).toBeLessThan(1e-10);
      expect(dot3(dirCStar, a3)).toBeGreaterThan(0);
    }
  });

  it('maintains exact distance, target, opposite sign symmetry, and non-collinear up vector for all 12 presets', () => {
    const center: Vec3 = [2.5, 2.5, 2.5];
    const distance = 20;

    for (const lattice of [cubicLattice, hexLattice, triclinicLattice, leftHandedLattice]) {
      for (const preset of ALL_PRESETS) {
        const pose = computeAxisCameraPose(lattice, center, preset, distance);
        expectVecClose(pose.target, center, 1e-12);
        expectClose(norm3(sub3(pose.position, pose.target)), distance, 1e-10);
        expectClose(norm3(pose.up), 1, 1e-12);

        const viewDir = unitViewDir(pose.position, pose.target);
        // Never collinear with up
        expect(Math.abs(dot3(viewDir, pose.up))).toBeLessThanOrEqual(0.99);
      }

      // Verify +preset and -preset are exact opposites
      const pairs: readonly [AxisPreset, AxisPreset][] = [
        ['+a', '-a'],
        ['+b', '-b'],
        ['+c', '-c'],
        ['+a*', '-a*'],
        ['+b*', '-b*'],
        ['+c*', '-c*'],
      ];
      for (const [pos, neg] of pairs) {
        const p1 = computeAxisCameraPose(lattice, center, pos, distance);
        const p2 = computeAxisCameraPose(lattice, center, neg, distance);
        const d1 = unitViewDir(p1.position, p1.target);
        const d2 = unitViewDir(p2.position, p2.target);
        expectVecClose(d1, [-d2[0], -d2[1], -d2[2]], 1e-12);
      }
    }
  });

  it('switches up to (0,0,1) when viewing directly along ±y (+b/-b in cubic cell)', () => {
    const center: Vec3 = [0, 0, 0];
    const plusB = computeAxisCameraPose(cubicLattice, center, '+b', 10);
    const minusB = computeAxisCameraPose(cubicLattice, center, '-b', 10);
    const plusA = computeAxisCameraPose(cubicLattice, center, '+a', 10);

    expectVecClose(plusB.up, [0, 0, 1], 1e-12);
    expectVecClose(minusB.up, [0, 0, 1], 1e-12);
    expectVecClose(plusA.up, [0, 1, 0], 1e-12);
  });
});
