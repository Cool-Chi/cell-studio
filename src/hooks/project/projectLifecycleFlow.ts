import {
  applyCachedFlagsToProjectIndex,
  clearPersistedProject,
  clearProjectCacheData,
  collectCalculationNodesByFolderName,
  getActiveProjectId,
  loadPersistedProject,
  readZipIndex,
  removePersistedProject,
  requestHandlePermission,
  restorePersistedProjectHandle,
  setActiveProjectId,
  stripZipExtension,
  type ElectronicGroupOverride,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type LiveFolderSyncEvent,
  type PersistedProjectHandleRecord,
  type PersistedProjectState,
  type ProjectCacheWarningCode,
  type ProjectIndex,
  type StaleActiveResourceTarget,
  type ZipEntryRecord,
  type ZipFileSignature,
} from '../../project';
import {
  collectAllExpandableIds,
  collectDefaultExpandedIds,
  collectDefaultOverviewExpandedIds,
  mergeGroupOverrideMap,
  mergeWarnings,
  removeGroupOverrideKey,
  setSetMember,
  toggleSetMember,
} from './projectWorkspaceHelpers';
import {
  IDLE_PROGRESS,
  type ProjectLiveSyncController,
  type ProjectWorkspaceRuntimeContext,
  type ReconnectHandleOptions,
} from './projectWorkspaceTypes';

interface MountRestoredHandleOptions {
  readonly record: PersistedProjectHandleRecord;
  readonly baselineIndex: ProjectIndex | null;
  readonly isStale: () => boolean;
  readonly wrapMissingIndexZipSyncWithSpinner: boolean;
  readonly clearErrorProgressOnZipSuccess: boolean;
  readonly onMissingIndexDirectorySynced?: (synced: LiveFolderSyncEvent) => void;
}

export interface ProjectLifecycleController {
  readonly hydrateProject: (isCancelled: () => boolean) => Promise<void>;
  readonly reconnectHandle: (options?: ReconnectHandleOptions) => Promise<boolean>;
  readonly switchProject: (projectId: string) => Promise<boolean>;
  readonly clearProjectCache: (projectId: string) => Promise<boolean>;
  readonly removeProject: (projectId: string) => Promise<boolean>;
  readonly clearProject: () => Promise<void>;
}

export interface ProjectTreeUiActions {
  readonly setGroupOverride: (groupId: string, override: ElectronicGroupOverride) => void;
  readonly resetGroupOverride: (groupId: string) => void;
  readonly setActiveNodeId: (nodeId: string | null) => void;
  readonly setProjectReferenceNodeId: (nodeId: string | null) => void;
  readonly toggleNodeExpanded: (nodeId: string) => void;
  readonly setNodeExpanded: (nodeId: string, expanded: boolean) => void;
  readonly expandAllNodes: () => void;
  readonly collapseAllNodes: () => void;
  readonly toggleOverviewFolderExpanded: (folderId: string) => void;
  readonly setOverviewFolderExpanded: (folderId: string, expanded: boolean) => void;
  readonly toggleNodeSelected: (nodeId: string) => void;
  readonly setSelectedNodeIds: (nodeIds: ReadonlySet<string>) => void;
  readonly selectNodesByFolderName: (folderName: string) => number;
  readonly clearNodeSelection: () => void;
  readonly dismissStaleActiveResource: () => void;
  readonly clearStaleActiveResourceForTarget: (target: StaleActiveResourceTarget) => void;
}

/**
 * Pure TypeScript coordinator for StrictMode-safe project tree & override UI mutations.
 * All persisted updates compute the next value from mirror refs and invoke persistUiPatch
 * strictly outside React setState updater functions (ADR-068).
 */
