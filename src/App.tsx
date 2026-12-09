import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { AlertTriangle, Minimize2, RefreshCw, Upload } from 'lucide-react';
import type { StructureState, Vec3 } from './core';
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
import type { ProjectArchiveV1 } from './io';
import type { SnapshotOptions } from './renderer';
import {
  AddAtomModal,
  AppHeader,
  BatchAnalysisModal,
  BatchSelectModal,
  CameraControlBar,
  ElectronicControlPanel,
  ElectronicExportModal,
  ElectronicPlotCanvas,
  ErrorBoundary,
  ExportModal,
  HitDisambiguationMenu,
  ImportModal,
  InspectorPanel,
  ProjectTreeSidebar,
  ShortcutsModal,
  SlabBuilderModal,
  SnapshotModal,
  SupercellModal,
  ViewportEditorBars,
  WarningBanner,
  WorkspaceTabBar,
  type BatchAnalysisSourceMode,
  type InspectorAnalysisSlice,
  type InspectorDisplaySlice,
  type InspectorInspectSlice,
  type InspectorLayoutSlice,
  type InspectorSymmetrySlice,
  type MainCanvasView,
  type MobileSheetSnap,
  type ParseErrorState,
  type ProjectTreeDataSlice,
  type ProjectTreeElectronicSlice,
  type ProjectTreeLayoutSlice,
  type ProjectTreeLiveSyncSlice,
  type StructureNotice,
  type ViewportCanvasHandle,
} from './components';
import { Button, ModalShell } from './components/ui';
import {
  LARGE_STRUCTURE_ATOM_THRESHOLD,
  MAX_WORKSPACE_TABS,
  createDefaultWorkspaceTab,
  loadGlobalColorPalette,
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
  type FolderImportInput,
  type ImportTarget,
  type WorkspaceTab,
} from './hooks';
import {
  applyManualGroupOverride,
  buildElectronicGroups,
  findElectronicGroupForStructureNode,
  findPrimaryStructureNodeForElectronicGroup,
  type ElectronicGroup,
  type ElectronicGroupOverride,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type ProjectIndex,
  type ProjectTreeNode,
} from './project';
import { useI18n } from './i18n';
import {
  computeBackdropProgress,
  computeMobileToolbarProgress,
  computeViewportInsetFromSheetHeight,
  triggerRadialThemeTransition,
  useExitPresence,
  useReducedMotion,
  type SheetAnchorMetrics,
  type ThemeTransitionOrigin,
} from './motion';

const ViewportCanvas = lazy(() =>
  import('./components/ViewportCanvas').then((m) => ({ default: m.ViewportCanvas })),
);

interface SessionBridgeHandlers {
  setSettings: Dispatch<SetStateAction<ViewerSettings>>;
  setPolyhedraAutoEnabled: (enabled: boolean) => void;
  setHasCustomColorPalette: (custom: boolean) => void;
  getGlobalColorPalette: () => ViewerSettings['colorPalette'];
  setVectorField: Dispatch<SetStateAction<VectorFieldData | null>>;
  setLastPickedAtom: Dispatch<SetStateAction<RenderAtomInstance | null>>;
  setMeasurementKeys: Dispatch<SetStateAction<readonly string[]>>;
  setDisambiguation: Dispatch<SetStateAction<DisambiguationState | null>>;
  setActiveAxisPreset: Dispatch<SetStateAction<AxisPreset | null>>;
  resetSymmetryState: (nextSymprec?: number) => void;
  markBondSpecsHydrated: (targetStructure: StructureState) => void;
}

const NOOP = () => {};
const EMPTY_STRUCTURE_NOTICES: readonly StructureNotice[] = [];

