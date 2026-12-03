import { describe, expect, it } from 'vitest';
import {
  StructureOperationError,
  fracToCart,
  latticeFromParameters,
  sub3,
  type Mat3,
} from '../../src/core';
import {
  applyEdit,
  batchShiftAtoms,
  checkOverlap,
  computeSelectionCentroid,
  createEditorState,
  estimateSupercellSize,
} from '../../src/editor';
import { expectClose, expectVecClose, makeState } from '../core/helpers';

const CUBIC_10: Mat3 = [
  [10, 0, 0],
  [0, 10, 0],
  [0, 0, 10],
];

describe('editor/helpers — computeSelectionCentroid', () => {
  it('computes symmetric cross-boundary midpoint (0.98 and 0.02 -> 0.00, not 0.50)', () => {
    const state = makeState(CUBIC_10, [
      ['O', [0.98, 0.5, 0.5]],
      ['O', [0.02, 0.5, 0.5]],
    ]);

    const centroid = computeSelectionCentroid(state, [0, 1]);
    expect(centroid).not.toBeNull();
    expectVecClose(centroid!.frac, [0.0, 0.5, 0.5], 1e-12);
    expectVecClose(centroid!.cart, [0.0, 5.0, 5.0], 1e-12);
    expect(Object.is(centroid!.frac[0], -0)).toBe(false);
  });

  it('computes asymmetric cross-boundary midpoint (0.95 and 0.03 -> 0.99) regardless of index order', () => {
    const state = makeState(CUBIC_10, [
      ['Br', [0.95, 0.25, 0.75]],
      ['Br', [0.03, 0.25, 0.75]],
    ]);

    const cForward = computeSelectionCentroid(state, [0, 1]);
    const cReverse = computeSelectionCentroid(state, [1, 0]);
    expect(cForward).not.toBeNull();
    expect(cReverse).not.toBeNull();

    expectVecClose(cForward!.frac, [0.99, 0.25, 0.75], 1e-12);
    expectVecClose(cForward!.cart, [9.9, 2.5, 7.5], 1e-12);

    expectVecClose(cReverse!.frac, [0.99, 0.25, 0.75], 1e-12);
    expectVecClose(cReverse!.cart, [9.9, 2.5, 7.5], 1e-12);
  });

  it('computes accurate cross-boundary centroid in a non-orthogonal triclinic cell', () => {
    const triclinic = latticeFromParameters(5.0, 6.0, 7.0, 80, 85, 115);
    const state = makeState(triclinic, [
      ['O', [0.96, 0.94, 0.5]],
      ['O', [0.02, 0.02, 0.5]],
    ]);

    const centroid = computeSelectionCentroid(state, [0, 1]);
    expect(centroid).not.toBeNull();
    expectVecClose(centroid!.frac, [0.99, 0.98, 0.5], 1e-12);
    expectVecClose(centroid!.cart, fracToCart([0.99, 0.98, 0.5], triclinic), 1e-11);
  });

  it('deduplicates repeated indices, ignores out-of-range/non-integer indices, and returns null if none valid', () => {
    const state = makeState(CUBIC_10, [
      ['Si', [0.1, 0.2, 0.3]],
      ['Si', [0.3, 0.4, 0.5]],
    ]);

    // Duplicate index 0 must NOT bias centroid toward atom 0
    const dupCentroid = computeSelectionCentroid(state, [0, 0, 0, 1, -1, 99, 1.5, NaN]);
    expect(dupCentroid).not.toBeNull();
    expectVecClose(dupCentroid!.frac, [0.2, 0.3, 0.4], 1e-12);

    expect(computeSelectionCentroid(state, [])).toBeNull();
    expect(computeSelectionCentroid(state, [-1, 2, 100, 0.5])).toBeNull();
  });
});

describe('editor/helpers — checkOverlap', () => {
  it('detects overlaps across periodic boundaries in non-orthogonal cells and respects excludeIndices', () => {
    const hexLattice = latticeFromParameters(4.0, 4.0, 6.0, 90, 90, 120);
    const state = makeState(hexLattice, [
      ['Mg', [0.02, 0.02, 0.5]], // index 0
      ['Mg', [0.5, 0.5, 0.5]], // index 1
    ]);

    // Candidate at (0.98, 0.98, 0.5) is 0.04 * |a1 + a2| = 0.04 * 4.0 = 0.16 Å from atom 0 via PBC
    const overlap = checkOverlap(state, [0.98, 0.98, 0.5], 0.8);
    expect(overlap.hasOverlap).toBe(true);
    expect(overlap.nearestIndex).toBe(0);
    expectClose(overlap.minFound, 0.16, 1e-10);

    // Excluding atom 0 checks only against atom 1 (far away)
    const excluded = checkOverlap(state, [0.98, 0.98, 0.5], 0.8, new Set([0]));
    expect(excluded.hasOverlap).toBe(false);
    expect(excluded.nearestIndex).toBe(1);
    expect(excluded.minFound).toBeGreaterThan(1.5);

    // Empty structure returns safe non-overlap default
    const empty = makeState(CUBIC_10, []);
    expect(checkOverlap(empty, [0.5, 0.5, 0.5])).toEqual({
      hasOverlap: false,
      minFound: Infinity,
      nearestIndex: null,
    });
  });
});

