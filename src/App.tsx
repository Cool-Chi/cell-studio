import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { StructureState } from './core';
import { clearSelection, setMultiSelectMode, setSelectedAtomIds } from './editor';
import {
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  detectBondSpecs,
  type AxisPreset,
  type RenderAtomInstance,
  type ThemeMode,
  type VectorFieldData,
  type ViewerSettings,
} from './viewer';
import type { CameraSnapshotState, ProjectArchiveV1 } from './io';
import type { FileSystemDirectoryHandleLike, ProjectFileEntry } from './project';
import type { SnapshotOptions } from './renderer';
import {
  LARGE_STRUCTURE_ATOM_THRESHOLD,
  MAX_ELECTRONIC_TABS,
  MAX_WORKSPACE_TABS,
  confirmDiscardAndApplyPwaUpdate,
  createDefaultWorkspaceTab,
  loadGlobalColorPalette,
  requestApplyPwaUpdate,
  useAppVersionCheck,
  useDeviceProfile,
  useEditorSession,
  useElectronicWorkspace,
  useKeyboardShortcuts,
  useProjectWorkspace,
  useStructureAnalysis,
  useSymmetryState,
  useViewportSettings,
  useWorkspaceTabs,
  type DisambiguationState,
  type FileSystemEntryLike,
  type WorkspaceTab,
} from './hooks';
import { useWorkspaceChromeLayout } from './hooks/useWorkspaceChromeLayout';
import { useProjectElectronicBridge } from './hooks/useProjectElectronicBridge';
import { useWorkspaceModalControls } from './hooks/useWorkspaceModalControls';
import { useI18n } from './i18n';
import {
  triggerRadialThemeTransition,
  useExitPresence,
  useReducedMotion,
  type ThemeTransitionOrigin,
} from './motion';
import { AppHeader, type MainCanvasView } from './components/AppHeader';
import {
  AxisGizmoPopover,
  type AxisGizmoLiveSyncHandle,
} from './components/AxisGizmoPopover';
import { CameraControlBar } from './components/CameraControlBar';
import { ViewportEditorBars } from './components/EditorToolbar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HitDisambiguationMenu } from './components/HitDisambiguationMenu';
import { InspectorPanel } from './components/InspectorPanel';
import { ProjectTreeSidebar } from './components/ProjectTreeSidebar';
import { useWorkspacePanelSlices } from './components/useWorkspacePanelSlices';
import type { ViewportCanvasHandle } from './components/ViewportCanvas';
import type { ParseErrorState } from './components/WarningBanner';
import { WindowDragOverlay, WorkspaceBannerStack } from './components/WorkspaceBannerStack';
import { WorkspaceModalsHost } from './components/WorkspaceModalsHost';
import { WorkspaceTabBar } from './components/WorkspaceTabBar';

const ViewportCanvas = lazy(() =>
  import('./components/ViewportCanvas').then((m) => ({ default: m.ViewportCanvas })),
);
const ElectronicPlotCanvas = lazy(() =>
  import('./components/electronic/ElectronicPlotCanvas').then((m) => ({
    default: m.ElectronicPlotCanvas,
  })),
);
const ElectronicControlPanel = lazy(() =>
  import('./components/electronic/ElectronicControlPanel').then((m) => ({
    default: m.ElectronicControlPanel,
  })),
);

interface SessionBridgeHandlers {
  setSettings: Dispatch<SetStateAction<ViewerSettings>>;
  setPolyhedraAutoEnabled: (enabled: boolean) => void;
  setHasCustomColorPalette: (custom: boolean) => void;
  getGlobalColorPalette: () => ViewerSettings['colorPalette'];
  setVectorField: Dispatch<SetStateAction<VectorFieldData | null>>;
  setLastPickedAtom: Dispatch<SetStateAction<RenderAtomInstance | null>>;
  clearPendingMeasurement: () => void;
  clearAllMeasurements: () => void;
  setDisambiguation: Dispatch<SetStateAction<DisambiguationState | null>>;
  setBoxSelectMode: (enabled: boolean) => void;
  setActiveAxisPreset: Dispatch<SetStateAction<AxisPreset | null>>;
  resetSymmetryState: (nextSymprec?: number) => void;
  markBondSpecsHydrated: (targetStructure: StructureState) => void;
}

const NOOP = () => {};

