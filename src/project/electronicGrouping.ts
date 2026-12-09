/**
 * Stage-semantic electronic structure grouping and manual override engine.
 *
 * Implements bottom-up two-tier clustering over arbitrary asymmetric VASP project trees:
 * - Strict exclusion of convergence-test (`conv`) subtrees from all tiers.
 * - Tier 1 (`primary`):
 *   - Rule A (Material-first containers, arbitrary depth, single or multi-variant pairing)
 *   - Rule C (Task-first fallback: `band/<sample>` paired with `dos/<sample>`)
 *   - Rule B (Flat electronic directories with PROCAR, Line-mode KPOINTS, or no-explicit-stage fallback)
 * - Tier 2 (`auxiliary`):
 *   - `scf`, `relax`, and `bulk/*` / unclaimed generic directories with default VASP DOSCAR/EIGENVAL.
 * - Deterministic sorting without hard count truncation, plus immutable manual override support.
 *
 * Architecture invariant: zero React, Three.js, DOM, Node.js, or WASM dependencies.
 */
import { findProjectNodeById, isPotentiallyNonEmptyFile } from './projectScanner';
import type {
  CalculationBundle,
  ElectronicGroup,
  ElectronicGroupCapabilities,
  ElectronicGroupOverride,
  ElectronicGroupRule,
  ElectronicGroupTier,
  ProjectFileEntry,
  ProjectIndex,
  ProjectTreeNode,
  StageKind,
} from './types';

export type StageFileEvidence =
  | readonly string[]
  | readonly Pick<ProjectFileEntry, 'name' | 'size' | 'sizeKnown'>[]
  | CalculationBundle
  | null
  | undefined;

type ExplicitStageKind = Exclude<StageKind, 'generic'>;

interface TokenMatchSummary {
  readonly rawTokens: readonly string[];
  readonly lowerTokens: readonly string[];
  readonly hasConv: boolean;
  readonly hasBand: boolean;
  readonly hasDos: boolean;
  readonly hasScf: boolean;
  readonly hasRelax: boolean;
}

interface IndexedTreeNode {
  readonly node: ProjectTreeNode;
  readonly parent: ProjectTreeNode | null;
  readonly pathSegments: readonly string[];
  readonly treeOrderIndex: number;
  readonly inConvSubtree: boolean;
  readonly inBulkSubtree: boolean;
  readonly nameStage: ExplicitStageKind | null;
  readonly calcStage: StageKind;
}

interface OrderedElectronicGroup {
  readonly group: ElectronicGroup;
  readonly treeOrderIndex: number;
}

const CONV_TOKEN_RE = /^(?:conv|converge|convergence|ktest|encut)\d*$/;
const BAND_TOKEN_RE = /^(?:band|bands|bs|bandstructure|nscf)\d*$/;
const DOS_TOKEN_RE = /^(?:dos|pdos|tdos)\d*$/;
const SCF_TOKEN_RE = /^(?:scf|static|chg|singlepoint)\d*$/;
const RELAX_TOKEN_RE = /^(?:relax|opt|vcrelax|geom)\d*$/;
const BULK_SEGMENT_RE = /^bulk(?:[_\-\s.]|$)/i;
const PURE_DIGITS_RE = /^\d+$/;

function splitDirectoryTokens(dirName: string): {
  rawTokens: string[];
  lowerTokens: string[];
} {
  const trimmed = dirName.trim();
  if (!trimmed) {
    return { rawTokens: [], lowerTokens: [] };
  }
  const rawTokens = trimmed.split(/[_\-\s.]+/).filter((token) => token.length > 0);
  const lowerTokens = rawTokens.map((token) => token.toLowerCase());
  return { rawTokens, lowerTokens };
}

function hasAdjacentPair(tokens: readonly string[], first: string, second: string): boolean {
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i] === first && tokens[i + 1] === second) {
      return true;
    }
  }
  return false;
}

function analyzeStageTokens(dirName: string): TokenMatchSummary {
  const { rawTokens, lowerTokens } = splitDirectoryTokens(dirName);

  const hasConv = lowerTokens.some((tok) => CONV_TOKEN_RE.test(tok));
  const hasBand =
    lowerTokens.some((tok) => BAND_TOKEN_RE.test(tok)) ||
    hasAdjacentPair(lowerTokens, 'band', 'structure');
  const hasDos = lowerTokens.some((tok) => DOS_TOKEN_RE.test(tok));
  const hasScf =
    lowerTokens.some((tok) => SCF_TOKEN_RE.test(tok)) ||
    hasAdjacentPair(lowerTokens, 'single', 'point');
  const hasRelax =
    lowerTokens.some((tok) => RELAX_TOKEN_RE.test(tok)) ||
    hasAdjacentPair(lowerTokens, 'vc', 'relax');

  return {
    rawTokens,
    lowerTokens,
    hasConv,
    hasBand,
    hasDos,
    hasScf,
    hasRelax,
  };
}

