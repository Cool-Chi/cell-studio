import type { StructureState } from '../../core';
import type { TranslateFn } from '../../i18n';
import type { IoWarning } from '../../io';
import type { ElectronicParserPayload } from '../../workers/electronicParserProtocol';
import {
  MAX_ELECTRONIC_CACHE_TOTAL_BYTES,
  MAX_PROJECT_CACHE_BYTES,
  type ActiveResourceWatchContext,
  type CollectedFolderFile,
  type DirectoryScanProgress,
  type ElectronicGroup,
  type ElectronicGroupOverride,
  type FileSystemDirectoryHandleLike,
  type FileSystemEntryLike,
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
  type ProjectCacheQuotaSummary,
  type ProjectCacheWarningCode,
  type ProjectFileEntry,
  type ProjectFilterMode,
  type ProjectFolderWatcher,
  type ProjectIndex,
  type ProjectOverviewTree,
  type ProjectRegistryEntry,
  type ProjectStorageMode,
  type ProjectStorageOptions,
  type ProjectTreeNode,
  type StaleActiveResource,
  type StaleActiveResourceTarget,
  type VisibilityEventTargetLike,
  type WatcherClockLike,
  type ZipEntryRecord,
  type ZipFileSignature,
  type createHandleConcurrencyLimiter,
} from '../../project';

export const CACHE_EXTRACTION_BATCH_SIZE = 16;
export const DEFAULT_XYZ_VACUUM_PADDING = 10;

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

export const IDLE_PROGRESS: ProjectImportProgress = {
  status: 'idle',
  processedFiles: 0,
  totalFiles: 0,
  errorMessage: null,
  warnings: [],
};

export const EMPTY_CACHE_QUOTA_SUMMARY: ProjectCacheQuotaSummary = {
  projectCount: 0,
  usedFileBytes: 0,
  effectiveFileBudgetBytes: MAX_PROJECT_CACHE_BYTES,
  usedElectronicBytes: 0,
  effectiveElectronicBudgetBytes: MAX_ELECTRONIC_CACHE_TOTAL_BYTES,
  totalUsedBytes: 0,
  totalEffectiveBudgetBytes: MAX_PROJECT_CACHE_BYTES + MAX_ELECTRONIC_CACHE_TOTAL_BYTES,
  browserUsageBytes: null,
  browserQuotaBytes: null,
};

export type { CollectedFolderFile, FileSystemEntryLike };

export type FolderImportInput =
  | FileList
  | readonly File[]
  | readonly FileSystemEntryLike[];

export type BuiltInDemoStatus = 'idle' | 'loading' | 'ready' | 'skipped' | 'error';

export interface ImportProjectFolderOptions {
  /** When `false`, skips IndexedDB persistence (`projects`/`meta`/`files`) and mounts in memory only. */
  readonly persistToStorage?: boolean;
  /** Marks the imported project as a built-in demo session (preserves display name & deterministic ID). */
  readonly isBuiltInDemo?: boolean;
  /** Advisory flag indicating cold-start mobile drawer reveal should stay suppressed. */
  readonly suppressMobileDrawerReveal?: boolean;
  /** Optional explicit deterministic project ID (used by built-in demos). */
  readonly projectId?: string;
  /** Optional root-level material display name for Overview / Band & DOS (keeps folder `name` intact). */
  readonly rootMaterialName?: string;
  /** When `true`, avoids surfacing import progress error states on failure (silent cold-start degradation). */
  readonly silentProgress?: boolean;
}

export interface LoadBuiltInDemoOptions {
  /** When `true`, suppresses error banners and info notices on failure/success (cold-start auto-load). */
  readonly silent?: boolean;
}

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

export type OpenProjectWorkerPayloadResult =
  | {
      readonly ok: true;
      readonly payload: ElectronicParserPayload;
      readonly node: ProjectTreeNode;
      readonly fileEntry: ProjectFileEntry;
    }
  | {
      readonly ok: false;
      readonly code: LoadNodeStructureErrorCode;
      readonly message: string;
    };

