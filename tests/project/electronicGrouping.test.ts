import { describe, expect, it } from 'vitest';
import {
  applyManualGroupOverride,
  buildElectronicGroups,
  buildProjectOverviewTree,
  classifyCalculationStage,
  classifyStageName,
  extractStageVariantSuffix,
  findElectronicGroupForStructureNode,
  findPrimaryStructureNodeForElectronicGroup,
  findProjectNodeById,
  resolveElectronicBundleForGroup,
  scanProjectFiles,
  type RawProjectFileInput,
} from '../../src/project';

function addFullMaterialStages(
  files: RawProjectFileInput[],
  prefix: string,
  options: {
    includeConv?: boolean;
    includeConvSubtests?: boolean;
    includeDefaultScfDos?: boolean;
    includeProcar?: boolean;
  } = {},
): void {
  const {
    includeConv = true,
    includeConvSubtests = false,
    includeDefaultScfDos = true,
    includeProcar = true,
  } = options;

  if (includeConv) {
    files.push(
      { path: `${prefix}/conv/POSCAR`, size: 900 },
      { path: `${prefix}/conv/DOSCAR`, size: 42_000 },
      { path: `${prefix}/conv/EIGENVAL`, size: 35_000 },
      { path: `${prefix}/conv/OUTCAR`, size: 80_000 },
    );
    if (includeConvSubtests) {
      files.push(
        { path: `${prefix}/conv/encut_500/POSCAR`, size: 900 },
        { path: `${prefix}/conv/encut_500/DOSCAR`, size: 44_000 },
        { path: `${prefix}/conv/encut_500/EIGENVAL`, size: 38_000 },
        { path: `${prefix}/conv/encut_500/PROCAR`, size: 500_000 },
      );
    }
  }

  files.push(
    { path: `${prefix}/relax/POSCAR`, size: 900 },
    { path: `${prefix}/relax/CONTCAR`, size: 910 },
    { path: `${prefix}/relax/OUTCAR`, size: 120_000 },
    { path: `${prefix}/scf/POSCAR`, size: 910 },
    { path: `${prefix}/scf/OUTCAR`, size: 145_000 },
    { path: `${prefix}/band/POSCAR`, size: 910 },
    { path: `${prefix}/band/KPOINTS`, size: 360, kpointsLineMode: true },
    { path: `${prefix}/band/EIGENVAL`, size: 95_000 },
    { path: `${prefix}/band/DOSCAR`, size: 32_000 },
    { path: `${prefix}/band/OUTCAR`, size: 130_000 },
    { path: `${prefix}/dos/POSCAR`, size: 910 },
    { path: `${prefix}/dos/DOSCAR`, size: 420_000 },
    { path: `${prefix}/dos/OUTCAR`, size: 135_000 },
  );

  if (includeProcar) {
    files.push({ path: `${prefix}/band/PROCAR`, size: 6_400_000 });
  }

  if (includeDefaultScfDos) {
    files.push(
      { path: `${prefix}/scf/DOSCAR`, size: 55_000 },
      { path: `${prefix}/scf/EIGENVAL`, size: 45_000 },
      { path: `${prefix}/relax/DOSCAR`, size: 48_000 },
    );
  }
}

