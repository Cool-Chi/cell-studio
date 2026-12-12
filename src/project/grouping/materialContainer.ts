/**
 * Rule A (material-first container) electronic group pairing, including single-variant
 * and multi-variant functional suffix bucketing with shared `scf` / `relax` fallback.
 *
 * Architecture invariant: zero React, Three.js, DOM, IndexedDB, Node.js, or WASM dependencies.
 */
import type { ProjectTreeNode } from '../types';
import { createGroupFromNodes, type OrderedElectronicGroup } from './groupAssembly';
import { extractStageVariantSuffix, type IndexedTreeNode } from './stageClassifier';

function pickSharedStageChild(
  stageChildren: readonly IndexedTreeNode[],
  stage: 'scf' | 'relax',
  variantKey: string,
): ProjectTreeNode | null {
  if (stageChildren.length === 0) return null;

  // 1. Prefer exact variant match (e.g. `scf_hse` for variant `hse`)
  if (variantKey.length > 0) {
    const matched = stageChildren.find((child) => {
      const suffix = extractStageVariantSuffix(child.node.name, stage);
      return suffix !== null && suffix.toLowerCase() === variantKey;
    });
    if (matched) return matched.node;
  }

  // 2. Fallback to shared bare stage folder (e.g. `scf/` or `relax/`)
  const bare = stageChildren.find(
    (child) => extractStageVariantSuffix(child.node.name, stage) === null,
  );
  if (bare) return bare.node;

  // 3. Final fallback to first available stage sibling
  return stageChildren[0]!.node;
}

interface VariantBucket {
  readonly key: string;
  label: string | null;
  readonly bands: IndexedTreeNode[];
  readonly doses: IndexedTreeNode[];
  orderIndex: number;
}

interface PendingVariant {
  readonly id: string;
  readonly displayName: string;
  readonly variantSuffix: string | null;
  readonly variantKey: string;
  readonly bandNode: ProjectTreeNode | null;
  readonly dosNode: ProjectTreeNode | null;
  readonly orderIndex: number;
}

