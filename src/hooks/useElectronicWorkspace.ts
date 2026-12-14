import { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeBandGap,
  resolveReferenceFermi,
  type BandStructureData,
  type DosData,
  type ProjectedBandData,
} from '../analysis/electronic';
import { useI18n } from '../i18n';
import type { ElectronicGroup, ResolvedElectronicBundle } from '../project';
import { createElectronicGroupLoaderController } from './electronic/electronicGroupLoader';
import {
  collectBundleSourcePaths,
  createEmptyStash,
  extractAvailableOrbitals,
  extractSpeciesForChannels,
  resolveEffectiveElectronicGroups,
  resolveWorkspaceFermi,
} from './electronic/electronicLoadHelpers';
import {
  loadPersistedElectronicPlotPrefs,
  resolveElectronicPrefsStorage,
  resolveProjectionChannelsWithColors,
} from './electronic/electronicPlotPrefs';
import { createElectronicSessionActionsController } from './electronic/electronicSessionActions';
import {
  createElectronicHotCachePool,
  createEmptyElectronicTabsState,
  toElectronicTabDisplayItems,
} from './electronic/electronicTabs';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  EMPTY_RAW_FERMI_INPUTS,
  IDLE_PROGRESS,
  MAX_ELECTRONIC_HOT_CACHE,
  MAX_ELECTRONIC_TABS,
  type ActiveProjectTarget,
  type CommittedSessionSnapshot,
  type ElectronicColorOverrides,
  type ElectronicFermiMode,
  type ElectronicHotCachePool,
  type ElectronicLoadedFileItem,
  type ElectronicParseProgress,
  type ElectronicPlotSettings,
  type ElectronicProjectionChannel,
  type ElectronicRawStash,
  type ElectronicSourceMode,
  type ElectronicTabsState,
  type ElectronicWorkspaceRuntimeContext,
  type ElectronicWorkspaceStatus,
  type PreviewContainerSize,
  type RawFermiInputs,
  type UseElectronicWorkspaceOptions,
  type UseElectronicWorkspaceReturn,
} from './electronic/electronicWorkspaceTypes';

