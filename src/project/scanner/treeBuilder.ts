/**
 * Headless VASP project calculation tree builder, pure tree filtering,
 * and DFS calculation node traversal utilities.
 *
 * Implements composite nested `isCalculation` recognition, single pure-container
 * top-level wrapper unwrapping, empty-subtree pruning, and common subfolder counting.
 *
 * Architecture invariant: zero React, Three.js, DOM, IndexedDB, Node.js, or WASM dependencies.
 */
import type {
  CalculationBundle,
  CommonSubfolderSummary,
  ProjectFileEntry,
  ProjectFilterMode,
  ProjectIndex,
  ProjectRawTreeNode,
  ProjectTreeNode,
  RawProjectFileInput,
  ScanProjectOptions,
} from '../types';
import { normalizeArchivePath } from '../zipReader';
import {
  buildCalculationBundle,
  classifyProjectFileMetadata,
  isBlacklistedDirSegment,
  isCalculationDir,
  isIgnoredLargeVaspFile,
  isIgnoredNoiseFile,
  isWavecarFile,
  NATURAL_COLLATOR,
  stripZipExtension,
} from './fileClassifier';

interface NormalizedEntry {
  readonly sourcePath: string;
  readonly segments: readonly string[];
  readonly size: number;
  readonly sizeKnown?: boolean;
  readonly lastModified?: number;
  readonly kpointsLineMode?: boolean;
  readonly isWavecar?: boolean;
}

interface MutableDirBucket {
  readonly name: string;
  readonly relativePath: string;
  readonly files: ProjectFileEntry[];
  wavecarFile: ProjectFileEntry | null;
  readonly children: Map<string, MutableDirBucket>;
}

function finalizeBucket(
  bucket: MutableDirBucket,
  folderNameCounts: Map<string, number>,
): ProjectTreeNode | null {
  const childNodes: ProjectTreeNode[] = [];
  let descendantCount = 0;

  const sortedChildBuckets = Array.from(bucket.children.values()).sort((a, b) =>
    NATURAL_COLLATOR.compare(a.name, b.name),
  );

  for (const child of sortedChildBuckets) {
    const finalized = finalizeBucket(child, folderNameCounts);
    if (finalized !== null) {
      childNodes.push(finalized);
      descendantCount += finalized.descendantCalculationCount;
    }
  }

  const calc = isCalculationDir(bucket.files);
  const totalCount = descendantCount + (calc ? 1 : 0);

  // Prune subtrees containing zero calculation nodes
  if (totalCount === 0) {
    return null;
  }

  let bundle: CalculationBundle | null = null;
  if (calc) {
    bundle = buildCalculationBundle(bucket.files, bucket.wavecarFile);
    folderNameCounts.set(bucket.name, (folderNameCounts.get(bucket.name) ?? 0) + 1);
  }

  return {
    id: bucket.relativePath || '.',
    name: bucket.name,
    relativePath: bucket.relativePath,
    isCalculation: calc,
    calculation: bundle,
    children: childNodes,
    descendantCalculationCount: totalCount,
  };
}

function finalizeRawBucket(bucket: MutableDirBucket): ProjectRawTreeNode | null {
  const sortedFiles = [...bucket.files].sort((a, b) =>
    NATURAL_COLLATOR.compare(a.name, b.name),
  );
  const childNodes: ProjectRawTreeNode[] = [];

  const sortedChildBuckets = Array.from(bucket.children.values()).sort((a, b) =>
    NATURAL_COLLATOR.compare(a.name, b.name),
  );

  for (const child of sortedChildBuckets) {
    const finalized = finalizeRawBucket(child);
    if (finalized !== null) {
      childNodes.push(finalized);
    }
  }

  if (sortedFiles.length === 0 && childNodes.length === 0) {
    return null;
  }

  return {
    id: bucket.relativePath || '.',
    name: bucket.name,
    relativePath: bucket.relativePath,
    files: sortedFiles,
    children: childNodes,
  };
}

