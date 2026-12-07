import { describe, expect, it } from 'vitest';
import { markNodeEmptyContcarFallback } from '../../src/hooks/useProjectWorkspace';
import {
  classifyVaspFileRole,
  collectCalculationNodes,
  collectCalculationNodesByFolderName,
  createMemoryProjectStorage,
  filterProjectTree,
  findProjectNodeById,
  isBlacklistedDirSegment,
  isIgnoredLargeVaspFile,
  isKnownEmptyFile,
  isPotentiallyNonEmptyFile,
  loadPersistedProject,
  savePersistedProject,
  scanProjectFiles,
  updatePersistedProjectUiState,
  type RawProjectFileInput,
} from '../../src/project';

describe('projectScanner (headless VASP calculation tree engine)', () => {
  it('classifies VASP file roles and blacklist rules accurately', () => {
    expect(classifyVaspFileRole('CONTCAR')).toBe('structure');
    expect(classifyVaspFileRole('POSCAR_init')).toBe('structure');
    expect(classifyVaspFileRole('slab.vasp')).toBe('structure');
    expect(classifyVaspFileRole('CsPbBr3.cif')).toBe('structure');
    expect(classifyVaspFileRole('cluster.xyz')).toBe('structure');
    expect(classifyVaspFileRole('DOSCAR')).toBe('electronic');
    expect(classifyVaspFileRole('EIGENVAL')).toBe('electronic');
    expect(classifyVaspFileRole('PROCAR')).toBe('electronic');
    expect(classifyVaspFileRole('vasprun.xml')).toBe('electronic');
    expect(classifyVaspFileRole('OUTCAR')).toBe('energy');
    expect(classifyVaspFileRole('OSZICAR')).toBe('energy');
    expect(classifyVaspFileRole('INCAR')).toBe('config');
    expect(classifyVaspFileRole('KPOINTS')).toBe('config');
    expect(classifyVaspFileRole('POTCAR')).toBe('config');
    expect(classifyVaspFileRole('README.md')).toBe('other');

    expect(isIgnoredLargeVaspFile('WAVECAR')).toBe(true);
    expect(isIgnoredLargeVaspFile('CHGCAR')).toBe(true);
    expect(isIgnoredLargeVaspFile('AECCAR0')).toBe(true);
    expect(isIgnoredLargeVaspFile('AECCAR2')).toBe(true);
    expect(isIgnoredLargeVaspFile('PARCHG.0001.ALLK')).toBe(true);
    expect(isIgnoredLargeVaspFile('LOCPOT')).toBe(true);
    expect(isIgnoredLargeVaspFile('ELFCAR')).toBe(true);
    expect(isIgnoredLargeVaspFile('XDATCAR')).toBe(true);
    expect(isIgnoredLargeVaspFile('POSCAR')).toBe(false);

    expect(isBlacklistedDirSegment('__MACOSX')).toBe(true);
    expect(isBlacklistedDirSegment('.git')).toBe(true);
    expect(isBlacklistedDirSegment('node_modules')).toBe(true);
    expect(isBlacklistedDirSegment('relax')).toBe(false);
  });

  it('unwraps a pure single container folder, preserves nested composite calculations, and retains sourcePath', () => {
    const rawFiles: RawProjectFileInput[] = [
      { path: 'CsPbBr3_Study/Vanilla/CsPbBr3_222/relax/CONTCAR', size: 1820 },
      { path: 'CsPbBr3_Study/Vanilla/CsPbBr3_222/relax/POSCAR', size: 1800 },
      { path: 'CsPbBr3_Study/Vanilla/CsPbBr3_222/relax/OUTCAR', size: 42000 },
      { path: 'CsPbBr3_Study/Vanilla/CsPbBr3_222/relax/round2/CONTCAR', size: 1840 },
      { path: 'CsPbBr3_Study/Vanilla/CsPbBr3_222/relax/round2/INCAR', size: 320 },
      { path: 'CsPbBr3_Study/Doped_Sn/relax/CONTCAR', size: 1850 },
      { path: 'CsPbBr3_Study/Doped_Sn/dos/DOSCAR', size: 220000 },
      { path: 'CsPbBr3_Study/Doped_Sn/dos/EIGENVAL', size: 15000 },
      { path: 'CsPbBr3_Study/Doped_Sn/dos/POSCAR', size: 1850 },
    ];

    const index = scanProjectFiles(rawFiles, {
      projectName: 'archive.zip',
      sourceType: 'zip',
      importedAt: 1700000000000,
    });

    // Unwrapped pure container name replaces archive filename
    expect(index.name).toBe('CsPbBr3_Study');
    expect(index.rootNodes.map((n) => n.name)).toEqual(['Doped_Sn', 'Vanilla']);
    expect(index.calculationCount).toBe(4);

    // Composite nested calculation: both relax and relax/round2 are calculation nodes
    const relaxNode = findProjectNodeById(index.rootNodes, 'Vanilla/CsPbBr3_222/relax')!;
    const round2Node = findProjectNodeById(index.rootNodes, 'Vanilla/CsPbBr3_222/relax/round2')!;
    expect(relaxNode.isCalculation).toBe(true);
    expect(relaxNode.descendantCalculationCount).toBe(2);
    expect(relaxNode.calculation?.primaryStructurePath).toBe(
      'Vanilla/CsPbBr3_222/relax/CONTCAR',
    );
    expect(relaxNode.calculation?.structureFiles[0]?.sourcePath).toBe(
      'CsPbBr3_Study/Vanilla/CsPbBr3_222/relax/CONTCAR',
    );
    expect(relaxNode.calculation?.roleFlags.hasEnergy).toBe(true);

    expect(round2Node.isCalculation).toBe(true);
    expect(round2Node.descendantCalculationCount).toBe(1);
    expect(round2Node.calculation?.roleFlags.hasConfig).toBe(true);

    // DOS + Band role flags
    const dosNode = findProjectNodeById(index.rootNodes, 'Doped_Sn/dos')!;
    expect(dosNode.calculation?.roleFlags.hasDos).toBe(true);
    expect(dosNode.calculation?.roleFlags.hasBand).toBe(true);
    expect(dosNode.calculation?.roleFlags.hasPoscar).toBe(true);

    // Common subfolder summary (>= 2 occurrences)
    expect(index.commonSubfolderNames).toEqual([{ name: 'relax', count: 2 }]);
    expect(collectCalculationNodesByFolderName(index.rootNodes, 'relax')).toHaveLength(2);
    expect(collectCalculationNodes(index.rootNodes)).toHaveLength(4);
  });

  it('keeps single outer wrapper folder when it directly contains calculation files and handles flat root files', () => {
    const singleFolderFiles: RawProjectFileInput[] = [
      { path: 'relax/CONTCAR', size: 1200 },
      { path: 'relax/POSCAR', size: 1200 },
      { path: 'relax/round2/CONTCAR', size: 1210 },
    ];
    const singleIdx = scanProjectFiles(singleFolderFiles, {
      projectName: 'relax.zip',
      sourceType: 'zip',
    });
    expect(singleIdx.rootNodes).toHaveLength(1);
    expect(singleIdx.rootNodes[0]?.name).toBe('relax');
    expect(singleIdx.rootNodes[0]?.isCalculation).toBe(true);
    expect(singleIdx.rootNodes[0]?.descendantCalculationCount).toBe(2);

    const flatRootFiles: RawProjectFileInput[] = [
      { path: 'CONTCAR', size: 1400 },
      { path: 'POSCAR', size: 1380 },
      { path: 'INCAR', size: 220 },
    ];
    const flatIdx = scanProjectFiles(flatRootFiles, {
      projectName: 'SingleRun.zip',
      sourceType: 'zip',
    });
    expect(flatIdx.rootNodes).toHaveLength(1);
    expect(flatIdx.rootNodes[0]?.id).toBe('.');
    expect(flatIdx.rootNodes[0]?.name).toBe('SingleRun');
    expect(flatIdx.rootNodes[0]?.calculation?.primaryStructurePath).toBe('CONTCAR');
  });

  it('elects representative structure by priority and falls back when CONTCAR is 0 bytes', () => {
    const rawFiles: RawProjectFileInput[] = [
      { path: 'study/case_zero_contcar/CONTCAR', size: 0 },
      { path: 'study/case_zero_contcar/POSCAR', size: 1500 },
      { path: 'study/case_vasp/model.vasp', size: 900 },
      { path: 'study/case_vasp/model.cif', size: 1100 },
      { path: 'study/case_cif/cell.cif', size: 1100 },
      { path: 'study/case_cif/cell.xyz', size: 800 },
      { path: 'study/case_xyz/molecule.xyz', size: 600 },
      { path: 'study/case_dos_only/DOSCAR', size: 50000 },
    ];

    const index = scanProjectFiles(rawFiles, {
      projectName: 'study',
      sourceType: 'folder',
    });

    const zeroNode = findProjectNodeById(index.rootNodes, 'case_zero_contcar')!;
    expect(zeroNode.calculation?.primaryStructurePath).toBe('case_zero_contcar/POSCAR');
    expect(zeroNode.calculation?.emptyContcarFallback).toBe(true);
    expect(zeroNode.calculation?.roleFlags.hasContcar).toBe(false);
    expect(zeroNode.calculation?.roleFlags.hasPoscar).toBe(true);
    expect(zeroNode.calculation?.structureFiles.map((f) => f.name)).toEqual([
      'CONTCAR',
      'POSCAR',
    ]);

    expect(findProjectNodeById(index.rootNodes, 'case_vasp')?.calculation?.primaryStructurePath).toBe(
      'case_vasp/model.vasp',
    );
    expect(findProjectNodeById(index.rootNodes, 'case_cif')?.calculation?.primaryStructurePath).toBe(
      'case_cif/cell.cif',
    );
    expect(findProjectNodeById(index.rootNodes, 'case_xyz')?.calculation?.primaryStructurePath).toBe(
      'case_xyz/molecule.xyz',
    );

    const dosOnly = findProjectNodeById(index.rootNodes, 'case_dos_only')!;
    expect(dosOnly.isCalculation).toBe(true);
    expect(dosOnly.calculation?.primaryStructurePath).toBeNull();
    expect(dosOnly.calculation?.roleFlags.hasDos).toBe(true);
  });

  it('filters blacklisted large files and noise, counts ignored large files, and prunes empty subtrees', () => {
    const rawFiles: RawProjectFileInput[] = [
      { path: 'proj/Sn_doped/relax/CONTCAR', size: 1600 },
      { path: 'proj/Sn_doped/relax/WAVECAR', size: 650_000_000 },
      { path: 'proj/Sn_doped/relax/CHGCAR', size: 120_000_000 },
      { path: 'proj/Sn_doped/relax/AECCAR0', size: 40_000_000 },
      { path: 'proj/Sn_doped/relax/PARCHG.0001.ALLK', size: 30_000_000 },
      { path: 'proj/Sn_doped/relax/.DS_Store', size: 6148 },
      { path: 'proj/heavy_only/WAVECAR', size: 500_000_000 },
      { path: 'proj/scripts/plot.py', size: 1200 },
      { path: 'proj/__MACOSX/Sn_doped/relax/._CONTCAR', size: 212 },
      { path: 'proj/.git/HEAD', size: 24 },
      { path: 'proj/node_modules/pkg/index.js', size: 100 },
    ];

    const index = scanProjectFiles(rawFiles, {
      projectName: 'proj.zip',
      sourceType: 'zip',
    });

    expect(index.ignoredLargeFileCount).toBe(5);
    expect(index.calculationCount).toBe(1);
    expect(index.rootNodes.map((n) => n.name)).toEqual(['Sn_doped']);
    expect(findProjectNodeById(index.rootNodes, 'scripts')).toBeNull();
    expect(findProjectNodeById(index.rootNodes, 'heavy_only')).toBeNull();
    expect(findProjectNodeById(index.rootNodes, '__MACOSX')).toBeNull();
  });

  it('filters project trees by keyword and mode while recomputing descendantCalculationCount', () => {
    const rawFiles: RawProjectFileInput[] = [
      { path: 'root/Vanilla/relax/CONTCAR', size: 1600 },
      { path: 'root/Vanilla/dos/DOSCAR', size: 80000 },
      { path: 'root/Doped_Sn/relax/CONTCAR', size: 0 },
      { path: 'root/Doped_Sn/relax/POSCAR', size: 1600 },
      { path: 'root/Doped_Mn/relax/CONTCAR', size: 1620 },
    ];

    const index = scanProjectFiles(rawFiles, {
      projectName: 'root.zip',
      sourceType: 'zip',
    });

    // Mode: has-structure excludes Vanilla/dos (DOSCAR-only)
    const withStruct = filterProjectTree(index.rootNodes, '', 'has-structure');
    expect(collectCalculationNodes(withStruct).map((n) => n.id)).toEqual([
      'Doped_Mn/relax',
      'Doped_Sn/relax',
      'Vanilla/relax',
    ]);
    expect(findProjectNodeById(withStruct, 'Vanilla')?.descendantCalculationCount).toBe(1);

    // Mode: has-contcar excludes Doped_Sn/relax (0-byte CONTCAR) and Vanilla/dos
    const withContcar = filterProjectTree(index.rootNodes, '', 'has-contcar');
    expect(collectCalculationNodes(withContcar).map((n) => n.id)).toEqual([
      'Doped_Mn/relax',
      'Vanilla/relax',
    ]);

    // Keyword on ancestor folder preserves its matching descendants
    const snOnly = filterProjectTree(index.rootNodes, 'doped_sn', 'all');
    expect(snOnly).toHaveLength(1);
    expect(snOnly[0]?.name).toBe('Doped_Sn');
    expect(snOnly[0]?.descendantCalculationCount).toBe(1);
    expect(snOnly[0]?.children[0]?.id).toBe('Doped_Sn/relax');
  });

  it('treats sizeKnown === false files as potentially non-empty and supports deferred 0-byte CONTCAR fallback with meta persistence', async () => {
    expect(isKnownEmptyFile({ size: 0 })).toBe(true);
    expect(isKnownEmptyFile({ size: 0, sizeKnown: true })).toBe(true);
    expect(isKnownEmptyFile({ size: 0, sizeKnown: false })).toBe(false);
    expect(isPotentiallyNonEmptyFile({ size: 0, sizeKnown: false })).toBe(true);
    expect(isPotentiallyNonEmptyFile({ size: 0, sizeKnown: true })).toBe(false);

    // Fast folder scan produces size: 0 with sizeKnown: false -> CONTCAR elected first
    const fastIndex = scanProjectFiles(
      [
        { path: 'Study/Sn/relax/CONTCAR', size: 0, sizeKnown: false },
        { path: 'Study/Sn/relax/POSCAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'Study', sourceType: 'folder', projectId: 'fast-1', importedAt: 1000 },
    );

    const relaxBefore = findProjectNodeById(fastIndex.rootNodes, 'Sn/relax')!;
    expect(relaxBefore.calculation?.primaryStructurePath).toBe('Sn/relax/CONTCAR');
    expect(relaxBefore.calculation?.emptyContcarFallback).toBe(false);
    expect(relaxBefore.calculation?.roleFlags.hasContcar).toBe(true);
    expect(relaxBefore.calculation?.roleFlags.hasPoscar).toBe(true);

    // Persist initial fast index, then simulate discovering 0-byte CONTCAR at open time
    const backend = createMemoryProjectStorage();
    await savePersistedProject(
      {
        index: fastIndex,
        referenceNodeId: null,
        expandedNodeIds: ['Sn'],
        activeNodeId: null,
        groupOverrides: {},
      },
      new Map(),
      { backend, cacheMode: 'handle-lazy' },
    );

    const patchedIndex = markNodeEmptyContcarFallback(
      fastIndex,
      'Sn/relax',
      'Sn/relax/CONTCAR',
      'Sn/relax/POSCAR',
    );
    expect(patchedIndex).not.toBe(fastIndex);

    const relaxAfter = findProjectNodeById(patchedIndex.rootNodes, 'Sn/relax')!;
    expect(relaxAfter.calculation?.primaryStructurePath).toBe('Sn/relax/POSCAR');
    expect(relaxAfter.calculation?.emptyContcarFallback).toBe(true);
    expect(relaxAfter.calculation?.roleFlags.hasContcar).toBe(false);
    expect(relaxAfter.calculation?.roleFlags.hasPoscar).toBe(true);
    const contcarEntry = relaxAfter.calculation?.files.find((f) => f.name === 'CONTCAR');
    expect(contcarEntry?.size).toBe(0);
    expect(contcarEntry?.sizeKnown).toBe(true);

    // Background meta persistence preserves the fallback across reloads
    await updatePersistedProjectUiState({ index: patchedIndex }, { backend });
    const reloaded = await loadPersistedProject({ backend });
    const reloadedRelax = findProjectNodeById(reloaded.state!.index.rootNodes, 'Sn/relax')!;
    expect(reloadedRelax.calculation?.primaryStructurePath).toBe('Sn/relax/POSCAR');
    expect(reloadedRelax.calculation?.emptyContcarFallback).toBe(true);
    expect(reloadedRelax.calculation?.roleFlags.hasContcar).toBe(false);
  });
});
