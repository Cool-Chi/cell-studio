import { useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzeBandEdges,
  computeBandGap,
  resolveActiveSpinGap,
  resolveReferenceFermi,
  type BandEdgeAnalysisResult,
  type BandStructureData,
  type DosData,
  type ProjectedBandData,
  type UnfoldedBandData,
  type UnfoldingDiagnostics,
} from '../analysis/electronic';
import { useI18n } from '../i18n';
import type { ElectronicGroup, ResolvedElectronicBundle } from '../project';
import { createElectronicGroupLoaderController } from './electronic/electronicGroupLoader';
import {
  buildUnfoldedBandGapAdapter,
  collectBundleSourcePaths,
  createEmptyStash,
  extractAvailableOrbitals,
  extractSpeciesForChannels,
  resolveEffectiveElectronicGroups,
  resolveWorkspaceFermi,
} from './electronic/electronicLoadHelpers';
import {
  clampActiveGapPairIndex,
  deriveProjectionPresetMode,
  loadPersistedElectronicPlotPrefs,
  resolveElectronicPrefsStorage,
  resolveProjectionChannelsWithColors,
  writeMemorizedGapPairIndex,
} from './electronic/electronicPlotPrefs';
import { createElectronicSessionActionsController } from './electronic/electronicSessionActions';
import {
  createElectronicHotCachePool,
  createEmptyElectronicTabsState,
  getActiveElectronicTab,
  toElectronicTabDisplayItems,
  updateElectronicTab,
} from './electronic/electronicTabs';
import { createElectronicUnfoldingActionsController } from './electronic/electronicUnfoldingActions';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  EMPTY_RAW_FERMI_INPUTS,
  IDLE_PROGRESS,
  MAX_ELECTRONIC_HOT_CACHE,
  MAX_ELECTRONIC_TABS,
  type ActiveProjectTarget,
  type CommittedSessionSnapshot,
  type CommittedUnfoldingSnapshot,
  type ElectronicColorOverrides,
  type ElectronicFermiMode,
  type ElectronicFolderTabSource,
  type ElectronicHotCachePool,
  type ElectronicLoadedFileItem,
  type ElectronicParseProgress,
  type ElectronicPlotSettings,
  type ElectronicProjectionChannel,
  type ElectronicRawStash,
  type ElectronicSourceMode,
  type ElectronicTabUnfoldingConfig,
  type ElectronicTabsState,
  type ElectronicWorkspaceRuntimeContext,
  type ElectronicWorkspaceStatus,
  type PreviewContainerSize,
  type RawFermiInputs,
  type UnfoldingStatus,
  type UseElectronicWorkspaceOptions,
  type UseElectronicWorkspaceReturn,
} from './electronic/electronicWorkspaceTypes';
import type { ElectronicParserWorkerClient } from './electronic/electronicParserWorkerClient';
import type { BandUnfoldingWorkerClient } from './electronic/unfoldingWorkerClient';

