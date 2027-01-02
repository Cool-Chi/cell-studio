import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import {
  DEFAULT_HANDLE_READ_CONCURRENCY,
  ProjectFolderWatcher,
  buildProjectOverviewTree,
  computeProjectCacheQuotaSummary,
  createHandleConcurrencyLimiter,
  filterProjectTree,
  listRegisteredProjects,
  supportsDirectoryHandlePicker,
  supportsFileHandlePicker,
  updatePersistedProjectUiState,
  type ActiveResourceWatchContext,
  type DirectoryScanProgress,
  type ElectronicGroup,
  type ElectronicGroupOverride,
  type FileSystemPickerHost,
  type HandleFileSource,
  type HandlePermissionState,
  type LiveSyncEngineMode,
  type PersistedHandleKind,
  type PersistedProjectHandleRecord,
  type ProjectCacheQuotaSummary,
  type ProjectCacheWarningCode,
  type ProjectFilterMode,
  type ProjectIndex,
  type ProjectOverviewTree,
  type ProjectRegistryEntry,
  type ProjectStorageMode,
  type ProjectStorageOptions,
  type ProjectTreeNode,
  type StaleActiveResource,
} from '../project';
import { createProjectFileAccessController } from './project/projectFileAccess';
import { createProjectFileReaderController } from './project/projectFileReader';
import { createProjectImportController } from './project/projectImportFlow';
import {
  createProjectLifecycleController,
  createProjectTreeUiActions,
} from './project/projectLifecycleFlow';
import { createProjectLiveSyncController } from './project/projectLiveSync';
import {
  buildEffectiveElectronicGroups,
  createElectronicCacheGuard,
  markNodeEmptyContcarFallback,
} from './project/projectWorkspaceHelpers';
import {
  DEFAULT_XYZ_VACUUM_PADDING,
  EMPTY_CACHE_QUOTA_SUMMARY,
  IDLE_PROGRESS,
  type ActiveZipSession,
  type BuiltInDemoStatus,
  type ElectronicCacheGuard,
  type ProjectImportProgress,
  type ProjectUiPersistPatch,
  type ProjectWatcherInjectionOptions,
  type ProjectWorkspaceRuntimeContext,
  type UseProjectWorkspaceOptions,
  type UseProjectWorkspaceReturn,
} from './project/projectWorkspaceTypes';

export { markNodeEmptyContcarFallback };
export {
  BUILT_IN_PROJECT_DEMOS,
  BUILT_IN_PROJECT_DEMO_ID_PREFIX,
  BuiltInDemoLoadError,
  DEFAULT_BUILT_IN_DEMO_FETCH_TIMEOUT_MS,
  DEFAULT_BUILT_IN_PROJECT_DEMO_ID,
  buildBuiltInDemoAssetUrl,
  evaluateColdStartDemoGuard,
  fetchBuiltInProjectDemoFiles,
  getBuiltInDemoProjectId,
  getBuiltInProjectDemoDescriptor,
  normalizeDemoBaseUrl,
  normalizeManifestRelativePath,
  parseBuiltInDemoManifest,
  resolveBuiltInDemoElectronicGroup,
  resolveBuiltInDemoStructureTarget,
  type BuiltInDemoLoadErrorCode,
  type BuiltInProjectDemoDescriptor,
  type BuiltInProjectDemoId,
  type BuiltInProjectDemoManifest,
  type ColdStartDemoGuardInput,
  type ColdStartDemoGuardRejectReason,
  type ColdStartDemoGuardResult,
  type FetchBuiltInDemoOptions,
  type FetchedBuiltInProjectDemo,
} from './project/builtInDemoLoader';
export {
  FILE_VIEWER_FULL_LIMIT_BYTES,
  FILE_VIEWER_HEAD_BYTES,
  FILE_VIEWER_TAIL_BYTES,
  resolveDefaultPreviewMode,
  trimPreviewSliceLines,
  type ProjectFilePreviewErrorCode,
  type ProjectFilePreviewMode,
  type ProjectFilePreviewRequestMode,
  type ProjectFilePreviewResult,
  type ProjectFilePreviewSourceKind,
  type ReadProjectFilePreviewOptions,
} from './project/projectFileReader';
export type {
  BuiltInDemoStatus,
  ElectronicCacheGuard,
  FileSystemEntryLike,
  FolderImportInput,
  ImportProjectFolderOptions,
  LoadBuiltInDemoOptions,
  LoadNodeStructureErrorCode,
  LoadNodeStructureResult,
  OpenProjectBinarySourceFailureReason,
  OpenProjectBinarySourceResult,
  OpenProjectFileStreamResult,
  ProjectImportProgress,
  ProjectWatcherInjectionOptions,
  ReadNodeFileTextResult,
  UseProjectWorkspaceOptions,
  UseProjectWorkspaceReturn,
} from './project/projectWorkspaceTypes';