export function createProjectTreeUiActions(
  ctx: ProjectWorkspaceRuntimeContext,
): ProjectTreeUiActions {
  const { refs, setters, persistUiPatch } = ctx;

  return {
    setGroupOverride: (groupId, override) => {
      const next = mergeGroupOverrideMap(refs.groupOverridesRef.current, groupId, override);
      refs.groupOverridesRef.current = next;
      setters.setGroupOverridesState(next);
      persistUiPatch({ groupOverrides: next });
    },
    resetGroupOverride: (groupId) => {
      const next = removeGroupOverrideKey(refs.groupOverridesRef.current, groupId);
      if (!next) return;
      refs.groupOverridesRef.current = next;
      setters.setGroupOverridesState(next);
      persistUiPatch({ groupOverrides: next });
    },
    setActiveNodeId: (nodeId) => {
      setters.setActiveNodeIdState(nodeId);
      persistUiPatch({ activeNodeId: nodeId });
    },
    setProjectReferenceNodeId: (nodeId) => {
      setters.setProjectReferenceNodeIdState(nodeId);
      persistUiPatch({ referenceNodeId: nodeId });
    },
    toggleNodeExpanded: (nodeId) => {
      const next = toggleSetMember(refs.expandedNodeIdsRef.current, nodeId);
      refs.expandedNodeIdsRef.current = next;
      setters.setExpandedNodeIds(next);
      persistUiPatch({ expandedNodeIds: Array.from(next) });
    },
    setNodeExpanded: (nodeId, expanded) => {
      const next = setSetMember(refs.expandedNodeIdsRef.current, nodeId, expanded);
      if (!next) return;
      refs.expandedNodeIdsRef.current = next;
      setters.setExpandedNodeIds(next);
      persistUiPatch({ expandedNodeIds: Array.from(next) });
    },
    expandAllNodes: () => {
      const index = refs.projectIndexRef.current;
      if (!index) return;
      const allIds = collectAllExpandableIds(index.rootNodes);
      const next = new Set(allIds);
      refs.expandedNodeIdsRef.current = next;
      setters.setExpandedNodeIds(next);
      persistUiPatch({ expandedNodeIds: allIds });
    },
    collapseAllNodes: () => {
      const next = new Set<string>();
      refs.expandedNodeIdsRef.current = next;
      setters.setExpandedNodeIds(next);
      persistUiPatch({ expandedNodeIds: [] });
    },
    toggleOverviewFolderExpanded: (folderId) => {
      const next = toggleSetMember(refs.overviewExpandedFolderIdsRef.current, folderId);
      refs.overviewExpandedFolderIdsRef.current = next;
      const activeId =
        refs.activeProjectIdRef.current ?? refs.projectIndexRef.current?.id ?? null;
      if (activeId) {
        refs.overviewExpandedByProjectRef.current.set(activeId, next);
      }
      setters.setOverviewExpandedFolderIdsState(next);
    },
    setOverviewFolderExpanded: (folderId, expanded) => {
      const next = setSetMember(
        refs.overviewExpandedFolderIdsRef.current,
        folderId,
        expanded,
      );
      if (!next) return;
      refs.overviewExpandedFolderIdsRef.current = next;
      const activeId =
        refs.activeProjectIdRef.current ?? refs.projectIndexRef.current?.id ?? null;
      if (activeId) {
        refs.overviewExpandedByProjectRef.current.set(activeId, next);
      }
      setters.setOverviewExpandedFolderIdsState(next);
    },
    toggleNodeSelected: (nodeId) => {
      setters.setSelectedNodeIdsState((prev) => toggleSetMember(prev, nodeId));
    },
    setSelectedNodeIds: (nodeIds) => {
      setters.setSelectedNodeIdsState(new Set(nodeIds));
    },
    selectNodesByFolderName: (folderName) => {
      const index = refs.projectIndexRef.current;
      if (!index) return 0;
      const matched = collectCalculationNodesByFolderName(index.rootNodes, folderName);
      const nextIds = new Set(matched.map((node) => node.id));
      setters.setSelectedNodeIdsState(nextIds);
      return nextIds.size;
    },
    clearNodeSelection: () => {
      setters.setSelectedNodeIdsState(new Set());
    },
    dismissStaleActiveResource: () => {
      setters.setStaleActiveResource(null);
    },
    clearStaleActiveResourceForTarget: (target) => {
      setters.setStaleActiveResource((prev) =>
        prev && prev.target === target ? null : prev,
      );
    },
  };
}