export type OpenProjectBinarySourceFailureReason =
  | 'not-found'
  | 'permission-required'
  | 'zip-deflate-unsupported'
  | 'zip64-unsupported'
  | 'read-error';

export type OpenProjectBinarySourceResult =
  | {
      readonly ok: true;
      readonly kind: 'file';
      readonly file: File | FileSystemFileLike;
      readonly size: number;
      readonly node: ProjectTreeNode;
      readonly fileEntry: ProjectFileEntry;
    }
  | {
      readonly ok: true;
      readonly kind: 'zip-store-slice';
      readonly blob: Blob;
      readonly size: number;
      readonly node: ProjectTreeNode;
      readonly fileEntry: ProjectFileEntry;
    }
  | {
      readonly ok: false;
      readonly reason: OpenProjectBinarySourceFailureReason;
      readonly message: string;
    };

export type ProjectFilePreviewMode = 'full' | 'head' | 'tail';
export type ProjectFilePreviewRequestMode = 'auto' | 'head' | 'tail';
export type ProjectFilePreviewSourceKind =
  | 'handle'
  | 'memory'
  | 'session-folder'
  | 'session-zip'
  | 'idb-cache';

export interface ReadProjectFilePreviewOptions {
  readonly mode?: ProjectFilePreviewRequestMode;
  readonly signal?: AbortSignal;
  /** Optional custom thresholds for deterministic unit tests. */
  readonly fullLimitBytes?: number;
  readonly headBytes?: number;
  readonly tailBytes?: number;
}

export type ProjectFilePreviewErrorCode =
  | 'no-project'
  | 'uncached'
  | 'read-failed';

