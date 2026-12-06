import { describe, expect, it } from 'vitest';
import {
  classifyElectronicStageName,
  collectElectronicGroups,
  findProjectNodeById,
  nodeHasElectronicData,
  resolveElectronicBundle,
  scanProjectFiles,
} from '../../src/project';

describe('electronicPairing (cross-directory and flat VASP electronic bundle resolution)', () => {
  it('classifies standard VASP stage folder names while ignoring unrelated material names', () => {
    expect(classifyElectronicStageName('band')).toBe('band');
    expect(classifyElectronicStageName('bands_soc')).toBe('band');
    expect(classifyElectronicStageName('nscf_pbe')).toBe('band');
    expect(classifyElectronicStageName('dos')).toBe('dos');
    expect(classifyElectronicStageName('pdos_hse')).toBe('dos');
    expect(classifyElectronicStageName('scf')).toBe('scf');
    expect(classifyElectronicStageName('static_1')).toBe('scf');
    expect(classifyElectronicStageName('relax')).toBe('relax');
    expect(classifyElectronicStageName('opt_cell')).toBe('relax');

    expect(classifyElectronicStageName('Doped_Sn')).toBeNull();
    expect(classifyElectronicStageName('Vanilla')).toBeNull();
    expect(classifyElectronicStageName('CsPbBr3')).toBeNull();
  });

  it('pairs staged subfolders identically whether clicking parent group, band/, dos/, or scf/', () => {
    const index = scanProjectFiles(
      [
        { path: 'Study/Doped_Sn/relax/CONTCAR', size: 800 },
        { path: 'Study/Doped_Sn/relax/OUTCAR', size: 120_000 },
        { path: 'Study/Doped_Sn/scf/POSCAR', size: 800 },
        { path: 'Study/Doped_Sn/scf/OUTCAR', size: 150_000 },
        { path: 'Study/Doped_Sn/band/POSCAR', size: 800 },
        { path: 'Study/Doped_Sn/band/KPOINTS', size: 420 },
        { path: 'Study/Doped_Sn/band/EIGENVAL', size: 95_000 },
        { path: 'Study/Doped_Sn/band/PROCAR', size: 6_500_000 },
        // Low-density band/DOSCAR should NOT override dedicated dos/DOSCAR
        { path: 'Study/Doped_Sn/band/DOSCAR', size: 40_000 },
        { path: 'Study/Doped_Sn/band/OUTCAR', size: 140_000 },
        { path: 'Study/Doped_Sn/dos/POSCAR', size: 800 },
        { path: 'Study/Doped_Sn/dos/DOSCAR', size: 420_000 },
        { path: 'Study/Doped_Sn/dos/OUTCAR', size: 130_000 },
      ],
      { projectName: 'Study', sourceType: 'zip' },
    );

    const targets = ['Doped_Sn', 'Doped_Sn/band', 'Doped_Sn/dos', 'Doped_Sn/scf'];
    for (const targetId of targets) {
      const bundle = resolveElectronicBundle(index, targetId);
      expect(bundle).not.toBeNull();
      expect(bundle!.groupId).toBe('Doped_Sn');
      expect(bundle!.groupName).toBe('Doped_Sn');
      expect(bundle!.isFlat).toBe(false);
      expect(bundle!.hasBand).toBe(true);
      expect(bundle!.hasDos).toBe(true);

      expect(bundle!.bandNodeId).toBe('Doped_Sn/band');
      expect(bundle!.dosNodeId).toBe('Doped_Sn/dos');
      expect(bundle!.scfNodeId).toBe('Doped_Sn/scf');

      expect(bundle!.eigenval?.entry.relativePath).toBe('Doped_Sn/band/EIGENVAL');
      expect(bundle!.procar?.entry.relativePath).toBe('Doped_Sn/band/PROCAR');
      expect(bundle!.kpoints?.entry.relativePath).toBe('Doped_Sn/band/KPOINTS');
      expect(bundle!.doscar?.entry.relativePath).toBe('Doped_Sn/dos/DOSCAR');
      expect(bundle!.doscar?.isSibling).toBe(true);

      // Fermi reference priority: dos/DOSCAR -> scf/OUTCAR -> relax/OUTCAR -> dos/OUTCAR -> band/DOSCAR -> band/OUTCAR
      expect(bundle!.primaryFermiCandidate?.kind).toBe('doscar');
      expect(bundle!.primaryFermiCandidate?.stage).toBe('dos');
      expect(bundle!.primaryFermiCandidate?.source.entry.relativePath).toBe(
        'Doped_Sn/dos/DOSCAR',
      );
      expect(bundle!.primaryFermiCandidate?.source.isSibling).toBe(true);

      const candidatePaths = bundle!.fermiCandidates.map((c) => c.source.entry.relativePath);
      expect(candidatePaths[0]).toBe('Doped_Sn/dos/DOSCAR');
      expect(candidatePaths[1]).toBe('Doped_Sn/scf/OUTCAR');
      expect(candidatePaths[2]).toBe('Doped_Sn/relax/OUTCAR');
      expect(candidatePaths.indexOf('Doped_Sn/band/DOSCAR')).toBeGreaterThan(2);
      expect(candidatePaths.indexOf('Doped_Sn/band/OUTCAR')).toBeGreaterThan(
        candidatePaths.indexOf('Doped_Sn/band/DOSCAR'),
      );
    }
  });

  it('falls back to scf/OUTCAR for Fermi energy when no dos/ folder exists', () => {
    const index = scanProjectFiles(
      [
        { path: 'Proj/MatA/scf/POSCAR', size: 600 },
        { path: 'Proj/MatA/scf/OUTCAR', size: 90_000 },
        { path: 'Proj/MatA/band/EIGENVAL', size: 80_000 },
        { path: 'Proj/MatA/band/KPOINTS', size: 300 },
        { path: 'Proj/MatA/band/DOSCAR', size: 25_000 },
      ],
      { projectName: 'Proj', sourceType: 'folder' },
    );

    const bundle = resolveElectronicBundle(index, 'MatA/band');
    expect(bundle).not.toBeNull();
    expect(bundle!.primaryFermiCandidate?.kind).toBe('outcar');
    expect(bundle!.primaryFermiCandidate?.stage).toBe('scf');
    expect(bundle!.primaryFermiCandidate?.source.entry.relativePath).toBe('MatA/scf/OUTCAR');
    // Band structure falls back to sibling scf/POSCAR when band/ has no POSCAR
    expect(bundle!.bandStructureFile?.entry.relativePath).toBe('MatA/scf/POSCAR');
    // Local band/DOSCAR is used as fallback DOS only when no sibling dos/ exists
    expect(bundle!.doscar?.entry.relativePath).toBe('MatA/band/DOSCAR');
  });

  it('pairs unwrapped single-material root stage folders (band/, dos/, scf/ at root)', () => {
    const index = scanProjectFiles(
      [
        { path: 'CsPbBr3/scf/POSCAR', size: 700 },
        { path: 'CsPbBr3/scf/OUTCAR', size: 85_000 },
        { path: 'CsPbBr3/band/EIGENVAL', size: 65_000 },
        { path: 'CsPbBr3/band/KPOINTS', size: 250 },
        { path: 'CsPbBr3/dos/DOSCAR', size: 310_000 },
      ],
      { projectName: 'CsPbBr3', sourceType: 'zip' },
    );

    // scanner unwraps single container root `CsPbBr3/` -> rootNodes are [band, dos, scf]
    expect(index.rootNodes.map((n) => n.id)).toEqual(['band', 'dos', 'scf']);

    const fromBand = resolveElectronicBundle(index, 'band');
    const fromDos = resolveElectronicBundle(index, 'dos');
    expect(fromBand).not.toBeNull();
    expect(fromDos).not.toBeNull();
    expect(fromBand!.groupName).toBe('CsPbBr3');
    expect(fromBand!.isFlat).toBe(false);
    expect(fromBand!.eigenval?.entry.relativePath).toBe('band/EIGENVAL');
    expect(fromBand!.doscar?.entry.relativePath).toBe('dos/DOSCAR');
    expect(fromBand!.primaryFermiCandidate?.source.entry.relativePath).toBe('dos/DOSCAR');
    expect(fromDos!.eigenval?.entry.relativePath).toBe('band/EIGENVAL');
    expect(fromDos!.doscar?.entry.relativePath).toBe('dos/DOSCAR');
  });

  it('pairs composite parent calculation folder with child stage directories', () => {
    const index = scanProjectFiles(
      [
        { path: 'Calc/CsPbBr3/POSCAR', size: 700 },
        { path: 'Calc/CsPbBr3/OUTCAR', size: 110_000 },
        { path: 'Calc/CsPbBr3/band/EIGENVAL', size: 70_000 },
        { path: 'Calc/CsPbBr3/band/KPOINTS', size: 280 },
      ],
      { projectName: 'Calc', sourceType: 'zip' },
    );

    const fromParent = resolveElectronicBundle(index, 'CsPbBr3');
    const fromBand = resolveElectronicBundle(index, 'CsPbBr3/band');
    expect(fromParent?.eigenval?.entry.relativePath).toBe('CsPbBr3/band/EIGENVAL');
    expect(fromParent?.primaryFermiCandidate?.source.entry.relativePath).toBe('CsPbBr3/OUTCAR');
    expect(fromBand?.primaryFermiCandidate?.source.entry.relativePath).toBe('CsPbBr3/OUTCAR');
    expect(fromBand?.isFlat).toBe(false);
  });

  it('resolves flat calculation directories and keeps unrelated sibling materials isolated', () => {
    const index = scanProjectFiles(
      [
        { path: 'Batch/Vanilla/POSCAR', size: 700 },
        { path: 'Batch/Vanilla/EIGENVAL', size: 55_000 },
        { path: 'Batch/Vanilla/KPOINTS', size: 220 },
        { path: 'Batch/Vanilla/OUTCAR', size: 95_000 },
        { path: 'Batch/Doped_Sn/POSCAR', size: 720 },
        { path: 'Batch/Doped_Sn/DOSCAR', size: 320_000 },
        { path: 'Batch/Doped_Sn/OUTCAR', size: 98_000 },
      ],
      { projectName: 'Batch', sourceType: 'folder' },
    );

    const vanillaBundle = resolveElectronicBundle(index, 'Vanilla');
    expect(vanillaBundle).not.toBeNull();
    expect(vanillaBundle!.isFlat).toBe(true);
    expect(vanillaBundle!.hasBand).toBe(true);
    expect(vanillaBundle!.hasDos).toBe(false);
    expect(vanillaBundle!.doscar).toBeNull();
    expect(vanillaBundle!.primaryFermiCandidate?.stage).toBe('local');
    expect(vanillaBundle!.primaryFermiCandidate?.source.entry.relativePath).toBe('Vanilla/OUTCAR');

    const snBundle = resolveElectronicBundle(index, 'Doped_Sn');
    expect(snBundle).not.toBeNull();
    expect(snBundle!.isFlat).toBe(true);
    expect(snBundle!.hasBand).toBe(false);
    expect(snBundle!.hasDos).toBe(true);
    expect(snBundle!.eigenval).toBeNull();
    expect(snBundle!.doscar?.entry.relativePath).toBe('Doped_Sn/DOSCAR');
    expect(snBundle!.primaryFermiCandidate?.source.entry.relativePath).toBe('Doped_Sn/DOSCAR');
  });

  it('detects electronic descendants and collects top-level material groups for quick shortcuts', () => {
    const index = scanProjectFiles(
      [
        { path: 'Suite/PureRelax/CONTCAR', size: 500 },
        { path: 'Suite/PureRelax/OUTCAR', size: 50_000 },
        { path: 'Suite/Doped_Sn/band/EIGENVAL', size: 60_000 },
        { path: 'Suite/Doped_Sn/dos/DOSCAR', size: 200_000 },
        { path: 'Suite/FlatMat/DOSCAR', size: 180_000 },
      ],
      { projectName: 'Suite', sourceType: 'zip' },
    );

    const pureRelax = findProjectNodeById(index.rootNodes, 'PureRelax')!;
    const dopedSn = findProjectNodeById(index.rootNodes, 'Doped_Sn')!;
    const flatMat = findProjectNodeById(index.rootNodes, 'FlatMat')!;

    expect(nodeHasElectronicData(pureRelax)).toBe(false);
    expect(nodeHasElectronicData(dopedSn)).toBe(true);
    expect(nodeHasElectronicData(flatMat)).toBe(true);

    const groups = collectElectronicGroups(index.rootNodes);
    expect(groups.map((g) => g.id)).toEqual(['Doped_Sn', 'FlatMat']);
  });
});