/**
 * Scan raw file entries (from a folder or lazy ZIP index) into a pruned,
 * normalized, immutable `ProjectIndex` (plus full non-blacklisted `rawRootNodes`).
 */
export function scanProjectFiles(
  rawFiles: readonly RawProjectFileInput[],
  options: ScanProjectOptions,
): ProjectIndex {
  const importedAt = options.importedAt ?? Date.now();
  const baseProjectName = stripZipExtension(options.projectName);
  let ignoredLargeFileCount = 0;
  const surviving: NormalizedEntry[] = [];

  for (const raw of rawFiles) {
    const normalized = normalizeArchivePath(raw.path);
    if (normalized === null) continue;

    const segments = normalized.split('/');
    const dirSegments = segments.slice(0, -1);
    const fileName = segments[segments.length - 1]!;

    if (dirSegments.some((seg) => isBlacklistedDirSegment(seg))) {
      continue;
    }
    if (isIgnoredNoiseFile(fileName)) {
      continue;
    }
    const isWavecar = isWavecarFile(fileName);
    if (!isWavecar && isIgnoredLargeVaspFile(fileName)) {
      ignoredLargeFileCount++;
      continue;
    }

    const safeSize = Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : 0;
    const sizeKnown = typeof raw.sizeKnown === 'boolean' ? raw.sizeKnown : undefined;
    const safeLastModified =
      typeof raw.lastModified === 'number' &&
      Number.isFinite(raw.lastModified) &&
      raw.lastModified >= 0
        ? raw.lastModified
        : undefined;
    const kpointsLineMode =
      typeof raw.kpointsLineMode === 'boolean' ? raw.kpointsLineMode : undefined;

    surviving.push({
      sourcePath: normalized,
      segments,
      size: safeSize,
      ...(sizeKnown !== undefined ? { sizeKnown } : {}),
      ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
      ...(kpointsLineMode !== undefined ? { kpointsLineMode } : {}),
      ...(isWavecar ? { isWavecar: true } : {}),
    });
  }

  // Unwrap a single outer pure-container folder (zero direct non-ignored files)
  let projectName = baseProjectName;
  let unwrappedEntries = surviving;

  if (surviving.length > 0) {
    const allNested = surviving.every((entry) => entry.segments.length >= 2);
    if (allNested) {
      const candidateRoot = surviving[0]!.segments[0]!;
      const sharesCommonRoot = surviving.every((entry) => entry.segments[0] === candidateRoot);
      const hasDirectFilesInRoot = surviving.some((entry) => entry.segments.length === 2);

      if (sharesCommonRoot && !hasDirectFilesInRoot) {
        projectName = candidateRoot;
        unwrappedEntries = surviving.map((entry) => ({
          sourcePath: entry.sourcePath,
          segments: entry.segments.slice(1),
          size: entry.size,
          ...(entry.sizeKnown !== undefined ? { sizeKnown: entry.sizeKnown } : {}),
          ...(entry.lastModified !== undefined ? { lastModified: entry.lastModified } : {}),
          ...(entry.kpointsLineMode !== undefined
            ? { kpointsLineMode: entry.kpointsLineMode }
            : {}),
          ...(entry.isWavecar ? { isWavecar: true } : {}),
        }));
      }
    }
  }

  // Build mutable directory tree
  const syntheticRoot: MutableDirBucket = {
    name: projectName,
    relativePath: '',
    files: [],
    wavecarFile: null,
    children: new Map(),
  };

  for (const entry of unwrappedEntries) {
    const relativePath = entry.segments.join('/');
    const fileName = entry.segments[entry.segments.length - 1]!;
    const dirSegments = entry.segments.slice(0, -1);
    const meta = classifyProjectFileMetadata(fileName);

    const fileEntry: ProjectFileEntry = {
      id: relativePath,
      name: fileName,
      relativePath,
      sourcePath: entry.sourcePath,
      size: entry.size,
      ...(entry.sizeKnown !== undefined ? { sizeKnown: entry.sizeKnown } : {}),
      role: entry.isWavecar ? 'other' : meta.role,
      fileCategory: entry.isWavecar ? 'other' : meta.fileCategory,
      isTextViewable: entry.isWavecar ? false : meta.isTextViewable,
      ...(!entry.isWavecar && meta.preferredPreviewMode !== undefined
        ? { preferredPreviewMode: meta.preferredPreviewMode }
        : {}),
      cached: false,
      ...(entry.lastModified !== undefined ? { lastModified: entry.lastModified } : {}),
      ...(entry.kpointsLineMode !== undefined
        ? { kpointsLineMode: entry.kpointsLineMode }
        : {}),
    };

    let cursor = syntheticRoot;
    let pathAcc = '';
    for (const seg of dirSegments) {
      pathAcc = pathAcc ? `${pathAcc}/${seg}` : seg;
      let next = cursor.children.get(seg);
      if (!next) {
        next = {
          name: seg,
          relativePath: pathAcc,
          files: [],
          wavecarFile: null,
          children: new Map(),
        };
        cursor.children.set(seg, next);
      }
      cursor = next;
    }

    if (entry.isWavecar) {
      cursor.wavecarFile = fileEntry;
    } else {
      cursor.files.push(fileEntry);
    }
  }

  const folderNameCounts = new Map<string, number>();
  let rootNodes: ProjectTreeNode[] = [];
  let calculationCount = 0;

  if (isCalculationDir(syntheticRoot.files)) {
    // Files exist directly at the root level: emit a synthetic root calculation node
    const rootNode = finalizeBucket(syntheticRoot, folderNameCounts);
    if (rootNode !== null) {
      rootNodes = [rootNode];
      calculationCount = rootNode.descendantCalculationCount;
    }
  } else {
    const sortedTopBuckets = Array.from(syntheticRoot.children.values()).sort((a, b) =>
      NATURAL_COLLATOR.compare(a.name, b.name),
    );
    for (const bucket of sortedTopBuckets) {
      const node = finalizeBucket(bucket, folderNameCounts);
      if (node !== null) {
        rootNodes.push(node);
        calculationCount += node.descendantCalculationCount;
      }
    }
  }

  let rawRootNodes: ProjectRawTreeNode[] = [];
  if (syntheticRoot.files.length > 0) {
    const rawRoot = finalizeRawBucket(syntheticRoot);
    if (rawRoot !== null) {
      rawRootNodes = [rawRoot];
    }
  } else {
    const sortedTopBuckets = Array.from(syntheticRoot.children.values()).sort((a, b) =>
      NATURAL_COLLATOR.compare(a.name, b.name),
    );
    for (const bucket of sortedTopBuckets) {
      const node = finalizeRawBucket(bucket);
      if (node !== null) {
        rawRootNodes.push(node);
      }
    }
  }

  const commonSubfolderNames: CommonSubfolderSummary[] = Array.from(folderNameCounts.entries())
    .filter(([, count]) => count >= 2)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return NATURAL_COLLATOR.compare(a.name, b.name);
    });

  const projectId =
    options.projectId ??
    `project-${options.sourceType}-${projectName}-${importedAt}`;

  return {
    id: projectId,
    name: projectName,
    sourceType: options.sourceType,
    importedAt,
    rootNodes,
    rawRootNodes,
    calculationCount,
    ignoredLargeFileCount,
    commonSubfolderNames,
  };
}

