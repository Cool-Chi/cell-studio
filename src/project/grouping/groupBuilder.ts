/**
 * Bottom-up two-tier electronic structure grouping orchestrator.
 *
 * Coordinates Pass 1 (Rule A material containers), Pass 2 (Rule C task-first
 * `band/<sample>` + `dos/<sample>` containers), Pass 3 (Rule B flat electronic
 * directories), Pass 4 (Tier 2 auxiliary candidates), and deterministic sorting
 * with zero hard count truncation.
 *
 * Architecture invariant: zero React, Three.js, DOM, IndexedDB, Node.js, or WASM dependencies.
 */
import type { ElectronicGroup, ProjectIndex, ProjectTreeNode } from '../types';
import {
  createGroupFromNodes,
  hasLineModeKpoints,
  hasNonEmptyFile,
  type OrderedElectronicGroup,
} from './groupAssembly';
import { processMaterialContainer } from './materialContainer';
import { indexProjectTree, type IndexedTreeNode } from './stageClassifier';

interface SampleAccumulator {
  readonly key: string;
  readonly sampleName: string;
  bandNode: ProjectTreeNode | null;
  dosNode: ProjectTreeNode | null;
  scfNode: ProjectTreeNode | null;
  relaxNode: ProjectTreeNode | null;
  orderIndex: number;
}

function isTaskFirstStageContainer(indexed: IndexedTreeNode): boolean {
  if (indexed.inConvSubtree) return false;
  if (indexed.node.isCalculation) return false;
  if (indexed.nameStage !== 'band' && indexed.nameStage !== 'dos') return false;
  return indexed.node.children.some((child) => {
    if (!child.isCalculation || !child.calculation) return false;
    if (indexed.nameStage === 'band') {
      return hasNonEmptyFile(child, 'eigenval') || hasNonEmptyFile(child, 'procar');
    }
    return hasNonEmptyFile(child, 'doscar');
  });
}

