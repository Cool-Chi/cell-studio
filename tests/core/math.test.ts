import { describe, expect, it } from 'vitest';
import { StructureOperationError } from '../../src/core/errors';
import {
  cartToFrac,
  cellVolume,
  det3,
  findNeighbors,
  fracToCart,
  inv3,
  latticeFromParameters,
  latticeParameters,
  micDistance,
  mulMat3,
  norm3,
  sub3,
  vecMat3,
  wrapFrac,
} from '../../src/core/math';
import type { Mat3, Vec3 } from '../../src/core/types';
import { bruteForceMic, expectClose, expectMatClose, expectVecClose, makeState } from './helpers';

const I3: Mat3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

const TRICLINIC: Mat3 = [
  [5.6, 0.1, 0.05],
  [0.3, 5.8, -0.08],
  [0.2, -0.15, 8.1],
];

describe('3x3 matrix algebra', () => {
  it('computes det, inverse and products', () => {
    expect(det3(I3)).toBe(1);
    expectClose(det3([[2, 0, 0], [0, 3, 0], [0, 0, 4]]), 24, 1e-12);
    expectMatClose(mulMat3(TRICLINIC, inv3(TRICLINIC)), I3, 1e-12);
    expectMatClose(mulMat3(inv3(TRICLINIC), TRICLINIC), I3, 1e-12);
  });

  it('throws SINGULAR_MATRIX for singular matrices', () => {
    const singular: Mat3 = [[1, 2, 3], [2, 4, 6], [0, 0, 1]];
    expect(() => inv3(singular)).toThrowError(StructureOperationError);
    try {
      inv3(singular);
    } catch (e) {
      expect((e as StructureOperationError).code).toBe('SINGULAR_MATRIX');
    }
  });

  it('uses the row-vector convention r = f·A', () => {
    const A: Mat3 = [[2, 0, 0], [1, 3, 0], [0, 0, 4]];
    // f = (0, 1, 0) must map to a2 (the second row).
    expectVecClose(fracToCart([0, 1, 0], A), [1, 3, 0], 1e-15);
    const f: Vec3 = [0.12, -0.7, 1.3];
    expectVecClose(cartToFrac(fracToCart(f, TRICLINIC), TRICLINIC), f, 1e-13);
  });

  it('builds lattices from parameters and back', () => {
    const hex = latticeFromParameters(3, 3, 5, 90, 90, 120);
    expectVecClose(hex[1], [-1.5, (3 * Math.sqrt(3)) / 2, 0], 1e-14);
    expectClose(cellVolume(hex), ((Math.sqrt(3) / 2) * 9) * 5, 1e-12);
    const p = latticeParameters(latticeFromParameters(4, 5, 6, 80, 95, 105));
    expectClose(p.a, 4, 1e-12);
    expectClose(p.b, 5, 1e-12);
    expectClose(p.c, 6, 1e-12);
    expectClose(p.alpha, 80, 1e-10);
    expectClose(p.beta, 95, 1e-10);
    expectClose(p.gamma, 105, 1e-10);
  });
});

describe('wrapFrac', () => {
  it('maps into [0, 1) and cleans floating-point edge cases', () => {
    expect(wrapFrac([1 - 1e-13, -0, 1])).toEqual([0, 0, 0]);
    expect(Object.is(wrapFrac([-0, 0, 0])[0], -0)).toBe(false);
    expectVecClose(wrapFrac([-0.25, 2.5, 0.999]), [0.75, 0.5, 0.999], 1e-15);
    expect(wrapFrac([-1e-14, 0.5, 0.5])[0]).toBe(0);
  });
});

