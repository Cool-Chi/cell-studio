import { useCallback, useMemo, type MutableRefObject } from 'react';
import type { ViewerSettings } from '../viewer';
import type {
  DeviceProfile,
  UseEditorSessionReturn,
  UseElectronicWorkspaceReturn,
  UseProjectWorkspaceReturn,
  UseStructureAnalysisReturn,
  UseSymmetryStateReturn,
  UseViewportSettingsReturn,
  WorkspaceTabAnalysisSource,
} from '../hooks';
import type { SheetAnchorMetrics } from '../motion';
import type { ElectronicGroup, ProjectTreeNode } from '../project';
import type { MainCanvasView } from './AppHeader';
import type {
  InspectorAnalysisSlice,
  InspectorDisplaySlice,
  InspectorInspectSlice,
  InspectorLayoutSlice,
  InspectorSymmetrySlice,
} from './InspectorPanel';
import type {
  ProjectTreeDataSlice,
  ProjectTreeElectronicSlice,
  ProjectTreeLayoutSlice,
  ProjectTreeLiveSyncSlice,
} from './ProjectTreeSidebar';
import type { MobileSheetSnap } from './RightPanelShell';

export interface WorkspacePanelBridgeHandlers {
  readonly activeElectronicNodeIds: ReadonlySet<string>;
  readonly handleOpenProjectNode: (
    node: ProjectTreeNode,
    overrideFilePath?: string,
  ) => Promise<void>;
  readonly handleImportProjectZip: (file: File) => Promise<boolean>;
  readonly handleImportProjectFolder: (files: FileList) => Promise<boolean>;
  readonly handleClearProject: () => void;
  readonly handlePlotElectronicNode: (node: ProjectTreeNode) => void;
  readonly handleSelectElectronicGroup: (group: ElectronicGroup) => void;
  readonly handleSyncNow: () => Promise<void>;
  readonly handleReconnectHandle: () => Promise<boolean>;
  readonly handlePickProjectDirectoryHandle: () => Promise<boolean>;
  readonly handlePickProjectZipHandle: () => Promise<boolean>;
}

export interface WorkspacePanelChromeInput {
  readonly projectTreeOpen: boolean;
  readonly inspectorOpen: boolean;
  readonly mobileSheetSnap: MobileSheetSnap;
  readonly setMobileSheetSnap: (snap: MobileSheetSnap) => void;
  readonly handleCloseProjectTreeOverlay: () => void;
  readonly handleCloseInspectorOverlay: () => void;
  readonly handleMobileSheetVisualHeightChange: (
    visualHeightPx: number,
    anchors: SheetAnchorMetrics,
    phase?: 'frame' | 'commit',
  ) => void;
  readonly mobileSheetAnimateToRef: MutableRefObject<
    ((next: MobileSheetSnap) => void) | null
  >;
}

export interface UseWorkspacePanelSlicesOptions {
  readonly deviceProfile: DeviceProfile;
  readonly chrome: WorkspacePanelChromeInput;
  readonly mainView: MainCanvasView;
  readonly activeTreeNodeId: string | null;
  readonly activeTreeFilePath: string | null;
  readonly editorSession: UseEditorSessionReturn;
  readonly viewportState: UseViewportSettingsReturn;
  readonly symmetryState: UseSymmetryStateReturn;
  readonly analysisState: UseStructureAnalysisReturn;
  readonly analysisTabs: readonly WorkspaceTabAnalysisSource[];
  readonly projectWorkspace: UseProjectWorkspaceReturn;
  readonly electronicWorkspace: UseElectronicWorkspaceReturn;
  readonly bridge: WorkspacePanelBridgeHandlers;
  readonly onUpdateSettingsWithThemeSync: (patch: Partial<ViewerSettings>) => void;
  readonly onClearMeasurement: () => void;
  readonly onClearInspectorSelection: () => void;
  readonly onSelectAnalysisAtoms: (atomIds: readonly string[]) => void;
  readonly onAnalysisTabActiveChange: (active: boolean) => void;
  readonly onOpenBatchAnalysisFromSidebar: () => void;
  readonly onOpenBatchAnalysisFromAnalysis: () => void;
}