function extractEvidenceFlags(evidence: StageFileEvidence): {
  hasEigenval: boolean;
  hasProcar: boolean;
  hasDoscar: boolean;
} {
  if (!evidence) {
    return { hasEigenval: false, hasProcar: false, hasDoscar: false };
  }

  let hasEigenval = false;
  let hasProcar = false;
  let hasDoscar = false;

  const entries: readonly (
    | string
    | Pick<ProjectFileEntry, 'name' | 'size' | 'sizeKnown'>
  )[] = 'files' in evidence ? evidence.files : evidence;

  for (const item of entries) {
    if (typeof item === 'string') {
      const lower = item.trim().toLowerCase();
      if (lower === 'eigenval') hasEigenval = true;
      else if (lower === 'procar') hasProcar = true;
      else if (lower === 'doscar') hasDoscar = true;
    } else {
      if (!isPotentiallyNonEmptyFile(item)) continue;
      const lower = item.name.trim().toLowerCase();
      if (lower === 'eigenval') hasEigenval = true;
      else if (lower === 'procar') hasProcar = true;
      else if (lower === 'doscar') hasDoscar = true;
    }
  }

  return { hasEigenval, hasProcar, hasDoscar };
}

/**
 * Pure name-based VASP stage classifier using case-insensitive word-boundary tokens.
 * Does not inspect files; returns `null` for general material/system folder names.
 */
export function classifyStageName(dirName: string): ExplicitStageKind | null {
  const summary = analyzeStageTokens(dirName);
  if (summary.lowerTokens.length === 0) return null;
  if (summary.hasConv) return 'conv';
  if (summary.hasBand) return 'band';
  if (summary.hasDos) return 'dos';
  if (summary.hasScf) return 'scf';
  if (summary.hasRelax) return 'relax';
  return null;
}

/**
 * Classify a VASP calculation directory into a semantic `StageKind` by combining
 * word-boundary directory name matching with actual non-empty file evidence.
 */
export function classifyCalculationStage(
  dirName: string,
  fileEvidence?: StageFileEvidence,
): StageKind {
  const summary = analyzeStageTokens(dirName);
  if (summary.lowerTokens.length === 0) return 'generic';

  if (summary.hasConv) return 'conv';

  const evidence = extractEvidenceFlags(fileEvidence);

  if (summary.hasBand && (evidence.hasEigenval || evidence.hasProcar)) {
    return 'band';
  }
  if (summary.hasDos && evidence.hasDoscar) {
    return 'dos';
  }
  if (summary.hasScf) {
    return 'scf';
  }
  if (summary.hasRelax) {
    return 'relax';
  }
  return 'generic';
}

/**
 * Extract the variant suffix from a staged folder name (e.g. `band_PBE` -> `PBE`,
 * `01_band_hse` -> `hse`, `HSE_band` -> `HSE`, `01_band` -> `null`).
 */
export function extractStageVariantSuffix(
  dirName: string,
  stage: ExplicitStageKind,
): string | null {
  const { rawTokens, lowerTokens } = splitDirectoryTokens(dirName);
  if (rawTokens.length === 0) return null;

  const isStageToken = (token: string): boolean => {
    switch (stage) {
      case 'conv':
        return CONV_TOKEN_RE.test(token);
      case 'band':
        return BAND_TOKEN_RE.test(token);
      case 'dos':
        return DOS_TOKEN_RE.test(token);
      case 'scf':
        return SCF_TOKEN_RE.test(token);
      case 'relax':
        return RELAX_TOKEN_RE.test(token);
    }
  };

  const skipIndices = new Set<number>();
  let firstStageIdx = -1;

  for (let i = 0; i < lowerTokens.length; i++) {
    const tok = lowerTokens[i]!;
    const next = lowerTokens[i + 1];

    if (stage === 'band' && tok === 'band' && next === 'structure') {
      skipIndices.add(i);
      skipIndices.add(i + 1);
      if (firstStageIdx === -1) firstStageIdx = i;
      i++;
      continue;
    }
    if (stage === 'scf' && tok === 'single' && next === 'point') {
      skipIndices.add(i);
      skipIndices.add(i + 1);
      if (firstStageIdx === -1) firstStageIdx = i;
      i++;
      continue;
    }
    if (stage === 'relax' && tok === 'vc' && next === 'relax') {
      skipIndices.add(i);
      skipIndices.add(i + 1);
      if (firstStageIdx === -1) firstStageIdx = i;
      i++;
      continue;
    }
    if (isStageToken(tok)) {
      skipIndices.add(i);
      if (firstStageIdx === -1) firstStageIdx = i;
    }
  }

  const remaining: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    if (skipIndices.has(i)) continue;
    const raw = rawTokens[i]!;
    // Strip leading numeric ordering prefixes such as `01_band` -> null, `01_band_pbe` -> `pbe`
    if (firstStageIdx !== -1 && i < firstStageIdx && PURE_DIGITS_RE.test(raw)) {
      continue;
    }
    remaining.push(raw);
  }

  if (remaining.length === 0) return null;
  return remaining.join('_');
}