export function App() {
  const { t } = useI18n();
  const appVersion = useAppVersionCheck();
  const deviceProfile = useDeviceProfile();
  const {
    projectTreeMode,
    inspectorMode,
    electronicPlotPipeline,
    headerTier,
    isCompactAxisBar,
    supportsHoverReveal,
    hasAnyFinePointer,
    useTouchTargetSizing,
  } = deviceProfile;
  const isProjectTreeOverlay = projectTreeMode === 'overlay-drawer';
  const isInspectorDocked = inspectorMode === 'docked';
  const isInspectorOverlay = inspectorMode === 'overlay-drawer';
  const isBottomSheetMode = inspectorMode === 'bottom-sheet';
  const isCompactLandscapeMode = inspectorMode === 'compact-landscape';
  const isElectronicMobileFlip = electronicPlotPipeline === 'mobile-sheet-flip';

  const [initialTab] = useState<WorkspaceTab>(() =>
    createDefaultWorkspaceTab({ colorPalette: loadGlobalColorPalette() }),
  );
  const [mainView, setMainView] = useState<MainCanvasView>('3d');
  const [dockedInspectorOpen, setDockedInspectorOpen] = useState<boolean>(true);
  const [overlayInspectorOpen, setOverlayInspectorOpen] = useState<boolean>(false);
  const [dockedProjectTreeOpen, setDockedProjectTreeOpen] = useState<boolean>(false);
  const [overlayProjectTreeOpen, setOverlayProjectTreeOpen] = useState<boolean>(false);
  const [mobileSheetSnap, setMobileSheetSnap] = useState<MobileSheetSnap>('collapsed');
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
  const [zenMode, setZenMode] = useState<boolean>(false);
  const preZenLayoutRef = useRef<{
    readonly dockedProjectTreeOpen: boolean;
    readonly dockedInspectorOpen: boolean;
    readonly mobileSheetSnap: MobileSheetSnap;
  } | null>(null);
  const [isAnalysisTabActive, setIsAnalysisTabActive] = useState<boolean>(false);

  // Close transient overlay drawers when layout transitions back to docked or sheet modes
  useEffect(() => {
    if (projectTreeMode === 'docked') {
      setOverlayProjectTreeOpen(false);
    }
  }, [projectTreeMode]);

  useEffect(() => {
    if (inspectorMode !== 'overlay-drawer') {
      setOverlayInspectorOpen(false);
    }
  }, [inspectorMode]);

  // Modals
  const [importOpen, setImportOpen] = useState<boolean>(false);
  const [importTarget, setImportTarget] = useState<ImportTarget>('replace');
  const [batchSelectOpen, setBatchSelectOpen] = useState<boolean>(false);
  const [addAtomOpen, setAddAtomOpen] = useState<boolean>(false);
  const [addAtomInitialFrac, setAddAtomInitialFrac] = useState<Vec3 | null>(null);
  const [supercellOpen, setSupercellOpen] = useState<boolean>(false);
  const [slabOpen, setSlabOpen] = useState<boolean>(false);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [snapshotOpen, setSnapshotOpen] = useState<boolean>(false);
  const [electronicExportOpen, setElectronicExportOpen] = useState<boolean>(false);
  const [batchAnalysisOpen, setBatchAnalysisOpen] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [batchAnalysisSource, setBatchAnalysisSource] =
    useState<BatchAnalysisSourceMode>('open-tabs');
  const reducedMotion = useReducedMotion();
  const [staleBannerVisible, setStaleBannerVisible] = useState<boolean>(false);
  const [pwaBannerVisibleState, setPwaBannerVisibleState] = useState<boolean>(false);
  const [electronicCanvasEntered, setElectronicCanvasEntered] = useState<boolean>(false);

  const viewportRef = useRef<ViewportCanvasHandle | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const mobileBackdropRef = useRef<HTMLButtonElement | null>(null);
  const mobileSheetAnimateToRef = useRef<((next: MobileSheetSnap) => void) | null>(null);
  const latestViewportInsetRef = useRef<number>(0);
  const latestElectronicExtraInsetRef = useRef<number>(0);
  const electronicBottomInsetListenerRef = useRef<
    ((insetPx: number, phase?: 'frame' | 'commit') => void) | null
  >(null);
  const latestSheetVisualRef = useRef<{
    visualHeightPx: number;
    anchors: SheetAnchorMetrics;
  } | null>(null);
  const hasMobileSelectionBarRef = useRef<boolean>(false);
  const windowDropHandlerRef = useRef<(content: string, filename: string) => void>(NOOP);
  const windowDropRawFilesRef = useRef<(files: FileList) => boolean>(() => false);
  const windowDropProjectZipRef = useRef<(file: File) => void>(NOOP);
  const windowDropProjectEntriesRef = useRef<
    (entries: readonly FileSystemEntryLike[]) => void
  >(NOOP);
  const didAutoExpandRestoredProjectRef = useRef<boolean>(false);

  const sessionBridgeRef = useRef<SessionBridgeHandlers>({
    setSettings: NOOP,
    setPolyhedraAutoEnabled: NOOP,
    setHasCustomColorPalette: NOOP,
    getGlobalColorPalette: () => loadGlobalColorPalette(),
    setVectorField: NOOP,
    setLastPickedAtom: NOOP,
    setMeasurementKeys: NOOP,
    setDisambiguation: NOOP,
    setActiveAxisPreset: NOOP,
    resetSymmetryState: NOOP,
    markBondSpecsHydrated: NOOP,
  });

  const handleClearTransientViewport = useCallback(
    (options?: {
      readonly resetAxisPreset?: boolean;
      readonly clearLastPicked?: boolean;
    }) => {
      sessionBridgeRef.current.setMeasurementKeys([]);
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
        }));
      } else if (disableBonds) {
        sessionBridgeRef.current.setSettings((prev) => ({
          ...prev,
          showBonds: false,
        }));
      }
    },
    [],
  );

  const handleResetSymmetryForLoad = useCallback((nextSymprec?: number) => {
    sessionBridgeRef.current.resetSymmetryState(nextSymprec);
  }, []);

  const handleCloseImportModal = useCallback(() => {
    setImportOpen(false);
  }, []);

  const handleOpenAddAtom = useCallback(() => {
    setAddAtomInitialFrac(null);
    setAddAtomOpen(true);
  }, []);

  const handleOpenAddAtomWithFrac = useCallback((initialFrac: Vec3 | null) => {
    setAddAtomInitialFrac(initialFrac);
    setAddAtomOpen(true);
  }, []);

  const handleWindowDropBridge = useCallback((content: string, filename: string) => {
    windowDropHandlerRef.current(content, filename);
  }, []);

  const handleWindowDropRawFilesBridge = useCallback((files: FileList): boolean => {
    return windowDropRawFilesRef.current(files);
  }, []);

  const handleWindowDropProjectZipBridge = useCallback((file: File) => {
    windowDropProjectZipRef.current(file);
  }, []);

  const handleWindowDropProjectEntriesBridge = useCallback(
    (entries: readonly FileSystemEntryLike[]) => {
      windowDropProjectEntriesRef.current(entries);
    },
    [],
  );

  const {
    editor,
    setEditor,
    editorRef,
    structure,
    formula,
    structureKey,
    loadNoticeKey,
    infoWarningsEligible,
    dismissInfoWarnings,
    cameraResetKey,
    bumpCameraResetKey,
    activeSampleId,
    sourceLabel,
    ioWarnings,
    combinedWarnings,
    xyzVacuumPadding,
    setXyzVacuumPadding,
    pendingLoad,
    setPendingLoad,
    windowDragActive,
    resetWindowDragState,
    lastUndoLabel,
    lastRedoLabel,
    consumePendingCameraState,
    hydrateEditorSession,
    parseTextToAction,
    requestLoadAction,
    executePendingLoad,
    runEdit,
    handleUndo,
    handleRedo,
    handleResetToBase,
    handleSubstitute,
    handleQuickSubstitute,
    handleSetPosition,
    handleBatchShift,
    handleSetSelectiveDynamics,
    handleDeleteSelected,
    handleWrapCoordinates,
    handleInsertMidpoint,
    handleAddAtomConfirm,
    handleSupercellConfirm,
    handleSlabConfirm,
    handleExportSuccess,
  } = useEditorSession({
    initialEditor: initialTab.editor,
    disableBeforeUnload: true,
    onWindowDropFile: handleWindowDropBridge,
    onWindowDropRawFiles: handleWindowDropRawFilesBridge,
    onWindowDropProjectZip: handleWindowDropProjectZipBridge,
    onWindowDropProjectEntries: handleWindowDropProjectEntriesBridge,
    onClearTransientViewport: handleClearTransientViewport,
    onNewStructureViewportReset: handleNewStructureViewportReset,
    onProjectArchiveViewportRestore: handleProjectArchiveViewportRestore,
    onLargeEditViewportGuard: handleLargeEditViewportGuard,
    onResetSymmetryForLoad: handleResetSymmetryForLoad,
    onCloseImportModal: handleCloseImportModal,
    onOpenAddAtomWithFrac: handleOpenAddAtomWithFrac,
    onParseError: setParseError,
    onOperationError: setOperationError,
    onInfoNotice: setInfoNotice,
  });

  const {
    settings,
    setSettings,
    polyhedraAutoEnabled,
    setPolyhedraAutoEnabled,
    vectorField,
    setVectorField,
    interactionMode,
    lastPickedAtom,
    setLastPickedAtom,
    measurementKeys,
    setMeasurementKeys,
    measurementAtoms,
    disambiguation,
    setDisambiguation,
    activeAxisPreset,
    setActiveAxisPreset,
    sceneData,
    latticePlaneRules,
    latticePlanesData,
    vectorOverlaySettings,
    vectorFieldRenderData,
    globalColorPalette,
    hasCustomColorPalette,
    setHasCustomColorPalette,
    globalElementColors,
    applyElementColorGlobally,
    resolveEffectiveElementColor,
    hydrateViewportSession,
    markBondSpecsHydrated,
    handleUpdateSettings,
    handleSetColorPalette,
    handleUpdateBondSpec,
    handleAddBondSpec,
    handleRemoveBondSpec,
    resetBondSpecsAuto,
    handleSetApplyElementColorGlobally,
    handleSetElementColor,
    handleResetElementColor,
    handleResetAllElementColors,
    handleViewportPick,
    handleDisambiguationSelect,
    handleAxisClick,
    handleResetView,
    handleToggleMode,
  } = useViewportSettings({
    editor,
    setEditor,
    viewportRef,
    onInfoNotice: setInfoNotice,
  });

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
        setSettings((prev) => ({ ...prev, showBonds: false, showPolyhedra: false }));
        setInfoNotice(t('runtime.standardizedLargeCell', { count: atomCount }));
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

  const {
    symprec,
    setSymprec,
    setSymmetryTabActive,
    symmetryAnalysis,
    isSymmetryAnalyzing,
    isSymmetryCacheFresh,
    isSelectingEquivalent,
    isStandardizing,
    symmetryError,
    resetSymmetryState,
    hydrateSymmetryState,
    handleAnalyzeSymmetryManual,
    handleSelectWyckoffOrbit,
    handleSelectEquivalent,
    handleStandardizeCell,
  } = useSymmetryState({
    structure,
    editorRef,
    setEditor,
    runEdit,
    onClearLastPickedAtom: handleClearLastPickedAtom,
    onStandardizeCameraReset: handleStandardizeCameraReset,
    onOperationError: setOperationError,
  });

  const getTabLimitNotice = useCallback(
    (maxTabs: number) => t('tabs.limitReachedNotice', { max: maxTabs }),
    [t],
  );

  const {
    activeTabId,
    tabItems,
    analysisTabs,
    canAddTab,
    anyTabDirty,
    pendingCloseTab,
    handleSwitchTab,
    handleDuplicateActiveTab,
    handleRequestCloseTab,
    handleConfirmCloseTab,
    handleCancelCloseTab,
    handleImportLoadText,
    handleImportSelectSample,
    handleWindowDropFile,
    handleSyncTheme,
    handleSyncColorPalette,
    handleOpenProjectPinnedTab,
    allowNextUnloadOnce,
  } = useWorkspaceTabs({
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
    activeAxisPreset,
    symprec,
    symmetryAnalysis,
    hydrateEditorSession,
    hydrateViewportSession,
    hydrateSymmetryState,
    parseTextToAction,
    requestLoadAction,
    onCloseImportModal: handleCloseImportModal,
    onInfoNotice: setInfoNotice,
    getTabLimitNotice,
  });

  const activeWorkspaceTabItem = tabItems.find((tab) => tab.isActive) ?? null;
  const activeTreeFilePath = activeWorkspaceTabItem?.projectFilePath ?? null;
  const activeStructureWatchLabel =
    activeWorkspaceTabItem?.sourceLabel || sourceLabel || null;

  const [electronicWatchContext, setElectronicWatchContext] = useState<{
    readonly paths: readonly string[];
    readonly label: string | null;
  }>({
    paths: [],
    label: null,
  });

  const projectWorkspace = useProjectWorkspace({
    xyzVacuumPadding,
    activeView: mainView === 'electronic' ? 'electronic' : 'structure',
    activeStructureFilePath: activeTreeFilePath,
    activeStructureLabel: activeStructureWatchLabel,
    activeElectronicSourcePaths: electronicWatchContext.paths,
    activeElectronicLabel: electronicWatchContext.label,
  });

  // Auto-open docked project sidebar once when a cached project restores from IndexedDB
  useEffect(() => {
    if (projectWorkspace.isHydrating || didAutoExpandRestoredProjectRef.current) return;
    didAutoExpandRestoredProjectRef.current = true;
    if (projectWorkspace.projectIndex && projectTreeMode === 'docked') {
      setDockedProjectTreeOpen(true);
    }
  }, [projectWorkspace.isHydrating, projectWorkspace.projectIndex, projectTreeMode]);

  const revealProjectTreePanel = useCallback(() => {
    if (isProjectTreeOverlay) {
      setOverlayInspectorOpen(false);
      if (isBottomSheetMode && mobileSheetSnap !== 'collapsed') {
        mobileSheetAnimateToRef.current?.('collapsed');
      }
      setOverlayProjectTreeOpen(true);
    } else {
      setDockedProjectTreeOpen(true);
    }
  }, [isProjectTreeOverlay, isBottomSheetMode, mobileSheetSnap]);

  const handleEnterZenMode = useCallback(() => {
    if (zenMode) return;
    preZenLayoutRef.current = {
      dockedProjectTreeOpen,
      dockedInspectorOpen,
      mobileSheetSnap,
    };
    setOverlayProjectTreeOpen(false);
    setOverlayInspectorOpen(false);
    // Clear mobile bottom sheet insets so both 3D WebGL & SVG stages expand cleanly
    latestViewportInsetRef.current = 0;
    latestElectronicExtraInsetRef.current = 0;
    viewportRef.current?.setViewportBottomInset(0);
    electronicBottomInsetListenerRef.current?.(0, 'commit');
    if (mainRef.current) {
      mainRef.current.style.setProperty('--mobile-sheet-inset', '0px');
    }
    setZenMode(true);
  }, [zenMode, dockedProjectTreeOpen, dockedInspectorOpen, mobileSheetSnap]);

  const handleExitZenMode = useCallback(() => {
    if (!zenMode) return;
    const saved = preZenLayoutRef.current;
    preZenLayoutRef.current = null;
    setZenMode(false);
    if (saved) {
      setDockedProjectTreeOpen(saved.dockedProjectTreeOpen);
      setDockedInspectorOpen(saved.dockedInspectorOpen);
      setMobileSheetSnap(saved.mobileSheetSnap);
    }
  }, [zenMode]);

  const handleToggleZenMode = useCallback(() => {
    if (zenMode) {
      handleExitZenMode();
    } else {
      handleEnterZenMode();
    }
  }, [zenMode, handleEnterZenMode, handleExitZenMode]);

  const handleToggleProjectTree = useCallback(() => {
    if (zenMode) {
      const saved = preZenLayoutRef.current;
      preZenLayoutRef.current = null;
      setZenMode(false);
      if (saved) {
        setDockedInspectorOpen(saved.dockedInspectorOpen);
        setMobileSheetSnap(saved.mobileSheetSnap);
      }
      if (isProjectTreeOverlay) {
        setOverlayInspectorOpen(false);
        setOverlayProjectTreeOpen(true);
      } else {
        setDockedProjectTreeOpen(true);
      }
      return;
    }

    if (isProjectTreeOverlay) {
      const next = !overlayProjectTreeOpen;
      setOverlayProjectTreeOpen(next);
      if (next) {
        setOverlayInspectorOpen(false);
        if (isBottomSheetMode && mobileSheetSnap !== 'collapsed') {
          mobileSheetAnimateToRef.current?.('collapsed');
        }
      }
    } else {
      setDockedProjectTreeOpen((prev) => !prev);
    }
  }, [
    zenMode,
    isProjectTreeOverlay,
    overlayProjectTreeOpen,
    isBottomSheetMode,
    mobileSheetSnap,
  ]);

  const handleToggleInspector = useCallback(() => {
    if (zenMode) {
      const saved = preZenLayoutRef.current;
      preZenLayoutRef.current = null;
      setZenMode(false);
      if (saved) {
        setDockedProjectTreeOpen(saved.dockedProjectTreeOpen);
        setMobileSheetSnap(saved.mobileSheetSnap);
      }
      if (isInspectorOverlay) {
        setOverlayProjectTreeOpen(false);
        setOverlayInspectorOpen(true);
      } else if (isInspectorDocked) {
        setDockedInspectorOpen(true);
      }
      return;
    }

    if (isInspectorOverlay) {
      const next = !overlayInspectorOpen;
      setOverlayInspectorOpen(next);
      if (next) {
        setOverlayProjectTreeOpen(false);
      }
    } else if (isInspectorDocked) {
      setDockedInspectorOpen((prev) => !prev);
    }
  }, [zenMode, isInspectorOverlay, isInspectorDocked, overlayInspectorOpen]);

  const finalizeProjectImport = useCallback(
    (index: ProjectIndex | null): boolean => {
      if (!index) return false;
      setImportOpen(false);
      revealProjectTreePanel();
      setInfoNotice(
        index.calculationCount > 0
          ? t('projectTree.importedNotice', {
              name: index.name,
              count: index.calculationCount,
            })
          : t('importModal.projectNoCalculations'),
      );
      return true;
    },
    [revealProjectTreePanel, t],
  );

  const {
    importProjectFromZip,
    importProjectFromFolder,
    importProjectFromDirectoryHandle,
    importProjectFromZipHandle,
    pickAndImportDirectoryHandle,
    pickAndImportZipHandle,
    reconnectHandle: reconnectProjectHandle,
    syncNow: syncProjectNow,
    clearStaleActiveResourceForTarget,
    setGroupOverride: setProjectGroupOverride,
    resetGroupOverride: resetProjectGroupOverride,
    loadNodeStructure: loadProjectNodeStructure,
    clearProject,
    setActiveNodeId: setProjectActiveNodeId,
  } = projectWorkspace;

  const handleImportProjectZip = useCallback(
    async (file: File): Promise<boolean> => {
      setOperationError(null);
      const index = await importProjectFromZip(file);
      return finalizeProjectImport(index);
    },
    [importProjectFromZip, finalizeProjectImport],
  );

  const handleImportProjectFolder = useCallback(
    async (input: FolderImportInput): Promise<boolean> => {
      setOperationError(null);
      const index = await importProjectFromFolder(input);
      return finalizeProjectImport(index);
    },
    [importProjectFromFolder, finalizeProjectImport],
  );

  const handleImportProjectDirectoryHandle = useCallback(
    async (dirHandle: FileSystemDirectoryHandleLike): Promise<boolean> => {
      setOperationError(null);
      const index = await importProjectFromDirectoryHandle(dirHandle);
      return finalizeProjectImport(index);
    },
    [importProjectFromDirectoryHandle, finalizeProjectImport],
  );

  const handleImportProjectZipHandle = useCallback(
    async (fileHandle: FileSystemFileHandleLike): Promise<boolean> => {
      setOperationError(null);
      const index = await importProjectFromZipHandle(fileHandle);
      return finalizeProjectImport(index);
    },
    [importProjectFromZipHandle, finalizeProjectImport],
  );

  const handlePickProjectDirectoryHandle = useCallback(async (): Promise<boolean> => {
    setOperationError(null);
    const index = await pickAndImportDirectoryHandle();
    return finalizeProjectImport(index);
  }, [pickAndImportDirectoryHandle, finalizeProjectImport]);

  const handlePickProjectZipHandle = useCallback(async (): Promise<boolean> => {
    setOperationError(null);
    const index = await pickAndImportZipHandle();
    return finalizeProjectImport(index);
  }, [pickAndImportZipHandle, finalizeProjectImport]);

  const projectName = projectWorkspace.projectIndex?.name ?? '';

  const handleReconnectHandle = useCallback(async (): Promise<boolean> => {
    const ok = await reconnectProjectHandle();
    if (ok) {
      setInfoNotice(
        t('projectTree.reconnectSuccessNotice', {
          name: projectName,
        }),
      );
    } else {
      setInfoNotice(t('projectTree.reconnectFailedNotice'));
    }
    return ok;
  }, [reconnectProjectHandle, projectName, t]);

  const handleSyncNow = useCallback(async () => {
    const event = await syncProjectNow();
    if (!event) return;
    const totalChanged =
      event.diff.addedPaths.length +
      event.diff.modifiedPaths.length +
      event.diff.removedPaths.length;
    if (totalChanged > 0) {
      setInfoNotice(
        t('projectTree.syncCompletedChanges', {
          added: event.diff.addedPaths.length,
          updated: event.diff.modifiedPaths.length,
          removed: event.diff.removedPaths.length,
        }),
      );
    } else {
      setInfoNotice(t('projectTree.syncUpToDate'));
    }
  }, [syncProjectNow, t]);

  const electronicWorkspace = useElectronicWorkspace({
    projectIndex: projectWorkspace.projectIndex,
    readNodeFileText: projectWorkspace.readNodeFileText,
    readProjectFileTailText: projectWorkspace.readProjectFileTailText,
    openProjectFileStream: projectWorkspace.openProjectFileStream,
    resolveEffectiveElementColor,
    electronicGroups: projectWorkspace.electronicGroups,
    groupOverrides: projectWorkspace.groupOverrides,
    electronicCacheGuard: projectWorkspace.electronicCacheGuard,
    isHandleMounted: projectWorkspace.isHandleMounted,
    mountedHandleKind: projectWorkspace.mountedHandleKind,
    handlePermission: projectWorkspace.handlePermission,
  });

  const {
    reloadActiveElectronic,
    loadElectronicFromProjectNode,
    loadElectronicFromGroup,
    clearElectronicWorkspace,
  } = electronicWorkspace;

  const handleReconnectForElectronic = useCallback(async () => {
    const ok = await handleReconnectHandle();
    if (ok) {
      void reloadActiveElectronic();
    }
  }, [handleReconnectHandle, reloadActiveElectronic]);

  useEffect(() => {
    setElectronicWatchContext({
      paths: electronicWorkspace.activeSourcePaths,
      label: electronicWorkspace.groupName,
    });
  }, [electronicWorkspace.activeSourcePaths, electronicWorkspace.groupName]);

  const activeElectronicNodeIds = useMemo<ReadonlySet<string>>(() => {
    const ids = new Set<string>();
    const bundle = electronicWorkspace.activeBundle;
    if (bundle) {
      ids.add(bundle.groupId);
      ids.add(bundle.targetNodeId);
      if (bundle.bandNodeId) ids.add(bundle.bandNodeId);
      if (bundle.dosNodeId) ids.add(bundle.dosNodeId);
    }
    return ids;
  }, [electronicWorkspace.activeBundle]);

  const handlePlotElectronicNode = useCallback(
    (node: ProjectTreeNode) => {
      dismissInfoWarnings();
      setMainView('electronic');
      clearStaleActiveResourceForTarget('electronic');
      void loadElectronicFromProjectNode(node.id);
    },
    [dismissInfoWarnings, clearStaleActiveResourceForTarget, loadElectronicFromProjectNode],
  );

  const handleSelectElectronicGroup = useCallback(
    (group: ElectronicGroup) => {
      dismissInfoWarnings();
      setMainView('electronic');
      clearStaleActiveResourceForTarget('electronic');
      void loadElectronicFromGroup(group);
    },
    [dismissInfoWarnings, clearStaleActiveResourceForTarget, loadElectronicFromGroup],
  );

  const activeElectronicGroupId = electronicWorkspace.activeGroup?.id ?? null;

  const handleSetGroupOverride = useCallback(
    (groupId: string, override: ElectronicGroupOverride) => {
      setProjectGroupOverride(groupId, override);
      const index = projectWorkspace.projectIndex;
      if (!index) return;
      if (activeElectronicGroupId === groupId || electronicWorkspace.groupId === groupId) {
        const baseGroup = buildElectronicGroups(index).find((g) => g.id === groupId);
        if (baseGroup) {
          const mergedOverride: ElectronicGroupOverride = {
            ...(projectWorkspace.groupOverrides[groupId] ?? {}),
            ...override,
          };
          const updatedGroup = applyManualGroupOverride(baseGroup, mergedOverride, index);
          void loadElectronicFromGroup(updatedGroup, {
            bypassCache: true,
          });
        }
      }
    },
    [
      setProjectGroupOverride,
      projectWorkspace.projectIndex,
      projectWorkspace.groupOverrides,
      activeElectronicGroupId,
      electronicWorkspace.groupId,
      loadElectronicFromGroup,
    ],
  );

  const handleResetGroupOverride = useCallback(
    (groupId: string) => {
      resetProjectGroupOverride(groupId);
      const index = projectWorkspace.projectIndex;
      if (!index) return;
      if (activeElectronicGroupId === groupId || electronicWorkspace.groupId === groupId) {
        const baseGroup = buildElectronicGroups(index).find((g) => g.id === groupId);
        if (baseGroup) {
          void loadElectronicFromGroup(baseGroup, {
            bypassCache: true,
          });
        }
      }
    },
    [
      resetProjectGroupOverride,
      projectWorkspace.projectIndex,
      activeElectronicGroupId,
      electronicWorkspace.groupId,
      loadElectronicFromGroup,
    ],
  );

  const handleReloadStaleResource = useCallback(async () => {
    const stale = projectWorkspace.staleActiveResource;
    if (!stale || stale.isRemoved) return;

    if (stale.target === 'electronic') {
      clearStaleActiveResourceForTarget('electronic');
      await reloadActiveElectronic();
      return;
    }

    const targetNodeId =
      activeWorkspaceTabItem?.projectNodeId ?? projectWorkspace.activeNodeId;
    if (!targetNodeId) {
      clearStaleActiveResourceForTarget('structure');
      return;
    }
    const loaded = await loadProjectNodeStructure(
      targetNodeId,
      activeTreeFilePath ?? undefined,
    );
    clearStaleActiveResourceForTarget('structure');
    if (!loaded.ok) {
      setOperationError(
        t('projectTree.loadErrorNotice', {
          name: stale.label,
          reason: loaded.message,
        }),
      );
      return;
    }
    requestLoadAction({
      kind: 'structure',
      structure: loaded.structure,
      label: loaded.fileEntry.relativePath,
      sampleId: null,
      ioWarnings: loaded.ioWarnings,
    });
  }, [
    projectWorkspace.staleActiveResource,
    projectWorkspace.activeNodeId,
    clearStaleActiveResourceForTarget,
    reloadActiveElectronic,
    loadProjectNodeStructure,
    activeWorkspaceTabItem,
    activeTreeFilePath,
    requestLoadAction,
    t,
  ]);

  const handleClearProject = useCallback(() => {
    void clearProject();
    if (electronicWorkspace.sourceMode === 'project') {
      clearElectronicWorkspace();
    }
    setDockedProjectTreeOpen(false);
    setOverlayProjectTreeOpen(false);
  }, [clearProject, electronicWorkspace.sourceMode, clearElectronicWorkspace]);

  const openNodeSeqRef = useRef<number>(0);

  const handleOpenProjectNode = useCallback(
    async (node: ProjectTreeNode, overrideFilePath?: string) => {
      const seq = ++openNodeSeqRef.current;
      setOperationError(null);
      const loaded = await loadProjectNodeStructure(node.id, overrideFilePath);
      if (seq !== openNodeSeqRef.current) return;
      if (!loaded.ok) {
        setOperationError(
          t('projectTree.loadErrorNotice', { name: node.name, reason: loaded.message }),
        );
        return;
      }

      const payload = {
        structure: loaded.structure,
        sourceLabel: loaded.fileEntry.relativePath,
        projectNodeId: node.id,
        projectFilePath: loaded.fileEntry.relativePath,
        ioWarnings: loaded.ioWarnings,
      };
      const opened = handleOpenProjectPinnedTab(payload);
      if (opened) {
        setProjectActiveNodeId(node.id);
        setMainView('3d');
      }
    },
    [loadProjectNodeStructure, handleOpenProjectPinnedTab, setProjectActiveNodeId, t],
  );

  const {
    report: analysisReport,
    referenceTabId,
    referenceSelectValue,
    isSelfReference,
    selfReferenceKind,
    projectReferenceOption,
    siblingPoscarOption,
    isLoadingReference,
    referenceLoadError,
    sharedSettings: sharedAnalysisSettings,
    activeTabSettings: activeTabAnalysisSettings,
    perTabSettingsByTabId,
    setReferenceTabId,
    setReferenceSelectValue,
    setFormulaUnitsZ,
    setCutoffMode,
    setPairCutoffOverride,
    clearPairCutoffOverrides,
    setCovalentScale,
    setSiteAssignment,
    clearSiteAssignments,
    setShannonPresetOverride,
    setShannonRadiusOverride,
    clearShannonOverrides,
  } = useStructureAnalysis({
    activeTabId,
    analysisTabs,
    structure,
    sourceLabel,
    formula,
    isAnalysisTabActive,
    projectIndex: projectWorkspace.projectIndex,
    projectReferenceNodeId: projectWorkspace.projectReferenceNodeId,
    loadProjectNodeStructure: projectWorkspace.loadNodeStructure,
  });

  const handleOpenBatchAnalysisFromAnalysis = useCallback(() => {
    setBatchAnalysisSource(
      analysisTabs.length <= 1 && projectWorkspace.selectedNodeIds.size > 0
        ? 'project-nodes'
        : 'open-tabs',
    );
    setBatchAnalysisOpen(true);
  }, [analysisTabs.length, projectWorkspace.selectedNodeIds.size]);

  const handleOpenBatchAnalysisFromSidebar = useCallback(() => {
    setBatchAnalysisSource('project-nodes');
    setBatchAnalysisOpen(true);
  }, []);

  const handleSelectAnalysisAtoms = useCallback(
    (atomIds: readonly string[]) => {
      const uniqueIds = Array.from(new Set(atomIds));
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
    [editorRef, setEditor, setLastPickedAtom],
  );

  windowDropHandlerRef.current = handleWindowDropFile;
  windowDropRawFilesRef.current = (files: FileList): boolean => {
    if (mainView === 'electronic') {
      resetWindowDragState();
      void electronicWorkspace.loadStandaloneElectronicFiles(files);
      return true;
    }
    return false;
  };
  windowDropProjectZipRef.current = (file: File) => {
    void handleImportProjectZip(file);
  };
  windowDropProjectEntriesRef.current = (entries: readonly FileSystemEntryLike[]) => {
    void handleImportProjectFolder(entries);
  };

  sessionBridgeRef.current = {
    setSettings,
    setPolyhedraAutoEnabled,
    setHasCustomColorPalette,
    getGlobalColorPalette: () => globalColorPalette,
    setVectorField,
    setLastPickedAtom,
    setMeasurementKeys,
    setDisambiguation,
    setActiveAxisPreset,
    resetSymmetryState,
    markBondSpecsHydrated,
  };

  const handleUpdateSettingsWithThemeSync = useCallback(
    (patch: Partial<ViewerSettings>) => {
      if (patch.colorPalette !== undefined) {
        const { colorPalette, ...restPatch } = patch;
        const { syncedGlobally } = handleSetColorPalette(colorPalette);
        if (syncedGlobally) {
          handleSyncColorPalette(colorPalette);
        }
        if (Object.keys(restPatch).length > 0) {
          handleUpdateSettings(restPatch);
        }
      } else {
        handleUpdateSettings(patch);
      }
      if (patch.theme !== undefined) {
        handleSyncTheme(patch.theme);
      }
    },
    [
      handleSetColorPalette,
      handleSyncColorPalette,
      handleUpdateSettings,
      handleSyncTheme,
    ],
  );

  const handleChangeThemeWithTransition = useCallback(
    (
      nextTheme: ThemeMode,
      origin: ThemeTransitionOrigin | null,
      beforeCommit?: () => void,
    ) => {
      if (nextTheme === settings.theme) {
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
    [settings.theme, handleUpdateSettingsWithThemeSync],
  );

  const applyMobileSheetChromeVars = useCallback(
    (visualHeightPx: number, anchors: SheetAnchorMetrics, hasSelectionBar: boolean) => {
      const mainEl = mainRef.current;
      if (!mainEl) return;

      const toolbarProgress =
        visualHeightPx > 0
          ? computeMobileToolbarProgress(visualHeightPx, anchors, hasSelectionBar)
          : 1;
      const toolbarShiftPx = (1 - toolbarProgress) * 8;
      const gizmoToolbarGapPx = toolbarProgress * 48;

      mainEl.style.setProperty('--mobile-toolbar-opacity', toolbarProgress.toFixed(3));
      mainEl.style.setProperty('--mobile-toolbar-shift', `${toolbarShiftPx.toFixed(2)}px`);
      mainEl.style.setProperty(
        '--mobile-toolbar-pointer-events',
        toolbarProgress > 0.08 ? 'auto' : 'none',
      );
      mainEl.style.setProperty('--mobile-gizmo-toolbar-gap', `${gizmoToolbarGapPx.toFixed(2)}px`);
    },
    [],
  );

  const handleMobileSheetVisualHeightChange = useCallback(
    (
      visualHeightPx: number,
      anchors: SheetAnchorMetrics,
      phase: 'frame' | 'commit' = 'frame',
    ) => {
      latestSheetVisualRef.current = { visualHeightPx, anchors };

      const viewportInsetPx =
        visualHeightPx > 0
          ? computeViewportInsetFromSheetHeight(
              visualHeightPx,
              anchors.collapsed,
              anchors.half,
            )
          : 0;
      latestViewportInsetRef.current = viewportInsetPx;
      viewportRef.current?.setViewportBottomInset(viewportInsetPx);

      const electronicExtraInsetPx =
        visualHeightPx > 0 ? Math.max(0, viewportInsetPx - anchors.collapsed) : 0;
      latestElectronicExtraInsetRef.current = electronicExtraInsetPx;
      electronicBottomInsetListenerRef.current?.(electronicExtraInsetPx, phase);

      if (mainRef.current) {
        mainRef.current.style.setProperty(
          '--mobile-sheet-inset',
          `${viewportInsetPx.toFixed(1)}px`,
        );
      }
      applyMobileSheetChromeVars(visualHeightPx, anchors, hasMobileSelectionBarRef.current);

      const backdropEl = mobileBackdropRef.current;
      if (backdropEl) {
        const progress =
          visualHeightPx > 0
            ? computeBackdropProgress(visualHeightPx, anchors.half, anchors.full)
            : 0;
        backdropEl.style.opacity = progress.toFixed(3);
        backdropEl.style.pointerEvents = progress > 0.05 ? 'auto' : 'none';
      }
    },
    [applyMobileSheetChromeVars],
  );

  const getInitialViewportBottomInset = useCallback(
    () => (isBottomSheetMode ? latestViewportInsetRef.current : 0),
    [isBottomSheetMode],
  );
  const getInitialElectronicBottomInset = useCallback(
    () => (isElectronicMobileFlip ? latestElectronicExtraInsetRef.current : 0),
    [isElectronicMobileFlip],
  );

  const handleRegisterElectronicBottomInsetListener = useCallback(
    (listener: ((insetPx: number, phase?: 'frame' | 'commit') => void) | null) => {
      electronicBottomInsetListenerRef.current = listener;
    },
    [],
  );

  // Preserve conditionally mounted modals and disambiguation popover for 150ms exit transitions
  const batchSelectPresent = useExitPresence(batchSelectOpen);
  const addAtomPresent = useExitPresence(addAtomOpen);
  const supercellPresent = useExitPresence(supercellOpen);
  const slabPresent = useExitPresence(slabOpen);
  const exportPresent = useExitPresence(exportOpen);
  const snapshotPresent = useExitPresence(snapshotOpen);
  const electronicExportPresent = useExitPresence(electronicExportOpen);
  const batchAnalysisPresent = useExitPresence(batchAnalysisOpen);
  const shortcutsPresent = useExitPresence(shortcutsOpen);
  const disambiguationPresent = useExitPresence(disambiguation !== null);

  const staleBannerOpen = projectWorkspace.staleActiveResource !== null;
  const staleBannerPresent = useExitPresence(staleBannerOpen, reducedMotion ? 0 : 140);
  const lastStaleResourceRef = useRef(projectWorkspace.staleActiveResource);
  if (projectWorkspace.staleActiveResource !== null) {
    lastStaleResourceRef.current = projectWorkspace.staleActiveResource;
  }
  const displayedStaleResource =
    projectWorkspace.staleActiveResource ?? lastStaleResourceRef.current;

  const pwaBannerOpen =
    appVersion.status === 'update-available' && appVersion.bannerVisible;
  const pwaBannerPresent = useExitPresence(pwaBannerOpen, reducedMotion ? 0 : 140);

  useEffect(() => {
    if (!staleBannerOpen) {
      setStaleBannerVisible(false);
      return;
    }
    if (reducedMotion) {
      setStaleBannerVisible(true);
      return;
    }
    let rafId = requestAnimationFrame(() => {
      rafId = requestAnimationFrame(() => {
        setStaleBannerVisible(true);
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [staleBannerOpen, reducedMotion]);

  useEffect(() => {
    if (!pwaBannerOpen) {
      setPwaBannerVisibleState(false);
      return;
    }
    if (reducedMotion) {
      setPwaBannerVisibleState(true);
      return;
    }
    let rafId = requestAnimationFrame(() => {
      rafId = requestAnimationFrame(() => {
        setPwaBannerVisibleState(true);
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [pwaBannerOpen, reducedMotion]);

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

  const lastDisambiguationRef = useRef<DisambiguationState | null>(disambiguation);
  if (disambiguation !== null) {
    lastDisambiguationRef.current = disambiguation;
  }
  const activeDisambiguation = disambiguation ?? lastDisambiguationRef.current;

  const lastPendingLoadRef = useRef(pendingLoad);
  if (pendingLoad !== null) {
    lastPendingLoadRef.current = pendingLoad;
  }
  const displayedPendingLoad = pendingLoad ?? lastPendingLoadRef.current;

  const lastPendingCloseTabRef = useRef(pendingCloseTab);
  if (pendingCloseTab !== null) {
    lastPendingCloseTabRef.current = pendingCloseTab;
  }
  const displayedPendingCloseTab = pendingCloseTab ?? lastPendingCloseTabRef.current;

  const handleOpenImportReplace = useCallback(() => {
    setImportTarget('replace');
    setImportOpen(true);
  }, []);

  const handleOpenImportNewTab = useCallback(() => {
    setImportTarget(canAddTab ? 'new-tab' : 'replace');
    setImportOpen(true);
  }, [canAddTab]);

  const handleOpenElectronicExportModal = useCallback(() => {
    setElectronicExportOpen(true);
  }, []);

  const handleOpenShortcuts = useCallback(() => {
    setShortcutsOpen(true);
  }, []);

  const anyModalOpen =
    importOpen ||
    batchSelectOpen ||
    addAtomOpen ||
    supercellOpen ||
    slabOpen ||
    exportOpen ||
    snapshotOpen ||
    electronicExportOpen ||
    batchAnalysisOpen ||
    shortcutsOpen ||
    (isProjectTreeOverlay && overlayProjectTreeOpen) ||
    (isInspectorOverlay && overlayInspectorOpen) ||
    pendingLoad !== null ||
    pendingCloseTab !== null;

  const handleDismissDisambiguation = useCallback(() => {
    setDisambiguation(null);
  }, [setDisambiguation]);

  const handleClearSelection = useCallback(() => {
    setEditor((prev) => clearSelection(prev));
    setLastPickedAtom(null);
  }, [setEditor, setLastPickedAtom]);

  useKeyboardShortcuts({
    mainView,
    zenMode,
    anyModalOpen,
    interactionMode,
    selectedCount: editor.selectedAtomIds.size,
    hasDisambiguation: disambiguation !== null,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onDeleteSelected: handleDeleteSelected,
    onDismissDisambiguation: handleDismissDisambiguation,
    onClearSelection: handleClearSelection,
    onExitZenMode: handleExitZenMode,
    onToggleZenMode: handleToggleZenMode,
    onOpenShortcuts: handleOpenShortcuts,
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

  const toolbarSharedProps = {
    structure,
    canUndo: editor.past.length > 0,
    canRedo: editor.future.length > 0,
    canResetToBase: editor.current !== editor.baseState,
    pastCount: editor.past.length,
    futureCount: editor.future.length,
    lastUndoLabel,
    lastRedoLabel,
    multiSelectMode: editor.multiSelectMode,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onResetToBase: handleResetToBase,
    onToggleMultiSelect: () =>
      setEditor((prev) => setMultiSelectMode(prev, !prev.multiSelectMode)),
    onOpenBatchSelect: () => setBatchSelectOpen(true),
    onOpenSupercell: () => setSupercellOpen(true),
    onOpenSlab: () => setSlabOpen(true),
    onOpenAddAtom: handleOpenAddAtom,
    onWrapCoordinates: handleWrapCoordinates,
  };

  const hasMobileSelectionBar =
    interactionMode === 'inspect' && editor.selectedAtomIds.size > 0;
  hasMobileSelectionBarRef.current = hasMobileSelectionBar;

  useEffect(() => {
    if (!isBottomSheetMode) {
      latestViewportInsetRef.current = 0;
      latestElectronicExtraInsetRef.current = 0;
      viewportRef.current?.setViewportBottomInset(0);
      electronicBottomInsetListenerRef.current?.(0, 'commit');
      if (mainRef.current) {
        mainRef.current.style.setProperty('--mobile-sheet-inset', '0px');
      }
      return;
    }
    const latest = latestSheetVisualRef.current;
    if (!latest) return;
    applyMobileSheetChromeVars(latest.visualHeightPx, latest.anchors, hasMobileSelectionBar);
  }, [hasMobileSelectionBar, isBottomSheetMode, applyMobileSheetChromeVars]);

  const activeTreeNodeId =
    activeWorkspaceTabItem?.projectNodeId ?? projectWorkspace.activeNodeId;
  const projectTreeOpen = isProjectTreeOverlay
    ? overlayProjectTreeOpen
    : dockedProjectTreeOpen;
  const inspectorOpen = isInspectorOverlay
    ? overlayInspectorOpen
    : dockedInspectorOpen;

  const hasElectronicData =
    electronicWorkspace.bandData !== null || electronicWorkspace.dosData !== null;

  const electronicGapSummary = useMemo<string | null>(() => {
    const overall = electronicWorkspace.bandGap?.overall;
    if (!overall) return null;
    if (overall.isMetal) return t('header.gapMetalShort');
    const kind = overall.isDirect
      ? t('header.gapDirectShort')
      : t('header.gapIndirectShort');
    return `${overall.gapEv.toFixed(2)} eV · ${kind}`;
  }, [electronicWorkspace.bandGap, t]);

  const handleChangeMainView = useCallback(
    (nextView: MainCanvasView) => {
      if (nextView === mainView) return;
      const index = projectWorkspace.projectIndex;

      if (nextView === 'electronic') {
        dismissInfoWarnings();
        setMainView('electronic');
        if (!index) return;
        const matchedGroup = findElectronicGroupForStructureNode(
          projectWorkspace.electronicGroups,
          index,
          activeTreeNodeId,
        );
        if (!matchedGroup) return;
        const currentGroupId =
          electronicWorkspace.activeGroup?.id ?? electronicWorkspace.groupId;
        if (
          matchedGroup.id === currentGroupId &&
          (electronicWorkspace.status === 'ready' ||
            electronicWorkspace.status === 'loading')
        ) {
          return;
        }
        clearStaleActiveResourceForTarget('electronic');
        void loadElectronicFromGroup(matchedGroup);
        return;
      }

      setMainView('3d');
      if (!index) return;
      const activeGroup =
        electronicWorkspace.activeGroup ??
        (electronicWorkspace.groupId
          ? projectWorkspace.electronicGroups.find(
              (g) => g.id === electronicWorkspace.groupId,
            ) ?? null
          : null);
      const targetStructureNode = findPrimaryStructureNodeForElectronicGroup(
        activeGroup,
        index,
      );
      if (!targetStructureNode) return;

      const existingTab = tabItems.find(
        (tab) => tab.projectNodeId === targetStructureNode.id,
      );
      if (existingTab) {
        handleSwitchTab(existingTab.id);
        return;
      }
      void handleOpenProjectNode(targetStructureNode);
    },
    [
      mainView,
      dismissInfoWarnings,
      projectWorkspace.projectIndex,
      projectWorkspace.electronicGroups,
      clearStaleActiveResourceForTarget,
      activeTreeNodeId,
      electronicWorkspace.activeGroup,
      electronicWorkspace.groupId,
      electronicWorkspace.status,
      loadElectronicFromGroup,
      tabItems,
      handleSwitchTab,
      handleOpenProjectNode,
    ],
  );

  const handleHeaderExport = useCallback(() => {
    if (mainView === 'electronic') {
      if (hasElectronicData) {
        handleOpenElectronicExportModal();
      }
      return;
    }
    setExportOpen(true);
  }, [mainView, hasElectronicData, handleOpenElectronicExportModal]);

  const [pendingUpdateConfirm, setPendingUpdateConfirm] = useState<boolean>(false);

  const handleRequestApplyUpdate = useCallback(() => {
    if (anyTabDirty) {
      setPendingUpdateConfirm(true);
      return;
    }
    void appVersion.applyUpdate();
  }, [anyTabDirty, appVersion]);

  const handleConfirmDiscardAndUpdate = useCallback(() => {
    setPendingUpdateConfirm(false);
    allowNextUnloadOnce();
    void appVersion.applyUpdate();
  }, [allowNextUnloadOnce, appVersion]);

  const handleDismissParseError = useCallback(() => setParseError(null), []);
  const handleDismissOperationError = useCallback(() => setOperationError(null), []);
  const handleDismissInfoNotice = useCallback(() => setInfoNotice(null), [setInfoNotice]);

  const useSpaciousOverlayOffset = !isCompactAxisBar && headerTier !== 'compact';
  const warningOverlayTopClass =
    staleBannerOpen && pwaBannerOpen
      ? useSpaciousOverlayOffset
        ? 'top-[7.5rem]'
        : 'top-28'
      : staleBannerOpen || pwaBannerOpen
        ? useSpaciousOverlayOffset
          ? 'top-[4.5rem]'
          : 'top-16'
        : zenMode
          ? useSpaciousOverlayOffset
            ? 'top-3'
            : 'top-2.5'
          : useSpaciousOverlayOffset
            ? 'top-16'
            : 'top-14';

  const handleCloseProjectTreeOverlay = useCallback(() => {
    setOverlayProjectTreeOpen(false);
  }, []);

  const handleSelectNodesByFolderNameFromTree = useCallback(
    (name: string) => {
      projectWorkspace.selectNodesByFolderName(name);
    },
    [projectWorkspace.selectNodesByFolderName],
  );

  const handleOpenProjectNodePinnedFromTree = useCallback(
    (node: ProjectTreeNode) => {
      void handleOpenProjectNode(node);
    },
    [handleOpenProjectNode],
  );

  const handleOpenProjectNodeFileFromTree = useCallback(
    (node: ProjectTreeNode, filePath: string) => {
      void handleOpenProjectNode(node, filePath);
    },
    [handleOpenProjectNode],
  );

  const handleImportProjectZipFromTree = useCallback(
    (file: File) => {
      void handleImportProjectZip(file);
    },
    [handleImportProjectZip],
  );

  const handleImportProjectFolderFromTree = useCallback(
    (files: FileList) => {
      void handleImportProjectFolder(files);
    },
    [handleImportProjectFolder],
  );

  const handleSyncNowFromTree = useCallback(() => {
    void handleSyncNow();
  }, [handleSyncNow]);

  const handleReconnectHandleFromTree = useCallback(() => {
    void handleReconnectHandle();
  }, [handleReconnectHandle]);

  const handlePickProjectDirectoryHandleFromTree = useCallback(() => {
    void handlePickProjectDirectoryHandle();
  }, [handlePickProjectDirectoryHandle]);

  const handlePickProjectZipHandleFromTree = useCallback(() => {
    void handlePickProjectZipHandle();
  }, [handlePickProjectZipHandle]);

  const projectTreeLayoutSlice = useMemo<ProjectTreeLayoutSlice>(
    () => ({
      mode: projectTreeMode,
      open: projectTreeOpen,
      onCloseOverlay: handleCloseProjectTreeOverlay,
      supportsHoverReveal,
      useTouchTargetSizing,
      mainView,
    }),
    [
      projectTreeMode,
      projectTreeOpen,
      handleCloseProjectTreeOverlay,
      supportsHoverReveal,
      useTouchTargetSizing,
      mainView,
    ],
  );

  const projectTreeDataSlice = useMemo<ProjectTreeDataSlice>(
    () => ({
      projectIndex: projectWorkspace.projectIndex,
      filteredRootNodes: projectWorkspace.filteredRootNodes,
      importProgress: projectWorkspace.importProgress,
      storageWarnings: projectWorkspace.storageWarnings,
      searchQuery: projectWorkspace.searchQuery,
      filterMode: projectWorkspace.filterMode,
      expandedNodeIds: projectWorkspace.expandedNodeIds,
      activeNodeId: activeTreeNodeId,
      activeFilePath: activeTreeFilePath,
      selectedNodeIds: projectWorkspace.selectedNodeIds,
      projectReferenceNodeId: projectWorkspace.projectReferenceNodeId,
      onChangeSearchQuery: projectWorkspace.setSearchQuery,
      onChangeFilterMode: projectWorkspace.setFilterMode,
      onToggleNodeExpanded: projectWorkspace.toggleNodeExpanded,
      onSetNodeExpanded: projectWorkspace.setNodeExpanded,
      onToggleNodeSelected: projectWorkspace.toggleNodeSelected,
      onSelectNodesByFolderName: handleSelectNodesByFolderNameFromTree,
      onClearNodeSelection: projectWorkspace.clearNodeSelection,
      onSetReferenceNodeId: projectWorkspace.setProjectReferenceNodeId,
      onOpenNodePinned: handleOpenProjectNodePinnedFromTree,
      onOpenNodeStructureFile: handleOpenProjectNodeFileFromTree,
      onImportZipFile: handleImportProjectZipFromTree,
      onImportFolderFiles: handleImportProjectFolderFromTree,
      onClearProject: handleClearProject,
      onOpenBatchAnalysis: handleOpenBatchAnalysisFromSidebar,
    }),
    [
      projectWorkspace.projectIndex,
      projectWorkspace.filteredRootNodes,
      projectWorkspace.importProgress,
      projectWorkspace.storageWarnings,
      projectWorkspace.searchQuery,
      projectWorkspace.filterMode,
      projectWorkspace.expandedNodeIds,
      activeTreeNodeId,
      activeTreeFilePath,
      projectWorkspace.selectedNodeIds,
      projectWorkspace.projectReferenceNodeId,
      projectWorkspace.setSearchQuery,
      projectWorkspace.setFilterMode,
      projectWorkspace.toggleNodeExpanded,
      projectWorkspace.setNodeExpanded,
      projectWorkspace.toggleNodeSelected,
      handleSelectNodesByFolderNameFromTree,
      projectWorkspace.clearNodeSelection,
      projectWorkspace.setProjectReferenceNodeId,
      handleOpenProjectNodePinnedFromTree,
      handleOpenProjectNodeFileFromTree,
      handleImportProjectZipFromTree,
      handleImportProjectFolderFromTree,
      handleClearProject,
      handleOpenBatchAnalysisFromSidebar,
    ],
  );

  const projectTreeElectronicSlice = useMemo<ProjectTreeElectronicSlice>(
    () => ({
      electronicGroups: projectWorkspace.electronicGroups,
      activeElectronicGroupId: electronicWorkspace.groupId,
      activeElectronicNodeIds,
      onPlotElectronicNode: handlePlotElectronicNode,
      onSelectElectronicGroup: handleSelectElectronicGroup,
    }),
    [
      projectWorkspace.electronicGroups,
      electronicWorkspace.groupId,
      activeElectronicNodeIds,
      handlePlotElectronicNode,
      handleSelectElectronicGroup,
    ],
  );

  const projectTreeLiveSyncSlice = useMemo<ProjectTreeLiveSyncSlice>(
    () => ({
      supportsDirectoryHandle: projectWorkspace.supportsDirectoryHandle,
      supportsFileHandle: projectWorkspace.supportsFileHandle,
      mountedHandleKind: projectWorkspace.mountedHandleKind,
      handlePermission: projectWorkspace.handlePermission,
      syncEngineMode: projectWorkspace.syncEngineMode,
      isSyncing: projectWorkspace.isSyncing,
      syncProgress: projectWorkspace.syncProgress,
      onSyncNow: handleSyncNowFromTree,
      onReconnectHandle: handleReconnectHandleFromTree,
      onPickDirectoryHandle: handlePickProjectDirectoryHandleFromTree,
      onPickZipHandle: handlePickProjectZipHandleFromTree,
    }),
    [
      projectWorkspace.supportsDirectoryHandle,
      projectWorkspace.supportsFileHandle,
      projectWorkspace.mountedHandleKind,
      projectWorkspace.handlePermission,
      projectWorkspace.syncEngineMode,
      projectWorkspace.isSyncing,
      projectWorkspace.syncProgress,
      handleSyncNowFromTree,
      handleReconnectHandleFromTree,
      handlePickProjectDirectoryHandleFromTree,
      handlePickProjectZipHandleFromTree,
    ],
  );

  const handleCloseInspectorOverlay = useCallback(() => {
    setOverlayInspectorOpen(false);
  }, []);

  const handleClearMeasurement = useCallback(() => {
    setMeasurementKeys([]);
  }, [setMeasurementKeys]);

  const handleClearInspectorSelection = useCallback(() => {
    setEditor((prev) => clearSelection(prev));
    setLastPickedAtom(null);
  }, [setEditor, setLastPickedAtom]);

  const handleStandardizeCellFromInspector = useCallback(
    (mode: 'conventional' | 'primitive') => {
      void handleStandardizeCell(mode);
    },
    [handleStandardizeCell],
  );

  const inspectorLayoutSlice = useMemo<InspectorLayoutSlice>(
    () => ({
      inspectorMode,
      open: inspectorOpen,
      onCloseOverlay: handleCloseInspectorOverlay,
      mobileSheetSnap,
      onChangeMobileSheetSnap: setMobileSheetSnap,
      onMobileSheetVisualHeightChange: handleMobileSheetVisualHeightChange,
      sheetAnimateToRef: mobileSheetAnimateToRef,
    }),
    [
      inspectorMode,
      inspectorOpen,
      handleCloseInspectorOverlay,
      mobileSheetSnap,
      handleMobileSheetVisualHeightChange,
    ],
  );

  const inspectorInspectSlice = useMemo<InspectorInspectSlice>(
    () => ({
      structure,
      formula,
      sourceLabel,
      sceneData,
      interactionMode,
      selectedAtomIds: editor.selectedAtomIds,
      lastPickedAtom,
      measurementAtoms,
      resolveElementColor: resolveEffectiveElementColor,
      onClearMeasurement: handleClearMeasurement,
      onSubstitute: handleSubstitute,
      onSetPosition: handleSetPosition,
      onBatchShift: handleBatchShift,
      onSetSelectiveDynamics: handleSetSelectiveDynamics,
      onClearSelection: handleClearInspectorSelection,
    }),
    [
      structure,
      formula,
      sourceLabel,
      sceneData,
      interactionMode,
      editor.selectedAtomIds,
      lastPickedAtom,
      measurementAtoms,
      resolveEffectiveElementColor,
      handleClearMeasurement,
      handleSubstitute,
      handleSetPosition,
      handleBatchShift,
      handleSetSelectiveDynamics,
      handleClearInspectorSelection,
    ],
  );

  const inspectorDisplaySlice = useMemo<InspectorDisplaySlice>(
    () => ({
      settings,
      vectorField,
      renderedVectorCount: vectorFieldRenderData.vectors.length,
      maxVectorMagnitude: vectorFieldRenderData.maxMagnitude,
      xyzVacuumPadding,
      globalElementColors,
      applyElementColorGlobally,
      onUpdateSettings: handleUpdateSettingsWithThemeSync,
      onUpdateBondSpec: handleUpdateBondSpec,
      onAddBondSpec: handleAddBondSpec,
      onRemoveBondSpec: handleRemoveBondSpec,
      onResetBondSpecsAuto: resetBondSpecsAuto,
      onChangeVectorField: setVectorField,
      onSetApplyElementColorGlobally: handleSetApplyElementColorGlobally,
      onSetElementColor: handleSetElementColor,
      onResetElementColor: handleResetElementColor,
      onResetAllElementColors: handleResetAllElementColors,
    }),
    [
      settings,
      vectorField,
      vectorFieldRenderData.vectors.length,
      vectorFieldRenderData.maxMagnitude,
      xyzVacuumPadding,
      globalElementColors,
      applyElementColorGlobally,
      handleUpdateSettingsWithThemeSync,
      handleUpdateBondSpec,
      handleAddBondSpec,
      handleRemoveBondSpec,
      resetBondSpecsAuto,
      setVectorField,
      handleSetApplyElementColorGlobally,
      handleSetElementColor,
      handleResetElementColor,
      handleResetAllElementColors,
    ],
  );

  const inspectorSymmetrySlice = useMemo<InspectorSymmetrySlice>(
    () => ({
      symprec,
      symmetryAnalysis,
      isSymmetryAnalyzing,
      isSymmetryOutdated: !isSymmetryCacheFresh,
      isStandardizing,
      symmetryError,
      onChangeSymprec: setSymprec,
      onAnalyzeSymmetry: handleAnalyzeSymmetryManual,
      onSelectWyckoffOrbit: handleSelectWyckoffOrbit,
      onStandardizeCell: handleStandardizeCellFromInspector,
      onSymmetryTabActiveChange: setSymmetryTabActive,
    }),
    [
      symprec,
      symmetryAnalysis,
      isSymmetryAnalyzing,
      isSymmetryCacheFresh,
      isStandardizing,
      symmetryError,
      setSymprec,
      handleAnalyzeSymmetryManual,
      handleSelectWyckoffOrbit,
      handleStandardizeCellFromInspector,
      setSymmetryTabActive,
    ],
  );

  const inspectorAnalysisSlice = useMemo<InspectorAnalysisSlice>(
    () => ({
      analysisReport,
      analysisTabs,
      referenceSelectValue,
      isSelfReference,
      selfReferenceKind,
      projectReferenceOption,
      siblingPoscarOption,
      isLoadingReference,
      referenceLoadError,
      sharedAnalysisSettings,
      activeTabAnalysisSettings,
      onSelectReferenceValue: setReferenceSelectValue,
      onSetFormulaUnitsZ: setFormulaUnitsZ,
      onSetCutoffMode: setCutoffMode,
      onSetPairCutoffOverride: setPairCutoffOverride,
      onClearPairCutoffOverrides: clearPairCutoffOverrides,
      onSetCovalentScale: setCovalentScale,
      onSetSiteAssignment: setSiteAssignment,
      onClearSiteAssignments: clearSiteAssignments,
      onSetShannonPresetOverride: setShannonPresetOverride,
      onSetShannonRadiusOverride: setShannonRadiusOverride,
      onClearShannonOverrides: clearShannonOverrides,
      onSelectAnalysisAtoms: handleSelectAnalysisAtoms,
      onAnalysisTabActiveChange: setIsAnalysisTabActive,
      onOpenBatchAnalysis: handleOpenBatchAnalysisFromAnalysis,
    }),
    [
      analysisReport,
      analysisTabs,
      referenceSelectValue,
      isSelfReference,
      selfReferenceKind,
      projectReferenceOption,
      siblingPoscarOption,
      isLoadingReference,
      referenceLoadError,
      sharedAnalysisSettings,
      activeTabAnalysisSettings,
      setReferenceSelectValue,
      setFormulaUnitsZ,
      setCutoffMode,
      setPairCutoffOverride,
      clearPairCutoffOverrides,
      setCovalentScale,
      setSiteAssignment,
      clearSiteAssignments,
      setShannonPresetOverride,
      setShannonRadiusOverride,
      clearShannonOverrides,
      handleSelectAnalysisAtoms,
      setIsAnalysisTabActive,
      handleOpenBatchAnalysisFromAnalysis,
    ],
  );

  const rightPanelBoundaryClassName = isInspectorDocked
    ? inspectorOpen
      ? 'w-[344px] shrink-0 border-l border-[var(--color-border)]'
      : 'hidden'
    : isInspectorOverlay
      ? 'fixed inset-y-0 right-0 z-50 w-[min(88vw,344px)] max-w-full border-l border-[var(--color-border)] shadow-2xl'
      : isCompactLandscapeMode
        ? 'w-[min(320px,48vw)] shrink-0 border-l border-[var(--color-border)]'
        : 'w-full border-t border-[var(--color-border)]';

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--color-canvas)] text-[var(--color-text)]">
      {/* Single-Row Top Header (always accessible, including Zen presentation mode) */}
      <AppHeader
        formula={formula}
        sourceLabel={sourceLabel}
        isDirty={editor.isDirty}
        mainView={mainView}
        electronicGroupName={electronicWorkspace.groupName}
        electronicGapSummary={electronicGapSummary}
        hasElectronicData={hasElectronicData}
        zenMode={zenMode}
        interactionMode={interactionMode}
        theme={settings.theme}
        headerTier={headerTier}
        inspectorMode={inspectorMode}
        useTouchTargetSizing={useTouchTargetSizing}
        inspectorOpen={inspectorOpen}
        projectTreeOpen={projectTreeOpen}
        hasActiveProject={projectWorkspace.projectIndex !== null}
        onChangeMainView={handleChangeMainView}
        onToggleMode={handleToggleMode}
        onToggleProjectTree={handleToggleProjectTree}
        onToggleZenMode={handleToggleZenMode}
        onOpenShortcuts={handleOpenShortcuts}
        onOpenImport={handleOpenImportReplace}
        onOpenSnapshot={() => setSnapshotOpen(true)}
        onOpenExport={handleHeaderExport}
        onToggleTheme={(origin, beforeCommit) =>
          handleChangeThemeWithTransition(
            settings.theme === 'dark' ? 'light' : 'dark',
            origin,
            beforeCommit,
          )
        }
        onToggleInspector={handleToggleInspector}
      />

      {/* Multi-Crystal Workspace Tab Bar (3D view, hidden during Zen presentation mode) */}
      {mainView === '3d' && !zenMode && (
        <WorkspaceTabBar
          tabs={tabItems}
          maxTabs={MAX_WORKSPACE_TABS}
          canAddTab={canAddTab}
          onSelectTab={handleSwitchTab}
          onCloseTab={handleRequestCloseTab}
          onNewTab={handleOpenImportNewTab}
          onDuplicateTab={handleDuplicateActiveTab}
          useTouchTargetSizing={useTouchTargetSizing}
        />
      )}

      {/* Main Split Workspace */}
      <main
        ref={mainRef}
        className={`relative flex min-h-0 flex-1 overflow-hidden ${
          isBottomSheetMode ? 'flex-col' : 'flex-row'
        }`}
      >
        {/* Left Project File Tree (Docked 268px sidebar or slide-over overlay drawer; hidden in Zen mode) */}
        {!zenMode && (
          <ErrorBoundary
            scopeLabel={t('errorBoundary.scopeProjectTree')}
            resetKey={projectWorkspace.projectIndex?.id ?? 'no-project'}
            className={
              isProjectTreeOverlay
                ? 'fixed inset-y-0 left-0 z-50 w-[min(84vw,312px)] max-w-full border-r border-[var(--color-border)] shadow-2xl'
                : projectTreeOpen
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
          {/* Non-disruptive Out-of-Flow Top Floating Banners (PWA Update + Stale Disk Resource) */}
          {(pwaBannerPresent || (staleBannerPresent && displayedStaleResource)) && (
            <div
              className={`pointer-events-none absolute inset-x-0 z-30 flex flex-col items-center gap-2 px-3 ${
                useSpaciousOverlayOffset ? 'top-3' : 'top-2.5'
              }`}
            >
              {pwaBannerPresent && (
                <div
                  role="status"
                  aria-live="polite"
                  aria-label={t('appUpdate.bannerAria')}
                  data-testid="pwa-update-banner"
                  className={`flex w-full justify-center transition-[opacity,transform] [transition-timing-function:var(--ease-instrument)] ${
                    reducedMotion
                      ? 'duration-0'
                      : pwaBannerOpen && pwaBannerVisibleState
                        ? 'duration-[180ms]'
                        : 'duration-[140ms]'
                  } ${
                    pwaBannerOpen && pwaBannerVisibleState
                      ? 'translate-y-0 opacity-100'
                      : '-translate-y-1.5 opacity-0'
                  }`}
                >
                  <div
                    className={`flex max-w-xl items-center gap-2.5 rounded-lg border border-[var(--color-accent)] bg-[var(--color-surface)] px-3.5 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] shadow-lg ${
                      pwaBannerOpen ? 'pointer-events-auto' : 'pointer-events-none'
                    }`}
                  >
                    <RefreshCw
                      className={`h-4 w-4 shrink-0 text-[var(--color-accent)] ${
                        appVersion.isApplyingUpdate
                          ? 'animate-spin motion-reduce:animate-none'
                          : ''
                      }`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {t('appUpdate.bannerMessage')}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={appVersion.isApplyingUpdate}
                        onClick={handleRequestApplyUpdate}
                      >
                        {appVersion.isApplyingUpdate
                          ? t('appUpdate.updating')
                          : t('appUpdate.updateNow')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={appVersion.isApplyingUpdate}
                        onClick={appVersion.dismissBanner}
                      >
                        {t('appUpdate.later')}
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {staleBannerPresent && displayedStaleResource && (
                <div
                  role="status"
                  aria-live="polite"
                  aria-label={t('staleBanner.aria')}
                  data-testid="stale-active-resource-banner"
                  className={`flex w-full justify-center transition-[opacity,transform] [transition-timing-function:var(--ease-instrument)] ${
                    reducedMotion
                      ? 'duration-0'
                      : staleBannerOpen && staleBannerVisible
                        ? 'duration-[180ms]'
                        : 'duration-[140ms]'
                  } ${
                    staleBannerOpen && staleBannerVisible
                      ? 'translate-y-0 opacity-100'
                      : '-translate-y-1.5 opacity-0'
                  }`}
                >
                  <div
                    className={`flex max-w-xl items-center gap-2.5 rounded-lg border border-[var(--color-accent)] bg-[var(--color-surface)] px-3.5 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] shadow-lg ${
                      staleBannerOpen ? 'pointer-events-auto' : 'pointer-events-none'
                    }`}
                  >
                    {displayedStaleResource.isRemoved ? (
                      <AlertTriangle
                        className="h-4 w-4 shrink-0 text-[var(--color-warning)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <RefreshCw
                        className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                        aria-hidden="true"
                      />
                    )}
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {displayedStaleResource.isRemoved
                        ? t('staleBanner.removedMessage', {
                            label: displayedStaleResource.label,
                          })
                        : t('staleBanner.updatedMessage', {
                            label: displayedStaleResource.label,
                          })}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {!displayedStaleResource.isRemoved && (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            void handleReloadStaleResource();
                          }}
                        >
                          {t('staleBanner.reload')}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={projectWorkspace.dismissStaleActiveResource}
                      >
                        {t('staleBanner.dismiss')}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
          {/* Cross-View System Notices, Errors & 3D Parser Warnings Overlay */}
          <div
            className={`pointer-events-none absolute inset-x-0 z-20 max-w-xl ${warningOverlayTopClass}`}
          >
            <WarningBanner
              warnings={mainView === '3d' ? combinedWarnings : EMPTY_STRUCTURE_NOTICES}
              warningsKey={structureKey}
              infoWarningsKey={loadNoticeKey}
              suppressInfoWarnings={!infoWarningsEligible || mainView !== '3d'}
              onDismissInfoWarnings={dismissInfoWarnings}
              parseError={parseError}
              onDismissError={handleDismissParseError}
              operationError={operationError}
              onDismissOperationError={handleDismissOperationError}
              infoNotice={infoNotice}
              infoNoticeKey={infoNoticeKey}
              onDismissInfoNotice={handleDismissInfoNotice}
            />
          </div>

          {/* Translucent Top-Right Exit Control during Zen Presentation Mode */}
          {zenMode && (
            <div className="pointer-events-auto absolute right-3 top-3 z-30">
              <button
                type="button"
                onClick={handleExitZenMode}
                data-testid="zen-mode-floating-exit"
                aria-label={t('header.zenModeExitTitle')}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/85 px-3 py-1.5 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] shadow-sm backdrop-blur-sm transition-[background-color,border-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              >
                <Minimize2 className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
                <span>{t('header.zenModeFloatingExit')}</span>
              </button>
            </div>
          )}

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
              resetKey={`${activeTabId}:${structureKey}`}
            >
              <Suspense fallback={<div className="h-full w-full" />}>
                <ViewportCanvas
                  ref={viewportRef}
                  sceneData={sceneData}
                  lattice={structure.lattice}
                  structureKey={structureKey}
                  cameraResetKey={cameraResetKey}
                  theme={settings.theme}
                  projection={settings.projection}
                  showUnitCell={settings.showUnitCell}
                  showSelectiveDynamics={settings.showSelectiveDynamics}
                  showPolyhedra={settings.showPolyhedra ?? false}
                  polyhedronOpacity={settings.polyhedronOpacity ?? 0.42}
                  showPolyhedronEdges={settings.showPolyhedronEdges ?? true}
                  shadingStyle={settings.shadingStyle ?? 'standard'}
                  silhouetteOutline={settings.silhouetteOutline ?? false}
                  depthCueing={settings.depthCueing ?? false}
                  latticePlanesData={latticePlanesData}
                  latticePlaneRules={latticePlaneRules}
                  vectorFieldData={vectorFieldRenderData}
                  vectorOverlaySettings={vectorOverlaySettings}
                  measurementAtoms={measurementAtoms}
                  interactionMode={interactionMode}
                  mobileSheetSnap={mobileSheetSnap}
                  isBottomSheetMode={isBottomSheetMode}
                  isCompactLandscape={isCompactLandscapeMode}
                  hasMobileBottomBar={hasMobileSelectionBar}
                  onPick={handleViewportPick}
                  consumePendingCameraState={consumePendingCameraState}
                  getInitialBottomInset={getInitialViewportBottomInset}
                />
              </Suspense>
            </ErrorBoundary>

            {/* Top-Left Floating Camera & Axis Alignment Control Bar (hidden in Zen mode) */}
            {!zenMode && (
              <CameraControlBar
                projection={settings.projection}
                activeAxisPreset={activeAxisPreset}
                mobileSheetSnap={mobileSheetSnap}
                isCompactAxisBar={isCompactAxisBar}
                useTouchTargetSizing={useTouchTargetSizing}
                onChangeProjection={(projection) => handleUpdateSettings({ projection })}
                onAxisClick={handleAxisClick}
                onResetView={handleResetView}
              />
            )}

            {/* Desktop Floating Selection Bar + Mobile Context-Switched Bottom Editor Bar (hidden in Zen mode) */}
            {!zenMode && (
              <ViewportEditorBars
                {...toolbarSharedProps}
                interactionMode={interactionMode}
                selectedAtomIds={editor.selectedAtomIds}
                mobileSheetSnap={mobileSheetSnap}
                inspectorMode={inspectorMode}
                hasAnyFinePointer={hasAnyFinePointer}
                useTouchTargetSizing={useTouchTargetSizing}
                isCompactLandscape={isCompactLandscapeMode}
                isPortraitMobileSheet={isBottomSheetMode}
                isSelectingEquivalent={isSelectingEquivalent}
                onSelectEquivalent={() => void handleSelectEquivalent()}
                onQuickSubstitute={handleQuickSubstitute}
                onInsertMidpoint={handleInsertMidpoint}
                onDeleteSelected={handleDeleteSelected}
                onClearSelection={() => {
                  setEditor((prev) => clearSelection(prev));
                  setLastPickedAtom(null);
                }}
                resolveElementColor={resolveEffectiveElementColor}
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
                resetKey={`${electronicWorkspace.groupId ?? 'standalone'}:${electronicWorkspace.status}`}
              >
                <ElectronicPlotCanvas
                  workspace={electronicWorkspace}
                  projectIndex={projectWorkspace.projectIndex}
                  electronicGroups={projectWorkspace.electronicGroups}
                  theme={settings.theme}
                  onSelectProjectGroup={handlePlotElectronicNode}
                  onSelectElectronicGroup={handleSelectElectronicGroup}
                  onReconnectHandle={handleReconnectForElectronic}
                  onOpenExportModal={handleOpenElectronicExportModal}
                  onResetWindowDrag={resetWindowDragState}
                  mobileSheetSnap={mobileSheetSnap}
                  plotPipeline={electronicPlotPipeline}
                  headerTier={headerTier}
                  isPortraitMobileSheet={isElectronicMobileFlip}
                  getInitialBottomInset={getInitialElectronicBottomInset}
                  registerBottomInsetListener={handleRegisterElectronicBottomInsetListener}
                  zenMode={zenMode}
                />
              </ErrorBoundary>
            </div>
          )}
        </div>

        {/* Exposed viewport tap zone fading smoothly between half and full (78dvh) mobile sheet */}
        {!zenMode && isBottomSheetMode && (
          <button
            ref={mobileBackdropRef}
            type="button"
            tabIndex={mobileSheetSnap === 'full' ? 0 : -1}
            aria-hidden={mobileSheetSnap !== 'full' || undefined}
            aria-label={t('inspector.backdropReturnHalfAria')}
            onClick={() => mobileSheetAnimateToRef.current?.('half')}
            className={`absolute inset-0 z-[25] bg-black/25 backdrop-blur-[1px] ${
              mobileSheetSnap === 'full'
                ? 'pointer-events-auto opacity-100'
                : 'pointer-events-none opacity-0'
            }`}
          />
        )}

        {/* Responsive Right Rail / Overlay Drawer / Compact Landscape / Mobile Bottom Sheet (hidden in Zen mode) */}
        {!zenMode && (
          <ErrorBoundary
            scopeLabel={t('errorBoundary.scopeInspector')}
            resetKey={`${mainView}:${activeTabId}:${electronicWorkspace.groupId ?? ''}`}
            className={rightPanelBoundaryClassName}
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
              <ElectronicControlPanel
                workspace={electronicWorkspace}
                projectIndex={projectWorkspace.projectIndex}
                electronicGroups={projectWorkspace.electronicGroups}
                groupOverrides={projectWorkspace.groupOverrides}
                onSetGroupOverride={handleSetGroupOverride}
                onResetGroupOverride={handleResetGroupOverride}
                inspectorMode={inspectorMode}
                open={inspectorOpen}
                useTouchTargetSizing={useTouchTargetSizing}
                onCloseOverlay={() => setOverlayInspectorOpen(false)}
                mobileSheetSnap={mobileSheetSnap}
                onChangeMobileSheetSnap={setMobileSheetSnap}
                onMobileSheetVisualHeightChange={handleMobileSheetVisualHeightChange}
                sheetAnimateToRef={mobileSheetAnimateToRef}
                onOpenExportModal={handleOpenElectronicExportModal}
              />
            )}
          </ErrorBoundary>
        )}
      </main>

      {/* Overlapping Atom Raycast Disambiguation Menu */}
      {disambiguationPresent && activeDisambiguation && (
        <HitDisambiguationMenu
          open={disambiguation !== null}
          candidates={activeDisambiguation.candidates}
          anchorX={activeDisambiguation.x}
          anchorY={activeDisambiguation.y}
          onSelect={handleDisambiguationSelect}
          onClose={() => setDisambiguation(null)}
          resolveElementColor={resolveEffectiveElementColor}
        />
      )}

      {/* Import Modal */}
      <ImportModal
        open={importOpen}
        activeSampleId={activeSampleId}
        parseError={parseError}
        xyzVacuumPadding={xyzVacuumPadding}
        importTarget={importTarget}
        canAddTab={canAddTab}
        maxTabs={MAX_WORKSPACE_TABS}
        projectImportProgress={projectWorkspace.importProgress}
        supportsDirectoryHandle={projectWorkspace.supportsDirectoryHandle}
        supportsFileHandle={projectWorkspace.supportsFileHandle}
        onChangeImportTarget={setImportTarget}
        onChangeXyzVacuumPadding={setXyzVacuumPadding}
        onClose={() => setImportOpen(false)}
        onLoadText={handleImportLoadText}
        onSelectSample={handleImportSelectSample}
        onImportProjectZip={handleImportProjectZip}
        onImportProjectFolder={handleImportProjectFolder}
        onPickProjectDirectoryHandle={handlePickProjectDirectoryHandle}
        onPickProjectZipHandle={handlePickProjectZipHandle}
        onImportProjectDirectoryHandle={handleImportProjectDirectoryHandle}
        onImportProjectZipHandle={handleImportProjectZipHandle}
      />

      {/* Batch Select Modal (unmounts after 150ms exit for clean state reset) */}
      {batchSelectPresent && (
        <BatchSelectModal
          open={batchSelectOpen}
          structure={structure}
          currentSelectedIds={editor.selectedAtomIds}
          onApplySelection={(nextIds) => {
            setEditor((prev) => setSelectedAtomIds(prev, nextIds));
            setLastPickedAtom(null);
          }}
          onClose={() => setBatchSelectOpen(false)}
          resolveElementColor={resolveEffectiveElementColor}
        />
      )}

      {/* Add Atom Modal (unmounts after 150ms exit for clean state reset) */}
      {addAtomPresent && (
        <AddAtomModal
          open={addAtomOpen}
          structure={structure}
          selectedAtomIds={editor.selectedAtomIds}
          initialFrac={addAtomInitialFrac}
          onConfirm={handleAddAtomConfirm}
          onClose={() => {
            setAddAtomOpen(false);
            setAddAtomInitialFrac(null);
          }}
          resolveElementColor={resolveEffectiveElementColor}
        />
      )}

      {/* Supercell Modal (unmounts after 150ms exit for clean state reset) */}
      {supercellPresent && (
        <SupercellModal
          open={supercellOpen}
          structure={structure}
          onConfirm={handleSupercellConfirm}
          onClose={() => setSupercellOpen(false)}
        />
      )}

      {/* Surface Slab Builder Modal (unmounts after 150ms exit for clean state reset) */}
      {slabPresent && (
        <SlabBuilderModal
          open={slabOpen}
          structure={structure}
          onConfirm={handleSlabConfirm}
          onClose={() => setSlabOpen(false)}
        />
      )}

      {/* Export Structure & Project Modal (unmounts after 150ms exit for clean state reset) */}
      {exportPresent && (
        <ExportModal
          open={exportOpen}
          structure={structure}
          baseStructure={editor.baseState}
          viewerSettings={settings}
          vectorField={vectorField}
          symprec={symprec}
          sourceLabel={sourceLabel}
          getCameraState={() => viewportRef.current?.getCameraState() ?? null}
          onExportSuccess={handleExportSuccess}
          onClose={() => setExportOpen(false)}
        />
      )}

      {/* Publication Snapshot PNG Export Modal */}
      {snapshotPresent && (
        <SnapshotModal
          open={snapshotOpen}
          sourceLabel={sourceLabel}
          viewportSize={
            viewportRef.current?.getViewportSize() ?? { width: 1280, height: 720 }
          }
          maxRenderSize={viewportRef.current?.getMaxSnapshotSize() ?? 4096}
          hasSelection={editor.selectedAtomIds.size > 0}
          hasMeasurements={measurementAtoms.length > 0}
          onCapture={handleCaptureSnapshot}
          onClose={() => setSnapshotOpen(false)}
        />
      )}

      {/* Electronic Band & DOS Publication Export Modal */}
      {electronicExportPresent && (
        <ElectronicExportModal
          open={electronicExportOpen}
          workspace={electronicWorkspace}
          appTheme={settings.theme}
          onClose={() => setElectronicExportOpen(false)}
        />
      )}

      {/* Cross-Tab & Project-Node Batch Structure Benchmark Modal */}
      {batchAnalysisPresent && (
        <BatchAnalysisModal
          open={batchAnalysisOpen}
          initialSource={batchAnalysisSource}
          analysisTabs={analysisTabs}
          activeTabId={activeTabId}
          maxTabs={MAX_WORKSPACE_TABS}
          referenceTabId={referenceTabId}
          initialCutoffMode={
            activeTabAnalysisSettings.cutoffMode ??
            analysisReport?.bonds.effectiveCutoffMode ??
            'halide-fixed'
          }
          sharedSettings={sharedAnalysisSettings}
          perTabSettingsByTabId={perTabSettingsByTabId}
          projectIndex={projectWorkspace.projectIndex}
          selectedProjectNodeIds={projectWorkspace.selectedNodeIds}
          projectReferenceNodeId={projectWorkspace.projectReferenceNodeId}
          activeProjectNodeId={activeTreeNodeId}
          loadProjectNodeStructure={projectWorkspace.loadNodeStructure}
          onSetReferenceTabId={setReferenceTabId}
          onSelectTab={handleSwitchTab}
          onOpenProjectNode={(node) => {
            void handleOpenProjectNode(node);
          }}
          onClose={() => setBatchAnalysisOpen(false)}
        />
      )}

      {/* Keyboard Shortcuts & Mobile Gestures Reference Modal */}
      {shortcutsPresent && (
        <ShortcutsModal
          open={shortcutsOpen}
          onClose={() => setShortcutsOpen(false)}
          appVersion={appVersion.version}
          updateStatus={appVersion.status}
          isApplyingUpdate={appVersion.isApplyingUpdate}
          onCheckForUpdates={() => {
            void appVersion.checkForUpdates();
          }}
          onApplyUpdate={handleRequestApplyUpdate}
        />
      )}

      {/* Unsaved Modifications Discard Confirmation Modal */}
      <ModalShell
        open={pendingLoad !== null}
        onClose={() => setPendingLoad(null)}
        title={t('unsavedModal.title')}
        size="sm"
        secondaryActions={
          <Button variant="secondary" size="sm" onClick={() => setPendingLoad(null)}>
            {t('common.cancel')}
          </Button>
        }
        primaryAction={
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              if (!pendingLoad) return;
              const toLoad = pendingLoad;
              setPendingLoad(null);
              executePendingLoad(toLoad);
            }}
          >
            {t('unsavedModal.discardAndLoad')}
          </Button>
        }
      >
        {displayedPendingLoad && (
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <p className="text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text-muted)]">
              {t('unsavedModal.bodyPrefix')}
              <strong className="font-semibold text-[var(--color-text)]">
                {displayedPendingLoad.label}
              </strong>
              {t('unsavedModal.bodySuffix')}
            </p>
          </div>
        )}
      </ModalShell>

      {/* Close Dirty Tab Confirmation Modal */}
      <ModalShell
        open={pendingCloseTab !== null}
        onClose={handleCancelCloseTab}
        title={t('closeTabModal.title')}
        size="sm"
        secondaryActions={
          <Button variant="secondary" size="sm" onClick={handleCancelCloseTab}>
            {t('common.cancel')}
          </Button>
        }
        primaryAction={
          <Button variant="danger" size="sm" onClick={handleConfirmCloseTab}>
            {t('closeTabModal.confirmClose')}
          </Button>
        }
      >
        {displayedPendingCloseTab && (
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <p className="text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text-muted)]">
              {t('closeTabModal.bodyPrefix')}
              <strong className="font-semibold text-[var(--color-text)]">
                {displayedPendingCloseTab.sourceLabel &&
                displayedPendingCloseTab.sourceLabel !== displayedPendingCloseTab.formula
                  ? `${displayedPendingCloseTab.sourceLabel} (${displayedPendingCloseTab.formula})`
                  : displayedPendingCloseTab.formula}
              </strong>
              {t('closeTabModal.bodySuffix')}
            </p>
          </div>
        )}
      </ModalShell>

      {/* Unsaved Modifications Before PWA Update Confirmation Modal */}
      <ModalShell
        open={pendingUpdateConfirm}
        onClose={() => setPendingUpdateConfirm(false)}
        title={t('appUpdate.unsavedConfirmTitle')}
        size="sm"
        secondaryActions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setPendingUpdateConfirm(false)}
          >
            {t('common.cancel')}
          </Button>
        }
        primaryAction={
          <Button variant="danger" size="sm" onClick={handleConfirmDiscardAndUpdate}>
            {t('appUpdate.discardAndUpdate')}
          </Button>
        }
      >
        <div className="flex items-start gap-3">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)]"
            aria-hidden="true"
          />
          <p className="text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text-muted)]">
            {t('appUpdate.unsavedConfirmBody')}
          </p>
        </div>
      </ModalShell>

      {/* Full-Window Drag & Drop Overlay */}
      {windowDragActive && !importOpen && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[var(--color-canvas)]/80 p-6 backdrop-blur-xs"
        >
          <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-[var(--color-accent)] bg-[var(--color-surface)] px-10 py-8 text-center text-[var(--color-text)] shadow-2xl">
            <Upload className="h-8 w-8 text-[var(--color-accent)]" aria-hidden="true" />
            <p className="text-[length:var(--text-heading)] font-semibold leading-[1.35]">
              {t('dragOverlay.title')}
            </p>
            <p className="text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text-muted)]">
              {t('dragOverlay.subtitle')}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
