import {
  extractFermiFromOutcarText,
  extractNonCollinearFromOutcarText,
} from '../../analysis/electronic';
import { invalidateElectronicCacheByPaths } from '../../project';
import { planElectronicFolderBatch } from './electronicFolderBatch';
import {
  classifyStandaloneFileRole,
  collectBundleSourcePaths,
  createEmptyStash,
  filterRemainingUncachedFiles,
  parseStructureTextSafe,
  readBrowserFileTailText,
  stripBom,
} from './electronicLoadHelpers';
import {
  applyElectronicChannelColorOverride,
  applyLockedColorOverrides,
  applyProjectionPresetToChannels,
  buildChannelId,
  buildChannelLabel,
  clampActiveGapPairIndex,
  clearPersistedElectronicPlotPrefs,
  computeNextGapMarkerPlotSettings,
  resolveElectronicPrefsStorage,
  sanitizeElectronicPlotSettingsPatch,
  savePersistedElectronicPlotPrefs,
  snapshotEffectiveProjectionColors,
  writeMemorizedGapPairIndex,
} from './electronicPlotPrefs';
import {
  addElectronicTabToGroup as addElectronicTabToGroupState,
  buildStandaloneElectronicCacheKey,
  cloneUnfoldingConfig,
  closeElectronicTab as closeElectronicTabState,
  createElectronicTabGroup as createElectronicTabGroupState,
  createEmptyElectronicTabsState,
  formatElectronicLeafTitle,
  getActiveElectronicTab,
  openFolderBatchElectronicTabs,
  openStandaloneElectronicTab,
  recolorElectronicTabGroup as recolorElectronicTabGroupState,
  removeElectronicTabFromGroup as removeElectronicTabFromGroupState,
  renameElectronicTabGroup as renameElectronicTabGroupState,
  reorderElectronicTabs as reorderElectronicTabsState,
  resolveStandaloneDropAction,
  switchElectronicTab as switchElectronicTabState,
  toggleElectronicTabGroupCollapsed as toggleElectronicTabGroupCollapsedState,
  ungroupElectronicTabGroup as ungroupElectronicTabGroupState,
  updateElectronicTab,
} from './electronicTabs';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  EMPTY_RAW_FERMI_INPUTS,
  IDLE_PROGRESS,
  MAX_ELECTRONIC_TABS,
  OUTCAR_TAIL_BYTES,
  STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
  type ElectronicGroupLoaderController,
  type ElectronicPlotSettings,
  type ElectronicRawStash,
  type ElectronicSessionActionsController,
  type ElectronicSessionMeta,
  type ElectronicTabsState,
  type ElectronicUnfoldingActionsController,
  type ElectronicWorkspaceRuntimeContext,
} from './electronicWorkspaceTypes';

function normalizePathForMatch(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '').trim();
}