function matchesFilterMode(node: ProjectTreeNode, mode: ProjectFilterMode): boolean {
  if (!node.isCalculation || !node.calculation) return false;
  if (mode === 'all') return true;
  if (mode === 'has-structure') {
    return node.calculation.primaryStructurePath !== null;
  }
  return node.calculation.roleFlags.hasContcar;
}

function filterNodesRecursive(
  nodes: readonly ProjectTreeNode[],
  normalizedQuery: string,
  mode: ProjectFilterMode,
  ancestorQueryMatched: boolean,
): ProjectTreeNode[] {
  const result: ProjectTreeNode[] = [];

  for (const node of nodes) {
    const selfQueryMatch =
      normalizedQuery.length === 0 ||
      ancestorQueryMatched ||
      node.name.toLowerCase().includes(normalizedQuery) ||
      node.relativePath.toLowerCase().includes(normalizedQuery);

    const filteredChildren = filterNodesRecursive(
      node.children,
      normalizedQuery,
      mode,
      selfQueryMatch,
    );

    const childCalcCount = filteredChildren.reduce(
      (sum, child) => sum + child.descendantCalculationCount,
      0,
    );

    const selfMatches =
      node.isCalculation && selfQueryMatch && matchesFilterMode(node, mode);

    const nextDescendantCount = childCalcCount + (selfMatches ? 1 : 0);
    if (nextDescendantCount === 0) {
      continue;
    }

    result.push({
      ...node,
      isCalculation: selfMatches,
      calculation: selfMatches ? node.calculation : null,
      children: filteredChildren,
      descendantCalculationCount: nextDescendantCount,
    });
  }

  return result;
}