export function useWorkspacePanelSlices({
  deviceProfile,
  chrome,
  mainView,
  activeTreeNodeId,
  activeTreeFilePath,
  editorSession,
  viewportState,
  symmetryState,
  analysisState,
  analysisTabs,
  projectWorkspace,
  electronicWorkspace,
  bridge,
  onUpdateSettingsWithThemeSync,
  onClearMeasurement,
  onClearInspectorSelection,
  onSelectAnalysisAtoms,
  onAnalysisTabActiveChange,
  onOpenBatchAnalysisFromSidebar,
  onOpenBatchAnalysisFromAnalysis,
}: UseWorkspacePanelSlicesOptions) {
  const { selectNodesByFolderName } = projectWorkspace;
  const { handleStandardizeCell } = symmetryState;
  const {
    handleOpenProjectNode,
    handleImportProjectZip,
    handleImportProjectFolder,
    handleClearProject,
    handlePlotElectronicNode,
    handleSelectElectronicGroup,
    handleSyncNow,
    handleReconnectHandle,
    handlePickProjectDirectoryHandle,
    handlePickProjectZipHandle,
  } = bridge;

  const handleSelectNodesByFolderNameFromTree = useCallback(
    (name: string) => {
      selectNodesByFolderName(name);
    },
    [selectNodesByFolderName],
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

  const handleStandardizeCellFromInspector = useCallback(
    (mode: 'conventional' | 'primitive') => {
      void handleStandardizeCell(mode);
    },
    [handleStandardizeCell],
  );

  const projectTreeLayoutSlice = useMemo<ProjectTreeLayoutSlice>(
    () => ({
      mode: deviceProfile.projectTreeMode,
      open: chrome.projectTreeOpen,
      onCloseOverlay: chrome.handleCloseProjectTreeOverlay,
      supportsHoverReveal: deviceProfile.supportsHoverReveal,
      useTouchTargetSizing: deviceProfile.useTouchTargetSizing,
      mainView,
    }),
    [
      deviceProfile.projectTreeMode,
      chrome.projectTreeOpen,
      chrome.handleCloseProjectTreeOverlay,
      deviceProfile.supportsHoverReveal,
      deviceProfile.useTouchTargetSizing,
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
      onOpenBatchAnalysis: onOpenBatchAnalysisFromSidebar,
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
      onOpenBatchAnalysisFromSidebar,
    ],
  );

  const projectTreeElectronicSlice = useMemo<ProjectTreeElectronicSlice>(
    () => ({
      electronicGroups: projectWorkspace.electronicGroups,
      activeElectronicGroupId: electronicWorkspace.groupId,
      activeElectronicNodeIds: bridge.activeElectronicNodeIds,
      onPlotElectronicNode: handlePlotElectronicNode,
      onSelectElectronicGroup: handleSelectElectronicGroup,
    }),
    [
      projectWorkspace.electronicGroups,
      electronicWorkspace.groupId,
      bridge.activeElectronicNodeIds,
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

  const inspectorLayoutSlice = useMemo<InspectorLayoutSlice>(
    () => ({
      inspectorMode: deviceProfile.inspectorMode,
      open: chrome.inspectorOpen,
      onCloseOverlay: chrome.handleCloseInspectorOverlay,
      mobileSheetSnap: chrome.mobileSheetSnap,
      onChangeMobileSheetSnap: chrome.setMobileSheetSnap,
      onMobileSheetVisualHeightChange: chrome.handleMobileSheetVisualHeightChange,
      sheetAnimateToRef: chrome.mobileSheetAnimateToRef,
    }),
    [
      deviceProfile.inspectorMode,
      chrome.inspectorOpen,
      chrome.handleCloseInspectorOverlay,
      chrome.mobileSheetSnap,
      chrome.setMobileSheetSnap,
      chrome.handleMobileSheetVisualHeightChange,
      chrome.mobileSheetAnimateToRef,
    ],
  );

  const inspectorInspectSlice = useMemo<InspectorInspectSlice>(
    () => ({
      structure: editorSession.structure,
      formula: editorSession.formula,
      sourceLabel: editorSession.sourceLabel,
      sceneData: viewportState.sceneData,
      interactionMode: viewportState.interactionMode,
      selectedAtomIds: editorSession.editor.selectedAtomIds,
      lastPickedAtom: viewportState.lastPickedAtom,
      measurementAtoms: viewportState.measurementAtoms,
      resolveElementColor: viewportState.resolveEffectiveElementColor,
      onClearMeasurement,
      onSubstitute: editorSession.handleSubstitute,
      onSetPosition: editorSession.handleSetPosition,
      onBatchShift: editorSession.handleBatchShift,
      onSetSelectiveDynamics: editorSession.handleSetSelectiveDynamics,
      onClearSelection: onClearInspectorSelection,
    }),
    [
      editorSession.structure,
      editorSession.formula,
      editorSession.sourceLabel,
      viewportState.sceneData,
      viewportState.interactionMode,
      editorSession.editor.selectedAtomIds,
      viewportState.lastPickedAtom,
      viewportState.measurementAtoms,
      viewportState.resolveEffectiveElementColor,
      onClearMeasurement,
      editorSession.handleSubstitute,
      editorSession.handleSetPosition,
      editorSession.handleBatchShift,
      editorSession.handleSetSelectiveDynamics,
      onClearInspectorSelection,
    ],
  );

  const inspectorDisplaySlice = useMemo<InspectorDisplaySlice>(
    () => ({
      settings: viewportState.settings,
      vectorField: viewportState.vectorField,
      renderedVectorCount: viewportState.vectorFieldRenderData.vectors.length,
      maxVectorMagnitude: viewportState.vectorFieldRenderData.maxMagnitude,
      xyzVacuumPadding: editorSession.xyzVacuumPadding,
      globalElementColors: viewportState.globalElementColors,
      applyElementColorGlobally: viewportState.applyElementColorGlobally,
      onUpdateSettings: onUpdateSettingsWithThemeSync,
      onUpdateBondSpec: viewportState.handleUpdateBondSpec,
      onAddBondSpec: viewportState.handleAddBondSpec,
      onRemoveBondSpec: viewportState.handleRemoveBondSpec,
      onResetBondSpecsAuto: viewportState.resetBondSpecsAuto,
      onChangeVectorField: viewportState.setVectorField,
      onSetApplyElementColorGlobally: viewportState.handleSetApplyElementColorGlobally,
      onSetElementColor: viewportState.handleSetElementColor,
      onResetElementColor: viewportState.handleResetElementColor,
      onResetAllElementColors: viewportState.handleResetAllElementColors,
    }),
    [
      viewportState.settings,
      viewportState.vectorField,
      viewportState.vectorFieldRenderData.vectors.length,
      viewportState.vectorFieldRenderData.maxMagnitude,
      editorSession.xyzVacuumPadding,
      viewportState.globalElementColors,
      viewportState.applyElementColorGlobally,
      onUpdateSettingsWithThemeSync,
      viewportState.handleUpdateBondSpec,
      viewportState.handleAddBondSpec,
      viewportState.handleRemoveBondSpec,
      viewportState.resetBondSpecsAuto,
      viewportState.setVectorField,
      viewportState.handleSetApplyElementColorGlobally,
      viewportState.handleSetElementColor,
      viewportState.handleResetElementColor,
      viewportState.handleResetAllElementColors,
    ],
  );

  const inspectorSymmetrySlice = useMemo<InspectorSymmetrySlice>(
    () => ({
      symprec: symmetryState.symprec,
      symmetryAnalysis: symmetryState.symmetryAnalysis,
      isSymmetryAnalyzing: symmetryState.isSymmetryAnalyzing,
      isSymmetryOutdated: !symmetryState.isSymmetryCacheFresh,
      isStandardizing: symmetryState.isStandardizing,
      symmetryError: symmetryState.symmetryError,
      onChangeSymprec: symmetryState.setSymprec,
      onAnalyzeSymmetry: symmetryState.handleAnalyzeSymmetryManual,
      onSelectWyckoffOrbit: symmetryState.handleSelectWyckoffOrbit,
      onStandardizeCell: handleStandardizeCellFromInspector,
      onSymmetryTabActiveChange: symmetryState.setSymmetryTabActive,
    }),
    [
      symmetryState.symprec,
      symmetryState.symmetryAnalysis,
      symmetryState.isSymmetryAnalyzing,
      symmetryState.isSymmetryCacheFresh,
      symmetryState.isStandardizing,
      symmetryState.symmetryError,
      symmetryState.setSymprec,
      symmetryState.handleAnalyzeSymmetryManual,
      symmetryState.handleSelectWyckoffOrbit,
      handleStandardizeCellFromInspector,
      symmetryState.setSymmetryTabActive,
    ],
  );

  const inspectorAnalysisSlice = useMemo<InspectorAnalysisSlice>(
    () => ({
      analysisReport: analysisState.report,
      analysisTabs,
      referenceSelectValue: analysisState.referenceSelectValue,
      isSelfReference: analysisState.isSelfReference,
      selfReferenceKind: analysisState.selfReferenceKind,
      projectReferenceOption: analysisState.projectReferenceOption,
      siblingPoscarOption: analysisState.siblingPoscarOption,
      isLoadingReference: analysisState.isLoadingReference,
      referenceLoadError: analysisState.referenceLoadError,
      sharedAnalysisSettings: analysisState.sharedSettings,
      activeTabAnalysisSettings: analysisState.activeTabSettings,
      onSelectReferenceValue: analysisState.setReferenceSelectValue,
      onSetFormulaUnitsZ: analysisState.setFormulaUnitsZ,
      onSetCutoffMode: analysisState.setCutoffMode,
      onSetPairCutoffOverride: analysisState.setPairCutoffOverride,
      onClearPairCutoffOverrides: analysisState.clearPairCutoffOverrides,
      onSetCovalentScale: analysisState.setCovalentScale,
      onSetSiteAssignment: analysisState.setSiteAssignment,
      onClearSiteAssignments: analysisState.clearSiteAssignments,
      onSetShannonPresetOverride: analysisState.setShannonPresetOverride,
      onSetShannonRadiusOverride: analysisState.setShannonRadiusOverride,
      onClearShannonOverrides: analysisState.clearShannonOverrides,
      onSelectAnalysisAtoms,
      onAnalysisTabActiveChange,
      onOpenBatchAnalysis: onOpenBatchAnalysisFromAnalysis,
    }),
    [
      analysisState.report,
      analysisTabs,
      analysisState.referenceSelectValue,
      analysisState.isSelfReference,
      analysisState.selfReferenceKind,
      analysisState.projectReferenceOption,
      analysisState.siblingPoscarOption,
      analysisState.isLoadingReference,
      analysisState.referenceLoadError,
      analysisState.sharedSettings,
      analysisState.activeTabSettings,
      analysisState.setReferenceSelectValue,
      analysisState.setFormulaUnitsZ,
      analysisState.setCutoffMode,
      analysisState.setPairCutoffOverride,
      analysisState.clearPairCutoffOverrides,
      analysisState.setCovalentScale,
      analysisState.setSiteAssignment,
      analysisState.clearSiteAssignments,
      analysisState.setShannonPresetOverride,
      analysisState.setShannonRadiusOverride,
      analysisState.clearShannonOverrides,
      onSelectAnalysisAtoms,
      onAnalysisTabActiveChange,
      onOpenBatchAnalysisFromAnalysis,
    ],
  );

  return {
    projectTreeLayoutSlice,
    projectTreeDataSlice,
    projectTreeElectronicSlice,
    projectTreeLiveSyncSlice,
    inspectorLayoutSlice,
    inspectorInspectSlice,
    inspectorDisplaySlice,
    inspectorSymmetrySlice,
    inspectorAnalysisSlice,
  };
}
