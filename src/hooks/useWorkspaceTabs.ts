import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import type { StructureState } from '../core';
import { createEditorState, type EditorState, type InteractionMode } from '../editor';
import type { IoWarning } from '../io';
import type { SymmetryAnalysisResult } from '../symmetry/types';
import {
  DEFAULT_SAMPLE_ID,
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  DEFAULT_VIEWER_SETTINGS,
  alignCameraStateToBounds,
  computeStructureBoundingSphere,
  detectBondSpecs,
  getSampleById,
  loadSampleStructure,
  type AxisPreset,
  type ColorPaletteId,
  type MeasurementMode,
  type MeasurementRecord,
  type ThemeMode,
  type VectorFieldData,
  type ViewerSettings,
} from '../viewer';
import type { CameraSnapshotState } from '../io';
import type { ViewportCanvasHandle } from '../renderer';
import { useI18n } from '../i18n';
import {
  LARGE_STRUCTURE_ATOM_THRESHOLD,
  formatChemicalFormula,
  type HydrateEditorSessionInput,
  type PendingLoadAction,
} from './useEditorSession';
import type { HydrateViewportSessionInput } from './useViewportSettings';
import type { TabGroup, TabGroupColorToken } from './tabGroups';
import {
  MAX_WORKSPACE_TABS,
  addWorkspaceTab,
  addWorkspaceTabToGroup,
  applyCameraStateToAllTabs,
  cloneCameraState,
  closeWorkspaceTab,
  createInitialWorkspaceTabsState,
  createWorkspaceTab,
  createWorkspaceTabGroup,
  duplicateWorkspaceTab,
  getActiveWorkspaceTab,
  hasAnyDirtyTab,
  openPinnedTab,
  recolorWorkspaceTabGroup,
  removeWorkspaceTabFromGroup,
  renameWorkspaceTabGroup,
  reorderWorkspaceTabs,
  switchWorkspaceTab,
  syncWorkspaceColorPalette,
  syncWorkspaceTheme,
  toggleWorkspaceTabGroupCollapsed,
  ungroupWorkspaceTabGroup,
  updateTabSnapshot,
  type CameraViewBookmark,
  type CameraViewBookmarkSlots,
  type WorkspaceTab,
  type WorkspaceTabSnapshotPatch,
  type WorkspaceTabsState,
} from './workspaceTabs';

export type ImportTarget = 'new-tab' | 'replace';

export interface OpenProjectTabPayload {
  readonly structure: StructureState;
  readonly sourceLabel: string;
  readonly projectNodeId: string;
  readonly projectFilePath: string;
  readonly ioWarnings?: readonly IoWarning[];
}

export interface WorkspaceTabDisplayItem {
  readonly id: string;
  readonly formula: string;
  readonly sourceLabel: string;
  readonly isDirty: boolean;
  readonly isActive: boolean;
  readonly projectNodeId?: string;
  readonly projectFilePath?: string;
  readonly groupId?: string;
}

export interface PendingCloseTabInfo {
  readonly id: string;
  readonly formula: string;
  readonly sourceLabel: string;
}

export interface UseWorkspaceTabsParams {
  readonly initialTab: WorkspaceTab;
  readonly viewportRef: RefObject<ViewportCanvasHandle | null>;
  readonly editor: EditorState;
  readonly formula: string;
  readonly sourceLabel: string;
  readonly activeSampleId: string | null;
  readonly ioWarnings: readonly IoWarning[];
  readonly settings: ViewerSettings;
  readonly polyhedraAutoEnabled: boolean;
  readonly globalColorPalette: ColorPaletteId;
  readonly hasCustomColorPalette: boolean;
  readonly vectorField: VectorFieldData | null;
  readonly interactionMode: InteractionMode;
  readonly measurementKeys: readonly string[];
  readonly measurementMode?: MeasurementMode;
  readonly measurements?: readonly MeasurementRecord[];
  readonly pendingMeasurementKeys?: readonly string[];
  readonly activeAxisPreset: AxisPreset | null;
  readonly symprec: number;
  readonly symmetryAnalysis: SymmetryAnalysisResult | null;
  readonly hydrateEditorSession: (snapshot: HydrateEditorSessionInput) => void;
  readonly hydrateViewportSession: (snapshot: HydrateViewportSessionInput) => void;
  readonly hydrateSymmetryState: (
    nextStructure: StructureState,
    nextSymprec: number,
    nextAnalysis: SymmetryAnalysisResult | null,
  ) => void;
  readonly parseTextToAction: (content: string, label: string) => PendingLoadAction | null;
  readonly requestLoadAction: (action: PendingLoadAction) => void;
  readonly onCloseImportModal: () => void;
  readonly onInfoNotice: Dispatch<SetStateAction<string | null>>;
  readonly getTabLimitNotice: (maxTabs: number) => string;
  /** Optional cross-project background dirty flag (ADR-066) merged into global beforeunload protection. */
  readonly hasBackgroundDirtyTabs?: boolean;
}