/**
 * Pure tree filter supporting keyword matching (against folder name or relative path)
 * and calculation role filtering (`all`, `has-structure`, `has-contcar`).
 * Automatically recomputes `descendantCalculationCount` and prunes empty branches.
 */
export function filterProjectTree(
  nodes: readonly ProjectTreeNode[],
  query: string,
  mode: ProjectFilterMode = 'all',
): ProjectTreeNode[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length === 0 && mode === 'all') {
    return [...nodes];
  }
  return filterNodesRecursive(nodes, normalizedQuery, mode, false);
}

/**
 * Flatten all calculation nodes (`isCalculation === true`) in deterministic DFS order.
 */
export function collectCalculationNodes(
  nodes: readonly ProjectTreeNode[],
): ProjectTreeNode[] {
  const collected: ProjectTreeNode[] = [];
  const walk = (list: readonly ProjectTreeNode[]) => {
    for (const node of list) {
      if (node.isCalculation) {
        collected.push(node);
      }
      if (node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return collected;
}

/**
 * Collect all calculation nodes whose folder name matches `folderName`
 * (case-insensitive, e.g. selecting every `relax` subfolder across a project).
 */
export function collectCalculationNodesByFolderName(
  nodes: readonly ProjectTreeNode[],
  folderName: string,
): ProjectTreeNode[] {
  const target = folderName.trim().toLowerCase();
  if (!target) return [];
  return collectCalculationNodes(nodes).filter(
    (node) => node.name.toLowerCase() === target,
  );
}

/**
 * Locate a project tree node by its `id` (or `relativePath`) via DFS.
 */
export function findProjectNodeById(
  nodes: readonly ProjectTreeNode[],
  nodeId: string,
): ProjectTreeNode | null {
  for (const node of nodes) {
    if (node.id === nodeId) return node;
    if (node.children.length > 0) {
      const found = findProjectNodeById(node.children, nodeId);
      if (found !== null) return found;
    }
  }
  return null;
}

/**
 * Locate a raw directory tree node by its `id` (or `relativePath`) via DFS.
 */
export function findRawTreeNodeById(
  nodes: readonly ProjectRawTreeNode[] | undefined,
  nodeId: string,
): ProjectRawTreeNode | null {
  if (!nodes || nodes.length === 0) return null;
  for (const node of nodes) {
    if (node.id === nodeId) return node;
    if (node.children.length > 0) {
      const found = findRawTreeNodeById(node.children, nodeId);
      if (found !== null) return found;
    }
  }
  return null;
}