export type ProjectFilePreviewResult =
  | {
      readonly status: 'ok';
      readonly text: string;
      readonly totalBytes: number;
      readonly sizeKnown: boolean;
      readonly lastModified?: number;
      readonly mode: ProjectFilePreviewMode;
      readonly isTruncated: boolean;
      readonly displayedBytes: number;
      readonly trimmedStartLine: boolean;
      readonly trimmedEndLine: boolean;
      readonly sourceKind: ProjectFilePreviewSourceKind;
    }
  | {
      readonly status: 'permission-required';
      readonly message: string;
    }
  | {
      readonly status: 'aborted';
    }
  | {
      readonly status: 'error';
      readonly code: ProjectFilePreviewErrorCode;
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
  /** Invoked synchronously when liveFolderSync detects modified/removed paths (for RAM hot cache invalidation). */
  readonly onProjectPathsInvalidated?: (
    projectId: string | null,
    changedPaths: readonly string[],
  ) => void;
  /** Invoked when a project's binary/file cache is cleared or the project is removed. */
  readonly onProjectCacheCleared?: (projectId: string) => void;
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

export interface ReconnectHandleOptions {
  readonly onSuperseded?: () => void;
}

export interface UseProjectWorkspaceReturn {
  readonly projectIndex: ProjectIndex | null;
  readonly registeredProjects: readonly ProjectRegistryEntry[];
  readonly activeProjectId: string | null;
  readonly cacheQuotaSummary: ProjectCacheQuotaSummary;
  readonly filteredRootNodes: readonly ProjectTreeNode[];
  readonly overviewTree: ProjectOverviewTree;
  readonly electronicGroups: readonly ElectronicGroup[];
  readonly electronicCacheGuard: ElectronicCacheGuard;
  readonly groupOverrides: Readonly<Record<string, ElectronicGroupOverride>>;
  readonly setGroupOverride: (
    groupId: string,
    override: ElectronicGroupOverride,
  ) => void;
  readonly resetGroupOverride: (groupId: string) => void;
  readonly isHydrating: boolean;
  readonly isEphemeralProject: boolean;
  readonly builtInDemoStatus: BuiltInDemoStatus;
  readonly setBuiltInDemoStatus: (status: BuiltInDemoStatus) => void;
  readonly getImportSeq: () => number;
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
  readonly reconnectHandle: (options?: ReconnectHandleOptions) => Promise<boolean>;
  readonly searchQuery: string;
  readonly setSearchQuery: (query: string) => void;
  readonly filterMode: ProjectFilterMode;
  readonly setFilterMode: (mode: ProjectFilterMode) => void;
  readonly expandedNodeIds: ReadonlySet<string>;
  readonly toggleNodeExpanded: (nodeId: string) => void;
  readonly setNodeExpanded: (nodeId: string, expanded: boolean) => void;
  readonly expandAllNodes: () => void;
  readonly collapseAllNodes: () => void;
  readonly overviewExpandedFolderIds: ReadonlySet<string>;
  readonly toggleOverviewFolderExpanded: (folderId: string) => void;
  readonly setOverviewFolderExpanded: (folderId: string, expanded: boolean) => void;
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
    options?: ImportProjectFolderOptions,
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
  readonly switchProject: (projectId: string) => Promise<boolean>;
  readonly clearProjectCache: (projectId: string) => Promise<boolean>;
  readonly removeProject: (projectId: string) => Promise<boolean>;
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
  readonly openProjectWorkerPayload: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectWorkerPayloadResult>;
  readonly openProjectBinarySource: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectBinarySourceResult>;
  readonly readProjectFilePreview: (
    fileEntry: ProjectFileEntry,
    options?: ReadProjectFilePreviewOptions,
  ) => Promise<ProjectFilePreviewResult>;
  readonly loadNodeStructure: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<LoadNodeStructureResult>;
}

/** Structural ref box decoupled from React types so sub-modules stay zero-React. */
export interface MutableBox<T> {
  current: T;
}

/** Structural state setter matching React's guaranteed-stable useState dispatcher. */
export type StateSetter<T> = (value: T | ((prev: T) => T)) => void;

export type HandleConcurrencyLimiter = ReturnType<typeof createHandleConcurrencyLimiter>;

export interface ActiveZipSession {
  readonly file: File;
  readonly entryBySourcePath: ReadonlyMap<string, ZipEntryRecord>;
}

export interface ProjectUiPersistPatch {
  readonly index?: ProjectIndex;
  readonly referenceNodeId?: string | null;
  readonly expandedNodeIds?: readonly string[];
  readonly activeNodeId?: string | null;
  readonly groupOverrides?: Readonly<Record<string, ElectronicGroupOverride>>;
}

/**
 * Strictly ref-only container passed into pure TS controllers.
 * Never holds raw props, options, i18n functions, or state snapshots directly,
 * eliminating stale-closure risks inside useMemo(..., []) factories.
 */
export interface ProjectWorkspaceRefs {
  readonly tRef: MutableBox<TranslateFn>;
  readonly storageOptionsRef: MutableBox<ProjectStorageOptions | undefined>;
  readonly xyzVacuumPaddingRef: MutableBox<number>;
  readonly pickerHostRef: MutableBox<FileSystemPickerHost | null | undefined>;
  readonly watcherOptionsRef: MutableBox<ProjectWatcherInjectionOptions | undefined>;
  readonly watchContextRef: MutableBox<ActiveResourceWatchContext>;
  readonly projectIndexRef: MutableBox<ProjectIndex | null>;
  readonly activeProjectIdRef: MutableBox<string | null>;
  readonly registeredProjectsRef: MutableBox<readonly ProjectRegistryEntry[]>;
  readonly groupOverridesRef: MutableBox<Readonly<Record<string, ElectronicGroupOverride>>>;
  readonly expandedNodeIdsRef: MutableBox<ReadonlySet<string>>;
  readonly overviewExpandedFolderIdsRef: MutableBox<ReadonlySet<string>>;
  readonly overviewExpandedByProjectRef: MutableBox<Map<string, ReadonlySet<string>>>;
  readonly isMountedRef: MutableBox<boolean>;
  readonly isEphemeralProjectRef?: MutableBox<boolean>;
  readonly memoryTextCacheRef: MutableBox<Map<string, string>>;
  readonly folderFilesBySourcePathRef: MutableBox<Map<string, File>>;
  readonly activeZipSessionRef: MutableBox<ActiveZipSession | null>;
  readonly persistedHandleRecordRef: MutableBox<PersistedProjectHandleRecord | null>;
  readonly activeHandleSourceRef: MutableBox<HandleFileSource | null>;
  readonly handlePermissionRef: MutableBox<HandlePermissionState>;
  readonly handleReadLimiterRef: MutableBox<HandleConcurrencyLimiter>;
  readonly watcherRef: MutableBox<ProjectFolderWatcher | null>;
  readonly importSeqRef: MutableBox<number>;
  readonly cacheMutationEpochRef: MutableBox<number>;
  readonly pathMutationEpochMapRef: MutableBox<Map<string, number>>;
  readonly dirtyInvalidatedPathsRef: MutableBox<Set<string>>;
  readonly onProjectPathsInvalidatedRef: MutableBox<
    ((projectId: string | null, changedPaths: readonly string[]) => void) | undefined
  >;
  readonly onProjectCacheClearedRef: MutableBox<((projectId: string) => void) | undefined>;
}

/** Strictly useState setter container (all setters have permanent identity in React). */
export interface ProjectWorkspaceSetters {
  readonly setProjectIndex: StateSetter<ProjectIndex | null>;
  readonly setRegisteredProjects: StateSetter<readonly ProjectRegistryEntry[]>;
  readonly setActiveProjectIdState: StateSetter<string | null>;
  readonly setCacheQuotaSummary: StateSetter<ProjectCacheQuotaSummary>;
  readonly setGroupOverridesState: StateSetter<
    Readonly<Record<string, ElectronicGroupOverride>>
  >;
  readonly setIsHydrating: StateSetter<boolean>;
  readonly setIsEphemeralProject?: StateSetter<boolean>;
  readonly setImportProgress: StateSetter<ProjectImportProgress>;
  readonly setStorageMode: StateSetter<ProjectStorageMode>;
  readonly setStorageWarnings: StateSetter<readonly ProjectCacheWarningCode[]>;
  readonly setMountedHandleKind: StateSetter<PersistedHandleKind | null>;
  readonly setHandlePermission: StateSetter<HandlePermissionState>;
  readonly setSyncEngineMode: StateSetter<LiveSyncEngineMode>;
  readonly setIsSyncing: StateSetter<boolean>;
  readonly setSyncProgress: StateSetter<DirectoryScanProgress | null>;
  readonly setLastSyncedAt: StateSetter<number | null>;
  readonly setStaleActiveResource: StateSetter<StaleActiveResource | null>;
  readonly setSearchQuery: StateSetter<string>;
  readonly setFilterMode: StateSetter<ProjectFilterMode>;
  readonly setExpandedNodeIds: StateSetter<ReadonlySet<string>>;
  readonly setOverviewExpandedFolderIdsState: StateSetter<ReadonlySet<string>>;
  readonly setActiveNodeIdState: StateSetter<string | null>;
  readonly setSelectedNodeIdsState: StateSetter<ReadonlySet<string>>;
  readonly setProjectReferenceNodeIdState: StateSetter<string | null>;
}

export interface ProjectWorkspaceRuntimeContext {
  readonly refs: ProjectWorkspaceRefs;
  readonly setters: ProjectWorkspaceSetters;
  readonly resetElectronicCacheGuard: () => void;
  readonly persistUiPatch: (patch: ProjectUiPersistPatch) => void;
  readonly refreshRegistryAndQuota: (
    isStale?: () => boolean,
  ) => Promise<readonly ProjectRegistryEntry[]>;
}

export interface ProjectLiveSyncController {
  readonly stopActiveWatcher: () => void;
  readonly stopStaleWatcher: (watcher: ProjectFolderWatcher) => void;
  readonly handlePermissionDowngradeToPrompt: () => void;
  readonly handleZipRestoreFailure: (err: unknown, handleName: string) => void;
  readonly startLiveWatcher: (
    source: LiveFolderSource,
    projectName: string,
    baselineIndex: ProjectIndex | null,
    zipSignature?: ZipFileSignature | null,
  ) => Promise<ProjectFolderWatcher>;
  readonly syncNow: () => Promise<LiveFolderSyncEvent | null>;
}
