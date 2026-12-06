import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  makeSupercell,
  parsePoscar,
  setAtomPosition,
  substituteAtoms,
  type Mat3,
} from '../../src/core';
import { parseCif, parseXyz } from '../../src/io';
import {
  CORDERO_COVALENT_RADII,
  DEFAULT_MIN_BOND_LENGTH,
  DEFAULT_VIEWER_SETTINGS,
  MOLECULAR_BFS_ELEMENTS,
  PAULING_ELECTRONEGATIVITY,
  SHANNON_ANION_RADII_CN6,
  SHANNON_CATION_RADII_CN12,
  SHANNON_CATION_RADII_CN6,
  buildRenderScene,
  computeLatticeShellInfo,
  createDefaultBondSpecForPair,
  detectBondSpecs,
  findAllPeriodicNeighbors,
  getElementChemicalCategory,
  getMaxCovalentCoordination,
  getSuggestedMaxLengthFromBondSpecs,
  isPureMolecularBfsPair,
  loadSampleStructure,
  orderBondPairElements,
} from '../../src/viewer';
import { loadFixture, makeState } from '../core/helpers';

function loadIoFixture(name: string): string {
  return readFileSync(new URL(`../io/fixtures/${name}`, import.meta.url), 'utf-8');
}

describe('bondChemistry constants and helpers', () => {
  it('provides Cordero covalent radii for all 118 elements and key Pauling/Shannon tables', () => {
    expect(Object.keys(CORDERO_COVALENT_RADII)).toHaveLength(118);
    expect(CORDERO_COVALENT_RADII.Pb).toBeCloseTo(1.46, 2);
    expect(CORDERO_COVALENT_RADII.Sn).toBeCloseTo(1.39, 2);
    expect(CORDERO_COVALENT_RADII.Br).toBeCloseTo(1.2, 2);
    expect(CORDERO_COVALENT_RADII.H).toBeCloseTo(0.31, 2);

    expect(PAULING_ELECTRONEGATIVITY.Cs).toBeLessThan(PAULING_ELECTRONEGATIVITY.Pb!);
    expect(PAULING_ELECTRONEGATIVITY.Pb).toBeLessThan(PAULING_ELECTRONEGATIVITY.Br!);
    expect(SHANNON_CATION_RADII_CN6.Pb).toBeGreaterThan(1.0);
    expect(SHANNON_CATION_RADII_CN12.Cs).toBeGreaterThan(1.7);
    expect(SHANNON_ANION_RADII_CN6.Br).toBeCloseTo(1.96, 2);
    expect(getMaxCovalentCoordination('H')).toBe(1);
    expect(getMaxCovalentCoordination('Pb')).toBeUndefined();
  });

  it('classifies chemistry categories, orders heteronuclear pairs by electronegativity, and restricts molecular BFS', () => {
    expect(getElementChemicalCategory('Cs')).toBe('alkali');
    expect(getElementChemicalCategory('Sr')).toBe('heavy-alkaline-earth');
    expect(getElementChemicalCategory('Mg')).toBe('light-alkaline-earth');
    expect(getElementChemicalCategory('Pb')).toBe('framework-metal');
    expect(getElementChemicalCategory('Sn')).toBe('framework-metal');
    expect(getElementChemicalCategory('Ge')).toBe('metalloid');
    expect(getElementChemicalCategory('Si')).toBe('metalloid');
    expect(getElementChemicalCategory('C')).toBe('nonmetal-covalent');
    expect(getElementChemicalCategory('Br')).toBe('anion-chalcogen-halogen');
    expect(getElementChemicalCategory('Ar')).toBe('noble-gas');

    expect(orderBondPairElements('Br', 'Pb')).toEqual(['Pb', 'Br']);
    expect(orderBondPairElements('Pb', 'Br')).toEqual(['Pb', 'Br']);
    expect(orderBondPairElements('O', 'Ti')).toEqual(['Ti', 'O']);
    expect(orderBondPairElements('O', 'H')).toEqual(['H', 'O']);

    // Refinement 3: strictly {H, C, N, O, S, P}, excluding metalloids (Ge, Si, Sb)
    expect(Array.from(MOLECULAR_BFS_ELEMENTS).sort()).toEqual(['C', 'H', 'N', 'O', 'P', 'S']);
    expect(isPureMolecularBfsPair('H', 'O')).toBe(true);
    expect(isPureMolecularBfsPair('C', 'N')).toBe(true);
    expect(isPureMolecularBfsPair('Ge', 'Br')).toBe(false);
    expect(isPureMolecularBfsPair('Si', 'O')).toBe(false);
    expect(isPureMolecularBfsPair('Pb', 'Br')).toBe(false);
  });
});