export interface UseWorkspaceTabsReturn {
  readonly tabsState: WorkspaceTabsState;
  readonly tabItems: readonly WorkspaceTabDisplayItem[];
  readonly tabGroups: readonly TabGroup[];
  readonly analysisTabs: readonly {
    readonly id: string;
    readonly formula: string;
    readonly sourceLabel: string;
    readonly isActive: boolean;
    readonly structure: StructureState;
    readonly projectNodeId?: string;
    readonly projectFilePath?: string;
  }[];
  readonly activeTabId: string;
  readonly tabCount: number;
  readonly canAddTab: boolean;
  readonly anyTabDirty: boolean;
  readonly pendingCloseTab: PendingCloseTabInfo | null;
  readonly handleSwitchTab: (targetTabId: string) => void;
  readonly handleReorderTabs: (
    draggedTabId: string,
    targetIndex: number,
    targetGroupId?: string,
  ) => void;
  readonly handleCreateTabGroup: (
    tabId: string,
    title: string,
    colorToken?: TabGroupColorToken,
  ) => TabGroup | null;
  readonly handleAddTabToGroup: (tabId: string, groupId: string) => void;
  readonly handleRemoveTabFromGroup: (tabId: string) => void;
  readonly handleToggleTabGroupCollapsed: (groupId: string) => void;
  readonly handleRenameTabGroup: (groupId: string, nextTitle: string) => void;
  readonly handleRecolorTabGroup: (groupId: string, colorToken: TabGroupColorToken) => void;
  readonly handleUngroupTabGroup: (groupId: string) => void;
  readonly handleDuplicateActiveTab: (targetTabId?: string) => void;
  readonly handleRequestCloseTab: (tabId: string) => void;
  readonly handleConfirmCloseTab: () => void;
  readonly handleCancelCloseTab: () => void;
  readonly handleImportLoadText: (
    content: string,
    label: string,
    target: ImportTarget,
  ) => boolean;
  readonly handleImportSelectSample: (sampleId: string, target: ImportTarget) => boolean;
  readonly handleWindowDropFile: (content: string, filename: string) => void;
  readonly handleSyncTheme: (theme: ThemeMode) => void;
  readonly handleSyncColorPalette: (palette: ColorPaletteId) => void;
  readonly handleApplyCameraStateToAllTabs: () => number;
  readonly cameraBookmarks: CameraViewBookmarkSlots;
  readonly handleSaveCameraBookmark: (slotIndex: 0 | 1 | 2) => boolean;
  readonly handleResolveCameraBookmark: (slotIndex: 0 | 1 | 2) => CameraSnapshotState | null;
  readonly handleClearCameraBookmark: (slotIndex: 0 | 1 | 2) => void;
  readonly handleOpenProjectPinnedTab: (payload: OpenProjectTabPayload) => boolean;
  readonly captureWorkspaceTabsState: () => WorkspaceTabsState;
  readonly replaceWorkspaceTabsState: (
    nextState: WorkspaceTabsState,
    options?: {
      readonly isFreshLoad?: boolean;
      readonly infoNotice?: string | null;
    },
  ) => void;
  readonly allowNextUnloadOnce: () => void;
}

interface LiveSessionSnapshot {
  readonly editor: EditorState;
  readonly formula: string;
  readonly sourceLabel: string;
  readonly activeSampleId: string | null;
  readonly ioWarnings: readonly IoWarning[];
  readonly settings: ViewerSettings;
  readonly polyhedraAutoEnabled: boolean;
  readonly globalColorPalette: ColorPaletteId;
  readonly hasCustomColorPalette: boolean;
  readonly vectorField: VectorFieldData | null;
  readonly interactionMode: InteractionMode;
  readonly measurementKeys: readonly string[];
  readonly measurementMode: MeasurementMode;
  readonly measurements: readonly MeasurementRecord[];
  readonly pendingMeasurementKeys: readonly string[];
  readonly activeAxisPreset: AxisPreset | null;
  readonly symprec: number;
  readonly symmetryAnalysis: SymmetryAnalysisResult | null;
}