export function App() {
  const { t } = useI18n();
  const appVersion = useAppVersionCheck();
  const reducedMotion = useReducedMotion();
  const deviceProfile = useDeviceProfile();

  const [initialTab] = useState<WorkspaceTab>(() =>
    createDefaultWorkspaceTab({ colorPalette: loadGlobalColorPalette() }),
  );
  const [mainView, setMainView] = useState<MainCanvasView>('3d');
  const [parseError, setParseError] = useState<ParseErrorState | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [infoNoticeState, setInfoNoticeState] = useState<{
    readonly text: string;
    readonly key: number;
  } | null>(null);
  const infoNoticeSeqRef = useRef<number>(0);
  const setInfoNotice = useCallback((next: SetStateAction<string | null>) => {
    setInfoNoticeState((prev) => {
      const prevText = prev?.text ?? null;
      const resolved = typeof next === 'function' ? next(prevText) : next;
      if (resolved === null) return null;
      infoNoticeSeqRef.current += 1;
      return { text: resolved, key: infoNoticeSeqRef.current };
    });
  }, []);
  const infoNotice = infoNoticeState?.text ?? null;
  const infoNoticeKey = infoNoticeState?.key ?? 0;

  const [isAnalysisTabActive, setIsAnalysisTabActive] = useState<boolean>(false);
  const [electronicCanvasEntered, setElectronicCanvasEntered] = useState<boolean>(false);
  const [hasBackgroundDirtyTabs, setHasBackgroundDirtyTabs] = useState<boolean>(false);
  const [gizmoPopoverOpen, setGizmoPopoverOpen] = useState<boolean>(false);
  const modals = useWorkspaceModalControls();

  const viewportRef = useRef<ViewportCanvasHandle | null>(null);
  const gizmoLiveSyncRef = useRef<AxisGizmoLiveSyncHandle | null>(null);
  const windowDropHandlerRef = useRef<(content: string, filename: string) => void>(NOOP);
  const windowDropRawFilesRef = useRef<(files: FileList | readonly File[]) => boolean>(() => false);
  const windowDropProjectZipRef = useRef<(file: File) => void>(NOOP);
  const windowDropDirectoryHandlesRef = useRef<
    (handles: readonly FileSystemDirectoryHandleLike[]) => boolean
  >(() => false);
  const windowDropProjectEntriesRef = useRef<
    (entries: readonly FileSystemEntryLike[]) => void
  >(NOOP);
  const invalidateElectronicHotCacheRef = useRef<
    (projectId: string | null, changedPaths: readonly string[]) => void
  >(NOOP);
  const evictElectronicHotCacheRef = useRef<(projectId: string) => void>(NOOP);

  const sessionBridgeRef = useRef<SessionBridgeHandlers>({
    setSettings: NOOP,
    setPolyhedraAutoEnabled: NOOP,
    setHasCustomColorPalette: NOOP,
    getGlobalColorPalette: () => loadGlobalColorPalette(),
    setVectorField: NOOP,
    setLastPickedAtom: NOOP,
    clearPendingMeasurement: NOOP,
    clearAllMeasurements: NOOP,
    setDisambiguation: NOOP,
    setBoxSelectMode: NOOP,
    setActiveAxisPreset: NOOP,
    resetSymmetryState: NOOP,
    markBondSpecsHydrated: NOOP,
  });

  const handleClearTransientViewport = useCallback(
    (options?: {
      readonly resetAxisPreset?: boolean;
      readonly clearLastPicked?: boolean;
    }) => {
      sessionBridgeRef.current.clearPendingMeasurement();
      sessionBridgeRef.current.setDisambiguation(null);
      if (options?.clearLastPicked) {
        sessionBridgeRef.current.setLastPickedAtom(null);
      }
      if (options?.resetAxisPreset) {
        sessionBridgeRef.current.setActiveAxisPreset(null);
      }
    },
    [],
  );

  const handleNewStructureViewportReset = useCallback(
    (isLarge: boolean, nextStructure?: StructureState) => {
      sessionBridgeRef.current.clearAllMeasurements();
      sessionBridgeRef.current.setBoxSelectMode(false);
      sessionBridgeRef.current.setVectorField(null);
      sessionBridgeRef.current.setPolyhedraAutoEnabled(false);
      if (nextStructure) {
        sessionBridgeRef.current.markBondSpecsHydrated(nextStructure);
      }
      sessionBridgeRef.current.setSettings((prev) => ({
        ...prev,
        showBonds: !isLarge,
        showPolyhedra: false,
        polyhedronRules: [],
        latticePlanes: [],
        vectorOverlay: DEFAULT_VECTOR_OVERLAY_SETTINGS,
        customCutoffs: {},
        hiddenAtomIds: [],
        ...(nextStructure
          ? {
              bondSpecs: detectBondSpecs(nextStructure),
              bondRulesMode: 'auto' as const,
              completeBoundaryLigands: true,
            }
          : {}),
      }));
    },
    [],
  );

  const handleProjectArchiveViewportRestore = useCallback((archive: ProjectArchiveV1) => {
    const restoredProjection =
      archive.cameraState?.projection ?? archive.viewerSettings.projection;
    const globalPalette = sessionBridgeRef.current.getGlobalColorPalette();
    const archivePalette = archive.viewerSettings.colorPalette;
    sessionBridgeRef.current.clearAllMeasurements();
    sessionBridgeRef.current.setBoxSelectMode(false);
    sessionBridgeRef.current.setPolyhedraAutoEnabled(false);
    sessionBridgeRef.current.setHasCustomColorPalette(
      archivePalette !== undefined && archivePalette !== globalPalette,
    );
    sessionBridgeRef.current.markBondSpecsHydrated(archive.structure.current);
    sessionBridgeRef.current.setVectorField(archive.vectorField ?? null);
    sessionBridgeRef.current.setSettings((prev) => ({
      ...archive.viewerSettings,
      projection: restoredProjection,
      theme: prev.theme,
    }));
  }, []);

  const handleLargeEditViewportGuard = useCallback(
    ({
      exceedsLimit,
      disableBonds,
    }: {
      readonly exceedsLimit: boolean;
      readonly disableBonds: boolean;
    }) => {
      if (exceedsLimit) {
        sessionBridgeRef.current.setPolyhedraAutoEnabled(false);
        sessionBridgeRef.current.setSettings((prev) => ({
          ...prev,
          showBonds: false,
          showPolyhedra: false,
          hiddenAtomIds: [],
        }));
      } else if (disableBonds) {
        sessionBridgeRef.current.setSettings((prev) => ({
          ...prev,
          showBonds: false,
          hiddenAtomIds: [],
        }));
      } else {
        sessionBridgeRef.current.setSettings((prev) =>
          (prev.hiddenAtomIds?.length ?? 0) > 0 ? { ...prev, hiddenAtomIds: [] } : prev,
        );
      }
    },
    [],
  );

  const handleResetSymmetryForLoad = useCallback((nextSymprec?: number) => {
    sessionBridgeRef.current.resetSymmetryState(nextSymprec);
  }, []);

  const handleWindowDropBridge = useCallback((content: string, filename: string) => {
    windowDropHandlerRef.current(content, filename);
  }, []);
  const handleWindowDropRawFilesBridge = useCallback(
    (files: FileList | readonly File[]): boolean => {
      return windowDropRawFilesRef.current(files);
    },
    [],
  );
  const handleWindowDropProjectZipBridge = useCallback((file: File) => {
    windowDropProjectZipRef.current(file);
  }, []);
  const handleWindowDropDirectoryHandlesBridge = useCallback(
    (handles: readonly FileSystemDirectoryHandleLike[]): boolean => {
      return windowDropDirectoryHandlesRef.current(handles);
    },
    [],
  );
  const handleWindowDropProjectEntriesBridge = useCallback(
    (entries: readonly FileSystemEntryLike[]) => {
      windowDropProjectEntriesRef.current(entries);
    },
    [],
  );

  const editorSession = useEditorSession({
    initialEditor: initialTab.editor,
    disableBeforeUnload: true,
    onWindowDropFile: handleWindowDropBridge,
    onWindowDropRawFiles: handleWindowDropRawFilesBridge,
    onWindowDropProjectZip: handleWindowDropProjectZipBridge,
    onWindowDropDirectoryHandles: handleWindowDropDirectoryHandlesBridge,
    onWindowDropProjectEntries: handleWindowDropProjectEntriesBridge,
    onClearTransientViewport: handleClearTransientViewport,
    onNewStructureViewportReset: handleNewStructureViewportReset,
    onProjectArchiveViewportRestore: handleProjectArchiveViewportRestore,
    onLargeEditViewportGuard: handleLargeEditViewportGuard,
    onResetSymmetryForLoad: handleResetSymmetryForLoad,
    onCloseImportModal: modals.closeImport,
    onOpenAddAtomWithFrac: modals.openAddAtomWithFrac,
    onParseError: setParseError,
    onOperationError: setOperationError,
    onInfoNotice: setInfoNotice,
  });

  const viewportState = useViewportSettings({
    editor: editorSession.editor,
    setEditor: editorSession.setEditor,
    viewportRef,
    onInfoNotice: setInfoNotice,
  });

  const {
    setSettings,
    setPolyhedraAutoEnabled,
    setLastPickedAtom,
    setActiveAxisPreset,
    clearPendingMeasurement,
    clearAllMeasurements,
    setDisambiguation,
    setBoxSelectMode,
    handleUpdateSettings,
    handleSetColorPalette,
    hideAtoms,
    showAllAtoms,
  } = viewportState;
  const { setEditor, editorRef, bumpCameraResetKey } = editorSession;

  const handleClearLastPickedAtom = useCallback(() => {
    setLastPickedAtom(null);
  }, [setLastPickedAtom]);

  const handleStandardizeCameraReset = useCallback(
    (atomCount: number) => {
      setLastPickedAtom(null);
      setActiveAxisPreset(null);
      bumpCameraResetKey();
      if (atomCount > LARGE_STRUCTURE_ATOM_THRESHOLD) {
        setPolyhedraAutoEnabled(false);
        setSettings((prev) => ({
          ...prev,
          showBonds: false,
          showPolyhedra: false,
          hiddenAtomIds: [],
        }));
        setInfoNotice(t('runtime.standardizedLargeCell', { count: atomCount }));
      } else {
        setSettings((prev) =>
          (prev.hiddenAtomIds?.length ?? 0) > 0 ? { ...prev, hiddenAtomIds: [] } : prev,
        );
      }
    },
    [
      setLastPickedAtom,
      setActiveAxisPreset,
      bumpCameraResetKey,
      setPolyhedraAutoEnabled,
      setSettings,
      setInfoNotice,
      t,
    ],
  );

  const symmetryState = useSymmetryState({
    structure: editorSession.structure,
    editorRef,
    setEditor,
    runEdit: editorSession.runEdit,
    onClearLastPickedAtom: handleClearLastPickedAtom,
    onStandardizeCameraReset: handleStandardizeCameraReset,
    onOperationError: setOperationError,
  });

  const getTabLimitNotice = useCallback(
    (maxTabs: number) => t('tabs.limitReachedNotice', { max: maxTabs }),
    [t],
  );

  const workspaceTabs = useWorkspaceTabs({
    initialTab,
    viewportRef,
    editor: editorSession.editor,
    formula: editorSession.formula,
    sourceLabel: editorSession.sourceLabel,
    activeSampleId: editorSession.activeSampleId,
    ioWarnings: editorSession.ioWarnings,
    settings: viewportState.settings,
    polyhedraAutoEnabled: viewportState.polyhedraAutoEnabled,
    globalColorPalette: viewportState.globalColorPalette,
    hasCustomColorPalette: viewportState.hasCustomColorPalette,
    vectorField: viewportState.vectorField,
    interactionMode: viewportState.interactionMode,
    measurementKeys: viewportState.measurementKeys,
    measurementMode: viewportState.measurementMode,
    measurements: viewportState.measurements,
    pendingMeasurementKeys: viewportState.pendingMeasurementKeys,
    activeAxisPreset: viewportState.activeAxisPreset,
    symprec: symmetryState.symprec,
    symmetryAnalysis: symmetryState.symmetryAnalysis,
    hydrateEditorSession: editorSession.hydrateEditorSession,
    hydrateViewportSession: viewportState.hydrateViewportSession,
    hydrateSymmetryState: symmetryState.hydrateSymmetryState,
    parseTextToAction: editorSession.parseTextToAction,
    requestLoadAction: editorSession.requestLoadAction,
    onCloseImportModal: modals.closeImport,
    onInfoNotice: setInfoNotice,
    getTabLimitNotice,
    hasBackgroundDirtyTabs,
  });

  const activeWorkspaceTabItem =
    workspaceTabs.tabItems.find((tab) => tab.isActive) ?? null;
  const activeTreeFilePath = activeWorkspaceTabItem?.projectFilePath ?? null;
  const activeStructureWatchLabel =
    activeWorkspaceTabItem?.sourceLabel || editorSession.sourceLabel || null;

  const [electronicWatchContext, setElectronicWatchContext] = useState<{
    readonly paths: readonly string[];
    readonly label: string | null;
  }>({ paths: [], label: null });

  const handleProjectPathsInvalidated = useCallback(
    (projectId: string | null, changedPaths: readonly string[]) => {
      invalidateElectronicHotCacheRef.current(projectId, changedPaths);
    },
    [],
  );

  const handleProjectCacheCleared = useCallback((projectId: string) => {
    evictElectronicHotCacheRef.current(projectId);
  }, []);

  const projectWorkspace = useProjectWorkspace({
    xyzVacuumPadding: editorSession.xyzVacuumPadding,
    activeView: mainView === 'electronic' ? 'electronic' : 'structure',
    activeStructureFilePath: activeTreeFilePath,
    activeStructureLabel: activeStructureWatchLabel,
    activeElectronicSourcePaths: electronicWatchContext.paths,
    activeElectronicLabel: electronicWatchContext.label,
    onProjectPathsInvalidated: handleProjectPathsInvalidated,
    onProjectCacheCleared: handleProjectCacheCleared,
  });

  const electronicWorkspace = useElectronicWorkspace({
    projectIndex: projectWorkspace.projectIndex,
    readNodeFileText: projectWorkspace.readNodeFileText,
    readProjectFileTailText: projectWorkspace.readProjectFileTailText,
    openProjectFileStream: projectWorkspace.openProjectFileStream,
    openProjectWorkerPayload: projectWorkspace.openProjectWorkerPayload,
    openProjectBinarySource: projectWorkspace.openProjectBinarySource,
    resolveEffectiveElementColor: viewportState.resolveEffectiveElementColor,
    electronicGroups: projectWorkspace.electronicGroups,
    groupOverrides: projectWorkspace.groupOverrides,
    electronicCacheGuard: projectWorkspace.electronicCacheGuard,
    disablePersistentElectronicCache: projectWorkspace.isEphemeralProject,
    isHandleMounted: projectWorkspace.isHandleMounted,
    mountedHandleKind: projectWorkspace.mountedHandleKind,
    handlePermission: projectWorkspace.handlePermission,
    onInfoNotice: setInfoNotice,
  });

  invalidateElectronicHotCacheRef.current = electronicWorkspace.invalidateHotCacheByPaths;
  evictElectronicHotCacheRef.current = electronicWorkspace.evictHotCacheForProject;

  useEffect(() => {
    setElectronicWatchContext({
      paths: electronicWorkspace.activeSourcePaths,
      label: electronicWorkspace.groupName,
    });
  }, [electronicWorkspace.activeSourcePaths, electronicWorkspace.groupName]);

  const hasMobileSelectionBar =
    viewportState.interactionMode === 'inspect' &&
    editorSession.editor.selectedAtomIds.size > 0;

  const chrome = useWorkspaceChromeLayout({
    projectTreeMode: deviceProfile.projectTreeMode,
    inspectorMode: deviceProfile.inspectorMode,
    electronicPlotPipeline: deviceProfile.electronicPlotPipeline,
    isProjectHydrating: projectWorkspace.isHydrating,
    hasActiveProject: projectWorkspace.projectIndex !== null,
    hasMobileSelectionBar,
    viewportRef,
  });

  const activeTreeNodeId =
    activeWorkspaceTabItem?.projectNodeId ?? projectWorkspace.activeNodeId;

  const bridge = useProjectElectronicBridge({
    mainView,
    setMainView,
    projectWorkspace,
    electronicWorkspace,
    activeTreeNodeId,
    activeTreeFilePath,
    activeWorkspaceTabItem,
    tabItems: workspaceTabs.tabItems,
    tabsState: workspaceTabs.tabsState,
    liveActive3DDirty: editorSession.editor.isDirty,
    theme: viewportState.settings.theme,
    globalColorPalette: viewportState.globalColorPalette,
    handleSwitchTab: workspaceTabs.handleSwitchTab,
    handleOpenProjectPinnedTab: workspaceTabs.handleOpenProjectPinnedTab,
    captureWorkspaceTabsState: workspaceTabs.captureWorkspaceTabsState,
    replaceWorkspaceTabsState: workspaceTabs.replaceWorkspaceTabsState,
    pendingRemoveProject: modals.pendingRemoveProject,
    onOpenPendingRemoveProject: modals.openPendingRemoveProject,
    onClosePendingRemoveProject: modals.closePendingRemoveProject,
    onBackgroundDirtyChange: setHasBackgroundDirtyTabs,
    requestLoadAction: editorSession.requestLoadAction,
    dismissInfoWarnings: editorSession.dismissInfoWarnings,
    onCloseImportModal: modals.closeImport,
    onCloseFileViewer: modals.closeFileViewer,
    revealProjectTreePanel: chrome.revealProjectTreePanel,
    closeProjectTreePanels: chrome.closeProjectTreePanels,
    onOperationError: setOperationError,
    onInfoNotice: setInfoNotice,
  });

  const analysisState = useStructureAnalysis({
    activeTabId: workspaceTabs.activeTabId,
    analysisTabs: workspaceTabs.analysisTabs,
    structure: editorSession.structure,
    sourceLabel: editorSession.sourceLabel,
    formula: editorSession.formula,
    isAnalysisTabActive,
    projectIndex: projectWorkspace.projectIndex,
    projectReferenceNodeId: projectWorkspace.projectReferenceNodeId,
    loadProjectNodeStructure: projectWorkspace.loadNodeStructure,
  });

  const handleOpenBatchAnalysisFromAnalysis = useCallback(() => {
    modals.openBatchAnalysis(
      workspaceTabs.analysisTabs.length <= 1 && projectWorkspace.selectedNodeIds.size > 0
        ? 'project-nodes'
        : 'open-tabs',
    );
  }, [
    modals.openBatchAnalysis,
    workspaceTabs.analysisTabs.length,
    projectWorkspace.selectedNodeIds.size,
  ]);

  const handleOpenBatchAnalysisFromSidebar = useCallback(() => {
    modals.openBatchAnalysis('project-nodes');
  }, [modals.openBatchAnalysis]);

  const handleBinaryFileNotice = useCallback(
    (file: ProjectFileEntry) => {
      setInfoNotice(
        t('projectTree.binaryNotPreviewableNotice', { name: file.name }),
      );
    },
    [setInfoNotice, t],
  );

  const handleSelectAnalysisAtoms = useCallback(
    (atomIds: readonly string[]) => {
      const hiddenSet = new Set(viewportState.settings.hiddenAtomIds ?? []);
      const uniqueIds = Array.from(new Set(atomIds)).filter((id) => !hiddenSet.has(id));
      if (uniqueIds.length === 0) return;
      const currentSelected = editorRef.current.selectedAtomIds;
      const isSameSelection =
        currentSelected.size === uniqueIds.length &&
        uniqueIds.every((id) => currentSelected.has(id));
      if (isSameSelection) {
        setEditor((prev) => clearSelection(prev));
      } else {
        setEditor((prev) => setSelectedAtomIds(prev, uniqueIds));
      }
      setLastPickedAtom(null);
    },
    [viewportState.settings.hiddenAtomIds, editorRef, setEditor, setLastPickedAtom],
  );

  const handleHideSelected = useCallback(() => {
    const selected = editorRef.current.selectedAtomIds;
    if (selected.size === 0) return;
    hideAtoms(Array.from(selected));
  }, [editorRef, hideAtoms]);

  windowDropHandlerRef.current = workspaceTabs.handleWindowDropFile;
  windowDropRawFilesRef.current = (files: FileList | readonly File[]): boolean => {
    if (mainView === 'electronic') {
      editorSession.resetWindowDragState();
      void electronicWorkspace.loadStandaloneElectronicFiles(files);
      return true;
    }
    return false;
  };
  windowDropProjectZipRef.current = (file: File) => {
    void bridge.handleImportProjectZip(file);
  };
  windowDropDirectoryHandlesRef.current = (
    handles: readonly FileSystemDirectoryHandleLike[],
  ): boolean => {
    if (mainView === 'electronic') {
      editorSession.resetWindowDragState();
      void electronicWorkspace.loadElectronicFolder({
        kind: 'directory-handles',
        handles,
      });
      return true;
    }
    return false;
  };
  windowDropProjectEntriesRef.current = (entries: readonly FileSystemEntryLike[]) => {
    if (mainView === 'electronic') {
      editorSession.resetWindowDragState();
      void electronicWorkspace.loadElectronicFolder({
        kind: 'entries',
        entries,
      });
      return;
    }
    void bridge.handleImportProjectFolder(entries);
  };

  sessionBridgeRef.current = {
    setSettings,
    setPolyhedraAutoEnabled,
    setHasCustomColorPalette: viewportState.setHasCustomColorPalette,
    getGlobalColorPalette: () => viewportState.globalColorPalette,
    setVectorField: viewportState.setVectorField,
    setLastPickedAtom,
    clearPendingMeasurement,
    clearAllMeasurements,
    setDisambiguation,
    setBoxSelectMode,
    setActiveAxisPreset,
    resetSymmetryState: symmetryState.resetSymmetryState,
    markBondSpecsHydrated: viewportState.markBondSpecsHydrated,
  };

  const { handleSyncTheme, handleSyncColorPalette, allowNextUnloadOnce } = workspaceTabs;
  const { syncThemeAcrossSessions, syncColorPaletteAcrossSessions } = bridge;

  const handleUpdateSettingsWithThemeSync = useCallback(
    (patch: Partial<ViewerSettings>) => {
      if (patch.colorPalette !== undefined) {
        const { colorPalette, ...restPatch } = patch;
        const { syncedGlobally } = handleSetColorPalette(colorPalette);
        if (syncedGlobally) {
          handleSyncColorPalette(colorPalette);
          syncColorPaletteAcrossSessions(colorPalette);
        }
        if (Object.keys(restPatch).length > 0) {
          handleUpdateSettings(restPatch);
        }
      } else {
        handleUpdateSettings(patch);
      }
      if (patch.theme !== undefined) {
        handleSyncTheme(patch.theme);
        syncThemeAcrossSessions(patch.theme);
      }
    },
    [
      handleSetColorPalette,
      handleSyncColorPalette,
      syncColorPaletteAcrossSessions,
      handleUpdateSettings,
      handleSyncTheme,
      syncThemeAcrossSessions,
    ],
  );

  const handleChangeThemeWithTransition = useCallback(
    (
      nextTheme: ThemeMode,
      origin: ThemeTransitionOrigin | null,
      beforeCommit?: () => void,
    ) => {
      if (nextTheme === viewportState.settings.theme) {
        beforeCommit?.();
        return;
      }

      triggerRadialThemeTransition(origin, () => {
        beforeCommit?.();
        const isDark = nextTheme === 'dark';
        document.documentElement.classList.toggle('dark', isDark);
        const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
        if (meta) {
          meta.content = isDark ? '#0B0D10' : '#F5F7FA';
        }
        // Synchronously repaint WebGL canvas & AxisGizmo prior to View Transition snapshot capture
        viewportRef.current?.syncThemeImmediate(nextTheme);
        handleUpdateSettingsWithThemeSync({ theme: nextTheme });
      });
    },
    [viewportState.settings.theme, handleUpdateSettingsWithThemeSync],
  );

  useEffect(() => {
    if (mainView !== 'electronic') {
      setElectronicCanvasEntered(false);
      return;
    }
    if (reducedMotion) {
      setElectronicCanvasEntered(true);
      return;
    }
    let rafId = requestAnimationFrame(() => {
      rafId = requestAnimationFrame(() => {
        setElectronicCanvasEntered(true);
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [mainView, reducedMotion]);

  const disambiguationPresent = useExitPresence(viewportState.disambiguation !== null);
  const lastDisambiguationRef = useRef<DisambiguationState | null>(
    viewportState.disambiguation,
  );
  if (viewportState.disambiguation !== null) {
    lastDisambiguationRef.current = viewportState.disambiguation;
  }
  const activeDisambiguation =
    viewportState.disambiguation ?? lastDisambiguationRef.current;

  const handleOpenImportNewTab = useCallback(() => {
    modals.openImportWithTarget(workspaceTabs.canAddTab ? 'new-tab' : 'replace');
  }, [modals.openImportWithTarget, workspaceTabs.canAddTab]);

  const {
    switchElectronicTab,
    loadStandaloneElectronicFiles,
  } = electronicWorkspace;

  const handleSelectElectronicTab = useCallback(
    (tabId: string) => {
      void switchElectronicTab(tabId);
    },
    [switchElectronicTab],
  );

  const handleAddElectronicFiles = useCallback(
    (files: FileList | readonly File[]) => {
      void loadStandaloneElectronicFiles(files, { forceNewTab: true });
    },
    [loadStandaloneElectronicFiles],
  );

  const handleElectronicTabLimitReached = useCallback(() => {
    setInfoNotice(t('electronic.tabLimitReachedNotice', { max: MAX_ELECTRONIC_TABS }));
  }, [setInfoNotice, t]);

  const handleDismissDisambiguation = useCallback(
    () => setDisambiguation(null),
    [setDisambiguation],
  );
  const handleExitBoxSelectMode = useCallback(
    () => setBoxSelectMode(false),
    [setBoxSelectMode],
  );
  const handleClearSelection = useCallback(() => {
    setEditor((prev) => clearSelection(prev));
    setLastPickedAtom(null);
  }, [setEditor, setLastPickedAtom]);
  const handleClearMeasurement = useCallback(
    () => clearAllMeasurements(),
    [clearAllMeasurements],
  );

  const anyModalOpen =
    modals.hasAnyPrimaryModalOpen ||
    modals.pendingUpdateConfirm ||
    modals.pendingRemoveProject !== null ||
    (chrome.isProjectTreeOverlay && chrome.overlayProjectTreeOpen) ||
    (chrome.isInspectorOverlay && chrome.overlayInspectorOpen) ||
    editorSession.pendingLoad !== null ||
    workspaceTabs.pendingCloseTab !== null;

  useKeyboardShortcuts({
    mainView,
    zenMode: chrome.zenMode,
    anyModalOpen,
    interactionMode: viewportState.interactionMode,
    boxSelectMode: viewportState.boxSelectMode,
    selectedCount: editorSession.editor.selectedAtomIds.size,
    hiddenCount: viewportState.settings.hiddenAtomIds?.length ?? 0,
    hasDisambiguation: viewportState.disambiguation !== null,
    hasGizmoPopover: gizmoPopoverOpen,
    hasPendingMeasurement: viewportState.pendingMeasurementKeys.length > 0,
    onUndo: editorSession.handleUndo,
    onRedo: editorSession.handleRedo,
    onDeleteSelected: editorSession.handleDeleteSelected,
    onHideSelected: handleHideSelected,
    onShowAllAtoms: showAllAtoms,
    onDismissDisambiguation: handleDismissDisambiguation,
    onDismissGizmoPopover: () => setGizmoPopoverOpen(false),
    onClearPendingMeasurement: clearPendingMeasurement,
    onCycleMeasurementMode: viewportState.handleCycleMeasurementMode,
    onToggleBoxSelectMode: viewportState.handleToggleBoxSelectMode,
    onExitBoxSelectMode: handleExitBoxSelectMode,
    onClearSelection: handleClearSelection,
    onExitZenMode: chrome.handleExitZenMode,
    onToggleZenMode: chrome.handleToggleZenMode,
    onOpenShortcuts: modals.openShortcuts,
    onOpenSnapshot: modals.openSnapshot,
  });

  const handleCaptureSnapshot = useCallback(
    (options: SnapshotOptions): Promise<Blob> => {
      const handle = viewportRef.current;
      if (!handle) {
        return Promise.reject(new Error(t('runtime.viewportNotReady')));
      }
      return handle.captureSnapshot(options);
    },
    [t],
  );

  const hasElectronicData =
    electronicWorkspace.bandData !== null ||
    electronicWorkspace.dosData !== null ||
    Boolean(
      electronicWorkspace.plotSettings.showUnfolded &&
        electronicWorkspace.unfoldedBand &&
        electronicWorkspace.unfoldedBand.nPrimKpoints > 0 &&
        electronicWorkspace.unfoldedBand.nSuperBands > 0,
    );

  const handleOpenUnfoldingKpointsFromToolbar = useCallback(() => {
    modals.openUnfoldingKpointsModal();
  }, [modals.openUnfoldingKpointsModal]);

  const handleHeaderExport = useCallback(() => {
    if (mainView === 'electronic') {
      if (hasElectronicData) {
        modals.openElectronicExport();
      }
      return;
    }
    modals.openExport();
  }, [mainView, hasElectronicData, modals.openElectronicExport, modals.openExport]);

  const { applyUpdate } = appVersion;

  const handleRequestApplyUpdate = useCallback(() => {
    requestApplyPwaUpdate({
      anyTabDirty: workspaceTabs.anyTabDirty,
      openPendingUpdateConfirm: modals.openPendingUpdateConfirm,
      applyUpdate,
    });
  }, [workspaceTabs.anyTabDirty, modals.openPendingUpdateConfirm, applyUpdate]);

  const handleConfirmDiscardAndUpdate = useCallback(() => {
    confirmDiscardAndApplyPwaUpdate({
      closePendingUpdateConfirm: modals.closePendingUpdateConfirm,
      allowNextUnloadOnce,
      applyUpdate,
    });
  }, [modals.closePendingUpdateConfirm, allowNextUnloadOnce, applyUpdate]);

  const handleDismissParseError = useCallback(() => setParseError(null), []);
  const handleDismissOperationError = useCallback(() => setOperationError(null), []);
  const handleDismissInfoNotice = useCallback(() => setInfoNotice(null), [setInfoNotice]);
  const handleReloadStaleResourceClick = useCallback(() => {
    void bridge.handleReloadStaleResource();
  }, [bridge.handleReloadStaleResource]);

  const handleToggleMultiSelect = useCallback(() => {
    setEditor((prev) => setMultiSelectMode(prev, !prev.multiSelectMode));
  }, [setEditor]);

  const handleToggleHeaderTheme = useCallback(
    (origin: ThemeTransitionOrigin | null, beforeCommit?: () => void) => {
      handleChangeThemeWithTransition(
        viewportState.settings.theme === 'dark' ? 'light' : 'dark',
        origin,
        beforeCommit,
      );
    },
    [viewportState.settings.theme, handleChangeThemeWithTransition],
  );

  const handleChangeProjection = useCallback(
    (projection: ViewerSettings['projection']) => {
      handleUpdateSettings({ projection });
    },
    [handleUpdateSettings],
  );

  // Auto-close AxisGizmo popover on Zen mode, non-3D view, or expanded mobile sheet
  useEffect(() => {
    if (
      chrome.zenMode ||
      mainView !== '3d' ||
      chrome.mobileSheetSnap === 'half' ||
      chrome.mobileSheetSnap === 'full'
    ) {
      setGizmoPopoverOpen(false);
    }
  }, [chrome.zenMode, mainView, chrome.mobileSheetSnap]);

  const handleToggleGizmoPopover = useCallback(() => {
    setGizmoPopoverOpen((prev) => !prev);
  }, []);

  const handleCloseGizmoPopover = useCallback(() => {
    setGizmoPopoverOpen(false);
  }, []);

  const handleLiveGizmoEuler = useCallback(
    (euler: { readonly x: number; readonly y: number; readonly z: number }) => {
      gizmoLiveSyncRef.current?.syncEulerFromLiveCamera(euler);
    },
    [],
  );

  const handleApplyGizmoCameraState = useCallback(
    (next: CameraSnapshotState) => {
      if (next.projection !== viewportState.settings.projection) {
        handleChangeProjection(next.projection);
      }
      viewportRef.current?.setCameraState(next);
    },
    [viewportState.settings.projection, handleChangeProjection],
  );

  const handleApplyGizmoBookmark = useCallback(
    (slotIndex: 0 | 1 | 2): boolean => {
      const resolved = workspaceTabs.handleResolveCameraBookmark(slotIndex);
      if (!resolved) return false;
      handleApplyGizmoCameraState(resolved);
      return true;
    },
    [workspaceTabs, handleApplyGizmoCameraState],
  );

  const handleSelectEquivalentVoid = useCallback(() => {
    void symmetryState.handleSelectEquivalent();
  }, [symmetryState.handleSelectEquivalent]);

  const {
    projectTreeLayoutSlice,
    projectTreeDataSlice,
    projectTreeElectronicSlice,
    projectTreeLiveSyncSlice,
    inspectorLayoutSlice,
    inspectorInspectSlice,
    inspectorDisplaySlice,
    inspectorSymmetrySlice,
    inspectorAnalysisSlice,
  } = useWorkspacePanelSlices({
    deviceProfile,
    chrome,
    mainView,
    activeTreeNodeId,
    activeTreeFilePath,
    editorSession,
    viewportState,
    symmetryState,
    analysisState,
    analysisTabs: workspaceTabs.analysisTabs,
    projectWorkspace,
    electronicWorkspace,
    bridge,
    onUpdateSettingsWithThemeSync: handleUpdateSettingsWithThemeSync,
    onClearMeasurement: handleClearMeasurement,
    onClearInspectorSelection: handleClearSelection,
    onSelectAnalysisAtoms: handleSelectAnalysisAtoms,
    onAnalysisTabActiveChange: setIsAnalysisTabActive,
    onOpenBatchAnalysisFromSidebar: handleOpenBatchAnalysisFromSidebar,
    onOpenBatchAnalysisFromAnalysis: handleOpenBatchAnalysisFromAnalysis,
    onOpenFileViewer: modals.openFileViewer,
    onBinaryFileNotice: handleBinaryFileNotice,
  });

  return (
    <div
      data-built-in-demo-status={bridge.builtInDemoStatus}
      className="flex h-full w-full flex-col overflow-hidden bg-[var(--color-canvas)] text-[var(--color-text)]"
    >
      {/* Single-Row Top Header (always accessible, including Zen presentation mode) */}
      <AppHeader
        formula={editorSession.formula}
        sourceLabel={editorSession.sourceLabel}
        isDirty={editorSession.editor.isDirty}
        mainView={mainView}
        electronicGroupName={electronicWorkspace.groupName}
        electronicGapSummary={bridge.electronicGapSummary}
        hasElectronicData={hasElectronicData}
        zenMode={chrome.zenMode}
        interactionMode={viewportState.interactionMode}
        theme={viewportState.settings.theme}
        headerTier={deviceProfile.headerTier}
        inspectorMode={deviceProfile.inspectorMode}
        useTouchTargetSizing={deviceProfile.useTouchTargetSizing}
        inspectorOpen={chrome.inspectorOpen}
        projectTreeOpen={chrome.projectTreeOpen}
        hasActiveProject={projectWorkspace.projectIndex !== null}
        onChangeMainView={bridge.handleChangeMainView}
        onToggleMode={viewportState.handleToggleMode}
        onToggleProjectTree={chrome.handleToggleProjectTree}
        onToggleZenMode={chrome.handleToggleZenMode}
        onOpenShortcuts={modals.openShortcuts}
        onOpenSnapshot={modals.openSnapshot}
        onOpenExport={handleHeaderExport}
        onToggleTheme={handleToggleHeaderTheme}
        onToggleInspector={chrome.handleToggleInspector}
      />

      {/* Unified Workspace Tab Bar (permanently mounted in both 3D and Band & DOS views; hidden in Zen mode) */}
      {!chrome.zenMode && (
        <WorkspaceTabBar
          viewMode={mainView}
          projectId={projectWorkspace.projectIndex?.id ?? null}
          tabs={workspaceTabs.tabItems}
          tabGroups={workspaceTabs.tabGroups}
          maxTabs={MAX_WORKSPACE_TABS}
          canAddTab={workspaceTabs.canAddTab}
          onSelectTab={workspaceTabs.handleSwitchTab}
          onCloseTab={workspaceTabs.handleRequestCloseTab}
          onNewTab={handleOpenImportNewTab}
          onDuplicateTab={workspaceTabs.handleDuplicateActiveTab}
          onReorderTabs={workspaceTabs.handleReorderTabs}
          onCreateTabGroup={workspaceTabs.handleCreateTabGroup}
          onAddTabToGroup={workspaceTabs.handleAddTabToGroup}
          onRemoveTabFromGroup={workspaceTabs.handleRemoveTabFromGroup}
          onToggleTabGroupCollapsed={workspaceTabs.handleToggleTabGroupCollapsed}
          onRenameTabGroup={workspaceTabs.handleRenameTabGroup}
          onRecolorTabGroup={workspaceTabs.handleRecolorTabGroup}
          onUngroupTabGroup={workspaceTabs.handleUngroupTabGroup}
          electronicTabs={electronicWorkspace.electronicTabs}
          electronicTabGroups={electronicWorkspace.electronicTabGroups}
          maxElectronicTabs={MAX_ELECTRONIC_TABS}
          canAddElectronicTab={electronicWorkspace.canAddElectronicTab}
          onSelectElectronicTab={handleSelectElectronicTab}
          onCloseElectronicTab={electronicWorkspace.closeElectronicTab}
          onAddElectronicFiles={handleAddElectronicFiles}
          onLoadElectronicFolder={electronicWorkspace.loadElectronicFolder}
          onElectronicTabLimitReached={handleElectronicTabLimitReached}
          onReorderElectronicTabs={electronicWorkspace.reorderElectronicTabs}
          onCreateElectronicTabGroup={electronicWorkspace.createElectronicTabGroup}
          onAddElectronicTabToGroup={electronicWorkspace.addElectronicTabToGroup}
          onRemoveElectronicTabFromGroup={electronicWorkspace.removeElectronicTabFromGroup}
          onToggleElectronicTabGroupCollapsed={
            electronicWorkspace.toggleElectronicTabGroupCollapsed
          }
          onRenameElectronicTabGroup={electronicWorkspace.renameElectronicTabGroup}
          onRecolorElectronicTabGroup={electronicWorkspace.recolorElectronicTabGroup}
          onUngroupElectronicTabGroup={electronicWorkspace.ungroupElectronicTabGroup}
          useTouchTargetSizing={deviceProfile.useTouchTargetSizing}
        />
      )}

      {/* Main Split Workspace */}
      <main
        ref={chrome.mainRef}
        className={`relative flex min-h-0 flex-1 overflow-hidden ${
          chrome.isBottomSheetMode ? 'flex-col' : 'flex-row'
        }`}
      >
        {/* Left Project File Tree (Docked 268px sidebar or slide-over overlay drawer; hidden in Zen mode) */}
        {!chrome.zenMode && (
          <ErrorBoundary
            scopeLabel={t('errorBoundary.scopeProjectTree')}
            resetKey={projectWorkspace.projectIndex?.id ?? 'no-project'}
            className={
              chrome.isProjectTreeOverlay
                ? 'fixed inset-y-0 left-0 z-50 w-[min(84vw,312px)] max-w-full border-r border-[var(--color-border)] shadow-2xl'
                : chrome.projectTreeOpen
                  ? 'w-[268px] shrink-0 border-r border-[var(--color-border)]'
                  : 'hidden'
            }
          >
            <ProjectTreeSidebar
              layout={projectTreeLayoutSlice}
              tree={projectTreeDataSlice}
              electronic={projectTreeElectronicSlice}
              liveSync={projectTreeLiveSyncSlice}
            />
          </ErrorBoundary>
        )}

        {/* Main Canvas Stage: keeps 3D WebGL mounted without collapsing dimensions while switching to Band & DOS */}
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <WorkspaceBannerStack
            mainView={mainView}
            zenMode={chrome.zenMode}
            isCompactAxisBar={deviceProfile.isCompactAxisBar}
            headerTier={deviceProfile.headerTier}
            appUpdateStatus={appVersion.status}
            pwaBannerVisible={appVersion.bannerVisible}
            isApplyingUpdate={appVersion.isApplyingUpdate}
            onRequestApplyUpdate={handleRequestApplyUpdate}
            onDismissPwaBanner={appVersion.dismissBanner}
            staleActiveResource={projectWorkspace.staleActiveResource}
            onReloadStaleResource={handleReloadStaleResourceClick}
            onDismissStaleActiveResource={projectWorkspace.dismissStaleActiveResource}
            combinedWarnings={editorSession.combinedWarnings}
            structureKey={editorSession.structureKey}
            loadNoticeKey={editorSession.loadNoticeKey}
            infoWarningsEligible={editorSession.infoWarningsEligible}
            onDismissInfoWarnings={editorSession.dismissInfoWarnings}
            parseError={parseError}
            onDismissParseError={handleDismissParseError}
            operationError={operationError}
            onDismissOperationError={handleDismissOperationError}
            infoNotice={infoNotice}
            infoNoticeKey={infoNoticeKey}
            onDismissInfoNotice={handleDismissInfoNotice}
            onExitZenMode={chrome.handleExitZenMode}
          />

          <div
            aria-hidden={mainView !== '3d' || undefined}
            className={
              mainView === '3d'
                ? `relative h-full w-full opacity-100 ${
                    reducedMotion
                      ? ''
                      : 'transition-[opacity] duration-[150ms] [transition-timing-function:var(--ease-instrument)]'
                  }`
                : 'pointer-events-none invisible absolute inset-0 opacity-0'
            }
          >
            <ErrorBoundary
              scopeLabel={t('errorBoundary.scopeViewport3d')}
              resetKey={`${workspaceTabs.activeTabId}:${editorSession.structureKey}`}
            >
              <Suspense fallback={<div className="h-full w-full" />}>
                <ViewportCanvas
                  ref={viewportRef}
                  sceneData={viewportState.sceneData}
                  lattice={editorSession.structure.lattice}
                  structureKey={editorSession.structureKey}
                  cameraResetKey={editorSession.cameraResetKey}
                  theme={viewportState.settings.theme}
                  projection={viewportState.settings.projection}
                  showUnitCell={viewportState.settings.showUnitCell}
                  showSelectiveDynamics={viewportState.settings.showSelectiveDynamics}
                  showPolyhedra={viewportState.settings.showPolyhedra ?? false}
                  polyhedronOpacity={viewportState.settings.polyhedronOpacity ?? 0.42}
                  showPolyhedronEdges={viewportState.settings.showPolyhedronEdges ?? true}
                  shadingStyle={viewportState.settings.shadingStyle ?? 'standard'}
                  silhouetteOutline={viewportState.settings.silhouetteOutline ?? false}
                  depthCueing={viewportState.settings.depthCueing ?? false}
                  latticePlanesData={viewportState.latticePlanesData}
                  latticePlaneRules={viewportState.latticePlaneRules}
                  vectorFieldData={viewportState.vectorFieldRenderData}
                  vectorOverlaySettings={viewportState.vectorOverlaySettings}
                  measurementAtoms={viewportState.measurementAtoms}
                  resolvedMeasurements={viewportState.resolvedMeasurements}
                  pendingMeasurementAtoms={viewportState.pendingMeasurementAtoms}
                  highlightAnnotations={viewportState.highlightAnnotations}
                  interactionMode={viewportState.interactionMode}
                  boxSelectMode={viewportState.boxSelectMode}
                  multiSelectMode={editorSession.editor.multiSelectMode}
                  zenMode={chrome.zenMode}
                  mobileSheetSnap={chrome.mobileSheetSnap}
                  isBottomSheetMode={chrome.isBottomSheetMode}
                  isCompactLandscape={chrome.isCompactLandscapeMode}
                  hasMobileBottomBar={hasMobileSelectionBar}
                  onPick={viewportState.handleViewportPick}
                  onBoxSelectCommit={viewportState.handleViewportBoxSelect}
                  onRemoveMeasurement={viewportState.removeMeasurement}
                  gizmoPopoverOpen={gizmoPopoverOpen}
                  onToggleGizmoPopover={handleToggleGizmoPopover}
                  onLiveGizmoEuler={handleLiveGizmoEuler}
                  consumePendingCameraState={editorSession.consumePendingCameraState}
                  getInitialBottomInset={chrome.getInitialViewportBottomInset}
                />
              </Suspense>
            </ErrorBoundary>

            {!chrome.zenMode && mainView === '3d' && (
              <AxisGizmoPopover
                open={gizmoPopoverOpen}
                isBottomSheetMode={chrome.isBottomSheetMode}
                isCompactLandscape={chrome.isCompactLandscapeMode}
                hasMobileBottomBar={hasMobileSelectionBar}
                tabCount={workspaceTabs.tabCount}
                bookmarks={workspaceTabs.cameraBookmarks}
                liveSyncRef={gizmoLiveSyncRef}
                getCameraState={() => viewportRef.current?.getCameraState() ?? null}
                onApplyCameraState={handleApplyGizmoCameraState}
                onStepRotate={(axis, deg) =>
                  viewportRef.current?.applyStepRotation(axis, deg) ?? null
                }
                onAlignAxis={(preset) => viewportRef.current?.alignToAxis(preset)}
                onFlip180={() => viewportRef.current?.flipView180() ?? null}
                onSaveBookmark={workspaceTabs.handleSaveCameraBookmark}
                onApplyBookmark={handleApplyGizmoBookmark}
                onClearBookmark={workspaceTabs.handleClearCameraBookmark}
                onApplyAllTabs={workspaceTabs.handleApplyCameraStateToAllTabs}
                onClose={handleCloseGizmoPopover}
              />
            )}

            {/* Top-Left Floating Camera & Axis Alignment Control Bar (hidden in Zen mode) */}
            {!chrome.zenMode && (
              <CameraControlBar
                projection={viewportState.settings.projection}
                activeAxisPreset={viewportState.activeAxisPreset}
                mobileSheetSnap={chrome.mobileSheetSnap}
                isCompactAxisBar={deviceProfile.isCompactAxisBar}
                useTouchTargetSizing={deviceProfile.useTouchTargetSizing}
                interactionMode={viewportState.interactionMode}
                measurementMode={viewportState.measurementMode}
                measurementCount={viewportState.resolvedMeasurements.length}
                pendingMeasurementCount={viewportState.pendingMeasurementKeys.length}
                onChangeProjection={handleChangeProjection}
                onAxisClick={viewportState.handleAxisClick}
                onResetView={viewportState.handleResetView}
                onChangeMeasurementMode={viewportState.setMeasurementMode}
                onClearAllMeasurements={handleClearMeasurement}
              />
            )}

            {/* Desktop Floating Selection Bar + Mobile Context-Switched Bottom Editor Bar (hidden in Zen mode) */}
            {!chrome.zenMode && (
              <ViewportEditorBars
                structure={editorSession.structure}
                canUndo={editorSession.editor.past.length > 0}
                canRedo={editorSession.editor.future.length > 0}
                canResetToBase={
                  editorSession.editor.current !== editorSession.editor.baseState
                }
                pastCount={editorSession.editor.past.length}
                futureCount={editorSession.editor.future.length}
                lastUndoLabel={editorSession.lastUndoLabel}
                lastRedoLabel={editorSession.lastRedoLabel}
                multiSelectMode={editorSession.editor.multiSelectMode}
                boxSelectMode={viewportState.boxSelectMode}
                onUndo={editorSession.handleUndo}
                onRedo={editorSession.handleRedo}
                onResetToBase={editorSession.handleResetToBase}
                onToggleMultiSelect={handleToggleMultiSelect}
                onToggleBoxSelectMode={viewportState.handleToggleBoxSelectMode}
                onOpenBatchSelect={modals.openBatchSelect}
                onOpenSupercell={modals.openSupercell}
                onOpenSlab={modals.openSlab}
                onOpenAddAtom={modals.openAddAtom}
                onOpenUnfoldingKpoints={handleOpenUnfoldingKpointsFromToolbar}
                onWrapCoordinates={editorSession.handleWrapCoordinates}
                interactionMode={viewportState.interactionMode}
                selectedAtomIds={editorSession.editor.selectedAtomIds}
                mobileSheetSnap={chrome.mobileSheetSnap}
                inspectorMode={deviceProfile.inspectorMode}
                hasAnyFinePointer={deviceProfile.hasAnyFinePointer}
                useTouchTargetSizing={deviceProfile.useTouchTargetSizing}
                isCompactLandscape={chrome.isCompactLandscapeMode}
                isPortraitMobileSheet={chrome.isBottomSheetMode}
                isSelectingEquivalent={symmetryState.isSelectingEquivalent}
                onSelectEquivalent={handleSelectEquivalentVoid}
                onQuickSubstitute={editorSession.handleQuickSubstitute}
                onInsertMidpoint={editorSession.handleInsertMidpoint}
                onHideSelected={handleHideSelected}
                onDeleteSelected={editorSession.handleDeleteSelected}
                onClearSelection={handleClearSelection}
                resolveElementColor={viewportState.resolveEffectiveElementColor}
              />
            )}
          </div>

          {mainView === 'electronic' && (
            <div
              className={`h-full w-full ${
                reducedMotion
                  ? 'opacity-100'
                  : `transition-[opacity] duration-[150ms] [transition-timing-function:var(--ease-instrument)] ${
                      electronicCanvasEntered ? 'opacity-100' : 'opacity-0'
                    }`
              }`}
            >
              <ErrorBoundary
                scopeLabel={t('errorBoundary.scopeElectronicPlot')}
                resetKey={`${electronicWorkspace.activeElectronicTabId ?? 'none'}:${electronicWorkspace.groupId ?? 'standalone'}:${electronicWorkspace.status}`}
              >
                <Suspense fallback={null}>
                  <ElectronicPlotCanvas
                    workspace={electronicWorkspace}
                    projectIndex={projectWorkspace.projectIndex}
                    electronicGroups={projectWorkspace.electronicGroups}
                    theme={viewportState.settings.theme}
                    onSelectProjectGroup={bridge.handlePlotElectronicNode}
                    onSelectElectronicGroup={bridge.handleSelectElectronicGroup}
                    onReconnectHandle={bridge.handleReconnectForElectronic}
                    onOpenExportModal={modals.openElectronicExport}
                    onResetWindowDrag={editorSession.resetWindowDragState}
                    mobileSheetSnap={chrome.mobileSheetSnap}
                    plotPipeline={deviceProfile.electronicPlotPipeline}
                    headerTier={deviceProfile.headerTier}
                    isPortraitMobileSheet={chrome.isElectronicMobileFlip}
                    getInitialBottomInset={chrome.getInitialElectronicBottomInset}
                    registerBottomInsetListener={
                      chrome.handleRegisterElectronicBottomInsetListener
                    }
                    zenMode={chrome.zenMode}
                    unfoldedBand={electronicWorkspace.unfoldedBand}
                    showUnfolded={electronicWorkspace.plotSettings.showUnfolded}
                    unfoldMinWeight={electronicWorkspace.plotSettings.unfoldMinWeight}
                    unfoldPointScale={electronicWorkspace.plotSettings.unfoldPointScale}
                    unfoldColorMode={electronicWorkspace.plotSettings.unfoldColorMode}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>
          )}
        </div>

        {/* Exposed viewport tap zone fading smoothly between half and full (78dvh) mobile sheet */}
        {!chrome.zenMode && chrome.isBottomSheetMode && (
          <button
            ref={chrome.mobileBackdropRef}
            type="button"
            tabIndex={chrome.mobileSheetSnap === 'full' ? 0 : -1}
            aria-hidden={chrome.mobileSheetSnap !== 'full' || undefined}
            aria-label={t('inspector.backdropReturnHalfAria')}
            onClick={() => chrome.mobileSheetAnimateToRef.current?.('half')}
            className={`absolute inset-0 z-[25] bg-black/25 backdrop-blur-[1px] ${
              chrome.mobileSheetSnap === 'full'
                ? 'pointer-events-auto opacity-100'
                : 'pointer-events-none opacity-0'
            }`}
          />
        )}

        {/* Responsive Right Rail / Overlay Drawer / Compact Landscape / Mobile Bottom Sheet (hidden in Zen mode) */}
        {!chrome.zenMode && (
          <ErrorBoundary
            scopeLabel={t('errorBoundary.scopeInspector')}
            resetKey={`${mainView}:${workspaceTabs.activeTabId}:${electronicWorkspace.activeElectronicTabId ?? ''}:${electronicWorkspace.groupId ?? ''}`}
            className={chrome.rightPanelBoundaryClassName}
          >
            {mainView === '3d' ? (
              <InspectorPanel
                layout={inspectorLayoutSlice}
                inspect={inspectorInspectSlice}
                display={inspectorDisplaySlice}
                symmetry={inspectorSymmetrySlice}
                analysis={inspectorAnalysisSlice}
              />
            ) : (
              <Suspense fallback={null}>
                <ElectronicControlPanel
                  workspace={electronicWorkspace}
                  projectIndex={projectWorkspace.projectIndex}
                  electronicGroups={projectWorkspace.electronicGroups}
                  groupOverrides={projectWorkspace.groupOverrides}
                  onSetGroupOverride={bridge.handleSetGroupOverride}
                  onResetGroupOverride={bridge.handleResetGroupOverride}
                  inspectorMode={deviceProfile.inspectorMode}
                  open={chrome.inspectorOpen}
                  useTouchTargetSizing={deviceProfile.useTouchTargetSizing}
                  onCloseOverlay={chrome.handleCloseInspectorOverlay}
                  mobileSheetSnap={chrome.mobileSheetSnap}
                  onChangeMobileSheetSnap={chrome.setMobileSheetSnap}
                  onMobileSheetVisualHeightChange={chrome.handleMobileSheetVisualHeightChange}
                  sheetAnimateToRef={chrome.mobileSheetAnimateToRef}
                  onOpenExportModal={modals.openElectronicExport}
                  activeStructureLattice={editorSession.structure.lattice}
                  loadNodeStructure={projectWorkspace.loadNodeStructure}
                  onOpenUnfoldingKpoints={modals.openUnfoldingKpointsModal}
                />
              </Suspense>
            )}
          </ErrorBoundary>
        )}
      </main>

      {/* Overlapping Atom Raycast Disambiguation Menu */}
      {disambiguationPresent && activeDisambiguation && (
        <HitDisambiguationMenu
          open={viewportState.disambiguation !== null}
          candidates={activeDisambiguation.candidates}
          anchorX={activeDisambiguation.x}
          anchorY={activeDisambiguation.y}
          onSelect={viewportState.handleDisambiguationSelect}
          onClose={handleDismissDisambiguation}
          resolveElementColor={viewportState.resolveEffectiveElementColor}
        />
      )}

      {/* Lazy-Loaded Modals + Confirmation Dialogs */}
      <WorkspaceModalsHost
        modals={modals}
        onConfirmDiscardAndUpdate={handleConfirmDiscardAndUpdate}
        onRequestApplyUpdate={handleRequestApplyUpdate}
        parseError={parseError}
        activeTreeNodeId={activeTreeNodeId}
        viewportRef={viewportRef}
        onCaptureSnapshot={handleCaptureSnapshot}
        editorSession={editorSession}
        viewportState={viewportState}
        symmetryState={symmetryState}
        analysisState={analysisState}
        workspaceTabs={workspaceTabs}
        projectWorkspace={projectWorkspace}
        electronicWorkspace={electronicWorkspace}
        appVersion={appVersion}
        projectHandlers={bridge}
      />

      {/* Full-Window Drag & Drop Overlay */}
      <WindowDragOverlay visible={editorSession.windowDragActive && !modals.importOpen} />
    </div>
  );
}

export default App;