export {
  computeBundleCacheKey,
  extractAvailableOrbitals,
  extractSpeciesForChannels,
} from './electronic/electronicLoadHelpers';
export {
  applyElectronicChannelColorOverride,
  applyLockedColorOverrides,
  applyLockEnergyWindowToggle,
  applyProjectionPresetToChannels,
  buildFullCandidateChannels,
  clampActiveGapPairIndex,
  clearGapPairMemory,
  clearPersistedElectronicPlotPrefs,
  deriveProjectionPresetMode,
  extractAvailableMainShells,
  extractPersistedElectronicPlotPrefs,
  isElectronicColorOverridesEmpty,
  loadGapPairMemoryMap,
  loadPersistedElectronicPlotPrefs,
  MAX_ENERGY_AXIS_TITLE_OVERRIDE_LENGTH,
  readMemorizedGapPairIndex,
  resolveElectronicChannelColor,
  resolveElectronicChannelCustomOverride,
  resolvePlotSettingsForGroupSwitch,
  resolvePlotSettingsForTabSwitch,
  sanitizeElectronicPlotSettingsPatch,
  sanitizeEnergyAxisTitleOverride,
  sanitizeLegendPosition,
  sanitizePersistedElectronicPlotPrefs,
  savePersistedElectronicPlotPrefs,
  snapshotEffectiveProjectionColors,
  syncProjectionChannelsList,
  UNIVERSAL_ELECTRONIC_PALETTE,
  writeMemorizedGapPairIndex,
  type ResolvePlotSettingsForTabSwitchOptions,
} from './electronic/electronicPlotPrefs';
export {
  addElectronicTabToGroup,
  buildStandaloneElectronicCacheKey,
  closeElectronicTab,
  createElectronicHotCachePool,
  createElectronicTabGroup,
  createEmptyElectronicTabsState,
  ELECTRONIC_TAB_GROUP_ADAPTER,
  findElectronicTabByProjectGroup,
  formatElectronicLeafTitle,
  generateElectronicTabId,
  getActiveElectronicTab,
  openElectronicGroupTab,
  openFolderBatchElectronicTabs,
  openStandaloneElectronicTab,
  recolorElectronicTabGroup,
  removeElectronicTabFromGroup,
  renameElectronicTabGroup,
  reorderElectronicTabs,
  resolveStandaloneDropAction,
  STANDALONE_ELECTRONIC_CACHE_KEY_PREFIX,
  switchElectronicTab,
  toElectronicTabDisplayItems,
  toggleElectronicTabGroupCollapsed,
  ungroupElectronicTabGroup,
  updateElectronicTab,
  type CloseElectronicTabResult,
  type OpenElectronicGroupTabInput,
  type OpenElectronicTabOutcome,
  type OpenElectronicTabResult,
  type OpenFolderBatchElectronicTabInput,
  type OpenFolderBatchElectronicTabsResult,
  type OpenStandaloneElectronicTabInput,
  type StandaloneDropRoutingAction,
} from './electronic/electronicTabs';
export {
  planElectronicFolderBatch,
  type PlanElectronicFolderBatchResult,
  type PlannedElectronicFolderTab,
} from './electronic/electronicFolderBatch';
export {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  DEFAULT_ELECTRONIC_TAB_FERMI_OVERRIDE,
  ELECTRONIC_GAP_PAIR_MEMORY_STORAGE_KEY,
  ELECTRONIC_PLOT_PREFS_STORAGE_KEY,
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  MAX_ELECTRONIC_GAP_PAIR_MEMORY_ENTRIES,
  MAX_ELECTRONIC_HOT_CACHE,
  MAX_ELECTRONIC_TABS,
  STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
} from './electronic/electronicWorkspaceTypes';
export {
  classifyUnfoldingErrorMessage,
  type UnfoldingErrorGuidanceKind,
} from './electronic/electronicUnfoldingActions';
export type {
  ElectronicColorOverrides,
  ElectronicFermiMode,
  ElectronicFileRoleKey,
  ElectronicFolderInput,
  ElectronicFolderTabSource,
  ElectronicHotCacheEntry,
  ElectronicHotCachePool,
  ElectronicLoadedFileItem,
  ElectronicParseProgress,
  ElectronicPlotSettings,
  ElectronicProjectionChannel,
  ElectronicSourceMode,
  ElectronicTab,
  ElectronicTabDisplayItem,
  ElectronicTabFermiOverride,
  ElectronicTabsState,
  ElectronicTabSourceMode,
  ElectronicTabUnfoldingConfig,
  ElectronicWorkspaceStatus,
  LoadStandaloneElectronicOptions,
  PersistedElectronicPlotPrefs,
  ProjectionPresetMode,
  ResolvedElectronicProjectionChannel,
  RestoreElectronicTabsOptions,
  RunBandUnfoldingInput,
  UnfoldingKPathSpec,
  UnfoldingStatus,
  UseElectronicWorkspaceOptions,
  UseElectronicWorkspaceReturn,
} from './electronic/electronicWorkspaceTypes';
export type { BandEdgeAnalysisResult, UnfoldingDiagnostics } from '../analysis/electronic';

function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/**
 * Dual-track multi-tab electronic structure workspace hook (M10 + v1.2 Phase 4).
 *
 * - Track 1: Project tree cross-directory automatic pairing + up to 12 pinned electronic tabs.
 * - Track 2: Standalone file drop / incremental supplement merging (Q1 '+' new tab & Q3 coexistence).
 * - 4-slot RAM LRU hot cache pool with transparent IndexedDB `electronic_cache` Cache-First rehydration.
 * - Live M9.5 palette linkage via `resolveEffectiveElementColor`.
 */