function processTaskFirstParentScope(params: {
  parentNode: ProjectTreeNode | null;
  parentMeta: IndexedTreeNode | null;
  directChildNodes: readonly ProjectTreeNode[];
  byId: ReadonlyMap<string, IndexedTreeNode>;
  claimedPrimaryNodeIds: Set<string>;
  primaryGroups: OrderedElectronicGroup[];
}): void {
  const {
    parentNode,
    parentMeta,
    directChildNodes,
    byId,
    claimedPrimaryNodeIds,
    primaryGroups,
  } = params;

  if (parentMeta?.inConvSubtree) return;

  const directChildren = directChildNodes
    .map((child) => byId.get(child.id))
    .filter((entry): entry is IndexedTreeNode => entry !== undefined && !entry.inConvSubtree);

  const taskBandContainers = directChildren.filter(
    (child) => child.nameStage === 'band' && isTaskFirstStageContainer(child),
  );
  const taskDosContainers = directChildren.filter(
    (child) => child.nameStage === 'dos' && isTaskFirstStageContainer(child),
  );

  if (taskBandContainers.length === 0 && taskDosContainers.length === 0) {
    return;
  }

  const taskScfContainers = directChildren.filter(
    (child) => !child.node.isCalculation && child.nameStage === 'scf',
  );
  const taskRelaxContainers = directChildren.filter(
    (child) => !child.node.isCalculation && child.nameStage === 'relax',
  );

  const samples = new Map<string, SampleAccumulator>();
  const ensureSample = (sampleNode: ProjectTreeNode, orderIndex: number): SampleAccumulator => {
    const key = sampleNode.name.trim().toLowerCase();
    let acc = samples.get(key);
    if (!acc) {
      acc = {
        key,
        sampleName: sampleNode.name,
        bandNode: null,
        dosNode: null,
        scfNode: null,
        relaxNode: null,
        orderIndex,
      };
      samples.set(key, acc);
    } else if (orderIndex < acc.orderIndex) {
      acc.orderIndex = orderIndex;
    }
    return acc;
  };

  for (const container of taskBandContainers) {
    for (const child of container.node.children) {
      const childMeta = byId.get(child.id);
      if (!childMeta || childMeta.inConvSubtree) continue;
      if (claimedPrimaryNodeIds.has(child.id)) continue;
      if (!child.isCalculation) continue;
      if (!hasNonEmptyFile(child, 'eigenval') && !hasNonEmptyFile(child, 'procar')) continue;
      const acc = ensureSample(child, childMeta.treeOrderIndex);
      if (!acc.bandNode) acc.bandNode = child;
    }
  }

  for (const container of taskDosContainers) {
    for (const child of container.node.children) {
      const childMeta = byId.get(child.id);
      if (!childMeta || childMeta.inConvSubtree) continue;
      if (claimedPrimaryNodeIds.has(child.id)) continue;
      if (!child.isCalculation) continue;
      if (!hasNonEmptyFile(child, 'doscar')) continue;
      const acc = ensureSample(child, childMeta.treeOrderIndex);
      if (!acc.dosNode) acc.dosNode = child;
    }
  }

  for (const container of taskScfContainers) {
    for (const child of container.node.children) {
      const key = child.name.trim().toLowerCase();
      const acc = samples.get(key);
      if (acc && !acc.scfNode && child.isCalculation) {
        acc.scfNode = child;
      }
    }
  }

  for (const container of taskRelaxContainers) {
    for (const child of container.node.children) {
      const key = child.name.trim().toLowerCase();
      const acc = samples.get(key);
      if (acc && !acc.relaxNode && child.isCalculation) {
        acc.relaxNode = child;
      }
    }
  }

  const parentPrefixSegments = parentMeta ? parentMeta.pathSegments : [];
  const parentIdPrefix = parentNode ? `${parentNode.id}/` : '';

  for (const acc of samples.values()) {
    const displayName =
      parentPrefixSegments.length > 0
        ? `${parentPrefixSegments.join(' / ')} / ${acc.sampleName}`
        : acc.sampleName;
    const id = `task::${parentIdPrefix}${acc.key}`;

    const group = createGroupFromNodes({
      id,
      displayName,
      containerNodeId: parentNode ? parentNode.id : null,
      tier: 'primary',
      rule: 'task-first',
      variantSuffix: null,
      bandNode: acc.bandNode,
      dosNode: acc.dosNode,
      scfNode: acc.scfNode,
      relaxNode: acc.relaxNode,
      containerNode: null,
      isLocalFlat: false,
    });

    primaryGroups.push({ group, treeOrderIndex: acc.orderIndex });
    if (acc.bandNode) claimedPrimaryNodeIds.add(acc.bandNode.id);
    if (acc.dosNode) claimedPrimaryNodeIds.add(acc.dosNode.id);
  }
}

/**
 * Bottom-up two-tier electronic structure grouping engine.
 *
 * Returns all `primary` groups (sorted by Band+DOS completeness then original DFS order)
 * followed by all `auxiliary` groups (sorted by original DFS order), with zero count truncation.
 */