function doesAnyPathMatchChanged(
  candidatePaths: readonly (string | null | undefined)[],
  normalizedChanged: readonly string[],
  changedSet: ReadonlySet<string>,
): boolean {
  for (const raw of candidatePaths) {
    if (!raw) continue;
    const src = normalizePathForMatch(raw);
    if (!src) continue;
    if (changedSet.has(src)) return true;
    for (const changed of normalizedChanged) {
      if (src.startsWith(`${changed}/`) || changed.startsWith(`${src}/`)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Pure TypeScript controller factory for multi-tab switching/closing, per-tab Fermi
 * overrides, RAM LRU hot cache invalidation, Q1/Q3 standalone file routing, projection
 * channel mutations, and StrictMode-safe plot settings.
 */
export function createElectronicSessionActionsController(
  ctx: ElectronicWorkspaceRuntimeContext,
  groupLoader: ElectronicGroupLoaderController,
  unfoldingActions?: ElectronicUnfoldingActionsController,
): ElectronicSessionActionsController {
  const { refs, setters } = ctx;

  const commitTabsState = (next: ElectronicTabsState): void => {
    refs.tabsStateRef.current = next;
    setters.setTabsState(next);
  };

  const clearDisplayToIdle = (): void => {
    refs.stashRef.current = createEmptyStash();
    refs.loadedGroupIdRef.current = null;
    refs.activeLoadedTabIdRef.current = null;
    refs.previousCommittedTabIdRef.current = null;
    refs.activeProjectTargetRef.current = null;
    refs.committedSessionSnapshotRef.current = null;
    refs.committedUnfoldingSnapshotRef.current = null;
    refs.bandDataRef.current = null;
    refs.projectedBandRef.current = null;
    refs.dosDataRef.current = null;
    refs.unfoldedBandRef.current = null;
    refs.unfoldingStatusRef.current = 'idle';
    refs.unfoldingErrorRef.current = null;
    refs.unfoldingConfigRef.current = null;
    refs.unfoldingDiagnosticsRef.current = null;
    refs.rawFermiInputsRef.current = EMPTY_RAW_FERMI_INPUTS;
    refs.structureFormulaRef.current = null;
    refs.channelsStateRef.current = [];
    refs.colorOverridesRef.current = EMPTY_ELECTRONIC_COLOR_OVERRIDES;
    refs.loadedFilesRef.current = [];
    refs.statusRef.current = 'idle';

    setters.setStatus('idle');
    setters.setSourceMode('none');
    setters.setGroupId(null);
    setters.setGroupName(null);
    setters.setStructureFormula(null);
    setters.setActiveGroup(null);
    setters.setActiveBundle(null);
    setters.setLoadedFromBinaryCache(false);
    setters.setNeedsHandleReconnect(false);
    setters.setLoadedFiles([]);
    setters.setUncachedFiles([]);
    setters.setProgress(IDLE_PROGRESS);
    setters.setErrorMessage(null);
    setters.setWarningMessages([]);
    setters.setBandData(null);
    setters.setProjectedBand(null);
    setters.setDosData(null);
    setters.setUnfoldedBand(null);
    setters.setUnfoldingStatus('idle');
    setters.setUnfoldingError(null);
    setters.setUnfoldingConfig(null);
    setters.setUnfoldingDiagnostics(null);
    setters.setFermiMode('auto');
    setters.setManualEFermi(null);
    setters.setRawFermiInputs(EMPTY_RAW_FERMI_INPUTS);
    setters.setChannelsState([]);
    setters.setColorOverrides(EMPTY_ELECTRONIC_COLOR_OVERRIDES);
  };

  const cleanupStandaloneIdbEntry = (cacheKey: string | null): void => {
    if (!cacheKey) return;
    void invalidateElectronicCacheByPaths([cacheKey], {
      ...refs.electronicCacheOptionsRef.current,
      projectId: STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
    }).catch(() => {});
  };

  const setFermiMode: ElectronicSessionActionsController['setFermiMode'] = (mode) => {
    setters.setFermiMode(mode);
    const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
    if (!activeTab || activeTab.fermiOverride.mode === mode) return;
    commitTabsState(
      updateElectronicTab(refs.tabsStateRef.current, activeTab.id, {
        fermiOverride: {
          ...activeTab.fermiOverride,
          mode,
        },
      }),
    );
  };

  const setManualEFermi: ElectronicSessionActionsController['setManualEFermi'] = (value) => {
    setters.setManualEFermi(value);
    const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
    if (!activeTab || activeTab.fermiOverride.manualEFermi === value) return;
    commitTabsState(
      updateElectronicTab(refs.tabsStateRef.current, activeTab.id, {
        fermiOverride: {
          ...activeTab.fermiOverride,
          manualEFermi: value,
        },
      }),
    );
  };

  const switchElectronicTab: ElectronicSessionActionsController['switchElectronicTab'] =
    async (tabId) => {
      const current = refs.tabsStateRef.current;
      const targetTab = current.tabs.find((t) => t.id === tabId);
      if (!targetTab) return false;

      if (
        current.activeTabId === tabId &&
        refs.activeLoadedTabIdRef.current === tabId &&
        refs.statusRef.current === 'ready'
      ) {
        return true;
      }

      unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
      groupLoader.syncActiveHotEntryMetadata();
      const nextState = switchElectronicTabState(current, tabId);
      if (nextState !== current) {
        commitTabsState(nextState);
      }

      return await groupLoader.hydrateTabById(tabId);
    };

  const closeElectronicTab: ElectronicSessionActionsController['closeElectronicTab'] = (
    tabId,
  ) => {
    const current = refs.tabsStateRef.current;
    const target = current.tabs.find((t) => t.id === tabId);
    if (!target) return;

    if (current.activeTabId === tabId) {
      unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
    }
    refs.hotCacheRef.current.delete(tabId);
    refs.pendingFolderSourcesRef.current.delete(tabId);
    if (target.sourceMode === 'standalone') {
      if (target.cacheKey) {
        cleanupStandaloneIdbEntry(target.cacheKey);
      }
      if (target.unfoldingConfig?.unfoldedCacheKey) {
        cleanupStandaloneIdbEntry(target.unfoldingConfig.unfoldedCacheKey);
      }
    }

    const result = closeElectronicTabState(current, tabId);
    commitTabsState(result.state);

    if (result.state.tabs.length === 0 || result.state.activeTabId === null) {
      unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
      refs.requestSeqRef.current += 1;
      refs.abortControllerRef.current?.abort();
      refs.abortControllerRef.current = null;
      clearDisplayToIdle();
      return;
    }

    if (result.activeTabChanged) {
      void groupLoader.hydrateTabById(result.state.activeTabId);
    }
  };

  const reorderElectronicTabs: ElectronicSessionActionsController['reorderElectronicTabs'] = (
    draggedTabId,
    targetIndex,
    targetGroupId,
  ) => {
    const current = refs.tabsStateRef.current;
    const next = reorderElectronicTabsState(current, draggedTabId, targetIndex, targetGroupId);
    if (next !== current) {
      commitTabsState(next);
    }
  };

  const createElectronicTabGroup: ElectronicSessionActionsController['createElectronicTabGroup'] =
    (tabId, title, colorToken) => {
      const result = createElectronicTabGroupState(refs.tabsStateRef.current, tabId, {
        title,
        colorToken,
      });
      if (!result.group) return null;
      commitTabsState(result.state);
      return result.group;
    };

  const addElectronicTabToGroup: ElectronicSessionActionsController['addElectronicTabToGroup'] = (
    tabId,
    groupId,
  ) => {
    const current = refs.tabsStateRef.current;
    const next = addElectronicTabToGroupState(current, tabId, groupId);
    if (next !== current) {
      commitTabsState(next);
    }
  };

  const removeElectronicTabFromGroup: ElectronicSessionActionsController['removeElectronicTabFromGroup'] =
    (tabId) => {
      const current = refs.tabsStateRef.current;
      const next = removeElectronicTabFromGroupState(current, tabId);
      if (next !== current) {
        commitTabsState(next);
      }
    };

  const toggleElectronicTabGroupCollapsed: ElectronicSessionActionsController['toggleElectronicTabGroupCollapsed'] =
    (groupId) => {
      const current = refs.tabsStateRef.current;
      const next = toggleElectronicTabGroupCollapsedState(current, groupId);
      if (next !== current) {
        commitTabsState(next);
      }
    };

  const renameElectronicTabGroup: ElectronicSessionActionsController['renameElectronicTabGroup'] =
    (groupId, nextTitle) => {
      const current = refs.tabsStateRef.current;
      const next = renameElectronicTabGroupState(current, groupId, nextTitle);
      if (next !== current) {
        commitTabsState(next);
      }
    };

  const recolorElectronicTabGroup: ElectronicSessionActionsController['recolorElectronicTabGroup'] =
    (groupId, colorToken) => {
      const current = refs.tabsStateRef.current;
      const next = recolorElectronicTabGroupState(current, groupId, colorToken);
      if (next !== current) {
        commitTabsState(next);
      }
    };

  const ungroupElectronicTabGroup: ElectronicSessionActionsController['ungroupElectronicTabGroup'] =
    (groupId) => {
      const current = refs.tabsStateRef.current;
      const next = ungroupElectronicTabGroupState(current, groupId);
      if (next !== current) {
        commitTabsState(next);
      }
    };

  const ensureActiveTabHydrated: ElectronicSessionActionsController['ensureActiveTabHydrated'] =
    async () => {
      const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
      if (!activeTab) return false;
      if (
        refs.activeLoadedTabIdRef.current === activeTab.id &&
        (refs.statusRef.current === 'ready' || refs.statusRef.current === 'loading')
      ) {
        return true;
      }
      return await groupLoader.hydrateTabById(activeTab.id);
    };

  const captureTabsState: ElectronicSessionActionsController['captureTabsState'] = () => {
    groupLoader.syncActiveHotEntryMetadata();
    return refs.tabsStateRef.current;
  };

  const restoreTabsState: ElectronicSessionActionsController['restoreTabsState'] = (
    nextState,
    options,
  ) => {
    unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
    refs.requestSeqRef.current += 1;
    refs.abortControllerRef.current?.abort();
    refs.abortControllerRef.current = null;

    commitTabsState(nextState);

    const activeTab = getActiveElectronicTab(nextState);
    if (!activeTab) {
      clearDisplayToIdle();
      return;
    }

    const hotEntry = refs.hotCacheRef.current.get(activeTab.id);
    const hasDirtyInvalidated =
      activeTab.sourceMode === 'project' &&
      activeTab.sourcePaths.length > 0 &&
      (refs.electronicCacheGuardRef.current?.hasDirtyInvalidatedPath(activeTab.sourcePaths) ??
        false);
    if (hasDirtyInvalidated) {
      refs.hotCacheRef.current.delete(activeTab.id);
    }

    if (hotEntry && !hasDirtyInvalidated) {
      groupLoader.hydrateHotCacheEntry(activeTab, hotEntry);
      return;
    }

    // Active tab is cold: clear previous project's heavy payload immediately
    clearDisplayToIdle();
    const restoredConfig = cloneUnfoldingConfig(activeTab.unfoldingConfig);
    refs.activeProjectTargetRef.current = activeTab.projectTarget;
    refs.unfoldingConfigRef.current = restoredConfig;
    refs.loadedFilesRef.current = activeTab.loadedFiles;
    setters.setSourceMode(activeTab.sourceMode);
    setters.setGroupId(activeTab.groupId);
    setters.setGroupName(activeTab.fullPath);
    setters.setStructureFormula(activeTab.structureFormula);
    setters.setActiveGroup(activeTab.activeGroup);
    setters.setActiveBundle(activeTab.activeBundle);
    setters.setUnfoldingConfig(restoredConfig);
    setters.setFermiMode(activeTab.fermiOverride.mode);
    setters.setManualEFermi(activeTab.fermiOverride.manualEFermi);
    setters.setLoadedFiles(activeTab.loadedFiles);
    setters.setUncachedFiles(activeTab.uncachedFiles);
    setters.setWarningMessages(activeTab.warningMessages);

    if (options?.autoHydrateActive) {
      void groupLoader.hydrateTabById(activeTab.id);
    }
  };

  const invalidateHotCacheByPaths: ElectronicSessionActionsController['invalidateHotCacheByPaths'] =
    (projectId, changedPaths) => {
      const normalizedChanged = Array.from(
        new Set(
          changedPaths
            .map((p) => normalizePathForMatch(p))
            .filter((p) => p.length > 0),
        ),
      );
      const changedSet = new Set(normalizedChanged);
      const invalidatedSet = new Set<string>(
        refs.hotCacheRef.current.invalidateByPaths(projectId, changedPaths),
      );

      if (normalizedChanged.length > 0) {
        // Also evict any hot cache entry whose tab unfoldingConfig.wavecarPath matches changedPaths
        for (const tab of refs.tabsStateRef.current.tabs) {
          if (projectId !== null && tab.projectId !== projectId) continue;
          const wavecarPath = tab.unfoldingConfig?.wavecarPath ?? null;
          if (
            wavecarPath &&
            doesAnyPathMatchChanged([wavecarPath], normalizedChanged, changedSet)
          ) {
            if (refs.hotCacheRef.current.delete(tab.id)) {
              invalidatedSet.add(tab.id);
            }
          }
        }

        const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
        const activeMatchesProject =
          projectId === null ||
          activeTab?.projectId === projectId ||
          (refs.sourceModeRef.current === 'project' &&
            refs.projectIndexRef.current?.id === projectId);

        if (activeMatchesProject) {
          const activeCandidates: (string | null | undefined)[] = [
            ...(activeTab?.sourcePaths ?? []),
            activeTab?.unfoldingConfig?.wavecarPath,
            refs.unfoldingConfigRef.current?.wavecarPath,
            refs.activeBundleRef.current?.wavecar?.entry.relativePath,
          ];
          const activeAffected =
            (activeTab !== null && invalidatedSet.has(activeTab.id)) ||
            doesAnyPathMatchChanged(activeCandidates, normalizedChanged, changedSet);

          if (activeAffected) {
            unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
            refs.unfoldedBandRef.current = null;
            refs.unfoldingStatusRef.current = 'idle';
            refs.unfoldingErrorRef.current = null;
            refs.unfoldingDiagnosticsRef.current = null;
            refs.committedUnfoldingSnapshotRef.current = null;
            setters.setUnfoldedBand(null);
            setters.setUnfoldingStatus('idle');
            setters.setUnfoldingError(null);
            setters.setUnfoldingDiagnostics(null);

            const prevConfig = refs.unfoldingConfigRef.current;
            if (prevConfig && prevConfig.unfoldedCacheKey !== null) {
              const clearedKeyConfig = cloneUnfoldingConfig({
                ...prevConfig,
                unfoldedCacheKey: null,
              });
              refs.unfoldingConfigRef.current = clearedKeyConfig;
              setters.setUnfoldingConfig(clearedKeyConfig);
              if (activeTab) {
                commitTabsState(
                  updateElectronicTab(refs.tabsStateRef.current, activeTab.id, {
                    unfoldingConfig: clearedKeyConfig,
                  }),
                );
              }
            }
          }
        }
      }

      return Array.from(invalidatedSet);
    };

  const evictHotCacheForProject: ElectronicSessionActionsController['evictHotCacheForProject'] =
    (projectId) => {
      const evictedIds = refs.hotCacheRef.current.evictByProject(projectId);
      const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
      const activeBelongsToProject =
        activeTab?.projectId === projectId ||
        (refs.sourceModeRef.current === 'project' &&
          refs.projectIndexRef.current?.id === projectId);

      if (activeBelongsToProject) {
        unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
        refs.unfoldedBandRef.current = null;
        refs.unfoldingStatusRef.current = 'idle';
        refs.unfoldingErrorRef.current = null;
        refs.unfoldingDiagnosticsRef.current = null;
        refs.committedUnfoldingSnapshotRef.current = null;
        setters.setUnfoldedBand(null);
        setters.setUnfoldingStatus('idle');
        setters.setUnfoldingError(null);
        setters.setUnfoldingDiagnostics(null);
      }

      return evictedIds;
    };

  const loadStandaloneElectronicFiles: ElectronicSessionActionsController['loadStandaloneElectronicFiles'] =
    async (filesInput, opts) => {
      const files = Array.from(filesInput);
      if (files.length === 0) return false;

      // Pure WAVECAR drop / pick: attach RAM-only File without triggering primary text re-parse
      const allWavecar = files.every((f) => classifyStandaloneFileRole(f.name) === 'wavecar');
      if (allWavecar && !opts?.forceNewTab && !opts?.replace && unfoldingActions) {
        unfoldingActions.attachStandaloneWavecar(files[files.length - 1]!);
        return true;
      }

      const currentTabsState = refs.tabsStateRef.current;
      const activeTab = getActiveElectronicTab(currentTabsState);
      const routingAction = resolveStandaloneDropAction(activeTab, files, opts);

      if (
        routingAction === 'create-new' &&
        currentTabsState.tabs.length >= MAX_ELECTRONIC_TABS
      ) {
        refs.onInfoNoticeRef.current?.(
          refs.tRef.current('electronic.tabLimitReachedNotice', {
            max: MAX_ELECTRONIC_TABS,
          }),
        );
        return false;
      }

      if (allWavecar && unfoldingActions) {
        if (routingAction === 'create-new') {
          groupLoader.syncActiveHotEntryMetadata();
          const lastFile = files[files.length - 1]!;
          const opened = openStandaloneElectronicTab(currentTabsState, {
            fullPath: lastFile.name,
            title: formatElectronicLeafTitle(lastFile.name),
          });
          if (!opened.ok) {
            refs.onInfoNoticeRef.current?.(
              refs.tRef.current('electronic.tabLimitReachedNotice', {
                max: MAX_ELECTRONIC_TABS,
              }),
            );
            return false;
          }
          unfoldingActions.abortInFlightUnfolding({ restoreCommitted: false });
          commitTabsState(opened.state);
          clearDisplayToIdle();
          refs.activeLoadedTabIdRef.current = opened.tab.id;
          refs.previousCommittedTabIdRef.current = opened.tab.id;
          refs.sourceModeRef.current = 'standalone';
          refs.statusRef.current = 'ready';
          setters.setSourceMode('standalone');
          setters.setStatus('ready');
          setters.setGroupName(lastFile.name);
          unfoldingActions.attachStandaloneWavecar(lastFile);
          return true;
        }
        unfoldingActions.attachStandaloneWavecar(files[files.length - 1]!);
        return true;
      }

      const nextStandaloneName =
        files.length === 1
          ? (files[0]?.name ?? refs.tRef.current('runtime.electronicStandaloneGroupName'))
          : refs.tRef.current('runtime.electronicStandaloneGroupName');

      let targetTabId: string;
      let createdFreshTab = false;
      let shouldResetStash = false;
      let nextSessionMeta: ElectronicSessionMeta;
      let cacheKeyForWrite: string | null = null;
      let cacheProjectId: string | null = STANDALONE_ELECTRONIC_CACHE_PROJECT_ID;
      let cacheSourcePaths: readonly string[] = [];

      if (routingAction === 'create-new') {
        groupLoader.syncActiveHotEntryMetadata();
        const opened = openStandaloneElectronicTab(currentTabsState, {
          fullPath: nextStandaloneName,
          title: formatElectronicLeafTitle(nextStandaloneName),
        });
        if (!opened.ok) {
          refs.onInfoNoticeRef.current?.(
            refs.tRef.current('electronic.tabLimitReachedNotice', {
              max: MAX_ELECTRONIC_TABS,
            }),
          );
          return false;
        }
        createdFreshTab = true;
        shouldResetStash = true;
        targetTabId = opened.tab.id;
        cacheKeyForWrite = opened.tab.cacheKey;
        cacheSourcePaths = cacheKeyForWrite ? [cacheKeyForWrite] : [];
        commitTabsState(opened.state);
        setters.setFermiMode('auto');
        setters.setManualEFermi(null);

        nextSessionMeta = {
          tabId: targetTabId,
          projectId: null,
          sourceMode: 'standalone',
          groupId: null,
          groupName: nextStandaloneName,
          activeGroup: null,
          activeBundle: null,
          activeProjectTarget: null,
          cacheKey: cacheKeyForWrite,
          sourcePaths: cacheSourcePaths,
        };
      } else if (routingAction === 'replace-active' && activeTab) {
        shouldResetStash = true;
        targetTabId = activeTab.id;
        cacheKeyForWrite = buildStandaloneElectronicCacheKey(targetTabId);
        cacheSourcePaths = [cacheKeyForWrite];
        refs.activeProjectTargetRef.current = null;
        refs.hotCacheRef.current.delete(targetTabId);
        commitTabsState(
          updateElectronicTab(currentTabsState, targetTabId, {
            sourceMode: 'standalone',
            projectId: null,
            groupId: null,
            projectTarget: null,
            title: formatElectronicLeafTitle(nextStandaloneName),
            fullPath: nextStandaloneName,
            cacheKey: cacheKeyForWrite,
            sourcePaths: cacheSourcePaths,
            activeGroup: null,
            activeBundle: null,
            groupOverride: null,
            loadedFromBinaryCache: false,
            status: 'loading',
            errorMessage: null,
          }),
        );
        setters.setActiveGroup(null);
        setters.setActiveBundle(null);
        setters.setGroupId(null);
        setters.setLoadedFromBinaryCache(false);

        nextSessionMeta = {
          tabId: targetTabId,
          projectId: null,
          sourceMode: 'standalone',
          groupId: null,
          groupName: nextStandaloneName,
          activeGroup: null,
          activeBundle: null,
          activeProjectTarget: null,
          cacheKey: cacheKeyForWrite,
          sourcePaths: cacheSourcePaths,
        };
      } else {
        // Merge / supplement into currently active tab (standalone OR project missing files / error)
        const mergeTab = activeTab!;
        targetTabId = mergeTab.id;
        const isStandaloneTarget = mergeTab.sourceMode === 'standalone';
        cacheKeyForWrite = isStandaloneTarget
          ? (mergeTab.cacheKey ?? buildStandaloneElectronicCacheKey(targetTabId))
          : null;
        cacheProjectId = isStandaloneTarget
          ? STANDALONE_ELECTRONIC_CACHE_PROJECT_ID
          : (mergeTab.projectId ?? refs.projectIndexRef.current?.id ?? null);
        cacheSourcePaths = isStandaloneTarget && cacheKeyForWrite ? [cacheKeyForWrite] : [];

        nextSessionMeta = {
          tabId: targetTabId,
          projectId: mergeTab.projectId,
          sourceMode: mergeTab.sourceMode,
          groupId: mergeTab.groupId,
          groupName: mergeTab.fullPath,
          activeGroup: mergeTab.activeGroup,
          activeBundle: mergeTab.activeBundle,
          activeProjectTarget: mergeTab.projectTarget,
          cacheKey: cacheKeyForWrite ?? mergeTab.cacheKey,
          sourcePaths: isStandaloneTarget ? cacheSourcePaths : mergeTab.sourcePaths,
          groupOverride: mergeTab.groupOverride,
        };
      }

      if (shouldResetStash) {
        unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
      }
      refs.abortControllerRef.current?.abort();
      const controller = new AbortController();
      refs.abortControllerRef.current = controller;
      const reqSeq = ++refs.requestSeqRef.current;

      const existingHotStash = !shouldResetStash
        ? refs.hotCacheRef.current.peek(targetTabId)?.stash
        : undefined;
      const baseStash: ElectronicRawStash = shouldResetStash
        ? createEmptyStash()
        : { ...(existingHotStash ?? refs.stashRef.current) };

      refs.statusRef.current = 'loading';
      setters.setStatus('loading');
      if (shouldResetStash || refs.sourceModeRef.current === 'none') {
        setters.setSourceMode('standalone');
        setters.setGroupId(null);
        setters.setGroupName(nextStandaloneName);
        setters.setActiveGroup(null);
        setters.setActiveBundle(null);
      }
      setters.setErrorMessage(null);
      setters.setProgress({
        active: true,
        phase: 'reading',
        fileName: files[0]?.name ?? null,
        bytesRead: 0,
        totalBytes: null,
        percent: null,
      });

      const warnings: string[] = [];
      let matchedCount = 0;

      for (const file of files) {
        if (reqSeq !== refs.requestSeqRef.current || controller.signal.aborted) {
          return false;
        }

        const role = classifyStandaloneFileRole(file.name);
        if (!role) {
          warnings.push(
            refs.tRef.current('runtime.electronicSkippedFile', { name: file.name }),
          );
          continue;
        }
        matchedCount += 1;

        if (role === 'wavecar') {
          baseStash.wavecarFile = file;
          baseStash.wavecarMeta = {
            role: 'wavecar',
            name: file.name,
            path: file.name,
            size: file.size,
            sizeKnown: true,
            status: 'loaded',
          };
          continue;
        }

        if (role === 'procar') {
          baseStash.procarFile = file;
          baseStash.procarProjectSource = null;
          baseStash.procarProjected = null;
          baseStash.procarBandStructure = null;
          baseStash.procarContextKey = null;
          baseStash.procarMeta = {
            role: 'procar',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
          continue;
        }

        if (role === 'doscar') {
          baseStash.doscarFile = file;
          baseStash.doscarProjectSource = null;
          baseStash.doscarData = null;
          baseStash.doscarContextKey = null;
          baseStash.doscarIsSibling = false;
          baseStash.doscarMeta = {
            role: 'doscar',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
          continue;
        }

        if (role === 'outcar') {
          const tail = await readBrowserFileTailText(file, OUTCAR_TAIL_BYTES);
          if (reqSeq !== refs.requestSeqRef.current || controller.signal.aborted) {
            return false;
          }
          const detectedNonCollinear = extractNonCollinearFromOutcarText(tail);
          if (detectedNonCollinear === true) {
            baseStash.outcarIsNonCollinear = true;
          } else if (
            detectedNonCollinear === false &&
            baseStash.outcarIsNonCollinear === null
          ) {
            baseStash.outcarIsNonCollinear = false;
          }
          const ef = extractFermiFromOutcarText(tail);
          if (ef !== null) {
            baseStash.outcarFermi = ef;
            baseStash.outcarIsSibling = false;
            baseStash.outcarMeta = {
              role: 'outcar',
              name: file.name,
              path: file.name,
              size: file.size,
              status: 'loaded',
            };
          } else {
            warnings.push(
              refs.tRef.current('runtime.electronicNoFermiInOutcar', { name: file.name }),
            );
          }
          continue;
        }

        const text = stripBom(await file.text());
        if (reqSeq !== refs.requestSeqRef.current || controller.signal.aborted) {
          return false;
        }

        if (role === 'structure') {
          const parsedStruct = parseStructureTextSafe(text, file.name);
          if (parsedStruct) {
            baseStash.structure = parsedStruct;
            baseStash.structureMeta = {
              role: 'structure',
              name: file.name,
              path: file.name,
              size: file.size,
              status: 'loaded',
            };
          } else {
            warnings.push(
              refs.tRef.current('runtime.electronicParseStructureFailed', {
                name: file.name,
              }),
            );
          }
        } else if (role === 'kpoints') {
          baseStash.kpointsText = text;
          baseStash.kpointsMeta = {
            role: 'kpoints',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
        } else if (role === 'eigenval') {
          baseStash.eigenvalText = text;
          baseStash.eigenvalMeta = {
            role: 'eigenval',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
        }
      }

      if (matchedCount === 0) {
        setters.setProgress(IDLE_PROGRESS);
        if (createdFreshTab) {
          // Roll back the empty tab we created so unrecognized files don't leave a ghost tab
          const rolled = closeElectronicTabState(refs.tabsStateRef.current, targetTabId);
          commitTabsState(rolled.state);
          const restoredActive = getActiveElectronicTab(rolled.state);
          const hot = restoredActive ? refs.hotCacheRef.current.get(restoredActive.id) : null;
          if (restoredActive && hot) {
            groupLoader.hydrateHotCacheEntry(restoredActive, hot);
          } else if (!groupLoader.restoreCommittedSessionSnapshot()) {
            refs.statusRef.current = 'error';
            setters.setStatus('error');
          }
        } else if (!groupLoader.restoreCommittedSessionSnapshot()) {
          refs.statusRef.current = 'error';
          setters.setStatus('error');
        }
        setters.setErrorMessage(
          warnings[0] ?? refs.tRef.current('runtime.electronicNoRecognizedFiles'),
        );
        return false;
      }

      refs.stashRef.current = baseStash;

      const remainingUncached = filterRemainingUncachedFiles(
        refs.uncachedFilesRef.current,
        baseStash,
      );

      return await groupLoader.rebuildFromStash(
        reqSeq,
        controller.signal,
        shouldResetStash ? [] : remainingUncached,
        warnings,
        cacheKeyForWrite,
        {
          isSameGroup: !shouldResetStash,
          nextGroupId: shouldResetStash ? null : refs.loadedGroupIdRef.current,
          targetTabId,
          cacheProjectId,
          cacheSourcePaths,
          sessionMeta: nextSessionMeta,
        },
      );
    };

  const loadElectronicFolder: ElectronicSessionActionsController['loadElectronicFolder'] =
    async (input) => {
      const plan = await planElectronicFolderBatch(input);

      if (plan.status === 'vasprun-only') {
        const message = refs.tRef.current('electronic.folderBatchVasprunOnlyNotice');
        refs.onInfoNoticeRef.current?.(message);
        if (refs.tabsStateRef.current.tabs.length === 0) {
          setters.setErrorMessage(message);
        }
        return false;
      }

      if (plan.status === 'empty') {
        const message = refs.tRef.current('electronic.folderBatchEmptyNotice');
        refs.onInfoNoticeRef.current?.(message);
        if (refs.tabsStateRef.current.tabs.length === 0) {
          setters.setErrorMessage(message);
        }
        return false;
      }

      groupLoader.syncActiveHotEntryMetadata();

      const currentTabsState = refs.tabsStateRef.current;
      const opened = openFolderBatchElectronicTabs(
        currentTabsState,
        plan.items.map((item) => ({
          fullPath: item.bundle.groupName,
          title: formatElectronicLeafTitle(item.bundle.groupName),
          sourcePaths: collectBundleSourcePaths(item.bundle),
          activeGroup: item.group,
          activeBundle: item.bundle,
        })),
      );

      if (!opened.ok) {
        refs.onInfoNoticeRef.current?.(
          refs.tRef.current('electronic.tabLimitReachedNotice', {
            max: MAX_ELECTRONIC_TABS,
          }),
        );
        return false;
      }

      for (let i = 0; i < opened.createdTabs.length; i++) {
        const createdTab = opened.createdTabs[i]!;
        const plannedItem = plan.items[i]!;
        refs.pendingFolderSourcesRef.current.set(createdTab.id, plannedItem.tabSource);
      }

      commitTabsState(opened.state);
      setters.setFermiMode('auto');
      setters.setManualEFermi(null);

      if (opened.truncatedCount > 0) {
        refs.onInfoNoticeRef.current?.(
          refs.tRef.current('electronic.folderBatchTruncatedNotice', {
            opened: opened.createdTabs.length,
            total: plan.items.length,
            max: MAX_ELECTRONIC_TABS,
          }),
        );
      }

      // Eagerly parse ONLY the 1st created tab; all remaining tabs stay cold until switched to.
      const firstTab = opened.createdTabs[0]!;
      const firstSource = plan.items[0]!.tabSource;
      return await groupLoader.hydratePendingFolderTab(firstTab.id, firstSource);
    };

  const clearElectronicWorkspace: ElectronicSessionActionsController['clearElectronicWorkspace'] =
    () => {
      unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
      refs.requestSeqRef.current += 1;
      refs.abortControllerRef.current?.abort();
      refs.abortControllerRef.current = null;

      // Clean up RAM hot cache entries and retained folder-batch file references
      refs.pendingFolderSourcesRef.current.clear();
      for (const tab of refs.tabsStateRef.current.tabs) {
        refs.hotCacheRef.current.delete(tab.id);
        if (tab.sourceMode === 'standalone') {
          if (tab.cacheKey) {
            cleanupStandaloneIdbEntry(tab.cacheKey);
          }
          if (tab.unfoldingConfig?.unfoldedCacheKey) {
            cleanupStandaloneIdbEntry(tab.unfoldingConfig.unfoldedCacheKey);
          }
        }
      }
      commitTabsState(createEmptyElectronicTabsState());
      clearDisplayToIdle();

      const nextPlotSettings: ElectronicPlotSettings = {
        ...refs.plotSettingsRef.current,
        energyWindow: null,
        dosMax: DEFAULT_ELECTRONIC_PLOT_SETTINGS.dosMax,
        activeGapPairIndex: 0,
      };
      refs.lockedColorOverridesRef.current = EMPTY_ELECTRONIC_COLOR_OVERRIDES;
      refs.lockSnapshotPendingRef.current = nextPlotSettings.lockProjectionColors;
      refs.plotSettingsRef.current = nextPlotSettings;
      setters.setPlotSettings(nextPlotSettings);
    };

  const toggleProjectionChannel: ElectronicSessionActionsController['toggleProjectionChannel'] =
    (channelId) => {
      const next = refs.channelsStateRef.current.map((ch) =>
        ch.id === channelId ? { ...ch, enabled: !ch.enabled } : ch,
      );
      refs.channelsStateRef.current = next;
      setters.setChannelsState(next);
    };

  const addProjectionChannel: ElectronicSessionActionsController['addProjectionChannel'] = (
    species,
    orbital,
    customColor = null,
  ) => {
    const cleanSpecies = species.trim();
    const cleanOrbital = orbital.trim() || 'tot';
    if (!cleanSpecies) return;
    const id = buildChannelId(cleanSpecies, cleanOrbital);
    if (customColor !== null) {
      const nextOverrides = applyElectronicChannelColorOverride(
        refs.colorOverridesRef.current,
        id,
        customColor,
      );
      refs.colorOverridesRef.current = nextOverrides;
      setters.setColorOverrides(nextOverrides);
      if (refs.plotSettingsRef.current.lockProjectionColors) {
        refs.lockedColorOverridesRef.current = applyElectronicChannelColorOverride(
          refs.lockedColorOverridesRef.current,
          id,
          customColor,
        );
        refs.lockSnapshotPendingRef.current = false;
      }
    }
    const prev = refs.channelsStateRef.current;
    const next = prev.some((ch) => ch.id === id)
      ? prev.map((ch) =>
          ch.id === id
            ? {
                ...ch,
                enabled: true,
                customColor: customColor !== null ? customColor : ch.customColor,
              }
            : ch,
        )
      : [
          ...prev,
          {
            id,
            species: cleanSpecies,
            orbital: cleanOrbital,
            label: buildChannelLabel(cleanSpecies, cleanOrbital),
            enabled: true,
            customColor,
          },
        ];
    refs.channelsStateRef.current = next;
    setters.setChannelsState(next);
  };

  const removeProjectionChannel: ElectronicSessionActionsController['removeProjectionChannel'] =
    (channelId) => {
      const next = refs.channelsStateRef.current.filter((ch) => ch.id !== channelId);
      refs.channelsStateRef.current = next;
      setters.setChannelsState(next);
    };

  const setProjectionChannelColor: ElectronicSessionActionsController['setProjectionChannelColor'] =
    (channelId, color) => {
      const nextOverrides = applyElectronicChannelColorOverride(
        refs.colorOverridesRef.current,
        channelId,
        color,
      );
      refs.colorOverridesRef.current = nextOverrides;
      setters.setColorOverrides(nextOverrides);
      if (refs.plotSettingsRef.current.lockProjectionColors) {
        refs.lockedColorOverridesRef.current = applyElectronicChannelColorOverride(
          refs.lockedColorOverridesRef.current,
          channelId,
          color,
        );
        refs.lockSnapshotPendingRef.current = false;
      }
      const nextChannels = refs.channelsStateRef.current.map((ch) =>
        ch.id === channelId ? { ...ch, customColor: color } : ch,
      );
      refs.channelsStateRef.current = nextChannels;
      setters.setChannelsState(nextChannels);
    };

  const resetProjectionChannelColors: ElectronicSessionActionsController['resetProjectionChannelColors'] =
    () => {
      refs.colorOverridesRef.current = EMPTY_ELECTRONIC_COLOR_OVERRIDES;
      setters.setColorOverrides(EMPTY_ELECTRONIC_COLOR_OVERRIDES);
      if (refs.plotSettingsRef.current.lockProjectionColors) {
        refs.lockedColorOverridesRef.current = EMPTY_ELECTRONIC_COLOR_OVERRIDES;
        refs.lockSnapshotPendingRef.current = false;
      }
      const nextChannels = refs.channelsStateRef.current.map((ch) =>
        ch.customColor === null ? ch : { ...ch, customColor: null },
      );
      refs.channelsStateRef.current = nextChannels;
      setters.setChannelsState(nextChannels);
    };

  const applyProjectionPreset: ElectronicSessionActionsController['applyProjectionPreset'] = (
    preset,
  ) => {
    const speciesList = refs.availableSpeciesRef.current;
    const orbitalList = refs.availableOrbitalsRef.current;
    if (speciesList.length === 0) return;
    const next = applyProjectionPresetToChannels(
      refs.channelsStateRef.current,
      preset,
      speciesList,
      orbitalList,
    );
    refs.channelsStateRef.current = next;
    setters.setChannelsState(next);
  };

  // StrictMode-safe (ADR-068): all ref/storage updates execute outside React setState updaters.
  const setLockProjectionColors: ElectronicSessionActionsController['setLockProjectionColors'] = (
    locked,
    snapshotColors,
  ) => {
    const prevPlotSettings = refs.plotSettingsRef.current;
    if (locked) {
      if (!prevPlotSettings.lockProjectionColors) {
        // Save the active tab's un-locked overrides to its hot entry before enabling lock.
        groupLoader.syncActiveHotEntryMetadata();
      }
      const snapshot = snapshotEffectiveProjectionColors(
        refs.channelsStateRef.current,
        refs.colorOverridesRef.current,
        refs.resolveEffectiveElementColorRef.current,
        snapshotColors,
      );
      refs.lockedColorOverridesRef.current = snapshot;
      refs.lockSnapshotPendingRef.current = false;

      const nextPlotSettings: ElectronicPlotSettings = prevPlotSettings.lockProjectionColors
        ? prevPlotSettings
        : { ...prevPlotSettings, lockProjectionColors: true };
      refs.plotSettingsRef.current = nextPlotSettings;
      setters.setPlotSettings(nextPlotSettings);
      savePersistedElectronicPlotPrefs(
        nextPlotSettings,
        resolveElectronicPrefsStorage(refs.plotPrefsStorageRef.current),
      );

      if (snapshotColors) {
        const nextDisplayed = applyLockedColorOverrides(
          refs.colorOverridesRef.current,
          snapshot,
          refs.availableSpeciesRef.current,
          refs.channelsStateRef.current,
        );
        refs.colorOverridesRef.current = nextDisplayed;
        setters.setColorOverrides(nextDisplayed);
      }
      return;
    }

    const nextPlotSettings: ElectronicPlotSettings = prevPlotSettings.lockProjectionColors
      ? { ...prevPlotSettings, lockProjectionColors: false }
      : prevPlotSettings;
    refs.plotSettingsRef.current = nextPlotSettings;
    setters.setPlotSettings(nextPlotSettings);
    savePersistedElectronicPlotPrefs(
      nextPlotSettings,
      resolveElectronicPrefsStorage(refs.plotPrefsStorageRef.current),
    );
    refs.lockSnapshotPendingRef.current = false;
    refs.lockedColorOverridesRef.current = EMPTY_ELECTRONIC_COLOR_OVERRIDES;
    // Commit active tab's displayed overrides into active hot entry (no flicker) while other
    // hot entries retain their untouched original colorOverrides.
    groupLoader.syncActiveHotEntryMetadata();
  };

  const resolveActiveGapPairCount = (
    spinDisplay: ElectronicPlotSettings['spinDisplay'],
  ): number | null => {
    const bandGap = refs.bandGapRef.current;
    if (!bandGap) return null;
    const isSpinPol =
      refs.bandDataRef.current?.spinMode === 2 ||
      refs.dosDataRef.current?.spinMode === 2;
    const activeGap =
      isSpinPol && spinDisplay === 'up' && bandGap.spinUp
        ? bandGap.spinUp
        : isSpinPol && spinDisplay === 'down' && bandGap.spinDown
          ? bandGap.spinDown
          : bandGap.overall;
    return activeGap.degeneratePairs.length;
  };

  const syncActiveGapPairMemory = (pairIndex: number): void => {
    const safeIdx = clampActiveGapPairIndex(pairIndex);
    const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
    if (activeTab && activeTab.activeGapPairIndex !== safeIdx) {
      commitTabsState(
        updateElectronicTab(refs.tabsStateRef.current, activeTab.id, {
          activeGapPairIndex: safeIdx,
        }),
      );
    }
    const cacheKey =
      activeTab?.cacheKey ?? refs.committedSessionSnapshotRef.current?.cacheKey ?? null;
    if (cacheKey) {
      writeMemorizedGapPairIndex(
        cacheKey,
        safeIdx,
        resolveElectronicPrefsStorage(refs.plotPrefsStorageRef.current),
      );
    }
  };

  // Phase 2A StrictMode-safe updater: persists outside any React setState updater callback.
  const updatePlotSettings: ElectronicSessionActionsController['updatePlotSettings'] = (
    patch,
  ) => {
    const prevPlotSettings = refs.plotSettingsRef.current;
    const lockChanged =
      typeof patch.lockProjectionColors === 'boolean' &&
      patch.lockProjectionColors !== prevPlotSettings.lockProjectionColors;
    if (lockChanged && patch.lockProjectionColors === true) {
      groupLoader.syncActiveHotEntryMetadata();
      refs.lockedColorOverridesRef.current = snapshotEffectiveProjectionColors(
        refs.channelsStateRef.current,
        refs.colorOverridesRef.current,
        refs.resolveEffectiveElementColorRef.current,
      );
      refs.lockSnapshotPendingRef.current = false;
    }

    const sanitizedPatch = sanitizeElectronicPlotSettingsPatch(patch);
    const merged: ElectronicPlotSettings = {
      ...prevPlotSettings,
      ...sanitizedPatch,
    };
    const next: ElectronicPlotSettings =
      'activeGapPairIndex' in patch
        ? {
            ...merged,
            activeGapPairIndex: clampActiveGapPairIndex(
              merged.activeGapPairIndex,
              resolveActiveGapPairCount(merged.spinDisplay),
            ),
          }
        : merged;

    refs.plotSettingsRef.current = next;
    setters.setPlotSettings(next);
    savePersistedElectronicPlotPrefs(
      next,
      resolveElectronicPrefsStorage(refs.plotPrefsStorageRef.current),
    );
    if (lockChanged && patch.lockProjectionColors === false) {
      refs.lockSnapshotPendingRef.current = false;
      refs.lockedColorOverridesRef.current = EMPTY_ELECTRONIC_COLOR_OVERRIDES;
      groupLoader.syncActiveHotEntryMetadata();
    }
    if ('activeGapPairIndex' in patch) {
      syncActiveGapPairMemory(next.activeGapPairIndex);
    }
  };

  const cycleGapMarkerPair: ElectronicSessionActionsController['cycleGapMarkerPair'] = () => {
    const next = computeNextGapMarkerPlotSettings(
      refs.plotSettingsRef.current,
      refs.bandDataRef.current,
      refs.dosDataRef.current,
      refs.bandGapRef.current,
    );
    refs.plotSettingsRef.current = next;
    setters.setPlotSettings(next);
    syncActiveGapPairMemory(next.activeGapPairIndex);
  };

  const resetPlotSettings: ElectronicSessionActionsController['resetPlotSettings'] = () => {
    clearPersistedElectronicPlotPrefs(
      resolveElectronicPrefsStorage(refs.plotPrefsStorageRef.current),
    );
    refs.plotSettingsRef.current = DEFAULT_ELECTRONIC_PLOT_SETTINGS;
    refs.lockedColorOverridesRef.current = EMPTY_ELECTRONIC_COLOR_OVERRIDES;
    refs.lockSnapshotPendingRef.current = false;
    setters.setPlotSettings(DEFAULT_ELECTRONIC_PLOT_SETTINGS);
    groupLoader.syncActiveHotEntryMetadata();
    syncActiveGapPairMemory(0);
  };

  const setPreviewContainerSize: ElectronicSessionActionsController['setPreviewContainerSize'] =
    (next) => {
      setters.setPreviewContainerSizeState((prev) => {
        if (next === null) return prev === null ? prev : null;
        const w = Math.round(next.width);
        const h = Math.round(next.height);
        if (w <= 0 || h <= 0) return prev;
        if (prev && Math.abs(prev.width - w) < 1 && Math.abs(prev.height - h) < 1) {
          return prev;
        }
        return { width: w, height: h };
      });
    };

  return {
    setFermiMode,
    setManualEFermi,
    switchElectronicTab,
    closeElectronicTab,
    reorderElectronicTabs,
    createElectronicTabGroup,
    addElectronicTabToGroup,
    removeElectronicTabFromGroup,
    toggleElectronicTabGroupCollapsed,
    renameElectronicTabGroup,
    recolorElectronicTabGroup,
    ungroupElectronicTabGroup,
    ensureActiveTabHydrated,
    captureTabsState,
    restoreTabsState,
    invalidateHotCacheByPaths,
    evictHotCacheForProject,
    loadStandaloneElectronicFiles,
    loadElectronicFolder,
    clearElectronicWorkspace,
    toggleProjectionChannel,
    addProjectionChannel,
    removeProjectionChannel,
    setProjectionChannelColor,
    resetProjectionChannelColors,
    applyProjectionPreset,
    setLockProjectionColors,
    updatePlotSettings,
    cycleGapMarkerPair,
    resetPlotSettings,
    setPreviewContainerSize,
  };
}