export function useElectronicWorkspace(
  options: UseElectronicWorkspaceOptions,
): UseElectronicWorkspaceReturn {
  const { t } = useI18n();
  const {
    projectIndex,
    readNodeFileText,
    readProjectFileTailText,
    openProjectFileStream,
    openProjectWorkerPayload,
    openProjectBinarySource,
    resolveEffectiveElementColor,
    electronicGroups: providedElectronicGroups,
    groupOverrides,
    electronicCacheGuard,
    isHandleMounted = false,
    mountedHandleKind = null,
    handlePermission = 'none',
    electronicCacheOptions,
    disablePersistentElectronicCache = false,
    plotPrefsStorage,
    parserWorkerFactory,
    forceParserFallback = false,
    unfoldingWorkerFactory,
    forceUnfoldingFallback = false,
    onInfoNotice,
  } = options;

  const tRef = useLatestRef(t);
  const onInfoNoticeRef = useLatestRef(onInfoNotice);
  const plotPrefsStorageRef = useLatestRef(plotPrefsStorage);
  const projectIndexRef = useLatestRef(projectIndex);
  const readNodeFileTextRef = useLatestRef(readNodeFileText);
  const readProjectFileTailTextRef = useLatestRef(readProjectFileTailText);
  const openProjectFileStreamRef = useLatestRef(openProjectFileStream);
  const openProjectWorkerPayloadRef = useLatestRef(openProjectWorkerPayload);
  const openProjectBinarySourceRef = useLatestRef(openProjectBinarySource);
  const parserWorkerFactoryRef = useLatestRef(parserWorkerFactory);
  const forceParserFallbackRef = useLatestRef(forceParserFallback);
  const unfoldingWorkerFactoryRef = useLatestRef(unfoldingWorkerFactory);
  const forceUnfoldingFallbackRef = useLatestRef(forceUnfoldingFallback);
  const isHandleMountedRef = useLatestRef(isHandleMounted);
  const mountedHandleKindRef = useLatestRef(mountedHandleKind);
  const handlePermissionRef = useLatestRef(handlePermission);
  const electronicCacheOptionsRef = useLatestRef(electronicCacheOptions);
  const electronicCacheGuardRef = useLatestRef(electronicCacheGuard);
  const disablePersistentElectronicCacheRef = useLatestRef(
    disablePersistentElectronicCache,
  );
  const groupOverridesRef = useLatestRef(groupOverrides);

  const effectiveGroups = useMemo(
    () => resolveEffectiveElectronicGroups(projectIndex, providedElectronicGroups, groupOverrides),
    [projectIndex, providedElectronicGroups, groupOverrides],
  );
  const effectiveGroupsRef = useLatestRef(effectiveGroups);

  const [tabsState, setTabsState] = useState<ElectronicTabsState>(() =>
    createEmptyElectronicTabsState(),
  );
  const tabsStateRef = useRef<ElectronicTabsState>(tabsState);
  tabsStateRef.current = tabsState;

  const [status, setStatus] = useState<ElectronicWorkspaceStatus>('idle');
  const [sourceMode, setSourceMode] = useState<ElectronicSourceMode>('none');
  const [groupId, setGroupId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState<string | null>(null);
  const [structureFormula, setStructureFormula] = useState<string | null>(null);
  const [activeGroup, setActiveGroup] = useState<ElectronicGroup | null>(null);
  const [activeBundle, setActiveBundle] = useState<ResolvedElectronicBundle | null>(null);
  const [loadedFromBinaryCache, setLoadedFromBinaryCache] = useState(false);
  const [needsHandleReconnect, setNeedsHandleReconnect] = useState(false);
  const [loadedFiles, setLoadedFiles] = useState<readonly ElectronicLoadedFileItem[]>([]);
  const [uncachedFiles, setUncachedFiles] = useState<readonly ElectronicLoadedFileItem[]>([]);
  const [progress, setProgress] = useState<ElectronicParseProgress>(IDLE_PROGRESS);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [warningMessages, setWarningMessages] = useState<readonly string[]>([]);

  const [bandData, setBandData] = useState<BandStructureData | null>(null);
  const [projectedBand, setProjectedBand] = useState<ProjectedBandData | null>(null);
  const [dosData, setDosData] = useState<DosData | null>(null);
  const [unfoldedBand, setUnfoldedBand] = useState<UnfoldedBandData | null>(null);
  const [unfoldingStatus, setUnfoldingStatus] = useState<UnfoldingStatus>('idle');
  const [unfoldingError, setUnfoldingError] = useState<string | null>(null);
  const [unfoldingConfig, setUnfoldingConfigState] =
    useState<ElectronicTabUnfoldingConfig | null>(null);
  const [unfoldingDiagnostics, setUnfoldingDiagnostics] =
    useState<UnfoldingDiagnostics | null>(null);

  const [fermiMode, setFermiModeState] = useState<ElectronicFermiMode>('auto');
  const [manualEFermi, setManualEFermiState] = useState<number | null>(null);
  const [rawFermiInputs, setRawFermiInputs] = useState<RawFermiInputs>(
    EMPTY_RAW_FERMI_INPUTS,
  );

  const [channelsState, setChannelsState] = useState<
    readonly ElectronicProjectionChannel[]
  >([]);
  const [colorOverrides, setColorOverrides] = useState<ElectronicColorOverrides>(
    EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  );
  const [plotSettings, setPlotSettings] = useState<ElectronicPlotSettings>(() => ({
    ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
    ...loadPersistedElectronicPlotPrefs(resolveElectronicPrefsStorage(plotPrefsStorage)),
  }));
  const plotSettingsRef = useLatestRef(plotSettings);
  const resolveEffectiveElementColorRef = useLatestRef(resolveEffectiveElementColor);
  const lockedColorOverridesRef = useRef<ElectronicColorOverrides>(
    EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  );
  const lockSnapshotPendingRef = useRef<boolean>(plotSettings.lockProjectionColors);

  const [previewContainerSize, setPreviewContainerSizeState] =
    useState<PreviewContainerSize | null>(null);

  const hotCacheRef = useRef<ElectronicHotCachePool>(
    createElectronicHotCachePool(MAX_ELECTRONIC_HOT_CACHE),
  );
  const pendingFolderSourcesRef = useRef<Map<string, ElectronicFolderTabSource>>(new Map());
  const activeLoadedTabIdRef = useRef<string | null>(null);
  const previousCommittedTabIdRef = useRef<string | null>(null);
  const stashRef = useRef<ElectronicRawStash>(createEmptyStash());
  const loadedGroupIdRef = useRef<string | null>(null);
  const activeProjectTargetRef = useRef<ActiveProjectTarget | null>(null);
  const committedSessionSnapshotRef = useRef<CommittedSessionSnapshot | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const parserWorkerClientRef = useRef<ElectronicParserWorkerClient | null>(null);
  const unfoldingAbortControllerRef = useRef<AbortController | null>(null);
  const unfoldingSeqRef = useRef(0);
  const unfoldingWorkerClientRef = useRef<BandUnfoldingWorkerClient | null>(null);
  const committedUnfoldingSnapshotRef = useRef<CommittedUnfoldingSnapshot | null>(null);

  // Abort any in-flight parser / band unfolding Workers and release retained folder refs on unmount
  useEffect(() => {
    const folderSources = pendingFolderSourcesRef.current;
    return () => {
      abortControllerRef.current?.abort();
      parserWorkerClientRef.current?.dispose();
      parserWorkerClientRef.current = null;
      unfoldingAbortControllerRef.current?.abort();
      unfoldingWorkerClientRef.current?.dispose();
      unfoldingWorkerClientRef.current = null;
      folderSources.clear();
    };
  }, []);

  const activeSourcePaths = useMemo<readonly string[]>(() => {
    if (sourceMode !== 'project') return [];
    const base = collectBundleSourcePaths(activeBundle);
    const wavecarPaths = [
      activeBundle?.wavecar?.entry.relativePath,
      unfoldingConfig?.wavecarPath,
    ].filter((p): p is string => Boolean(p && p.trim().length > 0));
    if (wavecarPaths.length === 0) return base;
    const seen = new Set(base);
    const next = [...base];
    for (const p of wavecarPaths) {
      if (!seen.has(p)) {
        seen.add(p);
        next.push(p);
      }
    }
    return next;
  }, [sourceMode, activeBundle, unfoldingConfig?.wavecarPath]);

  const availableSpecies = useMemo(
    () => extractSpeciesForChannels(projectedBand, dosData),
    [projectedBand, dosData],
  );
  const availableOrbitals = useMemo(
    () => extractAvailableOrbitals(projectedBand, dosData),
    [projectedBand, dosData],
  );

  // When unfolded view is active and unfolded data is ready, evaluate band gap on
  // the primitive k-path with Popescu-Zunger spectral weights to filter ghost states.
  const useUnfoldedForGap = plotSettings.showUnfolded && unfoldedBand !== null;
  const effectiveBandForGap = useMemo(
    () => (useUnfoldedForGap ? buildUnfoldedBandGapAdapter(unfoldedBand) : bandData),
    [useUnfoldedForGap, unfoldedBand, bandData],
  );
  const gapOptions = useMemo(
    () =>
      useUnfoldedForGap
        ? {
            spectralWeightsUp: unfoldedBand.weightsUp,
            spectralWeightsDown: unfoldedBand.weightsDown,
            minSpectralWeight: plotSettings.unfoldMinWeight,
          }
        : undefined,
    [useUnfoldedForGap, unfoldedBand, plotSettings.unfoldMinWeight],
  );

  // Compute preliminary band gap to obtain VBM energy when user selects `vbm` Fermi mode
  const autoFermiForGap = useMemo(() => {
    const resolved = resolveReferenceFermi({ ...rawFermiInputs, preferredMode: 'auto' });
    if (resolved.eFermi !== null) return resolved;
    if (useUnfoldedForGap && unfoldedBand.eFermiFromWavecar !== null) {
      return {
        eFermi: unfoldedBand.eFermiFromWavecar,
        source: 'local-outcar' as const,
        sourceLabel: unfoldingConfig?.wavecarPath ?? 'WAVECAR',
        nonScfWarning: false,
      };
    }
    return resolved;
  }, [rawFermiInputs, useUnfoldedForGap, unfoldedBand, unfoldingConfig?.wavecarPath]);

  const preliminaryBandGap = useMemo(
    () =>
      effectiveBandForGap
        ? computeBandGap(effectiveBandForGap, autoFermiForGap.eFermi, gapOptions)
        : null,
    [effectiveBandForGap, autoFermiForGap.eFermi, gapOptions],
  );
  const resolvedFermi = useMemo(() => {
    const resolved = resolveWorkspaceFermi(
      rawFermiInputs,
      preliminaryBandGap?.overall.vbm?.energy ?? null,
      manualEFermi,
      fermiMode,
    );
    if (
      resolved.eFermi === null &&
      fermiMode === 'auto' &&
      autoFermiForGap.eFermi !== null
    ) {
      return autoFermiForGap;
    }
    return resolved;
  }, [rawFermiInputs, preliminaryBandGap, manualEFermi, fermiMode, autoFermiForGap]);
  const bandGap = useMemo(() => {
    if (!effectiveBandForGap) return null;
    const effectiveGapOptions =
      fermiMode === 'manual'
        ? { ...gapOptions, method: 'fermi' as const }
        : gapOptions;
    return computeBandGap(
      effectiveBandForGap,
      resolvedFermi.eFermi,
      effectiveGapOptions,
    );
  }, [effectiveBandForGap, resolvedFermi.eFermi, fermiMode, gapOptions]);

  // Independent memo strictly decoupled from plotting sliders (energyWindow, dosSmearing, lineWidth).
  const bandEdgeAnalysis = useMemo<BandEdgeAnalysisResult | null>(() => {
    if (!effectiveBandForGap || !bandGap) return null;
    return analyzeBandEdges({
      bandData: effectiveBandForGap,
      bandGap,
      projectedBand,
      unfoldedBand,
      showUnfolded: useUnfoldedForGap,
      spinDisplay: plotSettings.spinDisplay,
      activeGapPairIndex: plotSettings.activeGapPairIndex,
    });
  }, [
    effectiveBandForGap,
    projectedBand,
    unfoldedBand,
    useUnfoldedForGap,
    bandGap,
    plotSettings.spinDisplay,
    plotSettings.activeGapPairIndex,
  ]);

  const statusRef = useLatestRef(status);
  const sourceModeRef = useLatestRef(sourceMode);
  const groupIdRef = useLatestRef(groupId);
  const groupNameRef = useLatestRef(groupName);
  const activeGroupRef = useLatestRef(activeGroup);
  const activeBundleRef = useLatestRef(activeBundle);
  const bandDataRef = useLatestRef(bandData);
  const projectedBandRef = useLatestRef(projectedBand);
  const dosDataRef = useLatestRef(dosData);
  const unfoldedBandRef = useLatestRef(unfoldedBand);
  const unfoldingStatusRef = useLatestRef(unfoldingStatus);
  const unfoldingErrorRef = useLatestRef(unfoldingError);
  const unfoldingConfigRef = useLatestRef(unfoldingConfig);
  const unfoldingDiagnosticsRef = useLatestRef(unfoldingDiagnostics);
  const rawFermiInputsRef = useLatestRef(rawFermiInputs);
  const structureFormulaRef = useLatestRef(structureFormula);
  const channelsStateRef = useLatestRef(channelsState);
  const colorOverridesRef = useLatestRef(colorOverrides);
  const bandGapRef = useLatestRef(bandGap);
  const loadedFilesRef = useLatestRef(loadedFiles);
  const uncachedFilesRef = useLatestRef(uncachedFiles);
  const availableSpeciesRef = useLatestRef(availableSpecies);
  const availableOrbitalsRef = useLatestRef(availableOrbitals);

  // Live M9.5 palette linkage + two-tier custom override resolution
  const projectionChannels = useMemo(
    () =>
      resolveProjectionChannelsWithColors(
        channelsState,
        colorOverrides,
        resolveEffectiveElementColor,
      ),
    [channelsState, colorOverrides, resolveEffectiveElementColor],
  );
  const activeProjectionPresetMode = useMemo(
    () => deriveProjectionPresetMode(channelsState, availableOrbitals),
    [channelsState, availableOrbitals],
  );

  const electronicTabs = useMemo(
    () => toElectronicTabDisplayItems(tabsState),
    [tabsState],
  );
  const electronicTabGroups = tabsState.tabGroups;
  const activeElectronicTabId = tabsState.activeTabId;
  const canAddElectronicTab = tabsState.tabs.length < MAX_ELECTRONIC_TABS;

  // Safeguard restored activeGapPairIndex against resolved bandGap.degeneratePairs.length
  // strictly outside any React setState updater (ADR-067).
  useEffect(() => {
    const activeGap = resolveActiveSpinGap(bandGap, plotSettings.spinDisplay);
    if (!activeGap) return;
    const clampedIdx = clampActiveGapPairIndex(
      plotSettings.activeGapPairIndex,
      activeGap.degeneratePairs.length,
    );
    if (clampedIdx === plotSettings.activeGapPairIndex) return;

    const nextPlotSettings: ElectronicPlotSettings = {
      ...plotSettingsRef.current,
      activeGapPairIndex: clampedIdx,
    };
    plotSettingsRef.current = nextPlotSettings;
    setPlotSettings(nextPlotSettings);

    const activeTab = getActiveElectronicTab(tabsStateRef.current);
    if (activeTab && activeTab.activeGapPairIndex !== clampedIdx) {
      const nextTabs = updateElectronicTab(tabsStateRef.current, activeTab.id, {
        activeGapPairIndex: clampedIdx,
      });
      tabsStateRef.current = nextTabs;
      setTabsState(nextTabs);
    }
    const cacheKey =
      activeTab?.cacheKey ?? committedSessionSnapshotRef.current?.cacheKey ?? null;
    if (cacheKey) {
      writeMemorizedGapPairIndex(
        cacheKey,
        clampedIdx,
        resolveElectronicPrefsStorage(plotPrefsStorageRef.current),
      );
    }
  }, [
    bandGap,
    plotSettings.spinDisplay,
    plotSettings.activeGapPairIndex,
    activeElectronicTabId,
    plotSettingsRef,
    plotPrefsStorageRef,
  ]);

  // Strictly ref-only + useState-setter context: never captures raw props, options, i18n, or state values.
  const controllers = useMemo(() => {
    const runtimeCtx: ElectronicWorkspaceRuntimeContext = {
      refs: {
        tRef,
        onInfoNoticeRef,
        plotPrefsStorageRef,
        projectIndexRef,
        readNodeFileTextRef,
        readProjectFileTailTextRef,
        openProjectFileStreamRef,
        openProjectWorkerPayloadRef,
        openProjectBinarySourceRef,
        parserWorkerFactoryRef,
        forceParserFallbackRef,
        parserWorkerClientRef,
        unfoldingWorkerFactoryRef,
        forceUnfoldingFallbackRef,
        isHandleMountedRef,
        mountedHandleKindRef,
        handlePermissionRef,
        electronicCacheOptionsRef,
        electronicCacheGuardRef,
        disablePersistentElectronicCacheRef,
        groupOverridesRef,
        effectiveGroupsRef,
        plotSettingsRef,
        tabsStateRef,
        hotCacheRef,
        pendingFolderSourcesRef,
        activeLoadedTabIdRef,
        previousCommittedTabIdRef,
        stashRef,
        loadedGroupIdRef,
        activeProjectTargetRef,
        committedSessionSnapshotRef,
        abortControllerRef,
        requestSeqRef,
        unfoldingAbortControllerRef,
        unfoldingSeqRef,
        unfoldingWorkerClientRef,
        committedUnfoldingSnapshotRef,
        statusRef,
        sourceModeRef,
        groupIdRef,
        groupNameRef,
        activeGroupRef,
        activeBundleRef,
        bandDataRef,
        projectedBandRef,
        dosDataRef,
        unfoldedBandRef,
        unfoldingStatusRef,
        unfoldingErrorRef,
        unfoldingConfigRef,
        unfoldingDiagnosticsRef,
        rawFermiInputsRef,
        structureFormulaRef,
        channelsStateRef,
        colorOverridesRef,
        resolveEffectiveElementColorRef,
        lockedColorOverridesRef,
        lockSnapshotPendingRef,
        bandGapRef,
        loadedFilesRef,
        uncachedFilesRef,
        availableSpeciesRef,
        availableOrbitalsRef,
      },
      setters: {
        setTabsState,
        setStatus,
        setSourceMode,
        setGroupId,
        setGroupName,
        setStructureFormula,
        setActiveGroup,
        setActiveBundle,
        setLoadedFromBinaryCache,
        setNeedsHandleReconnect,
        setLoadedFiles,
        setUncachedFiles,
        setProgress,
        setErrorMessage,
        setWarningMessages,
        setBandData,
        setProjectedBand,
        setDosData,
        setUnfoldedBand,
        setUnfoldingStatus,
        setUnfoldingError,
        setUnfoldingConfig: setUnfoldingConfigState,
        setUnfoldingDiagnostics,
        setFermiMode: setFermiModeState,
        setManualEFermi: setManualEFermiState,
        setRawFermiInputs,
        setChannelsState,
        setColorOverrides,
        setPlotSettings,
        setPreviewContainerSizeState,
      },
    };
    const unfoldingActions = createElectronicUnfoldingActionsController(runtimeCtx);
    const groupLoader = createElectronicGroupLoaderController(runtimeCtx, unfoldingActions);
    const sessionActions = createElectronicSessionActionsController(
      runtimeCtx,
      groupLoader,
      unfoldingActions,
    );
    return { groupLoader, sessionActions, unfoldingActions };
  }, []);

  return useMemo(
    () => ({
      status,
      sourceMode,
      groupId,
      groupName,
      structureFormula,
      activeGroup,
      activeBundle,
      activeSourcePaths,
      loadedFromBinaryCache,
      needsHandleReconnect,
      loadedFiles,
      uncachedFiles,
      progress,
      errorMessage,
      warningMessages,
      bandData,
      projectedBand,
      dosData,
      unfoldedBand,
      unfoldingStatus,
      unfoldingError,
      unfoldingConfig,
      unfoldingDiagnostics,
      bandGap,
      bandEdgeAnalysis,
      fermiMode,
      setFermiMode: controllers.sessionActions.setFermiMode,
      manualEFermi,
      setManualEFermi: controllers.sessionActions.setManualEFermi,
      resolvedFermi,
      availableSpecies,
      availableOrbitals,
      projectionChannels,
      activeProjectionPresetMode,
      electronicTabs,
      electronicTabGroups,
      activeElectronicTabId,
      canAddElectronicTab,
      switchElectronicTab: controllers.sessionActions.switchElectronicTab,
      closeElectronicTab: controllers.sessionActions.closeElectronicTab,
      reorderElectronicTabs: controllers.sessionActions.reorderElectronicTabs,
      createElectronicTabGroup: controllers.sessionActions.createElectronicTabGroup,
      addElectronicTabToGroup: controllers.sessionActions.addElectronicTabToGroup,
      removeElectronicTabFromGroup: controllers.sessionActions.removeElectronicTabFromGroup,
      toggleElectronicTabGroupCollapsed:
        controllers.sessionActions.toggleElectronicTabGroupCollapsed,
      renameElectronicTabGroup: controllers.sessionActions.renameElectronicTabGroup,
      recolorElectronicTabGroup: controllers.sessionActions.recolorElectronicTabGroup,
      ungroupElectronicTabGroup: controllers.sessionActions.ungroupElectronicTabGroup,
      ensureActiveTabHydrated: controllers.sessionActions.ensureActiveTabHydrated,
      captureTabsState: controllers.sessionActions.captureTabsState,
      restoreTabsState: controllers.sessionActions.restoreTabsState,
      invalidateHotCacheByPaths: controllers.sessionActions.invalidateHotCacheByPaths,
      evictHotCacheForProject: controllers.sessionActions.evictHotCacheForProject,
      loadElectronicFromProjectNode: controllers.groupLoader.loadElectronicFromProjectNode,
      loadElectronicFromGroup: controllers.groupLoader.loadElectronicFromGroup,
      reloadActiveElectronic: controllers.groupLoader.reloadActiveElectronic,
      loadStandaloneElectronicFiles: controllers.sessionActions.loadStandaloneElectronicFiles,
      loadElectronicFolder: controllers.sessionActions.loadElectronicFolder,
      runBandUnfolding: controllers.unfoldingActions.runBandUnfolding,
      cancelBandUnfolding: controllers.unfoldingActions.cancelBandUnfolding,
      clearBandUnfolding: controllers.unfoldingActions.clearBandUnfolding,
      attachStandaloneWavecar: controllers.unfoldingActions.attachStandaloneWavecar,
      setUnfoldingConfig: controllers.unfoldingActions.setUnfoldingConfig,
      setUnfoldingGammaHalfAxis: controllers.unfoldingActions.setUnfoldingGammaHalfAxis,
      cancelElectronicLoad: controllers.groupLoader.cancelElectronicLoad,
      clearElectronicWorkspace: controllers.sessionActions.clearElectronicWorkspace,
      toggleProjectionChannel: controllers.sessionActions.toggleProjectionChannel,
      addProjectionChannel: controllers.sessionActions.addProjectionChannel,
      removeProjectionChannel: controllers.sessionActions.removeProjectionChannel,
      setProjectionChannelColor: controllers.sessionActions.setProjectionChannelColor,
      resetProjectionChannelColors: controllers.sessionActions.resetProjectionChannelColors,
      applyProjectionPreset: controllers.sessionActions.applyProjectionPreset,
      setLockProjectionColors: controllers.sessionActions.setLockProjectionColors,
      plotSettings,
      updatePlotSettings: controllers.sessionActions.updatePlotSettings,
      cycleGapMarkerPair: controllers.sessionActions.cycleGapMarkerPair,
      resetPlotSettings: controllers.sessionActions.resetPlotSettings,
      previewContainerSize,
      setPreviewContainerSize: controllers.sessionActions.setPreviewContainerSize,
    }),
    [
      status, sourceMode, groupId, groupName, structureFormula,
      activeGroup, activeBundle, activeSourcePaths,
      loadedFromBinaryCache, needsHandleReconnect, loadedFiles, uncachedFiles,
      progress, errorMessage, warningMessages,
      bandData, projectedBand, dosData,
      unfoldedBand, unfoldingStatus, unfoldingError, unfoldingConfig, unfoldingDiagnostics,
      bandGap, bandEdgeAnalysis,
      fermiMode, manualEFermi, resolvedFermi,
      availableSpecies, availableOrbitals, projectionChannels, activeProjectionPresetMode,
      electronicTabs, electronicTabGroups, activeElectronicTabId, canAddElectronicTab,
      controllers, plotSettings, previewContainerSize,
    ],
  );
}
