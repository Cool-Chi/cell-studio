/**
 * Built-in demonstration crystal structures in VASP 5 POSCAR format.
 *
 * Loaded via `parsePoscar` from `../core` so sample structures exercise the exact
 * same parsing pipeline as user-imported files.
 */
import { parsePoscar, type StructureState } from '../core';
import type { SampleStructure } from './types';

export const DEFAULT_SAMPLE_ID = 'cspbbr3';

const CSPBBR3_POSCAR = `Cubic CsPbBr3 Perovskite (Pm-3m)
1.0
  5.8700000000000000  0.0000000000000000  0.0000000000000000
  0.0000000000000000  5.8700000000000000  0.0000000000000000
  0.0000000000000000  0.0000000000000000  5.8700000000000000
Cs Pb Br
1 1 3
Direct
  0.0000000000000000  0.0000000000000000  0.0000000000000000
  0.5000000000000000  0.5000000000000000  0.5000000000000000
  0.5000000000000000  0.5000000000000000  0.0000000000000000
  0.5000000000000000  0.0000000000000000  0.5000000000000000
  0.0000000000000000  0.5000000000000000  0.5000000000000000
`;

const MG_HCP_POSCAR = `Hexagonal HCP Mg (gamma = 120 deg)
1.0
  3.0000000000000000  0.0000000000000000  0.0000000000000000
 -1.5000000000000000  2.5980762113533160  0.0000000000000000
  0.0000000000000000  0.0000000000000000  5.0000000000000000
Mg
2
Direct
  0.3333333333333333  0.6666666666666667  0.2500000000000000
  0.6666666666666667  0.3333333333333333  0.7500000000000000
`;

const CATIO3_TRICLINIC_POSCAR = `Triclinic Distorted CaTiO3 Perovskite
1.0
  3.8600000000000000  0.1200000000000000  0.0800000000000000
  0.2400000000000000  3.9100000000000000 -0.1400000000000000
  0.1800000000000000 -0.1600000000000000  3.9800000000000000
Ca Ti O
1 1 3
Direct
  0.0150000000000000  0.0100000000000000  0.0200000000000000
  0.5100000000000000  0.4900000000000000  0.5150000000000000
  0.4850000000000000  0.5200000000000000  0.0200000000000000
  0.5200000000000000  0.0150000000000000  0.4850000000000000
  0.0150000000000000  0.4800000000000000  0.5100000000000000
`;

export const SAMPLE_STRUCTURES: readonly SampleStructure[] = Object.freeze([
  Object.freeze({
    id: 'cspbbr3',
    name: 'CsPbBr3 (Cubic Perovskite)',
    formula: 'CsPbBr3',
    description: 'Cubic halide perovskite (Pm-3m) with corner Cs and octahedral PbBr6 framework.',
    poscar: CSPBBR3_POSCAR,
  }),
  Object.freeze({
    id: 'mg-hcp',
    name: 'Mg (Hexagonal HCP)',
    formula: 'Mg2',
    description: 'Hexagonal close-packed Mg (gamma = 120 deg) for non-orthogonal cell & reciprocal axis views.',
    poscar: MG_HCP_POSCAR,
  }),
  Object.freeze({
    id: 'catio3-triclinic',
    name: 'CaTiO3 (Triclinic Distorted)',
    formula: 'CaTiO3',
    description: 'Triclinic distorted perovskite for testing cross-PBC bonding and non-orthogonal measurements.',
    poscar: CATIO3_TRICLINIC_POSCAR,
  }),
]);

/**
 * Look up a built-in sample definition by id, falling back to the default `CsPbBr3` sample.
 */
export function getSampleById(id: string): SampleStructure {
  return SAMPLE_STRUCTURES.find((s) => s.id === id) ?? SAMPLE_STRUCTURES[0]!;
}

/**
 * Parse and return a built-in sample `StructureState` (defaults to cubic `CsPbBr3`).
 */
export function loadSampleStructure(id: string = DEFAULT_SAMPLE_ID): StructureState {
  const sample = getSampleById(id);
  return parsePoscar(sample.poscar);
}
