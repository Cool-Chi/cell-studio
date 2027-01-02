import {
  parseExplicitUnfoldingKpoints,
  type UnfoldingDiagnostics,
} from '../../analysis/electronic';
import {
  applyManualGroupOverride,
  resolveElectronicBundle,
  resolveElectronicBundleForGroup,
  type ElectronicGroup,
  type ElectronicGroupOverride,
  type ResolvedElectronicBundle,
} from '../../project';
import { formatChemicalFormula } from '../useEditorSession';
import {
  buildLoadedFilesFromBundle,
  buildRawFermiInputsFromCachedEntry,
  buildRawFermiInputsFromStash,
  collectBundleSourcePaths,
  collectDosWarnings,
  collectUnfoldingSourcePaths,
  computeBundleCacheKey,
  createEmptyStash,
  deriveFallbackUnfoldingDiagnostics,
  extractAvailableOrbitals,
  extractSpeciesForChannels,
  findMatchingGroupForNodeId,
  makeLoadedFileMeta,
  parseStructureTextSafe,
  tryReadGuardedElectronicCache,
  tryReadGuardedUnfoldedCache,
  writeThroughGuardedElectronicCache,
} from './electronicLoadHelpers';
import {
  applyLockedColorOverrides,
  clampActiveGapPairIndex,
  isElectronicColorOverridesEmpty,
  loadGapPairMemoryMap,
  resolveElectronicPrefsStorage,
  resolvePlotSettingsForTabSwitch,
  snapshotEffectiveProjectionColors,
  syncProjectionChannelsList,
} from './electronicPlotPrefs';
import {
  createElectronicParserWorkerClient,
  type ElectronicParserWorkerClient,
} from './electronicParserWorkerClient';
import { parseElectronicStash, readBundleFilesIntoStash } from './electronicStashParser';
import {
  cloneUnfoldingConfig,
  closeElectronicTab,
  formatElectronicLeafTitle,
  getActiveElectronicTab,
  openElectronicGroupTab,
  updateElectronicTab,
} from './electronicTabs';
import {
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  EMPTY_RAW_FERMI_INPUTS,
  IDLE_PROGRESS,
  MAX_ELECTRONIC_TABS,
  STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
  type ActiveProjectTarget,
  type CommitElectronicPayloadParams,
  type ElectronicColorOverrides,
  type ElectronicGroupLoaderController,
  type ElectronicGroupTransition,
  type ElectronicHotCacheEntry,
  type ElectronicProjectionChannel,
  type ElectronicSessionMeta,
  type ElectronicTab,
  type ElectronicTabsState,
  type ElectronicUnfoldingActionsController,
  type ElectronicWorkspaceRuntimeContext,
} from './electronicWorkspaceTypes';

/**
 * Pure TypeScript controller factory for multi-tab project electronic group loading,
 * 4-slot RAM LRU hot cache + IndexedDB Cache-First / Write-Through orchestration (DW-03),
 * stale-request abort / rollback (DW-02), and manual override loading (DW-06).
 */