function hasNonEmptyFile(node: ProjectTreeNode | null, lowerFileName: string): boolean {
  if (!node || !node.calculation) return false;
  return node.calculation.files.some(
    (file) =>
      file.name.toLowerCase() === lowerFileName && isPotentiallyNonEmptyFile(file),
  );
}

function hasLineModeKpoints(node: ProjectTreeNode | null): boolean {
  if (!node || !node.calculation) return false;
  return node.calculation.files.some(
    (file) =>
      file.name.toLowerCase() === 'kpoints' &&
      isPotentiallyNonEmptyFile(file) &&
      file.kpointsLineMode === true,
  );
}

function hasAnyNonEmptyStructure(node: ProjectTreeNode | null): boolean {
  return Boolean(node?.calculation?.primaryStructurePath);
}

function formatRelativeLabel(nodeId: string, containerNodeId: string | null): string {
  if (nodeId === '.') return './';
  if (containerNodeId && containerNodeId !== '.') {
    const prefix = `${containerNodeId}/`;
    if (nodeId.startsWith(prefix)) {
      return `${nodeId.slice(prefix.length)}/`;
    }
  }
  return `${nodeId}/`;
}

function buildSourceSummary(params: {
  containerNodeId: string | null;
  bandNodeId: string | null;
  dosNodeId: string | null;
  fermiNodeId: string | null;
  fermiSourceKind: 'doscar' | 'outcar' | null;
}): string {
  const parts: string[] = [];
  const { containerNodeId, bandNodeId, dosNodeId, fermiNodeId, fermiSourceKind } = params;

  if (bandNodeId !== null) {
    parts.push(`Band: ${formatRelativeLabel(bandNodeId, containerNodeId)}`);
  }
  if (dosNodeId !== null) {
    parts.push(`DOS: ${formatRelativeLabel(dosNodeId, containerNodeId)}`);
  }
  if (fermiNodeId !== null && fermiSourceKind !== null) {
    const fileLabel = fermiSourceKind === 'doscar' ? 'DOSCAR' : 'OUTCAR';
    parts.push(`EF: ${formatRelativeLabel(fermiNodeId, containerNodeId)}${fileLabel}`);
  }

  return parts.join(' · ');
}

