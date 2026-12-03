import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  makeSupercell,
  setAtomPosition,
  type Mat3,
  type Vec3,
} from '../../src/core';
import {
  MoyoSymmetryEngine,
  buildStandardizedStructure,
  selectEquivalentSites,
} from '../../src/symmetry';
import { loadSampleStructure } from '../../src/viewer';
import { makeState } from '../core/helpers';

const engine = new MoyoSymmetryEngine();

beforeAll(async () => {
  const wasmPath = resolve(
    process.cwd(),
    'node_modules/@spglib/moyo-wasm/moyo_wasm_bg.wasm',
  );
  const wasmBytes = readFileSync(wasmPath);
  await engine.init(wasmBytes);
});

describe('MoyoSymmetryEngine (@spglib/moyo-wasm integration)', () => {
  it('identifies cubic CsPbBr3 as #221 Pm-3m (Cubic) with 3 Wyckoff orbits (1+1+3) and selects all Br equivalents', async () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    expect(engine.isReady()).toBe(true);

    const result = await engine.analyze(cspbbr3, 1e-3);
    expect(result.spaceGroupNumber).toBe(221);
    expect(result.internationalSymbol).toContain('Pm-3m');
    expect(result.crystalSystem).toBe('Cubic');
    expect(result.operationCount).toBe(48);
    expect(result.orbits).toHaveLength(3);

    const sortedMults = result.orbits.map((o) => o.multiplicity).sort((a, b) => a - b);
    expect(sortedMults).toEqual([1, 1, 3]);

    // Selecting 1 Br atom expands to all 3 Br atoms via selectEquivalentSites
    const brAtoms = cspbbr3.atoms.filter((a) => a.element === 'Br');
    expect(brAtoms).toHaveLength(3);
    const equiv = selectEquivalentSites(cspbbr3, result, new Set([brAtoms[0]!.id]));
    expect(equiv).toEqual(new Set(brAtoms.map((a) => a.id)));
  });

  it('drops symmetry at tight symprec (1e-4) under 0.005 Å perturbation and recovers #221 at loose symprec (1e-2)', async () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    // Perturb Pb atom (index 1) along +z by 0.005 Å (cubic a = 5.87 Å -> Δf = 0.005 / 5.87)
    const df = 0.005 / 5.87;
    const perturbed = setAtomPosition(cspbbr3, 1, [0.5, 0.5, 0.5 + df], 'Direct');

    const tight = await engine.analyze(perturbed, 1e-4);
    expect(tight.spaceGroupNumber).toBeLessThan(221);
    expect(tight.crystalSystem).not.toBe('Cubic');

    const loose = await engine.analyze(perturbed, 1e-2);
    expect(loose.spaceGroupNumber).toBe(221);
    expect(loose.crystalSystem).toBe('Cubic');
  });

  it('strictly separates multiple independent Wyckoff orbits sharing the same letter (Pnma 4c + 4c)', async () => {
    // Space group #62 (Pnma) 4c Wyckoff site generator:
    // (x, 1/4, z), (-x+1/2, 3/4, z+1/2), (-x, 3/4, -z), (x+1/2, 1/4, -z+1/2)
    const genPnma4c = (x: number, z: number): Vec3[] => [
      [x, 0.25, z],
      [-x + 0.5, 0.75, z + 0.5],
      [-x, 0.75, -z],
      [x + 0.5, 0.25, -z + 0.5],
    ];

    const orthoLattice: Mat3 = [
      [5.6, 0, 0],
      [0, 7.8, 0],
      [0, 0, 5.4],
    ];

    // Two crystallographically inequivalent O orbits, both occupying Wyckoff 4c!
    const orbit1 = genPnma4c(0.08, 0.17);
    const orbit2 = genPnma4c(0.39, 0.63);
    // Plus 4 Ti on 4a (0,0,0) to lock space group to #62 Pnma cleanly
    const ti4a: Vec3[] = [
      [0, 0, 0],
      [0.5, 0.5, 0.5],
      [0, 0.5, 0],
      [0.5, 0, 0.5],
    ];

    const state = makeState(orthoLattice, [
      ...ti4a.map((f): [string, Vec3] => ['Ti', f]),
      ...orbit1.map((f): [string, Vec3] => ['O', f]),
      ...orbit2.map((f): [string, Vec3] => ['O', f]),
    ]);

    const analysis = await engine.analyze(state, 1e-3);
    expect(analysis.spaceGroupNumber).toBe(62);
    expect(analysis.crystalSystem).toBe('Orthorhombic');

    // Must produce 2 distinct 4c orbits for O (NEVER merged into a single 8c orbit)
    const oxygenOrbits = analysis.orbits.filter((o) => o.element === 'O');
    expect(oxygenOrbits).toHaveLength(2);
    expect(oxygenOrbits[0]!.wyckoffLetter).toBe('c');
    expect(oxygenOrbits[1]!.wyckoffLetter).toBe('c');
    expect(oxygenOrbits[0]!.label).toBe('4c');
    expect(oxygenOrbits[1]!.label).toBe('4c');
    expect(oxygenOrbits[0]!.orbitId).not.toBe(oxygenOrbits[1]!.orbitId);

    // Selecting an atom from the first O 4c orbit must select ONLY its 4 equivalent sites, not all 8 O atoms
    const firstOAtomId = state.atoms[4]!.id;
    const equivFirst = selectEquivalentSites(state, analysis, new Set([firstOAtomId]));
    expect(equivFirst.size).toBe(4);
    expect(equivFirst).toEqual(new Set(oxygenOrbits[0]!.atomIds));
  });

  it('handles out-of-range fractional coordinates, unknown VASP 4 labels (X1/X2), and primitive standardization', async () => {
    // 2x2x2 supercell of CsPbBr3 (40 atoms) should standardize back to 5-atom primitive cell
    const cspbbr3 = loadSampleStructure('cspbbr3');
    const supercell = makeSupercell(cspbbr3, [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ]);
    expect(supercell.atoms).toHaveLength(40);

    const primStd = await engine.standardize(supercell, 'primitive', 1e-3);
    expect(primStd.spaceGroupNumber).toBe(221);
    expect(primStd.atoms).toHaveLength(5);

    const primState = buildStandardizedStructure(supercell, primStd, 'primitive');
    expect(primState.atoms).toHaveLength(5);
    expect(primState.comment).toContain('[Primitive]');

    // Out-of-bounds coordinates + unknown VASP 4 placeholder labels X1, X2
    const lattice: Mat3 = [
      [4.2, 0, 0],
      [0, 4.2, 0],
      [0, 0, 4.2],
    ];
    const vasp4Like = makeState(lattice, [
      ['X1', [2.0, -1.0, 3.0]], // wraps to (0,0,0)
      ['X2', [1.5, -0.5, 0.5]], // wraps to (0.5,0.5,0.5)
    ]);

    const analysis = await engine.analyze(vasp4Like, 1e-3);
    expect(analysis.spaceGroupNumber).toBe(221);
    expect(analysis.orbits).toHaveLength(2);

    const convStd = await engine.standardize(vasp4Like, 'conventional', 1e-3);
    expect(convStd.atoms.map((a) => a.element).sort()).toEqual(['X1', 'X2']);
  });
});
