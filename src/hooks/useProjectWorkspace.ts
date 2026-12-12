import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parsePoscar, type StructureState } from '../core';
import {
  detectImportFormat,
  parseCif,
  parseXyz,
  type IoWarning,
} from '../io';
import {
  DEFAULT_HANDLE_READ_CONCURRENCY,
  HandleStorageError,
  ProjectFolderWatcher,
  ZipReaderError,
  applyManualGroupOverride,
  buildElectronicGroups,
  cacheSingleProjectFile,
  clearPersistedProject,
  collectCalculationNodesByFolderName,
  createHandleConcurrencyLimiter,
  detectStaleActiveResource,
  extractZipEntryStream,
  extractZipEntryTailText,
  extractZipEntryText,
  filterProjectTree,
  findProjectNodeById,
  invalidateElectronicCacheByPaths,
  isBlacklistedDirSegment,
  isHandlePermissionError,
  isPotentiallyNonEmptyFile,
  loadCachedProjectFile,
  loadPersistedProject,
  normalizeArchivePath,
  openHandleFileStreamWithMeta,
  persistActiveProjectHandle,
  pickProjectDirectoryHandle,
  pickProjectZipFileWithHandle,
  planStructureCacheSelection,
  readHandleFileTailTextWithMeta,
  readHandleFileTextWithMeta,
  readZipIndex,
  requestHandlePermission,
  restorePersistedProjectHandle,
  savePersistedProject,
  scanDirectoryHandle,
  scanProjectFiles,
  stripZipExtension,
  supportsDirectoryHandlePicker,
  supportsFileHandlePicker,
  updatePersistedProjectUiState,
  type ActiveResourceWatchContext,
  type DirectoryScanProgress,
  type ElectronicGroup,
  type ElectronicGroupOverride,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type FileSystemFileLike,
  type FileSystemObserverHostLike,
  type FileSystemPickerHost,
  type FocusEventTargetLike,
  type HandleFileSource,
  type HandlePermissionState,
  type LiveFolderSource,
  type LiveFolderSyncEvent,
  type LiveSyncEngineMode,
  type PersistedHandleKind,
  type PersistedProjectHandleRecord,
  type PersistedProjectState,
  type ProjectCacheMode,
  type ProjectCacheWarningCode,
  type ProjectFileEntry,
  type ProjectFilterMode,
  type ProjectIndex,
  type ProjectStorageMode,
  type ProjectStorageOptions,
  type ProjectTreeNode,
  type RawProjectFileInput,
  type StaleActiveResource,
  type StaleActiveResourceTarget,
  type VisibilityEventTargetLike,
  type WatcherClockLike,
  type ZipEntryRecord,
  type ZipFileSignature,
} from '../project';
import { useI18n } from '../i18n';

const CACHE_EXTRACTION_BATCH_SIZE = 16;
const DEFAULT_XYZ_VACUUM_PADDING = 10;

export type ProjectImportStatus = 'idle' | 'scanning' | 'caching' | 'ready' | 'error';

export interface ProjectImportProgress {
  readonly status: ProjectImportStatus;
  readonly processedFiles: number;
  readonly totalFiles: number;
  readonly scannedDirs?: number;
  readonly scannedFiles?: number;
  readonly errorMessage: string | null;
  readonly warnings: readonly ProjectCacheWarningCode[];
}

/**
 * Minimal structural typing for WebKit drag-and-drop `FileSystemEntry` objects
 * so desktop recursive folder drops work cleanly under strict TypeScript.
 */
export interface FileSystemEntryLike {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  readonly fullPath?: string;
  file?: (
    successCallback: (file: File) => void,
    errorCallback?: (error: unknown) => void,
  ) => void;
  createReader?: () => {
    readEntries(
      successCallback: (entries: readonly FileSystemEntryLike[]) => void,
      errorCallback?: (error: unknown) => void,
    ): void;
  };
}

export type FolderImportInput =
  | FileList
  | readonly File[]
  | readonly FileSystemEntryLike[];

export type LoadNodeStructureErrorCode =
  | 'no-project'
  | 'node-not-found'
  | 'no-structure-file'
  | 'file-not-found'
  | 'uncached-after-reload'
  | 'read-failed'
  | 'parse-failed';

export type ReadNodeFileTextResult =
  | {
      readonly ok: true;
      readonly text: string;
      readonly node: ProjectTreeNode;
      readonly fileEntry: ProjectFileEntry;
    }
  | {
      readonly ok: false;
      readonly code: LoadNodeStructureErrorCode;
      readonly message: string;
    };

export type OpenProjectFileStreamResult =
  | {
      readonly ok: true;
      readonly stream: AsyncIterable<Uint8Array>;
      readonly totalBytes: number;
      readonly node: ProjectTreeNode;
      readonly fileEntry: ProjectFileEntry;
    }
  | {
      readonly ok: false;
      readonly code: LoadNodeStructureErrorCode;
      readonly message: string;
    };

export type LoadNodeStructureResult =
  | {
      readonly ok: true;
      readonly structure: StructureState;
      readonly node: ProjectTreeNode;
      readonly fileEntry: ProjectFileEntry;
      readonly ioWarnings: readonly IoWarning[];
      readonly usedEmptyContcarFallback: boolean;
    }
  | {
      readonly ok: false;
      readonly code: LoadNodeStructureErrorCode;
      readonly message: string;
    };

export interface ProjectWatcherInjectionOptions {
  readonly debounceMs?: number;
  readonly foregroundThrottleMs?: number;
  readonly observerHost?: FileSystemObserverHostLike | null;
  readonly windowTarget?: FocusEventTargetLike | null;
  readonly documentTarget?: VisibilityEventTargetLike | null;
  readonly clock?: WatcherClockLike;
}

export interface UseProjectWorkspaceOptions {
  readonly storageOptions?: ProjectStorageOptions;
  readonly xyzVacuumPadding?: number;
  /** Optional currently focused main workspace view for stale-resource prioritization. */
  readonly activeView?: StaleActiveResourceTarget;
  /** Optional project-relative file path currently displayed in the focused 3D tab. */
  readonly activeStructureFilePath?: string | null;
  /** Optional display label for the focused 3D structure tab. */
  readonly activeStructureLabel?: string | null;
  /** Optional project-relative paths currently backing the electronic structure canvas. */
  readonly activeElectronicSourcePaths?: readonly string[];
  /** Optional display label for the currently loaded electronic structure group. */
  readonly activeElectronicLabel?: string | null;
  /** Optional picker host override for deterministic testing. */
  readonly pickerHost?: FileSystemPickerHost | null;
  /** Optional watcher overrides for deterministic testing. */
  readonly watcherOptions?: ProjectWatcherInjectionOptions;
}

export interface ElectronicCacheGuard {
  readonly captureReadEpoch: () => number;
  readonly hasDirtyInvalidatedPath: (paths: readonly string[]) => boolean;
  readonly hasPathMutatedSince: (
    paths: readonly string[],
    startEpoch: number,
  ) => boolean;
  readonly markPathsRevalidated: (
    paths: readonly string[],
    startEpoch: number,
  ) => void;
}

export interface UseProjectWorkspaceReturn {
  readonly projectIndex: ProjectIndex | null;
  readonly filteredRootNodes: readonly ProjectTreeNode[];
  readonly electronicGroups: readonly ElectronicGroup[];
  readonly electronicCacheGuard: ElectronicCacheGuard;
  readonly groupOverrides: Readonly<Record<string, ElectronicGroupOverride>>;
  readonly setGroupOverride: (
    groupId: string,
    override: ElectronicGroupOverride,
  ) => void;
  readonly resetGroupOverride: (groupId: string) => void;
  readonly isHydrating: boolean;
  readonly importProgress: ProjectImportProgress;
  readonly storageMode: ProjectStorageMode;
  readonly storageWarnings: readonly ProjectCacheWarningCode[];
  readonly supportsDirectoryHandle: boolean;
  readonly supportsFileHandle: boolean;
  readonly mountedHandleKind: PersistedHandleKind | null;
  readonly handlePermission: HandlePermissionState;
  readonly isHandleMounted: boolean;
  readonly syncEngineMode: LiveSyncEngineMode;
  readonly isSyncing: boolean;
  readonly syncProgress: DirectoryScanProgress | null;
  readonly lastSyncedAt: number | null;
  readonly staleActiveResource: StaleActiveResource | null;
  readonly dismissStaleActiveResource: () => void;
  readonly clearStaleActiveResourceForTarget: (target: StaleActiveResourceTarget) => void;
  readonly syncNow: () => Promise<LiveFolderSyncEvent | null>;
  readonly reconnectHandle: () => Promise<boolean>;
  readonly searchQuery: string;
  readonly setSearchQuery: (query: string) => void;
  readonly filterMode: ProjectFilterMode;
  readonly setFilterMode: (mode: ProjectFilterMode) => void;
  readonly expandedNodeIds: ReadonlySet<string>;
  readonly toggleNodeExpanded: (nodeId: string) => void;
  readonly setNodeExpanded: (nodeId: string, expanded: boolean) => void;
  readonly expandAllNodes: () => void;
  readonly collapseAllNodes: () => void;
  readonly activeNodeId: string | null;
  readonly setActiveNodeId: (nodeId: string | null) => void;
  readonly selectedNodeIds: ReadonlySet<string>;
  readonly toggleNodeSelected: (nodeId: string) => void;
  readonly setSelectedNodeIds: (nodeIds: ReadonlySet<string>) => void;
  readonly selectNodesByFolderName: (folderName: string) => number;
  readonly clearNodeSelection: () => void;
  readonly projectReferenceNodeId: string | null;
  readonly setProjectReferenceNodeId: (nodeId: string | null) => void;
  readonly importProjectFromFolder: (
    input: FolderImportInput,
    projectNameHint?: string,
  ) => Promise<ProjectIndex | null>;
  readonly importProjectFromZip: (file: File) => Promise<ProjectIndex | null>;
  readonly importProjectFromDirectoryHandle: (
    dirHandle: FileSystemDirectoryHandleLike,
  ) => Promise<ProjectIndex | null>;
  readonly importProjectFromZipHandle: (
    fileHandle: FileSystemFileHandleLike,
    preloadedFile?: FileSystemFileLike,
  ) => Promise<ProjectIndex | null>;
  readonly pickAndImportDirectoryHandle: () => Promise<ProjectIndex | null>;
  readonly pickAndImportZipHandle: () => Promise<ProjectIndex | null>;
  readonly clearProject: () => Promise<void>;
  readonly readNodeFileText: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<ReadNodeFileTextResult>;
  readonly readProjectFileTailText: (
    nodeId: string,
    fileRelativePath: string,
    tailBytes?: number,
  ) => Promise<ReadNodeFileTextResult>;
  readonly openProjectFileStream: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectFileStreamResult>;
  readonly loadNodeStructure: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<LoadNodeStructureResult>;
}

