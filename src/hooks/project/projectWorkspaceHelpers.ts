import { parsePoscar, type StructureState } from '../../core';
import type { TranslateFn } from '../../i18n';
import { detectImportFormat, parseCif, parseXyz, type IoWarning } from '../../io';
import {
  HandleStorageError,
  ZipReaderError,
  applyManualGroupOverride,
  buildElectronicGroups,
  buildProjectOverviewTree,
  getInitialExpandedOverviewFolderIds,
  isBlacklistedDirSegment,
  isContcarName,
  isPoscarName,
  isPotentiallyNonEmptyFile,
  normalizeArchivePath,
  type DirectoryScanProgress,
  type ElectronicGroup,
  type ElectronicGroupOverride,
  type ProjectCacheWarningCode,
  type ProjectFileEntry,
  type ProjectIndex,
  type ProjectTreeNode,
} from '../../project';
import type {
  CollectedFolderFile,
  ElectronicCacheGuard,
  FileSystemEntryLike,
  FolderImportInput,
  MutableBox,
  ProjectImportProgress,
} from './projectWorkspaceTypes';

export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function normalizeGuardPath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

export function mergeWarnings(
  list: readonly ProjectCacheWarningCode[],
  extra: ProjectCacheWarningCode | null | undefined,
): ProjectCacheWarningCode[] {
  if (!extra) return [...list];
  return list.includes(extra) ? [...list] : [...list, extra];
}

export function isFileSystemEntryArray(
  input: FolderImportInput,
): input is readonly FileSystemEntryLike[] {
  if (!Array.isArray(input) || input.length === 0) return false;
  const first = input[0] as unknown;
  return (
    typeof first === 'object' &&
    first !== null &&
    'isDirectory' in first &&
    'isFile' in first &&
    !(first instanceof File)
  );
}

function readAllDirectoryEntries(
  dirEntry: FileSystemEntryLike,
): Promise<readonly FileSystemEntryLike[]> {
  return new Promise((resolve, reject) => {
    if (typeof dirEntry.createReader !== 'function') {
      resolve([]);
      return;
    }
    const reader = dirEntry.createReader();
    const collected: FileSystemEntryLike[] = [];
    const readNextBatch = () => {
      reader.readEntries(
        (batch) => {
          if (!batch || batch.length === 0) {
            resolve(collected);
            return;
          }
          collected.push(...batch);
          readNextBatch();
        },
        (err) => reject(err),
      );
    };
    readNextBatch();
  });
}

function readFileFromEntry(fileEntry: FileSystemEntryLike): Promise<File | null> {
  return new Promise((resolve) => {
    if (typeof fileEntry.file !== 'function') {
      resolve(null);
      return;
    }
    fileEntry.file(
      (file) => resolve(file),
      () => resolve(null),
    );
  });
}

export async function collectFilesFromEntries(
  entries: readonly FileSystemEntryLike[],
): Promise<CollectedFolderFile[]> {
  const results: CollectedFolderFile[] = [];

  const walk = async (entry: FileSystemEntryLike, prefix: string): Promise<void> => {
    if (entry.isDirectory) {
      if (isBlacklistedDirSegment(entry.name)) return;
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      const children = await readAllDirectoryEntries(entry);
      for (const child of children) {
        await walk(child, nextPrefix);
      }
      return;
    }

    if (entry.isFile) {
      const file = await readFileFromEntry(entry);
      if (!file) return;
      const rawPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      const normalized = normalizeArchivePath(rawPath);
      if (!normalized) return;
      results.push({ sourcePath: normalized, file });
    }
  };

  for (const entry of entries) {
    await walk(entry, '');
  }
  return results;
}

export function collectFilesFromList(
  list: FileList | readonly File[],
): CollectedFolderFile[] {
  const results: CollectedFolderFile[] = [];
  for (const file of Array.from(list)) {
    const webkitRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    const rawRel = typeof webkitRel === 'string' && webkitRel.length > 0 ? webkitRel : file.name;
    const normalized = normalizeArchivePath(rawRel);
    if (normalized) {
      results.push({ sourcePath: normalized, file });
    }
  }
  return results;
}

export function deriveFolderProjectName(
  collected: readonly CollectedFolderFile[],
  hint?: string,
): string {
  if (hint && hint.trim().length > 0) return hint.trim();
  const firstPath = collected[0]?.sourcePath;
  if (firstPath && firstPath.includes('/')) {
    const topSegment = firstPath.split('/')[0]?.trim();
    if (topSegment) return topSegment;
  }
  return 'Project';
}

