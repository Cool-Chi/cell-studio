/**
 * Pure headless Overview Hierarchy Tree builder with ADR-040 stage-semantic
 * aggregation, Compact Folders single-chain path compression, auxiliary
 * classification (`conv`/`test` and ADR-040 auxiliary groups), search filtering,
 * and depth-0 initial expansion helpers.
 *
 * Architecture invariant: zero React, Three.js, DOM, IndexedDB, Node.js, or WASM dependencies.
 */
import { NATURAL_COLLATOR } from '../scanner/fileClassifier';
import { findProjectNodeById } from '../scanner/treeBuilder';
import type {
  ElectronicGroup,
  FilterOverviewTreeOptions,
  OverviewFolderNode,
  OverviewMaterialCapabilities,
  OverviewMaterialNode,
  OverviewTreeNode,
  ProjectFileEntry,
  ProjectIndex,
  ProjectOverviewTree,
  ProjectTreeNode,
} from '../types';
import {
  hasAnyNonEmptyStructure,
  hasNonEmptyFile,
  hasNonEmptyWavecar,
} from './groupAssembly';
import { buildElectronicGroups } from './groupBuilder';
import { findPrimaryStructureNodeForElectronicGroup } from './materialLookup';
import {
  extractStageVariantSuffix,
  indexProjectTree,
  type IndexedTreeNode,
} from './stageClassifier';

interface PlacedMaterial {
  readonly parentFolderSegments: readonly string[];
  readonly material: OverviewMaterialNode;
}

interface MutableOverviewFolder {
  readonly name: string;
  readonly relativePath: string;
  readonly folders: Map<string, MutableOverviewFolder>;
  readonly materials: OverviewMaterialNode[];
}

function isStageToken(stage: IndexedTreeNode['nameStage'] | IndexedTreeNode['calcStage']): boolean {
  return stage === 'relax' || stage === 'scf' || stage === 'band' || stage === 'dos';
}

function isRelaxOrScfStage(entry: IndexedTreeNode): boolean {
  return (
    entry.calcStage === 'relax' ||
    entry.calcStage === 'scf' ||
    entry.nameStage === 'relax' ||
    entry.nameStage === 'scf'
  );
}

