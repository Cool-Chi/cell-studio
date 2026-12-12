/**
 * Pure bidirectional same-material lookup between 3D structure calculation nodes
 * and clustered `ElectronicGroup` entries.
 *
 * Architecture invariant: zero React, Three.js, DOM, IndexedDB, Node.js, or WASM dependencies.
 */
import { findProjectNodeById } from '../scanner/treeBuilder';
import type {
  ElectronicGroup,
  ProjectIndex,
  ProjectTreeNode,
  StageKind,
} from '../types';
import { hasAnyNonEmptyStructure } from './groupAssembly';
import { indexProjectTree, type IndexedTreeNode } from './stageClassifier';

function groupContainsMemberNode(group: ElectronicGroup, nodeId: string): boolean {
  return (
    group.bandNodeId === nodeId ||
    group.dosNodeId === nodeId ||
    group.scfNodeId === nodeId ||
    group.relaxNodeId === nodeId ||
    group.structureNodeId === nodeId ||
    group.id === nodeId
  );
}

function isNodeWithinSubtree(
  candidateId: string | null | undefined,
  ancestorId: string,
  byId: ReadonlyMap<string, IndexedTreeNode>,
): boolean {
  if (!candidateId) return false;
  let cursor = byId.get(candidateId) ?? null;
  while (cursor) {
    if (cursor.node.id === ancestorId) return true;
    cursor = cursor.parent ? byId.get(cursor.parent.id) ?? null : null;
  }
  return false;
}

function groupBelongsToSubtree(
  group: ElectronicGroup,
  ancestorId: string,
  byId: ReadonlyMap<string, IndexedTreeNode>,
): boolean {
  if (group.containerNodeId !== null && group.rule !== 'task-first') {
    return isNodeWithinSubtree(group.containerNodeId, ancestorId, byId);
  }
  return (
    isNodeWithinSubtree(group.bandNodeId, ancestorId, byId) ||
    isNodeWithinSubtree(group.dosNodeId, ancestorId, byId) ||
    isNodeWithinSubtree(group.scfNodeId, ancestorId, byId) ||
    isNodeWithinSubtree(group.relaxNodeId, ancestorId, byId) ||
    isNodeWithinSubtree(group.structureNodeId, ancestorId, byId)
  );
}

/**
 * Pure query pairing: resolves the matching `ElectronicGroup` for a currently viewed
 * 3D structure calculation node (e.g. `Sn/relax` -> `Sn`, `Mn/ISPIN2/relax` -> `Mn / ISPIN2`,
 * `bulk/Cs` -> auxiliary `bulk / Cs`).
 *
 * Resolution priority:
 * 1. Direct member node match in Primary groups
 * 2. Shared `containerNodeId` match in Primary groups (non-task-first)
 * 3. Nearest ancestor container holding a unique Primary group (or shared-container multi-variant)
 * 4. Auxiliary group fallback (direct node match or shared container)
 */
export function findElectronicGroupForStructureNode(
  groups: readonly ElectronicGroup[],
  projectIndex: ProjectIndex | null,
  structureNodeId: string | null | undefined,
): ElectronicGroup | null {
  if (!projectIndex || !structureNodeId || groups.length === 0) {
    return null;
  }

  const { byId } = indexProjectTree(projectIndex.rootNodes);
  const targetEntry = byId.get(structureNodeId);
  if (!targetEntry || targetEntry.inConvSubtree) {
    return null;
  }

  const primaryGroups = groups.filter((g) => g.tier === 'primary');
  const auxiliaryGroups = groups.filter((g) => g.tier === 'auxiliary');

  // 1. Direct node membership in Primary groups
  const directPrimary = primaryGroups.find((g) =>
    groupContainsMemberNode(g, structureNodeId),
  );
  if (directPrimary) {
    return directPrimary;
  }

  // 2. Shared material container in Primary groups
  const parentContainerId = targetEntry.parent ? targetEntry.parent.id : null;
  const selfContainerPrimary = primaryGroups.find(
    (g) => g.rule !== 'task-first' && g.containerNodeId === structureNodeId,
  );
  if (selfContainerPrimary) {
    return selfContainerPrimary;
  }

  if (parentContainerId !== null) {
    const sharedContainerPrimary = primaryGroups.find(
      (g) => g.rule !== 'task-first' && g.containerNodeId === parentContainerId,
    );
    if (sharedContainerPrimary) {
      return sharedContainerPrimary;
    }
  } else if (targetEntry.nameStage !== null) {
    // Unwrapped single-material root (e.g. root `relax/` alongside root `band/` + `dos/`)
    const rootPrimary = primaryGroups.find(
      (g) => g.rule === 'material-container' && g.containerNodeId === null,
    );
    if (rootPrimary) {
      return rootPrimary;
    }
  }

  // 3. Walk ancestor containers for a unique Primary group (or shared multi-variant container)
  let ancestor = targetEntry.parent ? byId.get(targetEntry.parent.id) ?? null : null;
  while (ancestor) {
    const currentAncestor = ancestor;
    const ancestorId = currentAncestor.node.id;
    if (ancestorId !== '.') {
      const ancestorMatches = primaryGroups.filter((g) =>
        groupBelongsToSubtree(g, ancestorId, byId),
      );
      const firstAncestorMatch = ancestorMatches[0];
      if (ancestorMatches.length === 1 && firstAncestorMatch) {
        return firstAncestorMatch;
      }
      if (ancestorMatches.length > 1 && firstAncestorMatch) {
        const allShareAncestorContainer = ancestorMatches.every(
          (g) => g.rule !== 'task-first' && g.containerNodeId === ancestorId,
        );
        if (allShareAncestorContainer) {
          return firstAncestorMatch;
        }
        break;
      }
    }
    ancestor = currentAncestor.parent ? byId.get(currentAncestor.parent.id) ?? null : null;
  }

  // 4. Fallback to Auxiliary group (e.g. `bulk/Cs` or standalone `scf` / `relax`)
  const directAux = auxiliaryGroups.find((g) =>
    groupContainsMemberNode(g, structureNodeId),
  );
  if (directAux) {
    return directAux;
  }

  if (parentContainerId !== null) {
    const sharedAux = auxiliaryGroups.filter(
      (g) => g.containerNodeId === parentContainerId,
    );
    const firstSharedAux = sharedAux[0];
    if (sharedAux.length === 1 && firstSharedAux) {
      return firstSharedAux;
    }
  }

  return null;
}