export function processMaterialContainer(params: {
  containerNode: ProjectTreeNode | null;
  containerMeta: IndexedTreeNode | null;
  directChildNodes: readonly ProjectTreeNode[];
  projectName: string;
  byId: ReadonlyMap<string, IndexedTreeNode>;
  claimedPrimaryNodeIds: Set<string>;
  primaryGroups: OrderedElectronicGroup[];
}): void {
  const {
    containerNode,
    containerMeta,
    directChildNodes,
    projectName,
    byId,
    claimedPrimaryNodeIds,
    primaryGroups,
  } = params;

  if (containerMeta?.inConvSubtree) return;
  if (
    containerMeta &&
    (containerMeta.nameStage === 'band' || containerMeta.nameStage === 'dos')
  ) {
    return;
  }

  const directChildren = directChildNodes
    .map((child) => byId.get(child.id))
    .filter((entry): entry is IndexedTreeNode => entry !== undefined && !entry.inConvSubtree);

  const bandChildren = directChildren.filter(
    (child) =>
      child.calcStage === 'band' && !claimedPrimaryNodeIds.has(child.node.id),
  );
  const dosChildren = directChildren.filter(
    (child) =>
      child.calcStage === 'dos' && !claimedPrimaryNodeIds.has(child.node.id),
  );

  if (bandChildren.length === 0 && dosChildren.length === 0) {
    return;
  }

  const scfChildren = directChildren.filter((child) => child.calcStage === 'scf');
  const relaxChildren = directChildren.filter((child) => child.calcStage === 'relax');

  const baseId = containerNode ? containerNode.id : '.';
  const baseDisplayName =
    containerMeta && containerMeta.pathSegments.length > 0
      ? containerMeta.pathSegments.join(' / ')
      : projectName;
  const baseOrderIndex =
    containerMeta?.treeOrderIndex ??
    Math.min(
      ...bandChildren.map((c) => c.treeOrderIndex),
      ...dosChildren.map((c) => c.treeOrderIndex),
    );

  const bandVariantEntries = bandChildren.map((child) => {
    const label = extractStageVariantSuffix(child.node.name, 'band');
    return { indexed: child, label, key: label ? label.toLowerCase() : '' };
  });
  const dosVariantEntries = dosChildren.map((child) => {
    const label = extractStageVariantSuffix(child.node.name, 'dos');
    return { indexed: child, label, key: label ? label.toLowerCase() : '' };
  });

  const distinctNonEmptyKeys = new Set<string>();
  for (const item of bandVariantEntries) {
    if (item.key) distinctNonEmptyKeys.add(item.key);
  }
  for (const item of dosVariantEntries) {
    if (item.key) distinctNonEmptyKeys.add(item.key);
  }

  const isMultiVariant =
    bandChildren.length > 1 || dosChildren.length > 1 || distinctNonEmptyKeys.size >= 2;

  if (!isMultiVariant) {
    const bandEntry = bandVariantEntries[0] ?? null;
    const dosEntry = dosVariantEntries[0] ?? null;
    const variantKey = bandEntry?.key || dosEntry?.key || '';
    const scfNode = pickSharedStageChild(scfChildren, 'scf', variantKey);
    const relaxNode = pickSharedStageChild(relaxChildren, 'relax', variantKey);

    const group = createGroupFromNodes({
      id: baseId,
      displayName: baseDisplayName,
      containerNodeId: containerNode ? containerNode.id : null,
      tier: 'primary',
      rule: 'material-container',
      variantSuffix: null,
      bandNode: bandEntry?.indexed.node ?? null,
      dosNode: dosEntry?.indexed.node ?? null,
      scfNode,
      relaxNode,
      containerNode,
      isLocalFlat: false,
    });

    primaryGroups.push({ group, treeOrderIndex: baseOrderIndex });
    if (bandEntry) claimedPrimaryNodeIds.add(bandEntry.indexed.node.id);
    if (dosEntry) claimedPrimaryNodeIds.add(dosEntry.indexed.node.id);
    if (containerNode && containerNode.isCalculation) {
      claimedPrimaryNodeIds.add(containerNode.id);
    }
    return;
  }

  // Multi-variant container: pair band & dos entries by normalized variant key
  const buckets = new Map<string, VariantBucket>();
  const ensureBucket = (key: string, label: string | null, orderIndex: number): VariantBucket => {
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { key, label, bands: [], doses: [], orderIndex };
      buckets.set(key, bucket);
    } else {
      if (bucket.label === null && label !== null) {
        bucket.label = label;
      }
      if (orderIndex < bucket.orderIndex) {
        bucket.orderIndex = orderIndex;
      }
    }
    return bucket;
  };

  for (const item of bandVariantEntries) {
    const bucket = ensureBucket(item.key, item.label, item.indexed.treeOrderIndex);
    bucket.bands.push(item.indexed);
  }
  for (const item of dosVariantEntries) {
    const bucket = ensureBucket(item.key, item.label, item.indexed.treeOrderIndex);
    bucket.doses.push(item.indexed);
  }

  const sortedBuckets = Array.from(buckets.values()).sort(
    (a, b) => a.orderIndex - b.orderIndex,
  );

  // Build candidate variant pairs, preserving extra duplicate-key folders cleanly
  const pending: PendingVariant[] = [];
  for (const bucket of sortedBuckets) {
    const pairCount = Math.max(bucket.bands.length, bucket.doses.length);
    for (let i = 0; i < pairCount; i++) {
      const bandItem = bucket.bands[i] ?? null;
      const dosItem = bucket.doses[i] ?? null;
      const effectiveLabel =
        i === 0
          ? bucket.label
          : bandItem?.node.name ?? dosItem?.node.name ?? bucket.label;
      const effectiveKey =
        i === 0
          ? bucket.key
          : (bandItem?.node.name ?? dosItem?.node.name ?? `${bucket.key}_${i}`).toLowerCase();
      const groupId = effectiveKey ? `${baseId}::${effectiveKey}` : `${baseId}::default`;
      const displayName = effectiveLabel
        ? `${baseDisplayName} / ${effectiveLabel}`
        : baseDisplayName;
      const orderIndex = Math.min(
        bandItem?.treeOrderIndex ?? Number.MAX_SAFE_INTEGER,
        dosItem?.treeOrderIndex ?? Number.MAX_SAFE_INTEGER,
      );

      pending.push({
        id: groupId,
        displayName,
        variantSuffix: effectiveLabel,
        variantKey: bucket.key,
        bandNode: bandItem?.node ?? null,
        dosNode: dosItem?.node ?? null,
        orderIndex,
      });
    }
  }

  const allVariantIds = pending.map((item) => item.id);

  for (const item of pending) {
    const scfNode = pickSharedStageChild(scfChildren, 'scf', item.variantKey);
    const relaxNode = pickSharedStageChild(relaxChildren, 'relax', item.variantKey);
    const siblingVariantIds = allVariantIds.filter((vid) => vid !== item.id);

    const group = createGroupFromNodes({
      id: item.id,
      displayName: item.displayName,
      containerNodeId: containerNode ? containerNode.id : null,
      tier: 'primary',
      rule: 'material-container',
      variantSuffix: item.variantSuffix,
      siblingVariantIds,
      bandNode: item.bandNode,
      dosNode: item.dosNode,
      scfNode,
      relaxNode,
      containerNode,
      isLocalFlat: false,
    });

    primaryGroups.push({ group, treeOrderIndex: item.orderIndex });
    if (item.bandNode) claimedPrimaryNodeIds.add(item.bandNode.id);
    if (item.dosNode) claimedPrimaryNodeIds.add(item.dosNode.id);
  }

  if (containerNode && containerNode.isCalculation) {
    claimedPrimaryNodeIds.add(containerNode.id);
  }
}
