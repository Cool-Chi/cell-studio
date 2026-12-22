import { describe, expect, it } from 'vitest';
import {
  buildElectronicGroups,
  buildProjectOverviewTree,
  collectOverviewFolderIds,
  collectOverviewMaterials,
  compactOverviewNodes,
  filterOverviewTree,
  getInitialExpandedOverviewFolderIds,
  scanProjectFiles,
  type OverviewFolderNode,
  type OverviewMaterialNode,
  type OverviewTreeNode,
  type RawProjectFileInput,
} from '../../src/project';

function findOverviewNode(
  nodes: readonly OverviewTreeNode[],
  predicate: (node: OverviewTreeNode) => boolean,
): OverviewTreeNode | null {
  for (const node of nodes) {
    if (predicate(node)) return node;
    if (node.kind === 'folder') {
      const found = findOverviewNode(node.children, predicate);
      if (found) return found;
    }
  }
  return null;
}

describe('overviewTreeBuilder (headless overview hierarchy tree + Compact Folders)', () => {
  it('fuses electronic groups, pure 3D structure containers, conv/test subtrees, and bulk auxiliary groups', () => {
    const rawFiles: RawProjectFileInput[] = [
      // 1. Complete electronic material (band + dos + scf + relax + conv + test)
      { path: 'Study/CsPbBr3/relax/CONTCAR', size: 1200 },
      { path: 'Study/CsPbBr3/relax/POSCAR', size: 1180 },
      { path: 'Study/CsPbBr3/scf/POSCAR', size: 1200 },
      { path: 'Study/CsPbBr3/scf/OUTCAR', size: 110_000 },
      { path: 'Study/CsPbBr3/band/POSCAR', size: 1200 },
      { path: 'Study/CsPbBr3/band/EIGENVAL', size: 88_000 },
      { path: 'Study/CsPbBr3/band/PROCAR', size: 4_200_000 },
      { path: 'Study/CsPbBr3/band/KPOINTS', size: 320, kpointsLineMode: true },
      { path: 'Study/CsPbBr3/dos/POSCAR', size: 1200 },
      { path: 'Study/CsPbBr3/dos/DOSCAR', size: 360_000 },
      { path: 'Study/CsPbBr3/conv/encut_500/POSCAR', size: 1180 },
      { path: 'Study/CsPbBr3/conv/encut_500/OUTCAR', size: 65_000 },
      { path: 'Study/CsPbBr3/test/kmesh_444/CONTCAR', size: 1190 },
      { path: 'Study/CsPbBr3/test/kmesh_444/OUTCAR', size: 50_000 },

      // 2. Pure 3D material with sibling relax + scf stages (must merge into 1 material)
      { path: 'Study/Pure3D_MoS2/relax/CONTCAR', size: 950 },
      { path: 'Study/Pure3D_MoS2/relax/POSCAR', size: 940 },
      { path: 'Study/Pure3D_MoS2/scf/POSCAR', size: 950 },
      { path: 'Study/Pure3D_MoS2/scf/OUTCAR', size: 95_000 },

      // 3. Standalone CIF & XYZ pure 3D folders
      { path: 'Study/CifLib/Si_diamond/si.cif', size: 1400 },
      { path: 'Study/XyzLib/H2O/water.xyz', size: 320 },

      // 4. ADR-040 auxiliary bulk group (default VASP DOSCAR/EIGENVAL)
      { path: 'Study/bulk/Cs/POSCAR', size: 600 },
      { path: 'Study/bulk/Cs/CONTCAR', size: 610 },
      { path: 'Study/bulk/Cs/DOSCAR', size: 80_000 },
      { path: 'Study/bulk/Cs/EIGENVAL', size: 40_000 },
    ];

    const index = scanProjectFiles(rawFiles, {
      projectName: 'Study',
      sourceType: 'folder',
    });
    const groups = buildElectronicGroups(index);
    const tree = buildProjectOverviewTree(index, groups);

    expect(tree.primaryMaterialCount).toBe(4);
    expect(tree.auxiliaryMaterialCount).toBe(3);
    expect(tree.totalMaterialCount).toBe(7);

    const allMaterials = collectOverviewMaterials(tree);
    const csPbBr3 = allMaterials.find((m) => m.name === 'CsPbBr3')!;
    expect(csPbBr3).toBeDefined();
    expect(csPbBr3.isAuxiliary).toBe(false);
    expect(csPbBr3.electronicGroupId).not.toBeNull();
    expect(csPbBr3.primaryStructureNodeId).toBe('CsPbBr3/relax');
    expect(csPbBr3.primaryStructurePath).toBe('CsPbBr3/relax/CONTCAR');
    expect(csPbBr3.structureCandidates.map((f) => f.name)).toEqual(['CONTCAR', 'POSCAR']);
    expect(csPbBr3.emptyContcarFallback).toBe(false);
    expect(csPbBr3.capabilities).toEqual({
      has3D: true,
      hasBand: true,
      hasDos: true,
      hasProcar: true,
    });

    // Pure 3D relax + scf merged into a single material without electronicGroupId
    const mos2 = allMaterials.find((m) => m.name === 'Pure3D_MoS2')!;
    expect(mos2).toBeDefined();
    expect(mos2.isAuxiliary).toBe(false);
    expect(mos2.electronicGroupId).toBeNull();
    expect(mos2.primaryStructureNodeId).toBe('Pure3D_MoS2/relax');
    expect(mos2.primaryStructurePath).toBe('Pure3D_MoS2/relax/CONTCAR');
    expect(mos2.structureCandidates.map((f) => f.name)).toEqual(['CONTCAR', 'POSCAR']);
    expect(mos2.capabilities).toEqual({
      has3D: true,
      hasBand: false,
      hasDos: false,
      hasProcar: false,
    });
    expect(mos2.memberNodeIds).toContain('Pure3D_MoS2/relax');
    expect(mos2.memberNodeIds).toContain('Pure3D_MoS2/scf');

    // Standalone CIF & XYZ materials
    const si = allMaterials.find((m) => m.name === 'Si_diamond')!;
    expect(si.primaryStructurePath).toBe('CifLib/Si_diamond/si.cif');
    expect(si.capabilities).toEqual({ has3D: true, hasBand: false, hasDos: false, hasProcar: false });
    expect(si.isAuxiliary).toBe(false);

    const h2o = allMaterials.find((m) => m.name === 'H2O')!;
    expect(h2o.primaryStructurePath).toBe('XyzLib/H2O/water.xyz');
    expect(h2o.isAuxiliary).toBe(false);

    // Auxiliary items: conv/encut_500, test/kmesh_444, and bulk/Cs
    const auxMaterials = allMaterials.filter((m) => m.isAuxiliary);
    expect(auxMaterials.map((m) => m.relativePath).sort()).toEqual([
      'CsPbBr3/conv/encut_500',
      'CsPbBr3/test/kmesh_444',
      'bulk/Cs',
    ]);
    const bulkCs = auxMaterials.find((m) => m.relativePath === 'bulk/Cs')!;
    expect(bulkCs.electronicGroupId).not.toBeNull();
    expect(bulkCs.capabilities.has3D).toBe(true);
    expect(bulkCs.capabilities.hasDos).toBe(true);

    // Toggling showAuxiliary: false hides conv, test, and bulk cleanly
    const primaryOnly = filterOverviewTree(tree, { showAuxiliary: false });
    expect(primaryOnly.totalMaterialCount).toBe(4);
    expect(primaryOnly.auxiliaryMaterialCount).toBe(0);
    expect(collectOverviewMaterials(primaryOnly).map((m) => m.name).sort()).toEqual([
      'CsPbBr3',
      'H2O',
      'Pure3D_MoS2',
      'Si_diamond',
    ]);
    expect(findOverviewNode(primaryOnly.rootNodes, (n) => n.relativePath.includes('conv'))).toBeNull();
    expect(findOverviewNode(primaryOnly.rootNodes, (n) => n.relativePath.includes('test'))).toBeNull();
    expect(findOverviewNode(primaryOnly.rootNodes, (n) => n.relativePath.includes('bulk'))).toBeNull();
  });

  it('expands multi-variant containers into a folder with sibling variant materials sharing 0-byte CONTCAR fallback', () => {
    const index = scanProjectFiles(
      [
        { path: 'Study/Sn/relax/CONTCAR', size: 0 },
        { path: 'Study/Sn/relax/POSCAR', size: 1120 },
        { path: 'Study/Sn/scf/OUTCAR', size: 120_000 },
        { path: 'Study/Sn/band_PBE/EIGENVAL', size: 90_000 },
        { path: 'Study/Sn/dos_PBE/DOSCAR', size: 320_000 },
        { path: 'Study/Sn/band_HSE/EIGENVAL', size: 95_000 },
        { path: 'Study/Sn/band_HSE/PROCAR', size: 3_100_000 },
        { path: 'Study/Sn/scf_HSE/OUTCAR', size: 150_000 },
      ],
      { projectName: 'Study', sourceType: 'folder' },
    );

    const tree = buildProjectOverviewTree(index);
    expect(tree.totalMaterialCount).toBe(2);
    expect(tree.rootNodes).toHaveLength(1);

    const snFolder = tree.rootNodes[0] as OverviewFolderNode;
    expect(snFolder.kind).toBe('folder');
    expect(snFolder.id).toBe('folder::Sn');
    expect(snFolder.name).toBe('Sn');
    expect(snFolder.children).toHaveLength(2);

    const variants = snFolder.children as OverviewMaterialNode[];
    expect(variants.map((v) => v.name)).toEqual(['HSE', 'PBE']);

    const hse = variants.find((v) => v.name === 'HSE')!;
    const pbe = variants.find((v) => v.name === 'PBE')!;

    // Both share Sn/relax with 0-byte CONTCAR fallback to POSCAR
    for (const variant of [hse, pbe]) {
      expect(variant.primaryStructureNodeId).toBe('Sn/relax');
      expect(variant.primaryStructurePath).toBe('Sn/relax/POSCAR');
      expect(variant.emptyContcarFallback).toBe(true);
      expect(variant.structureCandidates.map((f) => f.name)).toEqual(['CONTCAR', 'POSCAR']);
      expect(variant.isAuxiliary).toBe(false);
    }

    expect(pbe.capabilities).toEqual({
      has3D: true,
      hasBand: true,
      hasDos: true,
      hasProcar: false,
    });
    expect(hse.capabilities).toEqual({
      has3D: true,
      hasBand: true,
      hasDos: false,
      hasProcar: true,
    });

    // Variant memberNodeIds do not cross-pollute each other's band/dos stages
    expect(pbe.memberNodeIds).toContain('Sn/band_PBE');
    expect(pbe.memberNodeIds).toContain('Sn/dos_PBE');
    expect(pbe.memberNodeIds).not.toContain('Sn/band_HSE');
    expect(hse.memberNodeIds).toContain('Sn/band_HSE');
    expect(hse.memberNodeIds).not.toContain('Sn/band_PBE');
  });

  it('handles root boundary topologies: flat single material at root and unwrapped root stage folders', () => {
    // 1. Flat single material directly at root (.)
    const flatIndex = scanProjectFiles(
      [
        { path: 'CONTCAR', size: 1400 },
        { path: 'POSCAR', size: 1380 },
        { path: 'INCAR', size: 220 },
      ],
      { projectName: 'SingleCrystal.zip', sourceType: 'zip' },
    );
    const flatTree = buildProjectOverviewTree(flatIndex);
    expect(flatTree.totalMaterialCount).toBe(1);
    expect(flatTree.rootNodes).toHaveLength(1);
    const flatMat = flatTree.rootNodes[0] as OverviewMaterialNode;
    expect(flatMat.kind).toBe('material');
    expect(flatMat.name).toBe('SingleCrystal');
    expect(flatMat.relativePath).toBe('');
    expect(flatMat.primaryStructureNodeId).toBe('.');
    expect(flatMat.primaryStructurePath).toBe('CONTCAR');
    expect(flatMat.structureCandidates.map((f) => f.name)).toEqual(['CONTCAR', 'POSCAR']);

    // 2. Unwrapped pure 3D root stage folders (relax + scf + root POSCAR) -> single merged material
    const unwrappedPure3D = scanProjectFiles(
      [
        { path: 'POSCAR', size: 1100 },
        { path: 'relax/CONTCAR', size: 1150 },
        { path: 'scf/POSCAR', size: 1150 },
        { path: 'scf/OUTCAR', size: 80_000 },
      ],
      { projectName: 'UnwrappedPure3D', sourceType: 'folder' },
    );
    const unwrappedTree = buildProjectOverviewTree(unwrappedPure3D);
    expect(unwrappedTree.totalMaterialCount).toBe(1);
    expect(unwrappedTree.rootNodes).toHaveLength(1);
    const unwrappedMat = unwrappedTree.rootNodes[0] as OverviewMaterialNode;
    expect(unwrappedMat.kind).toBe('material');
    expect(unwrappedMat.name).toBe('UnwrappedPure3D');
    expect(unwrappedMat.primaryStructureNodeId).toBe('relax');
    expect(unwrappedMat.primaryStructurePath).toBe('relax/CONTCAR');
    expect(unwrappedMat.memberNodeIds).toContain('.');
    expect(unwrappedMat.memberNodeIds).toContain('relax');
    expect(unwrappedMat.memberNodeIds).toContain('scf');

    // 3. Unwrapped root electronic stages (band + dos + relax + root POSCAR) -> single electronic material
    const unwrappedElec = scanProjectFiles(
      [
        { path: 'POSCAR', size: 1100 },
        { path: 'relax/CONTCAR', size: 1150 },
        { path: 'band/EIGENVAL', size: 75_000 },
        { path: 'dos/DOSCAR', size: 220_000 },
      ],
      { projectName: 'UnwrappedElec', sourceType: 'zip' },
    );
    const unwrappedElecTree = buildProjectOverviewTree(unwrappedElec);
    expect(unwrappedElecTree.totalMaterialCount).toBe(1);
    const elecMat = unwrappedElecTree.rootNodes[0] as OverviewMaterialNode;
    expect(elecMat.kind).toBe('material');
    expect(elecMat.name).toBe('UnwrappedElec');
    expect(elecMat.electronicGroupId).not.toBeNull();
    expect(elecMat.capabilities.hasBand).toBe(true);
    expect(elecMat.capabilities.hasDos).toBe(true);
  });

  it('applies Compact Folders to single-chain pure directories without collapsing forks or mixed material folders', () => {
    const index = scanProjectFiles(
      [
        // Single-chain pure folder: Lab -> 2D -> TMD -> (MoS2, WS2) => compacts to "Lab / 2D / TMD"
        { path: 'Proj/Lab/2D/TMD/MoS2/relax/CONTCAR', size: 900 },
        { path: 'Proj/Lab/2D/TMD/WS2/relax/CONTCAR', size: 910 },

        // Forked directory: ForkRoot -> BranchA/MatA and ForkRoot -> BranchB/SubB/MatB
        // ForkRoot must NOT collapse; BranchB -> SubB MUST collapse to "BranchB / SubB"
        { path: 'Proj/ForkRoot/BranchA/MatA/POSCAR', size: 800 },
        { path: 'Proj/ForkRoot/BranchB/SubB/MatB/POSCAR', size: 810 },

        // Mixed directory: MixedDir has direct material DirectMat AND 1 subfolder SubOnly/Deep/NestedMat
        // MixedDir must NOT collapse; SubOnly -> Deep MUST collapse to "SubOnly / Deep"
        { path: 'Proj/MixedDir/DirectMat/POSCAR', size: 820 },
        { path: 'Proj/MixedDir/SubOnly/Deep/NestedMat/POSCAR', size: 830 },
      ],
      { projectName: 'Proj', sourceType: 'folder' },
    );

    const tree = buildProjectOverviewTree(index);
    expect(tree.rootNodes.map((n) => n.name)).toEqual([
      'ForkRoot',
      'Lab / 2D / TMD',
      'MixedDir',
    ]);

    // 1. Single-chain pure directory collapses with stable terminal ID
    const labCompacted = tree.rootNodes.find((n) => n.id === 'folder::Lab/2D/TMD') as OverviewFolderNode;
    expect(labCompacted).toBeDefined();
    expect(labCompacted.name).toBe('Lab / 2D / TMD');
    expect(labCompacted.relativePath).toBe('Lab/2D/TMD');
    expect(labCompacted.segments).toEqual(['Lab', '2D', 'TMD']);
    expect(labCompacted.compactedPaths).toEqual(['Lab', 'Lab/2D', 'Lab/2D/TMD']);
    expect(labCompacted.children.map((c) => c.name)).toEqual(['MoS2', 'WS2']);

    // 2. Forked root stays uncompacted, while single-chain child BranchB/SubB compacts
    const forkRoot = tree.rootNodes.find((n) => n.id === 'folder::ForkRoot') as OverviewFolderNode;
    expect(forkRoot.name).toBe('ForkRoot');
    expect(forkRoot.children.map((c) => c.name)).toEqual(['BranchA', 'BranchB / SubB']);
    const branchB = forkRoot.children[1] as OverviewFolderNode;
    expect(branchB.id).toBe('folder::ForkRoot/BranchB/SubB');
    expect(branchB.segments).toEqual(['BranchB', 'SubB']);

    // 3. Mixed directory holding both direct material and a single subfolder stays uncompacted
    const mixedDir = tree.rootNodes.find((n) => n.id === 'folder::MixedDir') as OverviewFolderNode;
    expect(mixedDir.name).toBe('MixedDir');
    expect(mixedDir.children.map((c) => c.name)).toEqual(['SubOnly / Deep', 'DirectMat']);
    const subOnlyDeep = mixedDir.children[0] as OverviewFolderNode;
    expect(subOnlyDeep.id).toBe('folder::MixedDir/SubOnly/Deep');

    // Compact pass is idempotent
    const recompacted = compactOverviewNodes(tree.rootNodes);
    expect(recompacted.map((n) => n.id)).toEqual(tree.rootNodes.map((n) => n.id));
    expect(recompacted.map((n) => n.name)).toEqual(tree.rootNodes.map((n) => n.name));

    // Depth-0 initial expansion: multiple top-level folders (no single root wrapper) start all collapsed
    const initialExpanded = getInitialExpandedOverviewFolderIds(tree);
    expect(initialExpanded).toEqual([]);
    expect(initialExpanded).not.toContain('folder::ForkRoot');
    expect(initialExpanded).not.toContain('folder::Lab/2D/TMD');
    expect(initialExpanded).not.toContain('folder::MixedDir');

    // Depth-1 expansion includes depth-0 and direct child folders
    const depth1Expanded = getInitialExpandedOverviewFolderIds(tree, 1);
    expect(depth1Expanded).toContain('folder::ForkRoot');
    expect(depth1Expanded).toContain('folder::ForkRoot/BranchB/SubB');
    expect(depth1Expanded).toContain('folder::MixedDir/SubOnly/Deep');
  });

  it('filters overview tree by material name, path, or structure filename while retaining ancestor chain and re-compacting', () => {
    const index = scanProjectFiles(
      [
        { path: 'Repo/Perovskite/Halide/CsPbBr3/relax/CONTCAR', size: 1200 },
        { path: 'Repo/Perovskite/Halide/CsPbI3/relax/custom_cell.cif', size: 1300 },
        { path: 'Repo/Perovskite/conv/kmesh/POSCAR', size: 900 },
        { path: 'Repo/Oxide/SrTiO3/POSCAR', size: 950 },
      ],
      { projectName: 'Repo', sourceType: 'folder' },
    );

    const tree = buildProjectOverviewTree(index);
    // Before hiding auxiliary, Perovskite has Halide + conv, so Perovskite does NOT compact
    expect(tree.rootNodes.map((n) => n.name)).toEqual(['Oxide', 'Perovskite']);

    // Hiding auxiliary removes conv, allowing Perovskite -> Halide to re-compact dynamically
    const noAux = filterOverviewTree(tree, { showAuxiliary: false });
    expect(noAux.rootNodes.map((n) => n.name)).toEqual(['Oxide', 'Perovskite / Halide']);
    expect(noAux.rootNodes[1]?.id).toBe('folder::Perovskite/Halide');

    // Search by structure filename retains ancestor chain
    const byCif = filterOverviewTree(tree, { query: 'custom_cell.cif', showAuxiliary: false });
    expect(byCif.totalMaterialCount).toBe(1);
    expect(byCif.rootNodes).toHaveLength(1);
    expect(byCif.rootNodes[0]?.kind).toBe('folder');
    expect(byCif.rootNodes[0]?.id).toBe('folder::Perovskite/Halide');
    expect(collectOverviewMaterials(byCif).map((m) => m.name)).toEqual(['CsPbI3']);
    expect(collectOverviewFolderIds(byCif)).toEqual(['folder::Perovskite/Halide']);

    // Search by material name (case-insensitive)
    const byName = filterOverviewTree(tree, { query: 'srtio3' });
    expect(byName.totalMaterialCount).toBe(1);
    expect(byName.rootNodes[0]?.id).toBe('folder::Oxide');
    expect(collectOverviewMaterials(byName)[0]?.name).toBe('SrTiO3');

    // Empty search + showAuxiliary: true returns original tree reference
    expect(filterOverviewTree(tree, { query: '   ', showAuxiliary: true })).toBe(tree);
  });

  it('expands only a single depth-0 root folder by default, keeping nested subfolders collapsed, and defaults to collapsed without a single root wrapper', () => {
    // Case A: Single depth-0 root folder wrapper (e.g. ParentFolder with a top-level note/script
    // and nested Sub1/Sub2/Sub3 subfolders) -> expands ONLY depth-0 ParentFolder, keeping Sub1/2/3 collapsed.
    const singleRootIndex = scanProjectFiles(
      [
        { path: 'ParentFolder/README.txt', size: 64 },
        { path: 'ParentFolder/Sub1/Mat1/POSCAR', size: 900 },
        { path: 'ParentFolder/Sub2/Mat2/CONTCAR', size: 950 },
        { path: 'ParentFolder/Sub3/Mat3/POSCAR', size: 920 },
      ],
      { projectName: 'ParentFolder', sourceType: 'folder' },
    );
    const singleRootTree = buildProjectOverviewTree(singleRootIndex);
    expect(singleRootTree.rootNodes).toHaveLength(1);
    expect(singleRootTree.rootNodes[0]?.kind).toBe('folder');
    expect(singleRootTree.rootNodes[0]?.id).toBe('folder::ParentFolder');

    const singleRootExpanded = getInitialExpandedOverviewFolderIds(singleRootTree);
    expect(singleRootExpanded).toEqual(['folder::ParentFolder']);
    expect(singleRootExpanded).not.toContain('folder::ParentFolder/Sub1');
    expect(singleRootExpanded).not.toContain('folder::ParentFolder/Sub2');
    expect(singleRootExpanded).not.toContain('folder::ParentFolder/Sub3');

    // Case B: Unwrapped sibling subfolders at depth 0 (ParentFolder -> Sub1/Sub2/Sub3) -> all collapsed
    const unwrappedSubfoldersIndex = scanProjectFiles(
      [
        { path: 'ParentFolder/Sub1/Mat1/POSCAR', size: 900 },
        { path: 'ParentFolder/Sub2/Mat2/CONTCAR', size: 950 },
        { path: 'ParentFolder/Sub3/Mat3/POSCAR', size: 920 },
      ],
      { projectName: 'ParentFolder', sourceType: 'folder' },
    );
    const unwrappedTree = buildProjectOverviewTree(unwrappedSubfoldersIndex);
    expect(unwrappedTree.rootNodes.map((n) => n.name)).toEqual(['Sub1', 'Sub2', 'Sub3']);
    expect(getInitialExpandedOverviewFolderIds(unwrappedTree)).toEqual([]);

    // Case C: Root-level material alongside a top-level folder -> not a single root folder -> []
    const mixedRootIndex = scanProjectFiles(
      [
        { path: 'ParentFolder/DirectMat/POSCAR', size: 900 },
        { path: 'ParentFolder/Sub1/NestedMat/POSCAR', size: 950 },
      ],
      { projectName: 'ParentFolder', sourceType: 'folder' },
    );
    const mixedRootTree = buildProjectOverviewTree(mixedRootIndex);
    expect(getInitialExpandedOverviewFolderIds(mixedRootTree)).toEqual([]);
  });
});
