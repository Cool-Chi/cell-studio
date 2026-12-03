import { describe, expect, it } from 'vitest';
import { StructureOperationError } from '../../src/core/errors';
import { cellVolume, findNeighbors, fracToCart } from '../../src/core/math';
import {
  addAtom,
  deleteAtoms,
  makeSupercell,
  setAtomPosition,
  setSelectiveDynamics,
  substituteAtoms,
  wrapCoordinates,
} from '../../src/core/operations';
import { parsePoscar } from '../../src/core/poscarParser';
import { writePoscar } from '../../src/core/poscarWriter';
import type { Mat3, StructureState } from '../../src/core/types';
import { deepFreeze, expectClose, expectVecClose, loadFixture } from './helpers';

function sortedNearestNeighborDistances(state: StructureState, cutoff: number): number[] {
  return state.atoms.map((_, i) => {
    const neighbors = findNeighbors(state, i, cutoff);
    expect(neighbors.length).toBeGreaterThan(0);
    return neighbors[0]!.distance;
  });
}

describe('structure operations — immutability & editing', () => {
  it('never mutates deep-frozen input across all operations', () => {
    const initial = deepFreeze(parsePoscar(loadFixture('vasp5_direct.vasp')));
    const snap = structuredClone(initial);

    const s1 = substituteAtoms(initial, [1], 'Sn');
    const s2 = deleteAtoms(initial, [4]);
    const s3 = addAtom(initial, { element: 'I', frac: [0.25, 0.25, 0.25] });
    const s4 = setAtomPosition(initial, 0, [0.1, 0.2, 0.3], 'Direct');
    const s5 = setSelectiveDynamics(initial, [0, 1], { x: false, y: false, z: true });
    const s6 = wrapCoordinates(initial);
    const s7 = makeSupercell(initial, [
      [2, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);

    expect(initial).toEqual(snap);
    expect(s1.atoms[1]!.element).toBe('Sn');
    expect(s2.atoms).toHaveLength(4);
    expect(s3.atoms).toHaveLength(6);
    expectVecClose(s4.atoms[0]!.frac, [0.1, 0.2, 0.3], 1e-15);
    expect(s5.hasSelectiveDynamics).toBe(true);
    expect(s6.atoms).toHaveLength(5);
    expect(s7.atoms).toHaveLength(10);
  });

  it('substitutes an atom and reports speciesOrderChanged accurately on export', () => {
    const state = parsePoscar(loadFixture('vasp5_direct.vasp')); // Cs(0), Pb(1), Br(2,3,4)

    // Substitute middle Br (index 3) → I: Cs, Pb, Br, I, Br
    const subMid = substituteAtoms(state, [3], 'I');
    const merged = writePoscar(subMid, { mergeSpecies: true });
    expect(merged.speciesOrder).toEqual(['Cs', 'Pb', 'Br', 'I']);
    expect(merged.speciesCounts).toEqual([1, 1, 2, 1]);
    expect(merged.speciesOrderChanged).toBe(true);

    const unmerged = writePoscar(subMid, { mergeSpecies: false });
    expect(unmerged.speciesOrder).toEqual(['Cs', 'Pb', 'Br', 'I', 'Br']);
    expect(unmerged.speciesCounts).toEqual([1, 1, 1, 1, 1]);
    // Still true vs sourceSpeciesOrder ['Cs', 'Pb', 'Br']
    expect(unmerged.speciesOrderChanged).toBe(true);

    // Substitute first atom Cs → Rb (edge case from review adjustment #2)
    const subFirst = substituteAtoms(state, [0], 'Rb');
    const firstExport = writePoscar(subFirst, { mergeSpecies: true });
    expect(firstExport.speciesOrder).toEqual(['Rb', 'Pb', 'Br']);
    expect(firstExport.speciesOrderChanged).toBe(true);
  });

  it('handles addAtom deterministic ids, deleteAtoms, setAtomPosition (Cartesian), setSelectiveDynamics, wrapCoordinates', () => {
    const state = parsePoscar(loadFixture('selective_comments_fortran.vasp'));
    const added = addAtom(state, { element: 'Br', frac: [0.1, 0.2, 0.3] });
    expect(added.atoms[3]!.id).toBe('a4');

    const addedAgain = addAtom(deleteAtoms(added, [0]), {
      element: 'Cl',
      frac: [0.4, 0.4, 0.4],
    });
    expect(addedAgain.atoms[addedAgain.atoms.length - 1]!.id).toBe('a5');

    const moved = setAtomPosition(state, 0, [5.87 * 0.25, 5.87 * 0.5, 5.87 * 0.75], 'Cartesian');
    expectVecClose(moved.atoms[0]!.frac, [0.25, 0.5, 0.75], 1e-12);

    const sdUpdated = setSelectiveDynamics(state, [1], { x: false, y: true, z: false });
    expect(sdUpdated.atoms[1]!.selectiveDynamics).toEqual({ x: false, y: true, z: false });

    const wrapped = wrapCoordinates(state);
    wrapped.atoms.forEach((a) => {
      for (const c of a.frac) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThan(1);
      }
    });
  });

  it('rejects out-of-range indices and unknown elements', () => {
    const state = parsePoscar(loadFixture('vasp5_direct.vasp'));
    expect(() => substituteAtoms(state, [5], 'Sn')).toThrowError(StructureOperationError);
    expect(() => substituteAtoms(state, [0], 'Nitrogen')).toThrowError(StructureOperationError);
    expect(() => deleteAtoms(state, [-1])).toThrowError(StructureOperationError);
    expect(() => addAtom(state, { element: 'Test', frac: [0, 0, 0] })).toThrowError(
      StructureOperationError,
    );
  });
});

describe('makeSupercell', () => {
  const DIAG_2x2x2: Mat3 = [
    [2, 0, 0],
    [0, 2, 0],
    [0, 0, 2],
  ];

  const ROT_SQRT2xSQRT2x2: Mat3 = [
    [1, 1, 0],
    [-1, 1, 0],
    [0, 0, 2],
  ];

  it.each([
    ['vasp5_direct.vasp', DIAG_2x2x2, 8],
    ['vasp5_direct.vasp', ROT_SQRT2xSQRT2x2, 4],
    ['hexagonal_hcp.vasp', DIAG_2x2x2, 8],
    ['hexagonal_hcp.vasp', ROT_SQRT2xSQRT2x2, 4],
  ])(
    'builds supercell for %s with det(P)=%i preserving volume, atom count, unique ids, and nearest-neighbor distances',
    (fixtureName, P, expectedDet) => {
      const base = parsePoscar(loadFixture(fixtureName));
      const sc = makeSupercell(base, P);

      expectClose(cellVolume(sc.lattice), expectedDet * cellVolume(base.lattice), 1e-8);
      expect(sc.atoms).toHaveLength(expectedDet * base.atoms.length);
      expect(new Set(sc.atoms.map((a) => a.id)).size).toBe(sc.atoms.length);

      // Every atom in the supercell must have the same nearest-neighbor distance as its parent
      const baseNN = sortedNearestNeighborDistances(base, 5.0);
      const scNN = sortedNearestNeighborDistances(sc, 5.0);

      for (let i = 0; i < base.atoms.length; i++) {
        for (let k = 0; k < expectedDet; k++) {
          const scIdx = i * expectedDet + k;
          expectClose(scNN[scIdx]!, baseNN[i]!, 1e-6);
        }
      }
    },
  );

  it('preserves Selective dynamics flags and handles out-of-bounds parent coords', () => {
    const base = parsePoscar(loadFixture('selective_comments_fortran.vasp'));
    const sc = makeSupercell(base, [
      [2, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(sc.atoms).toHaveLength(6);
    expect(sc.atoms[0]!.selectiveDynamics).toEqual({ x: false, y: false, z: false });
    expect(sc.atoms[1]!.selectiveDynamics).toEqual({ x: false, y: false, z: false });
    expect(sc.atoms[2]!.selectiveDynamics).toEqual({ x: true, y: true, z: false });
    expect(sc.atoms[4]!.selectiveDynamics).toEqual({ x: true, y: false, z: true });
    // Verify Cartesian image spacing matches a1
    const c0 = fracToCart(sc.atoms[0]!.frac, sc.lattice);
    const c1 = fracToCart(sc.atoms[1]!.frac, sc.lattice);
    expectClose(Math.abs(c1[0] - c0[0]), 5.87, 1e-6);
  });

  it('rejects non-integer or non-positive-determinant P matrices', () => {
    const base = parsePoscar(loadFixture('vasp5_direct.vasp'));
    expect(() =>
      makeSupercell(base, [
        [1.5, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ]),
    ).toThrowError(StructureOperationError);

    expect(() =>
      makeSupercell(base, [
        [0, 1, 0],
        [1, 0, 0],
        [0, 0, 1],
      ]),
    ).toThrowError(StructureOperationError);

    expect(() =>
      makeSupercell(base, [
        [1, 0, 0],
        [1, 0, 0],
        [0, 0, 1],
      ]),
    ).toThrowError(StructureOperationError);
  });
});