export function collectDefaultExpandedIds(nodes: readonly ProjectTreeNode[]): string[] {
  if (nodes.length === 1 && nodes[0]!.children.length > 0) {
    return [nodes[0]!.id];
  }
  return [];
}

export function buildEffectiveElectronicGroups(
  index: ProjectIndex,
  groupOverrides: Readonly<Record<string, ElectronicGroupOverride>>,
): readonly ElectronicGroup[] {
  const baseGroups = buildElectronicGroups(index);
  const hasOverrides = Object.keys(groupOverrides).length > 0;
  if (!hasOverrides) return baseGroups;
  return baseGroups.map((group) => {
    const override = groupOverrides[group.id];
    return override ? applyManualGroupOverride(group, override, index) : group;
  });
}

export function collectDefaultOverviewExpandedIds(
  index: ProjectIndex,
  groupOverrides: Readonly<Record<string, ElectronicGroupOverride>> = {},
): string[] {
  const groups = buildEffectiveElectronicGroups(index, groupOverrides);
  const overviewTree = buildProjectOverviewTree(index, groups);
  return getInitialExpandedOverviewFolderIds(overviewTree, 0);
}

export function collectAllExpandableIds(nodes: readonly ProjectTreeNode[]): string[] {
  const expanded: string[] = [];
  const walk = (list: readonly ProjectTreeNode[]) => {
    for (const node of list) {
      if (node.children.length > 0) {
        expanded.push(node.id);
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return expanded;
}

export function parseStructureFromText(
  content: string,
  fileName: string,
  xyzVacuumPadding: number,
): { readonly structure: StructureState; readonly ioWarnings: readonly IoWarning[] } {
  const format = detectImportFormat(content, fileName);
  if (format === 'cif') {
    const parsed = parseCif(content);
    return { structure: parsed.structure, ioWarnings: parsed.warnings };
  }
  if (format === 'xyz') {
    const parsed = parseXyz(content, { vacuumPadding: xyzVacuumPadding });
    return { structure: parsed.structure, ioWarnings: parsed.warnings };
  }
  return { structure: parsePoscar(content), ioWarnings: [] };
}

export function findFallbackPoscarEntry(
  node: ProjectTreeNode,
  emptyContcarPath: string,
): ProjectFileEntry | null {
  const structureFiles = node.calculation?.structureFiles;
  if (!structureFiles || structureFiles.length === 0) return null;
  const candidates = structureFiles.filter(
    (entry) =>
      entry.relativePath !== emptyContcarPath &&
      isPoscarName(entry.name) &&
      isPotentiallyNonEmptyFile(entry),
  );
  if (candidates.length === 0) return null;
  return (
    candidates.find((entry) => entry.name.trim().toLowerCase() === 'poscar') ??
    candidates[0]!
  );
}

/**
 * Pure immutable patcher marking a calculation node's `CONTCAR` as a confirmed 0-byte
 * file and promoting its sibling `POSCAR` as `primaryStructurePath` with
 * `emptyContcarFallback: true`.
 */
export function markNodeEmptyContcarFallback(
  index: ProjectIndex,
  nodeId: string,
  emptyContcarPath: string,
  fallbackPoscarPath: string,
): ProjectIndex {
  let mutated = false;

  const patchNodes = (nodes: readonly ProjectTreeNode[]): readonly ProjectTreeNode[] =>
    nodes.map((node) => {
      let nextChildren = node.children;
      if (node.children.length > 0) {
        const mapped = patchNodes(node.children);
        if (mapped !== node.children) nextChildren = mapped;
      }

      if (node.id !== nodeId || !node.calculation) {
        return nextChildren === node.children ? node : { ...node, children: nextChildren };
      }

      const patchFileEntry = (entry: ProjectFileEntry): ProjectFileEntry =>
        entry.relativePath === emptyContcarPath
          ? { ...entry, size: 0, sizeKnown: true }
          : entry;

      const nextFiles = node.calculation.files.map(patchFileEntry);
      const nextStructureFiles = node.calculation.structureFiles.map(patchFileEntry);
      const hasRemainingContcar = nextStructureFiles.some(
        (entry) => isContcarName(entry.name) && isPotentiallyNonEmptyFile(entry),
      );

      mutated = true;
      return {
        ...node,
        children: nextChildren,
        calculation: {
          ...node.calculation,
          primaryStructurePath: fallbackPoscarPath,
          emptyContcarFallback: true,
          structureFiles: nextStructureFiles,
          files: nextFiles,
          roleFlags: {
            ...node.calculation.roleFlags,
            hasContcar: hasRemainingContcar,
          },
        },
      };
    });

  const nextRootNodes = patchNodes(index.rootNodes);
  return mutated ? { ...index, rootNodes: nextRootNodes } : index;
}

export function mergeGroupOverrideMap(
  prev: Readonly<Record<string, ElectronicGroupOverride>>,
  groupId: string,
  override: ElectronicGroupOverride,
): Readonly<Record<string, ElectronicGroupOverride>> {
  return {
    ...prev,
    [groupId]: { ...(prev[groupId] ?? {}), ...override },
  };
}

export function removeGroupOverrideKey(
  prev: Readonly<Record<string, ElectronicGroupOverride>>,
  groupId: string,
): Readonly<Record<string, ElectronicGroupOverride>> | null {
  if (!(groupId in prev)) return null;
  const next: Record<string, ElectronicGroupOverride> = { ...prev };
  delete next[groupId];
  return next;
}

export function toggleSetMember(prev: ReadonlySet<string>, item: string): Set<string> {
  const next = new Set(prev);
  if (next.has(item)) {
    next.delete(item);
  } else {
    next.add(item);
  }
  return next;
}

export function setSetMember(
  prev: ReadonlySet<string>,
  item: string,
  present: boolean,
): Set<string> | null {
  if (prev.has(item) === present) return null;
  const next = new Set(prev);
  if (present) {
    next.add(item);
  } else {
    next.delete(item);
  }
  return next;
}

export function createElectronicCacheGuard(
  cacheMutationEpochRef: MutableBox<number>,
  pathMutationEpochMapRef: MutableBox<Map<string, number>>,
  dirtyInvalidatedPathsRef: MutableBox<Set<string>>,
): ElectronicCacheGuard {
  return {
    captureReadEpoch: () => cacheMutationEpochRef.current,
    hasDirtyInvalidatedPath: (paths: readonly string[]) =>
      paths.some((rawPath) => {
        const normalized = normalizeGuardPath(rawPath);
        return normalized.length > 0 && dirtyInvalidatedPathsRef.current.has(normalized);
      }),
    hasPathMutatedSince: (paths: readonly string[], startEpoch: number) =>
      paths.some((rawPath) => {
        const normalized = normalizeGuardPath(rawPath);
        if (!normalized) return false;
        const recordedEpoch = pathMutationEpochMapRef.current.get(normalized);
        return recordedEpoch !== undefined && recordedEpoch > startEpoch;
      }),
    markPathsRevalidated: (paths: readonly string[], startEpoch: number) => {
      for (const rawPath of paths) {
        const normalized = normalizeGuardPath(rawPath);
        if (!normalized) continue;
        const recordedEpoch = pathMutationEpochMapRef.current.get(normalized);
        if (recordedEpoch === undefined || recordedEpoch <= startEpoch) {
          dirtyInvalidatedPathsRef.current.delete(normalized);
        }
      }
    },
  };
}

export function resolveZipRestoreErrorMessage(
  err: unknown,
  handleName: string,
  t: TranslateFn,
): string {
  const isNotFound =
    err instanceof HandleStorageError
      ? err.code === 'ENTRY_NOT_FOUND'
      : Boolean(
          err &&
            typeof err === 'object' &&
            (err as { name?: unknown }).name === 'NotFoundError',
        );

  if (isNotFound) return t('runtime.projectZipHandleMissing', { name: handleName });
  if (err instanceof ZipReaderError) {
    return t('runtime.projectZipHandleCorrupt', { name: handleName });
  }
  if (err instanceof Error && err.message.trim().length > 0) return err.message;
  return t('runtime.projectZipHandleRestoreFailed', { name: handleName });
}

export function createScanningImportProgress(
  scanProg?: Pick<DirectoryScanProgress, 'scannedDirs' | 'scannedFiles'>,
): ProjectImportProgress {
  return {
    status: 'scanning',
    processedFiles: 0,
    totalFiles: 0,
    ...(scanProg
      ? { scannedDirs: scanProg.scannedDirs, scannedFiles: scanProg.scannedFiles }
      : {}),
    errorMessage: null,
    warnings: [],
  };
}

export function createErrorImportProgress(errorMessage: string): ProjectImportProgress {
  return {
    status: 'error',
    processedFiles: 0,
    totalFiles: 0,
    errorMessage,
    warnings: [],
  };
}