interface ActiveZipSession {
  readonly file: File;
  readonly entryBySourcePath: ReadonlyMap<string, ZipEntryRecord>;
}

interface CollectedFolderFile {
  readonly sourcePath: string;
  readonly file: File;
}

const IDLE_PROGRESS: ProjectImportProgress = {
  status: 'idle',
  processedFiles: 0,
  totalFiles: 0,
  errorMessage: null,
  warnings: [],
};

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function normalizeGuardPath(rawPath: string): string {
  const normalized = rawPath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  return normalized.replace(/^\/+/, '');
}

function isFileSystemEntryArray(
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

async function collectFilesFromEntries(
  entries: readonly FileSystemEntryLike[],
): Promise<CollectedFolderFile[]> {
  const results: CollectedFolderFile[] = [];

  const walk = async (entry: FileSystemEntryLike, prefix: string): Promise<void> => {
    if (entry.isDirectory) {
      if (isBlacklistedDirSegment(entry.name)) {
        return;
      }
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

function collectFilesFromList(list: FileList | readonly File[]): CollectedFolderFile[] {
  const files = Array.from(list);
  const results: CollectedFolderFile[] = [];

  for (const file of files) {
    const rawRel =
      typeof (file as File & { webkitRelativePath?: string }).webkitRelativePath ===
        'string' &&
      (file as File & { webkitRelativePath?: string }).webkitRelativePath!.length > 0
        ? (file as File & { webkitRelativePath?: string }).webkitRelativePath!
        : file.name;
    const normalized = normalizeArchivePath(rawRel);
    if (!normalized) continue;
    results.push({ sourcePath: normalized, file });
  }

  return results;
}

function deriveFolderProjectName(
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

function collectDefaultExpandedIds(nodes: readonly ProjectTreeNode[]): string[] {
  const expanded: string[] = [];
  for (const node of nodes) {
    if (node.children.length > 0) {
      expanded.push(node.id);
    }
  }
  return expanded;
}

function collectAllExpandableIds(nodes: readonly ProjectTreeNode[]): string[] {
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

function parseStructureFromText(
  content: string,
  fileName: string,
  xyzVacuumPadding: number,
): { readonly structure: StructureState; readonly ioWarnings: readonly IoWarning[] } {
  const format = detectImportFormat(content, fileName);

  if (format === 'cif') {
    const parsed = parseCif(content);
    return {
      structure: parsed.structure,
      ioWarnings: parsed.warnings,
    };
  }

  if (format === 'xyz') {
    const parsed = parseXyz(content, { vacuumPadding: xyzVacuumPadding });
    return {
      structure: parsed.structure,
      ioWarnings: parsed.warnings,
    };
  }

  const parsed = parsePoscar(content);
  return {
    structure: parsed,
    ioWarnings: [],
  };
}

function mergeWarnings(
  list: readonly ProjectCacheWarningCode[],
  extra: ProjectCacheWarningCode | null | undefined,
): ProjectCacheWarningCode[] {
  if (!extra) return [...list];
  return list.includes(extra) ? [...list] : [...list, extra];
}

function isContcarFileName(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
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

function isPoscarFileName(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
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

function findFallbackPoscarEntry(
  node: ProjectTreeNode,
  emptyContcarPath: string,
): ProjectFileEntry | null {
  const structureFiles = node.calculation?.structureFiles;
  if (!structureFiles || structureFiles.length === 0) return null;
  const candidates = structureFiles.filter(
    (entry) =>
      entry.relativePath !== emptyContcarPath &&
      isPoscarFileName(entry.name) &&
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
        if (mapped !== node.children) {
          nextChildren = mapped;
        }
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
        (entry) => isContcarFileName(entry.name) && isPotentiallyNonEmptyFile(entry),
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

/**
 * Manages the active VASP project file tree, native File System Access handle
 * persistence and dual-engine live folder sync, stage-semantic electronic groups with
 * persisted manual overrides, non-disruptive stale-resource detection, and on-demand
 * structure / electronic file reading.
 */
export function useProjectWorkspace(
  options?: UseProjectWorkspaceOptions,
): UseProjectWorkspaceReturn {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  const storageOptionsRef = useRef<ProjectStorageOptions | undefined>(
    options?.storageOptions,
  );
  storageOptionsRef.current = options?.storageOptions;

  const xyzVacuumPaddingRef = useRef<number>(
    options?.xyzVacuumPadding ?? DEFAULT_XYZ_VACUUM_PADDING,
  );
  xyzVacuumPaddingRef.current =
    options?.xyzVacuumPadding ?? DEFAULT_XYZ_VACUUM_PADDING;

  const pickerHostRef = useRef<FileSystemPickerHost | null | undefined>(
    options?.pickerHost,
  );
  pickerHostRef.current = options?.pickerHost;

  const watcherOptionsRef = useRef<ProjectWatcherInjectionOptions | undefined>(
    options?.watcherOptions,
  );
  watcherOptionsRef.current = options?.watcherOptions;

  const watchContextRef = useRef<ActiveResourceWatchContext>({
    activeView: options?.activeView,
    structureFilePath: options?.activeStructureFilePath ?? null,
    structureLabel: options?.activeStructureLabel ?? null,
    electronicSourcePaths: options?.activeElectronicSourcePaths,
    electronicLabel: options?.activeElectronicLabel ?? null,
  });
  watchContextRef.current = {
    activeView: options?.activeView,
    structureFilePath: options?.activeStructureFilePath ?? null,
    structureLabel: options?.activeStructureLabel ?? null,
    electronicSourcePaths: options?.activeElectronicSourcePaths,
    electronicLabel: options?.activeElectronicLabel ?? null,
  };

  const supportsDirectoryHandle = useMemo(
    () => supportsDirectoryHandlePicker(options?.pickerHost),
    [options?.pickerHost],
  );
  const supportsFileHandle = useMemo(
    () => supportsFileHandlePicker(options?.pickerHost),
    [options?.pickerHost],
  );

  const [projectIndex, setProjectIndex] = useState<ProjectIndex | null>(null);
  const [groupOverrides, setGroupOverridesState] = useState<
    Readonly<Record<string, ElectronicGroupOverride>>
  >({});
  const [isHydrating, setIsHydrating] = useState<boolean>(true);
  const [importProgress, setImportProgress] =
    useState<ProjectImportProgress>(IDLE_PROGRESS);
  const [storageMode, setStorageMode] = useState<ProjectStorageMode>('indexeddb');
  const [storageWarnings, setStorageWarnings] = useState<
    readonly ProjectCacheWarningCode[]
  >([]);

  const [mountedHandleKind, setMountedHandleKind] = useState<PersistedHandleKind | null>(
    null,
  );
  const [handlePermission, setHandlePermission] = useState<HandlePermissionState>('none');
  const [syncEngineMode, setSyncEngineMode] = useState<LiveSyncEngineMode>('inactive');
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncProgress, setSyncProgress] = useState<DirectoryScanProgress | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [staleActiveResource, setStaleActiveResource] =
    useState<StaleActiveResource | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterMode, setFilterMode] = useState<ProjectFilterMode>('all');
  const [expandedNodeIds, setExpandedNodeIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [activeNodeId, setActiveNodeIdState] = useState<string | null>(null);
  const [selectedNodeIds, setSelectedNodeIdsState] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [projectReferenceNodeId, setProjectReferenceNodeIdState] = useState<
    string | null
  >(null);

  const projectIndexRef = useRef<ProjectIndex | null>(projectIndex);
  projectIndexRef.current = projectIndex;
  const groupOverridesRef = useRef<Readonly<Record<string, ElectronicGroupOverride>>>(
    groupOverrides,
  );
  groupOverridesRef.current = groupOverrides;
  const expandedNodeIdsRef = useRef<ReadonlySet<string>>(expandedNodeIds);
  expandedNodeIdsRef.current = expandedNodeIds;
  const isMountedRef = useRef<boolean>(true);

  // Session-only file handles, live native handles, watcher, and in-memory text cache
  const memoryTextCacheRef = useRef<Map<string, string>>(new Map());
  const folderFilesBySourcePathRef = useRef<Map<string, File>>(new Map());
  const activeZipSessionRef = useRef<ActiveZipSession | null>(null);
  const persistedHandleRecordRef = useRef<PersistedProjectHandleRecord | null>(null);
  const activeHandleSourceRef = useRef<HandleFileSource | null>(null);
  const handleReadLimiterRef = useRef(
    createHandleConcurrencyLimiter(DEFAULT_HANDLE_READ_CONCURRENCY),
  );
  const watcherRef = useRef<ProjectFolderWatcher | null>(null);
  const importSeqRef = useRef<number>(0);
  const cacheMutationEpochRef = useRef<number>(0);
  const pathMutationEpochMapRef = useRef<Map<string, number>>(new Map());
  const dirtyInvalidatedPathsRef = useRef<Set<string>>(new Set());

  const resetElectronicCacheGuard = useCallback(() => {
    cacheMutationEpochRef.current += 1;
    pathMutationEpochMapRef.current.clear();
    dirtyInvalidatedPathsRef.current.clear();
  }, []);

  const electronicCacheGuard = useMemo<ElectronicCacheGuard>(
    () => ({
      captureReadEpoch: () => cacheMutationEpochRef.current,
      hasDirtyInvalidatedPath: (paths: readonly string[]) =>
        paths.some((rawPath) => {
          const normalized = normalizeGuardPath(rawPath);
          return (
            normalized.length > 0 && dirtyInvalidatedPathsRef.current.has(normalized)
          );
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
    }),
    [],
  );

  const stopActiveWatcher = useCallback(() => {
    if (watcherRef.current) {
      watcherRef.current.stop();
      watcherRef.current = null;
    }
    if (isMountedRef.current) {
      setSyncEngineMode('inactive');
    }
  }, []);

  const stopStaleWatcher = useCallback((watcher: ProjectFolderWatcher) => {
    watcher.stop();
    if (watcherRef.current === watcher) {
      watcherRef.current = null;
      if (isMountedRef.current) {
        setSyncEngineMode('inactive');
      }
    }
  }, []);

  const handlePermissionDowngradeToPrompt = useCallback(() => {
    stopActiveWatcher();
    activeHandleSourceRef.current = null;
    if (persistedHandleRecordRef.current) {
      setHandlePermission('prompt');
    } else {
      setHandlePermission('none');
    }
  }, [stopActiveWatcher]);

  const handleZipRestoreFailure = useCallback(
    (err: unknown, handleName: string) => {
      if (isHandlePermissionError(err)) {
        handlePermissionDowngradeToPrompt();
        return;
      }
      stopActiveWatcher();
      activeHandleSourceRef.current = null;
      setHandlePermission('denied');

      const isNotFound =
        err instanceof HandleStorageError
          ? err.code === 'ENTRY_NOT_FOUND'
          : Boolean(
              err &&
                typeof err === 'object' &&
                (err as { name?: unknown }).name === 'NotFoundError',
            );

      const errorMessage = isNotFound
        ? tRef.current('runtime.projectZipHandleMissing', { name: handleName })
        : err instanceof ZipReaderError
          ? tRef.current('runtime.projectZipHandleCorrupt', { name: handleName })
          : err instanceof Error && err.message.trim().length > 0
            ? err.message
            : tRef.current('runtime.projectZipHandleRestoreFailed', { name: handleName });

      setImportProgress((prev) => ({
        ...prev,
        status: 'error',
        errorMessage,
      }));
    },
    [handlePermissionDowngradeToPrompt, stopActiveWatcher],
  );

  const handleWatcherSyncEvent = useCallback((event: LiveFolderSyncEvent) => {
    // Only update lastSyncedAt for full syncs or when an active-only probe detects real changes
    if (event.scope !== 'active-only' || event.hasChanges) {
      setLastSyncedAt(event.syncedAt);
    }

    if (activeHandleSourceRef.current?.kind === 'zip-file') {
      const nextCachedFile = event.zipFile ?? activeHandleSourceRef.current.cachedFile;
      const nextEntries =
        event.zipEntriesByPath ?? activeHandleSourceRef.current.zipEntriesByPath;
      if (
        nextCachedFile !== activeHandleSourceRef.current.cachedFile ||
        nextEntries !== activeHandleSourceRef.current.zipEntriesByPath
      ) {
        activeHandleSourceRef.current = {
          kind: 'zip-file',
          handle: activeHandleSourceRef.current.handle,
          cachedFile: nextCachedFile,
          zipEntriesByPath: nextEntries,
        };
      }
    }

    if (!event.hasChanges) {
      return;
    }

    // Invalidate in-memory text cache and persisted electronic_cache only for modified or removed paths
    const changedPathsForCache: string[] = [];
    for (const path of event.diff.modifiedPaths) {
      memoryTextCacheRef.current.delete(path);
      changedPathsForCache.push(path);
    }
    for (const path of event.diff.removedPaths) {
      memoryTextCacheRef.current.delete(path);
      changedPathsForCache.push(path);
    }
    if (changedPathsForCache.length > 0) {
      cacheMutationEpochRef.current += 1;
      const mutationEpoch = cacheMutationEpochRef.current;
      for (const rawPath of changedPathsForCache) {
        const normalized = normalizeGuardPath(rawPath);
        if (!normalized) continue;
        pathMutationEpochMapRef.current.set(normalized, mutationEpoch);
        dirtyInvalidatedPathsRef.current.add(normalized);
      }
      void invalidateElectronicCacheByPaths(
        changedPathsForCache,
        storageOptionsRef.current,
      ).catch(() => {});
    }

    // Full syncs refresh the project tree index; active-only probes preserve the sidebar tree
    // until the user explicitly triggers a manual full sync.
    if (event.scope !== 'active-only') {
      setProjectIndex(event.nextIndex);
      void updatePersistedProjectUiState(
        { index: event.nextIndex },
        storageOptionsRef.current,
      ).catch(() => {});
    }

    // Non-disruptive stale-resource notification prioritized by active view
    const stale = detectStaleActiveResource(event.diff, watchContextRef.current);
    if (stale) {
      setStaleActiveResource(stale);
    }
  }, []);

  const startLiveWatcher = useCallback(
    async (
      source: LiveFolderSource,
      projectName: string,
      baselineIndex: ProjectIndex | null,
      zipSignature?: ZipFileSignature | null,
    ): Promise<ProjectFolderWatcher> => {
      stopActiveWatcher();
      const injected = watcherOptionsRef.current;
      const watcher = new ProjectFolderWatcher({
        source,
        projectName,
        projectId: baselineIndex?.id,
        initialIndex: baselineIndex,
        initialZipSignature: zipSignature ?? null,
        debounceMs: injected?.debounceMs,
        foregroundThrottleMs: injected?.foregroundThrottleMs,
        observerHost: injected?.observerHost,
        windowTarget: injected?.windowTarget,
        documentTarget: injected?.documentTarget,
        clock: injected?.clock,
        getActivePaths: () => {
          const ctx = watchContextRef.current;
          const paths: string[] = [];
          if (ctx.structureFilePath) {
            paths.push(ctx.structureFilePath);
          }
          if (ctx.electronicSourcePaths) {
            for (const p of ctx.electronicSourcePaths) {
              if (p) paths.push(p);
            }
          }
          return paths;
        },
        onSync: (event) => {
          if (watcherRef.current !== watcher) return;
          handleWatcherSyncEvent(event);
        },
        onEngineModeChange: (mode) => {
          if (watcherRef.current !== watcher) return;
          setSyncEngineMode(mode);
        },
        onScanProgress: (progress) => {
          if (watcherRef.current !== watcher) return;
          setSyncProgress(progress);
        },
        onPermissionLost: () => {
          if (watcherRef.current !== watcher) return;
          handlePermissionDowngradeToPrompt();
        },
      });
      watcherRef.current = watcher;
      const mode = await watcher.start();
      if (!isMountedRef.current || watcherRef.current !== watcher) {
        stopStaleWatcher(watcher);
      } else {
        setSyncEngineMode(mode);
      }
      return watcher;
    },
    [
      handlePermissionDowngradeToPrompt,
      handleWatcherSyncEvent,
      stopActiveWatcher,
      stopStaleWatcher,
    ],
  );

  // Stop live watcher cleanly on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      watcherRef.current?.stop();
      watcherRef.current = null;
    };
  }, []);

  // Hydrate persisted project tree, groupOverrides, and native handle permission on mount
  useEffect(() => {
    let cancelled = false;
    const hydrateSeq = importSeqRef.current;
    const isStale = () => cancelled || importSeqRef.current !== hydrateSeq;

    const hydrate = async () => {
      try {
        const [loaded, restoredHandle] = await Promise.all([
          loadPersistedProject(storageOptionsRef.current),
          restorePersistedProjectHandle(storageOptionsRef.current),
        ]);
        if (isStale()) return;

        setStorageMode(loaded.storageMode);
        const initialWarnings = mergeWarnings(
          loaded.warning ? [loaded.warning] : [],
          restoredHandle.warning,
        );
        setStorageWarnings(initialWarnings);

        let hydratedIndex: ProjectIndex | null = null;
        if (loaded.state) {
          hydratedIndex = loaded.state.index;
          const hydratedExpanded = new Set(loaded.state.expandedNodeIds);
          const hydratedOverrides = loaded.state.groupOverrides ?? {};
          expandedNodeIdsRef.current = hydratedExpanded;
          groupOverridesRef.current = hydratedOverrides;
          setProjectIndex(loaded.state.index);
          setProjectReferenceNodeIdState(loaded.state.referenceNodeId);
          setExpandedNodeIds(hydratedExpanded);
          setActiveNodeIdState(loaded.state.activeNodeId);
          setGroupOverridesState(hydratedOverrides);
          setImportProgress({
            status: 'ready',
            processedFiles: 0,
            totalFiles: 0,
            errorMessage: null,
            warnings: initialWarnings,
          });
        }

        if (restoredHandle.record) {
          persistedHandleRecordRef.current = restoredHandle.record;
          setMountedHandleKind(restoredHandle.record.kind);
          setHandlePermission(restoredHandle.permission);

          if (restoredHandle.permission === 'granted') {
            if (restoredHandle.record.kind === 'directory') {
              const dirHandle = restoredHandle.record
                .handle as FileSystemDirectoryHandleLike;
              activeHandleSourceRef.current = {
                kind: 'directory',
                handle: dirHandle,
              };
              const watcher = await startLiveWatcher(
                { kind: 'directory', handle: dirHandle },
                hydratedIndex?.name ?? restoredHandle.record.name,
                hydratedIndex,
              );
              if (isStale()) {
                stopStaleWatcher(watcher);
                return;
              }
              // Skip forced full directory rescan when a valid ProjectIndex was already restored;
              // desktop FileSystemObserver or manual Sync handles tree updates without blocking startup.
              if (!hydratedIndex && watcherRef.current === watcher) {
                setIsSyncing(true);
                setSyncProgress(null);
                try {
                  const synced = await watcher.syncNow({ trigger: 'manual' });
                  if (!isStale() && synced) {
                    const defaultExpanded = collectDefaultExpandedIds(
                      synced.nextIndex.rootNodes,
                    );
                    const nextExpanded = new Set(defaultExpanded);
                    expandedNodeIdsRef.current = nextExpanded;
                    setExpandedNodeIds(nextExpanded);
                    setImportProgress({
                      status: 'ready',
                      processedFiles: 0,
                      totalFiles: 0,
                      errorMessage: null,
                      warnings: initialWarnings,
                    });
                  }
                } finally {
                  if (!isStale()) {
                    setIsSyncing(false);
                    setSyncProgress(null);
                  }
                }
              }
            } else {
              const fileHandle = restoredHandle.record
                .handle as FileSystemFileHandleLike;
              try {
                const zipFile = await fileHandle.getFile();
                if (isStale()) return;
                const zipIndex = await readZipIndex(zipFile);
                if (isStale()) return;
                const zipEntriesByPath = new Map<string, ZipEntryRecord>();
                for (const entry of zipIndex.entries) {
                  zipEntriesByPath.set(entry.path, entry);
                }
                activeHandleSourceRef.current = {
                  kind: 'zip-file',
                  handle: fileHandle,
                  cachedFile: zipFile,
                  zipEntriesByPath,
                };
                const zipSig: ZipFileSignature = {
                  size: zipFile.size,
                  lastModified: zipFile.lastModified,
                };
                const watcher = await startLiveWatcher(
                  { kind: 'zip-file', handle: fileHandle },
                  hydratedIndex?.name ?? stripZipExtension(restoredHandle.record.name),
                  hydratedIndex,
                  hydratedIndex ? zipSig : null,
                );
                if (isStale()) {
                  stopStaleWatcher(watcher);
                  return;
                }
                if (!hydratedIndex && watcherRef.current === watcher) {
                  await watcher.syncNow({ force: true, trigger: 'manual' });
                }
              } catch (err) {
                if (!isStale()) {
                  handleZipRestoreFailure(err, restoredHandle.record.name);
                }
              }
            }
          }
        }
      } finally {
        if (!cancelled) {
          setIsHydrating(false);
        }
      }
    };

    void hydrate();

    return () => {
      cancelled = true;
    };
  }, [handleZipRestoreFailure, startLiveWatcher, stopStaleWatcher]);

  const persistUiPatch = useCallback(
    (patch: {
      readonly index?: ProjectIndex;
      readonly referenceNodeId?: string | null;
      readonly expandedNodeIds?: readonly string[];
      readonly activeNodeId?: string | null;
      readonly groupOverrides?: Readonly<Record<string, ElectronicGroupOverride>>;
    }) => {
      if (!projectIndexRef.current) return;
      void updatePersistedProjectUiState(patch, storageOptionsRef.current).catch(() => {});
    },
    [],
  );

  const setGroupOverride = useCallback(
    (groupId: string, override: ElectronicGroupOverride) => {
      const prev = groupOverridesRef.current;
      const merged: ElectronicGroupOverride = {
        ...(prev[groupId] ?? {}),
        ...override,
      };
      const next: Record<string, ElectronicGroupOverride> = {
        ...prev,
        [groupId]: merged,
      };
      groupOverridesRef.current = next;
      setGroupOverridesState(next);
      persistUiPatch({ groupOverrides: next });
    },
    [persistUiPatch],
  );

  const resetGroupOverride = useCallback(
    (groupId: string) => {
      const prev = groupOverridesRef.current;
      if (!(groupId in prev)) return;
      const next: Record<string, ElectronicGroupOverride> = { ...prev };
      delete next[groupId];
      groupOverridesRef.current = next;
      setGroupOverridesState(next);
      persistUiPatch({ groupOverrides: next });
    },
    [persistUiPatch],
  );

  const setActiveNodeId = useCallback(
    (nodeId: string | null) => {
      setActiveNodeIdState(nodeId);
      persistUiPatch({ activeNodeId: nodeId });
    },
    [persistUiPatch],
  );

  const setProjectReferenceNodeId = useCallback(
    (nodeId: string | null) => {
      setProjectReferenceNodeIdState(nodeId);
      persistUiPatch({ referenceNodeId: nodeId });
    },
    [persistUiPatch],
  );

  const toggleNodeExpanded = useCallback(
    (nodeId: string) => {
      const next = new Set(expandedNodeIdsRef.current);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      expandedNodeIdsRef.current = next;
      setExpandedNodeIds(next);
      persistUiPatch({ expandedNodeIds: Array.from(next) });
    },
    [persistUiPatch],
  );

  const setNodeExpanded = useCallback(
    (nodeId: string, expanded: boolean) => {
      const prev = expandedNodeIdsRef.current;
      if (prev.has(nodeId) === expanded) return;
      const next = new Set(prev);
      if (expanded) {
        next.add(nodeId);
      } else {
        next.delete(nodeId);
      }
      expandedNodeIdsRef.current = next;
      setExpandedNodeIds(next);
      persistUiPatch({ expandedNodeIds: Array.from(next) });
    },
    [persistUiPatch],
  );

  const expandAllNodes = useCallback(() => {
    const index = projectIndexRef.current;
    if (!index) return;
    const allIds = collectAllExpandableIds(index.rootNodes);
    const next = new Set(allIds);
    expandedNodeIdsRef.current = next;
    setExpandedNodeIds(next);
    persistUiPatch({ expandedNodeIds: allIds });
  }, [persistUiPatch]);

  const collapseAllNodes = useCallback(() => {
    const next = new Set<string>();
    expandedNodeIdsRef.current = next;
    setExpandedNodeIds(next);
    persistUiPatch({ expandedNodeIds: [] });
  }, [persistUiPatch]);

  const toggleNodeSelected = useCallback((nodeId: string) => {
    setSelectedNodeIdsState((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }, []);

  const setSelectedNodeIds = useCallback((nodeIds: ReadonlySet<string>) => {
    setSelectedNodeIdsState(new Set(nodeIds));
  }, []);

  const selectNodesByFolderName = useCallback((folderName: string): number => {
    const index = projectIndexRef.current;
    if (!index) return 0;
    const matched = collectCalculationNodesByFolderName(index.rootNodes, folderName);
    const nextIds = new Set(matched.map((node) => node.id));
    setSelectedNodeIdsState(nextIds);
    return nextIds.size;
  }, []);

  const clearNodeSelection = useCallback(() => {
    setSelectedNodeIdsState(new Set());
  }, []);

  const dismissStaleActiveResource = useCallback(() => {
    setStaleActiveResource(null);
  }, []);

  const clearStaleActiveResourceForTarget = useCallback(
    (target: StaleActiveResourceTarget) => {
      setStaleActiveResource((prev) => (prev && prev.target === target ? null : prev));
    },
    [],
  );

  const syncNow = useCallback(async (): Promise<LiveFolderSyncEvent | null> => {
    const watcher = watcherRef.current;
    if (!watcher) return null;
    setIsSyncing(true);
    setSyncProgress(null);
    try {
      return await watcher.syncNow({ trigger: 'manual' });
    } finally {
      setIsSyncing(false);
      setSyncProgress(null);
    }
  }, []);

  const reconnectHandle = useCallback(async (): Promise<boolean> => {
    const record = persistedHandleRecordRef.current;
    if (!record) return false;

    const startSeq = importSeqRef.current;
    const isStale = () =>
      importSeqRef.current !== startSeq || persistedHandleRecordRef.current !== record;

    const nextPermission = await requestHandlePermission(record.handle);
    if (isStale()) return false;
    setHandlePermission(nextPermission);
    if (nextPermission !== 'granted') {
      return false;
    }

    const currentIndex = projectIndexRef.current;
    if (record.kind === 'directory') {
      const dirHandle = record.handle as FileSystemDirectoryHandleLike;
      activeHandleSourceRef.current = {
        kind: 'directory',
        handle: dirHandle,
      };
      const watcher = await startLiveWatcher(
        { kind: 'directory', handle: dirHandle },
        currentIndex?.name ?? record.name,
        currentIndex,
      );
      if (isStale()) {
        stopStaleWatcher(watcher);
        return false;
      }
      // Instant reconnect when ProjectIndex is already restored; only scan if index is missing.
      if (!currentIndex && watcherRef.current === watcher) {
        setIsSyncing(true);
        setSyncProgress(null);
        try {
          await watcher.syncNow({ trigger: 'manual' });
        } finally {
          if (!isStale()) {
            setIsSyncing(false);
            setSyncProgress(null);
          }
        }
      }
      return !isStale();
    }

    const fileHandle = record.handle as FileSystemFileHandleLike;
    try {
      const zipFile = await fileHandle.getFile();
      if (isStale()) return false;
      const zipIndex = await readZipIndex(zipFile);
      if (isStale()) return false;
      const zipEntriesByPath = new Map<string, ZipEntryRecord>();
      for (const entry of zipIndex.entries) {
        zipEntriesByPath.set(entry.path, entry);
      }
      activeHandleSourceRef.current = {
        kind: 'zip-file',
        handle: fileHandle,
        cachedFile: zipFile,
        zipEntriesByPath,
      };
      const zipSig: ZipFileSignature = {
        size: zipFile.size,
        lastModified: zipFile.lastModified,
      };
      const watcher = await startLiveWatcher(
        { kind: 'zip-file', handle: fileHandle },
        currentIndex?.name ?? stripZipExtension(record.name),
        currentIndex,
        currentIndex ? zipSig : null,
      );
      if (isStale()) {
        stopStaleWatcher(watcher);
        return false;
      }
      if (!currentIndex && watcherRef.current === watcher) {
        setIsSyncing(true);
        setSyncProgress(null);
        try {
          await watcher.syncNow({ force: true, trigger: 'manual' });
        } finally {
          if (!isStale()) {
            setIsSyncing(false);
            setSyncProgress(null);
          }
        }
      }
      if (!isStale()) {
        setImportProgress((prev) =>
          prev.status === 'error'
            ? { ...prev, status: 'ready', errorMessage: null }
            : prev,
        );
      }
      return !isStale();
    } catch (err) {
      if (!isStale()) {
        handleZipRestoreFailure(err, record.name);
      }
      return false;
    }
  }, [handleZipRestoreFailure, startLiveWatcher, stopStaleWatcher]);

  const finalizeImportedProject = useCallback(
    async (
      importSeq: number,
      scannedIndex: ProjectIndex,
      extractedTexts: ReadonlyMap<string, string>,
      saveExtraOptions?: {
        readonly cacheMode?: ProjectCacheMode;
        readonly preserveHandle?: boolean;
        readonly extraWarning?: ProjectCacheWarningCode | null;
      },
    ): Promise<ProjectIndex | null> => {
      const defaultExpanded = collectDefaultExpandedIds(scannedIndex.rootNodes);
      const initialState: PersistedProjectState = {
        index: scannedIndex,
        referenceNodeId: null,
        expandedNodeIds: defaultExpanded,
        activeNodeId: null,
        groupOverrides: {},
      };

      const saved = await savePersistedProject(initialState, extractedTexts, {
        ...storageOptionsRef.current,
        ...(saveExtraOptions?.cacheMode ? { cacheMode: saveExtraOptions.cacheMode } : {}),
        ...(saveExtraOptions?.preserveHandle !== undefined
          ? { preserveHandle: saveExtraOptions.preserveHandle }
          : {}),
      });
      if (importSeq !== importSeqRef.current) {
        return null;
      }

      const finalWarnings = mergeWarnings(saved.warnings, saveExtraOptions?.extraWarning);

      resetElectronicCacheGuard();
      memoryTextCacheRef.current = new Map(extractedTexts);
      const nextExpanded = new Set(defaultExpanded);
      groupOverridesRef.current = {};
      expandedNodeIdsRef.current = nextExpanded;
      setProjectIndex(saved.state.index);
      setGroupOverridesState({});
      setStaleActiveResource(null);
      setProjectReferenceNodeIdState(null);
      setActiveNodeIdState(null);
      setSelectedNodeIdsState(new Set());
      setExpandedNodeIds(nextExpanded);
      setSearchQuery('');
      setFilterMode('all');
      setStorageMode(saved.storageMode);
      setStorageWarnings(finalWarnings);
      setImportProgress({
        status: 'ready',
        processedFiles: saved.cachedFileCount,
        totalFiles: saved.cachedFileCount,
        errorMessage: null,
        warnings: finalWarnings,
      });

      return saved.state.index;
    },
    [resetElectronicCacheGuard],
  );

  const importProjectFromDirectoryHandle = useCallback(
    async (
      dirHandle: FileSystemDirectoryHandleLike,
    ): Promise<ProjectIndex | null> => {
      const importSeq = ++importSeqRef.current;
      stopActiveWatcher();
      setImportProgress({
        status: 'scanning',
        processedFiles: 0,
        totalFiles: 0,
        scannedDirs: 0,
        scannedFiles: 0,
        errorMessage: null,
        warnings: [],
      });

      try {
        const scannedResult = await scanDirectoryHandle(dirHandle, {
          projectName: dirHandle.name,
          onProgress: (scanProg) => {
            if (importSeq !== importSeqRef.current) return;
            setImportProgress({
              status: 'scanning',
              processedFiles: 0,
              totalFiles: 0,
              scannedDirs: scanProg.scannedDirs,
              scannedFiles: scanProg.scannedFiles,
              errorMessage: null,
              warnings: [],
            });
          },
        });
        if (importSeq !== importSeqRef.current) return null;

        const scannedIndex = scannedResult.index;

        const persistedHandle = await persistActiveProjectHandle(
          'directory',
          dirHandle,
          storageOptionsRef.current,
        );
        if (importSeq !== importSeqRef.current) return null;

        folderFilesBySourcePathRef.current = new Map();
        activeZipSessionRef.current = null;
        persistedHandleRecordRef.current = persistedHandle.record;
        activeHandleSourceRef.current = { kind: 'directory', handle: dirHandle };
        setMountedHandleKind('directory');
        setHandlePermission('granted');

        // Handle-lazy mode: zero upfront file pre-reading; files are read on demand and read-through cached
        const finalized = await finalizeImportedProject(
          importSeq,
          scannedIndex,
          new Map(),
          {
            cacheMode: 'handle-lazy',
            preserveHandle: true,
            extraWarning: persistedHandle.warning,
          },
        );
        if (!finalized || importSeq !== importSeqRef.current) return null;

        const watcher = await startLiveWatcher(
          { kind: 'directory', handle: dirHandle },
          finalized.name,
          finalized,
        );
        if (importSeq !== importSeqRef.current) {
          stopStaleWatcher(watcher);
          return null;
        }
        setLastSyncedAt(Date.now());
        return finalized;
      } catch (err) {
        if (importSeq !== importSeqRef.current) return null;
        const message =
          err instanceof Error
            ? err.message
            : tRef.current('runtime.projectMountDirFailed');
        setImportProgress({
          status: 'error',
          processedFiles: 0,
          totalFiles: 0,
          errorMessage: message,
          warnings: [],
        });
        return null;
      }
    },
    [finalizeImportedProject, startLiveWatcher, stopActiveWatcher, stopStaleWatcher],
  );

  const importProjectFromZipHandle = useCallback(
    async (
      fileHandle: FileSystemFileHandleLike,
      preloadedFile?: FileSystemFileLike,
    ): Promise<ProjectIndex | null> => {
      const importSeq = ++importSeqRef.current;
      stopActiveWatcher();
      setImportProgress({
        status: 'scanning',
        processedFiles: 0,
        totalFiles: 0,
        errorMessage: null,
        warnings: [],
      });

      try {
        const file = preloadedFile ?? (await fileHandle.getFile());
        if (importSeq !== importSeqRef.current) return null;

        const zipIndex = await readZipIndex(file);
        if (importSeq !== importSeqRef.current) return null;

        const entryBySourcePath = new Map<string, ZipEntryRecord>();
        const rawInputs: RawProjectFileInput[] = [];
        for (const entry of zipIndex.entries) {
          entryBySourcePath.set(entry.path, entry);
          rawInputs.push({
            path: entry.path,
            size: entry.uncompressedSize,
            lastModified: file.lastModified,
          });
        }

        const scannedIndex = scanProjectFiles(rawInputs, {
          projectName: stripZipExtension(file.name),
          sourceType: 'zip',
        });

        const persistedHandle = await persistActiveProjectHandle(
          'zip-file',
          fileHandle,
          storageOptionsRef.current,
        );
        if (importSeq !== importSeqRef.current) return null;

        folderFilesBySourcePathRef.current = new Map();
        activeZipSessionRef.current = null;
        persistedHandleRecordRef.current = persistedHandle.record;
        activeHandleSourceRef.current = {
          kind: 'zip-file',
          handle: fileHandle,
          cachedFile: file,
          zipEntriesByPath: entryBySourcePath,
        };
        setMountedHandleKind('zip-file');
        setHandlePermission('granted');

        // Handle-lazy mode: zero upfront ZIP decompression; entries are read on demand and read-through cached
        const finalized = await finalizeImportedProject(
          importSeq,
          scannedIndex,
          new Map(),
          {
            cacheMode: 'handle-lazy',
            preserveHandle: true,
            extraWarning: persistedHandle.warning,
          },
        );
        if (!finalized || importSeq !== importSeqRef.current) return null;

        const watcher = await startLiveWatcher(
          { kind: 'zip-file', handle: fileHandle },
          finalized.name,
          finalized,
          { size: file.size, lastModified: file.lastModified },
        );
        if (importSeq !== importSeqRef.current) {
          stopStaleWatcher(watcher);
          return null;
        }
        setLastSyncedAt(Date.now());
        return finalized;
      } catch (err) {
        if (importSeq !== importSeqRef.current) return null;
        const message =
          err instanceof ZipReaderError || err instanceof Error
            ? err.message
            : tRef.current('runtime.projectMountZipFailed');
        setImportProgress({
          status: 'error',
          processedFiles: 0,
          totalFiles: 0,
          errorMessage: message,
          warnings: [],
        });
        return null;
      }
    },
    [finalizeImportedProject, startLiveWatcher, stopActiveWatcher, stopStaleWatcher],
  );

  const pickAndImportDirectoryHandle = useCallback(async (): Promise<ProjectIndex | null> => {
    try {
      const handle = await pickProjectDirectoryHandle(pickerHostRef.current);
      if (!handle) return null;
      return await importProjectFromDirectoryHandle(handle);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : tRef.current('runtime.projectDirPickerFailed');
      setImportProgress({
        status: 'error',
        processedFiles: 0,
        totalFiles: 0,
        errorMessage: message,
        warnings: [],
      });
      return null;
    }
  }, [importProjectFromDirectoryHandle]);

  const pickAndImportZipHandle = useCallback(async (): Promise<ProjectIndex | null> => {
    try {
      const picked = await pickProjectZipFileWithHandle(pickerHostRef.current);
      if (!picked) return null;
      return await importProjectFromZipHandle(picked.handle, picked.file);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : tRef.current('runtime.projectZipPickerFailed');
      setImportProgress({
        status: 'error',
        processedFiles: 0,
        totalFiles: 0,
        errorMessage: message,
        warnings: [],
      });
      return null;
    }
  }, [importProjectFromZipHandle]);

  const importProjectFromFolder = useCallback(
    async (
      input: FolderImportInput,
      projectNameHint?: string,
    ): Promise<ProjectIndex | null> => {
      const importSeq = ++importSeqRef.current;
      stopActiveWatcher();
      setImportProgress({
        status: 'scanning',
        processedFiles: 0,
        totalFiles: 0,
        errorMessage: null,
        warnings: [],
      });

      try {
        const collected = isFileSystemEntryArray(input)
          ? await collectFilesFromEntries(input)
          : collectFilesFromList(input);

        if (importSeq !== importSeqRef.current) return null;

        const rawInputs: RawProjectFileInput[] = collected.map((item) => ({
          path: item.sourcePath,
          size: item.file.size,
          ...(Number.isFinite(item.file.lastModified)
            ? { lastModified: item.file.lastModified }
            : {}),
        }));

        const scannedIndex = scanProjectFiles(rawInputs, {
          projectName: deriveFolderProjectName(collected, projectNameHint),
          sourceType: 'folder',
        });

        const fileBySourcePath = new Map<string, File>();
        for (const item of collected) {
          fileBySourcePath.set(item.sourcePath, item.file);
        }

        const plan = planStructureCacheSelection(
          scannedIndex,
          storageOptionsRef.current,
        );
        const totalToCache = plan.selected.length;

        setImportProgress({
          status: 'caching',
          processedFiles: 0,
          totalFiles: totalToCache,
          errorMessage: null,
          warnings: [],
        });

        const extractedTexts = new Map<string, string>();
        for (let i = 0; i < totalToCache; i += CACHE_EXTRACTION_BATCH_SIZE) {
          if (importSeq !== importSeqRef.current) return null;

          const batch = plan.selected.slice(i, i + CACHE_EXTRACTION_BATCH_SIZE);
          const batchResults = await Promise.all(
            batch.map(async (item) => {
              const sourceFile = fileBySourcePath.get(item.entry.sourcePath);
              if (!sourceFile) return null;
              try {
                const rawText = await sourceFile.text();
                return {
                  path: item.entry.relativePath,
                  text: stripUtf8Bom(rawText),
                };
              } catch {
                return null;
              }
            }),
          );

          for (const res of batchResults) {
            if (res) {
              extractedTexts.set(res.path, res.text);
            }
          }

          const processed = Math.min(i + batch.length, totalToCache);
          setImportProgress({
            status: 'caching',
            processedFiles: processed,
            totalFiles: totalToCache,
            errorMessage: null,
            warnings: [],
          });

          if (processed < totalToCache) {
            await yieldToEventLoop();
          }
        }

        if (importSeq !== importSeqRef.current) return null;

        folderFilesBySourcePathRef.current = fileBySourcePath;
        activeZipSessionRef.current = null;
        persistedHandleRecordRef.current = null;
        activeHandleSourceRef.current = null;
        setMountedHandleKind(null);
        setHandlePermission('none');
        setLastSyncedAt(null);

        return await finalizeImportedProject(importSeq, scannedIndex, extractedTexts);
      } catch (err) {
        if (importSeq !== importSeqRef.current) return null;
        const message =
          err instanceof Error ? err.message : tRef.current('runtime.projectImportFolderFailed');
        setImportProgress({
          status: 'error',
          processedFiles: 0,
          totalFiles: 0,
          errorMessage: message,
          warnings: [],
        });
        return null;
      }
    },
    [finalizeImportedProject, stopActiveWatcher],
  );

  const importProjectFromZip = useCallback(
    async (file: File): Promise<ProjectIndex | null> => {
      const importSeq = ++importSeqRef.current;
      stopActiveWatcher();
      setImportProgress({
        status: 'scanning',
        processedFiles: 0,
        totalFiles: 0,
        errorMessage: null,
        warnings: [],
      });

      try {
        const zipIndex = await readZipIndex(file);
        if (importSeq !== importSeqRef.current) return null;

        const entryBySourcePath = new Map<string, ZipEntryRecord>();
        const rawInputs: RawProjectFileInput[] = [];
        for (const entry of zipIndex.entries) {
          entryBySourcePath.set(entry.path, entry);
          rawInputs.push({
            path: entry.path,
            size: entry.uncompressedSize,
            ...(Number.isFinite(file.lastModified)
              ? { lastModified: file.lastModified }
              : {}),
          });
        }

        const scannedIndex = scanProjectFiles(rawInputs, {
          projectName: stripZipExtension(file.name),
          sourceType: 'zip',
        });

        const plan = planStructureCacheSelection(
          scannedIndex,
          storageOptionsRef.current,
        );
        const totalToCache = plan.selected.length;

        setImportProgress({
          status: 'caching',
          processedFiles: 0,
          totalFiles: totalToCache,
          errorMessage: null,
          warnings: [],
        });

        const extractedTexts = new Map<string, string>();
        for (let i = 0; i < totalToCache; i += CACHE_EXTRACTION_BATCH_SIZE) {
          if (importSeq !== importSeqRef.current) return null;

          const batch = plan.selected.slice(i, i + CACHE_EXTRACTION_BATCH_SIZE);
          const batchResults = await Promise.all(
            batch.map(async (item) => {
              const zipEntry = entryBySourcePath.get(item.entry.sourcePath);
              if (!zipEntry || !zipEntry.readable) return null;
              try {
                const text = await extractZipEntryText(file, zipEntry);
                return {
                  path: item.entry.relativePath,
                  text,
                };
              } catch {
                return null;
              }
            }),
          );

          for (const res of batchResults) {
            if (res) {
              extractedTexts.set(res.path, res.text);
            }
          }

          const processed = Math.min(i + batch.length, totalToCache);
          setImportProgress({
            status: 'caching',
            processedFiles: processed,
            totalFiles: totalToCache,
            errorMessage: null,
            warnings: [],
          });

          if (processed < totalToCache) {
            await yieldToEventLoop();
          }
        }

        if (importSeq !== importSeqRef.current) return null;

        activeZipSessionRef.current = { file, entryBySourcePath };
        folderFilesBySourcePathRef.current = new Map();
        persistedHandleRecordRef.current = null;
        activeHandleSourceRef.current = null;
        setMountedHandleKind(null);
        setHandlePermission('none');
        setLastSyncedAt(null);

        return await finalizeImportedProject(importSeq, scannedIndex, extractedTexts);
      } catch (err) {
        if (importSeq !== importSeqRef.current) return null;
        const message =
          err instanceof ZipReaderError || err instanceof Error
            ? err.message
            : tRef.current('runtime.projectImportZipFailed');
        setImportProgress({
          status: 'error',
          processedFiles: 0,
          totalFiles: 0,
          errorMessage: message,
          warnings: [],
        });
        return null;
      }
    },
    [finalizeImportedProject, stopActiveWatcher],
  );

  const clearProject = useCallback(async () => {
    importSeqRef.current += 1;
    stopActiveWatcher();
    resetElectronicCacheGuard();
    memoryTextCacheRef.current = new Map();
    folderFilesBySourcePathRef.current = new Map();
    activeZipSessionRef.current = null;
    persistedHandleRecordRef.current = null;
    activeHandleSourceRef.current = null;
    setMountedHandleKind(null);
    setHandlePermission('none');
    setLastSyncedAt(null);
    setSyncProgress(null);
    setStaleActiveResource(null);
    const emptyExpanded = new Set<string>();
    groupOverridesRef.current = {};
    expandedNodeIdsRef.current = emptyExpanded;
    setProjectIndex(null);
    setGroupOverridesState({});
    setProjectReferenceNodeIdState(null);
    setActiveNodeIdState(null);
    setExpandedNodeIds(emptyExpanded);
    setSelectedNodeIdsState(new Set());
    setSearchQuery('');
    setFilterMode('all');
    setStorageWarnings([]);
    setImportProgress(IDLE_PROGRESS);
    await clearPersistedProject(storageOptionsRef.current);
  }, [resetElectronicCacheGuard, stopActiveWatcher]);

  const readNodeFileText = useCallback(
    async (
      nodeId: string,
      overrideFilePath?: string,
    ): Promise<ReadNodeFileTextResult> => {
      const index = projectIndexRef.current;
      if (!index) {
        return {
          ok: false,
          code: 'no-project',
          message: tRef.current('runtime.projectNoActive'),
        };
      }

      const node = findProjectNodeById(index.rootNodes, nodeId);
      if (!node || !node.calculation) {
        return {
          ok: false,
          code: 'node-not-found',
          message: tRef.current('runtime.projectNodeNotFound', { nodeId }),
        };
      }

      const targetPath = overrideFilePath ?? node.calculation.primaryStructurePath;
      if (!targetPath) {
        return {
          ok: false,
          code: 'no-structure-file',
          message: tRef.current('runtime.projectNoReadableStructure', { name: node.name }),
        };
      }

      const fileEntry =
        node.calculation.structureFiles.find((f) => f.relativePath === targetPath) ??
        node.calculation.files.find((f) => f.relativePath === targetPath) ??
        null;

      if (!fileEntry) {
        return {
          ok: false,
          code: 'file-not-found',
          message: tRef.current('runtime.projectFileNotFound', {
            path: targetPath,
            name: node.name,
          }),
        };
      }

      // 1. In-memory session cache hit (invalidated automatically on live disk changes)
      const fromMemory = memoryTextCacheRef.current.get(fileEntry.relativePath);
      if (fromMemory !== undefined) {
        return { ok: true, text: fromMemory, node, fileEntry };
      }

      // 2. Live mounted File System Access handle (preferred over IndexedDB for freshness, bounded to 4 concurrent reads)
      const handleSource = activeHandleSourceRef.current;
      if (handleSource) {
        try {
          const readWithMeta = await handleReadLimiterRef.current.run(() =>
            readHandleFileTextWithMeta(handleSource, fileEntry.sourcePath),
          );
          const { text, size, lastModified } = readWithMeta;
          watcherRef.current?.recordKnownFileStat(
            fileEntry.relativePath,
            size,
            lastModified,
          );
          memoryTextCacheRef.current.set(fileEntry.relativePath, text);
          // Background read-through single-file cache for lightweight structure files (<= 2 MB, files store only)
          if (fileEntry.role === 'structure') {
            void cacheSingleProjectFile(
              fileEntry.relativePath,
              text,
              storageOptionsRef.current,
            ).catch(() => {});
          }
          const resolvedEntry: ProjectFileEntry =
            fileEntry.sizeKnown === false || fileEntry.size !== size
              ? {
                  ...fileEntry,
                  size,
                  sizeKnown: true,
                  ...(lastModified !== undefined ? { lastModified } : {}),
                }
              : fileEntry;
          return { ok: true, text, node, fileEntry: resolvedEntry };
        } catch (err) {
          if (isHandlePermissionError(err)) {
            handlePermissionDowngradeToPrompt();
          } else {
            return {
              ok: false,
              code: 'read-failed',
              message:
                err instanceof Error
                  ? err.message
                  : tRef.current('runtime.projectReadHandleFailed', { name: fileEntry.name }),
            };
          }
        }
      }

      // 3. IndexedDB persistent cache hit
      const fromDb = await loadCachedProjectFile(
        fileEntry.relativePath,
        storageOptionsRef.current,
      );
      if (fromDb !== null) {
        memoryTextCacheRef.current.set(fileEntry.relativePath, fromDb);
        return { ok: true, text: fromDb, node, fileEntry };
      }

      // 4. On-demand read from current session folder File handle
      const sessionFolderFile = folderFilesBySourcePathRef.current.get(
        fileEntry.sourcePath,
      );
      if (sessionFolderFile) {
        try {
          const text = stripUtf8Bom(await sessionFolderFile.text());
          memoryTextCacheRef.current.set(fileEntry.relativePath, text);
          return { ok: true, text, node, fileEntry };
        } catch (err) {
          return {
            ok: false,
            code: 'read-failed',
            message:
              err instanceof Error
                ? err.message
                : tRef.current('runtime.projectReadFileFailed', { name: fileEntry.name }),
          };
        }
      }

      // 5. On-demand extraction from current session ZIP handle
      const zipSession = activeZipSessionRef.current;
      if (zipSession) {
        const zipEntry = zipSession.entryBySourcePath.get(fileEntry.sourcePath);
        if (zipEntry) {
          try {
            const text = await extractZipEntryText(zipSession.file, zipEntry);
            memoryTextCacheRef.current.set(fileEntry.relativePath, text);
            return { ok: true, text, node, fileEntry };
          } catch (err) {
            return {
              ok: false,
              code: 'read-failed',
              message:
                err instanceof Error
                  ? err.message
                  : tRef.current('runtime.projectExtractZipFailed', { name: fileEntry.name }),
            };
          }
        }
      }

      return {
        ok: false,
        code: 'uncached-after-reload',
        message: tRef.current('runtime.projectUncachedReload', {
          path: fileEntry.relativePath,
        }),
      };
    },
    [handlePermissionDowngradeToPrompt],
  );

  const readProjectFileTailText = useCallback(
    async (
      nodeId: string,
      fileRelativePath: string,
      tailBytes: number = 256 * 1024,
    ): Promise<ReadNodeFileTextResult> => {
      const index = projectIndexRef.current;
      if (!index) {
        return {
          ok: false,
          code: 'no-project',
          message: tRef.current('runtime.projectNoActive'),
        };
      }

      const node = findProjectNodeById(index.rootNodes, nodeId);
      if (!node || !node.calculation) {
        return {
          ok: false,
          code: 'node-not-found',
          message: tRef.current('runtime.projectNodeNotFound', { nodeId }),
        };
      }

      const fileEntry =
        node.calculation.files.find((f) => f.relativePath === fileRelativePath) ?? null;
      if (!fileEntry) {
        return {
          ok: false,
          code: 'file-not-found',
          message: tRef.current('runtime.projectFileNotFound', {
            path: fileRelativePath,
            name: node.name,
          }),
        };
      }

      // 1. Live mounted native handle: zero-copy tail slice directly from disk / ZIP (concurrency-bounded)
      const handleSource = activeHandleSourceRef.current;
      if (handleSource) {
        try {
          const readWithMeta = await handleReadLimiterRef.current.run(() =>
            readHandleFileTailTextWithMeta(
              handleSource,
              fileEntry.sourcePath,
              tailBytes,
            ),
          );
          const { text, size, lastModified } = readWithMeta;
          watcherRef.current?.recordKnownFileStat(
            fileEntry.relativePath,
            size,
            lastModified,
          );
          const resolvedEntry: ProjectFileEntry =
            fileEntry.sizeKnown === false || fileEntry.size !== size
              ? {
                  ...fileEntry,
                  size,
                  sizeKnown: true,
                  ...(lastModified !== undefined ? { lastModified } : {}),
                }
              : fileEntry;
          return { ok: true, text, node, fileEntry: resolvedEntry };
        } catch (err) {
          if (isHandlePermissionError(err)) {
            handlePermissionDowngradeToPrompt();
          } else {
            return {
              ok: false,
              code: 'read-failed',
              message:
                err instanceof Error
                  ? err.message
                  : tRef.current('runtime.projectReadTailHandleFailed', {
                      name: fileEntry.name,
                    }),
            };
          }
        }
      }

      // 2. Check in-memory text cache (for already-loaded small files)
      const fromMemory = memoryTextCacheRef.current.get(fileEntry.relativePath);
      if (fromMemory !== undefined) {
        const tail =
          fromMemory.length > tailBytes
            ? fromMemory.slice(fromMemory.length - tailBytes)
            : fromMemory;
        return { ok: true, text: tail, node, fileEntry };
      }

      // 3. Session folder handle: slice only the final `tailBytes` directly
      const sessionFolderFile = folderFilesBySourcePathRef.current.get(
        fileEntry.sourcePath,
      );
      if (sessionFolderFile) {
        try {
          const start = Math.max(0, sessionFolderFile.size - tailBytes);
          const rawText = await sessionFolderFile
            .slice(start, sessionFolderFile.size)
            .text();
          return { ok: true, text: stripUtf8Bom(rawText), node, fileEntry };
        } catch (err) {
          return {
            ok: false,
            code: 'read-failed',
            message:
              err instanceof Error
                ? err.message
                : tRef.current('runtime.projectReadTailFailed', { name: fileEntry.name }),
          };
        }
      }

      // 4. Session ZIP handle: streaming 256 KB sliding tail window
      const zipSession = activeZipSessionRef.current;
      if (zipSession) {
        const zipEntry = zipSession.entryBySourcePath.get(fileEntry.sourcePath);
        if (zipEntry) {
          try {
            const text = await extractZipEntryTailText(
              zipSession.file,
              zipEntry,
              tailBytes,
            );
            return { ok: true, text, node, fileEntry };
          } catch (err) {
            return {
              ok: false,
              code: 'read-failed',
              message:
                err instanceof Error
                  ? err.message
                  : tRef.current('runtime.projectExtractTailZipFailed', {
                      name: fileEntry.name,
                    }),
            };
          }
        }
      }

      // 5. Fallback to IndexedDB cache if present
      const fromDb = await loadCachedProjectFile(
        fileEntry.relativePath,
        storageOptionsRef.current,
      );
      if (fromDb !== null) {
        const tail =
          fromDb.length > tailBytes ? fromDb.slice(fromDb.length - tailBytes) : fromDb;
        return { ok: true, text: tail, node, fileEntry };
      }

      return {
        ok: false,
        code: 'uncached-after-reload',
        message: tRef.current('runtime.projectUncachedReloadOrDrop', {
          path: fileEntry.relativePath,
        }),
      };
    },
    [handlePermissionDowngradeToPrompt],
  );

  const openProjectFileStream = useCallback(
    async (
      nodeId: string,
      fileRelativePath: string,
    ): Promise<OpenProjectFileStreamResult> => {
      const index = projectIndexRef.current;
      if (!index) {
        return {
          ok: false,
          code: 'no-project',
          message: tRef.current('runtime.projectNoActive'),
        };
      }

      const node = findProjectNodeById(index.rootNodes, nodeId);
      if (!node || !node.calculation) {
        return {
          ok: false,
          code: 'node-not-found',
          message: tRef.current('runtime.projectNodeNotFound', { nodeId }),
        };
      }

      const fileEntry =
        node.calculation.files.find((f) => f.relativePath === fileRelativePath) ?? null;
      if (!fileEntry) {
        return {
          ok: false,
          code: 'file-not-found',
          message: tRef.current('runtime.projectFileNotFound', {
            path: fileRelativePath,
            name: node.name,
          }),
        };
      }

      // 1. Live mounted native handle zero-copy stream (single-resolve stream + real totalBytes)
      const handleSource = activeHandleSourceRef.current;
      if (handleSource) {
        try {
          const opened = await handleReadLimiterRef.current.run(() =>
            openHandleFileStreamWithMeta(handleSource, fileEntry.sourcePath),
          );
          const totalBytes =
            opened.totalBytes !== null && opened.totalBytes > 0
              ? opened.totalBytes
              : fileEntry.size;
          const observedLastModified = opened.lastModified ?? fileEntry.lastModified;
          if (handleSource.kind === 'directory' && opened.totalBytes !== null) {
            watcherRef.current?.recordKnownFileStat(
              fileEntry.relativePath,
              opened.totalBytes,
              opened.lastModified,
            );
          }
          const resolvedEntry: ProjectFileEntry =
            fileEntry.sizeKnown === false || fileEntry.size !== totalBytes
              ? {
                  ...fileEntry,
                  size: totalBytes,
                  sizeKnown: totalBytes > 0 || fileEntry.sizeKnown === true,
                  ...(observedLastModified !== undefined
                    ? { lastModified: observedLastModified }
                    : {}),
                }
              : fileEntry;
          return {
            ok: true,
            stream: opened.stream,
            totalBytes,
            node,
            fileEntry: resolvedEntry,
          };
        } catch (err) {
          if (isHandlePermissionError(err)) {
            handlePermissionDowngradeToPrompt();
          } else {
            return {
              ok: false,
              code: 'read-failed',
              message:
                err instanceof Error
                  ? err.message
                  : tRef.current('runtime.projectStreamHandleFailed', {
                      name: fileEntry.name,
                    }),
            };
          }
        }
      }

      // 2. Session folder File stream
      const sessionFolderFile = folderFilesBySourcePathRef.current.get(
        fileEntry.sourcePath,
      );
      if (sessionFolderFile) {
        const fileStream: AsyncIterable<Uint8Array> = (async function* () {
          if (typeof sessionFolderFile.stream === 'function') {
            const reader = sessionFolderFile.stream().getReader();
            try {
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                if (value && value.byteLength > 0) {
                  yield value;
                }
              }
            } finally {
              try {
                await reader.cancel();
              } catch {
                // Ignore secondary cancel error
              }
              reader.releaseLock();
            }
          } else {
            const chunkSize = 256 * 1024;
            for (let offset = 0; offset < sessionFolderFile.size; offset += chunkSize) {
              const buf = await sessionFolderFile
                .slice(offset, Math.min(sessionFolderFile.size, offset + chunkSize))
                .arrayBuffer();
              if (buf.byteLength > 0) {
                yield new Uint8Array(buf);
              }
            }
          }
        })();

        return {
          ok: true,
          stream: fileStream,
          totalBytes: sessionFolderFile.size,
          node,
          fileEntry,
        };
      }

      // 3. Session ZIP stream
      const zipSession = activeZipSessionRef.current;
      if (zipSession) {
        const zipEntry = zipSession.entryBySourcePath.get(fileEntry.sourcePath);
        if (zipEntry) {
          return {
            ok: true,
            stream: extractZipEntryStream(zipSession.file, zipEntry),
            totalBytes: zipEntry.uncompressedSize,
            node,
            fileEntry,
          };
        }
      }

      // 4. Cached text fallback (in-memory or IndexedDB)
      const cachedText =
        memoryTextCacheRef.current.get(fileEntry.relativePath) ??
        (await loadCachedProjectFile(
          fileEntry.relativePath,
          storageOptionsRef.current,
        ));
      if (cachedText !== null) {
        const encoded = new TextEncoder().encode(cachedText);
        const singleChunkStream: AsyncIterable<Uint8Array> = (async function* () {
          yield encoded;
        })();
        return {
          ok: true,
          stream: singleChunkStream,
          totalBytes: encoded.byteLength,
          node,
          fileEntry,
        };
      }

      return {
        ok: false,
        code: 'uncached-after-reload',
        message: tRef.current('runtime.projectUncachedReloadOrDrop', {
          path: fileEntry.relativePath,
        }),
      };
    },
    [handlePermissionDowngradeToPrompt],
  );

  const loadNodeStructure = useCallback(
    async (
      nodeId: string,
      overrideFilePath?: string,
    ): Promise<LoadNodeStructureResult> => {
      const readResult = await readNodeFileText(nodeId, overrideFilePath);
      if (!readResult.ok) {
        return readResult;
      }

      let activeRead = readResult;
      let usedEmptyContcarFallback =
        !overrideFilePath && Boolean(readResult.node.calculation?.emptyContcarFallback);

      // Deferred 0-byte CONTCAR fallback: when fast directory scan deferred getFile()
      // (`sizeKnown === false`), transparently fall back to sibling POSCAR if CONTCAR is empty.
      if (
        !overrideFilePath &&
        isContcarFileName(readResult.fileEntry.name) &&
        readResult.text.trim().length === 0
      ) {
        const fallbackPoscar = findFallbackPoscarEntry(
          readResult.node,
          readResult.fileEntry.relativePath,
        );
        if (fallbackPoscar) {
          const fallbackRead = await readNodeFileText(
            nodeId,
            fallbackPoscar.relativePath,
          );
          if (fallbackRead.ok) {
            activeRead = fallbackRead;
            usedEmptyContcarFallback = true;

            const currentIdx = projectIndexRef.current;
            if (currentIdx) {
              const patchedIndex = markNodeEmptyContcarFallback(
                currentIdx,
                nodeId,
                readResult.fileEntry.relativePath,
                fallbackRead.fileEntry.relativePath,
              );
              if (patchedIndex !== currentIdx) {
                projectIndexRef.current = patchedIndex;
                setProjectIndex(patchedIndex);
                watcherRef.current?.updateBaseline(patchedIndex);
                void updatePersistedProjectUiState(
                  { index: patchedIndex },
                  storageOptionsRef.current,
                ).catch(() => {});
                const patchedNode = findProjectNodeById(
                  patchedIndex.rootNodes,
                  nodeId,
                );
                if (patchedNode) {
                  activeRead = { ...fallbackRead, node: patchedNode };
                }
              }
            }
          }
        }
      }

      try {
        const { structure, ioWarnings } = parseStructureFromText(
          activeRead.text,
          activeRead.fileEntry.name,
          xyzVacuumPaddingRef.current,
        );

        return {
          ok: true,
          structure,
          node: activeRead.node,
          fileEntry: activeRead.fileEntry,
          ioWarnings,
          usedEmptyContcarFallback,
        };
      } catch (err) {
        return {
          ok: false,
          code: 'parse-failed',
          message:
            err instanceof Error
              ? err.message
              : tRef.current('runtime.projectParseStructureFailed', {
                  name: activeRead.fileEntry.name,
                }),
        };
      }
    },
    [readNodeFileText],
  );

  const filteredRootNodes = useMemo<readonly ProjectTreeNode[]>(() => {
    if (!projectIndex) return [];
    return filterProjectTree(projectIndex.rootNodes, searchQuery, filterMode);
  }, [projectIndex, searchQuery, filterMode]);

  const electronicGroups = useMemo<readonly ElectronicGroup[]>(() => {
    if (!projectIndex) return [];
    const baseGroups = buildElectronicGroups(projectIndex);
    const hasOverrides = Object.keys(groupOverrides).length > 0;
    if (!hasOverrides) return baseGroups;
    return baseGroups.map((group) => {
      const override = groupOverrides[group.id];
      return override ? applyManualGroupOverride(group, override, projectIndex) : group;
    });
  }, [projectIndex, groupOverrides]);

  const isHandleMounted =
    mountedHandleKind !== null && handlePermission === 'granted';

  return useMemo(
    () => ({
      projectIndex,
      filteredRootNodes,
      electronicGroups,
      electronicCacheGuard,
      groupOverrides,
      setGroupOverride,
      resetGroupOverride,
      isHydrating,
      importProgress,
      storageMode,
      storageWarnings,
      supportsDirectoryHandle,
      supportsFileHandle,
      mountedHandleKind,
      handlePermission,
      isHandleMounted,
      syncEngineMode,
      isSyncing,
      syncProgress,
      lastSyncedAt,
      staleActiveResource,
      dismissStaleActiveResource,
      clearStaleActiveResourceForTarget,
      syncNow,
      reconnectHandle,
      searchQuery,
      setSearchQuery,
      filterMode,
      setFilterMode,
      expandedNodeIds,
      toggleNodeExpanded,
      setNodeExpanded,
      expandAllNodes,
      collapseAllNodes,
      activeNodeId,
      setActiveNodeId,
      selectedNodeIds,
      toggleNodeSelected,
      setSelectedNodeIds,
      selectNodesByFolderName,
      clearNodeSelection,
      projectReferenceNodeId,
      setProjectReferenceNodeId,
      importProjectFromFolder,
      importProjectFromZip,
      importProjectFromDirectoryHandle,
      importProjectFromZipHandle,
      pickAndImportDirectoryHandle,
      pickAndImportZipHandle,
      clearProject,
      readNodeFileText,
      readProjectFileTailText,
      openProjectFileStream,
      loadNodeStructure,
    }),
    [
      projectIndex,
      filteredRootNodes,
      electronicGroups,
      electronicCacheGuard,
      groupOverrides,
      setGroupOverride,
      resetGroupOverride,
      isHydrating,
      importProgress,
      storageMode,
      storageWarnings,
      supportsDirectoryHandle,
      supportsFileHandle,
      mountedHandleKind,
      handlePermission,
      isHandleMounted,
      syncEngineMode,
      isSyncing,
      syncProgress,
      lastSyncedAt,
      staleActiveResource,
      dismissStaleActiveResource,
      clearStaleActiveResourceForTarget,
      syncNow,
      reconnectHandle,
      searchQuery,
      filterMode,
      expandedNodeIds,
      toggleNodeExpanded,
      setNodeExpanded,
      expandAllNodes,
      collapseAllNodes,
      activeNodeId,
      setActiveNodeId,
      selectedNodeIds,
      toggleNodeSelected,
      setSelectedNodeIds,
      selectNodesByFolderName,
      clearNodeSelection,
      projectReferenceNodeId,
      setProjectReferenceNodeId,
      importProjectFromFolder,
      importProjectFromZip,
      importProjectFromDirectoryHandle,
      importProjectFromZipHandle,
      pickAndImportDirectoryHandle,
      pickAndImportZipHandle,
      clearProject,
      readNodeFileText,
      readProjectFileTailText,
      openProjectFileStream,
      loadNodeStructure,
    ],
  );
}
