/**
 * Headless VASP project scanner and recursive calculation tree builder.
 *
 * Implements:
 * 1. Strict large-file and OS/VCS noise blacklisting with ignored large-file accounting.
 * 2. VASP file role classification (structure, electronic, energy, config, other).
 * 3. Composite nested calculation folder recognition (parent and child folders can both
 *    be independent calculation nodes).
 * 4. Pure container top-level wrapper unwrapping and empty-subtree pruning.
 * 5. Representative structure election with 0-byte CONTCAR fallback detection.
 * 6. Common calculation subfolder statistics and pure tree filtering / traversal utilities.
 *
 * Architecture invariant: zero React, Three.js, DOM, Node.js, or WASM dependencies.
 */
import type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
} from './handleStorage';
import type {
  CalculationBundle,
  CalculationRoleFlags,
  CommonSubfolderSummary,
  ProjectFileEntry,
  ProjectFilterMode,
  ProjectIndex,
  ProjectTreeNode,
  RawProjectFileInput,
  ScanProjectOptions,
  VaspFileRole,
} from './types';
import { normalizeArchivePath } from './zipReader';

const IGNORED_DIR_SEGMENTS = new Set(['__macosx', '.git', 'node_modules']);

const IGNORED_NOISE_FILES = new Set(['.ds_store', 'thumbs.db']);

const IGNORED_LARGE_EXACT_FILES = new Set([
  'wavecar',
  'chg',
  'chgcar',
  'locpot',
  'elfcar',
  'tmpcar',
  'xdatcar',
  'report',
]);

const ELECTRONIC_EXACT_FILES = new Set(['doscar', 'eigenval', 'procar', 'vasprun.xml']);
const ENERGY_EXACT_FILES = new Set(['outcar', 'oszicar']);
const CONFIG_EXACT_FILES = new Set(['incar', 'kpoints', 'potcar']);

const NATURAL_COLLATOR = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});

/**
 * Returns `true` if a directory path segment is on the noise/VCS blacklist
 * (`__MACOSX`, `.git`, `node_modules`).
 */
export function isBlacklistedDirSegment(segment: string): boolean {
  return IGNORED_DIR_SEGMENTS.has(segment.trim().toLowerCase());
}

/**
 * Returns `true` if a filename matches the VASP large binary/trajectory blacklist
 * (`WAVECAR`, `CHG`, `CHGCAR`, `AECCAR*`, `LOCPOT`, `ELFCAR`, `TMPCAR`, `PARCHG*`,
 * `XDATCAR`, `REPORT`).
 */
export function isIgnoredLargeVaspFile(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  if (IGNORED_LARGE_EXACT_FILES.has(lower)) return true;
  if (lower.startsWith('aeccar')) return true;
  if (lower.startsWith('parchg')) return true;
  return false;
}

/**
 * Returns `true` if a filename is OS metadata noise (`.DS_Store`, `Thumbs.db`).
 */
export function isIgnoredNoiseFile(fileName: string): boolean {
  return IGNORED_NOISE_FILES.has(fileName.trim().toLowerCase());
}

function isContcarName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    lower === 'contcar' ||
    lower.startsWith('contcar_') ||
    lower.startsWith('contcar.') ||
    lower.startsWith('contcar-') ||
    lower.endsWith('_contcar') ||
    lower.endsWith('-contcar') ||
    lower.endsWith('.contcar')
  );
}

function isPoscarName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    lower === 'poscar' ||
    lower.startsWith('poscar_') ||
    lower.startsWith('poscar.') ||
    lower.startsWith('poscar-') ||
    lower.endsWith('_poscar') ||
    lower.endsWith('-poscar') ||
    lower.endsWith('.poscar')
  );
}

function isOtherStructureName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    lower.endsWith('.vasp') ||
    lower.endsWith('.cif') ||
    lower.endsWith('.xyz') ||
    lower.endsWith('.extxyz')
  );
}

/**
 * Classify a non-blacklisted file into its VASP / crystal role.
 */
export function classifyVaspFileRole(fileName: string): VaspFileRole {
  const trimmed = fileName.trim();
  const lower = trimmed.toLowerCase();
  if (isContcarName(trimmed) || isPoscarName(trimmed) || isOtherStructureName(trimmed)) {
    return 'structure';
  }
  if (ELECTRONIC_EXACT_FILES.has(lower)) {
    return 'electronic';
  }
  if (ENERGY_EXACT_FILES.has(lower)) {
    return 'energy';
  }
  if (CONFIG_EXACT_FILES.has(lower)) {
    return 'config';
  }
  return 'other';
}

function getStructurePriority(fileName: string): number {
  const lower = fileName.toLowerCase();
  if (lower === 'contcar') return 0;
  if (isContcarName(fileName)) return 1;
  if (lower === 'poscar') return 2;
  if (isPoscarName(fileName)) return 3;
  if (lower.endsWith('.vasp')) return 4;
  if (lower.endsWith('.cif')) return 5;
  if (lower.endsWith('.xyz') || lower.endsWith('.extxyz')) return 6;
  return 7;
}

