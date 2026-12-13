/**
 * Pure VASP stage-semantic classifier, variant suffix extractor, and single-pass
 * project tree indexer for electronic structure grouping.
 *
 * Architecture invariant: zero React, Three.js, DOM, IndexedDB, Node.js, or WASM dependencies.
 */
import { isPotentiallyNonEmptyFile } from '../scanner/fileClassifier';
import type {
  CalculationBundle,
  ProjectFileEntry,
  ProjectTreeNode,
  StageKind,
} from '../types';

export type StageFileEvidence =
  | readonly string[]
  | readonly Pick<ProjectFileEntry, 'name' | 'size' | 'sizeKnown'>[]
  | CalculationBundle
  | null
  | undefined;

export type ExplicitStageKind = Exclude<StageKind, 'generic'>;

interface TokenMatchSummary {
  readonly rawTokens: readonly string[];
  readonly lowerTokens: readonly string[];
  readonly hasConv: boolean;
  readonly hasBand: boolean;
  readonly hasDos: boolean;
  readonly hasScf: boolean;
  readonly hasRelax: boolean;
}

export interface IndexedTreeNode {
  readonly node: ProjectTreeNode;
  readonly parent: ProjectTreeNode | null;
  readonly pathSegments: readonly string[];
  readonly treeOrderIndex: number;
  readonly inConvSubtree: boolean;
  readonly inBulkSubtree: boolean;
  readonly nameStage: ExplicitStageKind | null;
  readonly calcStage: StageKind;
}

const CONV_TOKEN_RE = /^(?:conv|converge|convergence|ktest|encut|test)\d*$/;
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

export function indexProjectTree(rootNodes: readonly ProjectTreeNode[]): {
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