describe('editor/helpers — estimateSupercellSize', () => {
  it('validates diagonal and rotated matrices, flags > 2000 as heavy, and rejects invalid matrices', () => {
    const state = makeState(CUBIC_10, [
      ['Cs', [0, 0, 0]],
      ['Pb', [0.5, 0.5, 0.5]],
      ['Br', [0.5, 0.5, 0]],
      ['Br', [0.5, 0, 0.5]],
      ['Br', [0, 0.5, 0.5]],
    ]);

    // 2x2x2 diagonal
    const diag = estimateSupercellSize(state, [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ]);
    expect(diag.isValid).toBe(true);
    expect(diag.determinant).toBe(8);
    expect(diag.resultingAtoms).toBe(40);
    expect(diag.isHeavy).toBe(false);
    expect(diag.newLatticeParams).not.toBeNull();
    expectClose(diag.newLatticeParams!.a, 20, 1e-12);
    expectClose(diag.newLatticeParams!.volume, 8000, 1e-10);

    // Rotated sqrt(2) x sqrt(2) x 1 matrix (det = 2)
    const rotated = estimateSupercellSize(state, [
      [1, 1, 0],
      [-1, 1, 0],
      [0, 0, 1],
    ]);
    expect(rotated.isValid).toBe(true);
    expect(rotated.determinant).toBe(2);
    expect(rotated.resultingAtoms).toBe(10);
    expectClose(rotated.newLatticeParams!.a, 10 * Math.SQRT2, 1e-10);
    expectClose(rotated.newLatticeParams!.gamma, 90, 1e-10);

    // Heavy threshold: 5 * 400 = 2000 (not heavy) vs 5 * 401 = 2005 (heavy)
    const boundary2000 = estimateSupercellSize(state, [
      [20, 0, 0],
      [0, 20, 0],
      [0, 0, 1],
    ]);
    expect(boundary2000.resultingAtoms).toBe(2000);
    expect(boundary2000.isHeavy).toBe(false);

    const heavy = estimateSupercellSize(state, [
      [10, 0, 0],
      [0, 10, 0],
      [0, 0, 5],
    ]);
    expect(heavy.resultingAtoms).toBe(2500);
    expect(heavy.isHeavy).toBe(true);

    // Non-integer matrix
    const nonInt = estimateSupercellSize(state, [
      [1.5, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(nonInt.isValid).toBe(false);
    expect(nonInt.newLatticeParams).toBeNull();

    // Zero determinant
    const singular = estimateSupercellSize(state, [
      [1, 0, 0],
      [1, 0, 0],
      [0, 0, 1],
    ]);
    expect(singular.isValid).toBe(false);
    expect(singular.determinant).toBe(0);
    expect(singular.newLatticeParams).toBeNull();

    // Negative determinant
    const negative = estimateSupercellSize(state, [
      [-1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(negative.isValid).toBe(false);
    expect(negative.determinant).toBe(-1);
    expect(negative.newLatticeParams).toBeNull();
  });
});

describe('editor/helpers — batchShiftAtoms', () => {
  it('shifts selected atoms in Direct and Cartesian modes and deduplicates indices', () => {
    const hexLattice = latticeFromParameters(4.0, 4.0, 5.0, 90, 90, 120);
    const state = makeState(hexLattice, [
      ['Mg', [0.1, 0.2, 0.3]],
      ['Mg', [0.4, 0.5, 0.6]],
      ['Mg', [0.7, 0.8, 0.9]],
    ]);

    // Direct shift on [0, 2, 0] (duplicate index 0 must only shift once)
    const directShifted = batchShiftAtoms(state, [0, 2, 0], [0.05, -0.05, 0.1], 'Direct');
    expectVecClose(directShifted.atoms[0]!.frac, [0.15, 0.15, 0.4], 1e-12);
    expectVecClose(directShifted.atoms[1]!.frac, [0.4, 0.5, 0.6], 1e-12);
    expectVecClose(directShifted.atoms[2]!.frac, [0.75, 0.75, 1.0], 1e-12);

    // Cartesian shift on [1] in non-orthogonal cell
    const deltaCart: readonly [number, number, number] = [0.5, -0.25, 1.0];
    const cartShifted = batchShiftAtoms(state, [1], deltaCart, 'Cartesian');
    const beforeCart = fracToCart(state.atoms[1]!.frac, hexLattice);
    const afterCart = fracToCart(cartShifted.atoms[1]!.frac, hexLattice);
    expectVecClose(sub3(afterCart, beforeCart), deltaCart, 1e-11);
    // Unselected atoms remain untouched
    expectVecClose(cartShifted.atoms[0]!.frac, state.atoms[0]!.frac, 1e-12);
  });

  it('returns original state reference on empty indices or zero delta so history is not polluted', () => {
    const state = makeState(CUBIC_10, [['Si', [0.25, 0.25, 0.25]]]);
    expect(batchShiftAtoms(state, [], [0.1, 0, 0], 'Direct')).toBe(state);
    expect(batchShiftAtoms(state, [0], [0, 0, 0], 'Direct')).toBe(state);
    expect(batchShiftAtoms(state, [0], [0, 0, 0], 'Cartesian')).toBe(state);

    const editor = createEditorState(state);
    const afterZeroShift = applyEdit(editor, 'Zero shift', (s) =>
      batchShiftAtoms(s, [0], [0, 0, 0], 'Direct'),
    );
    expect(afterZeroShift).toBe(editor);
    expect(afterZeroShift.past).toHaveLength(0);
    expect(afterZeroShift.isDirty).toBe(false);
  });

  it('delegates out-of-range index validation to core StructureOperationError', () => {
    const state = makeState(CUBIC_10, [['Si', [0.25, 0.25, 0.25]]]);
    expect(() => batchShiftAtoms(state, [5], [0.1, 0, 0], 'Direct')).toThrow(
      StructureOperationError,
    );
  });
});
