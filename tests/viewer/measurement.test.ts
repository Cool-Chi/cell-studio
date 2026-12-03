import { describe, expect, it } from 'vitest';
import { latticeFromParameters, type Vec3 } from '../../src/core';
import {
  DEFAULT_VIEWER_SETTINGS,
  buildRenderScene,
  loadSampleStructure,
  measureAngle,
  measureDistance,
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