function dedupeIds(ids: Iterable<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function collectNonConvSubtreeIds(
  node: ProjectTreeNode,
  byId: ReadonlyMap<string, IndexedTreeNode>,
  into: Set<string>,
  memberIds?: string[],
): void {
  const meta = byId.get(node.id);
  if (meta?.inConvSubtree) return;
  into.add(node.id);
  if (memberIds && node.isCalculation) {
    memberIds.push(node.id);
  }
  for (const child of node.children) {
    collectNonConvSubtreeIds(child, byId, into, memberIds);
  }
}

function collectSubtreeIdsAllowConv(
  node: ProjectTreeNode,
  into: Set<string>,
  memberIds?: string[],
): void {
  into.add(node.id);
  if (memberIds && node.isCalculation) {
    memberIds.push(node.id);
  }
  for (const child of node.children) {
    collectSubtreeIdsAllowConv(child, into, memberIds);
  }
}

function findFirstStructureInSubtree(
  node: ProjectTreeNode,
  byId: ReadonlyMap<string, IndexedTreeNode>,
  allowConv: boolean,
): ProjectTreeNode | null {
  const meta = byId.get(node.id);
  if (!allowConv && meta?.inConvSubtree) return null;
  if (hasAnyNonEmptyStructure(node)) return node;
  for (const child of node.children) {
    const found = findFirstStructureInSubtree(child, byId, allowConv);
    if (found) return found;
  }
  return null;
}

function extractStructureMeta(node: ProjectTreeNode | null): {
  readonly primaryStructureNodeId: string | null;
  readonly primaryStructurePath: string | null;
  readonly structureCandidates: readonly ProjectFileEntry[];
  readonly emptyContcarFallback: boolean;
} {
  if (!node || !node.calculation) {
    return {
      primaryStructureNodeId: null,
      primaryStructurePath: null,
      structureCandidates: [],
      emptyContcarFallback: false,
    };
  }
  return {
    primaryStructureNodeId: node.id,
    primaryStructurePath: node.calculation.primaryStructurePath,
    structureCandidates: node.calculation.structureFiles,
    emptyContcarFallback: node.calculation.emptyContcarFallback,
  };
}

function splitPathSegments(path: string): string[] {
  if (!path || path === '.') return [];
  return path.split('/').filter((seg) => seg.length > 0);
}

function resolveGroupPlacement(
  group: ElectronicGroup,
  projectName: string,
): {
  readonly parentFolderSegments: readonly string[];
  readonly name: string;
  readonly relativePath: string;
} {
  const isMultiVariant =
    group.rule === 'material-container' &&
    (group.variantSuffix !== null ||
      (group.siblingVariantIds !== undefined && group.siblingVariantIds.length > 0));

  if (isMultiVariant) {
    const containerSegments = group.containerNodeId
      ? splitPathSegments(group.containerNodeId)
      : [];
    const fallbackLeaf =
      splitPathSegments(group.bandNodeId ?? '').pop() ??
      splitPathSegments(group.dosNodeId ?? '').pop() ??
      'default';
    const leafName = group.variantSuffix ?? fallbackLeaf;
    const relativePath =
      containerSegments.length > 0
        ? [...containerSegments, leafName].join('/')
        : leafName;
    return {
      parentFolderSegments: containerSegments,
      name: leafName,
      relativePath,
    };
  }

  if (group.rule === 'task-first') {
    const parentSegments = group.containerNodeId
      ? splitPathSegments(group.containerNodeId)
      : [];
    const displayParts = group.displayName
      .split(' / ')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    const sampleName = displayParts[displayParts.length - 1] ?? group.displayName;
    const relativePath =
      parentSegments.length > 0
        ? [...parentSegments, sampleName].join('/')
        : sampleName;
    return {
      parentFolderSegments: parentSegments,
      name: sampleName,
      relativePath,
    };
  }

  if (group.containerNodeId === null || group.containerNodeId === '.') {
    return {
      parentFolderSegments: [],
      name: projectName,
      relativePath: '',
    };
  }

  const segments = splitPathSegments(group.containerNodeId);
  if (segments.length === 0) {
    return {
      parentFolderSegments: [],
      name: projectName,
      relativePath: '',
    };
  }
  return {
    parentFolderSegments: segments.slice(0, -1),
    name: segments[segments.length - 1]!,
    relativePath: segments.join('/'),
  };
}

function buildMaterialCapabilities(
  structurePath: string | null,
  group: ElectronicGroup | null,
  node: ProjectTreeNode | null,
): OverviewMaterialCapabilities {
  if (group) {
    return {
      has3D: structurePath !== null,
      hasBand: group.capabilities.hasBand,
      hasDos: group.capabilities.hasDos,
      hasProcar: group.capabilities.hasProcar,
      ...(group.capabilities.hasWavecar ? { hasWavecar: true } : {}),
    };
  }
  const hasProcar = hasNonEmptyFile(node, 'procar');
  const hasBand = hasNonEmptyFile(node, 'eigenval') || hasProcar;
  const hasDos = hasNonEmptyFile(node, 'doscar');
  const hasWavecar = hasBand && hasNonEmptyWavecar(node);
  return {
    has3D: structurePath !== null,
    hasBand,
    hasDos,
    hasProcar,
    ...(hasWavecar ? { hasWavecar: true } : {}),
  };
}

function createMutableFolder(name: string, relativePath: string): MutableOverviewFolder {
  return {
    name,
    relativePath,
    folders: new Map(),
    materials: [],
  };
}

function finalizeFolderChildren(bucket: MutableOverviewFolder): OverviewTreeNode[] {
  const sortedFolders = Array.from(bucket.folders.values()).sort((a, b) =>
    NATURAL_COLLATOR.compare(a.name, b.name),
  );
  const folderNodes: OverviewFolderNode[] = [];
  for (const childBucket of sortedFolders) {
    const finalized = finalizeMutableFolder(childBucket);
    if (finalized.materialCount > 0) {
      folderNodes.push(finalized);
    }
  }

  const sortedMaterials = [...bucket.materials].sort((a, b) =>
    NATURAL_COLLATOR.compare(a.name, b.name),
  );

  return [...folderNodes, ...sortedMaterials];
}

function countOverviewNodes(nodes: readonly OverviewTreeNode[]): {
  readonly materialCount: number;
  readonly primaryMaterialCount: number;
  readonly auxiliaryMaterialCount: number;
} {
  let materialCount = 0;
  let primaryMaterialCount = 0;
  let auxiliaryMaterialCount = 0;

  for (const node of nodes) {
    if (node.kind === 'material') {
      materialCount += 1;
      if (node.isAuxiliary) {
        auxiliaryMaterialCount += 1;
      } else {
        primaryMaterialCount += 1;
      }
    } else {
      materialCount += node.materialCount;
      primaryMaterialCount += node.primaryMaterialCount;
      auxiliaryMaterialCount += node.auxiliaryMaterialCount;
    }
  }

  return { materialCount, primaryMaterialCount, auxiliaryMaterialCount };
}

function finalizeMutableFolder(bucket: MutableOverviewFolder): OverviewFolderNode {
  const children = finalizeFolderChildren(bucket);
  const counts = countOverviewNodes(children);
  return {
    kind: 'folder',
    id: `folder::${bucket.relativePath}`,
    name: bucket.name,
    relativePath: bucket.relativePath,
    segments: [bucket.name],
    compactedPaths: [bucket.relativePath],
    children,
    materialCount: counts.materialCount,
    primaryMaterialCount: counts.primaryMaterialCount,
    auxiliaryMaterialCount: counts.auxiliaryMaterialCount,
  };
}

function compactFolderNode(folder: OverviewFolderNode): OverviewFolderNode {
  const compactedChildren = folder.children.map((child) =>
    child.kind === 'folder' ? compactFolderNode(child) : child,
  );

  if (compactedChildren.length === 1 && compactedChildren[0]!.kind === 'folder') {
    const soleChild = compactedChildren[0]!;
    return {
      ...soleChild,
      name: `${folder.name} / ${soleChild.name}`,
      segments: [...folder.segments, ...soleChild.segments],
      compactedPaths: [...folder.compactedPaths, ...soleChild.compactedPaths],
    };
  }

  return {
    ...folder,
    children: compactedChildren,
  };
}

/**
 * Pure Compact Folders pass: recursively collapses single-child pure-folder chains
 * (`A -> B -> C`) into a single folder node (`A / B / C`) while preserving the
 * terminal folder's stable unique `id` (`folder::A/B/C`).
 */
export function compactOverviewNodes(
  nodes: readonly OverviewTreeNode[],
): OverviewTreeNode[] {
  return nodes.map((node) =>
    node.kind === 'folder' ? compactFolderNode(node) : node,
  );
}

/**
 * Build the complete headless Overview Hierarchy Tree unifying:
 * 1. Electronic structure groups (`buildElectronicGroups` or caller-provided groups
 *    including manual overrides), preserving `ADR-040` stage aggregation and multi-variant
 *    folder expansion.
 * 2. Pure 3D structure containers (merging sibling `relax` / `scf` stages under the same
 *    material container without duplicating stages).
 * 3. `conv` / `test` subtrees and `ADR-040` auxiliary groups tagged with `isAuxiliary: true`.
 * 4. Compact Folders single-chain pure-directory path compression.
 */
export function buildProjectOverviewTree(
  projectIndex: ProjectIndex,
  electronicGroups?: readonly ElectronicGroup[],
): ProjectOverviewTree {
  const groups = electronicGroups ?? buildElectronicGroups(projectIndex);
  const rootMaterialName = projectIndex.rootMaterialName?.trim() || projectIndex.name;
  const { allNodes, byId } = indexProjectTree(projectIndex.rootNodes);
  const claimedNodeIds = new Set<string>();
  const placedMaterials: PlacedMaterial[] = [];
  const usedMaterialIds = new Set<string>();

  const allocateUniqueMaterialId = (baseId: string): string => {
    if (!usedMaterialIds.has(baseId)) {
      usedMaterialIds.add(baseId);
      return baseId;
    }
    let counter = 2;
    while (usedMaterialIds.has(`${baseId}#${counter}`)) {
      counter += 1;
    }
    const next = `${baseId}#${counter}`;
    usedMaterialIds.add(next);
    return next;
  };

  // Pass 1: Project all ElectronicGroups (primary & auxiliary) into material nodes
  for (const group of groups) {
    const primaryStructNode = findPrimaryStructureNodeForElectronicGroup(group, projectIndex);
    const structMeta = extractStructureMeta(primaryStructNode);
    const placement = resolveGroupPlacement(group, rootMaterialName);
    const collectedMembers: string[] = [];

    const directIds = dedupeIds([
      group.bandNodeId,
      group.dosNodeId,
      group.scfNodeId,
      group.relaxNodeId,
      group.fermiNodeId,
      group.structureNodeId,
      structMeta.primaryStructureNodeId,
    ]);

    for (const nodeId of directIds) {
      collectedMembers.push(nodeId);
      const found = findProjectNodeById(projectIndex.rootNodes, nodeId);
      if (found) {
        if (group.rule === 'task-first') {
          collectNonConvSubtreeIds(found, byId, claimedNodeIds, collectedMembers);
        } else {
          claimedNodeIds.add(found.id);
          const foundMeta = byId.get(found.id);
          if (foundMeta && isStageToken(foundMeta.nameStage ?? foundMeta.calcStage)) {
            collectNonConvSubtreeIds(found, byId, claimedNodeIds, collectedMembers);
          }
        }
      } else {
        claimedNodeIds.add(nodeId);
      }
    }

    if (group.rule !== 'task-first') {
      const containerNode = group.containerNodeId
        ? findProjectNodeById(projectIndex.rootNodes, group.containerNodeId)
        : null;
      if (containerNode && containerNode.isCalculation) {
        claimedNodeIds.add(containerNode.id);
        collectedMembers.push(containerNode.id);
      }

      const isMultiVariantGroup =
        group.rule === 'material-container' &&
        (group.variantSuffix !== null ||
          (group.siblingVariantIds !== undefined && group.siblingVariantIds.length > 0));

      const stageScopeChildren: readonly ProjectTreeNode[] = containerNode
        ? containerNode.children
        : group.containerNodeId === null && group.rule === 'material-container'
          ? projectIndex.rootNodes
          : [];

      for (const child of stageScopeChildren) {
        if (!containerNode && child.id === '.' && child.isCalculation) {
          claimedNodeIds.add(child.id);
          collectedMembers.push(child.id);
          continue;
        }
        const childMeta = byId.get(child.id);
        if (!childMeta || childMeta.inConvSubtree) continue;
        const childStage = childMeta.nameStage ?? childMeta.calcStage;
        if (isStageToken(childStage)) {
          const childVariant =
            childStage !== 'generic'
              ? extractStageVariantSuffix(child.name, childStage)
              : null;
          const belongsToVariant =
            !isMultiVariantGroup ||
            childVariant === null ||
            (group.variantSuffix !== null &&
              childVariant.toLowerCase() === group.variantSuffix.toLowerCase());
          collectNonConvSubtreeIds(
            child,
            byId,
            claimedNodeIds,
            belongsToVariant ? collectedMembers : undefined,
          );
        }
      }
    }

    const materialNode: OverviewMaterialNode = {
      kind: 'material',
      id: allocateUniqueMaterialId(`mat::${group.id}`),
      name: placement.name,
      displayName: group.displayName,
      relativePath: placement.relativePath,
      primaryStructureNodeId: structMeta.primaryStructureNodeId,
      primaryStructurePath: structMeta.primaryStructurePath,
      structureCandidates: structMeta.structureCandidates,
      emptyContcarFallback: structMeta.emptyContcarFallback,
      electronicGroupId: group.id,
      capabilities: buildMaterialCapabilities(structMeta.primaryStructurePath, group, primaryStructNode),
      isAuxiliary: group.tier === 'auxiliary',
      memberNodeIds: dedupeIds(collectedMembers),
    };

    placedMaterials.push({
      parentFolderSegments: placement.parentFolderSegments,
      material: materialNode,
    });
  }

  // Pass 2: Aggregate unclaimed pure-3D material containers holding stage children (`relax` / `scf`)
  const processPure3DStageContainer = (
    containerNode: ProjectTreeNode | null,
    containerMeta: IndexedTreeNode | null,
    directChildren: readonly ProjectTreeNode[],
    allowConv: boolean,
  ): void => {
    if (!allowConv && containerMeta?.inConvSubtree) return;
    if (containerMeta && isStageToken(containerMeta.nameStage)) return;

    const stageEntries = directChildren
      .map((child) => byId.get(child.id))
      .filter((entry): entry is IndexedTreeNode => {
        if (!entry) return false;
        if (!allowConv && entry.inConvSubtree) return false;
        if (claimedNodeIds.has(entry.node.id)) return false;
        return isRelaxOrScfStage(entry);
      });

    if (stageEntries.length === 0) return;

    const relaxCandidates = stageEntries.filter(
      (entry) => entry.calcStage === 'relax' || entry.nameStage === 'relax',
    );
    const scfCandidates = stageEntries.filter(
      (entry) => entry.calcStage === 'scf' || entry.nameStage === 'scf',
    );

    let primaryStructNode: ProjectTreeNode | null = null;
    for (const candidate of relaxCandidates) {
      const found = findFirstStructureInSubtree(candidate.node, byId, allowConv);
      if (found) {
        primaryStructNode = found;
        break;
      }
    }
    if (!primaryStructNode) {
      for (const candidate of scfCandidates) {
        const found = findFirstStructureInSubtree(candidate.node, byId, allowConv);
        if (found) {
          primaryStructNode = found;
          break;
        }
      }
    }
    const syntheticRootCalc =
      containerNode === null
        ? (directChildren.find((child) => child.id === '.' && child.isCalculation) ?? null)
        : null;

    if (!primaryStructNode && containerNode && hasAnyNonEmptyStructure(containerNode)) {
      primaryStructNode = containerNode;
    }
    if (!primaryStructNode && syntheticRootCalc && hasAnyNonEmptyStructure(syntheticRootCalc)) {
      primaryStructNode = syntheticRootCalc;
    }

    if (!primaryStructNode) return;

    const memberIds: string[] = [];
    for (const entry of stageEntries) {
      if (allowConv) {
        collectSubtreeIdsAllowConv(entry.node, claimedNodeIds, memberIds);
      } else {
        collectNonConvSubtreeIds(entry.node, byId, claimedNodeIds, memberIds);
      }
    }
    if (containerNode && containerNode.isCalculation) {
      claimedNodeIds.add(containerNode.id);
      memberIds.push(containerNode.id);
    }
    if (syntheticRootCalc) {
      claimedNodeIds.add(syntheticRootCalc.id);
      memberIds.push(syntheticRootCalc.id);
    }

    const structMeta = extractStructureMeta(primaryStructNode);
    const isRootContainer = containerNode === null || containerNode.id === '.';
    const pathSegments = containerMeta ? containerMeta.pathSegments : [];
    const relativePath = isRootContainer ? '' : containerNode.id;
    const name = isRootContainer ? rootMaterialName : containerNode.name;
    const displayName =
      pathSegments.length > 0 ? pathSegments.join(' / ') : rootMaterialName;
    const parentFolderSegments =
      pathSegments.length > 1 ? pathSegments.slice(0, -1) : [];
    const isAuxiliary = Boolean(containerMeta?.inConvSubtree || containerMeta?.inBulkSubtree);

    const materialNode: OverviewMaterialNode = {
      kind: 'material',
      id: allocateUniqueMaterialId(`mat::${relativePath || '.'}`),
      name,
      displayName,
      relativePath,
      primaryStructureNodeId: structMeta.primaryStructureNodeId,
      primaryStructurePath: structMeta.primaryStructurePath,
      structureCandidates: structMeta.structureCandidates,
      emptyContcarFallback: structMeta.emptyContcarFallback,
      electronicGroupId: null,
      capabilities: buildMaterialCapabilities(structMeta.primaryStructurePath, null, primaryStructNode),
      isAuxiliary,
      memberNodeIds: dedupeIds([structMeta.primaryStructureNodeId, ...memberIds]),
    };

    placedMaterials.push({
      parentFolderSegments,
      material: materialNode,
    });
  };

  // Unwrapped root stage container (e.g. root `relax/CONTCAR` + `scf/POSCAR`)
  processPure3DStageContainer(null, null, projectIndex.rootNodes, false);

  for (const entry of allNodes) {
    if (entry.node.children.length === 0) continue;
    processPure3DStageContainer(entry.node, entry, entry.node.children, entry.inConvSubtree);
  }

  // Pass 3: Remaining standalone unclaimed pure-3D calculation nodes (non-conv)
  // and auxiliary `conv`/`test` calculation nodes
  for (const entry of allNodes) {
    const { node } = entry;
    if (!node.isCalculation || !node.calculation) continue;
    if (claimedNodeIds.has(node.id)) continue;

    const hasStructure = hasAnyNonEmptyStructure(node);
    const hasElectronic =
      hasNonEmptyFile(node, 'eigenval') ||
      hasNonEmptyFile(node, 'procar') ||
      hasNonEmptyFile(node, 'doscar');

    if (!entry.inConvSubtree && !hasStructure) {
      continue;
    }
    if (entry.inConvSubtree && !hasStructure && !hasElectronic) {
      continue;
    }

    const structNode = hasStructure ? node : null;
    const structMeta = extractStructureMeta(structNode);
    const isRootNode = node.id === '.';
    const relativePath = isRootNode ? '' : node.id;
    const name = isRootNode ? rootMaterialName : node.name;
    const displayName =
      entry.pathSegments.length > 0
        ? entry.pathSegments.join(' / ')
        : rootMaterialName;
    const parentFolderSegments =
      entry.pathSegments.length > 1 ? entry.pathSegments.slice(0, -1) : [];
    const isAuxiliary = entry.inConvSubtree || entry.inBulkSubtree;

    claimedNodeIds.add(node.id);

    const materialNode: OverviewMaterialNode = {
      kind: 'material',
      id: allocateUniqueMaterialId(`mat::${relativePath || '.'}`),
      name,
      displayName,
      relativePath,
      primaryStructureNodeId: structMeta.primaryStructureNodeId,
      primaryStructurePath: structMeta.primaryStructurePath,
      structureCandidates: structMeta.structureCandidates,
      emptyContcarFallback: structMeta.emptyContcarFallback,
      electronicGroupId: null,
      capabilities: buildMaterialCapabilities(structMeta.primaryStructurePath, null, node),
      isAuxiliary,
      memberNodeIds: [node.id],
    };

    placedMaterials.push({
      parentFolderSegments,
      material: materialNode,
    });
  }

  // Pass 4: Assemble directory hierarchy and apply Compact Folders
  const syntheticRoot = createMutableFolder(projectIndex.name, '');

  for (const placed of placedMaterials) {
    let cursor = syntheticRoot;
    let pathAcc = '';
    for (const seg of placed.parentFolderSegments) {
      pathAcc = pathAcc ? `${pathAcc}/${seg}` : seg;
      let next = cursor.folders.get(seg);
      if (!next) {
        next = createMutableFolder(seg, pathAcc);
        cursor.folders.set(seg, next);
      }
      cursor = next;
    }
    cursor.materials.push(placed.material);
  }

  const uncompactedRoots = finalizeFolderChildren(syntheticRoot);
  const rootNodes = compactOverviewNodes(uncompactedRoots);
  const totals = countOverviewNodes(rootNodes);

  return {
    rootNodes,
    totalMaterialCount: totals.materialCount,
    primaryMaterialCount: totals.primaryMaterialCount,
    auxiliaryMaterialCount: totals.auxiliaryMaterialCount,
  };
}

function materialMatchesQuery(
  material: OverviewMaterialNode,
  normalizedQuery: string,
): boolean {
  if (normalizedQuery.length === 0) return true;
  if (material.name.toLowerCase().includes(normalizedQuery)) return true;
  if (material.displayName.toLowerCase().includes(normalizedQuery)) return true;
  if (material.relativePath.toLowerCase().includes(normalizedQuery)) return true;
  if (
    material.primaryStructurePath &&
    material.primaryStructurePath.toLowerCase().includes(normalizedQuery)
  ) {
    return true;
  }
  return material.structureCandidates.some(
    (file) =>
      file.name.toLowerCase().includes(normalizedQuery) ||
      file.relativePath.toLowerCase().includes(normalizedQuery),
  );
}

function filterOverviewNodesRecursive(
  nodes: readonly OverviewTreeNode[],
  normalizedQuery: string,
  showAuxiliary: boolean,
  ancestorQueryMatched: boolean,
): OverviewTreeNode[] {
  const filtered: OverviewTreeNode[] = [];

  for (const node of nodes) {
    if (node.kind === 'material') {
      if (!showAuxiliary && node.isAuxiliary) continue;
      if (ancestorQueryMatched || materialMatchesQuery(node, normalizedQuery)) {
        filtered.push(node);
      }
      continue;
    }

    const folderQueryMatch =
      normalizedQuery.length === 0 ||
      ancestorQueryMatched ||
      node.name.toLowerCase().includes(normalizedQuery) ||
      node.relativePath.toLowerCase().includes(normalizedQuery);

    const nextChildren = filterOverviewNodesRecursive(
      node.children,
      normalizedQuery,
      showAuxiliary,
      folderQueryMatch,
    );

    if (nextChildren.length === 0) {
      continue;
    }

    const counts = countOverviewNodes(nextChildren);
    filtered.push({
      ...node,
      children: nextChildren,
      materialCount: counts.materialCount,
      primaryMaterialCount: counts.primaryMaterialCount,
      auxiliaryMaterialCount: counts.auxiliaryMaterialCount,
    });
  }

  return filtered;
}

/**
 * Pure headless filter for `ProjectOverviewTree` supporting keyword search
 * (matching material name, full display name, relative path, or structure filenames)
 * and `showAuxiliary` visibility toggling. Automatically retains ancestor folder chains
 * for matched materials and prunes empty branches.
 */
export function filterOverviewTree(
  tree: ProjectOverviewTree,
  options?: FilterOverviewTreeOptions,
): ProjectOverviewTree {
  const normalizedQuery = (options?.query ?? '').trim().toLowerCase();
  const showAuxiliary = options?.showAuxiliary ?? true;
  const compactAfterFilter = options?.compactAfterFilter ?? true;

  if (normalizedQuery.length === 0 && showAuxiliary) {
    return tree;
  }

  const filteredRaw = filterOverviewNodesRecursive(
    tree.rootNodes,
    normalizedQuery,
    showAuxiliary,
    false,
  );
  const rootNodes = compactAfterFilter ? compactOverviewNodes(filteredRaw) : filteredRaw;
  const totals = countOverviewNodes(rootNodes);

  return {
    rootNodes,
    totalMaterialCount: totals.materialCount,
    primaryMaterialCount: totals.primaryMaterialCount,
    auxiliaryMaterialCount: totals.auxiliaryMaterialCount,
  };
}

function resolveOverviewNodesInput(
  input: ProjectOverviewTree | readonly OverviewTreeNode[],
): readonly OverviewTreeNode[] {
  return Array.isArray(input) ? input : (input as ProjectOverviewTree).rootNodes;
}

/**
 * Return the initial set of expanded folder IDs for the Overview Tree.
 * By default (`maxDepth = 0`), expands ONLY a single top-level root folder (depth 0)
 * while leaving all nested subfolders collapsed. If the top level is not wrapped
 * by a single root folder (multiple top-level folders or root-level materials),
 * returns `[]` so all folders start collapsed.
 */
export function getInitialExpandedOverviewFolderIds(
  input: ProjectOverviewTree | readonly OverviewTreeNode[],
  maxDepth: number = 0,
): string[] {
  if (!Number.isFinite(maxDepth) || maxDepth < 0) return [];
  const rootNodes = resolveOverviewNodesInput(input);
  if (maxDepth === 0) {
    if (rootNodes.length === 1 && rootNodes[0]!.kind === 'folder') {
      return [rootNodes[0]!.id];
    }
    return [];
  }
  const expanded: string[] = [];
  const walk = (nodes: readonly OverviewTreeNode[], depth: number): void => {
    if (depth > maxDepth) return;
    for (const node of nodes) {
      if (node.kind === 'folder') {
        expanded.push(node.id);
        if (depth < maxDepth && node.children.length > 0) {
          walk(node.children, depth + 1);
        }
      }
    }
  };
  walk(rootNodes, 0);
  return expanded;
}

/**
 * Collect all folder IDs present in an Overview Tree (useful for auto-expanding
 * matched ancestor paths during active keyword search).
 */
export function collectOverviewFolderIds(
  input: ProjectOverviewTree | readonly OverviewTreeNode[],
): string[] {
  const ids: string[] = [];
  const walk = (nodes: readonly OverviewTreeNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'folder') {
        ids.push(node.id);
        if (node.children.length > 0) {
          walk(node.children);
        }
      }
    }
  };
  walk(resolveOverviewNodesInput(input));
  return ids;
}

/**
 * Flatten all `OverviewMaterialNode` items in deterministic DFS order.
 */
export function collectOverviewMaterials(
  input: ProjectOverviewTree | readonly OverviewTreeNode[],
): OverviewMaterialNode[] {
  const materials: OverviewMaterialNode[] = [];
  const walk = (nodes: readonly OverviewTreeNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'material') {
        materials.push(node);
      } else if (node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(resolveOverviewNodesInput(input));
  return materials;
}
