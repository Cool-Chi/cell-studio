import {
  Suspense,
  lazy,
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import {
  AlertTriangle,
  Box,
  FolderOpen,
  Moon,
  MousePointerClick,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Ruler,
  Sun,
  Upload,
} from 'lucide-react';
import type { Vec3 } from './core';
import { clearSelection, setMultiSelectMode, setSelectedAtomIds } from './editor';
import {
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  type AxisPreset,
  type RenderAtomInstance,
  type VectorFieldData,
  type ViewerSettings,
} from './viewer';
import type { ProjectArchiveV1 } from './io';
import type { SnapshotOptions } from './renderer';
import {
  AddAtomModal,
  BatchSelectModal,
  EditorToolbar,
  ExportModal,
  HitDisambiguationMenu,
  ImportModal,
  InspectorPanel,
  SlabBuilderModal,
  SnapshotModal,
  SupercellModal,
  ViewportEditorBars,
  WarningBanner,
  type ParseErrorState,
  type ViewportCanvasHandle,
} from './components';
import {
  LARGE_STRUCTURE_ATOM_THRESHOLD,
  useEditorSession,
  useKeyboardShortcuts,
  useSymmetryState,
  useViewportSettings,
  type BaseAxis,
  type DisambiguationState,
} from './hooks';

const ViewportCanvas = lazy(() =>
  import('./components/ViewportCanvas').then((m) => ({ default: m.ViewportCanvas })),
);

const AXIS_BUTTONS: readonly BaseAxis[] = ['a', 'b', 'c', 'a*', 'b*', 'c*'];

interface SessionBridgeHandlers {
  setSettings: Dispatch<SetStateAction<ViewerSettings>>;
  setVectorField: Dispatch<SetStateAction<VectorFieldData | null>>;
  setLastPickedAtom: Dispatch<SetStateAction<RenderAtomInstance | null>>;
  setMeasurementKeys: Dispatch<SetStateAction<readonly string[]>>;
  setDisambiguation: Dispatch<SetStateAction<DisambiguationState | null>>;
  setActiveAxisPreset: Dispatch<SetStateAction<AxisPreset | null>>;
  resetSymmetryState: (nextSymprec?: number) => void;
}

const NOOP = () => {};

export function App() {
  const [desktopInspectorOpen, setDesktopInspectorOpen] = useState<boolean>(true);
  const [parseError, setParseError] = useState<ParseErrorState | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);

  // Modals
  const [importOpen, setImportOpen] = useState<boolean>(false);
  const [batchSelectOpen, setBatchSelectOpen] = useState<boolean>(false);
  const [addAtomOpen, setAddAtomOpen] = useState<boolean>(false);
  const [addAtomInitialFrac, setAddAtomInitialFrac] = useState<Vec3 | null>(null);
  const [supercellOpen, setSupercellOpen] = useState<boolean>(false);
  const [slabOpen, setSlabOpen] = useState<boolean>(false);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [snapshotOpen, setSnapshotOpen] = useState<boolean>(false);

  const viewportRef = useRef<ViewportCanvasHandle | null>(null);

  const sessionBridgeRef = useRef<SessionBridgeHandlers>({
    setSettings: NOOP,
    setVectorField: NOOP,
    setLastPickedAtom: NOOP,
    setMeasurementKeys: NOOP,
    setDisambiguation: NOOP,
    setActiveAxisPreset: NOOP,
    resetSymmetryState: NOOP,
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

  const handleNewStructureViewportReset = useCallback((isLarge: boolean) => {
    sessionBridgeRef.current.setVectorField(null);
    sessionBridgeRef.current.setSettings((prev) => ({
      ...prev,
      showBonds: !isLarge,
      showPolyhedra: false,
      polyhedronRules: [],
      latticePlanes: [],
      vectorOverlay: DEFAULT_VECTOR_OVERLAY_SETTINGS,
      customCutoffs: {},
    }));
  }, []);

  const handleProjectArchiveViewportRestore = useCallback((archive: ProjectArchiveV1) => {
    const restoredProjection =
      archive.cameraState?.projection ?? archive.viewerSettings.projection;
    sessionBridgeRef.current.setVectorField(archive.vectorField ?? null);
    sessionBridgeRef.current.setSettings({
      ...archive.viewerSettings,
      projection: restoredProjection,
    });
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

  const {
    editor,
    setEditor,
    editorRef,
    structure,
    formula,
    structureKey,
    cameraResetKey,
    bumpCameraResetKey,
    activeSampleId,
    sourceLabel,
    combinedWarnings,
    xyzVacuumPadding,
    setXyzVacuumPadding,
    pendingLoad,
    setPendingLoad,
    windowDragActive,
    lastUndoLabel,
    lastRedoLabel,
    consumePendingCameraState,
    executePendingLoad,
    handleLoadText,
    handleSelectSample,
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
    vectorField,
    setVectorField,
    interactionMode,
    lastPickedAtom,
    setLastPickedAtom,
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
    handleUpdateSettings,
    handleSetCustomCutoff,
    handleClearCustomCutoffs,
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
        setSettings((prev) => ({ ...prev, showBonds: false, showPolyhedra: false }));
        setInfoNotice(
          `Standardized cell (${atomCount} atoms): bonds and polyhedra disabled automatically for smooth rendering. You can re-enable them in the Display tab.`,
        );
      }
    },
    [setLastPickedAtom, setActiveAxisPreset, bumpCameraResetKey, setSettings],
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

  sessionBridgeRef.current = {
    setSettings,
    setVectorField,
    setLastPickedAtom,
    setMeasurementKeys,
    setDisambiguation,
    setActiveAxisPreset,
    resetSymmetryState,
  };

  const anyModalOpen =
    importOpen ||
    batchSelectOpen ||
    addAtomOpen ||
    supercellOpen ||
    slabOpen ||
    exportOpen ||
    snapshotOpen ||
    pendingLoad !== null;

  const handleDismissDisambiguation = useCallback(() => {
    setDisambiguation(null);
  }, [setDisambiguation]);

  const handleClearSelection = useCallback(() => {
    setEditor((prev) => clearSelection(prev));
    setLastPickedAtom(null);
  }, [setEditor, setLastPickedAtom]);

  useKeyboardShortcuts({
    anyModalOpen,
    interactionMode,
    selectedCount: editor.selectedAtomIds.size,
    hasDisambiguation: disambiguation !== null,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onDeleteSelected: handleDeleteSelected,
    onDismissDisambiguation: handleDismissDisambiguation,
    onClearSelection: handleClearSelection,
  });

  const handleCaptureSnapshot = useCallback((options: SnapshotOptions): Promise<Blob> => {
    const handle = viewportRef.current;
    if (!handle) {
      return Promise.reject(new Error('3D viewport is not ready yet.'));
    }
    return handle.captureSnapshot(options);
  }, []);

  const toolbarSharedProps = {
    structure,
    canUndo: editor.past.length > 0,
    canRedo: editor.future.length > 0,
    canResetToBase: editor.current !== editor.baseState,
    pastCount: editor.past.length,
    futureCount: editor.future.length,
    lastUndoLabel,
    lastRedoLabel,
    isDirty: editor.isDirty,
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
    onOpenSnapshot: () => setSnapshotOpen(true),
    onOpenExport: () => setExportOpen(true),
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-[#0f172a] dark:text-slate-100">
      {/* Top Toolbar */}
      <header className="z-20 flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-slate-200 bg-white px-2 sm:gap-3 sm:px-3 dark:border-slate-800 dark:bg-slate-900">
        {/* Brand + Active Structure + sourceLabel (diff_m2.md) + Modified badge */}
        <div className="flex min-w-0 items-center gap-2 sm:gap-2.5 shrink-0">
          <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            CellStudio
          </span>
          <span
            aria-hidden="true"
            className="hidden text-slate-300 sm:inline dark:text-slate-700"
          >
            /
          </span>
          <span className="hidden max-w-[140px] truncate font-mono text-xs text-slate-600 sm:inline dark:text-slate-300">
            {formula}
          </span>
          <span
            title={sourceLabel}
            className="hidden max-w-[160px] truncate rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 md:inline dark:bg-slate-800 dark:text-slate-300"
          >
            {sourceLabel}
          </span>
          {editor.isDirty && (
            <span
              data-testid="modified-badge"
              className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300 whitespace-nowrap"
            >
              Modified
            </span>
          )}
        </div>

        {/* Center/Right Compact Controls */}
        <div className="flex items-center gap-1 overflow-x-auto py-1 sm:gap-1.5">
          {/* Import Structure */}
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-sky-600 px-2 text-xs font-medium text-white transition-colors hover:bg-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:gap-1.5 sm:px-2.5 whitespace-nowrap shrink-0"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import</span>
          </button>

          {/* Interaction Mode: Inspect / Measure */}
          <div
            role="group"
            aria-label="Interaction mode"
            className="flex items-center rounded-md bg-slate-100 p-0.5 dark:bg-slate-950 shrink-0"
          >
            <button
              type="button"
              aria-pressed={interactionMode === 'inspect'}
              onClick={() => handleToggleMode('inspect')}
              className={`inline-flex h-7 items-center gap-1 rounded px-1.5 text-xs font-medium transition-colors sm:px-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                interactionMode === 'inspect'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <MousePointerClick className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Inspect</span>
            </button>
            <button
              type="button"
              aria-pressed={interactionMode === 'measure'}
              onClick={() => handleToggleMode('measure')}
              className={`inline-flex h-7 items-center gap-1 rounded px-1.5 text-xs font-medium transition-colors sm:px-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                interactionMode === 'measure'
                  ? 'bg-amber-500 text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Ruler className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Measure</span>
            </button>
          </div>

          {/* Projection Toggle: Ortho / Persp */}
          <button
            type="button"
            onClick={() =>
              handleUpdateSettings({
                projection:
                  settings.projection === 'orthographic' ? 'perspective' : 'orthographic',
              })
            }
            aria-label={`Switch projection mode (currently ${settings.projection})`}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:px-2 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <Box className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{settings.projection === 'orthographic' ? 'Ortho' : 'Persp'}</span>
          </button>

          {/* Crystallographic Axis Alignment Presets */}
          <div
            role="group"
            aria-label="Crystallographic axis views"
            className="hidden items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 lg:flex dark:border-slate-800 dark:bg-slate-950 shrink-0"
          >
            {AXIS_BUTTONS.map((axis) => {
              const isPos = activeAxisPreset === `+${axis}`;
              const isNeg = activeAxisPreset === `-${axis}`;
              const isActive = isPos || isNeg;
              const label = isNeg ? `-${axis}` : axis;
              return (
                <button
                  key={axis}
                  type="button"
                  onClick={() => handleAxisClick(axis)}
                  aria-label={`Align view along ${axis} axis`}
                  title={`Align along +${axis} (click again for -${axis})`}
                  className={`h-7 min-w-[28px] rounded px-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                    isActive
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-700 hover:bg-slate-200/80 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Reset Camera */}
          <button
            type="button"
            onClick={handleResetView}
            aria-label="Reset camera view"
            title="Reset View"
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden xl:inline">Reset</span>
          </button>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={() =>
              handleUpdateSettings({
                theme: settings.theme === 'dark' ? 'light' : 'dark',
              })
            }
            aria-label={`Switch to ${settings.theme === 'dark' ? 'light' : 'dark'} theme`}
            title={settings.theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {settings.theme === 'dark' ? (
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {/* Desktop Inspector Toggle */}
          <button
            type="button"
            onClick={() => setDesktopInspectorOpen((prev) => !prev)}
            aria-label={desktopInspectorOpen ? 'Collapse inspector panel' : 'Expand inspector panel'}
            title={desktopInspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 md:flex dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {desktopInspectorOpen ? (
              <PanelRightClose className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* Desktop Second-Row Editor Toolbar */}
      <EditorToolbar {...toolbarSharedProps} />

      {/* Main Split Workspace */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* 3D Viewport Stage */}
        <div className="relative min-w-0 flex-1">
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
              latticePlanesData={latticePlanesData}
              latticePlaneRules={latticePlaneRules}
              vectorFieldData={vectorFieldRenderData}
              vectorOverlaySettings={vectorOverlaySettings}
              measurementAtoms={measurementAtoms}
              interactionMode={interactionMode}
              onPick={handleViewportPick}
              consumePendingCameraState={consumePendingCameraState}
            />
          </Suspense>

          {/* Compact Axis Preset Strip for tablet/mobile screens (< lg) */}
          <div
            role="group"
            aria-label="Axis alignment presets"
            className="absolute left-3 top-2.5 z-10 flex items-center gap-0.5 rounded-md border border-slate-300/80 bg-white/92 p-0.5 shadow-sm lg:hidden dark:border-slate-700/90 dark:bg-slate-900/92"
          >
            {AXIS_BUTTONS.map((axis) => {
              const isPos = activeAxisPreset === `+${axis}`;
              const isNeg = activeAxisPreset === `-${axis}`;
              const isActive = isPos || isNeg;
              return (
                <button
                  key={axis}
                  type="button"
                  onClick={() => handleAxisClick(axis)}
                  aria-label={`Align view along ${axis} axis`}
                  className={`h-7 min-w-[28px] rounded px-1.5 font-mono text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-700 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {isNeg ? `-${axis}` : axis}
                </button>
              );
            })}
          </div>

          {/* Parser Warnings, Operation Errors & Info Notices Overlay */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 max-w-xl lg:top-0">
            <div className="mt-11 lg:mt-0">
              <WarningBanner
                warnings={combinedWarnings}
                parseError={parseError}
                onDismissError={() => setParseError(null)}
                operationError={operationError}
                onDismissOperationError={() => setOperationError(null)}
                infoNotice={infoNotice}
                onDismissInfoNotice={() => setInfoNotice(null)}
              />
            </div>
          </div>

          {/* Desktop Floating Selection Bar + Mobile Context-Switched Bottom Editor Bar */}
          <ViewportEditorBars
            {...toolbarSharedProps}
            interactionMode={interactionMode}
            selectedAtomIds={editor.selectedAtomIds}
            isSelectingEquivalent={isSelectingEquivalent}
            onSelectEquivalent={() => void handleSelectEquivalent()}
            onQuickSubstitute={handleQuickSubstitute}
            onInsertMidpoint={handleInsertMidpoint}
            onDeleteSelected={handleDeleteSelected}
            onClearSelection={() => {
              setEditor((prev) => clearSelection(prev));
              setLastPickedAtom(null);
            }}
          />
        </div>

        {/* Responsive Inspector & Display Panel */}
        <InspectorPanel
          structure={structure}
          formula={formula}
          sourceLabel={sourceLabel}
          sceneData={sceneData}
          settings={settings}
          interactionMode={interactionMode}
          selectedAtomIds={editor.selectedAtomIds}
          lastPickedAtom={lastPickedAtom}
          measurementAtoms={measurementAtoms}
          desktopOpen={desktopInspectorOpen}
          symprec={symprec}
          symmetryAnalysis={symmetryAnalysis}
          isSymmetryAnalyzing={isSymmetryAnalyzing}
          isSymmetryOutdated={!isSymmetryCacheFresh}
          isStandardizing={isStandardizing}
          symmetryError={symmetryError}
          vectorField={vectorField}
          renderedVectorCount={vectorFieldRenderData.vectors.length}
          maxVectorMagnitude={vectorFieldRenderData.maxMagnitude}
          xyzVacuumPadding={xyzVacuumPadding}
          onUpdateSettings={handleUpdateSettings}
          onChangeVectorField={setVectorField}
          onSetCustomCutoff={handleSetCustomCutoff}
          onClearCustomCutoffs={handleClearCustomCutoffs}
          onClearMeasurement={() => setMeasurementKeys([])}
          onSubstitute={handleSubstitute}
          onSetPosition={handleSetPosition}
          onBatchShift={handleBatchShift}
          onSetSelectiveDynamics={handleSetSelectiveDynamics}
          onClearSelection={() => {
            setEditor((prev) => clearSelection(prev));
            setLastPickedAtom(null);
          }}
          onChangeSymprec={setSymprec}
          onAnalyzeSymmetry={handleAnalyzeSymmetryManual}
          onSelectWyckoffOrbit={handleSelectWyckoffOrbit}
          onStandardizeCell={(mode) => void handleStandardizeCell(mode)}
          onSymmetryTabActiveChange={setSymmetryTabActive}
        />
      </main>

      {/* Overlapping Atom Raycast Disambiguation Menu */}
      {disambiguation && (
        <HitDisambiguationMenu
          candidates={disambiguation.candidates}
          anchorX={disambiguation.x}
          anchorY={disambiguation.y}
          onSelect={handleDisambiguationSelect}
          onClose={() => setDisambiguation(null)}
        />
      )}

      {/* Import Modal */}
      <ImportModal
        open={importOpen}
        activeSampleId={activeSampleId}
        parseError={parseError}
        xyzVacuumPadding={xyzVacuumPadding}
        onChangeXyzVacuumPadding={setXyzVacuumPadding}
        onClose={() => setImportOpen(false)}
        onLoadText={handleLoadText}
        onSelectSample={handleSelectSample}
      />

      {/* Batch Select Modal (conditionally mounted for clean state reset) */}
      {batchSelectOpen && (
        <BatchSelectModal
          structure={structure}
          currentSelectedIds={editor.selectedAtomIds}
          onApplySelection={(nextIds) => {
            setEditor((prev) => setSelectedAtomIds(prev, nextIds));
            setLastPickedAtom(null);
          }}
          onClose={() => setBatchSelectOpen(false)}
        />
      )}

      {/* Add Atom Modal (conditionally mounted for clean state reset) */}
      {addAtomOpen && (
        <AddAtomModal
          structure={structure}
          selectedAtomIds={editor.selectedAtomIds}
          initialFrac={addAtomInitialFrac}
          onConfirm={handleAddAtomConfirm}
          onClose={() => {
            setAddAtomOpen(false);
            setAddAtomInitialFrac(null);
          }}
        />
      )}

      {/* Supercell Modal (conditionally mounted for clean state reset) */}
      {supercellOpen && (
        <SupercellModal
          structure={structure}
          onConfirm={handleSupercellConfirm}
          onClose={() => setSupercellOpen(false)}
        />
      )}

      {/* Surface Slab Builder Modal (conditionally mounted for clean state reset) */}
      {slabOpen && (
        <SlabBuilderModal
          structure={structure}
          onConfirm={handleSlabConfirm}
          onClose={() => setSlabOpen(false)}
        />
      )}

      {/* Export Structure & Project Modal (conditionally mounted for clean state reset) */}
      {exportOpen && (
        <ExportModal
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
      {snapshotOpen && (
        <SnapshotModal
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

      {/* Unsaved Modifications Discard Confirmation Modal */}
      {pendingLoad && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="discard-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingLoad(null);
          }}
        >
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-3 p-5">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-500"
                aria-hidden="true"
              />
              <div className="space-y-1.5">
                <h2 id="discard-confirm-title" className="text-sm font-semibold">
                  Unsaved Modifications
                </h2>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  The current structure has unexported edits. Loading{' '}
                  <strong className="font-mono text-slate-900 dark:text-slate-100">
                    {pendingLoad.label}
                  </strong>{' '}
                  will discard your current edits and Undo history.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setPendingLoad(null)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const toLoad = pendingLoad;
                  setPendingLoad(null);
                  executePendingLoad(toLoad);
                }}
                className="rounded-md bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-500"
              >
                Discard &amp; Load
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Window Drag & Drop Overlay */}
      {windowDragActive && !importOpen && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-6"
        >
          <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-sky-400 bg-slate-900 px-10 py-8 text-center text-slate-100 shadow-2xl">
            <Upload className="h-8 w-8 text-sky-400" aria-hidden="true" />
            <p className="text-base font-semibold">
              Drop POSCAR, CONTCAR, CIF, XYZ, or .cellstudio.json
            </p>
            <p className="text-xs text-slate-300">
              Release to auto-detect and load the structure or project archive immediately
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