export function buildElectronicGroups(projectIndex: ProjectIndex): ElectronicGroup[] {
  const { allNodes, byId } = indexProjectTree(projectIndex.rootNodes);
  const nonConvNodes = allNodes.filter((entry) => !entry.inConvSubtree);

  const projectHasExplicitElectronicStage = nonConvNodes.some(
    (entry) =>
      entry.calcStage === 'band' ||
      entry.calcStage === 'dos' ||
      isTaskFirstStageContainer(entry),
  );

  const claimedPrimaryNodeIds = new Set<string>();
  const primaryGroups: OrderedElectronicGroup[] = [];
  const auxiliaryGroups: OrderedElectronicGroup[] = [];
  const rootMaterialName = projectIndex.rootMaterialName?.trim() || projectIndex.name;

  // Pass 1 (Rule A): Material-first containers (including synthetic unwrapped project root)
  processMaterialContainer({
    containerNode: null,
    containerMeta: null,
    directChildNodes: projectIndex.rootNodes,
    projectName: rootMaterialName,
    byId,
    claimedPrimaryNodeIds,
    primaryGroups,
  });

  for (const entry of nonConvNodes) {
    if (entry.node.children.length === 0) continue;
    processMaterialContainer({
      containerNode: entry.node,
      containerMeta: entry,
      directChildNodes: entry.node.children,
      projectName: rootMaterialName,
      byId,
      claimedPrimaryNodeIds,
      primaryGroups,
    });
  }

  // Pass 2 (Rule C): Task-first pure containers (`band/<sample>` + `dos/<sample>`)
  processTaskFirstParentScope({
    parentNode: null,
    parentMeta: null,
    directChildNodes: projectIndex.rootNodes,
    byId,
    claimedPrimaryNodeIds,
    primaryGroups,
  });

  for (const entry of nonConvNodes) {
    if (entry.node.children.length === 0) continue;
    processTaskFirstParentScope({
      parentNode: entry.node,
      parentMeta: entry,
      directChildNodes: entry.node.children,
      byId,
      claimedPrimaryNodeIds,
      primaryGroups,
    });
  }

  // Pass 3 (Rule B): Flat electronic calculation directories
  for (const entry of nonConvNodes) {
    const { node, calcStage } = entry;
    if (!node.isCalculation || !node.calculation) continue;
    if (claimedPrimaryNodeIds.has(node.id)) continue;
    if (calcStage === 'conv' || calcStage === 'scf' || calcStage === 'relax') continue;

    const hasEigenval = hasNonEmptyFile(node, 'eigenval');
    const hasProcar = hasNonEmptyFile(node, 'procar');
    const hasDoscar = hasNonEmptyFile(node, 'doscar');
    const hasLineKpoints = hasLineModeKpoints(node);

    const qualifiesPrimaryFlat =
      hasProcar ||
      (hasEigenval && hasLineKpoints) ||
      (!projectHasExplicitElectronicStage &&
        !entry.inBulkSubtree &&
        (hasDoscar || hasEigenval));

    if (!qualifiesPrimaryFlat) continue;

    const displayName =
      entry.pathSegments.length > 0
        ? entry.pathSegments.join(' / ')
        : rootMaterialName;

    const group = createGroupFromNodes({
      id: node.id,
      displayName,
      containerNodeId: node.id === '.' ? null : node.id,
      tier: 'primary',
      rule: 'flat-electronic',
      variantSuffix: null,
      bandNode: hasEigenval || hasProcar ? node : null,
      dosNode: hasDoscar ? node : null,
      scfNode: null,
      relaxNode: null,
      containerNode: null,
      isLocalFlat: true,
    });

    primaryGroups.push({ group, treeOrderIndex: entry.treeOrderIndex });
    claimedPrimaryNodeIds.add(node.id);
  }

  // Pass 4 (Tier 2): Auxiliary electronic candidates (`scf`, `relax`, `bulk/*`, unclaimed defaults)
  for (const entry of nonConvNodes) {
    const { node } = entry;
    if (!node.isCalculation || !node.calculation) continue;
    if (claimedPrimaryNodeIds.has(node.id)) continue;

    const hasEigenval = hasNonEmptyFile(node, 'eigenval');
    const hasProcar = hasNonEmptyFile(node, 'procar');
    const hasDoscar = hasNonEmptyFile(node, 'doscar');

    if (!hasEigenval && !hasProcar && !hasDoscar) continue;

    const displayName =
      entry.pathSegments.length > 0
        ? entry.pathSegments.join(' / ')
        : rootMaterialName;

    const group = createGroupFromNodes({
      id: `aux::${node.id}`,
      displayName,
      containerNodeId: node.id === '.' ? null : node.id,
      tier: 'auxiliary',
      rule: 'auxiliary-candidate',
      variantSuffix: null,
      bandNode: hasEigenval || hasProcar ? node : null,
      dosNode: hasDoscar ? node : null,
      scfNode: entry.calcStage === 'scf' ? node : null,
      relaxNode: entry.calcStage === 'relax' ? node : null,
      containerNode: null,
      isLocalFlat: true,
    });

    auxiliaryGroups.push({ group, treeOrderIndex: entry.treeOrderIndex });
  }

  // Deterministic sorting with zero count truncation
  const sortedPrimary = [...primaryGroups]
    .sort((a, b) => {
      const aComplete = a.group.capabilities.hasBand && a.group.capabilities.hasDos ? 0 : 1;
      const bComplete = b.group.capabilities.hasBand && b.group.capabilities.hasDos ? 0 : 1;
      if (aComplete !== bComplete) return aComplete - bComplete;
      return a.treeOrderIndex - b.treeOrderIndex;
    })
    .map((item) => item.group);

  const sortedAuxiliary = [...auxiliaryGroups]
    .sort((a, b) => a.treeOrderIndex - b.treeOrderIndex)
    .map((item) => item.group);

  return [...sortedPrimary, ...sortedAuxiliary];
}