describe('electronicGrouping (stage-semantic two-tier VASP electronic structure clustering)', () => {
  it('classifies directory stages using word-boundary names combined with non-empty file evidence', () => {
    expect(classifyCalculationStage('band', ['EIGENVAL', 'KPOINTS'])).toBe('band');
    expect(classifyCalculationStage('bands_pbe', ['PROCAR'])).toBe('band');
    expect(classifyCalculationStage('01_band', ['EIGENVAL'])).toBe('band');
    expect(classifyCalculationStage('HSE_band', ['EIGENVAL'])).toBe('band');
    expect(classifyCalculationStage('bs_soc', ['EIGENVAL'])).toBe('band');
    expect(classifyCalculationStage('bandstructure', ['PROCAR'])).toBe('band');
    expect(classifyCalculationStage('nscf_pbe', ['EIGENVAL'])).toBe('band');

    // Named band/dos without required non-empty electronic files degrade to generic
    expect(classifyCalculationStage('band', ['POSCAR', 'INCAR'])).toBe('generic');
    expect(
      classifyCalculationStage('band', [{ name: 'EIGENVAL', size: 0 }]),
    ).toBe('generic');

    expect(classifyCalculationStage('dos', ['DOSCAR'])).toBe('dos');
    expect(classifyCalculationStage('pdos_pbe', ['DOSCAR'])).toBe('dos');
    expect(classifyCalculationStage('tdos', ['DOSCAR'])).toBe('dos');
    expect(classifyCalculationStage('HSE_DOS', ['DOSCAR'])).toBe('dos');
    expect(
      classifyCalculationStage('dos', [{ name: 'DOSCAR', size: 0 }]),
    ).toBe('generic');

    expect(classifyCalculationStage('scf', ['OUTCAR'])).toBe('scf');
    expect(classifyCalculationStage('static_1', ['OUTCAR'])).toBe('scf');
    expect(classifyCalculationStage('chg_dense', ['OUTCAR'])).toBe('scf');
    expect(classifyCalculationStage('single_point', ['OUTCAR'])).toBe('scf');

    expect(classifyCalculationStage('relax', ['CONTCAR'])).toBe('relax');
    expect(classifyCalculationStage('opt_cell', ['CONTCAR'])).toBe('relax');
    expect(classifyCalculationStage('vc-relax', ['CONTCAR'])).toBe('relax');
    expect(classifyCalculationStage('geom', ['CONTCAR'])).toBe('relax');

    expect(classifyCalculationStage('conv', ['DOSCAR', 'EIGENVAL'])).toBe('conv');
    expect(classifyCalculationStage('converge_k', ['DOSCAR'])).toBe('conv');
    expect(classifyCalculationStage('convergence', ['OUTCAR'])).toBe('conv');
    expect(classifyCalculationStage('ktest_666', ['EIGENVAL'])).toBe('conv');
    expect(classifyCalculationStage('encut_550', ['DOSCAR'])).toBe('conv');
    expect(classifyCalculationStage('test', ['DOSCAR', 'EIGENVAL'])).toBe('conv');
    expect(classifyCalculationStage('test_01', ['OUTCAR'])).toBe('conv');

    // Material and system names must not false-match stage tokens
    expect(classifyStageName('CsPbBr3')).toBeNull();
    expect(classifyStageName('Rb')).toBeNull();
    expect(classifyStageName('Mn_444_33')).toBeNull();
    expect(classifyStageName('bulk')).toBeNull();
    expect(classifyStageName('latest')).toBeNull();
    expect(classifyStageName('contest')).toBeNull();
    expect(classifyCalculationStage('CsPbBr3', ['DOSCAR', 'EIGENVAL'])).toBe('generic');

    // Variant suffix extraction
    expect(extractStageVariantSuffix('band', 'band')).toBeNull();
    expect(extractStageVariantSuffix('01_band', 'band')).toBeNull();
    expect(extractStageVariantSuffix('01_band_pbe', 'band')).toBe('pbe');
    expect(extractStageVariantSuffix('band_PBE', 'band')).toBe('PBE');
    expect(extractStageVariantSuffix('HSE_band', 'band')).toBe('HSE');
    expect(extractStageVariantSuffix('dos_hse', 'dos')).toBe('hse');
  });

  it('accurately clusters the full asymmetric VASP_CsPbBr3 golden tree with zero conv/bulk noise in primary', () => {
    const rawFiles: RawProjectFileInput[] = [];

    // Vanilla family (depth 2)
    addFullMaterialStages(rawFiles, 'VASP_CsPbBr3/Vanilla/CsPbBr3', { includeConv: false });
    addFullMaterialStages(rawFiles, 'VASP_CsPbBr3/Vanilla/CsPbBr3_222', { includeConv: false });
    addFullMaterialStages(rawFiles, 'VASP_CsPbBr3/Vanilla/CsPbBr3_444', { includeConv: false });

    // Single-level dopants (depth 1), with conv subtests on K
    for (const dopant of ['K', 'Rb', 'Sn', 'Ge', 'Cl', 'I']) {
      addFullMaterialStages(rawFiles, `VASP_CsPbBr3/${dopant}`, {
        includeConv: true,
        includeConvSubtests: dopant === 'K',
      });
    }

    // Spin-polarized Mn families (depth 2)
    for (const mnRoot of ['Mn', 'Mn_444_33']) {
      for (const spin of ['ISPIN1', 'ISPIN2']) {
        addFullMaterialStages(rawFiles, `VASP_CsPbBr3/${mnRoot}/${spin}`, {
          includeConv: true,
        });
      }
    }

    // Bulk reference metals/halogens with default VASP DOSCAR/EIGENVAL/OUTCAR (no PROCAR, no line-mode KPOINTS)
    const bulkElements = ['Cs', 'K', 'Rb', 'Pb', 'Sn', 'Ge', 'Mn', 'Cl', 'Br', 'I'];
    for (const el of bulkElements) {
      rawFiles.push(
        { path: `VASP_CsPbBr3/bulk/${el}/POSCAR`, size: 600 },
        { path: `VASP_CsPbBr3/bulk/${el}/CONTCAR`, size: 610 },
        { path: `VASP_CsPbBr3/bulk/${el}/DOSCAR`, size: 80_000 },
        { path: `VASP_CsPbBr3/bulk/${el}/EIGENVAL`, size: 42_000 },
        { path: `VASP_CsPbBr3/bulk/${el}/OUTCAR`, size: 90_000 },
      );
    }

    const index = scanProjectFiles(rawFiles, {
      projectName: 'VASP_CsPbBr3',
      sourceType: 'folder',
    });

    const groups = buildElectronicGroups(index);
    const primary = groups.filter((g) => g.tier === 'primary');
    const auxiliary = groups.filter((g) => g.tier === 'auxiliary');

    // Exact 13 material primary groups with full collision-free display names
    expect(primary).toHaveLength(13);
    expect(primary.map((g) => g.displayName)).toEqual([
      'Cl',
      'Ge',
      'I',
      'K',
      'Mn / ISPIN1',
      'Mn / ISPIN2',
      'Mn_444_33 / ISPIN1',
      'Mn_444_33 / ISPIN2',
      'Rb',
      'Sn',
      'Vanilla / CsPbBr3',
      'Vanilla / CsPbBr3_222',
      'Vanilla / CsPbBr3_444',
    ]);

    // Zero conv, relax, scf, or bulk entries in primary
    for (const group of primary) {
      expect(group.displayName.toLowerCase()).not.toContain('conv');
      expect(group.displayName.toLowerCase()).not.toContain('bulk');
      expect(group.displayName.toLowerCase()).not.toContain('relax');
      expect(group.displayName.toLowerCase()).not.toContain('scf');
      expect(group.capabilities.hasBand).toBe(true);
      expect(group.capabilities.hasDos).toBe(true);
      expect(group.capabilities.hasProcar).toBe(true);
      expect(group.fermiSourceKind).toBe('doscar');
      expect(group.fermiSourceStage).toBe('dos');
    }

    // Confirmed Decision 1: zero conv nodes (including conv/encut_500) in BOTH primary and auxiliary
    for (const group of groups) {
      expect(group.id.toLowerCase()).not.toContain('conv');
      expect(group.displayName.toLowerCase()).not.toContain('conv');
      expect(group.bandNodeId?.toLowerCase() ?? '').not.toContain('conv');
      expect(group.dosNodeId?.toLowerCase() ?? '').not.toContain('conv');
    }

    // All 10 bulk/* nodes land cleanly in auxiliary
    const bulkAux = auxiliary.filter((g) => g.displayName.startsWith('bulk / '));
    expect(bulkAux).toHaveLength(10);
    expect(bulkAux.map((g) => g.displayName).sort()).toEqual(
      bulkElements.map((el) => `bulk / ${el}`).sort(),
    );

    // Spot-check asymmetric depth node bindings
    const vanilla222 = primary.find((g) => g.displayName === 'Vanilla / CsPbBr3_222')!;
    expect(vanilla222.bandNodeId).toBe('Vanilla/CsPbBr3_222/band');
    expect(vanilla222.dosNodeId).toBe('Vanilla/CsPbBr3_222/dos');
    expect(vanilla222.scfNodeId).toBe('Vanilla/CsPbBr3_222/scf');
    expect(vanilla222.fermiNodeId).toBe('Vanilla/CsPbBr3_222/dos');
    expect(vanilla222.sourceSummary).toBe('Band: band/ · DOS: dos/ · EF: dos/DOSCAR');

    const mnSpin2 = primary.find((g) => g.displayName === 'Mn / ISPIN2')!;
    expect(mnSpin2.bandNodeId).toBe('Mn/ISPIN2/band');
    expect(mnSpin2.dosNodeId).toBe('Mn/ISPIN2/dos');
    expect(mnSpin2.fermiNodeId).toBe('Mn/ISPIN2/dos');
  });

  it('pairs multi-variant subfolders with shared scf/relax fallback and Material / Variant display names', () => {
    const index = scanProjectFiles(
      [
        { path: 'Study/Sn/scf/POSCAR', size: 800 },
        { path: 'Study/Sn/scf/OUTCAR', size: 150_000 },
        { path: 'Study/Sn/relax/CONTCAR', size: 810 },
        { path: 'Study/Sn/relax/OUTCAR', size: 120_000 },
        { path: 'Study/Sn/band_PBE/EIGENVAL', size: 90_000 },
        { path: 'Study/Sn/band_PBE/KPOINTS', size: 320 },
        { path: 'Study/Sn/dos_pbe/DOSCAR', size: 380_000 },
        { path: 'Study/Sn/band_HSE/EIGENVAL', size: 92_000 },
        { path: 'Study/Sn/band_HSE/PROCAR', size: 4_100_000 },
        { path: 'Study/Sn/band_HSE/DOSCAR', size: 28_000 },
        { path: 'Study/Sn/scf_HSE/OUTCAR', size: 180_000 },
      ],
      { projectName: 'Study', sourceType: 'folder' },
    );

    const primary = buildElectronicGroups(index).filter((g) => g.tier === 'primary');
    expect(primary).toHaveLength(2);

    // Band + DOS (PBE) sorts ahead of Band-only (HSE)
    const pbe = primary[0]!;
    const hse = primary[1]!;

    expect(pbe.displayName).toBe('Sn / PBE');
    expect(pbe.variantSuffix).toBe('PBE');
    expect(pbe.bandNodeId).toBe('Sn/band_PBE');
    expect(pbe.dosNodeId).toBe('Sn/dos_pbe');
    expect(pbe.scfNodeId).toBe('Sn/scf');
    expect(pbe.relaxNodeId).toBe('Sn/relax');
    expect(pbe.fermiNodeId).toBe('Sn/dos_pbe');
    expect(pbe.fermiSourceKind).toBe('doscar');
    expect(pbe.siblingVariantIds).toEqual([hse.id]);

    // HSE has no dos_HSE, so it prefers variant-matched scf_HSE/OUTCAR over band_HSE/DOSCAR
    expect(hse.displayName).toBe('Sn / HSE');
    expect(hse.variantSuffix).toBe('HSE');
    expect(hse.bandNodeId).toBe('Sn/band_HSE');
    expect(hse.dosNodeId).toBeNull();
    expect(hse.scfNodeId).toBe('Sn/scf_HSE');
    expect(hse.relaxNodeId).toBe('Sn/relax');
    expect(hse.fermiNodeId).toBe('Sn/scf_HSE');
    expect(hse.fermiSourceKind).toBe('outcar');
    expect(hse.fermiSourceStage).toBe('scf');
    expect(hse.siblingVariantIds).toEqual([pbe.id]);
  });

  it('handles unwrapped single-material root stage folders and Fermi fallback order', () => {
    const index = scanProjectFiles(
      [
        { path: 'CsPbBr3/scf/POSCAR', size: 700 },
        { path: 'CsPbBr3/scf/OUTCAR', size: 85_000 },
        { path: 'CsPbBr3/relax/OUTCAR', size: 80_000 },
        { path: 'CsPbBr3/band/EIGENVAL', size: 65_000 },
        { path: 'CsPbBr3/band/DOSCAR', size: 22_000 },
      ],
      { projectName: 'CsPbBr3', sourceType: 'zip' },
    );

    const primary = buildElectronicGroups(index).filter((g) => g.tier === 'primary');
    expect(primary).toHaveLength(1);
    expect(primary[0]!.displayName).toBe('CsPbBr3');
    expect(primary[0]!.bandNodeId).toBe('band');
    expect(primary[0]!.dosNodeId).toBeNull();
    expect(primary[0]!.fermiNodeId).toBe('scf');
    expect(primary[0]!.fermiSourceKind).toBe('outcar');
    expect(primary[0]!.fermiSourceStage).toBe('scf');
  });

  it('supports task-first topology (band/<sample> paired across trees with dos/<sample>)', () => {
    const index = scanProjectFiles(
      [
        { path: 'TaskProj/band/Sn/POSCAR', size: 800 },
        { path: 'TaskProj/band/Sn/EIGENVAL', size: 85_000 },
        { path: 'TaskProj/band/Sn/PROCAR', size: 2_500_000 },
        { path: 'TaskProj/band/Rb/POSCAR', size: 800 },
        { path: 'TaskProj/band/Rb/EIGENVAL', size: 82_000 },
        { path: 'TaskProj/dos/Sn/DOSCAR', size: 350_000 },
        { path: 'TaskProj/dos/Rb/DOSCAR', size: 340_000 },
        { path: 'TaskProj/scf/Sn/OUTCAR', size: 110_000 },
      ],
      { projectName: 'TaskProj', sourceType: 'folder' },
    );

    const primary = buildElectronicGroups(index).filter((g) => g.tier === 'primary');
    expect(primary).toHaveLength(2);
    expect(primary.map((g) => g.displayName)).toEqual(['Rb', 'Sn']);

    const sn = primary.find((g) => g.displayName === 'Sn')!;
    expect(sn.rule).toBe('task-first');
    expect(sn.bandNodeId).toBe('band/Sn');
    expect(sn.dosNodeId).toBe('dos/Sn');
    expect(sn.scfNodeId).toBe('scf/Sn');
    expect(sn.fermiNodeId).toBe('dos/Sn');
    expect(sn.capabilities.hasBand).toBe(true);
    expect(sn.capabilities.hasDos).toBe(true);
    expect(sn.capabilities.hasProcar).toBe(true);

    const rb = primary.find((g) => g.displayName === 'Rb')!;
    expect(rb.rule).toBe('task-first');
    expect(rb.bandNodeId).toBe('band/Rb');
    expect(rb.dosNodeId).toBe('dos/Rb');
    expect(rb.fermiNodeId).toBe('dos/Rb');
  });

  it('classifies flat electronic directories via PROCAR, Line-mode KPOINTS, or no-explicit-stage fallback', () => {
    // Case 1: Pure flat project (no explicit band/dos subfolders anywhere)
    const flatOnlyIndex = scanProjectFiles(
      [
        { path: 'FlatSuite/MatA/POSCAR', size: 700, lastModified: 1710000001000 },
        { path: 'FlatSuite/MatA/EIGENVAL', size: 65_000, lastModified: 1710000002000 },
        { path: 'FlatSuite/MatA/OUTCAR', size: 95_000 },
        { path: 'FlatSuite/MatB/POSCAR', size: 700 },
        { path: 'FlatSuite/MatB/DOSCAR', size: 280_000 },
        { path: 'FlatSuite/bulk/Pb/POSCAR', size: 500 },
        { path: 'FlatSuite/bulk/Pb/DOSCAR', size: 60_000 },
      ],
      { projectName: 'FlatSuite', sourceType: 'folder' },
    );

    // Also verify scanner metadata passthrough (`lastModified`)
    const matANode = findProjectNodeById(flatOnlyIndex.rootNodes, 'MatA')!;
    const eigenvalMeta = matANode.calculation?.files.find((f) => f.name === 'EIGENVAL');
    expect(eigenvalMeta?.lastModified).toBe(1710000002000);

    const flatOnlyGroups = buildElectronicGroups(flatOnlyIndex);
    const flatPrimary = flatOnlyGroups.filter((g) => g.tier === 'primary');
    const flatAux = flatOnlyGroups.filter((g) => g.tier === 'auxiliary');
    expect(flatPrimary.map((g) => g.displayName)).toEqual(['MatA', 'MatB']);
    expect(flatAux.map((g) => g.displayName)).toEqual(['bulk / Pb']);

    // Case 2: Mixed project (has explicit band/dos elsewhere)
    const mixedIndex = scanProjectFiles(
      [
        { path: 'Mixed/StagedMat/band/EIGENVAL', size: 80_000 },
        { path: 'Mixed/StagedMat/dos/DOSCAR', size: 300_000 },
        { path: 'Mixed/FlatProcar/PROCAR', size: 2_200_000 },
        { path: 'Mixed/FlatProcar/EIGENVAL', size: 80_000 },
        { path: 'Mixed/FlatLineMode/EIGENVAL', size: 80_000 },
        {
          path: 'Mixed/FlatLineMode/KPOINTS',
          size: 300,
          kpointsLineMode: true,
        },
        { path: 'Mixed/PlainDefault/DOSCAR', size: 60_000 },
        { path: 'Mixed/PlainDefault/EIGENVAL', size: 40_000 },
      ],
      { projectName: 'Mixed', sourceType: 'folder' },
    );

    const lineNode = findProjectNodeById(mixedIndex.rootNodes, 'FlatLineMode')!;
    expect(
      lineNode.calculation?.files.find((f) => f.name === 'KPOINTS')?.kpointsLineMode,
    ).toBe(true);

    const mixedGroups = buildElectronicGroups(mixedIndex);
    const mixedPrimary = mixedGroups.filter((g) => g.tier === 'primary');
    const mixedAux = mixedGroups.filter((g) => g.tier === 'auxiliary');

    expect(mixedPrimary.map((g) => g.displayName)).toEqual([
      'StagedMat',
      'FlatLineMode',
      'FlatProcar',
    ]);
    expect(mixedAux.map((g) => g.displayName)).toEqual(['PlainDefault']);
  });

  it('never truncates primary groups and sorts complete Band+DOS ahead of partial groups', () => {
    const rawFiles: RawProjectFileInput[] = [];
    for (let i = 1; i <= 18; i++) {
      const label = `Mat_${String(i).padStart(2, '0')}`;
      rawFiles.push({ path: `LargeProj/${label}/band/EIGENVAL`, size: 60_000 });
      if (i % 2 === 0) {
        rawFiles.push({ path: `LargeProj/${label}/dos/DOSCAR`, size: 220_000 });
      }
    }

    const index = scanProjectFiles(rawFiles, {
      projectName: 'LargeProj',
      sourceType: 'zip',
    });

    const primary = buildElectronicGroups(index).filter((g) => g.tier === 'primary');
    expect(primary).toHaveLength(18);

    // First 9 are all even-numbered complete Band + DOS groups in DFS order
    expect(primary.slice(0, 9).every((g) => g.capabilities.hasBand && g.capabilities.hasDos)).toBe(
      true,
    );
    expect(primary.slice(9).every((g) => g.capabilities.hasBand && !g.capabilities.hasDos)).toBe(
      true,
    );
  });

  it('immutably applies manual group overrides and bridges cleanly to resolveElectronicBundleForGroup', () => {
    const index = scanProjectFiles(
      [
        { path: 'Study/K/scf/POSCAR', size: 800 },
        { path: 'Study/K/scf/OUTCAR', size: 150_000 },
        { path: 'Study/K/band/POSCAR', size: 800 },
        { path: 'Study/K/band/EIGENVAL', size: 90_000 },
        { path: 'Study/K/band/PROCAR', size: 5_000_000 },
        { path: 'Study/K/band/KPOINTS', size: 320, kpointsLineMode: true },
        { path: 'Study/K/dos/POSCAR', size: 800 },
        { path: 'Study/K/dos/DOSCAR', size: 380_000 },
        { path: 'Study/Rb/dos/POSCAR', size: 800 },
        { path: 'Study/Rb/dos/DOSCAR', size: 410_000 },
      ],
      { projectName: 'Study', sourceType: 'folder' },
    );

    const groups = buildElectronicGroups(index);
    const kGroup = groups.find((g) => g.displayName === 'K')!;
    expect(kGroup.dosNodeId).toBe('K/dos');
    expect(kGroup.fermiNodeId).toBe('K/dos');
    expect(kGroup.hasManualOverride).toBe(false);

    // 2-arg call without projectIndex
    const quickOverride = applyManualGroupOverride(kGroup, {
      dosNodeId: null,
      fermiNodeId: 'K/scf',
    });
    expect(kGroup.dosNodeId).toBe('K/dos'); // original remains immutable
    expect(quickOverride.hasManualOverride).toBe(true);
    expect(quickOverride.dosNodeId).toBeNull();
    expect(quickOverride.capabilities.hasDos).toBe(false);
    expect(quickOverride.fermiNodeId).toBe('K/scf');
    expect(quickOverride.fermiSourceKind).toBe('outcar');
    expect(quickOverride.sourceSummary).toBe('Band: band/ · EF: scf/OUTCAR');

    // 3-arg call with projectIndex + bundle bridge
    const fullOverride = applyManualGroupOverride(
      kGroup,
      {
        dosNodeId: 'Rb/dos',
        fermiNodeId: 'K/scf',
      },
      index,
    );
    expect(fullOverride.hasManualOverride).toBe(true);
    expect(fullOverride.dosNodeId).toBe('Rb/dos');
    expect(fullOverride.fermiNodeId).toBe('K/scf');
    expect(fullOverride.fermiSourceKind).toBe('outcar');
    expect(fullOverride.capabilities.hasDos).toBe(true);
    expect(fullOverride.capabilities.hasProcar).toBe(true);

    const bundle = resolveElectronicBundleForGroup(index, fullOverride);
    expect(bundle).not.toBeNull();
    expect(bundle!.groupId).toBe(fullOverride.id);
    expect(bundle!.groupName).toBe('K');
    expect(bundle!.eigenval?.entry.relativePath).toBe('K/band/EIGENVAL');
    expect(bundle!.procar?.entry.relativePath).toBe('K/band/PROCAR');
    expect(bundle!.doscar?.entry.relativePath).toBe('Rb/dos/DOSCAR');
    expect(bundle!.primaryFermiCandidate?.kind).toBe('outcar');
    expect(bundle!.primaryFermiCandidate?.source.entry.relativePath).toBe('K/scf/OUTCAR');
  });

  it('pairs 3D structure nodes and electronic groups bidirectionally across asymmetric depth and bulk fallback', () => {
    const files: RawProjectFileInput[] = [];
    addFullMaterialStages(files, 'VASP_CsPbBr3/Sn', { includeConv: true });
    addFullMaterialStages(files, 'VASP_CsPbBr3/Mn/ISPIN2', { includeConv: false });
    // Deep nested substep under Sn/relax and non-standard sibling under Mn/ISPIN2
    files.push(
      { path: 'VASP_CsPbBr3/Sn/relax/substep/CONTCAR', size: 800 },
      { path: 'VASP_CsPbBr3/Mn/ISPIN2/opt_fine/CONTCAR', size: 800 },
      // Auxiliary bulk element calculation
      { path: 'VASP_CsPbBr3/bulk/Cs/POSCAR', size: 420 },
      { path: 'VASP_CsPbBr3/bulk/Cs/DOSCAR', size: 95_000 },
      // Material with only relax structure and no electronic group
      { path: 'VASP_CsPbBr3/PureRelaxOnly/relax/CONTCAR', size: 800 },
    );

    const index = scanProjectFiles(files, {
      projectName: 'VASP_CsPbBr3',
      sourceType: 'zip',
    });
    const groups = buildElectronicGroups(index);

    // 3D -> Electronic: direct stage match & asymmetric depth
    const snFromRelax = findElectronicGroupForStructureNode(groups, index, 'Sn/relax');
    expect(snFromRelax?.displayName).toBe('Sn');
    expect(snFromRelax?.tier).toBe('primary');

    const mnFromRelax = findElectronicGroupForStructureNode(groups, index, 'Mn/ISPIN2/relax');
    expect(mnFromRelax?.displayName).toBe('Mn / ISPIN2');
    expect(mnFromRelax?.tier).toBe('primary');

    // Shared container match (non-standard sibling folder under Mn/ISPIN2)
    const mnFromSibling = findElectronicGroupForStructureNode(
      groups,
      index,
      'Mn/ISPIN2/opt_fine',
    );
    expect(mnFromSibling?.displayName).toBe('Mn / ISPIN2');

    // Nearest unique ancestor match (nested substep under Sn/relax)
    const snFromSubstep = findElectronicGroupForStructureNode(
      groups,
      index,
      'Sn/relax/substep',
    );
    expect(snFromSubstep?.displayName).toBe('Sn');

    // Auxiliary fallback for bulk/Cs
    const bulkCsGroup = findElectronicGroupForStructureNode(groups, index, 'bulk/Cs');
    expect(bulkCsGroup?.displayName).toBe('bulk / Cs');
    expect(bulkCsGroup?.tier).toBe('auxiliary');

    // Convergence subtree and unrelated material must not falsely match
    expect(findElectronicGroupForStructureNode(groups, index, 'Sn/conv')).toBeNull();
    expect(
      findElectronicGroupForStructureNode(groups, index, 'PureRelaxOnly/relax'),
    ).toBeNull();

    // Electronic -> 3D: resolves relax structure first, and bulk/Cs resolves itself
    expect(findPrimaryStructureNodeForElectronicGroup(snFromRelax, index)?.id).toBe('Sn/relax');
    expect(findPrimaryStructureNodeForElectronicGroup(mnFromRelax, index)?.id).toBe(
      'Mn/ISPIN2/relax',
    );
    expect(findPrimaryStructureNodeForElectronicGroup(bulkCsGroup, index)?.id).toBe('bulk/Cs');
  });

  it('resolves Electronic -> 3D primary structure strictly in relax -> scf -> band -> dos -> fallback order and handles task-first & multi-variant', () => {
    // 1. Stage fallback cascade: no relax -> scf; no relax/scf -> band; band has no structure -> dos
    const cascadeIndex = scanProjectFiles(
      [
        // MatScf: has scf/POSCAR, band/POSCAR, dos/POSCAR -> prefers scf
        { path: 'Cascade/MatScf/scf/POSCAR', size: 800 },
        { path: 'Cascade/MatScf/scf/OUTCAR', size: 90_000 },
        { path: 'Cascade/MatScf/band/POSCAR', size: 800 },
        { path: 'Cascade/MatScf/band/EIGENVAL', size: 70_000 },
        { path: 'Cascade/MatScf/dos/POSCAR', size: 800 },
        { path: 'Cascade/MatScf/dos/DOSCAR', size: 200_000 },
        // MatBand: only band/POSCAR and dos/POSCAR -> prefers band
        { path: 'Cascade/MatBand/band/POSCAR', size: 800 },
        { path: 'Cascade/MatBand/band/EIGENVAL', size: 70_000 },
        { path: 'Cascade/MatBand/dos/POSCAR', size: 800 },
        { path: 'Cascade/MatBand/dos/DOSCAR', size: 200_000 },
        // MatDos: band has no structure file, dos has CONTCAR -> falls back to dos
        { path: 'Cascade/MatDos/band/EIGENVAL', size: 70_000 },
        { path: 'Cascade/MatDos/dos/CONTCAR', size: 800 },
        { path: 'Cascade/MatDos/dos/DOSCAR', size: 200_000 },
      ],
      { projectName: 'Cascade', sourceType: 'folder' },
    );
    const cascadeGroups = buildElectronicGroups(cascadeIndex);
    const matScf = cascadeGroups.find((g) => g.displayName === 'MatScf')!;
    const matBand = cascadeGroups.find((g) => g.displayName === 'MatBand')!;
    const matDos = cascadeGroups.find((g) => g.displayName === 'MatDos')!;

    expect(findPrimaryStructureNodeForElectronicGroup(matScf, cascadeIndex)?.id).toBe(
      'MatScf/scf',
    );
    expect(findPrimaryStructureNodeForElectronicGroup(matBand, cascadeIndex)?.id).toBe(
      'MatBand/band',
    );
    expect(findPrimaryStructureNodeForElectronicGroup(matDos, cascadeIndex)?.id).toBe(
      'MatDos/dos',
    );

    // 2. Task-first layout: no cross-sample leakage between Sn and Rb
    const taskIndex = scanProjectFiles(
      [
        { path: 'TaskProj/relax/Sn/CONTCAR', size: 800 },
        { path: 'TaskProj/band/Sn/POSCAR', size: 800 },
        { path: 'TaskProj/band/Sn/EIGENVAL', size: 80_000 },
        { path: 'TaskProj/dos/Sn/DOSCAR', size: 250_000 },
        { path: 'TaskProj/band/Rb/POSCAR', size: 800 },
        { path: 'TaskProj/band/Rb/EIGENVAL', size: 80_000 },
        { path: 'TaskProj/dos/Rb/DOSCAR', size: 250_000 },
      ],
      { projectName: 'TaskProj', sourceType: 'folder' },
    );
    const taskGroups = buildElectronicGroups(taskIndex);
    const taskSn = taskGroups.find((g) => g.displayName === 'Sn')!;
    const taskRb = taskGroups.find((g) => g.displayName === 'Rb')!;

    expect(findElectronicGroupForStructureNode(taskGroups, taskIndex, 'relax/Sn')?.id).toBe(
      taskSn.id,
    );
    expect(findPrimaryStructureNodeForElectronicGroup(taskSn, taskIndex)?.id).toBe('relax/Sn');
    expect(findPrimaryStructureNodeForElectronicGroup(taskRb, taskIndex)?.id).toBe('band/Rb');

    // 3. Multi-variant container picks highest-ranked complete primary variant
    const variantIndex = scanProjectFiles(
      [
        { path: 'Study/Sn/relax/CONTCAR', size: 800 },
        { path: 'Study/Sn/band_HSE/EIGENVAL', size: 80_000 },
        { path: 'Study/Sn/band_PBE/EIGENVAL', size: 80_000 },
        { path: 'Study/Sn/dos_PBE/DOSCAR', size: 250_000 },
      ],
      { projectName: 'Study', sourceType: 'folder' },
    );
    const variantGroups = buildElectronicGroups(variantIndex);
    const matchedVariant = findElectronicGroupForStructureNode(
      variantGroups,
      variantIndex,
      'Sn/relax',
    );
    expect(matchedVariant?.displayName).toBe('Sn / PBE');
    expect(findPrimaryStructureNodeForElectronicGroup(matchedVariant, variantIndex)?.id).toBe(
      'Sn/relax',
    );
  });

  it('decouples hasWavecar from hasBand, prevents scf/relax WAVECAR promotion, and binds ResolvedElectronicBundle.wavecar strictly on band groups', () => {
    const index = scanProjectFiles(
      [
        // Material A: scf + relax with WAVECAR only -> must NOT be promoted to Primary band group
        { path: 'UnfoldStudy/ScfOnly/relax/CONTCAR', size: 1200 },
        { path: 'UnfoldStudy/ScfOnly/relax/WAVECAR', size: 300_000_000 },
        { path: 'UnfoldStudy/ScfOnly/scf/POSCAR', size: 1200 },
        { path: 'UnfoldStudy/ScfOnly/scf/OUTCAR', size: 180_000 },
        { path: 'UnfoldStudy/ScfOnly/scf/WAVECAR', size: 400_000_000 },

        // Material B: full band calculation with WAVECAR alongside scf/WAVECAR
        { path: 'UnfoldStudy/SuperBand/relax/CONTCAR', size: 1200 },
        { path: 'UnfoldStudy/SuperBand/scf/POSCAR', size: 1200 },
        { path: 'UnfoldStudy/SuperBand/scf/OUTCAR', size: 180_000 },
        { path: 'UnfoldStudy/SuperBand/scf/WAVECAR', size: 400_000_000 },
        { path: 'UnfoldStudy/SuperBand/band/POSCAR', size: 1200 },
        { path: 'UnfoldStudy/SuperBand/band/EIGENVAL', size: 80_000 },
        { path: 'UnfoldStudy/SuperBand/band/KPOINTS', size: 400, kpointsLineMode: true },
        { path: 'UnfoldStudy/SuperBand/band/WAVECAR', size: 650_000_000 },
        { path: 'UnfoldStudy/SuperBand/dos/DOSCAR', size: 220_000 },

        // Material C: band with known 0-byte WAVECAR -> must not report hasWavecar
        { path: 'UnfoldStudy/EmptyWavecar/band/POSCAR', size: 1200 },
        { path: 'UnfoldStudy/EmptyWavecar/band/EIGENVAL', size: 80_000 },
        { path: 'UnfoldStudy/EmptyWavecar/band/WAVECAR', size: 0, sizeKnown: true },

        // Material D: fast-scan band with unknown-size WAVECAR (size: 0, sizeKnown: false) -> valid
        { path: 'UnfoldStudy/FastScanBand/band/POSCAR', size: 0, sizeKnown: false },
        { path: 'UnfoldStudy/FastScanBand/band/EIGENVAL', size: 0, sizeKnown: false },
        { path: 'UnfoldStudy/FastScanBand/band/WAVECAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'UnfoldStudy', sourceType: 'folder' },
    );

    const groups = buildElectronicGroups(index);

    // ScfOnly has WAVECAR in scf/ and relax/, but zero Primary band group
    const scfOnlyGroups = groups.filter((g) => g.displayName.includes('ScfOnly'));
    expect(scfOnlyGroups.every((g) => g.tier !== 'primary')).toBe(true);
    expect(scfOnlyGroups.every((g) => !g.capabilities.hasBand)).toBe(true);
    expect(scfOnlyGroups.every((g) => !g.capabilities.hasWavecar)).toBe(true);

    // SuperBand binds band/WAVECAR (not scf/WAVECAR) and never leaks WAVECAR into pairedFiles
    const superBand = groups.find((g) => g.displayName === 'SuperBand')!;
    expect(superBand.tier).toBe('primary');
    expect(superBand.capabilities.hasBand).toBe(true);
    expect(superBand.capabilities.hasWavecar).toBe(true);

    const superBundle = resolveElectronicBundleForGroup(index, superBand)!;
    expect(superBundle.wavecar?.nodeId).toBe('SuperBand/band');
    expect(superBundle.wavecar?.entry.relativePath).toBe('SuperBand/band/WAVECAR');
    expect(superBundle.pairedFiles.some((f) => f.entry.name === 'WAVECAR')).toBe(false);

    // Manual override preserves band WAVECAR capability
    const overridden = applyManualGroupOverride(
      superBand,
      { fermiNodeId: 'SuperBand/scf' },
      index,
    );
    expect(overridden.capabilities.hasWavecar).toBe(true);

    // EmptyWavecar rejects known 0-byte WAVECAR
    const emptyWavecarGroup = groups.find((g) => g.displayName === 'EmptyWavecar')!;
    expect(emptyWavecarGroup.capabilities.hasBand).toBe(true);
    expect(emptyWavecarGroup.capabilities.hasWavecar).toBeUndefined();
    const emptyBundle = resolveElectronicBundleForGroup(index, emptyWavecarGroup)!;
    expect(emptyBundle.wavecar).toBeNull();

    // FastScanBand accepts sizeKnown === false WAVECAR
    const fastScanGroup = groups.find((g) => g.displayName === 'FastScanBand')!;
    expect(fastScanGroup.capabilities.hasBand).toBe(true);
    expect(fastScanGroup.capabilities.hasWavecar).toBe(true);
    const fastBundle = resolveElectronicBundleForGroup(index, fastScanGroup)!;
    expect(fastBundle.wavecar?.entry.relativePath).toBe('FastScanBand/band/WAVECAR');

    // Overview tree propagates hasWavecar only on materials whose band group has WAVECAR
    const overview = buildProjectOverviewTree(index, groups);
    const overviewByName = new Map(
      overview.rootNodes
        .filter((node) => node.kind === 'material')
        .map((node) => [node.displayName, node]),
    );
    expect(overviewByName.get('SuperBand')?.capabilities.hasWavecar).toBe(true);
    expect(overviewByName.get('FastScanBand')?.capabilities.hasWavecar).toBe(true);
    expect(overviewByName.get('EmptyWavecar')?.capabilities.hasWavecar).toBeUndefined();
    expect(overviewByName.get('ScfOnly')?.capabilities.hasWavecar).toBeUndefined();
  });
});