/**
 * Pure TypeScript coordinator for cold-start multi-project hydration, native handle
 * reconnection, race-guarded project switching, single-project cache clearing, and
 * project removal with auto-fallback.
 */
export function createProjectLifecycleController(
  ctx: ProjectWorkspaceRuntimeContext,
  liveSync: ProjectLiveSyncController,
): ProjectLifecycleController {
  const { refs, setters, resetElectronicCacheGuard, refreshRegistryAndQuota } = ctx;

  const resetTransientActiveSessionState = (): void => {
    resetElectronicCacheGuard();
    refs.memoryTextCacheRef.current = new Map();
    refs.folderFilesBySourcePathRef.current = new Map();
    refs.activeZipSessionRef.current = null;
    refs.persistedHandleRecordRef.current = null;
    refs.activeHandleSourceRef.current = null;
    setters.setMountedHandleKind(null);
    setters.setHandlePermission('none');
    setters.setLastSyncedAt(null);
    setters.setIsSyncing(false);
    setters.setSyncProgress(null);
    setters.setStaleActiveResource(null);
    setters.setSelectedNodeIdsState(new Set());
    setters.setSearchQuery('');
    setters.setFilterMode('all');
  };

  const resetToEmptyWorkspaceState = (): void => {
    resetTransientActiveSessionState();
    const emptyExpanded = new Set<string>();
    if (refs.isEphemeralProjectRef) refs.isEphemeralProjectRef.current = false;
    refs.projectIndexRef.current = null;
    refs.activeProjectIdRef.current = null;
    refs.groupOverridesRef.current = {};
    refs.expandedNodeIdsRef.current = emptyExpanded;
    refs.overviewExpandedFolderIdsRef.current = emptyExpanded;
    setters.setIsEphemeralProject?.(false);
    setters.setProjectIndex(null);
    setters.setActiveProjectIdState(null);
    setters.setGroupOverridesState({});
    setters.setProjectReferenceNodeIdState(null);
    setters.setActiveNodeIdState(null);
    setters.setExpandedNodeIds(emptyExpanded);
    setters.setOverviewExpandedFolderIdsState(emptyExpanded);
    setters.setStorageWarnings([]);
    setters.setImportProgress(IDLE_PROGRESS);
  };

  const commitLoadedProjectState = (
    state: PersistedProjectState,
    warnings: readonly ProjectCacheWarningCode[],
  ): void => {
    const hydratedExpanded = new Set(state.expandedNodeIds);
    const hydratedOverrides = state.groupOverrides ?? {};
    let nextOverviewExpanded = refs.overviewExpandedByProjectRef.current.get(
      state.index.id,
    );
    if (!nextOverviewExpanded) {
      nextOverviewExpanded = new Set(
        collectDefaultOverviewExpandedIds(state.index, hydratedOverrides),
      );
      refs.overviewExpandedByProjectRef.current.set(
        state.index.id,
        nextOverviewExpanded,
      );
    }
    if (refs.isEphemeralProjectRef) refs.isEphemeralProjectRef.current = false;
    refs.projectIndexRef.current = state.index;
    refs.activeProjectIdRef.current = state.index.id;
    refs.expandedNodeIdsRef.current = hydratedExpanded;
    refs.overviewExpandedFolderIdsRef.current = nextOverviewExpanded;
    refs.groupOverridesRef.current = hydratedOverrides;
    setters.setIsEphemeralProject?.(false);
    setters.setProjectIndex(state.index);
    setters.setActiveProjectIdState(state.index.id);
    setters.setProjectReferenceNodeIdState(state.referenceNodeId);
    setters.setExpandedNodeIds(hydratedExpanded);
    setters.setOverviewExpandedFolderIdsState(nextOverviewExpanded);
    setters.setActiveNodeIdState(state.activeNodeId);
    setters.setGroupOverridesState(hydratedOverrides);
    setters.setImportProgress({
      status: 'ready',
      processedFiles: 0,
      totalFiles: 0,
      errorMessage: null,
      warnings,
    });
  };

  const mountRestoredHandle = async (
    options: MountRestoredHandleOptions,
  ): Promise<boolean> => {
    const {
      record,
      baselineIndex,
      isStale,
      wrapMissingIndexZipSyncWithSpinner,
      clearErrorProgressOnZipSuccess,
      onMissingIndexDirectorySynced,
    } = options;

    if (record.kind === 'directory') {
      const dirHandle = record.handle as FileSystemDirectoryHandleLike;
      refs.activeHandleSourceRef.current = { kind: 'directory', handle: dirHandle };
      const watcher = await liveSync.startLiveWatcher(
        { kind: 'directory', handle: dirHandle },
        baselineIndex?.name ?? record.name,
        baselineIndex,
      );
      if (isStale()) {
        liveSync.stopStaleWatcher(watcher);
        return false;
      }
      // ADR-056: Skip forced full directory rescan when a valid ProjectIndex was already restored.
      if (!baselineIndex && refs.watcherRef.current === watcher) {
        setters.setIsSyncing(true);
        setters.setSyncProgress(null);
        try {
          const synced = await watcher.syncNow({ trigger: 'manual' });
          if (!isStale() && synced && onMissingIndexDirectorySynced) {
            onMissingIndexDirectorySynced(synced);
          }
        } finally {
          if (!isStale()) {
            setters.setIsSyncing(false);
            setters.setSyncProgress(null);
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
      for (const entry of zipIndex.entries) zipEntriesByPath.set(entry.path, entry);

      refs.activeHandleSourceRef.current = {
        kind: 'zip-file',
        handle: fileHandle,
        cachedFile: zipFile,
        zipEntriesByPath,
      };
      const zipSig: ZipFileSignature = {
        size: zipFile.size,
        lastModified: zipFile.lastModified,
      };
      const watcher = await liveSync.startLiveWatcher(
        { kind: 'zip-file', handle: fileHandle },
        baselineIndex?.name ?? stripZipExtension(record.name),
        baselineIndex,
        baselineIndex ? zipSig : null,
      );
      if (isStale()) {
        liveSync.stopStaleWatcher(watcher);
        return false;
      }
      if (!baselineIndex && refs.watcherRef.current === watcher) {
        if (wrapMissingIndexZipSyncWithSpinner) {
          setters.setIsSyncing(true);
          setters.setSyncProgress(null);
          try {
            await watcher.syncNow({ force: true, trigger: 'manual' });
          } finally {
            if (!isStale()) {
              setters.setIsSyncing(false);
              setters.setSyncProgress(null);
            }
          }
        } else {
          await watcher.syncNow({ force: true, trigger: 'manual' });
        }
      }
      if (clearErrorProgressOnZipSuccess && !isStale()) {
        setters.setImportProgress((prev) =>
          prev.status === 'error'
            ? { ...prev, status: 'ready', errorMessage: null }
            : prev,
        );
      }
      return !isStale();
    } catch (err) {
      if (!isStale()) {
        liveSync.handleZipRestoreFailure(err, record.name);
      }
      return false;
    }
  };

  const probeAndMountProjectHandle = async (
    targetProjectId: string,
    baselineIndex: ProjectIndex | null,
    isStale: () => boolean,
    warnings: readonly ProjectCacheWarningCode[],
  ): Promise<void> => {
    const restoredHandle = await restorePersistedProjectHandle({
      ...refs.storageOptionsRef.current,
      projectId: targetProjectId,
    });
    if (isStale()) return;

    if (restoredHandle.warning) {
      setters.setStorageWarnings((prev) => mergeWarnings(prev, restoredHandle.warning));
    }

    if (!restoredHandle.record) {
      refs.persistedHandleRecordRef.current = null;
      setters.setMountedHandleKind(null);
      setters.setHandlePermission('none');
      return;
    }

    refs.persistedHandleRecordRef.current = restoredHandle.record;
    setters.setMountedHandleKind(restoredHandle.record.kind);
    setters.setHandlePermission(restoredHandle.permission);

    if (restoredHandle.permission === 'granted') {
      await mountRestoredHandle({
        record: restoredHandle.record,
        baselineIndex,
        isStale,
        wrapMissingIndexZipSyncWithSpinner: false,
        clearErrorProgressOnZipSuccess: false,
        onMissingIndexDirectorySynced: (synced) => {
          const nextExpanded = new Set(
            collectDefaultExpandedIds(synced.nextIndex.rootNodes),
          );
          refs.expandedNodeIdsRef.current = nextExpanded;
          setters.setExpandedNodeIds(nextExpanded);
          let nextOverviewExpanded = refs.overviewExpandedByProjectRef.current.get(
            synced.nextIndex.id,
          );
          if (!nextOverviewExpanded) {
            nextOverviewExpanded = new Set(
              collectDefaultOverviewExpandedIds(
                synced.nextIndex,
                refs.groupOverridesRef.current,
              ),
            );
            refs.overviewExpandedByProjectRef.current.set(
              synced.nextIndex.id,
              nextOverviewExpanded,
            );
          }
          refs.overviewExpandedFolderIdsRef.current = nextOverviewExpanded;
          setters.setOverviewExpandedFolderIdsState(nextOverviewExpanded);
          setters.setImportProgress({
            status: 'ready',
            processedFiles: 0,
            totalFiles: 0,
            errorMessage: null,
            warnings,
          });
        },
      });
    }
  };

  const hydrateProject = async (isCancelled: () => boolean): Promise<void> => {
    const hydrateSeq = refs.importSeqRef.current;
    const isStale = () => isCancelled() || refs.importSeqRef.current !== hydrateSeq;

    try {
      const [registered, persistedActiveId] = await Promise.all([
        refreshRegistryAndQuota(isStale),
        getActiveProjectId(refs.storageOptionsRef.current),
      ]);
      if (isStale()) return;

      const resolvedProjectId =
        persistedActiveId ?? (registered.length > 0 ? registered[0]!.projectId : undefined);
      const scopedOptions = resolvedProjectId
        ? { ...refs.storageOptionsRef.current, projectId: resolvedProjectId }
        : refs.storageOptionsRef.current;

      const [loaded, restoredHandle] = await Promise.all([
        loadPersistedProject(scopedOptions),
        restorePersistedProjectHandle(scopedOptions),
      ]);
      if (isStale()) return;

      setters.setStorageMode(loaded.storageMode);
      const initialWarnings = mergeWarnings(
        loaded.warning ? [loaded.warning] : [],
        restoredHandle.warning,
      );
      setters.setStorageWarnings(initialWarnings);

      let hydratedIndex: ProjectIndex | null = null;
      if (loaded.state) {
        hydratedIndex = loaded.state.index;
        commitLoadedProjectState(loaded.state, initialWarnings);
      }

      if (restoredHandle.record) {
        refs.persistedHandleRecordRef.current = restoredHandle.record;
        setters.setMountedHandleKind(restoredHandle.record.kind);
        setters.setHandlePermission(restoredHandle.permission);

        if (restoredHandle.permission === 'granted') {
          await mountRestoredHandle({
            record: restoredHandle.record,
            baselineIndex: hydratedIndex,
            isStale,
            wrapMissingIndexZipSyncWithSpinner: false,
            clearErrorProgressOnZipSuccess: false,
            onMissingIndexDirectorySynced: (synced) => {
              const nextExpanded = new Set(
                collectDefaultExpandedIds(synced.nextIndex.rootNodes),
              );
              refs.expandedNodeIdsRef.current = nextExpanded;
              setters.setExpandedNodeIds(nextExpanded);
              let nextOverviewExpanded = refs.overviewExpandedByProjectRef.current.get(
                synced.nextIndex.id,
              );
              if (!nextOverviewExpanded) {
                nextOverviewExpanded = new Set(
                  collectDefaultOverviewExpandedIds(
                    synced.nextIndex,
                    refs.groupOverridesRef.current,
                  ),
                );
                refs.overviewExpandedByProjectRef.current.set(
                  synced.nextIndex.id,
                  nextOverviewExpanded,
                );
              }
              refs.overviewExpandedFolderIdsRef.current = nextOverviewExpanded;
              setters.setOverviewExpandedFolderIdsState(nextOverviewExpanded);
              setters.setImportProgress({
                status: 'ready',
                processedFiles: 0,
                totalFiles: 0,
                errorMessage: null,
                warnings: initialWarnings,
              });
            },
          });
        }
      }
    } finally {
      if (!isCancelled()) setters.setIsHydrating(false);
    }
  };

  let inFlightSwitchCount = 0;

  const switchProject = async (targetProjectId: string): Promise<boolean> => {
    if (!targetProjectId) return false;
    if (
      inFlightSwitchCount === 0 &&
      refs.activeProjectIdRef.current === targetProjectId &&
      refs.projectIndexRef.current?.id === targetProjectId
    ) {
      return true;
    }

    inFlightSwitchCount += 1;
    const switchSeq = ++refs.importSeqRef.current;
    const isStale = () => !refs.isMountedRef.current || refs.importSeqRef.current !== switchSeq;

    try {
      liveSync.stopActiveWatcher();
      resetTransientActiveSessionState();

      const loaded = await loadPersistedProject({
        ...refs.storageOptionsRef.current,
        projectId: targetProjectId,
      });
      if (isStale()) return false;

      if (!loaded.state) {
        await refreshRegistryAndQuota(isStale);
        return false;
      }

      const warnings = loaded.warning ? [loaded.warning] : [];
      setters.setStorageMode(loaded.storageMode);
      setters.setStorageWarnings(warnings);
      // Instant open from cached ProjectIndex (ADR-056, Q3)
      commitLoadedProjectState(loaded.state, warnings);

      await setActiveProjectId(targetProjectId, refs.storageOptionsRef.current);
      if (isStale()) return false;

      await refreshRegistryAndQuota(isStale);
      if (isStale()) return false;

      // Background non-blocking handle permission probe and auto-mount (Q3)
      void probeAndMountProjectHandle(targetProjectId, loaded.state.index, isStale, warnings).catch(
        () => {},
      );

      return true;
    } finally {
      inFlightSwitchCount = Math.max(0, inFlightSwitchCount - 1);
    }
  };

  const clearProjectCache = async (targetProjectId: string): Promise<boolean> => {
    if (!targetProjectId) return false;
    const isActiveTarget =
      refs.activeProjectIdRef.current === targetProjectId ||
      refs.projectIndexRef.current?.id === targetProjectId;

    if (isActiveTarget && refs.isEphemeralProjectRef?.current) {
      refs.memoryTextCacheRef.current = new Map();
      resetElectronicCacheGuard();
      const currentIdx = refs.projectIndexRef.current;
      if (currentIdx) {
        const uncachedIdx = applyCachedFlagsToProjectIndex(currentIdx, new Set());
        if (uncachedIdx !== currentIdx) {
          refs.projectIndexRef.current = uncachedIdx;
          setters.setProjectIndex(uncachedIdx);
        }
      }
      refs.onProjectCacheClearedRef.current?.(targetProjectId);
      return true;
    }

    const result = await clearProjectCacheData(targetProjectId, refs.storageOptionsRef.current);

    if (isActiveTarget) {
      refs.memoryTextCacheRef.current = new Map();
      resetElectronicCacheGuard();
      const currentIdx = refs.projectIndexRef.current;
      if (currentIdx) {
        const uncachedIdx = applyCachedFlagsToProjectIndex(currentIdx, new Set());
        if (uncachedIdx !== currentIdx) {
          refs.projectIndexRef.current = uncachedIdx;
          setters.setProjectIndex(uncachedIdx);
        }
      }
    }

    refs.onProjectCacheClearedRef.current?.(targetProjectId);
    await refreshRegistryAndQuota(() => !refs.isMountedRef.current);
    return result.cleared;
  };

  const removeProject = async (targetProjectId: string): Promise<boolean> => {
    if (!targetProjectId) return false;
    refs.overviewExpandedByProjectRef.current.delete(targetProjectId);

    const isRemovingActive =
      refs.activeProjectIdRef.current === targetProjectId ||
      refs.projectIndexRef.current?.id === targetProjectId;

    if (isRemovingActive && refs.isEphemeralProjectRef?.current) {
      const removeSeq = ++refs.importSeqRef.current;
      const isStale = () => !refs.isMountedRef.current || refs.importSeqRef.current !== removeSeq;

      liveSync.stopActiveWatcher();
      resetToEmptyWorkspaceState();
      refs.onProjectCacheClearedRef.current?.(targetProjectId);
      if (isStale()) return false;

      const fallbackRegisteredId = refs.registeredProjectsRef.current.find(
        (entry) => entry.projectId !== targetProjectId,
      )?.projectId;
      if (fallbackRegisteredId) {
        await switchProject(fallbackRegisteredId);
      }
      return true;
    }

    if (!isRemovingActive) {
      const result = await removePersistedProject(targetProjectId, refs.storageOptionsRef.current);
      if (result.removed) {
        refs.onProjectCacheClearedRef.current?.(targetProjectId);
      }
      await refreshRegistryAndQuota(() => !refs.isMountedRef.current);
      return result.removed;
    }

    const removeSeq = ++refs.importSeqRef.current;
    const isStale = () => !refs.isMountedRef.current || refs.importSeqRef.current !== removeSeq;

    liveSync.stopActiveWatcher();
    resetToEmptyWorkspaceState();

    const result = await removePersistedProject(targetProjectId, refs.storageOptionsRef.current);
    if (result.removed) {
      refs.onProjectCacheClearedRef.current?.(targetProjectId);
    }
    if (isStale()) return false;

    await refreshRegistryAndQuota(isStale);
    if (isStale()) return false;

    if (result.nextActiveProjectId) {
      await switchProject(result.nextActiveProjectId);
    }

    return result.removed;
  };

  const reconnectHandle = async (
    options?: ReconnectHandleOptions,
  ): Promise<boolean> => {
    const record = refs.persistedHandleRecordRef.current;
    if (!record) return false;

    const startSeq = refs.importSeqRef.current;
    const isStale = () =>
      refs.importSeqRef.current !== startSeq ||
      refs.persistedHandleRecordRef.current !== record;

    const nextPermission = await requestHandlePermission(record.handle);
    if (isStale()) {
      options?.onSuperseded?.();
      return false;
    }
    setters.setHandlePermission(nextPermission);
    if (nextPermission !== 'granted') return false;

    const mounted = await mountRestoredHandle({
      record,
      baselineIndex: refs.projectIndexRef.current,
      isStale,
      wrapMissingIndexZipSyncWithSpinner: true,
      clearErrorProgressOnZipSuccess: true,
    });
    if (!mounted && isStale()) {
      options?.onSuperseded?.();
    }
    return mounted;
  };

  const clearProject = async (): Promise<void> => {
    const activeId = refs.activeProjectIdRef.current ?? refs.projectIndexRef.current?.id ?? null;
    if (activeId) {
      await removeProject(activeId);
      return;
    }
    refs.importSeqRef.current += 1;
    refs.overviewExpandedByProjectRef.current.clear();
    liveSync.stopActiveWatcher();
    resetToEmptyWorkspaceState();
    await clearPersistedProject(refs.storageOptionsRef.current);
    await refreshRegistryAndQuota(() => !refs.isMountedRef.current);
  };

  return {
    hydrateProject,
    reconnectHandle,
    switchProject,
    clearProjectCache,
    removeProject,
    clearProject,
  };
}