describe('micDistance (non-orthogonal minimum image)', () => {
  it('beats the naive df - round(df) estimate on a 60° oblique cell', () => {
    const A = latticeFromParameters(1, 1, 10, 90, 90, 60);
    const f1: Vec3 = [0, 0, 0];
    const f2: Vec3 = [0.4, 0.4, 0];
    const naive = norm3(vecMat3([0.4, 0.4, 0], A));
    expectClose(naive, 0.4 * Math.sqrt(3), 1e-12);
    const res = micDistance(f1, f2, A);
    expectClose(res.distance, Math.sqrt(0.28), 1e-6);
    expect(res.distance).toBeLessThan(naive - 0.1);
  });

  it('returns consistent imageShift (integer) and deltaCart', () => {
    const f1: Vec3 = [0.95, 0.1, 0.9];
    const f2: Vec3 = [0.02, 0.97, 0.05];
    const res = micDistance(f1, f2, TRICLINIC);
    res.imageShift.forEach((n) => expect(Number.isInteger(n)).toBe(true));
    const expected = vecMat3(sub3([f2[0] + res.imageShift[0], f2[1] + res.imageShift[1], f2[2] + res.imageShift[2]], f1), TRICLINIC);
    expectVecClose(res.deltaCart, expected, 1e-12);
    expectClose(norm3(res.deltaCart), res.distance, 1e-12);
    expectClose(res.distance, bruteForceMic(f1, f2, TRICLINIC), 1e-6);
  });

  it('hexagonal hcp (γ = 120°): matches analytic bond lengths across boundaries', () => {
    const a = 3;
    const c = 5;
    const A = latticeFromParameters(a, a, c, 90, 90, 120);
    const p1: Vec3 = [1 / 3, 2 / 3, 0.25];
    const p2: Vec3 = [2 / 3, 1 / 3, 0.75];
    expectClose(micDistance(p1, p2, A).distance, Math.sqrt((a * a) / 3 + (c * c) / 4), 1e-6);
    expectClose(micDistance([0.05, 0, 0], [0.95, 0, 0], A).distance, 0.1 * a, 1e-6);
    // Across the a2 boundary in a 120° cell: (0, 0.05) vs (0.95, 0.95) → Δf = (0.05, 0.1) after wrapping.
    const d = micDistance([0, 0.05, 0], [0.95, 0.95, 0], A).distance;
    expectClose(d, bruteForceMic([0, 0.05, 0], [0.95, 0.95, 0], A), 1e-9);
    expectClose(d, a * Math.sqrt(0.05 ** 2 + 0.1 ** 2 - 0.05 * 0.1), 1e-6);
  });

  it('matches brute force on orthorhombic and triclinic distorted perovskites', () => {
    const ortho = latticeFromParameters(5.5, 5.6, 7.8, 90, 90, 90);
    const pairs: Array<[Vec3, Vec3]> = [
      [[0.02, 0.01, 0.03], [0.98, 0.51, 0.97]],
      [[0.51, 0.49, 0.52], [0.01, 0.97, 0.02]],
      [[0.9, 0.9, 0.9], [0.1, 0.1, 0.1]],
      [[-0.3, 1.4, 0.2], [0.6, -0.2, 2.1]],
    ];
    for (const A of [ortho, TRICLINIC]) {
      for (const [f1, f2] of pairs) {
        expectClose(micDistance(f1, f2, A).distance, bruteForceMic(f1, f2, A), 1e-6);
      }
    }
  });

  it('expands the search beyond 27 images for highly skewed cells', () => {
    const skewed: Mat3 = [[1, 0, 0], [10, 1, 0], [0, 0, 1]];
    const f1: Vec3 = [0, 0, 0];
    const f2: Vec3 = [0, 0.5, 0];
    const res = micDistance(f1, f2, skewed);
    expectClose(res.distance, 0.5, 1e-9);
    expectClose(res.distance, bruteForceMic(f1, f2, skewed, 12), 1e-9);
  });
});

describe('findNeighbors', () => {
  const cubic = latticeFromParameters(3, 3, 3, 90, 90, 90);

  it('finds periodic self-images when the cutoff exceeds half the cell', () => {
    const state = makeState(cubic, [['Po', [0, 0, 0]]]);
    const first = findNeighbors(state, 0, 3.1);
    expect(first).toHaveLength(6);
    first.forEach((n) => {
      expect(n.index).toBe(0);
      expectClose(n.distance, 3, 1e-12);
    });
    expect(new Set(first.map((n) => n.imageShift.join(','))).size).toBe(6);
    const second = findNeighbors(state, 0, 4.3);
    expect(second).toHaveLength(18);
    expectClose(second[17]!.distance, 3 * Math.SQRT2, 1e-12);
  });

  it('returns sorted neighbors with consistent imageShift/deltaCart', () => {
    const state = makeState(TRICLINIC, [
      ['Ca', [0.02, 0.01, 0.03]],
      ['Ti', [0.51, 0.49, 0.52]],
      ['O', [0.48, 0.53, 0.02]],
      ['O', [0.53, 0.02, 0.47]],
      ['O', [0.01, 0.47, 0.51]],
    ]);
    const res = findNeighbors(state, 1, 6);
    for (let i = 1; i < res.length; i++) {
      expect(res[i]!.distance).toBeGreaterThanOrEqual(res[i - 1]!.distance - 1e-12);
    }
    for (const n of res) {
      const nf = state.atoms[n.index]!.frac;
      const shifted: Vec3 = [nf[0] + n.imageShift[0], nf[1] + n.imageShift[1], nf[2] + n.imageShift[2]];
      const expected = fracToCart(sub3(shifted, state.atoms[1]!.frac), TRICLINIC);
      expectVecClose(n.deltaCart, expected, 1e-12);
      expectClose(norm3(n.deltaCart), n.distance, 1e-12);
    }
    // The nearest neighbor must agree with micDistance.
    let nearest = Infinity;
    state.atoms.forEach((atom, j) => {
      if (j !== 1) nearest = Math.min(nearest, micDistance(state.atoms[1]!.frac, atom.frac, TRICLINIC).distance);
    });
    expectClose(res[0]!.distance, nearest, 1e-9);
  });

  it('validates arguments', () => {
    const state = makeState(cubic, [['Po', [0, 0, 0]]]);
    expect(() => findNeighbors(state, 1, 3)).toThrowError(StructureOperationError);
    expect(() => findNeighbors(state, 0, 0)).toThrowError(StructureOperationError);
  });
});
