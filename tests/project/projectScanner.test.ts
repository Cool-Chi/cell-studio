import { describe, expect, it } from 'vitest';
import { markNodeEmptyContcarFallback } from '../../src/hooks/useProjectWorkspace';
import {
  applyCachedFlagsToProjectIndex,
  classifyProjectFileMetadata,
  classifyVaspFileRole,
  collectCalculationNodes,
  collectCalculationNodesByFolderName,
  createMemoryProjectStorage,
  filterProjectTree,
  findProjectNodeById,
  findRawTreeNodeById,
  getPreferredTextPreviewMode,
  isBlacklistedDirSegment,
  isIgnoredLargeVaspFile,
  isKnownEmptyFile,
  isPotentiallyNonEmptyFile,
  isTextViewableFileName,
  isWavecarFile,
  loadPersistedProject,
  planStructureCacheSelection,
  savePersistedProject,
  scanDirectoryHandle,
  scanProjectFiles,
  updatePersistedProjectUiState,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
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
    expect(isWavecarFile('WAVECAR')).toBe(true);
    expect(isWavecarFile('wavecar')).toBe(true);
    expect(isWavecarFile('WAVECAR.bak')).toBe(false);
    expect(isWavecarFile('CHGCAR')).toBe(false);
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

    // WAVECAR is indexed separately onto CalculationBundle.wavecarFile (not counted in ignoredLargeFileCount)
    expect(index.ignoredLargeFileCount).toBe(3);
    expect(index.calculationCount).toBe(1);
    expect(index.rootNodes.map((n) => n.name)).toEqual(['Sn_doped']);
    const snRelax = findProjectNodeById(index.rootNodes, 'Sn_doped/relax')!;
    expect(snRelax.calculation?.roleFlags.hasWavecar).toBe(true);
    expect(snRelax.calculation?.wavecarFile?.relativePath).toBe('Sn_doped/relax/WAVECAR');
    expect(snRelax.calculation?.files.some((f) => f.name === 'WAVECAR')).toBe(false);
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

  it('classifies scientific text/script/config files, tail-preferred outputs, and preserves rawRootNodes alongside pruned rootNodes', () => {
    // Blacklist includes PROOUT and TMPCAR
    expect(isIgnoredLargeVaspFile('PROOUT')).toBe(true);
    expect(isIgnoredLargeVaspFile('TMPCAR')).toBe(true);
    expect(isIgnoredLargeVaspFile('CHG')).toBe(true);
    expect(isIgnoredLargeVaspFile('AECCAR1')).toBe(true);

    // Rich metadata classification + isTextViewable + tail preview preference
    const outcarMeta = classifyProjectFileMetadata('OUTCAR');
    expect(outcarMeta).toEqual({
      role: 'energy',
      fileCategory: 'energy',
      isTextViewable: true,
      preferredPreviewMode: 'tail',
    });
    expect(classifyProjectFileMetadata('OSZICAR')).toEqual({
      role: 'energy',
      fileCategory: 'energy',
      isTextViewable: true,
      preferredPreviewMode: 'tail',
    });
    expect(getPreferredTextPreviewMode('OUTCAR')).toBe('tail');
    expect(getPreferredTextPreviewMode('OSZICAR')).toBe('tail');
    expect(getPreferredTextPreviewMode('INCAR')).toBe('full');

    const viewableCases: Array<[string, string]> = [
      ['INCAR', 'config'],
      ['KPOINTS', 'config'],
      ['POTCAR', 'config'],
      ['vasprun.xml', 'electronic'],
      ['POSCAR_init', 'structure'],
      ['CONTCAR.bak', 'structure'],
      ['cell.cif', 'structure'],
      ['mol.xyz', 'structure'],
      ['submit.slurm', 'script'],
      ['run.pbs', 'script'],
      ['analyze.sh', 'script'],
      ['plot_band.py', 'script'],
      ['README.md', 'document'],
      ['notes.txt', 'document'],
      ['config.json', 'data'],
      ['params.yaml', 'data'],
      ['meta.yml', 'data'],
      ['vasp.log', 'log'],
    ];
    for (const [name, expectedCategory] of viewableCases) {
      const meta = classifyProjectFileMetadata(name);
      expect(meta.fileCategory).toBe(expectedCategory);
      expect(meta.isTextViewable).toBe(true);
      expect(isTextViewableFileName(name)).toBe(true);
    }

    // Non-text binary assets are not marked text-viewable
    expect(isTextViewableFileName('band_preview.png')).toBe(false);
    expect(isTextViewableFileName('wave.h5')).toBe(false);
    expect(classifyProjectFileMetadata('band_preview.png').fileCategory).toBe('other');

    // rawRootNodes retains non-calculation script/doc directories and root files while rootNodes stays pruned
    const index = scanProjectFiles(
      [
        { path: 'README.md', size: 640 },
        { path: 'scripts/plot.py', size: 1200 },
        { path: 'scripts/run.slurm', size: 420 },
        { path: 'Sn/relax/CONTCAR', size: 0 },
        { path: 'Sn/relax/POSCAR', size: 1450 },
        { path: 'Sn/relax/INCAR', size: 310 },
        { path: 'Sn/relax/OSZICAR', size: 1850 },
        { path: 'Sn/relax/OUTCAR', size: 180_000 },
        { path: 'Sn/relax/PROOUT', size: 95_000_000 },
        { path: 'Sn/relax/WAVECAR', size: 600_000_000 },
      ],
      { projectName: 'Study', sourceType: 'folder' },
    );

    // Calculation tree behavior remains backwards-compatible; WAVECAR is isolated onto wavecarFile
    expect(index.ignoredLargeFileCount).toBe(1);
    expect(findProjectNodeById(index.rootNodes, 'scripts')).toBeNull();
    const relaxCalc = findProjectNodeById(index.rootNodes, 'Sn/relax')!;
    expect(relaxCalc.isCalculation).toBe(true);
    expect(relaxCalc.calculation?.primaryStructurePath).toBe('Sn/relax/POSCAR');
    expect(relaxCalc.calculation?.emptyContcarFallback).toBe(true);
    expect(relaxCalc.calculation?.roleFlags.hasWavecar).toBe(true);
    expect(relaxCalc.calculation?.wavecarFile?.relativePath).toBe('Sn/relax/WAVECAR');
    expect(relaxCalc.calculation?.files.some((f) => f.name === 'WAVECAR')).toBe(false);

    // Raw file tree preserves root files, scripts/, and classified file entries, excluding blacklisted giant files
    expect(index.rawRootNodes).toBeDefined();
    const rawRoot = findRawTreeNodeById(index.rawRootNodes!, '.')!;
    expect(rawRoot.files.map((f) => f.name)).toEqual(['README.md']);
    expect(rawRoot.files[0]?.fileCategory).toBe('document');
    expect(rawRoot.files[0]?.isTextViewable).toBe(true);

    const rawScripts = findRawTreeNodeById(index.rawRootNodes!, 'scripts')!;
    expect(rawScripts.files.map((f) => f.name)).toEqual(['plot.py', 'run.slurm']);
    expect(rawScripts.files.every((f) => f.fileCategory === 'script' && f.isTextViewable)).toBe(true);

    const rawRelax = findRawTreeNodeById(index.rawRootNodes!, 'Sn/relax')!;
    const rawRelaxNames = rawRelax.files.map((f) => f.name);
    expect(rawRelaxNames).toEqual(['CONTCAR', 'INCAR', 'OSZICAR', 'OUTCAR', 'POSCAR']);
    expect(rawRelaxNames).not.toContain('PROOUT');
    expect(rawRelaxNames).not.toContain('WAVECAR');
    expect(rawRelax.files.find((f) => f.name === 'OUTCAR')?.preferredPreviewMode).toBe('tail');
    expect(rawRelax.files.find((f) => f.name === 'OSZICAR')?.preferredPreviewMode).toBe('tail');
  });

  it('guarantees zero getFile() calls on blacklisted giant binaries and excluded directories during scanDirectoryHandle', async () => {
    const getFileCalls: string[] = [];

    const makeFileHandle = (
      name: string,
      size: number,
      content = '',
    ): FileSystemFileHandleLike => ({
      kind: 'file',
      name,
      async getFile() {
        getFileCalls.push(name);
        const bytes = new TextEncoder().encode(content);
        return {
          name,
          size,
          lastModified: 1710000000000,
          async text() {
            return content;
          },
          async arrayBuffer() {
            return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          },
          slice(start?: number, end?: number) {
            const sliced = content.slice(start ?? 0, end ?? content.length);
            const slicedBytes = new TextEncoder().encode(sliced);
            return {
              async text() {
                return sliced;
              },
              async arrayBuffer() {
                return slicedBytes.buffer.slice(
                  slicedBytes.byteOffset,
                  slicedBytes.byteOffset + slicedBytes.byteLength,
                );
              },
            };
          },
        };
      },
    });

    const makeDirHandle = (
      name: string,
      entriesList: Array<FileSystemDirectoryHandleLike | FileSystemFileHandleLike>,
    ): FileSystemDirectoryHandleLike => {
      const entryMap = new Map(entriesList.map((entry) => [entry.name, entry]));
      return {
        kind: 'directory',
        name,
        async *entries() {
          for (const entry of entriesList) {
            yield [entry.name, entry];
          }
        },
        async getDirectoryHandle(childName: string) {
          const found = entryMap.get(childName);
          if (!found || found.kind !== 'directory') {
            throw new Error(`Directory not found: ${childName}`);
          }
          return found;
        },
        async getFileHandle(childName: string) {
          const found = entryMap.get(childName);
          if (!found || found.kind !== 'file') {
            throw new Error(`File not found: ${childName}`);
          }
          return found;
        },
      };
    };

    const giantBlacklistedNames = [
      'WAVECAR',
      'CHGCAR',
      'CHG',
      'AECCAR0',
      'AECCAR1',
      'AECCAR2',
      'LOCPOT',
      'ELFCAR',
      'PROOUT',
      'TMPCAR',
    ];

    const rootHandle = makeDirHandle('VASP_Bench', [
      makeDirHandle('Sn', [
        makeDirHandle('relax', [
          makeFileHandle('CONTCAR', 1200, 'Sn\n1.0\n'),
          makeFileHandle('POSCAR', 1180, 'Sn\n1.0\n'),
          makeFileHandle('INCAR', 256, 'ENCUT = 520\n'),
          makeFileHandle('OUTCAR', 180_000, 'E-fermi : 2.10\n'),
          makeFileHandle('OSZICAR', 1400, '1 F= -12.3\n'),
          ...giantBlacklistedNames.map((name) => makeFileHandle(name, 500_000_000)),
        ]),
      ]),
      makeDirHandle('scripts', [
        makeFileHandle('submit.slurm', 380, '#!/bin/bash\n'),
        makeFileHandle('parse.py', 950, 'print("ok")\n'),
      ]),
      makeDirHandle('__MACOSX', [makeFileHandle('._POSCAR', 212)]),
      makeDirHandle('.git', [makeFileHandle('HEAD', 24)]),
      makeDirHandle('node_modules', [makeFileHandle('index.js', 512)]),
    ]);

    const result = await scanDirectoryHandle(rootHandle, {
      projectId: 'dir-blacklist-check',
      probePaths: [
        'Sn/relax/CONTCAR',
        ...giantBlacklistedNames.map((name) => `Sn/relax/${name}`),
      ],
    });

    // Strictly ZERO getFile() calls on any giant binary or excluded directory file
    for (const forbidden of [...giantBlacklistedNames, '._POSCAR', 'HEAD', 'index.js']) {
      expect(getFileCalls).not.toContain(forbidden);
    }
    expect(getFileCalls).toContain('CONTCAR');

    // WAVECAR is isolated onto bundle.wavecarFile (not ignoredLargeFileCount) while still guaranteeing 0 getFile() calls
    expect(result.ignoredLargeFileCount).toBe(giantBlacklistedNames.length - 1);
    expect(result.index.ignoredLargeFileCount).toBe(giantBlacklistedNames.length - 1);
    const rawFilePaths = result.rawFiles.map((f) => f.path);
    expect(rawFilePaths).toContain('Sn/relax/CONTCAR');
    expect(rawFilePaths).toContain('scripts/submit.slurm');
    expect(rawFilePaths).toContain('Sn/relax/WAVECAR');
    expect(rawFilePaths).not.toContain('Sn/relax/PROOUT');

    const rawWavecar = result.rawFiles.find((f) => f.path === 'Sn/relax/WAVECAR');
    expect(rawWavecar).toEqual({
      path: 'Sn/relax/WAVECAR',
      size: 0,
      sizeKnown: false,
    });
    const scannedRelax = findProjectNodeById(result.index.rootNodes, 'Sn/relax')!;
    expect(scannedRelax.calculation?.roleFlags.hasWavecar).toBe(true);
    expect(scannedRelax.calculation?.wavecarFile?.relativePath).toBe('Sn/relax/WAVECAR');
    expect(scannedRelax.calculation?.wavecarFile?.sizeKnown).toBe(false);
    expect(scannedRelax.calculation?.files.some((f) => f.name === 'WAVECAR')).toBe(false);
    expect(
      findRawTreeNodeById(result.index.rawRootNodes!, 'Sn/relax')?.files.some(
        (f) => f.name === 'WAVECAR',
      ),
    ).toBe(false);

    // Excluded directories never appear in either rootNodes or rawRootNodes
    expect(findRawTreeNodeById(result.index.rawRootNodes!, '__MACOSX')).toBeNull();
    expect(findRawTreeNodeById(result.index.rawRootNodes!, '.git')).toBeNull();
    expect(findRawTreeNodeById(result.index.rawRootNodes!, 'node_modules')).toBeNull();
    expect(findRawTreeNodeById(result.index.rawRootNodes!, 'scripts')?.files.map((f) => f.name)).toEqual([
      'parse.py',
      'submit.slurm',
    ]);
  });

  it('isolates WAVECAR from bundle.files, rawRootNodes, and IDB cache planning while pruning WAVECAR-only directories', () => {
    const index = scanProjectFiles(
      [
        { path: 'Study/MatA/band/POSCAR', size: 1100 },
        { path: 'Study/MatA/band/EIGENVAL', size: 80_000 },
        { path: 'Study/MatA/band/WAVECAR', size: 0, sizeKnown: false },
        { path: 'Study/OrphanWavecar/WAVECAR', size: 420_000_000 },
      ],
      { projectName: 'Study', sourceType: 'folder' },
    );

    expect(index.ignoredLargeFileCount).toBe(0);
    expect(findProjectNodeById(index.rootNodes, 'OrphanWavecar')).toBeNull();
    expect(findRawTreeNodeById(index.rawRootNodes!, 'OrphanWavecar')).toBeNull();

    const bandNode = findProjectNodeById(index.rootNodes, 'MatA/band')!;
    expect(bandNode.calculation?.roleFlags.hasWavecar).toBe(true);
    expect(bandNode.calculation?.wavecarFile?.relativePath).toBe('MatA/band/WAVECAR');
    expect(bandNode.calculation?.wavecarFile?.sourcePath).toBe('Study/MatA/band/WAVECAR');
    expect(bandNode.calculation?.wavecarFile?.sizeKnown).toBe(false);
    expect(bandNode.calculation?.files.some((f) => f.name === 'WAVECAR')).toBe(false);
    expect(
      findRawTreeNodeById(index.rawRootNodes!, 'MatA/band')?.files.some((f) => f.name === 'WAVECAR'),
    ).toBe(false);

    // WAVECAR must NEVER be selected for IndexedDB file caching in any mode
    for (const cacheMode of ['full', 'handle-light', 'handle-lazy'] as const) {
      const plan = planStructureCacheSelection(index, { cacheMode });
      expect(plan.selectedPaths.has('MatA/band/WAVECAR')).toBe(false);
    }
  });

  it('strictly excludes OUTCAR, PROCAR, POTCAR, INCAR, scripts, and logs from IndexedDB cache planning and syncs cached flags onto rawRootNodes', () => {
    const index = scanProjectFiles(
      [
        { path: 'README.md', size: 800 },
        { path: 'scripts/plot.py', size: 1200 },
        { path: 'scripts/run.slurm', size: 420 },
        { path: 'Sn/band/POSCAR', size: 1100 },
        { path: 'Sn/band/CONTCAR', size: 1150 },
        { path: 'Sn/band/INCAR', size: 320 },
        { path: 'Sn/band/POTCAR', size: 420_000 },
        { path: 'Sn/band/KPOINTS', size: 300, kpointsLineMode: true },
        { path: 'Sn/band/EIGENVAL', size: 85_000 },
        { path: 'Sn/band/DOSCAR', size: 180_000 },
        { path: 'Sn/band/PROCAR', size: 1_500_000 },
        { path: 'Sn/band/OUTCAR', size: 220_000 },
        { path: 'Sn/band/OSZICAR', size: 2400 },
        { path: 'Sn/band/vasp.log', size: 6400 },
      ],
      { projectName: 'Study', sourceType: 'folder' },
    );

    const fullPlan = planStructureCacheSelection(index, { cacheMode: 'full' });
    const fullPaths = Array.from(fullPlan.selectedPaths).sort();
    expect(fullPaths).toEqual([
      'Sn/band/CONTCAR',
      'Sn/band/DOSCAR',
      'Sn/band/EIGENVAL',
      'Sn/band/KPOINTS',
      'Sn/band/POSCAR',
    ]);

    for (const forbidden of [
      'Sn/band/OUTCAR',
      'Sn/band/PROCAR',
      'Sn/band/POTCAR',
      'Sn/band/INCAR',
      'Sn/band/OSZICAR',
      'Sn/band/vasp.log',
      'scripts/plot.py',
      'scripts/run.slurm',
      'README.md',
    ]) {
      expect(fullPlan.selectedPaths.has(forbidden)).toBe(false);
    }

    const lightPlan = planStructureCacheSelection(index, { cacheMode: 'handle-light' });
    expect(Array.from(lightPlan.selectedPaths).sort()).toEqual([
      'Sn/band/CONTCAR',
      'Sn/band/POSCAR',
    ]);

    const lazyPlan = planStructureCacheSelection(index, { cacheMode: 'handle-lazy' });
    expect(lazyPlan.selected).toHaveLength(0);

    // applyCachedFlagsToProjectIndex immutably syncs cached flags onto both rootNodes and rawRootNodes
    const flagged = applyCachedFlagsToProjectIndex(index, fullPlan.selectedPaths);
    expect(flagged).not.toBe(index);
    const rawBand = findRawTreeNodeById(flagged.rawRootNodes!, 'Sn/band')!;
    expect(rawBand.files.find((f) => f.name === 'CONTCAR')?.cached).toBe(true);
    expect(rawBand.files.find((f) => f.name === 'OUTCAR')?.cached).toBe(false);
    expect(rawBand.files.find((f) => f.name === 'PROCAR')?.cached).toBe(false);
  });
});