export function useWorkspaceTabs({
  initialTab,
  viewportRef,
  editor,
  formula,
  sourceLabel,
  activeSampleId,
  ioWarnings,
  settings,
  polyhedraAutoEnabled,
  globalColorPalette,
  hasCustomColorPalette,
  vectorField,
  interactionMode,
  measurementKeys,
  measurementMode = 'distance',
  measurements = [],
  pendingMeasurementKeys = [],
  activeAxisPreset,
  symprec,
  symmetryAnalysis,
  hydrateEditorSession,
  hydrateViewportSession,
  hydrateSymmetryState,
  parseTextToAction,
  requestLoadAction,
  onCloseImportModal,
  onInfoNotice,
  getTabLimitNotice,
  hasBackgroundDirtyTabs = false,
}: UseWorkspaceTabsParams): UseWorkspaceTabsReturn {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  const [tabsState, setTabsState] = useState<WorkspaceTabsState>(() =>
    createInitialWorkspaceTabsState(initialTab),
  );
  const [pendingCloseTab, setPendingCloseTab] = useState<PendingCloseTabInfo | null>(null);
  const pendingCloseTabRef = useRef<PendingCloseTabInfo | null>(pendingCloseTab);
  pendingCloseTabRef.current = pendingCloseTab;

  const [cameraBookmarks, setCameraBookmarks] = useState<CameraViewBookmarkSlots>([
    null,
    null,
    null,
  ]);
  const cameraBookmarksRef = useRef<CameraViewBookmarkSlots>(cameraBookmarks);
  cameraBookmarksRef.current = cameraBookmarks;

  const tabsStateRef = useRef<WorkspaceTabsState>(tabsState);
  tabsStateRef.current = tabsState;

  const liveRef = useRef<LiveSessionSnapshot>({
    editor,
    formula,
    sourceLabel,
    activeSampleId,
    ioWarnings,
    settings,
    polyhedraAutoEnabled,
    globalColorPalette,
    hasCustomColorPalette,
    vectorField,
    interactionMode,
    measurementKeys,
    measurementMode,
    measurements,
    pendingMeasurementKeys,
    activeAxisPreset,
    symprec,
    symmetryAnalysis,
  });
  liveRef.current = {
    editor,
    formula,
    sourceLabel,
    activeSampleId,
    ioWarnings,
    settings,
    polyhedraAutoEnabled,
    globalColorPalette,
    hasCustomColorPalette,
    vectorField,
    interactionMode,
    measurementKeys,
    measurementMode,
    measurements,
    pendingMeasurementKeys,
    activeAxisPreset,
    symprec,
    symmetryAnalysis,
  };

  const getTabLimitNoticeRef = useRef(getTabLimitNotice);
  getTabLimitNoticeRef.current = getTabLimitNotice;

  const anyTabDirty = useMemo(
    () => hasAnyDirtyTab(tabsState, editor.isDirty) || hasBackgroundDirtyTabs,
    [tabsState, editor.isDirty, hasBackgroundDirtyTabs],
  );

  const bypassBeforeUnloadRef = useRef<boolean>(false);
  const bypassResetTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  const clearBypassBeforeUnload = useCallback(() => {
    bypassBeforeUnloadRef.current = false;
    if (bypassResetTimerRef.current !== null) {
      globalThis.clearTimeout(bypassResetTimerRef.current);
      bypassResetTimerRef.current = null;
    }
  }, []);

  const allowNextUnloadOnce = useCallback(() => {
    clearBypassBeforeUnload();
    bypassBeforeUnloadRef.current = true;
    bypassResetTimerRef.current = globalThis.setTimeout(() => {
      bypassBeforeUnloadRef.current = false;
      bypassResetTimerRef.current = null;
    }, 5000);
  }, [clearBypassBeforeUnload]);

  useEffect(() => clearBypassBeforeUnload, [clearBypassBeforeUnload]);

  // Global beforeunload guard: warn if ANY workspace tab has unexported edits
  useEffect(() => {
    if (!anyTabDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (bypassBeforeUnloadRef.current) {
        clearBypassBeforeUnload();
        return;
      }
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [anyTabDirty, clearBypassBeforeUnload]);

  const captureLiveSnapshot = useCallback((): WorkspaceTabSnapshotPatch => {
    const live = liveRef.current;
    const cameraState = viewportRef.current?.getCameraState() ?? null;
    const alignedSettings: ViewerSettings =
      cameraState && cameraState.projection !== live.settings.projection
        ? { ...live.settings, projection: cameraState.projection }
        : live.settings;
    return {
      sourceLabel: live.sourceLabel,
      activeSampleId: live.activeSampleId,
      editor: live.editor,
      settings: alignedSettings,
      vectorField: live.vectorField,
      cameraState,
      symprec: live.symprec,
      symmetryAnalysis: live.symmetryAnalysis,
      ioWarnings: live.ioWarnings,
      interactionMode: live.interactionMode,
      measurementKeys: live.measurementKeys,
      measurementMode: live.measurementMode,
      measurements: live.measurements,
      pendingMeasurementKeys: live.pendingMeasurementKeys,
      activeAxisPreset: live.activeAxisPreset,
      polyhedraAutoEnabled: live.polyhedraAutoEnabled,
      hasCustomColorPalette: live.hasCustomColorPalette,
    };
  }, [viewportRef]);

  const hydrateFromTab = useCallback(
    (
      tab: WorkspaceTab,
      options?: {
        readonly infoNotice?: string | null;
        readonly isFreshLoad?: boolean;
      },
    ) => {
      const globalTheme = liveRef.current.settings.theme;
      const globalPalette = liveRef.current.globalColorPalette;
      const tabHasCustomPalette = tab.hasCustomColorPalette ?? false;
      const effectivePalette = tabHasCustomPalette
        ? (tab.settings.colorPalette ?? globalPalette)
        : globalPalette;
      const effectiveSettings: ViewerSettings = {
        ...tab.settings,
        theme: globalTheme,
        colorPalette: effectivePalette,
        projection: tab.cameraState?.projection ?? tab.settings.projection,
      };
      liveRef.current = {
        ...liveRef.current,
        editor: tab.editor,
        formula: formatChemicalFormula(tab.editor.current),
        sourceLabel: tab.sourceLabel,
        activeSampleId: tab.activeSampleId,
        ioWarnings: tab.ioWarnings,
        settings: effectiveSettings,
        polyhedraAutoEnabled: tab.polyhedraAutoEnabled ?? false,
        hasCustomColorPalette: tabHasCustomPalette,
        vectorField: tab.vectorField,
        interactionMode: tab.interactionMode,
        measurementKeys: tab.measurementKeys,
        measurementMode: tab.measurementMode ?? 'distance',
        measurements: tab.measurements ?? [],
        pendingMeasurementKeys: tab.pendingMeasurementKeys ?? [],
        activeAxisPreset: tab.activeAxisPreset,
        symprec: tab.symprec,
        symmetryAnalysis: tab.symmetryAnalysis,
      };
      hydrateEditorSession({
        editor: tab.editor,
        sourceLabel: tab.sourceLabel,
        activeSampleId: tab.activeSampleId,
        ioWarnings: tab.ioWarnings,
        cameraState: tab.cameraState,
        isFreshLoad: options?.isFreshLoad,
      });
      hydrateViewportSession({
        structure: tab.editor.current,
        settings: effectiveSettings,
        vectorField: tab.vectorField,
        interactionMode: tab.interactionMode,
        measurementKeys: tab.measurementKeys,
        measurementMode: tab.measurementMode ?? 'distance',
        measurements: tab.measurements ?? [],
        pendingMeasurementKeys: tab.pendingMeasurementKeys ?? [],
        activeAxisPreset: tab.activeAxisPreset,
        polyhedraAutoEnabled: tab.polyhedraAutoEnabled ?? false,
        hasCustomColorPalette: tabHasCustomPalette,
      });
      hydrateSymmetryState(tab.editor.current, tab.symprec, tab.symmetryAnalysis);
      onInfoNotice(options?.infoNotice ?? null);
    },
    [hydrateEditorSession, hydrateViewportSession, hydrateSymmetryState, onInfoNotice],
  );

  const openActionInNewTab = useCallback(
    (action: PendingLoadAction): boolean => {
      if (tabsStateRef.current.tabs.length >= MAX_WORKSPACE_TABS) {
        onInfoNotice(getTabLimitNoticeRef.current(MAX_WORKSPACE_TABS));
        return false;
      }

      const leavingSnapshot = captureLiveSnapshot();
      const globalTheme = liveRef.current.settings.theme;
      const globalPalette = liveRef.current.globalColorPalette;

      let newTab: WorkspaceTab;
      let notice: string | null = null;

      if (action.kind === 'project') {
        const { archive } = action;
        const restoredEditor: EditorState = {
          baseState: archive.structure.base,
          cleanState: archive.structure.current,
          current: archive.structure.current,
          past: [],
          future: [],
          isDirty: false,
          selectedAtomIds: new Set<string>(),
          multiSelectMode: false,
        };
        const restoredProjection =
          archive.cameraState?.projection ?? archive.viewerSettings.projection;
        const archivePalette = archive.viewerSettings.colorPalette;
        const hasCustomArchivePalette =
          archivePalette !== undefined && archivePalette !== globalPalette;
        newTab = createWorkspaceTab({
          sourceLabel: archive.sourceLabel || action.label,
          activeSampleId: null,
          editor: restoredEditor,
          settings: {
            ...archive.viewerSettings,
            colorPalette: archivePalette ?? globalPalette,
            projection: restoredProjection,
            theme: globalTheme,
          },
          theme: globalTheme,
          vectorField: archive.vectorField ?? null,
          cameraState: archive.cameraState,
          symprec: archive.symmetry.symprec,
          symmetryAnalysis: null,
          ioWarnings: action.ioWarnings,
          polyhedraAutoEnabled: false,
          hasCustomColorPalette: hasCustomArchivePalette,
        });
        const projectLabel = archive.sourceLabel || action.label;
        notice = archive.cameraState
          ? tRef.current('runtime.restoredProjectWithCamera', { name: projectLabel })
          : tRef.current('runtime.restoredProject', { name: projectLabel });
      } else {
        const isLarge = action.structure.atoms.length > LARGE_STRUCTURE_ATOM_THRESHOLD;
        newTab = createWorkspaceTab({
          sourceLabel: action.label,
          activeSampleId: action.sampleId,
          editor: createEditorState(action.structure),
          settings: {
            ...DEFAULT_VIEWER_SETTINGS,
            theme: globalTheme,
            colorPalette: globalPalette,
            showBonds: !isLarge,
            showPolyhedra: false,
            polyhedronRules: [],
            latticePlanes: [],
            vectorOverlay: DEFAULT_VECTOR_OVERLAY_SETTINGS,
            customCutoffs: {},
            elementColorOverrides: {},
            bondSpecs: detectBondSpecs(action.structure),
            bondRulesMode: 'auto',
            completeBoundaryLigands: true,
          },
          theme: globalTheme,
          colorPalette: globalPalette,
          vectorField: null,
          cameraState: null,
          ioWarnings: action.ioWarnings,
          polyhedraAutoEnabled: false,
          hasCustomColorPalette: false,
        });
        notice = isLarge
          ? tRef.current('runtime.largeStructureDisabled', {
              count: action.structure.atoms.length,
            })
          : null;
      }

      const result = addWorkspaceTab(tabsStateRef.current, newTab, {
        leavingSnapshot,
        activate: true,
      });
      if (!result.ok) {
        onInfoNotice(getTabLimitNoticeRef.current(MAX_WORKSPACE_TABS));
        return false;
      }

      tabsStateRef.current = result.state;
      setTabsState(result.state);
      hydrateFromTab(result.tab, { infoNotice: notice, isFreshLoad: true });
      return true;
    },
    [captureLiveSnapshot, hydrateFromTab, onInfoNotice],
  );

  const handleSwitchTab = useCallback(
    (targetTabId: string) => {
      if (targetTabId === tabsStateRef.current.activeTabId) return;
      const leavingSnapshot = captureLiveSnapshot();
      const nextState = switchWorkspaceTab(tabsStateRef.current, targetTabId, leavingSnapshot);
      if (nextState === tabsStateRef.current) return;

      tabsStateRef.current = nextState;
      setTabsState(nextState);
      hydrateFromTab(getActiveWorkspaceTab(nextState));
    },
    [captureLiveSnapshot, hydrateFromTab],
  );

  const handleReorderTabs = useCallback(
    (draggedTabId: string, targetIndex: number, targetGroupId?: string) => {
      const next = reorderWorkspaceTabs(
        tabsStateRef.current,
        draggedTabId,
        targetIndex,
        targetGroupId,
      );
      if (next !== tabsStateRef.current) {
        tabsStateRef.current = next;
        setTabsState(next);
      }
    },
    [],
  );

  const handleCreateTabGroup = useCallback(
    (tabId: string, title: string, colorToken?: TabGroupColorToken): TabGroup | null => {
      const result = createWorkspaceTabGroup(tabsStateRef.current, tabId, {
        title,
        colorToken,
      });
      if (!result.group) return null;
      tabsStateRef.current = result.state;
      setTabsState(result.state);
      return result.group;
    },
    [],
  );

  const handleAddTabToGroup = useCallback((tabId: string, groupId: string) => {
    const next = addWorkspaceTabToGroup(tabsStateRef.current, tabId, groupId);
    if (next !== tabsStateRef.current) {
      tabsStateRef.current = next;
      setTabsState(next);
    }
  }, []);

  const handleRemoveTabFromGroup = useCallback((tabId: string) => {
    const next = removeWorkspaceTabFromGroup(tabsStateRef.current, tabId);
    if (next !== tabsStateRef.current) {
      tabsStateRef.current = next;
      setTabsState(next);
    }
  }, []);

  const handleToggleTabGroupCollapsed = useCallback((groupId: string) => {
    const next = toggleWorkspaceTabGroupCollapsed(tabsStateRef.current, groupId);
    if (next !== tabsStateRef.current) {
      tabsStateRef.current = next;
      setTabsState(next);
    }
  }, []);

  const handleRenameTabGroup = useCallback((groupId: string, nextTitle: string) => {
    const next = renameWorkspaceTabGroup(tabsStateRef.current, groupId, nextTitle);
    if (next !== tabsStateRef.current) {
      tabsStateRef.current = next;
      setTabsState(next);
    }
  }, []);

  const handleRecolorTabGroup = useCallback(
    (groupId: string, colorToken: TabGroupColorToken) => {
      const next = recolorWorkspaceTabGroup(tabsStateRef.current, groupId, colorToken);
      if (next !== tabsStateRef.current) {
        tabsStateRef.current = next;
        setTabsState(next);
      }
    },
    [],
  );

  const handleUngroupTabGroup = useCallback((groupId: string) => {
    const next = ungroupWorkspaceTabGroup(tabsStateRef.current, groupId);
    if (next !== tabsStateRef.current) {
      tabsStateRef.current = next;
      setTabsState(next);
    }
  }, []);

  const handleDuplicateActiveTab = useCallback(
    (targetTabId?: string) => {
      const currentState = tabsStateRef.current;
      const sourceTabId = targetTabId ?? currentState.activeTabId;
      const liveSnapshot = captureLiveSnapshot();
      const baseState =
        sourceTabId === currentState.activeTabId
          ? currentState
          : updateTabSnapshot(currentState, currentState.activeTabId, liveSnapshot);
      const result = duplicateWorkspaceTab(
        baseState,
        sourceTabId,
        sourceTabId === currentState.activeTabId
          ? { sourceSnapshot: liveSnapshot }
          : undefined,
      );
      if (!result.ok) {
        if (result.reason === 'limit-reached') {
          onInfoNotice(getTabLimitNoticeRef.current(MAX_WORKSPACE_TABS));
        }
        return;
      }

      tabsStateRef.current = result.state;
      setTabsState(result.state);
      hydrateFromTab(result.tab);
    },
    [captureLiveSnapshot, hydrateFromTab, onInfoNotice],
  );

  const executeCloseTab = useCallback(
    (tabId: string) => {
      const result = closeWorkspaceTab(tabsStateRef.current, tabId, {
        fallbackTheme: liveRef.current.settings.theme,
        fallbackColorPalette: liveRef.current.globalColorPalette,
      });
      tabsStateRef.current = result.state;
      setTabsState(result.state);
      if (result.activeTabChanged) {
        hydrateFromTab(getActiveWorkspaceTab(result.state));
      }
    },
    [hydrateFromTab],
  );

  const handleRequestCloseTab = useCallback(
    (tabId: string) => {
      const current = tabsStateRef.current;
      const target = current.tabs.find((t) => t.id === tabId);
      if (!target) return;

      const isActive = target.id === current.activeTabId;
      const isDirty = isActive ? liveRef.current.editor.isDirty : target.editor.isDirty;
      if (isDirty) {
        setPendingCloseTab({
          id: target.id,
          formula: isActive
            ? liveRef.current.formula
            : formatChemicalFormula(target.editor.current),
          sourceLabel: isActive ? liveRef.current.sourceLabel : target.sourceLabel,
        });
        return;
      }

      executeCloseTab(tabId);
    },
    [executeCloseTab],
  );

  const handleConfirmCloseTab = useCallback(() => {
    const target = pendingCloseTabRef.current;
    if (!target) return;
    setPendingCloseTab(null);
    executeCloseTab(target.id);
  }, [executeCloseTab]);

  const handleCancelCloseTab = useCallback(() => {
    setPendingCloseTab(null);
  }, []);

  const handleImportLoadText = useCallback(
    (content: string, label: string, target: ImportTarget): boolean => {
      const action = parseTextToAction(content, label);
      if (!action) return false;
      if (target === 'new-tab') {
        return openActionInNewTab(action);
      }
      requestLoadAction(action);
      return true;
    },
    [parseTextToAction, openActionInNewTab, requestLoadAction],
  );

  const handleImportSelectSample = useCallback(
    (sampleId: string, target: ImportTarget): boolean => {
      const sample = getSampleById(sampleId);
      const parsed = loadSampleStructure(sample.id);
      const action: PendingLoadAction = {
        kind: 'structure',
        structure: parsed,
        label: sample.name,
        sampleId: sample.id,
        ioWarnings: [],
      };
      if (target === 'new-tab') {
        return openActionInNewTab(action);
      }
      requestLoadAction(action);
      return true;
    },
    [openActionInNewTab, requestLoadAction],
  );

  const handleWindowDropFile = useCallback(
    (content: string, filename: string) => {
      const action = parseTextToAction(content, filename);
      if (!action) return;

      const live = liveRef.current;
      const isPristineDefault =
        live.activeSampleId === DEFAULT_SAMPLE_ID &&
        !live.editor.isDirty &&
        live.editor.past.length === 0 &&
        live.editor.current === live.editor.baseState;

      if (isPristineDefault) {
        requestLoadAction(action);
        onCloseImportModal();
        return;
      }

      if (tabsStateRef.current.tabs.length < MAX_WORKSPACE_TABS) {
        const opened = openActionInNewTab(action);
        if (opened) {
          onCloseImportModal();
        }
        return;
      }

      onInfoNotice(getTabLimitNoticeRef.current(MAX_WORKSPACE_TABS));
    },
    [parseTextToAction, requestLoadAction, openActionInNewTab, onCloseImportModal, onInfoNotice],
  );

  const handleSyncTheme = useCallback((theme: ThemeMode) => {
    const next = syncWorkspaceTheme(tabsStateRef.current, theme);
    if (next !== tabsStateRef.current) {
      tabsStateRef.current = next;
      setTabsState(next);
    }
  }, []);

  const handleSyncColorPalette = useCallback((palette: ColorPaletteId) => {
    const next = syncWorkspaceColorPalette(tabsStateRef.current, palette, {
      clearCustomOnTabId: tabsStateRef.current.activeTabId,
    });
    if (next !== tabsStateRef.current) {
      tabsStateRef.current = next;
      setTabsState(next);
    }
  }, []);

  const handleApplyCameraStateToAllTabs = useCallback((): number => {
    const liveCameraState = viewportRef.current?.getCameraState() ?? null;
    if (!liveCameraState || tabsStateRef.current.tabs.length <= 1) {
      return 0;
    }

    const liveSnapshot = captureLiveSnapshot();
    const sourceBounds = computeStructureBoundingSphere(liveRef.current.editor.current);
    const result = applyCameraStateToAllTabs(tabsStateRef.current, liveCameraState, {
      sourceBounds,
      activeTabPatch: liveSnapshot,
    });
    tabsStateRef.current = result.state;
    setTabsState(result.state);
    onInfoNotice(tRef.current('viewer.gizmoAppliedAllTabs', { count: result.syncedCount }));
    return result.syncedCount;
  }, [viewportRef, captureLiveSnapshot, onInfoNotice]);

  const handleSaveCameraBookmark = useCallback(
    (slotIndex: 0 | 1 | 2): boolean => {
      const liveCameraState = viewportRef.current?.getCameraState() ?? null;
      if (!liveCameraState) return false;
      const cloned = cloneCameraState(liveCameraState);
      if (!cloned) return false;
      const sourceBounds = computeStructureBoundingSphere(liveRef.current.editor.current);
      const entry: CameraViewBookmark = {
        cameraState: cloned,
        sourceBounds,
        savedAt: Date.now(),
      };
      const prev = cameraBookmarksRef.current;
      const next: CameraViewBookmarkSlots = [
        slotIndex === 0 ? entry : prev[0],
        slotIndex === 1 ? entry : prev[1],
        slotIndex === 2 ? entry : prev[2],
      ];
      cameraBookmarksRef.current = next;
      setCameraBookmarks(next);
      return true;
    },
    [viewportRef],
  );

  const handleResolveCameraBookmark = useCallback(
    (slotIndex: 0 | 1 | 2): CameraSnapshotState | null => {
      const slot = cameraBookmarksRef.current[slotIndex];
      if (!slot) return null;
      const currentBounds = computeStructureBoundingSphere(liveRef.current.editor.current);
      return alignCameraStateToBounds(slot.cameraState, slot.sourceBounds, currentBounds);
    },
    [],
  );

  const handleClearCameraBookmark = useCallback((slotIndex: 0 | 1 | 2): void => {
    const prev = cameraBookmarksRef.current;
    if (prev[slotIndex] === null) return;
    const next: CameraViewBookmarkSlots = [
      slotIndex === 0 ? null : prev[0],
      slotIndex === 1 ? null : prev[1],
      slotIndex === 2 ? null : prev[2],
    ];
    cameraBookmarksRef.current = next;
    setCameraBookmarks(next);
  }, []);

  const handleOpenProjectPinnedTab = useCallback(
    (payload: OpenProjectTabPayload): boolean => {
      const prevActiveId = tabsStateRef.current.activeTabId;
      const leavingSnapshot = captureLiveSnapshot();
      const globalTheme = liveRef.current.settings.theme;
      const globalPalette = liveRef.current.globalColorPalette;
      const isLarge = payload.structure.atoms.length > LARGE_STRUCTURE_ATOM_THRESHOLD;

      const result = openPinnedTab(
        tabsStateRef.current,
        {
          sourceLabel: payload.sourceLabel,
          editor: createEditorState(payload.structure),
          projectNodeId: payload.projectNodeId,
          projectFilePath: payload.projectFilePath,
          theme: globalTheme,
          colorPalette: globalPalette,
          ioWarnings: payload.ioWarnings ?? [],
        },
        { leavingSnapshot },
      );

      if (!result.ok) {
        onInfoNotice(getTabLimitNoticeRef.current(MAX_WORKSPACE_TABS));
        return false;
      }

      tabsStateRef.current = result.state;
      setTabsState(result.state);

      if (result.outcome === 'switched-existing') {
        if (result.tab.id !== prevActiveId) {
          hydrateFromTab(result.tab);
        }
        return true;
      }

      const notice = isLarge
        ? tRef.current('runtime.largeStructureDisabled', {
            count: payload.structure.atoms.length,
          })
        : null;
      hydrateFromTab(result.tab, { infoNotice: notice, isFreshLoad: true });
      return true;
    },
    [captureLiveSnapshot, hydrateFromTab, onInfoNotice],
  );

  const captureWorkspaceTabsState = useCallback((): WorkspaceTabsState => {
    const liveSnapshot = captureLiveSnapshot();
    const current = tabsStateRef.current;
    const merged = updateTabSnapshot(current, current.activeTabId, liveSnapshot);
    tabsStateRef.current = merged;
    return merged;
  }, [captureLiveSnapshot]);

  const replaceWorkspaceTabsState = useCallback(
    (
      nextState: WorkspaceTabsState,
      options?: {
        readonly isFreshLoad?: boolean;
        readonly infoNotice?: string | null;
      },
    ) => {
      setPendingCloseTab(null);
      tabsStateRef.current = nextState;
      setTabsState(nextState);
      hydrateFromTab(getActiveWorkspaceTab(nextState), {
        isFreshLoad: options?.isFreshLoad ?? false,
        infoNotice: options?.infoNotice,
      });
    },
    [hydrateFromTab],
  );

  const tabItems = useMemo<readonly WorkspaceTabDisplayItem[]>(
    () =>
      tabsState.tabs.map((tab) => {
        const isActive = tab.id === tabsState.activeTabId;
        return {
          id: tab.id,
          formula: isActive ? formula : formatChemicalFormula(tab.editor.current),
          sourceLabel: isActive ? sourceLabel : tab.sourceLabel,
          isDirty: isActive ? editor.isDirty : tab.editor.isDirty,
          isActive,
          ...(tab.projectNodeId !== undefined
            ? { projectNodeId: tab.projectNodeId }
            : {}),
          ...(tab.projectFilePath !== undefined
            ? { projectFilePath: tab.projectFilePath }
            : {}),
          ...(tab.groupId !== undefined ? { groupId: tab.groupId } : {}),
        };
      }),
    [tabsState.tabs, tabsState.activeTabId, formula, sourceLabel, editor.isDirty],
  );

  const analysisTabs = useMemo(
    () =>
      tabsState.tabs.map((tab) => {
        const isActive = tab.id === tabsState.activeTabId;
        return {
          id: tab.id,
          formula: isActive ? formula : formatChemicalFormula(tab.editor.current),
          sourceLabel: isActive ? sourceLabel : tab.sourceLabel,
          isActive,
          structure: isActive ? editor.current : tab.editor.current,
          ...(tab.projectNodeId !== undefined
            ? { projectNodeId: tab.projectNodeId }
            : {}),
          ...(tab.projectFilePath !== undefined
            ? { projectFilePath: tab.projectFilePath }
            : {}),
        };
      }),
    [tabsState.tabs, tabsState.activeTabId, formula, sourceLabel, editor.current],
  );

  const tabGroups = tabsState.tabGroups;
  const activeTabId = tabsState.activeTabId;
  const tabCount = tabsState.tabs.length;
  const canAddTab = tabCount < MAX_WORKSPACE_TABS;

  return useMemo(
    () => ({
      tabsState,
      tabItems,
      tabGroups,
      analysisTabs,
      activeTabId,
      tabCount,
      canAddTab,
      anyTabDirty,
      pendingCloseTab,
      handleSwitchTab,
      handleReorderTabs,
      handleCreateTabGroup,
      handleAddTabToGroup,
      handleRemoveTabFromGroup,
      handleToggleTabGroupCollapsed,
      handleRenameTabGroup,
      handleRecolorTabGroup,
      handleUngroupTabGroup,
      handleDuplicateActiveTab,
      handleRequestCloseTab,
      handleConfirmCloseTab,
      handleCancelCloseTab,
      handleImportLoadText,
      handleImportSelectSample,
      handleWindowDropFile,
      handleSyncTheme,
      handleSyncColorPalette,
      handleApplyCameraStateToAllTabs,
      cameraBookmarks,
      handleSaveCameraBookmark,
      handleResolveCameraBookmark,
      handleClearCameraBookmark,
      handleOpenProjectPinnedTab,
      captureWorkspaceTabsState,
      replaceWorkspaceTabsState,
      allowNextUnloadOnce,
    }),
    [
      tabsState,
      tabItems,
      tabGroups,
      analysisTabs,
      activeTabId,
      tabCount,
      canAddTab,
      anyTabDirty,
      pendingCloseTab,
      handleSwitchTab,
      handleReorderTabs,
      handleCreateTabGroup,
      handleAddTabToGroup,
      handleRemoveTabFromGroup,
      handleToggleTabGroupCollapsed,
      handleRenameTabGroup,
      handleRecolorTabGroup,
      handleUngroupTabGroup,
      handleDuplicateActiveTab,
      handleRequestCloseTab,
      handleConfirmCloseTab,
      handleCancelCloseTab,
      handleImportLoadText,
      handleImportSelectSample,
      handleWindowDropFile,
      handleSyncTheme,
      handleSyncColorPalette,
      handleApplyCameraStateToAllTabs,
      cameraBookmarks,
      handleSaveCameraBookmark,
      handleResolveCameraBookmark,
      handleClearCameraBookmark,
      handleOpenProjectPinnedTab,
      captureWorkspaceTabsState,
      replaceWorkspaceTabsState,
      allowNextUnloadOnce,
    ],
  );
}