const EMPTY_OVERVIEW_TREE: ProjectOverviewTree = {
  rootNodes: [],
  totalMaterialCount: 0,
  primaryMaterialCount: 0,
  auxiliaryMaterialCount: 0,
};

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

  const onProjectPathsInvalidatedRef = useRef(options?.onProjectPathsInvalidated);
  onProjectPathsInvalidatedRef.current = options?.onProjectPathsInvalidated;

  const onProjectCacheClearedRef = useRef(options?.onProjectCacheCleared);
  onProjectCacheClearedRef.current = options?.onProjectCacheCleared;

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
  const [registeredProjects, setRegisteredProjects] = useState<
    readonly ProjectRegistryEntry[]
  >([]);
  const [activeProjectId, setActiveProjectIdState] = useState<string | null>(null);
  const [cacheQuotaSummary, setCacheQuotaSummary] = useState<ProjectCacheQuotaSummary>(
    EMPTY_CACHE_QUOTA_SUMMARY,
  );
  const [groupOverrides, setGroupOverridesState] = useState<
    Readonly<Record<string, ElectronicGroupOverride>>
  >({});
  const [isHydrating, setIsHydrating] = useState<boolean>(true);
  const [isEphemeralProject, setIsEphemeralProject] = useState<boolean>(false);
  const [builtInDemoStatus, setBuiltInDemoStatus] = useState<BuiltInDemoStatus>('idle');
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
  const [overviewExpandedFolderIds, setOverviewExpandedFolderIdsState] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [activeNodeId, setActiveNodeIdState] = useState<string | null>(null);
  const [selectedNodeIds, setSelectedNodeIdsState] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [projectReferenceNodeId, setProjectReferenceNodeIdState] = useState<
    string | null
  >(null);

  const projectIndexRef = useRef<ProjectIndex | null>(projectIndex);
  projectIndexRef.current = projectIndex;
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const registeredProjectsRef = useRef<readonly ProjectRegistryEntry[]>(
    registeredProjects,
  );
  registeredProjectsRef.current = registeredProjects;
  const groupOverridesRef = useRef<Readonly<Record<string, ElectronicGroupOverride>>>(
    groupOverrides,
  );
  groupOverridesRef.current = groupOverrides;
  const expandedNodeIdsRef = useRef<ReadonlySet<string>>(expandedNodeIds);
  expandedNodeIdsRef.current = expandedNodeIds;
  const overviewExpandedFolderIdsRef = useRef<ReadonlySet<string>>(
    overviewExpandedFolderIds,
  );
  overviewExpandedFolderIdsRef.current = overviewExpandedFolderIds;
  const overviewExpandedByProjectRef = useRef<Map<string, ReadonlySet<string>>>(
    new Map(),
  );
  const isMountedRef = useRef<boolean>(true);
  const isEphemeralProjectRef = useRef<boolean>(false);

  const memoryTextCacheRef = useRef<Map<string, string>>(new Map());
  const folderFilesBySourcePathRef = useRef<Map<string, File>>(new Map());
  const activeZipSessionRef = useRef<ActiveZipSession | null>(null);
  const persistedHandleRecordRef = useRef<PersistedProjectHandleRecord | null>(null);
  const activeHandleSourceRef = useRef<HandleFileSource | null>(null);
  const handlePermissionRef = useRef<HandlePermissionState>(handlePermission);
  handlePermissionRef.current = handlePermission;
  const handleReadLimiterRef = useRef(
    createHandleConcurrencyLimiter(DEFAULT_HANDLE_READ_CONCURRENCY),
  );
  const watcherRef = useRef<ProjectFolderWatcher | null>(null);
  const importSeqRef = useRef<number>(0);
  const cacheMutationEpochRef = useRef<number>(0);
  const pathMutationEpochMapRef = useRef<Map<string, number>>(new Map());
  const dirtyInvalidatedPathsRef = useRef<Set<string>>(new Set());

  const getImportSeq = useCallback(() => importSeqRef.current, []);

  const resetElectronicCacheGuard = useCallback(() => {
    cacheMutationEpochRef.current += 1;
    pathMutationEpochMapRef.current.clear();
    dirtyInvalidatedPathsRef.current.clear();
  }, []);

  const persistUiPatch = useCallback((patch: ProjectUiPersistPatch) => {
    if (isEphemeralProjectRef.current) return;
    const activeProject = projectIndexRef.current;
    if (!activeProject) return;
    const projectId = activeProjectIdRef.current ?? activeProject.id;
    void updatePersistedProjectUiState(patch, {
      ...storageOptionsRef.current,
      projectId,
    }).catch(() => {});
  }, []);

  const refreshRegistryAndQuota = useCallback(
    async (isStale?: () => boolean): Promise<readonly ProjectRegistryEntry[]> => {
      try {
        const [listed, quota] = await Promise.all([
          listRegisteredProjects(storageOptionsRef.current),
          computeProjectCacheQuotaSummary(storageOptionsRef.current),
        ]);
        if (!isMountedRef.current || isStale?.()) {
          return registeredProjectsRef.current;
        }
        registeredProjectsRef.current = listed.projects;
        setRegisteredProjects(listed.projects);
        setCacheQuotaSummary(quota);
        return listed.projects;
      } catch {
        return registeredProjectsRef.current;
      }
    },
    [],
  );

  const electronicCacheGuard = useMemo<ElectronicCacheGuard>(
    () =>
      createElectronicCacheGuard(
        cacheMutationEpochRef,
        pathMutationEpochMapRef,
        dirtyInvalidatedPathsRef,
      ),
    [],
  );

  // Strictly ref-only + useState-setter context: never captures raw props, options, i18n, or state values.
  const controllers = useMemo(() => {
    const runtimeCtx: ProjectWorkspaceRuntimeContext = {
      refs: {
        tRef,
        storageOptionsRef,
        xyzVacuumPaddingRef,
        pickerHostRef,
        watcherOptionsRef,
        watchContextRef,
        projectIndexRef,
        activeProjectIdRef,
        registeredProjectsRef,
        groupOverridesRef,
        expandedNodeIdsRef,
        overviewExpandedFolderIdsRef,
        overviewExpandedByProjectRef,
        isMountedRef,
        isEphemeralProjectRef,
        memoryTextCacheRef,
        folderFilesBySourcePathRef,
        activeZipSessionRef,
        persistedHandleRecordRef,
        activeHandleSourceRef,
        handlePermissionRef,
        handleReadLimiterRef,
        watcherRef,
        importSeqRef,
        cacheMutationEpochRef,
        pathMutationEpochMapRef,
        dirtyInvalidatedPathsRef,
        onProjectPathsInvalidatedRef,
        onProjectCacheClearedRef,
      },
      setters: {
        setProjectIndex,
        setRegisteredProjects,
        setActiveProjectIdState,
        setCacheQuotaSummary,
        setGroupOverridesState,
        setIsHydrating,
        setIsEphemeralProject,
        setImportProgress,
        setStorageMode,
        setStorageWarnings,
        setMountedHandleKind,
        setHandlePermission,
        setSyncEngineMode,
        setIsSyncing,
        setSyncProgress,
        setLastSyncedAt,
        setStaleActiveResource,
        setSearchQuery,
        setFilterMode,
        setExpandedNodeIds,
        setOverviewExpandedFolderIdsState,
        setActiveNodeIdState,
        setSelectedNodeIdsState,
        setProjectReferenceNodeIdState,
      },
      resetElectronicCacheGuard,
      persistUiPatch,
      refreshRegistryAndQuota,
    };

    const liveSync = createProjectLiveSyncController(runtimeCtx);
    const fileAccess = createProjectFileAccessController(runtimeCtx, liveSync);
    const fileReader = createProjectFileReaderController(runtimeCtx, liveSync);
    const lifecycle = createProjectLifecycleController(runtimeCtx, liveSync);
    const importFlow = createProjectImportController(runtimeCtx, liveSync);
    const uiActions = createProjectTreeUiActions(runtimeCtx);

    return { liveSync, fileAccess, fileReader, lifecycle, importFlow, uiActions };
  }, [persistUiPatch, refreshRegistryAndQuota, resetElectronicCacheGuard]);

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
    void controllers.lifecycle.hydrateProject(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [controllers]);

  const filteredRootNodes = useMemo<readonly ProjectTreeNode[]>(() => {
    if (!projectIndex) return [];
    return filterProjectTree(projectIndex.rootNodes, searchQuery, filterMode);
  }, [projectIndex, searchQuery, filterMode]);

  const electronicGroups = useMemo<readonly ElectronicGroup[]>(() => {
    if (!projectIndex) return [];
    return buildEffectiveElectronicGroups(projectIndex, groupOverrides);
  }, [projectIndex, groupOverrides]);

  const overviewTree = useMemo<ProjectOverviewTree>(() => {
    if (!projectIndex) return EMPTY_OVERVIEW_TREE;
    return buildProjectOverviewTree(projectIndex, electronicGroups);
  }, [projectIndex, electronicGroups]);

  const isHandleMounted =
    mountedHandleKind !== null && handlePermission === 'granted';

  return useMemo(
    () => ({
      projectIndex,
      registeredProjects,
      activeProjectId,
      cacheQuotaSummary,
      filteredRootNodes,
      overviewTree,
      electronicGroups,
      electronicCacheGuard,
      groupOverrides,
      setGroupOverride: controllers.uiActions.setGroupOverride,
      resetGroupOverride: controllers.uiActions.resetGroupOverride,
      isHydrating,
      isEphemeralProject,
      builtInDemoStatus,
      setBuiltInDemoStatus,
      getImportSeq,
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
      dismissStaleActiveResource: controllers.uiActions.dismissStaleActiveResource,
      clearStaleActiveResourceForTarget:
        controllers.uiActions.clearStaleActiveResourceForTarget,
      syncNow: controllers.liveSync.syncNow,
      reconnectHandle: controllers.lifecycle.reconnectHandle,
      searchQuery,
      setSearchQuery,
      filterMode,
      setFilterMode,
      expandedNodeIds,
      toggleNodeExpanded: controllers.uiActions.toggleNodeExpanded,
      setNodeExpanded: controllers.uiActions.setNodeExpanded,
      expandAllNodes: controllers.uiActions.expandAllNodes,
      collapseAllNodes: controllers.uiActions.collapseAllNodes,
      overviewExpandedFolderIds,
      toggleOverviewFolderExpanded: controllers.uiActions.toggleOverviewFolderExpanded,
      setOverviewFolderExpanded: controllers.uiActions.setOverviewFolderExpanded,
      activeNodeId,
      setActiveNodeId: controllers.uiActions.setActiveNodeId,
      selectedNodeIds,
      toggleNodeSelected: controllers.uiActions.toggleNodeSelected,
      setSelectedNodeIds: controllers.uiActions.setSelectedNodeIds,
      selectNodesByFolderName: controllers.uiActions.selectNodesByFolderName,
      clearNodeSelection: controllers.uiActions.clearNodeSelection,
      projectReferenceNodeId,
      setProjectReferenceNodeId: controllers.uiActions.setProjectReferenceNodeId,
      importProjectFromFolder: controllers.importFlow.importProjectFromFolder,
      importProjectFromZip: controllers.importFlow.importProjectFromZip,
      importProjectFromDirectoryHandle:
        controllers.importFlow.importProjectFromDirectoryHandle,
      importProjectFromZipHandle: controllers.importFlow.importProjectFromZipHandle,
      pickAndImportDirectoryHandle: controllers.importFlow.pickAndImportDirectoryHandle,
      pickAndImportZipHandle: controllers.importFlow.pickAndImportZipHandle,
      switchProject: controllers.lifecycle.switchProject,
      clearProjectCache: controllers.lifecycle.clearProjectCache,
      removeProject: controllers.lifecycle.removeProject,
      clearProject: controllers.lifecycle.clearProject,
      readNodeFileText: controllers.fileAccess.readNodeFileText,
      readProjectFileTailText: controllers.fileAccess.readProjectFileTailText,
      openProjectFileStream: controllers.fileAccess.openProjectFileStream,
      openProjectWorkerPayload: controllers.fileAccess.openProjectWorkerPayload,
      openProjectBinarySource: controllers.fileAccess.openProjectBinarySource,
      readProjectFilePreview: controllers.fileReader.readProjectFilePreview,
      loadNodeStructure: controllers.fileAccess.loadNodeStructure,
    }),
    [
      projectIndex,
      registeredProjects,
      activeProjectId,
      cacheQuotaSummary,
      filteredRootNodes,
      overviewTree,
      electronicGroups,
      electronicCacheGuard,
      groupOverrides,
      isHydrating,
      isEphemeralProject,
      builtInDemoStatus,
      getImportSeq,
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
      controllers,
      searchQuery,
      filterMode,
      expandedNodeIds,
      overviewExpandedFolderIds,
      activeNodeId,
      selectedNodeIds,
      projectReferenceNodeId,
    ],
  );
}