export { computeBundleCacheKey } from './electronic/electronicLoadHelpers';
export {
  applyElectronicChannelColorOverride,
  applyLockEnergyWindowToggle,
  clearPersistedElectronicPlotPrefs,
  extractPersistedElectronicPlotPrefs,
  loadPersistedElectronicPlotPrefs,
  resolveElectronicChannelColor,
  resolveElectronicChannelCustomOverride,
  resolvePlotSettingsForGroupSwitch,
  resolvePlotSettingsForTabSwitch,
  sanitizePersistedElectronicPlotPrefs,
  savePersistedElectronicPlotPrefs,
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
  type OpenStandaloneElectronicTabInput,
  type StandaloneDropRoutingAction,
} from './electronic/electronicTabs';
export {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  DEFAULT_ELECTRONIC_TAB_FERMI_OVERRIDE,
  ELECTRONIC_PLOT_PREFS_STORAGE_KEY,
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  MAX_ELECTRONIC_HOT_CACHE,
  MAX_ELECTRONIC_TABS,
  STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
} from './electronic/electronicWorkspaceTypes';
export type {
  ElectronicColorOverrides,
  ElectronicFermiMode,
  ElectronicFileRoleKey,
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
  ElectronicWorkspaceStatus,
  LoadStandaloneElectronicOptions,
  PersistedElectronicPlotPrefs,
  ResolvedElectronicProjectionChannel,
  RestoreElectronicTabsOptions,
  UseElectronicWorkspaceOptions,
  UseElectronicWorkspaceReturn,
} from './electronic/electronicWorkspaceTypes';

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
    resolveEffectiveElementColor,
    electronicGroups: providedElectronicGroups,
    groupOverrides,
    electronicCacheGuard,
    isHandleMounted = false,
    mountedHandleKind = null,
    handlePermission = 'none',
    electronicCacheOptions,
    plotPrefsStorage,
    onInfoNotice,
  } = options;

  const tRef = useLatestRef(t);
  const onInfoNoticeRef = useLatestRef(onInfoNotice);
  const plotPrefsStorageRef = useLatestRef(plotPrefsStorage);
  const projectIndexRef = useLatestRef(projectIndex);
  const readNodeFileTextRef = useLatestRef(readNodeFileText);
  const readProjectFileTailTextRef = useLatestRef(readProjectFileTailText);
  const openProjectFileStreamRef = useLatestRef(openProjectFileStream);
  const isHandleMountedRef = useLatestRef(isHandleMounted);
  const mountedHandleKindRef = useLatestRef(mountedHandleKind);
  const handlePermissionRef = useLatestRef(handlePermission);
  const electronicCacheOptionsRef = useLatestRef(electronicCacheOptions);
  const electronicCacheGuardRef = useLatestRef(electronicCacheGuard);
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

  const [previewContainerSize, setPreviewContainerSizeState] =
    useState<PreviewContainerSize | null>(null);

  const hotCacheRef = useRef<ElectronicHotCachePool>(
    createElectronicHotCachePool(MAX_ELECTRONIC_HOT_CACHE),
  );
  const activeLoadedTabIdRef = useRef<string | null>(null);
  const previousCommittedTabIdRef = useRef<string | null>(null);
  const stashRef = useRef<ElectronicRawStash>(createEmptyStash());
  const loadedGroupIdRef = useRef<string | null>(null);
  const activeProjectTargetRef = useRef<ActiveProjectTarget | null>(null);
  const committedSessionSnapshotRef = useRef<CommittedSessionSnapshot | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  // Abort any in-flight stream parse on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const activeSourcePaths = useMemo<readonly string[]>(
    () => (sourceMode !== 'project' ? [] : collectBundleSourcePaths(activeBundle)),
    [sourceMode, activeBundle],
  );
  const availableSpecies = useMemo(
    () => extractSpeciesForChannels(projectedBand, dosData),
    [projectedBand, dosData],
  );
  const availableOrbitals = useMemo(
    () => extractAvailableOrbitals(projectedBand, dosData),
    [projectedBand, dosData],
  );

  // Compute preliminary band gap to obtain VBM energy when user selects `vbm` Fermi mode
  const autoFermiForGap = useMemo(
    () => resolveReferenceFermi({ ...rawFermiInputs, preferredMode: 'auto' }),
    [rawFermiInputs],
  );
  const preliminaryBandGap = useMemo(
    () => (bandData ? computeBandGap(bandData, autoFermiForGap.eFermi) : null),
    [bandData, autoFermiForGap.eFermi],
  );
  const resolvedFermi = useMemo(
    () =>
      resolveWorkspaceFermi(
        rawFermiInputs,
        preliminaryBandGap?.overall.vbm?.energy ?? null,
        manualEFermi,
        fermiMode,
      ),
    [rawFermiInputs, preliminaryBandGap, manualEFermi, fermiMode],
  );
  const bandGap = useMemo(
    () => (bandData ? computeBandGap(bandData, resolvedFermi.eFermi) : null),
    [bandData, resolvedFermi.eFermi],
  );

  const statusRef = useLatestRef(status);
  const sourceModeRef = useLatestRef(sourceMode);
  const groupIdRef = useLatestRef(groupId);
  const groupNameRef = useLatestRef(groupName);
  const activeGroupRef = useLatestRef(activeGroup);
  const activeBundleRef = useLatestRef(activeBundle);
  const bandDataRef = useLatestRef(bandData);
  const projectedBandRef = useLatestRef(projectedBand);
  const dosDataRef = useLatestRef(dosData);
  const rawFermiInputsRef = useLatestRef(rawFermiInputs);
  const structureFormulaRef = useLatestRef(structureFormula);
  const channelsStateRef = useLatestRef(channelsState);
  const colorOverridesRef = useLatestRef(colorOverrides);
  const bandGapRef = useLatestRef(bandGap);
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

  const electronicTabs = useMemo(
    () => toElectronicTabDisplayItems(tabsState),
    [tabsState],
  );
  const electronicTabGroups = tabsState.tabGroups;
  const activeElectronicTabId = tabsState.activeTabId;
  const canAddElectronicTab = tabsState.tabs.length < MAX_ELECTRONIC_TABS;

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
        isHandleMountedRef,
        mountedHandleKindRef,
        handlePermissionRef,
        electronicCacheOptionsRef,
        electronicCacheGuardRef,
        groupOverridesRef,
        effectiveGroupsRef,
        plotSettingsRef,
        tabsStateRef,
        hotCacheRef,
        activeLoadedTabIdRef,
        previousCommittedTabIdRef,
        stashRef,
        loadedGroupIdRef,
        activeProjectTargetRef,
        committedSessionSnapshotRef,
        abortControllerRef,
        requestSeqRef,
        statusRef,
        sourceModeRef,
        groupIdRef,
        groupNameRef,
        activeGroupRef,
        activeBundleRef,
        bandDataRef,
        projectedBandRef,
        dosDataRef,
        rawFermiInputsRef,
        structureFormulaRef,
        channelsStateRef,
        colorOverridesRef,
        bandGapRef,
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
        setFermiMode: setFermiModeState,
        setManualEFermi: setManualEFermiState,
        setRawFermiInputs,
        setChannelsState,
        setColorOverrides,
        setPlotSettings,
        setPreviewContainerSizeState,
      },
    };
    const groupLoader = createElectronicGroupLoaderController(runtimeCtx);
    const sessionActions = createElectronicSessionActionsController(runtimeCtx, groupLoader);
    return { groupLoader, sessionActions };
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
      bandGap,
      fermiMode,
      setFermiMode: controllers.sessionActions.setFermiMode,
      manualEFermi,
      setManualEFermi: controllers.sessionActions.setManualEFermi,
      resolvedFermi,
      availableSpecies,
      availableOrbitals,
      projectionChannels,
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
      cancelElectronicLoad: controllers.groupLoader.cancelElectronicLoad,
      clearElectronicWorkspace: controllers.sessionActions.clearElectronicWorkspace,
      toggleProjectionChannel: controllers.sessionActions.toggleProjectionChannel,
      addProjectionChannel: controllers.sessionActions.addProjectionChannel,
      removeProjectionChannel: controllers.sessionActions.removeProjectionChannel,
      setProjectionChannelColor: controllers.sessionActions.setProjectionChannelColor,
      resetProjectionChannelColors: controllers.sessionActions.resetProjectionChannelColors,
      applyProjectionPreset: controllers.sessionActions.applyProjectionPreset,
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
      bandData, projectedBand, dosData, bandGap,
      fermiMode, manualEFermi, resolvedFermi,
      availableSpecies, availableOrbitals, projectionChannels,
      electronicTabs, electronicTabGroups, activeElectronicTabId, canAddElectronicTab,
      controllers, plotSettings, previewContainerSize,
    ],
  );
}
