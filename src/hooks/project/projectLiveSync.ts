import {
  ProjectFolderWatcher,
  detectStaleActiveResource,
  invalidateElectronicCacheByPaths,
  isHandlePermissionError,
  updatePersistedProjectUiState,
  type LiveFolderSource,
  type LiveFolderSyncEvent,
  type ProjectIndex,
  type ZipFileSignature,
} from '../../project';
import {
  normalizeGuardPath,
  resolveZipRestoreErrorMessage,
} from './projectWorkspaceHelpers';
import type {
  ProjectLiveSyncController,
  ProjectWorkspaceRuntimeContext,
} from './projectWorkspaceTypes';

/**
 * Pure TypeScript coordinator for native folder/ZIP watcher lifecycle,
 * live disk change cache invalidation, permission downgrade, and ZIP restore errors.
 */
export function createProjectLiveSyncController(
  ctx: ProjectWorkspaceRuntimeContext,
): ProjectLiveSyncController {
  const { refs, setters } = ctx;

  const stopActiveWatcher = (): void => {
    if (refs.watcherRef.current) {
      refs.watcherRef.current.stop();
      refs.watcherRef.current = null;
    }
    if (refs.isMountedRef.current) {
      setters.setSyncEngineMode('inactive');
    }
  };

  // Phase 2A / DW-05 guard: unconditionally stop a stale watcher instance even when
  // watcherRef.current has already been replaced by a newer import or clearProject().
  const stopStaleWatcher = (watcher: ProjectFolderWatcher): void => {
    watcher.stop();
    if (refs.watcherRef.current === watcher) {
      refs.watcherRef.current = null;
      if (refs.isMountedRef.current) {
        setters.setSyncEngineMode('inactive');
      }
    }
  };

  const handlePermissionDowngradeToPrompt = (): void => {
    stopActiveWatcher();
    refs.activeHandleSourceRef.current = null;
    if (refs.persistedHandleRecordRef.current) {
      setters.setHandlePermission('prompt');
    } else {
      setters.setHandlePermission('none');
    }
  };

  // Phase 2B ZIP restore guard: never leave UI stuck in 'granted' without a live source.
  const handleZipRestoreFailure = (err: unknown, handleName: string): void => {
    if (isHandlePermissionError(err)) {
      handlePermissionDowngradeToPrompt();
      return;
    }
    stopActiveWatcher();
    refs.activeHandleSourceRef.current = null;
    setters.setHandlePermission('denied');

    const errorMessage = resolveZipRestoreErrorMessage(
      err,
      handleName,
      refs.tRef.current,
    );

    setters.setImportProgress((prev) => ({
      ...prev,
      status: 'error',
      errorMessage,
    }));
  };

  const handleWatcherSyncEvent = (event: LiveFolderSyncEvent): void => {
    // Only update lastSyncedAt for full syncs or when an active-only probe detects real changes
    if (event.scope !== 'active-only' || event.hasChanges) {
      setters.setLastSyncedAt(event.syncedAt);
    }

    if (refs.activeHandleSourceRef.current?.kind === 'zip-file') {
      const currentZipSource = refs.activeHandleSourceRef.current;
      const nextCachedFile = event.zipFile ?? currentZipSource.cachedFile;
      const nextEntries =
        event.zipEntriesByPath ?? currentZipSource.zipEntriesByPath;
      if (
        nextCachedFile !== currentZipSource.cachedFile ||
        nextEntries !== currentZipSource.zipEntriesByPath
      ) {
        refs.activeHandleSourceRef.current = {
          kind: 'zip-file',
          handle: currentZipSource.handle,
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
      refs.memoryTextCacheRef.current.delete(path);
      changedPathsForCache.push(path);
    }
    for (const path of event.diff.removedPaths) {
      refs.memoryTextCacheRef.current.delete(path);
      changedPathsForCache.push(path);
    }
    const activeProjectId =
      refs.activeProjectIdRef.current ?? refs.projectIndexRef.current?.id;
    const scopedStorageOpts = activeProjectId
      ? { ...refs.storageOptionsRef.current, projectId: activeProjectId }
      : refs.storageOptionsRef.current;

    if (changedPathsForCache.length > 0) {
      refs.cacheMutationEpochRef.current += 1;
      const mutationEpoch = refs.cacheMutationEpochRef.current;
      for (const rawPath of changedPathsForCache) {
        const normalized = normalizeGuardPath(rawPath);
        if (!normalized) continue;
        refs.pathMutationEpochMapRef.current.set(normalized, mutationEpoch);
        refs.dirtyInvalidatedPathsRef.current.add(normalized);
      }
      refs.onProjectPathsInvalidatedRef.current?.(
        activeProjectId ?? null,
        changedPathsForCache,
      );
      void invalidateElectronicCacheByPaths(changedPathsForCache, scopedStorageOpts)
        .then((invalidated) => {
          if (invalidated.length > 0) {
            void ctx.refreshRegistryAndQuota(() => !refs.isMountedRef.current);
          }
        })
        .catch(() => {});
    }

    // Full syncs refresh the project tree index; active-only probes preserve the sidebar tree
    // until the user explicitly triggers a manual full sync.
    if (event.scope !== 'active-only') {
      setters.setProjectIndex(event.nextIndex);
      void updatePersistedProjectUiState(
        { index: event.nextIndex },
        scopedStorageOpts,
      ).catch(() => {});
    }

    // Non-disruptive stale-resource notification prioritized by active view
    const stale = detectStaleActiveResource(event.diff, refs.watchContextRef.current);
    if (stale) {
      setters.setStaleActiveResource(stale);
    }
  };

  const startLiveWatcher = async (
    source: LiveFolderSource,
    projectName: string,
    baselineIndex: ProjectIndex | null,
    zipSignature?: ZipFileSignature | null,
  ): Promise<ProjectFolderWatcher> => {
    stopActiveWatcher();
    const injected = refs.watcherOptionsRef.current;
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
        const watchCtx = refs.watchContextRef.current;
        const paths: string[] = [];
        if (watchCtx.structureFilePath) {
          paths.push(watchCtx.structureFilePath);
        }
        if (watchCtx.electronicSourcePaths) {
          for (const p of watchCtx.electronicSourcePaths) {
            if (p) paths.push(p);
          }
        }
        return paths;
      },
      onSync: (event) => {
        if (refs.watcherRef.current !== watcher) return;
        handleWatcherSyncEvent(event);
      },
      onEngineModeChange: (mode) => {
        if (refs.watcherRef.current !== watcher) return;
        setters.setSyncEngineMode(mode);
      },
      onScanProgress: (progress) => {
        if (refs.watcherRef.current !== watcher) return;
        setters.setSyncProgress(progress);
      },
      onPermissionLost: () => {
        if (refs.watcherRef.current !== watcher) return;
        handlePermissionDowngradeToPrompt();
      },
    });
    refs.watcherRef.current = watcher;
    const mode = await watcher.start();
    if (!refs.isMountedRef.current || refs.watcherRef.current !== watcher) {
      stopStaleWatcher(watcher);
    } else {
      setters.setSyncEngineMode(mode);
    }
    return watcher;
  };

  const syncNow = async (): Promise<LiveFolderSyncEvent | null> => {
    const watcher = refs.watcherRef.current;
    if (!watcher) return null;
    setters.setIsSyncing(true);
    setters.setSyncProgress(null);
    try {
      return await watcher.syncNow({ trigger: 'manual' });
    } finally {
      setters.setIsSyncing(false);
      setters.setSyncProgress(null);
    }
  };

  return {
    stopActiveWatcher,
    stopStaleWatcher,
    handlePermissionDowngradeToPrompt,
    handleZipRestoreFailure,
    startLiveWatcher,
    syncNow,
  };
}