function stripArchiveExtension(name: string): string {
  const cleaned = name.trim().replace(/\.zip$/i, '').trim();
  return cleaned || 'Project';
}

interface NormalizedEntry {
  readonly sourcePath: string;
  readonly segments: readonly string[];
  readonly size: number;
  readonly lastModified?: number;
  readonly kpointsLineMode?: boolean;
}

interface MutableDirBucket {
  readonly name: string;
  readonly relativePath: string;
  readonly files: ProjectFileEntry[];
  readonly children: Map<string, MutableDirBucket>;
}

function buildCalculationBundle(files: readonly ProjectFileEntry[]): CalculationBundle {
  const sortedFiles = [...files].sort((a, b) => NATURAL_COLLATOR.compare(a.name, b.name));

  const structureFiles = sortedFiles
    .filter((f) => f.role === 'structure')
    .sort((a, b) => {
      const rankDiff = getStructurePriority(a.name) - getStructurePriority(b.name);
      if (rankDiff !== 0) return rankDiff;
      return NATURAL_COLLATOR.compare(a.name, b.name);
    });

  const nonEmptyStructures = structureFiles.filter((f) => f.size > 0);
  const contcarFiles = structureFiles.filter((f) => isContcarName(f.name));
  const nonEmptyContcars = contcarFiles.filter((f) => f.size > 0);
  const nonEmptyPoscars = structureFiles.filter((f) => isPoscarName(f.name) && f.size > 0);
  const nonEmptyOthers = structureFiles.filter(
    (f) => !isContcarName(f.name) && !isPoscarName(f.name) && f.size > 0,
  );

  const primary = nonEmptyStructures[0] ?? null;
  const emptyContcarFallback =
    contcarFiles.length > 0 &&
    nonEmptyContcars.length === 0 &&
    primary !== null;

  const lowerNames = new Set(sortedFiles.map((f) => f.name.toLowerCase()));
  const roleFlags: CalculationRoleFlags = {
    hasContcar: nonEmptyContcars.length > 0,
    hasPoscar: nonEmptyPoscars.length > 0,
    hasOtherStructure: nonEmptyOthers.length > 0,
    hasDos: lowerNames.has('doscar'),
    hasBand: lowerNames.has('eigenval') || lowerNames.has('procar'),
    hasEnergy: sortedFiles.some((f) => f.role === 'energy'),
    hasConfig: sortedFiles.some((f) => f.role === 'config'),
  };

  return {
    primaryStructurePath: primary ? primary.relativePath : null,
    structureFiles,
    emptyContcarFallback,
    roleFlags,
    files: sortedFiles,
  };
}

function isCalculationDir(files: readonly ProjectFileEntry[]): boolean {
  return files.some(
    (f) => f.role === 'structure' || f.role === 'electronic' || f.role === 'energy',
  );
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
    bundle = buildCalculationBundle(bucket.files);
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

/**
 * Scan raw file entries (from a folder or lazy ZIP index) into a pruned,
 * normalized, immutable `ProjectIndex`.
 */
export function scanProjectFiles(
  rawFiles: readonly RawProjectFileInput[],
  options: ScanProjectOptions,
): ProjectIndex {
  const importedAt = options.importedAt ?? Date.now();
  const baseProjectName = stripArchiveExtension(options.projectName);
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
    if (isIgnoredLargeVaspFile(fileName)) {
      ignoredLargeFileCount++;
      continue;
    }

    const safeSize = Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : 0;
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
      ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
      ...(kpointsLineMode !== undefined ? { kpointsLineMode } : {}),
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
          ...(entry.lastModified !== undefined ? { lastModified: entry.lastModified } : {}),
          ...(entry.kpointsLineMode !== undefined
            ? { kpointsLineMode: entry.kpointsLineMode }
            : {}),
        }));
      }
    }
  }

  // Build mutable directory tree
  const syntheticRoot: MutableDirBucket = {
    name: projectName,
    relativePath: '',
    files: [],
    children: new Map(),
  };

  for (const entry of unwrappedEntries) {
    const relativePath = entry.segments.join('/');
    const fileName = entry.segments[entry.segments.length - 1]!;
    const dirSegments = entry.segments.slice(0, -1);
    const role = classifyVaspFileRole(fileName);

    const fileEntry: ProjectFileEntry = {
      id: relativePath,
      name: fileName,
      relativePath,
      sourcePath: entry.sourcePath,
      size: entry.size,
      role,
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
          children: new Map(),
        };
        cursor.children.set(seg, next);
      }
      cursor = next;
    }

    cursor.files.push(fileEntry);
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

const MAX_KPOINTS_LINE_MODE_SNIFF_BYTES = 4096;
const KPOINTS_HEADER_SLICE_BYTES = 512;

/**
 * Inspect the first 3 lines of a VASP `KPOINTS` file header to detect Line-mode syntax.
 */