function resolveFermiSelection(params: {
  bandNode: ProjectTreeNode | null;
  dosNode: ProjectTreeNode | null;
  scfNode: ProjectTreeNode | null;
  relaxNode: ProjectTreeNode | null;
  containerNode: ProjectTreeNode | null;
  isLocalFlat: boolean;
}): {
  fermiNodeId: string | null;
  fermiSourceKind: 'doscar' | 'outcar' | null;
  fermiSourceStage: StageKind | 'local' | null;
} {
  const { bandNode, dosNode, scfNode, relaxNode, containerNode, isLocalFlat } = params;
  const bandNodeId = bandNode?.id ?? null;

  if (dosNode && dosNode.id !== bandNodeId && hasNonEmptyFile(dosNode, 'doscar')) {
    return { fermiNodeId: dosNode.id, fermiSourceKind: 'doscar', fermiSourceStage: 'dos' };
  }
  if (scfNode && scfNode.id !== bandNodeId && hasNonEmptyFile(scfNode, 'outcar')) {
    return { fermiNodeId: scfNode.id, fermiSourceKind: 'outcar', fermiSourceStage: 'scf' };
  }
  if (relaxNode && relaxNode.id !== bandNodeId && hasNonEmptyFile(relaxNode, 'outcar')) {
    return { fermiNodeId: relaxNode.id, fermiSourceKind: 'outcar', fermiSourceStage: 'relax' };
  }
  if (
    containerNode &&
    containerNode.isCalculation &&
    containerNode.id !== bandNodeId &&
    hasNonEmptyFile(containerNode, 'outcar')
  ) {
    return {
      fermiNodeId: containerNode.id,
      fermiSourceKind: 'outcar',
      fermiSourceStage: classifyStageName(containerNode.name) ?? 'scf',
    };
  }
  if (bandNode && hasNonEmptyFile(bandNode, 'doscar')) {
    return {
      fermiNodeId: bandNode.id,
      fermiSourceKind: 'doscar',
      fermiSourceStage: isLocalFlat ? 'local' : 'band',
    };
  }
  if (bandNode && hasNonEmptyFile(bandNode, 'outcar')) {
    return {
      fermiNodeId: bandNode.id,
      fermiSourceKind: 'outcar',
      fermiSourceStage: isLocalFlat ? 'local' : 'band',
    };
  }
  if (dosNode && hasNonEmptyFile(dosNode, 'doscar')) {
    return {
      fermiNodeId: dosNode.id,
      fermiSourceKind: 'doscar',
      fermiSourceStage: isLocalFlat ? 'local' : 'dos',
    };
  }
  if (dosNode && hasNonEmptyFile(dosNode, 'outcar')) {
    return {
      fermiNodeId: dosNode.id,
      fermiSourceKind: 'outcar',
      fermiSourceStage: isLocalFlat ? 'local' : 'dos',
    };
  }
  return { fermiNodeId: null, fermiSourceKind: null, fermiSourceStage: null };
}

function resolveStructureNodeId(
  candidates: readonly (ProjectTreeNode | null)[],
): string | null {
  for (const candidate of candidates) {
    if (candidate && hasAnyNonEmptyStructure(candidate)) {
      return candidate.id;
    }
  }
  return null;
}

function buildCapabilities(params: {
  bandNode: ProjectTreeNode | null;
  dosNode: ProjectTreeNode | null;
  structureNodeId: string | null;
  fermiNodeId: string | null;
}): ElectronicGroupCapabilities {
  const { bandNode, dosNode, structureNodeId, fermiNodeId } = params;
  const hasProcar = hasNonEmptyFile(bandNode, 'procar');
  const hasBand = hasNonEmptyFile(bandNode, 'eigenval') || hasProcar;
  const hasDos = hasNonEmptyFile(dosNode, 'doscar');
  const hasKpoints = hasNonEmptyFile(bandNode, 'kpoints');
  return {
    hasBand,
    hasDos,
    hasProcar,
    hasKpoints,
    hasStructure: structureNodeId !== null,
    hasFermi: fermiNodeId !== null,
  };
}

function createGroupFromNodes(params: {
  id: string;
  displayName: string;
  containerNodeId: string | null;
  tier: ElectronicGroupTier;
  rule: ElectronicGroupRule;
  variantSuffix: string | null;
  siblingVariantIds?: readonly string[];
  bandNode: ProjectTreeNode | null;
  dosNode: ProjectTreeNode | null;
  scfNode: ProjectTreeNode | null;
  relaxNode: ProjectTreeNode | null;
  containerNode: ProjectTreeNode | null;
  isLocalFlat: boolean;
}): ElectronicGroup {
  const {
    id,
    displayName,
    containerNodeId,
    tier,
    rule,
    variantSuffix,
    siblingVariantIds,
    bandNode,
    dosNode,
    scfNode,
    relaxNode,
    containerNode,
    isLocalFlat,
  } = params;

  const fermi = resolveFermiSelection({
    bandNode,
    dosNode,
    scfNode,
    relaxNode,
    containerNode,
    isLocalFlat,
  });

  const structureNodeId = resolveStructureNodeId([
    bandNode,
    dosNode,
    scfNode,
    relaxNode,
    containerNode,
  ]);

  const capabilities = buildCapabilities({
    bandNode,
    dosNode,
    structureNodeId,
    fermiNodeId: fermi.fermiNodeId,
  });

  const sourceSummary = buildSourceSummary({
    containerNodeId,
    bandNodeId: bandNode?.id ?? null,
    dosNodeId: dosNode?.id ?? null,
    fermiNodeId: fermi.fermiNodeId,
    fermiSourceKind: fermi.fermiSourceKind,
  });

  return {
    id,
    displayName,
    containerNodeId,
    tier,
    rule,
    variantSuffix,
    ...(siblingVariantIds && siblingVariantIds.length > 0 ? { siblingVariantIds } : {}),
    bandNodeId: bandNode?.id ?? null,
    dosNodeId: dosNode?.id ?? null,
    scfNodeId: scfNode?.id ?? null,
    relaxNodeId: relaxNode?.id ?? null,
    fermiNodeId: fermi.fermiNodeId,
    fermiSourceKind: fermi.fermiSourceKind,
    fermiSourceStage: fermi.fermiSourceStage,
    structureNodeId,
    sourceSummary,
    capabilities,
    hasManualOverride: false,
  };
}