describe('bondDetection periodic neighbor scanner and 3-tier hybrid engine', () => {
  it('handles skewed/thin lattices with dynamic periodic shell calculation', () => {
    const thinCell: Mat3 = [
      [2.5, 0, 0],
      [0, 2.5, 0],
      [0, 0, 12.0],
    ];
    const shell = computeLatticeShellInfo(thinCell);
    expect(shell.valid).toBe(true);
    expect(shell.planeSpacings[0]).toBeCloseTo(2.5, 6);
    expect(shell.planeSpacings[1]).toBeCloseTo(2.5, 6);
    expect(shell.planeSpacings[2]).toBeCloseTo(12.0, 6);

    const state = makeState(thinCell, [['Cu', [0, 0, 0.5]]]);
    const neighbors = findAllPeriodicNeighbors(state, 5.1);
    // Finds both 1st shell (2.5 A, 4 neighbors) and 2nd/3rd shell neighbors across multiple periodic cells (>1 shell)
    expect(neighbors[0]!.filter((n) => Math.abs(n.distance - 2.5) < 1e-4)).toHaveLength(4);
    expect(neighbors[0]!.some((n) => Math.abs(n.distance - 5.0) < 1e-4)).toBe(true);
  });

  it('detects Pb-Br enabled and Cs-Br disabled in cubic CsPbBr3 with directional elementA -> elementB', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    const specs = detectBondSpecs(cspbbr3);

    const pbBr = specs.find((s) => s.id === 'Br-Pb');
    const csBr = specs.find((s) => s.id === 'Br-Cs');
    expect(pbBr).toBeDefined();
    expect(pbBr!.enabled).toBe(true);
    expect(pbBr!.elementA).toBe('Pb');
    expect(pbBr!.elementB).toBe('Br');
    expect(pbBr!.minLength).toBe(DEFAULT_MIN_BOND_LENGTH);
    expect(pbBr!.maxLength).toBeGreaterThanOrEqual(2.935);
    expect(pbBr!.maxLength).toBeLessThanOrEqual(3.55);

    // Ternary perovskite A-site Cs-Br is retained for optional toggling but disabled by default
    expect(csBr).toBeDefined();
    expect(csBr!.enabled).toBe(false);
    expect(csBr!.elementA).toBe('Cs');
    expect(csBr!.elementB).toBe('Br');

    // Enabled primary framework bonds sort before disabled secondary pairs
    expect(specs[0]!.id).toBe('Br-Pb');
    // Like-sign false bonds suppressed
    expect(specs.find((s) => s.id === 'Br-Br')).toBeUndefined();
    expect(specs.find((s) => s.id === 'Pb-Pb')).toBeUndefined();
    expect(specs.find((s) => s.id === 'Cs-Cs')).toBeUndefined();
  });

  it('keeps Sn-Br and Pb-Br unbroken under axial Jahn-Teller distortion in 2x2x2 Sn-doped CsPbBr3', () => {
    const base = loadSampleStructure('cspbbr3');
    const supercell = makeSupercell(base, [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ]);
    // Substitute one Pb with Sn and axially distort an adjacent Br by +0.28 A (~3.215 A Sn-Br)
    const pbIndices = supercell.atoms
      .map((a, idx) => (a.element === 'Pb' ? idx : -1))
      .filter((idx) => idx >= 0);
    const snIndex = pbIndices[0]!;
    let doped = substituteAtoms(supercell, [snIndex], 'Sn');

    const snAtom = doped.atoms[snIndex]!;
    // Find the Br sitting directly above this Sn along +z (at frac z = sn.z + 0.25)
    const axialBrIndex = doped.atoms.findIndex(
      (a) =>
        a.element === 'Br' &&
        Math.abs(a.frac[0] - snAtom.frac[0]) < 1e-4 &&
        Math.abs(a.frac[1] - snAtom.frac[1]) < 1e-4 &&
        Math.abs(a.frac[2] - (snAtom.frac[2] + 0.25)) < 1e-4,
    );
    expect(axialBrIndex).toBeGreaterThanOrEqual(0);
    const axialBr = doped.atoms[axialBrIndex]!;
    // Shift by +0.024 along c (2 * 5.87 * 0.024 = +0.282 A -> Sn-Br distance ~3.217 A)
    doped = setAtomPosition(
      doped,
      axialBrIndex,
      [axialBr.frac[0], axialBr.frac[1], axialBr.frac[2] + 0.024],
      'Direct',
    );

    const specs = detectBondSpecs(doped);
    const pbBr = specs.find((s) => s.id === 'Br-Pb');
    const snBr = specs.find((s) => s.id === 'Br-Sn');
    const csBr = specs.find((s) => s.id === 'Br-Cs');

    expect(pbBr?.enabled).toBe(true);
    expect(snBr?.enabled).toBe(true);
    expect(snBr?.elementA).toBe('Sn');
    expect(snBr?.elementB).toBe('Br');
    // Stretched Sn-Br (~3.217 A) must stay bonded within the ECoN-adaptive cutoff
    expect(snBr!.maxLength).toBeGreaterThanOrEqual(3.22);
    expect(csBr?.enabled).toBe(false);

    // Build scene with Boundary Mode 2: every Pb and Sn center in primaryAtoms gets 6 Br bonds
    const scene = buildRenderScene(doped, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs: specs,
      completeBoundaryLigands: true,
    });
    const snInst = scene.atoms.find((a) => a.element === 'Sn')!;
    const snBonds = scene.bondHalves.filter((h) => h.fromInstanceKey === snInst.instanceKey);
    expect(snBonds).toHaveLength(6);

    // Refinement 1: no dangling external Pb/Sn pulled from boundary Br
    const externalMetals = scene.atoms.filter(
      (a) => a.isBoundaryCompleted && (a.element === 'Pb' || a.element === 'Sn'),
    );
    expect(externalMetals).toHaveLength(0);
  });

  it('handles SrTiO3 and triclinic CaTiO3 with Tier 3 midpoint upper-bound clamping', () => {
    const srtio3Lattice: Mat3 = [
      [3.905, 0, 0],
      [0, 3.905, 0],
      [0, 0, 3.905],
    ];
    const srtio3 = makeState(srtio3Lattice, [
      ['Sr', [0, 0, 0]],
      ['Ti', [0.5, 0.5, 0.5]],
      ['O', [0.5, 0.5, 0]],
      ['O', [0.5, 0, 0.5]],
      ['O', [0, 0.5, 0.5]],
    ]);
    const srSpecs = detectBondSpecs(srtio3);
    const tiO = srSpecs.find((s) => s.id === 'O-Ti');
    const srO = srSpecs.find((s) => s.id === 'O-Sr');
    expect(tiO?.enabled).toBe(true);
    expect(tiO?.elementA).toBe('Ti');
    expect(tiO?.elementB).toBe('O');
    // Midpoint clamp between d1Max (~1.9525 A) and next shell keeps cutoff tight
    expect(tiO!.maxLength).toBeGreaterThanOrEqual(2.0);
    expect(tiO!.maxLength).toBeLessThanOrEqual(2.89);
    expect(srO?.enabled).toBe(false);
    expect(srSpecs.find((s) => s.id === 'O-O')).toBeUndefined();

    // Also test triclinic CaTiO3 fixture and sample
    const triclinicFixture = parsePoscar(loadFixture('triclinic_perovskite.vasp'));
    const triSpecs = detectBondSpecs(triclinicFixture);
    const triOTi = triSpecs.find((s) => s.id === 'O-Ti');
    expect(triOTi?.enabled).toBe(true);
    expect(triSpecs.find((s) => s.id === 'O-O')).toBeUndefined();

    // Verify Boundary Mode 2 matches every periodic O neighbor of Ti within [minLength, maxLength] on triclinic_perovskite.vasp
    const triTiIndex = triclinicFixture.atoms.findIndex((a) => a.element === 'Ti');
    const expectedTriTiNeighbors = findAllPeriodicNeighbors(
      triclinicFixture,
      triOTi!.maxLength,
      triOTi!.minLength,
    )[triTiIndex]!.filter((n) => n.element === 'O');
    const triSceneMode2 = buildRenderScene(triclinicFixture, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      bondSpecs: triSpecs,
      completeBoundaryLigands: true,
    });
    const triSceneMode1 = buildRenderScene(triclinicFixture, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      bondSpecs: triSpecs,
      completeBoundaryLigands: false,
    });
    const triTiInst = triSceneMode2.atoms.find(
      (a) => a.element === 'Ti' && !a.isBoundaryCompleted,
    )!;
    const triTiMode2Bonds = triSceneMode2.bondHalves.filter(
      (h) => h.fromInstanceKey === triTiInst.instanceKey,
    );
    expect(triTiMode2Bonds).toHaveLength(expectedTriTiNeighbors.length);
    expect(triSceneMode2.bondHalves.length).toBeGreaterThan(triSceneMode1.bondHalves.length);
    expect(
      triSceneMode2.atoms.filter((a) => a.isBoundaryCompleted).every((a) => a.element === 'O'),
    ).toBe(true);

    // On full-scale triclinic CaTiO3 sample, Mode 2 completes all 6 octahedral Ti-O bonds across skewed boundaries
    const triclinicSample = loadSampleStructure('catio3-triclinic');
    const sampleSpecs = detectBondSpecs(triclinicSample);
    expect(sampleSpecs.find((s) => s.id === 'O-Ti')?.enabled).toBe(true);
    expect(sampleSpecs.find((s) => s.id === 'Ca-O')?.enabled).toBe(false);
    const sampleSceneMode1 = buildRenderScene(triclinicSample, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      bondSpecs: sampleSpecs,
      completeBoundaryLigands: false,
    });
    const sampleSceneMode2 = buildRenderScene(triclinicSample, {
      ...DEFAULT_VIEWER_SETTINGS,
      showBoundaryAtoms: false,
      bondSpecs: sampleSpecs,
      completeBoundaryLigands: true,
    });
    const sampleTiInst = sampleSceneMode2.atoms.find(
      (a) => a.element === 'Ti' && !a.isBoundaryCompleted,
    )!;
    const sampleAtomByKeyM1 = new Map(sampleSceneMode1.atoms.map((a) => [a.instanceKey, a]));
    const sampleAtomByKeyM2 = new Map(sampleSceneMode2.atoms.map((a) => [a.instanceKey, a]));
    const sampleTiOBondsM1 = sampleSceneMode1.bondHalves.filter(
      (h) =>
        h.fromInstanceKey === sampleTiInst.instanceKey &&
        sampleAtomByKeyM1.get(h.toInstanceKey)?.element === 'O',
    );
    const sampleTiOBondsM2 = sampleSceneMode2.bondHalves.filter(
      (h) =>
        h.fromInstanceKey === sampleTiInst.instanceKey &&
        sampleAtomByKeyM2.get(h.toInstanceKey)?.element === 'O',
    );
    expect(sampleTiOBondsM1).toHaveLength(3);
    expect(sampleTiOBondsM2).toHaveLength(6);
    const sampleBoundaryO = sampleSceneMode2.atoms.filter(
      (a) => a.isBoundaryCompleted && a.element === 'O',
    );
    expect(sampleBoundaryO).toHaveLength(3);
  });

  it('enables primary A-X bonds for binary ionic salts (NaCl) while suppressing same-sign pairs', () => {
    const a = 5.64;
    const nacl = makeState(
      [
        [a, 0, 0],
        [0, a, 0],
        [0, 0, a],
      ],
      [
        ['Na', [0, 0, 0]],
        ['Na', [0, 0.5, 0.5]],
        ['Na', [0.5, 0, 0.5]],
        ['Na', [0.5, 0.5, 0]],
        ['Cl', [0.5, 0, 0]],
        ['Cl', [0, 0.5, 0]],
        ['Cl', [0, 0, 0.5]],
        ['Cl', [0.5, 0.5, 0.5]],
      ],
    );
    const specs = detectBondSpecs(nacl);
    const naCl = specs.find((s) => s.id === 'Cl-Na');
    expect(naCl?.enabled).toBe(true);
    expect(naCl?.elementA).toBe('Na');
    expect(naCl?.elementB).toBe('Cl');
    expect(naCl!.maxLength).toBeGreaterThanOrEqual(2.82);
    expect(specs.find((s) => s.id === 'Na-Na')).toBeUndefined();
    expect(specs.find((s) => s.id === 'Cl-Cl')).toBeUndefined();
  });

  it('detects metallic Mg-Mg bonds in HCP Mg without growing external 1-hop shells in Mode 2', () => {
    const mgHcp = parsePoscar(loadFixture('hexagonal_hcp.vasp'));
    const specs = detectBondSpecs(mgHcp);
    expect(specs).toHaveLength(1);
    expect(specs[0]!.id).toBe('Mg-Mg');
    expect(specs[0]!.enabled).toBe(true);
    expect(specs[0]!.maxLength).toBeGreaterThanOrEqual(3.21);

    const scene = buildRenderScene(mgHcp, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs: specs,
      completeBoundaryLigands: true,
    });
    expect(scene.bondHalves.length).toBeGreaterThan(0);
    // Refinement 1: homonuclear metallic bonds never grow external 1-hop atoms
    expect(scene.atoms.filter((a) => a.isBoundaryCompleted)).toHaveLength(0);
  });

  it('handles H2O, hydrides (Si-H, H-Br), H CN=1 pruning, and strict molecular BFS vs metalloid 1-hop', () => {
    const h2o = parseXyz(loadIoFixture('h2o_molecule.xyz'), { vacuumPadding: 4.0 }).structure;
    const h2oSpecs = detectBondSpecs(h2o);
    const hO = h2oSpecs.find((s) => s.id === 'H-O');
    expect(hO?.enabled).toBe(true);
    expect(hO?.elementA).toBe('H');
    expect(hO?.elementB).toBe('O');
    // H-H (~1.51 A) is suppressed when H is valence-saturated by O
    expect(h2oSpecs.find((s) => s.id === 'H-H')).toBeUndefined();

    // Refinement 4: Si-H (~1.48 A) and H-Br (~1.41 A) exceed 1.35 A and must stay bonded
    const hydrideCell: Mat3 = [
      [8, 0, 0],
      [0, 8, 0],
      [0, 0, 8],
    ];
    const silane = makeState(hydrideCell, [
      ['Si', [0.5, 0.5, 0.5]],
      ['H', [0.5 + 1.48 / 8, 0.5, 0.5]],
      ['H', [0.5 - 1.48 / 8, 0.5, 0.5]],
    ]);
    const siHSpec = detectBondSpecs(silane).find((s) => s.id === 'H-Si');
    expect(siHSpec?.enabled).toBe(true);
    expect(siHSpec!.maxLength).toBeGreaterThanOrEqual(1.48);

    const hbr = makeState(hydrideCell, [
      ['Br', [0.5, 0.5, 0.5]],
      ['H', [0.5 + 1.41 / 8, 0.5, 0.5]],
    ]);
    const hBrSpec = detectBondSpecs(hbr).find((s) => s.id === 'Br-H');
    expect(hBrSpec?.enabled).toBe(true);
    expect(hBrSpec!.maxLength).toBeGreaterThanOrEqual(1.41);

    // Refinement 4: sceneBuilder enforces H maxCN = 1 even if H sits near two O atoms
    const bridgedH = makeState(hydrideCell, [
      ['O', [0.4, 0.5, 0.5]],
      ['H', [0.52, 0.5, 0.5]], // 0.96 A from O0, 1.04 A from O2
      ['O', [0.65, 0.5, 0.5]],
    ]);
    const bridgedScene = buildRenderScene(bridgedH, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs: [
        {
          id: 'H-O',
          elementA: 'H',
          elementB: 'O',
          minLength: 0.4,
          maxLength: 1.3,
          enabled: true,
          style: 'solid',
        },
      ],
    });
    const hInst = bridgedScene.atoms.find((a) => a.element === 'H')!;
    const hBonds = bridgedScene.bondHalves.filter((h) => h.fromInstanceKey === hInst.instanceKey);
    expect(hBonds).toHaveLength(1);
    expect(hBonds[0]!.bondLength).toBeCloseTo(0.96, 4);

    // Refinement 3: Ge-Br metalloid framework uses unidirectional 1-hop (never molecular BFS crawling)
    const csGeBr3 = substituteAtoms(loadSampleStructure('cspbbr3'), [1], 'Ge');
    const geSpecs = detectBondSpecs(csGeBr3);
    const geScene = buildRenderScene(csGeBr3, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs: geSpecs,
      completeBoundaryLigands: true,
    });
    // No external Ge atoms pulled by Br via molecular BFS
    expect(
      geScene.atoms.filter((a) => a.isBoundaryCompleted && a.element === 'Ge'),
    ).toHaveLength(0);
  });

  it('filters disordered and duplicate overlapping sites via DEFAULT_MIN_BOND_LENGTH = 0.40 A', () => {
    const disorderedCif = parseCif(loadIoFixture('disordered_and_dup.cif')).structure;
    const cifSpecs = detectBondSpecs(disorderedCif);
    expect(cifSpecs.find((s) => s.id === 'Br-Pb')?.enabled).toBe(true);
    expect(cifSpecs.find((s) => s.id === 'Br-Br')).toBeUndefined();

    // Direct synthetic structure containing overlapping Sn/Pb (0.05 A) and Br/Br (0.10 A) sites
    const overlapping = makeState(
      [
        [5.8, 0, 0],
        [0, 5.8, 0],
        [0, 0, 5.8],
      ],
      [
        ['Cs', [0.0, 0.0, 0.0]],
        ['Pb', [0.5, 0.5, 0.5]],
        ['Sn', [0.5 + 0.05 / 5.8, 0.5, 0.5]],
        ['Br', [0.5, 0.5, 0.0]],
        ['Br', [0.5 + 0.1 / 5.8, 0.5, 0.0]],
        ['Br', [0.5, 0.0, 0.5]],
        ['Br', [0.0, 0.5, 0.5]],
      ],
    );
    const specs = detectBondSpecs(overlapping);
    expect(specs.find((s) => s.id === 'Br-Pb')?.enabled).toBe(true);
    expect(specs.find((s) => s.id === 'Br-Sn')?.enabled).toBe(true);
    // Overlapping Sn/Pb (0.05 A < 0.40 A) and Br/Br (0.10 A < 0.40 A) must not create false rules
    expect(specs.find((s) => s.id === 'Pb-Sn')).toBeUndefined();
    expect(specs.find((s) => s.id === 'Br-Br')).toBeUndefined();

    const scene = buildRenderScene(overlapping, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs: specs,
    });
    expect(scene.bondHalves.length).toBeGreaterThan(0);
    expect(scene.bondHalves.every((h) => h.bondLength >= DEFAULT_MIN_BOND_LENGTH)).toBe(true);
  });

  it('creates default specs for arbitrary pairs and resolves suggested maxLength for polyhedra', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    const specs = detectBondSpecs(cspbbr3);

    const pbBrSuggested = getSuggestedMaxLengthFromBondSpecs(specs, 'Pb', 'Br');
    expect(pbBrSuggested).toBe(specs.find((s) => s.id === 'Br-Pb')!.maxLength);
    expect(getSuggestedMaxLengthFromBondSpecs(specs, 'Ti', 'O')).toBeUndefined();

    const customCsBr = createDefaultBondSpecForPair(cspbbr3, 'Br', 'Cs');
    expect(customCsBr.id).toBe('Br-Cs');
    expect(customCsBr.elementA).toBe('Cs');
    expect(customCsBr.elementB).toBe('Br');
    expect(customCsBr.minLength).toBe(DEFAULT_MIN_BOND_LENGTH);
    expect(customCsBr.maxLength).toBeGreaterThanOrEqual(4.0);
    expect(customCsBr.style).toBe('solid');
  });

  it('orders heavy metal tellurides (PbTe, AuTe2, PtTe2) with metal as elementA and Te as elementB', () => {
    expect(orderBondPairElements('Pb', 'Te')).toEqual(['Pb', 'Te']);
    expect(orderBondPairElements('Te', 'Pb')).toEqual(['Pb', 'Te']);
    expect(orderBondPairElements('Au', 'Te')).toEqual(['Au', 'Te']);
    expect(orderBondPairElements('Te', 'Au')).toEqual(['Au', 'Te']);
    expect(orderBondPairElements('Pt', 'Te')).toEqual(['Pt', 'Te']);
    expect(orderBondPairElements('Te', 'Pt')).toEqual(['Pt', 'Te']);

    // Rock-salt PbTe (a = 6.46 A, d(Pb-Te) = 3.23 A): Boundary Mode 2 completes Te around Pb, never pulling external Pb
    const pbTe = makeState(
      [
        [6.46, 0, 0],
        [0, 6.46, 0],
        [0, 0, 6.46],
      ],
      [
        ['Pb', [0, 0, 0]],
        ['Pb', [0.5, 0.5, 0]],
        ['Pb', [0.5, 0, 0.5]],
        ['Pb', [0, 0.5, 0.5]],
        ['Te', [0.5, 0, 0]],
        ['Te', [0, 0.5, 0]],
        ['Te', [0, 0, 0.5]],
        ['Te', [0.5, 0.5, 0.5]],
      ],
    );
    const specs = detectBondSpecs(pbTe);
    const pbTeSpec = specs.find((s) => s.id === 'Pb-Te');
    expect(pbTeSpec).toBeDefined();
    expect(pbTeSpec?.elementA).toBe('Pb');
    expect(pbTeSpec?.elementB).toBe('Te');
    expect(pbTeSpec?.enabled).toBe(true);

    const scene = buildRenderScene(pbTe, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs: specs,
      completeBoundaryLigands: true,
    });
    const externalAtoms = scene.atoms.filter((a) => a.isBoundaryCompleted);
    expect(externalAtoms.length).toBeGreaterThan(0);
    expect(externalAtoms.every((a) => a.element === 'Te')).toBe(true);
  });

  it('handles hybrid organic-inorganic perovskite (C, N, H, Pb, I) without false Pb-H bonds and enforces H CN <= 1', () => {
    const a = 6.3;
    const f = (x: number, y: number, z: number): [number, number, number] => [x / a, y / a, z / a];
    // Cubic PbI3 framework with an organic CH3NH3+ cation inside the cage.
    // One N-H hydrogen is placed intentionally compressed at (1.20, 1.20, 1.20) A -> 2.08 A from Pb (within 2.12 A H-Pb sum).
    const mapi = makeState(
      [
        [a, 0, 0],
        [0, a, 0],
        [0, 0, a],
      ],
      [
        ['Pb', [0, 0, 0]],
        ['I', [0.5, 0, 0]],
        ['I', [0, 0.5, 0]],
        ['I', [0, 0, 0.5]],
        ['N', f(1.9, 1.9, 1.9)],
        ['C', f(3.38, 2.05, 2.05)],
        ['H', f(1.2, 1.2, 1.2)],
        ['H', f(1.9, 2.93, 1.9)],
        ['H', f(1.9, 1.9, 2.93)],
        ['H', f(4.47, 2.05, 2.05)],
        ['H', f(3.38, 3.14, 2.05)],
        ['H', f(3.38, 2.05, 3.14)],
      ],
    );

    const specs = detectBondSpecs(mapi);
    expect(specs.find((s) => s.id === 'I-Pb')?.enabled).toBe(true);
    expect(specs.find((s) => s.id === 'C-N')?.enabled).toBe(true);
    expect(specs.find((s) => s.id === 'C-H')?.enabled).toBe(true);
    expect(specs.find((s) => s.id === 'H-N')?.enabled).toBe(true);
    // Compressed H near Pb must not produce or enable a false Pb-H bond rule
    expect(specs.find((s) => s.id === 'H-Pb')).toBeUndefined();

    const scene = buildRenderScene(mapi, {
      ...DEFAULT_VIEWER_SETTINGS,
      bondSpecs: specs,
      completeBoundaryLigands: true,
    });

    const hInstances = scene.atoms.filter((atom) => atom.element === 'H');
    expect(hInstances.length).toBeGreaterThanOrEqual(6);
    for (const h of hInstances) {
      const hBonds = scene.bondHalves.filter((half) => half.fromInstanceKey === h.instanceKey);
      expect(hBonds.length).toBeLessThanOrEqual(1);
    }
    expect(scene.bondHalves.some((half) => half.specId === 'H-Pb')).toBe(false);
    expect(scene.bondHalves.some((half) => half.specId === 'I-Pb')).toBe(true);
    expect(scene.bondHalves.some((half) => half.specId === 'C-N')).toBe(true);
  });

  it('applies explicit homonuclear anion covalent caps for peroxide O-O, disulfide S-S, and molecular I-I', () => {
    const box: Mat3 = [
      [8, 0, 0],
      [0, 8, 0],
      [0, 0, 8],
    ];

    // Peroxide O-O: 1.50 A passes (<= 1.65 A), 1.75 A rejected
    const peroxidePass = makeState(box, [
      ['Na', [0.1, 0.1, 0.1]],
      ['O', [0.5, 0.5, 0.5]],
      ['O', [0.5 + 1.5 / 8, 0.5, 0.5]],
    ]);
    const peroxideFail = makeState(box, [
      ['Na', [0.1, 0.1, 0.1]],
      ['O', [0.5, 0.5, 0.5]],
      ['O', [0.5 + 1.75 / 8, 0.5, 0.5]],
    ]);
    const ooPass = detectBondSpecs(peroxidePass).find((s) => s.id === 'O-O');
    expect(ooPass?.enabled).toBe(true);
    expect(ooPass!.maxLength).toBeGreaterThanOrEqual(1.5);
    expect(ooPass!.maxLength).toBeLessThanOrEqual(1.65);
    expect(detectBondSpecs(peroxideFail).find((s) => s.id === 'O-O')).toBeUndefined();

    // Disulfide S-S: 2.10 A passes (<= 2.30 A), 2.50 A rejected
    const disulfidePass = makeState(box, [
      ['Fe', [0.1, 0.1, 0.1]],
      ['S', [0.5, 0.5, 0.5]],
      ['S', [0.5 + 2.1 / 8, 0.5, 0.5]],
    ]);
    const disulfideFail = makeState(box, [
      ['Fe', [0.1, 0.1, 0.1]],
      ['S', [0.5, 0.5, 0.5]],
      ['S', [0.5 + 2.5 / 8, 0.5, 0.5]],
    ]);
    const ssPass = detectBondSpecs(disulfidePass).find((s) => s.id === 'S-S');
    expect(ssPass?.enabled).toBe(true);
    expect(ssPass!.maxLength).toBeGreaterThanOrEqual(2.1);
    expect(ssPass!.maxLength).toBeLessThanOrEqual(2.3);
    expect(detectBondSpecs(disulfideFail).find((s) => s.id === 'S-S')).toBeUndefined();

    // Molecular I-I: 2.70 A passes (<= 2.90 A), 3.05 A rejected
    const iodinePass = makeState(box, [
      ['Cs', [0.1, 0.1, 0.1]],
      ['I', [0.5, 0.5, 0.5]],
      ['I', [0.5 + 2.7 / 8, 0.5, 0.5]],
    ]);
    const iodineFail = makeState(box, [
      ['Cs', [0.1, 0.1, 0.1]],
      ['I', [0.5, 0.5, 0.5]],
      ['I', [0.5 + 3.05 / 8, 0.5, 0.5]],
    ]);
    const iiPass = detectBondSpecs(iodinePass).find((s) => s.id === 'I-I');
    expect(iiPass?.enabled).toBe(true);
    expect(iiPass!.maxLength).toBeGreaterThanOrEqual(2.7);
    expect(iiPass!.maxLength).toBeLessThanOrEqual(2.9);
    expect(detectBondSpecs(iodineFail).find((s) => s.id === 'I-I')).toBeUndefined();
  });
});