export function createElectronicGroupLoaderController(
  ctx: ElectronicWorkspaceRuntimeContext,
  unfoldingActions?: ElectronicUnfoldingActionsController,
): ElectronicGroupLoaderController {
  const { refs, setters } = ctx;

  const isRequestStale = (reqSeq: number, signal: AbortSignal): boolean =>
    reqSeq !== refs.requestSeqRef.current || signal.aborted;

  const commitTabsState = (next: ElectronicTabsState): void => {
    refs.tabsStateRef.current = next;
    setters.setTabsState(next);
  };

  const resolveRestoredGapPairIndex = (
    tab: ElectronicTab | null,
    cacheKey: string | null | undefined,
  ): number => {
    const trimmedKey = cacheKey?.trim() ?? '';
    if (trimmedKey) {
      const memoryMap = loadGapPairMemoryMap(
        resolveElectronicPrefsStorage(refs.plotPrefsStorageRef.current),
      );
      if (memoryMap.has(trimmedKey)) {
        return clampActiveGapPairIndex(memoryMap.get(trimmedKey));
      }
    }
    return clampActiveGapPairIndex(tab?.activeGapPairIndex);
  };

  const resolveDisplayedColorOverrides = (
    baseOverrides: ElectronicColorOverrides,
    speciesNames: readonly string[],
    channels: readonly ElectronicProjectionChannel[],
  ): ElectronicColorOverrides => {
    if (speciesNames.length === 0) {
      return EMPTY_ELECTRONIC_COLOR_OVERRIDES;
    }
    if (!refs.plotSettingsRef.current.lockProjectionColors) {
      return baseOverrides;
    }
    if (
      refs.lockSnapshotPendingRef.current &&
      isElectronicColorOverridesEmpty(refs.lockedColorOverridesRef.current)
    ) {
      refs.lockedColorOverridesRef.current = snapshotEffectiveProjectionColors(
        channels,
        baseOverrides,
        refs.resolveEffectiveElementColorRef.current,
      );
      refs.lockSnapshotPendingRef.current = false;
    }
    return applyLockedColorOverrides(
      baseOverrides,
      refs.lockedColorOverridesRef.current,
      speciesNames,
      channels,
    );
  };

  const syncActiveHotEntryMetadata = (): void => {
    const activeLoadedId = refs.activeLoadedTabIdRef.current;
    if (!activeLoadedId) return;
    const existing = refs.hotCacheRef.current.peek(activeLoadedId);
    if (!existing) return;
    refs.hotCacheRef.current.set(activeLoadedId, {
      ...existing,
      unfoldedBand: refs.unfoldedBandRef.current,
      unfoldingDiagnostics: refs.unfoldingDiagnosticsRef.current,
      stash: refs.stashRef.current,
      channelsState: refs.channelsStateRef.current,
      // While color lock is active, keep each hot-cached tab's original un-locked overrides intact.
      colorOverrides: refs.plotSettingsRef.current.lockProjectionColors
        ? existing.colorOverrides
        : refs.colorOverridesRef.current,
    });
  };

  const clearLoadedPayloadForError = (): void => {
    unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
    refs.stashRef.current = createEmptyStash();
    refs.loadedGroupIdRef.current = null;
    refs.activeLoadedTabIdRef.current = null;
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
    refs.loadedFilesRef.current = [];
    setters.setBandData(null);
    setters.setProjectedBand(null);
    setters.setDosData(null);
    setters.setUnfoldedBand(null);
    setters.setUnfoldingStatus('idle');
    setters.setUnfoldingError(null);
    setters.setUnfoldingConfig(null);
    setters.setUnfoldingDiagnostics(null);
    setters.setStructureFormula(null);
    setters.setRawFermiInputs(EMPTY_RAW_FERMI_INPUTS);
    setters.setChannelsState([]);
    setters.setLoadedFromBinaryCache(false);
  };

  const hydrateHotCacheEntry = (
    tab: ElectronicTab,
    entry: ElectronicHotCacheEntry,
  ): void => {
    unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
    const isSameTab = refs.activeLoadedTabIdRef.current === tab.id;
    const speciesNames = extractSpeciesForChannels(entry.projectedBand, entry.dosData);
    const availableOrbitals = extractAvailableOrbitals(entry.projectedBand, entry.dosData);
    const nextChannels =
      speciesNames.length > 0
        ? syncProjectionChannelsList(entry.channelsState, speciesNames, availableOrbitals)
        : [];
    const displayedColorOverrides = resolveDisplayedColorOverrides(
      entry.colorOverrides,
      speciesNames,
      nextChannels,
    );
    const nextUnfoldedBand = entry.unfoldedBand ?? null;
    const nextUnfoldingStatus = nextUnfoldedBand ? 'ready' : 'idle';
    const nextUnfoldingConfig = cloneUnfoldingConfig(tab.unfoldingConfig);
    const nextUnfoldingDiagnostics: UnfoldingDiagnostics | null = nextUnfoldedBand
      ? (entry.unfoldingDiagnostics ?? deriveFallbackUnfoldingDiagnostics(nextUnfoldedBand))
      : null;

    refs.stashRef.current = entry.stash;
    refs.activeLoadedTabIdRef.current = tab.id;
    refs.previousCommittedTabIdRef.current = tab.id;
    refs.loadedGroupIdRef.current = tab.groupId;
    refs.activeProjectTargetRef.current = tab.projectTarget;
    refs.bandDataRef.current = entry.bandData;
    refs.projectedBandRef.current = entry.projectedBand;
    refs.dosDataRef.current = entry.dosData;
    refs.unfoldedBandRef.current = nextUnfoldedBand;
    refs.unfoldingStatusRef.current = nextUnfoldingStatus;
    refs.unfoldingErrorRef.current = null;
    refs.unfoldingConfigRef.current = nextUnfoldingConfig;
    refs.unfoldingDiagnosticsRef.current = nextUnfoldingDiagnostics;
    refs.committedUnfoldingSnapshotRef.current = {
      tabId: tab.id,
      unfoldedBand: nextUnfoldedBand,
      unfoldingStatus: nextUnfoldingStatus,
      unfoldingError: null,
      unfoldingConfig: nextUnfoldingConfig,
      unfoldingDiagnostics: nextUnfoldingDiagnostics,
    };
    refs.rawFermiInputsRef.current = entry.rawFermiInputs;
    refs.structureFormulaRef.current = entry.structureFormula ?? tab.structureFormula;
    refs.availableSpeciesRef.current = speciesNames;
    refs.availableOrbitalsRef.current = availableOrbitals;
    refs.channelsStateRef.current = nextChannels;
    refs.colorOverridesRef.current = displayedColorOverrides;
    refs.loadedFilesRef.current = tab.loadedFiles;
    refs.statusRef.current = tab.status === 'error' ? 'error' : 'ready';

    refs.committedSessionSnapshotRef.current = {
      tabId: tab.id,
      projectId: tab.projectId,
      sourceMode: tab.sourceMode,
      groupId: tab.groupId,
      groupName: tab.fullPath,
      activeGroup: tab.activeGroup,
      activeBundle: tab.activeBundle,
      activeProjectTarget: tab.projectTarget,
      cacheKey: tab.cacheKey,
      sourcePaths: tab.sourcePaths,
      groupOverride: tab.groupOverride,
      loadedFromBinaryCache: true,
      needsHandleReconnect: tab.needsHandleReconnect,
      loadedFiles: tab.loadedFiles,
      uncachedFiles: tab.uncachedFiles,
      warningMessages: tab.warningMessages,
    };

    setters.setSourceMode(tab.sourceMode);
    setters.setGroupId(tab.groupId);
    setters.setGroupName(tab.fullPath);
    setters.setActiveGroup(tab.activeGroup);
    setters.setActiveBundle(tab.activeBundle);
    setters.setStructureFormula(entry.structureFormula ?? tab.structureFormula);
    setters.setLoadedFromBinaryCache(true);
    setters.setNeedsHandleReconnect(tab.needsHandleReconnect);
    setters.setLoadedFiles(tab.loadedFiles);
    setters.setUncachedFiles(tab.uncachedFiles);
    setters.setWarningMessages(tab.warningMessages);
    setters.setErrorMessage(tab.errorMessage);
    setters.setProgress(IDLE_PROGRESS);
    setters.setStatus(tab.status === 'error' ? 'error' : 'ready');
    setters.setBandData(entry.bandData);
    setters.setProjectedBand(entry.projectedBand);
    setters.setDosData(entry.dosData);
    setters.setUnfoldedBand(nextUnfoldedBand);
    setters.setUnfoldingStatus(nextUnfoldingStatus);
    setters.setUnfoldingError(null);
    setters.setUnfoldingConfig(nextUnfoldingConfig);
    setters.setUnfoldingDiagnostics(nextUnfoldingDiagnostics);
    setters.setRawFermiInputs(entry.rawFermiInputs);
    setters.setFermiMode(tab.fermiOverride.mode);
    setters.setManualEFermi(tab.fermiOverride.manualEFermi);
    setters.setChannelsState(nextChannels);
    setters.setColorOverrides(displayedColorOverrides);

    const restoredGapPairIndex = resolveRestoredGapPairIndex(
      tab,
      tab.cacheKey ?? entry.cacheKey,
    );
    if (tab.activeGapPairIndex !== restoredGapPairIndex) {
      commitTabsState(
        updateElectronicTab(refs.tabsStateRef.current, tab.id, {
          activeGapPairIndex: restoredGapPairIndex,
        }),
      );
    }

    const nextPlotSettings = resolvePlotSettingsForTabSwitch(
      refs.plotSettingsRef.current,
      isSameTab,
      { activeGapPairIndex: restoredGapPairIndex },
    );
    refs.plotSettingsRef.current = nextPlotSettings;
    setters.setPlotSettings(nextPlotSettings);
  };

  const commitReadyPayload = (p: CommitElectronicPayloadParams): void => {
    const targetTabId =
      p.targetTabId ?? p.sessionMeta?.tabId ?? refs.tabsStateRef.current.activeTabId;
    const existingTab = targetTabId
      ? refs.tabsStateRef.current.tabs.find((t) => t.id === targetTabId) ?? null
      : null;
    const existingHotEntry = targetTabId ? refs.hotCacheRef.current.peek(targetTabId) : null;
    const speciesNames = extractSpeciesForChannels(p.projected, p.dos);
    const availableOrbitals = extractAvailableOrbitals(p.projected, p.dos);
    const prevChannelsForSync = p.isSameGroup
      ? refs.channelsStateRef.current
      : (existingHotEntry?.channelsState ?? []);
    const nextChannels =
      speciesNames.length === 0
        ? []
        : syncProjectionChannelsList(prevChannelsForSync, speciesNames, availableOrbitals);
    const baseColorOverrides =
      speciesNames.length === 0
        ? EMPTY_ELECTRONIC_COLOR_OVERRIDES
        : p.isSameGroup
          ? (existingHotEntry?.colorOverrides ??
            (refs.plotSettingsRef.current.lockProjectionColors
              ? EMPTY_ELECTRONIC_COLOR_OVERRIDES
              : refs.colorOverridesRef.current))
          : (existingHotEntry?.colorOverrides ?? EMPTY_ELECTRONIC_COLOR_OVERRIDES);
    const displayedColorOverrides = resolveDisplayedColorOverrides(
      baseColorOverrides,
      speciesNames,
      nextChannels,
    );

    const nextUnfoldedBand =
      p.unfoldedBand !== undefined
        ? p.unfoldedBand
        : p.isSameGroup && targetTabId !== null && targetTabId === refs.activeLoadedTabIdRef.current
          ? refs.unfoldedBandRef.current
          : null;
    const nextUnfoldingStatus = nextUnfoldedBand ? 'ready' : 'idle';
    const nextUnfoldingConfig =
      p.unfoldingConfig !== undefined
        ? cloneUnfoldingConfig(p.unfoldingConfig)
        : cloneUnfoldingConfig(existingTab?.unfoldingConfig ?? null);
    const nextUnfoldingDiagnostics: UnfoldingDiagnostics | null = nextUnfoldedBand
      ? (p.unfoldingDiagnostics !== undefined
          ? p.unfoldingDiagnostics
          : p.isSameGroup && targetTabId !== null && targetTabId === refs.activeLoadedTabIdRef.current
            ? refs.unfoldingDiagnosticsRef.current
            : deriveFallbackUnfoldingDiagnostics(nextUnfoldedBand))
      : null;

    refs.bandDataRef.current = p.band;
    refs.projectedBandRef.current = p.projected;
    refs.dosDataRef.current = p.dos;
    refs.unfoldedBandRef.current = nextUnfoldedBand;
    refs.unfoldingStatusRef.current = nextUnfoldingStatus;
    refs.unfoldingErrorRef.current = null;
    refs.unfoldingConfigRef.current = nextUnfoldingConfig;
    refs.unfoldingDiagnosticsRef.current = nextUnfoldingDiagnostics;
    refs.committedUnfoldingSnapshotRef.current = {
      tabId: targetTabId,
      unfoldedBand: nextUnfoldedBand,
      unfoldingStatus: nextUnfoldingStatus,
      unfoldingError: null,
      unfoldingConfig: nextUnfoldingConfig,
      unfoldingDiagnostics: nextUnfoldingDiagnostics,
    };
    refs.rawFermiInputsRef.current = p.rawFermiInputs;
    refs.structureFormulaRef.current = p.structureFormula;
    refs.availableSpeciesRef.current = speciesNames;
    refs.availableOrbitalsRef.current = availableOrbitals;
    refs.channelsStateRef.current = nextChannels;
    refs.colorOverridesRef.current = displayedColorOverrides;
    refs.loadedFilesRef.current = p.loadedFiles;
    refs.statusRef.current = 'ready';

    setters.setRawFermiInputs(p.rawFermiInputs);
    setters.setLoadedFromBinaryCache(p.loadedFromBinaryCache);
    setters.setNeedsHandleReconnect(p.needsHandleReconnect);
    setters.setStructureFormula(p.structureFormula);
    setters.setBandData(p.band);
    setters.setProjectedBand(p.projected);
    setters.setDosData(p.dos);
    setters.setUnfoldedBand(nextUnfoldedBand);
    setters.setUnfoldingStatus(nextUnfoldingStatus);
    setters.setUnfoldingError(null);
    setters.setUnfoldingConfig(nextUnfoldingConfig);
    setters.setUnfoldingDiagnostics(nextUnfoldingDiagnostics);
    setters.setLoadedFiles(p.loadedFiles);
    setters.setUncachedFiles(p.uncachedFiles);
    setters.setWarningMessages(p.warnings);
    setters.setErrorMessage(null);
    setters.setProgress(IDLE_PROGRESS);
    setters.setStatus('ready');
    setters.setChannelsState(nextChannels);
    setters.setColorOverrides(displayedColorOverrides);

    refs.loadedGroupIdRef.current = p.nextGroupId;

    if (p.sessionMeta) {
      refs.committedSessionSnapshotRef.current = {
        ...p.sessionMeta,
        loadedFromBinaryCache: p.loadedFromBinaryCache,
        needsHandleReconnect: p.needsHandleReconnect,
        loadedFiles: p.loadedFiles,
        uncachedFiles: p.uncachedFiles,
        warningMessages: p.warnings,
      };
    }

    const resolvedCacheKey =
      p.sessionMeta?.cacheKey !== undefined
        ? p.sessionMeta.cacheKey
        : (existingTab?.cacheKey ?? null);
    const restoredGapPairIndex = resolveRestoredGapPairIndex(
      existingTab,
      resolvedCacheKey,
    );

    if (targetTabId && existingTab) {
      const nextFullPath = p.sessionMeta?.groupName ?? existingTab.fullPath;
      const baseSourcePaths = p.sessionMeta?.sourcePaths ?? existingTab.sourcePaths;
      const nextSourcePaths =
        nextUnfoldingConfig?.wavecarPath &&
        (p.sessionMeta?.sourceMode === 'project' || existingTab.sourceMode === 'project') &&
        !baseSourcePaths.includes(nextUnfoldingConfig.wavecarPath)
          ? [...baseSourcePaths, nextUnfoldingConfig.wavecarPath]
          : baseSourcePaths;
      const nextCacheKey = resolvedCacheKey;
      const nextSourceMode =
        p.sessionMeta && p.sessionMeta.sourceMode !== 'none'
          ? p.sessionMeta.sourceMode
          : existingTab.sourceMode;

      const nextTabsState = updateElectronicTab(refs.tabsStateRef.current, targetTabId, {
        sourceMode: nextSourceMode,
        projectId:
          p.sessionMeta?.projectId !== undefined
            ? p.sessionMeta.projectId
            : existingTab.projectId,
        groupId:
          p.sessionMeta?.groupId !== undefined
            ? p.sessionMeta.groupId
            : existingTab.groupId,
        projectTarget:
          p.sessionMeta?.activeProjectTarget !== undefined
            ? p.sessionMeta.activeProjectTarget
            : existingTab.projectTarget,
        title: formatElectronicLeafTitle(nextFullPath, existingTab.title),
        fullPath: nextFullPath,
        structureFormula: p.structureFormula,
        sourcePaths: nextSourcePaths,
        cacheKey: nextCacheKey,
        groupOverride:
          p.sessionMeta?.groupOverride !== undefined
            ? p.sessionMeta.groupOverride
            : existingTab.groupOverride,
        status: 'ready',
        loadedFromBinaryCache: p.loadedFromBinaryCache,
        needsHandleReconnect: p.needsHandleReconnect,
        loadedFiles: p.loadedFiles,
        uncachedFiles: p.uncachedFiles,
        warningMessages: p.warnings,
        errorMessage: null,
        activeGroup:
          p.sessionMeta?.activeGroup !== undefined
            ? p.sessionMeta.activeGroup
            : existingTab.activeGroup,
        activeBundle:
          p.sessionMeta?.activeBundle !== undefined
            ? p.sessionMeta.activeBundle
            : existingTab.activeBundle,
        unfoldingConfig: nextUnfoldingConfig,
        activeGapPairIndex: restoredGapPairIndex,
      });
      commitTabsState(nextTabsState);

      refs.hotCacheRef.current.set(targetTabId, {
        tabId: targetTabId,
        projectId:
          p.sessionMeta?.projectId !== undefined
            ? p.sessionMeta.projectId
            : existingTab.projectId,
        groupId:
          p.sessionMeta?.groupId !== undefined
            ? p.sessionMeta.groupId
            : existingTab.groupId,
        cacheKey: nextCacheKey,
        sourcePaths: nextSourcePaths,
        bandData: p.band,
        projectedBand: p.projected,
        dosData: p.dos,
        unfoldedBand: nextUnfoldedBand,
        unfoldingDiagnostics: nextUnfoldingDiagnostics,
        rawFermiInputs: p.rawFermiInputs,
        structureFormula: p.structureFormula,
        stash: refs.stashRef.current,
        channelsState: nextChannels,
        colorOverrides: baseColorOverrides,
      });
      refs.activeLoadedTabIdRef.current = targetTabId;
      refs.previousCommittedTabIdRef.current = targetTabId;
    }

    const nextPlotSettings = resolvePlotSettingsForTabSwitch(
      refs.plotSettingsRef.current,
      p.isSameGroup,
      { activeGapPairIndex: restoredGapPairIndex },
    );
    refs.plotSettingsRef.current = nextPlotSettings;
    setters.setPlotSettings(nextPlotSettings);
  };

  const restoreCommittedSessionSnapshot = (): boolean => {
    const committed = refs.committedSessionSnapshotRef.current;
    if ((refs.bandDataRef.current !== null || refs.dosDataRef.current !== null) && committed) {
      refs.activeProjectTargetRef.current = committed.activeProjectTarget;
      refs.statusRef.current = 'ready';
      setters.setSourceMode(committed.sourceMode);
      setters.setGroupId(committed.groupId);
      setters.setGroupName(committed.groupName);
      setters.setActiveGroup(committed.activeGroup);
      setters.setActiveBundle(committed.activeBundle);
      setters.setLoadedFromBinaryCache(committed.loadedFromBinaryCache);
      setters.setNeedsHandleReconnect(committed.needsHandleReconnect);
      setters.setLoadedFiles(committed.loadedFiles);
      setters.setUncachedFiles(committed.uncachedFiles);
      setters.setWarningMessages(committed.warningMessages);
      setters.setStatus('ready');
      if (committed.tabId) {
        const exists = refs.tabsStateRef.current.tabs.some((t) => t.id === committed.tabId);
        if (exists) {
          const restoredTabs = updateElectronicTab(
            {
              ...refs.tabsStateRef.current,
              activeTabId: committed.tabId,
            },
            committed.tabId,
            { status: 'ready', errorMessage: null },
          );
          commitTabsState(restoredTabs);
          refs.activeLoadedTabIdRef.current = committed.tabId;
        }
      }
      return true;
    }
    return false;
  };

  const resetEmptySessionMetadata = (
    nextStatus: 'idle' | 'error',
    errorMsg: string | null,
  ): void => {
    refs.activeProjectTargetRef.current = null;
    refs.statusRef.current = nextStatus;
    setters.setSourceMode('none');
    setters.setGroupId(null);
    setters.setGroupName(null);
    setters.setActiveGroup(null);
    setters.setActiveBundle(null);
    setters.setLoadedFromBinaryCache(false);
    setters.setNeedsHandleReconnect(false);
    setters.setLoadedFiles([]);
    setters.setUncachedFiles([]);
    setters.setWarningMessages([]);
    setters.setProgress(IDLE_PROGRESS);
    setters.setStatus(nextStatus);
    setters.setErrorMessage(errorMsg);
  };

  const failPreLoadError = (message: string): void => {
    refs.requestSeqRef.current += 1;
    refs.abortControllerRef.current?.abort();
    refs.abortControllerRef.current = null;
    clearLoadedPayloadForError();
    resetEmptySessionMetadata('error', message);
  };

  const rebuildFromStash: ElectronicGroupLoaderController['rebuildFromStash'] = async (
    reqSeq,
    signal,
    extraUncached,
    extraWarnings,
    binaryCacheWriteKey = null,
    groupTransition: ElectronicGroupTransition = {
      isSameGroup: true,
      nextGroupId: refs.loadedGroupIdRef.current,
    },
  ): Promise<boolean> => {
    const stash = refs.stashRef.current;
    const streamTabId =
      groupTransition.targetTabId ??
      groupTransition.sessionMeta?.tabId ??
      refs.tabsStateRef.current.activeTabId;
    const pendingFolderSource = streamTabId
      ? refs.pendingFolderSourcesRef.current.get(streamTabId)
      : undefined;
    const pendingStreamOpener = pendingFolderSource?.openProjectFileStream;
    const effectiveStreamOpener =
      groupTransition.openFileStreamOverride ??
      pendingStreamOpener ??
      ((nodeId: string, relPath: string) =>
        refs.openProjectFileStreamRef.current(nodeId, relPath));

    const effectiveWorkerPayloadOpener =
      groupTransition.openWorkerPayloadOverride ??
      pendingFolderSource?.openProjectWorkerPayload ??
      refs.openProjectWorkerPayloadRef?.current;

    let parserWorkerClient: ElectronicParserWorkerClient | undefined;
    if (refs.parserWorkerClientRef) {
      if (!refs.parserWorkerClientRef.current) {
        refs.parserWorkerClientRef.current = createElectronicParserWorkerClient();
      }
      parserWorkerClient = refs.parserWorkerClientRef.current;
    }

    const parsed = await parseElectronicStash({
      stash,
      extraUncached,
      extraWarnings,
      signal,
      isStale: () => isRequestStale(reqSeq, signal),
      openProjectFileStream: effectiveStreamOpener,
      ...(effectiveWorkerPayloadOpener
        ? { openProjectWorkerPayload: effectiveWorkerPayloadOpener }
        : {}),
      readNodeFileText: (nodeId: string, overridePath?: string) =>
        refs.readNodeFileTextRef.current(nodeId, overridePath),
      ...(parserWorkerClient ? { parserWorkerClient } : {}),
      ...(refs.parserWorkerFactoryRef?.current
        ? { parserWorkerFactory: refs.parserWorkerFactoryRef.current }
        : {}),
      ...(refs.forceParserFallbackRef?.current
        ? { forceParserFallback: refs.forceParserFallbackRef.current }
        : {}),
      onProgress: setters.setProgress,
      t: refs.tRef.current,
    });
    if (parsed.aborted) return false;

    const { band: nextBand, projected: nextProjected, dos: nextDos, loaded, uncached, warnings } =
      parsed;
    const loadedWithWavecar =
      stash.wavecarMeta && !loaded.some((item) => item.role === 'wavecar')
        ? [...loaded, stash.wavecarMeta]
        : loaded;
    const targetTabId =
      groupTransition.targetTabId ??
      groupTransition.sessionMeta?.tabId ??
      refs.tabsStateRef.current.activeTabId;

    if (nextBand === null && nextDos === null) {
      const promptReconnectNeeded =
        refs.handlePermissionRef.current === 'prompt' && uncached.length > 0;
      const errMsg = promptReconnectNeeded
        ? null
        : (warnings[0] ?? refs.tRef.current('runtime.electronicNoReadableData'));
      clearLoadedPayloadForError();
      refs.statusRef.current = 'error';
      refs.loadedFilesRef.current = loadedWithWavecar;
      setters.setLoadedFiles(loadedWithWavecar);
      setters.setUncachedFiles(uncached);
      setters.setWarningMessages(warnings);
      setters.setNeedsHandleReconnect(promptReconnectNeeded);
      setters.setProgress(IDLE_PROGRESS);
      setters.setStatus('error');
      setters.setErrorMessage(errMsg);

      if (targetTabId) {
        refs.hotCacheRef.current.delete(targetTabId);
        commitTabsState(
          updateElectronicTab(refs.tabsStateRef.current, targetTabId, {
            status: 'error',
            loadedFiles: loadedWithWavecar,
            uncachedFiles: uncached,
            warningMessages: warnings,
            needsHandleReconnect: promptReconnectNeeded,
            loadedFromBinaryCache: false,
            errorMessage: errMsg,
          }),
        );
      }
      return false;
    }

    const nextRawFermiInputs = buildRawFermiInputsFromStash(stash, nextDos);
    const resolvedFormula = stash.structure ? formatChemicalFormula(stash.structure) : null;
    const promptPartialUncached =
      refs.handlePermissionRef.current === 'prompt' && uncached.length > 0;

    commitReadyPayload({
      targetTabId,
      band: nextBand,
      projected: nextProjected,
      dos: nextDos,
      rawFermiInputs: nextRawFermiInputs,
      structureFormula: resolvedFormula,
      loadedFromBinaryCache: false,
      needsHandleReconnect: promptPartialUncached,
      loadedFiles: loadedWithWavecar,
      uncachedFiles: uncached,
      warnings,
      isSameGroup: groupTransition.isSameGroup,
      nextGroupId: groupTransition.nextGroupId,
      sessionMeta: groupTransition.sessionMeta,
    });

    const activeProjectId =
      groupTransition.cacheProjectId !== undefined
        ? groupTransition.cacheProjectId
        : (refs.projectIndexRef.current?.id ?? null);
    const scopedCacheOptions = activeProjectId
      ? { ...refs.electronicCacheOptionsRef.current, projectId: activeProjectId }
      : refs.electronicCacheOptionsRef.current;

    const skipPersistentCacheWrite =
      refs.disablePersistentElectronicCacheRef?.current === true &&
      activeProjectId !== STANDALONE_ELECTRONIC_CACHE_PROJECT_ID;

    const parsedUnfoldingKpointsMeta = stash.kpointsText
      ? (parseExplicitUnfoldingKpoints(stash.kpointsText)?.metadata ?? null)
      : stash.unfoldingKpointsMeta;
    if (parsedUnfoldingKpointsMeta) {
      stash.unfoldingKpointsMeta = parsedUnfoldingKpointsMeta;
    }

    if (!skipPersistentCacheWrite) {
      writeThroughGuardedElectronicCache({
        cacheKey: binaryCacheWriteKey,
        promptPartialUncached,
        cacheSourcePaths: groupTransition.cacheSourcePaths ?? [],
        cacheWriteStartEpoch: groupTransition.cacheWriteStartEpoch ?? 0,
        guard:
          activeProjectId === STANDALONE_ELECTRONIC_CACHE_PROJECT_ID
            ? undefined
            : refs.electronicCacheGuardRef.current,
        cacheOptions: scopedCacheOptions,
        band: nextBand,
        projected: nextProjected,
        dos: nextDos,
        rawFermiInputs: nextRawFermiInputs,
        unfoldingKpointsMeta: parsedUnfoldingKpointsMeta,
        structureFormula: resolvedFormula,
      });
    }

    return true;
  };

  const loadResolvedProjectBundle = async (
    bundle: ResolvedElectronicBundle,
    matchedGroup: ElectronicGroup | null,
    bypassCache: boolean,
    targetTabId: string | null,
    targetOverride: ElectronicGroupOverride | null = null,
  ): Promise<boolean> => {
    unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
    refs.abortControllerRef.current?.abort();
    const controller = new AbortController();
    refs.abortControllerRef.current = controller;
    const reqSeq = ++refs.requestSeqRef.current;

    const currentProjectId = refs.projectIndexRef.current?.id ?? null;
    const usesStableHandleKey =
      refs.isHandleMountedRef.current ||
      refs.mountedHandleKindRef.current !== null ||
      refs.handlePermissionRef.current === 'prompt';
    const cacheKey = computeBundleCacheKey(bundle, {
      projectId: currentProjectId,
      stablePathsOnly: usesStableHandleKey,
    });
    const cacheSourcePaths = collectBundleSourcePaths(bundle);

    refs.statusRef.current = 'loading';
    setters.setStatus('loading');
    setters.setSourceMode('project');
    setters.setGroupId(bundle.groupId);
    setters.setGroupName(bundle.groupName);
    setters.setActiveGroup(matchedGroup);
    setters.setActiveBundle(bundle);
    setters.setLoadedFromBinaryCache(false);
    setters.setNeedsHandleReconnect(false);
    setters.setErrorMessage(null);
    setters.setWarningMessages([]);
    setters.setUncachedFiles([]);
    setters.setProgress({
      active: true,
      phase: 'reading',
      fileName: bundle.groupName,
      bytesRead: 0,
      totalBytes: null,
      percent: null,
    });

    if (targetTabId) {
      commitTabsState(
        updateElectronicTab(refs.tabsStateRef.current, targetTabId, {
          status: 'loading',
          cacheKey,
          sourcePaths: cacheSourcePaths,
          activeGroup: matchedGroup,
          activeBundle: bundle,
          groupOverride: targetOverride,
          errorMessage: null,
        }),
      );
    }

    const pendingSessionMeta: ElectronicSessionMeta = {
      tabId: targetTabId,
      projectId: currentProjectId,
      sourceMode: 'project',
      groupId: bundle.groupId,
      groupName: bundle.groupName,
      activeGroup: matchedGroup,
      activeBundle: bundle,
      activeProjectTarget: refs.activeProjectTargetRef.current,
      cacheKey,
      sourcePaths: cacheSourcePaths,
      groupOverride: targetOverride,
    };

    const scopedReadCacheOptions = currentProjectId
      ? { ...refs.electronicCacheOptionsRef.current, projectId: currentProjectId }
      : refs.electronicCacheOptionsRef.current;

    const effectiveBypassCache =
      bypassCache || refs.disablePersistentElectronicCacheRef?.current === true;

    const cacheResult = await tryReadGuardedElectronicCache({
      cacheKey,
      bypassCache: effectiveBypassCache,
      cacheSourcePaths,
      guard: refs.electronicCacheGuardRef.current,
      cacheOptions: scopedReadCacheOptions,
      isStale: () => isRequestStale(reqSeq, controller.signal),
    });
    if (cacheResult.status === 'aborted') return false;

    if (cacheResult.status === 'hit' && cacheResult.data) {
      const cachedData = cacheResult.data;
      let cachedFormula: string | null =
        cachedData.structureFormula !== undefined ? cachedData.structureFormula : null;
      const structSourceForCache = bundle.bandStructureFile ?? bundle.dosStructureFile;
      if (
        cachedData.structureFormula === undefined &&
        structSourceForCache &&
        refs.handlePermissionRef.current !== 'prompt'
      ) {
        const structRes = await refs.readNodeFileTextRef.current(
          structSourceForCache.nodeId,
          structSourceForCache.entry.relativePath,
        );
        if (isRequestStale(reqSeq, controller.signal)) return false;
        if (structRes.ok) {
          const parsedStruct = parseStructureTextSafe(
            structRes.text,
            structSourceForCache.entry.name,
          );
          if (parsedStruct) cachedFormula = formatChemicalFormula(parsedStruct);
        }
      }

      let restoredUnfolded = null;
      let restoredUnfoldingDiagnostics: UnfoldingDiagnostics | null = null;
      const existingTargetTab = targetTabId
        ? refs.tabsStateRef.current.tabs.find((t) => t.id === targetTabId) ?? null
        : null;
      const unfoldedCacheKey = existingTargetTab?.unfoldingConfig?.unfoldedCacheKey ?? null;
      if (unfoldedCacheKey && !effectiveBypassCache) {
        const unfoldingPaths = collectUnfoldingSourcePaths(
          bundle,
          existingTargetTab?.unfoldingConfig?.wavecarPath,
        );
        const unfoldedHit = await tryReadGuardedUnfoldedCache({
          cacheKey: unfoldedCacheKey,
          bypassCache: false,
          cacheSourcePaths: unfoldingPaths,
          guard: refs.electronicCacheGuardRef.current,
          cacheOptions: scopedReadCacheOptions,
          isStale: () => isRequestStale(reqSeq, controller.signal),
        });
        if (unfoldedHit.status === 'aborted') return false;
        if (unfoldedHit.status === 'hit' && unfoldedHit.unfolded) {
          restoredUnfolded = unfoldedHit.unfolded;
          restoredUnfoldingDiagnostics =
            unfoldedHit.diagnostics ?? deriveFallbackUnfoldingDiagnostics(unfoldedHit.unfolded);
        }
      }

      const cachedStash = createEmptyStash();
      if (cachedData.unfoldingKpointsMeta) {
        cachedStash.unfoldingKpointsMeta = cachedData.unfoldingKpointsMeta;
      }
      refs.stashRef.current = cachedStash;
      const isSameGroup =
        refs.loadedGroupIdRef.current !== null &&
        refs.loadedGroupIdRef.current === bundle.groupId;
      commitReadyPayload({
        targetTabId,
        band: cachedData.band,
        projected: cachedData.projected,
        dos: cachedData.dos,
        unfoldedBand: restoredUnfolded,
        unfoldingDiagnostics: restoredUnfoldingDiagnostics,
        rawFermiInputs: buildRawFermiInputsFromCachedEntry(
          cachedData.fermi,
          cachedData.dos,
          bundle,
        ),
        structureFormula: cachedFormula,
        loadedFromBinaryCache: true,
        needsHandleReconnect: false,
        loadedFiles: buildLoadedFilesFromBundle(bundle),
        uncachedFiles: [],
        warnings: collectDosWarnings(cachedData.dos, refs.tRef.current),
        isSameGroup,
        nextGroupId: bundle.groupId,
        sessionMeta: pendingSessionMeta,
      });
      return true;
    }

    const diskReadStartEpoch = refs.electronicCacheGuardRef.current?.captureReadEpoch() ?? 0;
    const readResult = await readBundleFilesIntoStash({
      bundle,
      readNodeFileText: (nodeId, overridePath) =>
        refs.readNodeFileTextRef.current(nodeId, overridePath),
      readProjectFileTailText: (nodeId, relPath, tailBytes) =>
        refs.readProjectFileTailTextRef.current(nodeId, relPath, tailBytes),
      isStale: () => isRequestStale(reqSeq, controller.signal),
      onProgress: setters.setProgress,
      t: refs.tRef.current,
    });
    if (readResult.aborted) return false;

    const isSameGroup =
      refs.loadedGroupIdRef.current !== null &&
      refs.loadedGroupIdRef.current === bundle.groupId;
    refs.stashRef.current = readResult.stash;
    return await rebuildFromStash(
      reqSeq,
      controller.signal,
      readResult.uncached,
      readResult.warnings,
      cacheKey,
      {
        isSameGroup,
        nextGroupId: bundle.groupId,
        targetTabId,
        cacheSourcePaths,
        cacheWriteStartEpoch: diskReadStartEpoch,
        cacheProjectId: currentProjectId,
        sessionMeta: pendingSessionMeta,
      },
    );
  };

  const openAndLoadProjectBundle = async (
    bundle: ResolvedElectronicBundle,
    matchedGroup: ElectronicGroup | null,
    projectTarget: ActiveProjectTarget,
    bypassCache: boolean,
    targetOverride: ElectronicGroupOverride | null,
  ): Promise<boolean> => {
    const currentProjectId = refs.projectIndexRef.current?.id ?? null;
    const usesStableHandleKey =
      refs.isHandleMountedRef.current ||
      refs.mountedHandleKindRef.current !== null ||
      refs.handlePermissionRef.current === 'prompt';
    const cacheKey = computeBundleCacheKey(bundle, {
      projectId: currentProjectId,
      stablePathsOnly: usesStableHandleKey,
    });
    const sourcePaths = collectBundleSourcePaths(bundle);

    syncActiveHotEntryMetadata();

    const openResult = openElectronicGroupTab(refs.tabsStateRef.current, {
      projectId: currentProjectId,
      groupId: bundle.groupId,
      projectTarget,
      fullPath: bundle.groupName,
      sourcePaths,
      cacheKey,
      groupOverride: targetOverride,
      activeGroup: matchedGroup,
      activeBundle: bundle,
    });

    if (!openResult.ok) {
      refs.onInfoNoticeRef.current?.(
        refs.tRef.current('electronic.tabLimitReachedNotice', {
          max: MAX_ELECTRONIC_TABS,
        }),
      );
      return false;
    }

    commitTabsState(openResult.state);
    refs.activeProjectTargetRef.current = projectTarget;
    setters.setFermiMode(openResult.tab.fermiOverride.mode);
    setters.setManualEFermi(openResult.tab.fermiOverride.manualEFermi);

    const hasDirtyInvalidated =
      sourcePaths.length > 0 &&
      (refs.electronicCacheGuardRef.current?.hasDirtyInvalidatedPath(sourcePaths) ?? false);
    if (hasDirtyInvalidated) {
      refs.hotCacheRef.current.delete(openResult.tab.id);
    }

    if (
      openResult.outcome === 'switched-existing' &&
      !bypassCache &&
      !hasDirtyInvalidated &&
      openResult.tab.status === 'ready'
    ) {
      const hotEntry = refs.hotCacheRef.current.get(openResult.tab.id);
      if (hotEntry) {
        refs.requestSeqRef.current += 1;
        refs.abortControllerRef.current?.abort();
        refs.abortControllerRef.current = null;
        hydrateHotCacheEntry(openResult.tab, hotEntry);
        return true;
      }
    }

    return await loadResolvedProjectBundle(
      bundle,
      matchedGroup,
      bypassCache,
      openResult.tab.id,
      targetOverride,
    );
  };

  const hydratePendingFolderTab: ElectronicGroupLoaderController['hydratePendingFolderTab'] =
    async (tabId, folderSource, options) => {
      const tab = refs.tabsStateRef.current.tabs.find((t) => t.id === tabId);
      if (!tab) return false;

      const bypassCache = Boolean(options?.bypassCache);
      const { bundle, group } = folderSource;
      const cacheKey = tab.cacheKey ?? '';
      const cacheSourcePaths = cacheKey ? [cacheKey] : [];

      unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
      refs.abortControllerRef.current?.abort();
      const controller = new AbortController();
      refs.abortControllerRef.current = controller;
      const reqSeq = ++refs.requestSeqRef.current;

      refs.statusRef.current = 'loading';
      setters.setStatus('loading');
      setters.setSourceMode('standalone');
      setters.setGroupId(null);
      setters.setGroupName(tab.fullPath);
      setters.setActiveGroup(group);
      setters.setActiveBundle(bundle);
      setters.setLoadedFromBinaryCache(false);
      setters.setNeedsHandleReconnect(false);
      setters.setErrorMessage(null);
      setters.setWarningMessages([]);
      setters.setUncachedFiles([]);
      setters.setProgress({
        active: true,
        phase: 'reading',
        fileName: tab.title,
        bytesRead: 0,
        totalBytes: null,
        percent: null,
      });

      commitTabsState(
        updateElectronicTab(refs.tabsStateRef.current, tab.id, {
          status: 'loading',
          activeGroup: group,
          activeBundle: bundle,
          errorMessage: null,
        }),
      );

      const pendingSessionMeta: ElectronicSessionMeta = {
        tabId: tab.id,
        projectId: null,
        sourceMode: 'standalone',
        groupId: null,
        groupName: tab.fullPath,
        activeGroup: group,
        activeBundle: bundle,
        activeProjectTarget: null,
        cacheKey: tab.cacheKey,
        sourcePaths: tab.sourcePaths,
      };

      const standaloneCacheOptions = {
        ...refs.electronicCacheOptionsRef.current,
        projectId: STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
      };

      if (!bypassCache && cacheKey) {
        const cacheResult = await tryReadGuardedElectronicCache({
          cacheKey,
          bypassCache: false,
          cacheSourcePaths: [],
          guard: undefined,
          cacheOptions: standaloneCacheOptions,
          isStale: () => isRequestStale(reqSeq, controller.signal),
        });
        if (cacheResult.status === 'aborted') return false;

        if (cacheResult.status === 'hit' && cacheResult.data) {
          let restoredUnfolded = null;
          let restoredUnfoldingDiagnostics: UnfoldingDiagnostics | null = null;
          const unfoldedKey = tab.unfoldingConfig?.unfoldedCacheKey ?? null;
          if (unfoldedKey) {
            const unfoldedHit = await tryReadGuardedUnfoldedCache({
              cacheKey: unfoldedKey,
              bypassCache: false,
              cacheSourcePaths: [],
              guard: undefined,
              cacheOptions: standaloneCacheOptions,
              isStale: () => isRequestStale(reqSeq, controller.signal),
            });
            if (unfoldedHit.status === 'aborted') return false;
            if (unfoldedHit.status === 'hit' && unfoldedHit.unfolded) {
              restoredUnfolded = unfoldedHit.unfolded;
              restoredUnfoldingDiagnostics =
                unfoldedHit.diagnostics ??
                deriveFallbackUnfoldingDiagnostics(unfoldedHit.unfolded);
            }
          }

          const cachedData = cacheResult.data;
          const cachedStash = createEmptyStash();
          if (cachedData.unfoldingKpointsMeta) {
            cachedStash.unfoldingKpointsMeta = cachedData.unfoldingKpointsMeta;
          }
          if (bundle.wavecar) {
            cachedStash.wavecarMeta = makeLoadedFileMeta('wavecar', bundle.wavecar.entry);
          }
          refs.stashRef.current = cachedStash;
          commitReadyPayload({
            targetTabId: tab.id,
            band: cachedData.band,
            projected: cachedData.projected,
            dos: cachedData.dos,
            unfoldedBand: restoredUnfolded,
            unfoldingDiagnostics: restoredUnfoldingDiagnostics,
            rawFermiInputs: buildRawFermiInputsFromCachedEntry(
              cachedData.fermi,
              cachedData.dos,
              bundle,
            ),
            structureFormula: cachedData.structureFormula ?? tab.structureFormula,
            loadedFromBinaryCache: true,
            needsHandleReconnect: false,
            loadedFiles:
              tab.loadedFiles.length > 0 ? tab.loadedFiles : buildLoadedFilesFromBundle(bundle),
            uncachedFiles: [],
            warnings: collectDosWarnings(cachedData.dos, refs.tRef.current),
            isSameGroup: false,
            nextGroupId: null,
            sessionMeta: pendingSessionMeta,
          });
          return true;
        }
      }

      const readResult = await readBundleFilesIntoStash({
        bundle,
        readNodeFileText: folderSource.readNodeFileText,
        readProjectFileTailText: folderSource.readProjectFileTailText,
        isStale: () => isRequestStale(reqSeq, controller.signal),
        onProgress: setters.setProgress,
        t: refs.tRef.current,
      });
      if (readResult.aborted) return false;

      // ADR-075: Attach lightweight WAVECAR metadata only (strictly 0 getFile() calls here).
      if (bundle.wavecar) {
        readResult.stash.wavecarMeta = makeLoadedFileMeta('wavecar', bundle.wavecar.entry);
      }

      refs.stashRef.current = readResult.stash;
      return await rebuildFromStash(
        reqSeq,
        controller.signal,
        readResult.uncached,
        readResult.warnings,
        cacheKey || null,
        {
          isSameGroup: false,
          nextGroupId: null,
          targetTabId: tab.id,
          cacheSourcePaths,
          cacheWriteStartEpoch: 0,
          cacheProjectId: STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
          sessionMeta: pendingSessionMeta,
          openFileStreamOverride: folderSource.openProjectFileStream,
          ...(folderSource.openProjectWorkerPayload
            ? { openWorkerPayloadOverride: folderSource.openProjectWorkerPayload }
            : {}),
        },
      );
    };

  const hydrateTabById: ElectronicGroupLoaderController['hydrateTabById'] = async (
    tabId,
    options,
  ) => {
    const tab = refs.tabsStateRef.current.tabs.find((t) => t.id === tabId);
    if (!tab) return false;

    const bypassCache = Boolean(options?.bypassCache);
    const hasDirtyInvalidated =
      tab.sourceMode === 'project' &&
      tab.sourcePaths.length > 0 &&
      (refs.electronicCacheGuardRef.current?.hasDirtyInvalidatedPath(tab.sourcePaths) ?? false);
    if (hasDirtyInvalidated) {
      refs.hotCacheRef.current.delete(tab.id);
    }

    if (!bypassCache && !hasDirtyInvalidated) {
      const hot = refs.hotCacheRef.current.get(tab.id);
      if (hot) {
        refs.requestSeqRef.current += 1;
        refs.abortControllerRef.current?.abort();
        refs.abortControllerRef.current = null;
        hydrateHotCacheEntry(tab, hot);
        return true;
      }
    }

    setters.setFermiMode(tab.fermiOverride.mode);
    setters.setManualEFermi(tab.fermiOverride.manualEFermi);

    // Cold project tab: transparent Cache-First IDB rehydration or disk fallback
    if (tab.sourceMode === 'project') {
      const index = refs.projectIndexRef.current;
      let matchedGroup: ElectronicGroup | null = null;
      let bundle: ResolvedElectronicBundle | null = null;

      if (index) {
        const target = tab.projectTarget;
        if (target?.kind === 'group') {
          matchedGroup =
            refs.effectiveGroupsRef.current.find((g) => g.id === target.groupId) ??
            null;
          if (matchedGroup) {
            bundle = resolveElectronicBundleForGroup(index, matchedGroup);
          }
        }
        if (!bundle && tab.groupId) {
          matchedGroup =
            refs.effectiveGroupsRef.current.find((g) => g.id === tab.groupId) ?? matchedGroup;
          if (matchedGroup) {
            bundle = resolveElectronicBundleForGroup(index, matchedGroup);
          }
        }
        if (!bundle && tab.projectTarget?.kind === 'node') {
          bundle = resolveElectronicBundle(index, tab.projectTarget.nodeId);
        }
        if (!bundle && tab.groupId) {
          bundle = resolveElectronicBundle(index, tab.groupId);
        }
      }

      if (!bundle) {
        bundle = tab.activeBundle;
        matchedGroup = matchedGroup ?? tab.activeGroup;
      }

      if (bundle) {
        refs.activeProjectTargetRef.current = tab.projectTarget;
        return await loadResolvedProjectBundle(
          bundle,
          matchedGroup,
          bypassCache,
          tab.id,
          tab.groupOverride,
        );
      }

      const errMsg = refs.tRef.current('runtime.electronicGroupNotFound');
      clearLoadedPayloadForError();
      refs.statusRef.current = 'error';
      setters.setSourceMode('project');
      setters.setGroupId(tab.groupId);
      setters.setGroupName(tab.fullPath);
      setters.setStatus('error');
      setters.setErrorMessage(errMsg);
      commitTabsState(
        updateElectronicTab(refs.tabsStateRef.current, tab.id, {
          status: 'error',
          errorMessage: errMsg,
        }),
      );
      return false;
    }

    // Cold standalone folder-batch tab: lazy on-demand hydration from retained handle/File reference
    const pendingFolderSource = refs.pendingFolderSourcesRef.current.get(tab.id);
    if (pendingFolderSource) {
      return await hydratePendingFolderTab(tab.id, pendingFolderSource, options);
    }

    // Cold standalone tab: transparent Cache-First rehydration from IndexedDB `electronic_cache`
    unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
    refs.abortControllerRef.current?.abort();
    const controller = new AbortController();
    refs.abortControllerRef.current = controller;
    const reqSeq = ++refs.requestSeqRef.current;

    refs.statusRef.current = 'loading';
    setters.setStatus('loading');
    setters.setSourceMode('standalone');
    setters.setGroupId(null);
    setters.setGroupName(tab.fullPath);
    setters.setActiveGroup(null);
    setters.setActiveBundle(null);
    setters.setErrorMessage(null);
    setters.setProgress({
      active: true,
      phase: 'reading',
      fileName: tab.title,
      bytesRead: 0,
      totalBytes: null,
      percent: null,
    });

    const standaloneCacheOptions = {
      ...refs.electronicCacheOptionsRef.current,
      projectId: STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
    };
    const standaloneCacheKey = tab.cacheKey ?? '';
    const cacheResult = await tryReadGuardedElectronicCache({
      cacheKey: standaloneCacheKey,
      bypassCache,
      cacheSourcePaths: [],
      guard: undefined,
      cacheOptions: standaloneCacheOptions,
      isStale: () => isRequestStale(reqSeq, controller.signal),
    });
    if (cacheResult.status === 'aborted') return false;

    let restoredStandaloneUnfolded = null;
    let restoredStandaloneUnfoldingDiagnostics: UnfoldingDiagnostics | null = null;
    const standaloneUnfoldedKey = tab.unfoldingConfig?.unfoldedCacheKey ?? null;
    if (standaloneUnfoldedKey && !bypassCache) {
      const unfoldedHit = await tryReadGuardedUnfoldedCache({
        cacheKey: standaloneUnfoldedKey,
        bypassCache: false,
        cacheSourcePaths: [],
        guard: undefined,
        cacheOptions: standaloneCacheOptions,
        isStale: () => isRequestStale(reqSeq, controller.signal),
      });
      if (unfoldedHit.status === 'aborted') return false;
      if (unfoldedHit.status === 'hit' && unfoldedHit.unfolded) {
        restoredStandaloneUnfolded = unfoldedHit.unfolded;
        restoredStandaloneUnfoldingDiagnostics =
          unfoldedHit.diagnostics ?? deriveFallbackUnfoldingDiagnostics(unfoldedHit.unfolded);
      }
    }

    if ((cacheResult.status === 'hit' && cacheResult.data) || restoredStandaloneUnfolded !== null) {
      const cachedData = cacheResult.status === 'hit' ? cacheResult.data ?? null : null;
      const rawFermiInputs = cachedData
        ? {
            siblingDoscar: null,
            siblingOutcar: null,
            localDoscar:
              cachedData.fermi?.source === 'local-doscar' && cachedData.fermi.eFermi !== null
                ? {
                    eFermi: cachedData.fermi.eFermi,
                    label: cachedData.fermi.sourceLabel ?? 'DOSCAR',
                  }
                : cachedData.dos
                  ? { eFermi: cachedData.dos.eFermi, label: 'DOSCAR' }
                  : null,
            localOutcar:
              cachedData.fermi?.source === 'local-outcar' && cachedData.fermi.eFermi !== null
                ? {
                    eFermi: cachedData.fermi.eFermi,
                    label: cachedData.fermi.sourceLabel ?? 'OUTCAR',
                  }
                : null,
          }
        : EMPTY_RAW_FERMI_INPUTS;
      const cachedStash = createEmptyStash();
      if (cachedData?.unfoldingKpointsMeta) {
        cachedStash.unfoldingKpointsMeta = cachedData.unfoldingKpointsMeta;
      }
      refs.stashRef.current = cachedStash;
      commitReadyPayload({
        targetTabId: tab.id,
        band: cachedData?.band ?? null,
        projected: cachedData?.projected ?? null,
        dos: cachedData?.dos ?? null,
        unfoldedBand: restoredStandaloneUnfolded,
        unfoldingDiagnostics: restoredStandaloneUnfoldingDiagnostics,
        rawFermiInputs,
        structureFormula: cachedData?.structureFormula ?? tab.structureFormula,
        loadedFromBinaryCache: true,
        needsHandleReconnect: false,
        loadedFiles: tab.loadedFiles,
        uncachedFiles: tab.uncachedFiles,
        warnings: collectDosWarnings(cachedData?.dos ?? null, refs.tRef.current),
        isSameGroup: false,
        nextGroupId: null,
        sessionMeta: {
          tabId: tab.id,
          projectId: null,
          sourceMode: 'standalone',
          groupId: null,
          groupName: tab.fullPath,
          activeGroup: null,
          activeBundle: null,
          activeProjectTarget: null,
          cacheKey: tab.cacheKey,
          sourcePaths: tab.sourcePaths,
        },
      });
      return true;
    }

    // Evicted from both RAM hot cache and IndexedDB (or IDB unavailable)
    const evictedMsg = refs.tRef.current('electronic.coldStandaloneEvictedNotice');
    clearLoadedPayloadForError();
    refs.statusRef.current = 'error';
    setters.setSourceMode('standalone');
    setters.setGroupId(null);
    setters.setGroupName(tab.fullPath);
    setters.setLoadedFiles(tab.loadedFiles);
    setters.setUncachedFiles([]);
    setters.setWarningMessages([]);
    setters.setProgress(IDLE_PROGRESS);
    setters.setStatus('error');
    setters.setErrorMessage(evictedMsg);
    commitTabsState(
      updateElectronicTab(refs.tabsStateRef.current, tab.id, {
        status: 'error',
        errorMessage: evictedMsg,
      }),
    );
    return false;
  };

  const loadElectronicFromGroup: ElectronicGroupLoaderController['loadElectronicFromGroup'] =
    async (groupOrId, loadOptions) => {
      const index = refs.projectIndexRef.current;
      if (!index) {
        failPreLoadError(refs.tRef.current('runtime.projectNoActive'));
        return false;
      }

      let targetGroup: ElectronicGroup | null = null;
      let resolvedOverride: ElectronicGroupOverride | null = null;
      if (typeof groupOrId === 'string') {
        targetGroup =
          refs.effectiveGroupsRef.current.find((g) => g.id === groupOrId) ?? null;
        resolvedOverride = refs.groupOverridesRef.current?.[groupOrId] ?? null;
      } else {
        const override = loadOptions?.ignoreStoredOverride
          ? undefined
          : refs.groupOverridesRef.current?.[groupOrId.id];
        resolvedOverride = override ?? null;
        targetGroup =
          override && !groupOrId.hasManualOverride
            ? applyManualGroupOverride(groupOrId, override, index)
            : groupOrId;
      }

      if (!targetGroup) {
        failPreLoadError(refs.tRef.current('runtime.electronicGroupNotFound'));
        return false;
      }

      const bundle = resolveElectronicBundleForGroup(index, targetGroup);
      if (!bundle || (!bundle.hasBand && !bundle.hasDos)) {
        failPreLoadError(refs.tRef.current('runtime.electronicGroupEmpty'));
        return false;
      }

      return await openAndLoadProjectBundle(
        bundle,
        targetGroup,
        { kind: 'group', groupId: targetGroup.id },
        Boolean(loadOptions?.bypassCache),
        resolvedOverride,
      );
    };

  const loadElectronicFromProjectNode: ElectronicGroupLoaderController['loadElectronicFromProjectNode'] =
    async (nodeId) => {
      const index = refs.projectIndexRef.current;
      if (!index) {
        failPreLoadError(refs.tRef.current('runtime.projectNoActive'));
        return false;
      }

      const matchedGroup = findMatchingGroupForNodeId(
        refs.effectiveGroupsRef.current,
        nodeId,
      );
      if (matchedGroup) {
        const groupBundle = resolveElectronicBundleForGroup(index, matchedGroup);
        if (groupBundle && (groupBundle.hasBand || groupBundle.hasDos)) {
          return await openAndLoadProjectBundle(
            groupBundle,
            matchedGroup,
            { kind: 'group', groupId: matchedGroup.id },
            false,
            refs.groupOverridesRef.current?.[matchedGroup.id] ?? null,
          );
        }
      }

      const bundle = resolveElectronicBundle(index, nodeId);
      if (!bundle || (!bundle.hasBand && !bundle.hasDos)) {
        failPreLoadError(refs.tRef.current('runtime.electronicFolderEmpty'));
        return false;
      }

      return await openAndLoadProjectBundle(
        bundle,
        null,
        { kind: 'node', nodeId },
        false,
        null,
      );
    };

  const reloadActiveElectronic: ElectronicGroupLoaderController['reloadActiveElectronic'] =
    async () => {
      unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
      const index = refs.projectIndexRef.current;
      const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
      const target = activeTab?.projectTarget ?? refs.activeProjectTargetRef.current;
      if (!index || !target) return false;

      if (activeTab) {
        refs.hotCacheRef.current.delete(activeTab.id);
      }

      if (target.kind === 'group') {
        const refreshedGroup =
          refs.effectiveGroupsRef.current.find((g) => g.id === target.groupId) ?? null;
        if (refreshedGroup) {
          return await loadElectronicFromGroup(refreshedGroup, { bypassCache: true });
        }
      }

      const fallbackNodeId = target.kind === 'node' ? target.nodeId : target.groupId;
      const bundle = resolveElectronicBundle(index, fallbackNodeId);
      if (!bundle || (!bundle.hasBand && !bundle.hasDos)) return false;
      return await openAndLoadProjectBundle(
        bundle,
        null,
        { kind: 'node', nodeId: fallbackNodeId },
        true,
        null,
      );
    };

  const cancelElectronicLoad: ElectronicGroupLoaderController['cancelElectronicLoad'] = () => {
    unfoldingActions?.abortInFlightUnfolding({ restoreCommitted: false });
    refs.requestSeqRef.current += 1;
    refs.abortControllerRef.current?.abort();
    refs.abortControllerRef.current = null;
    setters.setProgress(IDLE_PROGRESS);
    setters.setErrorMessage(null);

    const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
    const isUncommittedLoadingTab =
      activeTab !== null &&
      activeTab.status === 'loading' &&
      !refs.hotCacheRef.current.has(activeTab.id) &&
      activeTab.loadedFiles.length === 0 &&
      refs.activeLoadedTabIdRef.current !== activeTab.id;

    if (isUncommittedLoadingTab && activeTab) {
      const closed = closeElectronicTab(refs.tabsStateRef.current, activeTab.id);
      const prevCommittedId = refs.previousCommittedTabIdRef.current;
      const fallbackTab =
        (prevCommittedId
          ? closed.state.tabs.find((t) => t.id === prevCommittedId)
          : null) ??
        (closed.state.activeTabId
          ? closed.state.tabs.find((t) => t.id === closed.state.activeTabId)
          : null);

      if (fallbackTab) {
        const nextTabsState: ElectronicTabsState = {
          tabs: closed.state.tabs,
          tabGroups: closed.state.tabGroups,
          activeTabId: fallbackTab.id,
        };
        commitTabsState(nextTabsState);
        const hot = refs.hotCacheRef.current.get(fallbackTab.id);
        if (hot) {
          hydrateHotCacheEntry(fallbackTab, hot);
          return;
        }
        if (restoreCommittedSessionSnapshot()) return;
      } else {
        commitTabsState(closed.state);
        clearLoadedPayloadForError();
        resetEmptySessionMetadata('idle', null);
        return;
      }
    }

    if (restoreCommittedSessionSnapshot()) return;
    resetEmptySessionMetadata('idle', null);
  };

  return {
    syncActiveHotEntryMetadata,
    hydrateHotCacheEntry,
    hydrateTabById,
    hydratePendingFolderTab,
    restoreCommittedSessionSnapshot,
    rebuildFromStash,
    loadElectronicFromGroup,
    loadElectronicFromProjectNode,
    reloadActiveElectronic,
    cancelElectronicLoad,
  };
}