export function detectKpointsLineModeHeader(text: string): boolean {
  const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = cleaned.split(/\r?\n/);
  if (lines.length < 3) return false;
  const modeLine = lines[2]!.trim();
  return modeLine.length > 0 && (modeLine[0] === 'l' || modeLine[0] === 'L');
}

export interface ScanDirectoryHandleOptions {
  readonly projectName?: string;
  readonly projectId?: string;
  readonly importedAt?: number;
}

export interface ScanDirectoryHandleResult {
  readonly index: ProjectIndex;
  readonly rawFiles: readonly RawProjectFileInput[];
  readonly skippedErrorCount: number;
  readonly ignoredLargeFileCount: number;
}

/**
 * Recursively scan a native `FileSystemDirectoryHandle` into a normalized `ProjectIndex`.
 *
 * - Strictly short-circuits blacklisted directories (`.git`, `node_modules`, `__MACOSX`)
 *   and blacklisted large VASP files (`WAVECAR`, `CHGCAR`, `AECCAR*`, etc.) without ever
 *   calling `getFile()` on ignored files.
 * - Records `{ path, size, lastModified }` and sniffs only the first 3 lines of `< 4 KB`
 *   `KPOINTS` files to populate `kpointsLineMode`.
 * - Non-blocking error handling: skips unreadable files/subdirectories and increments
 *   `skippedErrorCount` instead of aborting the scan.
 */
export async function scanDirectoryHandle(
  dirHandle: FileSystemDirectoryHandleLike,
  options?: ScanDirectoryHandleOptions,
): Promise<ScanDirectoryHandleResult> {
  const rawFiles: RawProjectFileInput[] = [];
  let ignoredLargeFileCount = 0;
  let skippedErrorCount = 0;

  const walkDirectory = async (
    currentDir: FileSystemDirectoryHandleLike,
    prefix: string,
  ): Promise<void> => {
    let iterator: AsyncIterator<[string, { readonly kind: 'file' | 'directory'; readonly name: string }]>;
    try {
      iterator = currentDir.entries()[Symbol.asyncIterator]();
    } catch {
      skippedErrorCount += 1;
      return;
    }

    while (true) {
      let step: IteratorResult<[string, { readonly kind: 'file' | 'directory'; readonly name: string }]>;
      try {
        step = await iterator.next();
      } catch {
        skippedErrorCount += 1;
        break;
      }
      if (step.done) break;

      const [entryName, handle] = step.value;
      const name = entryName || handle.name;
      if (!name) continue;

      if (handle.kind === 'directory') {
        if (isBlacklistedDirSegment(name)) {
          continue;
        }
        const childPrefix = prefix ? `${prefix}/${name}` : name;
        await walkDirectory(handle as FileSystemDirectoryHandleLike, childPrefix);
        continue;
      }

      if (isIgnoredNoiseFile(name)) {
        continue;
      }
      if (isIgnoredLargeVaspFile(name)) {
        // Strictly never call `getFile()` on blacklisted giant VASP binaries
        ignoredLargeFileCount += 1;
        continue;
      }

      try {
        const fileHandle = handle as FileSystemFileHandleLike;
        const file = await fileHandle.getFile();
        const relativePath = prefix ? `${prefix}/${name}` : name;
        const safeSize = Number.isFinite(file.size) && file.size >= 0 ? file.size : 0;
        const safeLastModified =
          Number.isFinite(file.lastModified) && file.lastModified >= 0
            ? file.lastModified
            : undefined;

        let kpointsLineMode: boolean | undefined;
        if (
          name.trim().toLowerCase() === 'kpoints' &&
          safeSize > 0 &&
          safeSize < MAX_KPOINTS_LINE_MODE_SNIFF_BYTES
        ) {
          try {
            const slice = file.slice(0, Math.min(safeSize, KPOINTS_HEADER_SLICE_BYTES));
            const headerBuf = await slice.arrayBuffer();
            const headerText = new TextDecoder('utf-8', { fatal: false }).decode(headerBuf);
            kpointsLineMode = detectKpointsLineModeHeader(headerText);
          } catch {
            // Non-fatal sniff error; leave kpointsLineMode undefined
          }
        }

        rawFiles.push({
          path: relativePath,
          size: safeSize,
          ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
          ...(kpointsLineMode !== undefined ? { kpointsLineMode } : {}),
        });
      } catch {
        skippedErrorCount += 1;
      }
    }
  };

  await walkDirectory(dirHandle, '');

  const scanned = scanProjectFiles(rawFiles, {
    projectName: options?.projectName ?? dirHandle.name,
    sourceType: 'folder',
    projectId: options?.projectId,
    importedAt: options?.importedAt,
  });

  const index: ProjectIndex =
    ignoredLargeFileCount > 0
      ? {
          ...scanned,
          ignoredLargeFileCount: scanned.ignoredLargeFileCount + ignoredLargeFileCount,
        }
      : scanned;

  return {
    index,
    rawFiles,
    skippedErrorCount,
    ignoredLargeFileCount: index.ignoredLargeFileCount,
  };
}