function indexProjectTree(rootNodes: readonly ProjectTreeNode[]): {
  allNodes: IndexedTreeNode[];
  byId: Map<string, IndexedTreeNode>;
} {
  const allNodes: IndexedTreeNode[] = [];
  const byId = new Map<string, IndexedTreeNode>();
  let orderCounter = 0;

  const walk = (
    nodes: readonly ProjectTreeNode[],
    parent: ProjectTreeNode | null,
    parentSegments: readonly string[],
    parentInConv: boolean,
    parentInBulk: boolean,
  ): void => {
    for (const node of nodes) {
      const nameStage = classifyStageName(node.name);
      const inConvSubtree = parentInConv || nameStage === 'conv';
      const inBulkSubtree = parentInBulk || BULK_SEGMENT_RE.test(node.name.trim());
      const calcStage: StageKind =
        node.isCalculation && node.calculation
          ? classifyCalculationStage(node.name, node.calculation)
          : inConvSubtree
            ? 'conv'
            : 'generic';

      const pathSegments =
        node.id === '.' ? [] : [...parentSegments, node.name];

      const indexed: IndexedTreeNode = {
        node,
        parent,
        pathSegments,
        treeOrderIndex: orderCounter++,
        inConvSubtree,
        inBulkSubtree,
        nameStage,
        calcStage,
      };

      allNodes.push(indexed);
      byId.set(node.id, indexed);

      if (node.children.length > 0) {
        walk(node.children, node, pathSegments, inConvSubtree, inBulkSubtree);
      }
    }
  };

  walk(rootNodes, null, [], false, false);
  return { allNodes, byId };
}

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