function findFirstStructureDescendant(
  nodes: readonly ProjectTreeNode[],
  byId: ReadonlyMap<string, IndexedTreeNode>,
  stageFilter?: StageKind,
): ProjectTreeNode | null {
  for (const node of nodes) {
    const meta = byId.get(node.id);
    if (meta?.inConvSubtree) continue;

    if (hasAnyNonEmptyStructure(node)) {
      if (!stageFilter || meta?.calcStage === stageFilter || meta?.nameStage === stageFilter) {
        return node;
      }
    }

    if (node.children.length > 0) {
      const nested = findFirstStructureDescendant(node.children, byId, stageFilter);
      if (nested) return nested;
    }
  }
  return null;
}

/**
 * Pure query pairing: resolves the primary 3D crystal structure calculation node
 * corresponding to an `ElectronicGroup`.
 *
 * Resolution priority:
 * 1. `relax` stage calculation node with a valid structure file
 * 2. `scf` stage calculation node with a valid structure file
 * 3. `band` or `dos` calculation node with a valid structure file
 * 4. Group's `structureNodeId`, container calculation node, or first non-conv descendant with structure
 */
export function findPrimaryStructureNodeForElectronicGroup(
  group: ElectronicGroup | null | undefined,
  projectIndex: ProjectIndex | null,
): ProjectTreeNode | null {
  if (!group || !projectIndex) {
    return null;
  }

  const resolveValidNode = (nodeId: string | null | undefined): ProjectTreeNode | null => {
    if (!nodeId) return null;
    const found = findProjectNodeById(projectIndex.rootNodes, nodeId);
    return found && hasAnyNonEmptyStructure(found) ? found : null;
  };

  const { byId } = indexProjectTree(projectIndex.rootNodes);

  const containerNode = group.containerNodeId
    ? findProjectNodeById(projectIndex.rootNodes, group.containerNodeId)
    : null;
  const scopedChildren: readonly ProjectTreeNode[] =
    group.rule === 'task-first'
      ? []
      : containerNode
        ? containerNode.children
        : group.containerNodeId === null && group.rule === 'material-container'
          ? projectIndex.rootNodes
          : [];

  // 1. Relax stage
  const relaxDirect = resolveValidNode(group.relaxNodeId);
  if (relaxDirect) return relaxDirect;
  if (scopedChildren.length > 0) {
    const relaxInContainer = findFirstStructureDescendant(scopedChildren, byId, 'relax');
    if (relaxInContainer) return relaxInContainer;
  }

  // 2. SCF stage
  const scfDirect = resolveValidNode(group.scfNodeId);
  if (scfDirect) return scfDirect;
  if (scopedChildren.length > 0) {
    const scfInContainer = findFirstStructureDescendant(scopedChildren, byId, 'scf');
    if (scfInContainer) return scfInContainer;
  }

  // 3. Band / DOS stage
  const bandDirect = resolveValidNode(group.bandNodeId);
  if (bandDirect) return bandDirect;
  const dosDirect = resolveValidNode(group.dosNodeId);
  if (dosDirect) return dosDirect;

  // 4. Fallback: explicit structureNodeId, fermiNodeId, container itself, or first non-conv descendant
  const explicitStructure = resolveValidNode(group.structureNodeId);
  if (explicitStructure) return explicitStructure;

  const fermiStructure = resolveValidNode(group.fermiNodeId);
  if (fermiStructure) return fermiStructure;

  if (containerNode && hasAnyNonEmptyStructure(containerNode)) {
    return containerNode;
  }

  if (scopedChildren.length > 0) {
    return findFirstStructureDescendant(scopedChildren, byId);
  }

  return null;
}
