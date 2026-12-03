import { describe, expect, it } from 'vitest';
import {
  parsePoscar,
  setSelectiveDynamics,
  writePoscar,
  type Mat3,
  type StructureState,
} from '../../src/core';
import {
  buildStandardizedStructure,
  selectEquivalentSites,
  type StandardizedCellData,
  type SymmetryAnalysisResult,
} from '../../src/symmetry';
import { deepFreeze, expectVecClose, makeState } from '../core/helpers';

const CUBIC_5: Mat3 = [
  [5.0, 0, 0],
  [0, 5.0, 0],
  [0, 0, 5.0],
];

function makeMockAnalysis(state: StructureState): SymmetryAnalysisResult {
  const atoms = state.atoms;
  return {
    spaceGroupNumber: 221,
    internationalSymbol: 'Pm-3m',
    hallNumber: 517,
    hallSymbol: '-P 4 2 3',
    crystalSystem: 'Cubic',
    pearsonSymbol: 'cP5',
    symprec: 1e-3,
    operationCount: 48,
    atomOrbitIds: [0, 1, 2, 2, 2],
    orbits: [
      {
        orbitId: 0,
        wyckoffLetter: 'a',
        multiplicity: 1,
        label: '1a',
        siteSymmetry: 'm-3m',
        element: atoms[0]!.element,
        rawLabel: atoms[0]!.rawLabel,
        atomIndices: [0],
        atomIds: [atoms[0]!.id],
        representativeFrac: atoms[0]!.frac,
      },
      {
        orbitId: 1,
        wyckoffLetter: 'b',
        multiplicity: 1,
        label: '1b',
        siteSymmetry: 'm-3m',
        element: atoms[1]!.element,
        rawLabel: atoms[1]!.rawLabel,
        atomIndices: [1],
        atomIds: [atoms[1]!.id],
        representativeFrac: atoms[1]!.frac,
      },
      {
        orbitId: 2,
        wyckoffLetter: 'c',
        multiplicity: 3,
        label: '3c',
        siteSymmetry: '4/mmm',
        element: atoms[2]!.element,
        rawLabel: atoms[2]!.rawLabel,
        atomIndices: [2, 3, 4],
        atomIds: [atoms[2]!.id, atoms[3]!.id, atoms[4]!.id],
        representativeFrac: atoms[2]!.frac,
      },
    ],
  };
}

describe('selectEquivalentSites', () => {
  it('returns all physical atom IDs in the orbit(s) of the seed atoms', () => {
    const state = deepFreeze(
      makeState(CUBIC_5, [
        ['Cs', [0, 0, 0]],
        ['Pb', [0.5, 0.5, 0.5]],
        ['Br', [0.5, 0.5, 0]],
        ['Br', [0.5, 0, 0.5]],
        ['Br', [0, 0.5, 0.5]],
      ]),
    );
    const analysis = makeMockAnalysis(state);

    // Single Br seed expands to all 3 Br sites
    const brEquiv = selectEquivalentSites(state, analysis, new Set([state.atoms[2]!.id]));
    expect(brEquiv).toEqual(new Set([state.atoms[2]!.id, state.atoms[3]!.id, state.atoms[4]!.id]));

    // Seed from Cs + Br returns union of both orbits (1 + 3 = 4)
    const unionEquiv = selectEquivalentSites(
      state,
      analysis,
      new Set([state.atoms[0]!.id, state.atoms[4]!.id]),
    );
    expect(unionEquiv).toEqual(
      new Set([state.atoms[0]!.id, state.atoms[2]!.id, state.atoms[3]!.id, state.atoms[4]!.id]),
    );

    // Unknown or empty seeds safely return empty set
    expect(selectEquivalentSites(state, analysis, new Set())).toEqual(new Set());
    expect(selectEquivalentSites(state, analysis, new Set(['nonexistent']))).toEqual(new Set());
  });
});

describe('buildStandardizedStructure', () => {
  it('creates an immutable standardized StructureState that round-trips cleanly through writePoscar', () => {
    const baseRaw = makeState(
      CUBIC_5,
      [
        ['Cs', [0, 0, 0]],
        ['Pb', [0.5, 0.5, 0.5]],
        ['Br', [0.5, 0.5, 0]],
      ],
      {
        comment: 'CsPbBr3 Test [Primitive]',
        sourceSpeciesOrder: ['Cs', 'Pb', 'Br'],
      },
    );
    const baseWithSD = deepFreeze(
      setSelectiveDynamics(baseRaw, [0], { x: false, y: false, z: false }),
    );

    const std: StandardizedCellData = {
      mode: 'conventional',
      lattice: [
        [5.87, 0, 0],
        [0, 5.87, 0],
        [0, 0, 5.87],
      ],
      atoms: [
        { element: 'Cs', rawLabel: 'Cs', frac: [0, 0, 0] },
        { element: 'Pb', rawLabel: 'Pb', frac: [0.5, 0.5, 0.5] },
        { element: 'Br', rawLabel: 'Br', frac: [0.5, 0.5, 1.0] }, // wraps to 0
        { element: 'Br', rawLabel: 'Br', frac: [0.5, 0, 0.5] },
        { element: 'Br', rawLabel: 'Br', frac: [0, 0.5, 0.5] },
      ],
      spaceGroupNumber: 221,
      internationalSymbol: 'Pm-3m',
    };

    const next = buildStandardizedStructure(baseWithSD, std, 'conventional');

    // Immutability & fresh metadata invariants
    expect(next).not.toBe(baseWithSD);
    expect(next.comment).toBe('CsPbBr3 Test [Conventional]');
    expect(next.hasSelectiveDynamics).toBe(false);
    expect(next.originalCoordMode).toBe('Direct');
    expect(next.sourceSpeciesOrder).toEqual(['Cs', 'Pb', 'Br']);
    expect(next.atoms.map((a) => a.id)).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
    expect(next.atoms.every((a) => a.selectiveDynamics === undefined)).toBe(true);
    expectVecClose(next.atoms[2]!.frac, [0.5, 0.5, 0], 1e-12);

    // Round-trip through M1 writePoscar & parsePoscar
    const exported = writePoscar(next);
    expect(exported.speciesOrder).toEqual(['Cs', 'Pb', 'Br']);
    expect(exported.speciesCounts).toEqual([1, 1, 3]);
    expect(exported.speciesOrderChanged).toBe(false);

    const reparsed = parsePoscar(exported.content);
    expect(reparsed.atoms).toHaveLength(5);
    expect(reparsed.hasSelectiveDynamics).toBe(false);
    expectVecClose(reparsed.lattice[0], [5.87, 0, 0], 1e-10);
  });
});