function processMaterialContainer(params: {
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
  interface VariantBucket {
    readonly key: string;
    label: string | null;
    readonly bands: IndexedTreeNode[];
    readonly doses: IndexedTreeNode[];
    orderIndex: number;
  }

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
  interface PendingVariant {
    readonly id: string;
    readonly displayName: string;
    readonly variantSuffix: string | null;
    readonly variantKey: string;
    readonly bandNode: ProjectTreeNode | null;
    readonly dosNode: ProjectTreeNode | null;
    readonly orderIndex: number;
  }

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

  interface SampleAccumulator {
    readonly key: string;
    readonly sampleName: string;
    bandNode: ProjectTreeNode | null;
    dosNode: ProjectTreeNode | null;
    scfNode: ProjectTreeNode | null;
    relaxNode: ProjectTreeNode | null;
    orderIndex: number;
  }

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

  // Pass 1 (Rule A): Material-first containers (including synthetic unwrapped project root)
  processMaterialContainer({
    containerNode: null,
    containerMeta: null,
    directChildNodes: projectIndex.rootNodes,
    projectName: projectIndex.name,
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
      projectName: projectIndex.name,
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
        : projectIndex.name;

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
        : projectIndex.name;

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

function inferLeafName(nodeId: string): string {
  const parts = nodeId.split('/').filter((seg) => seg.length > 0);
  return parts[parts.length - 1] ?? nodeId;
}

/**
 * Pure immutable manual pairing override for any `ElectronicGroup`.
 * Allows replacing or clearing `bandNodeId`, `dosNodeId`, and/or `fermiNodeId`.
 * When `projectIndex` is provided, file capabilities and Fermi file kind are refreshed directly
 * from the target nodes.
 */
export function applyManualGroupOverride(
  group: ElectronicGroup,
  override: ElectronicGroupOverride,
  projectIndex?: ProjectIndex,
): ElectronicGroup {
  const hasBandOverride = override.bandNodeId !== undefined;
  const hasDosOverride = override.dosNodeId !== undefined;
  const hasFermiOverride = override.fermiNodeId !== undefined;

  if (!hasBandOverride && !hasDosOverride && !hasFermiOverride) {
    return group;
  }

  const nextBandNodeId =
    override.bandNodeId !== undefined ? override.bandNodeId : group.bandNodeId;
  const nextDosNodeId =
    override.dosNodeId !== undefined ? override.dosNodeId : group.dosNodeId;
  const nextFermiNodeId =
    override.fermiNodeId !== undefined ? override.fermiNodeId : group.fermiNodeId;

  let nextFermiSourceKind = group.fermiSourceKind;
  let nextFermiSourceStage = group.fermiSourceStage;
  let nextStructureNodeId = group.structureNodeId;
  let nextCapabilities: ElectronicGroupCapabilities;

  if (projectIndex) {
    const bandNode = nextBandNodeId
      ? findProjectNodeById(projectIndex.rootNodes, nextBandNodeId)
      : null;
    const dosNode = nextDosNodeId
      ? findProjectNodeById(projectIndex.rootNodes, nextDosNodeId)
      : null;
    const scfNode = group.scfNodeId
      ? findProjectNodeById(projectIndex.rootNodes, group.scfNodeId)
      : null;
    const relaxNode = group.relaxNodeId
      ? findProjectNodeById(projectIndex.rootNodes, group.relaxNodeId)
      : null;
    const fermiNode = nextFermiNodeId
      ? findProjectNodeById(projectIndex.rootNodes, nextFermiNodeId)
      : null;

    if (hasFermiOverride) {
      if (!fermiNode) {
        nextFermiSourceKind = null;
        nextFermiSourceStage = null;
      } else {
        const fermiStage = classifyCalculationStage(fermiNode.name, fermiNode.calculation);
        const hasDoscar = hasNonEmptyFile(fermiNode, 'doscar');
        const hasOutcar = hasNonEmptyFile(fermiNode, 'outcar');
        if (hasDoscar && (fermiNode.id === nextDosNodeId || fermiStage === 'dos' || !hasOutcar)) {
          nextFermiSourceKind = 'doscar';
        } else if (hasOutcar) {
          nextFermiSourceKind = 'outcar';
        } else if (hasDoscar) {
          nextFermiSourceKind = 'doscar';
        } else {
          nextFermiSourceKind = null;
        }
        nextFermiSourceStage =
          nextFermiSourceKind !== null
            ? fermiStage === 'generic'
              ? 'local'
              : fermiStage
            : null;
      }
    }

    nextStructureNodeId =
      resolveStructureNodeId([bandNode, dosNode, scfNode, relaxNode, fermiNode]) ??
      group.structureNodeId;

    nextCapabilities = buildCapabilities({
      bandNode,
      dosNode,
      structureNodeId: nextStructureNodeId,
      fermiNodeId: nextFermiNodeId,
    });
  } else {
    if (hasFermiOverride) {
      if (nextFermiNodeId === null) {
        nextFermiSourceKind = null;
        nextFermiSourceStage = null;
      } else if (nextFermiNodeId !== group.fermiNodeId) {
        const inferredStage = classifyStageName(inferLeafName(nextFermiNodeId));
        nextFermiSourceKind =
          nextFermiNodeId === nextDosNodeId || inferredStage === 'dos'
            ? 'doscar'
            : 'outcar';
        nextFermiSourceStage = inferredStage ?? 'local';
      }
    }

    nextCapabilities = {
      hasBand: nextBandNodeId !== null,
      hasDos: nextDosNodeId !== null,
      hasProcar:
        nextBandNodeId === group.bandNodeId ? group.capabilities.hasProcar : false,
      hasKpoints:
        nextBandNodeId === group.bandNodeId ? group.capabilities.hasKpoints : false,
      hasStructure: nextStructureNodeId !== null,
      hasFermi: nextFermiNodeId !== null,
    };
  }

  const nextSourceSummary = buildSourceSummary({
    containerNodeId: group.containerNodeId,
    bandNodeId: nextBandNodeId,
    dosNodeId: nextDosNodeId,
    fermiNodeId: nextFermiNodeId,
    fermiSourceKind: nextFermiSourceKind,
  });

  return {
    ...group,
    bandNodeId: nextBandNodeId,
    dosNodeId: nextDosNodeId,
    fermiNodeId: nextFermiNodeId,
    fermiSourceKind: nextFermiSourceKind,
    fermiSourceStage: nextFermiSourceStage,
    structureNodeId: nextStructureNodeId,
    sourceSummary: nextSourceSummary,
    capabilities: nextCapabilities,
    hasManualOverride: true,
  };
}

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
