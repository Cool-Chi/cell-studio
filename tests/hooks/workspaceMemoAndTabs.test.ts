import { Profiler, memo, useCallback, useMemo, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { substituteAtoms } from '../../src/core';
import { createEditorState } from '../../src/editor';
import {
  MAX_ELECTRONIC_TABS,
  MAX_WORKSPACE_TABS,
  confirmDiscardAndApplyPwaUpdate,
  createAppVersionController,
  createDefaultWorkspaceTab,
  requestApplyPwaUpdate,
  resolveDeviceProfile,
  useAppVersionCheck,
  useEditorSession,
  useElectronicWorkspace,
  useProjectWorkspace,
  useStructureAnalysis,
  useSymmetryState,
  useViewportSettings,
  useWorkspaceTabs,
  type AppVersionEnvironment,
  type ElectronicFolderInput,
  type ParseErrorState,
  type UseAppVersionCheckResult,
  type UseEditorSessionReturn,
  type UseElectronicWorkspaceReturn,
  type UseProjectWorkspaceReturn,
  type UseStructureAnalysisReturn,
  type UseSymmetryStateReturn,
  type UseViewportSettingsReturn,
  type UseWorkspaceTabsReturn,
} from '../../src/hooks';
import {
  useProjectElectronicBridge,
  type WorkspaceMainView,
} from '../../src/hooks/useProjectElectronicBridge';
import {
  useWorkspaceModalControls,
  type WorkspaceModalControls,
} from '../../src/hooks/useWorkspaceModalControls';
import {
  createWebPlatformBridge,
  setPlatformBridgeForTesting,
} from '../../src/platform';
import {
  createMemoryProjectStorage,
  type FileSystemDirectoryHandleLike,
} from '../../src/project';
import { loadSampleStructure } from '../../src/viewer';
import {
  useWorkspacePanelSlices,
  type WorkspacePanelBridgeHandlers,
  type WorkspacePanelChromeInput,
} from '../../src/components/useWorkspacePanelSlices';
import type { InspectorDisplaySlice, InspectorSymmetrySlice } from '../../src/components/InspectorPanel';
import type { ProjectTreeDataSlice } from '../../src/components/ProjectTreeSidebar';
import {
  WorkspaceBannerStack,
  type WorkspaceBannerStackProps,
} from '../../src/components/WorkspaceBannerStack';
import {
  WorkspaceModalsHost,
  type WorkspaceModalsHostProps,
} from '../../src/components/WorkspaceModalsHost';
import { WorkspaceTabBar } from '../../src/components/WorkspaceTabBar';
import { flushMicrotasks } from '../helpers/deferred';
import {
  React,
  act,
  createTestEvent,
  installTestDomGlobals,
  renderHook,
  renderReactTree,
  uninstallTestDomGlobals,
  type FakeWindow,
} from '../helpers/reactHookHarness';

const NOOP = (): void => {};

describe('hooks/workspaceMemoAndTabs (A3-03 memo stability, DW-06 dirty ref sync, A4-04 12-tab & dirty update guard)', () => {
  let fakeWindow: FakeWindow;

  beforeEach(() => {
    fakeWindow = installTestDomGlobals().window;
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('keeps all 7 core Hook return references stable with 0 redundant React.memo child re-renders on unrelated updates (A3-03)', async () => {
    const projectBackend = createMemoryProjectStorage();
    const electronicBackend = createMemoryProjectStorage();
    const initialTab = createDefaultWorkspaceTab();

    const renderCounts = {
      editor: 0,
      viewport: 0,
      symmetry: 0,
      analysis: 0,
      tabs: 0,
      project: 0,
      electronic: 0,
      inspectorDisplaySlice: 0,
      inspectorSymmetrySlice: 0,
      projectTreeDataSlice: 0,
    };

    const EditorMemoChild = memo(function EditorMemoChild(_props: { readonly value: UseEditorSessionReturn }) {
      renderCounts.editor += 1;
      return null;
    });
    const ViewportMemoChild = memo(function ViewportMemoChild(_props: { readonly value: UseViewportSettingsReturn }) {
      renderCounts.viewport += 1;
      return null;
    });
    const SymmetryMemoChild = memo(function SymmetryMemoChild(_props: { readonly value: UseSymmetryStateReturn }) {
      renderCounts.symmetry += 1;
      return null;
    });
    const AnalysisMemoChild = memo(function AnalysisMemoChild(_props: { readonly value: UseStructureAnalysisReturn }) {
      renderCounts.analysis += 1;
      return null;
    });
    const TabsMemoChild = memo(function TabsMemoChild(_props: { readonly value: UseWorkspaceTabsReturn }) {
      renderCounts.tabs += 1;
      return null;
    });
    const ProjectMemoChild = memo(function ProjectMemoChild(_props: { readonly value: UseProjectWorkspaceReturn }) {
      renderCounts.project += 1;
      return null;
    });
    const ElectronicMemoChild = memo(function ElectronicMemoChild(_props: { readonly value: UseElectronicWorkspaceReturn }) {
      renderCounts.electronic += 1;
      return null;
    });
    const InspectorDisplayMemoChild = memo(function InspectorDisplayMemoChild(_props: {
      readonly slice: InspectorDisplaySlice;
    }) {
      renderCounts.inspectorDisplaySlice += 1;
      return null;
    });
    const InspectorSymmetryMemoChild = memo(function InspectorSymmetryMemoChild(_props: {
      readonly slice: InspectorSymmetrySlice;
    }) {
      renderCounts.inspectorSymmetrySlice += 1;
      return null;
    });
    const ProjectTreeDataMemoChild = memo(function ProjectTreeDataMemoChild(_props: {
      readonly slice: ProjectTreeDataSlice;
    }) {
      renderCounts.projectTreeDataSlice += 1;
      return null;
    });

    let triggerUnrelatedUpdate!: () => void;
    let latestSnapshot!: {
      editorSession: UseEditorSessionReturn;
      viewportState: UseViewportSettingsReturn;
      symmetryState: UseSymmetryStateReturn;
      analysisState: UseStructureAnalysisReturn;
      workspaceTabs: UseWorkspaceTabsReturn;
      projectWorkspace: UseProjectWorkspaceReturn;
      electronicWorkspace: UseElectronicWorkspaceReturn;
    };

    const getTabLimitNotice = (max: number): string => `Limit ${max}`;
    const staticDeviceProfile = resolveDeviceProfile({
      viewportWidth: 1440,
      viewportHeight: 900,
      screenShortEdge: 900,
      maxTouchPoints: 0,
      anyCoarsePointer: false,
      anyFinePointer: true,
      primaryCoarsePointer: false,
      primaryHover: true,
      anyHover: true,
      lastPointerType: 'mouse',
    });

    const staticBridge: WorkspacePanelBridgeHandlers = {
      handleOpenStructureNodeById: async () => {},
      handleSelectElectronicGroupById: NOOP,
      handleImportProjectZip: async () => false,
      handleImportProjectFolder: async () => false,
      handleSwitchProject: async () => false,
      handleClearProjectCache: async () => false,
      handleRemoveProject: async () => false,
      handleClearProject: NOOP,
      handleSyncNow: async () => {},
      handleReconnectHandle: async () => false,
      handlePickProjectDirectoryHandle: async () => false,
      handlePickProjectZipHandle: async () => false,
    };

    function SevenHooksHarness() {
      const [, setUnrelatedTick] = useState(0);
      const [, setParseError] = useState<ParseErrorState | null>(null);
      const [, setOperationError] = useState<string | null>(null);
      const [, setInfoNotice] = useState<string | null>(null);
      const viewportRef = useRef(null);
      const mobileSheetAnimateToRef = useRef(null);

      triggerUnrelatedUpdate = () => setUnrelatedTick((n) => n + 1);

      const editorSession = useEditorSession({
        initialEditor: initialTab.editor,
        disableBeforeUnload: true,
        onClearTransientViewport: NOOP,
        onNewStructureViewportReset: NOOP,
        onProjectArchiveViewportRestore: NOOP,
        onLargeEditViewportGuard: NOOP,
        onResetSymmetryForLoad: NOOP,
        onCloseImportModal: NOOP,
        onOpenAddAtomWithFrac: NOOP,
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

      const symmetryState = useSymmetryState({
        structure: editorSession.structure,
        editorRef: editorSession.editorRef,
        setEditor: editorSession.setEditor,
        runEdit: editorSession.runEdit,
        onClearLastPickedAtom: NOOP,
        onStandardizeCameraReset: NOOP,
        onOperationError: setOperationError,
      });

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
        activeAxisPreset: viewportState.activeAxisPreset,
        symprec: symmetryState.symprec,
        symmetryAnalysis: symmetryState.symmetryAnalysis,
        hydrateEditorSession: editorSession.hydrateEditorSession,
        hydrateViewportSession: viewportState.hydrateViewportSession,
        hydrateSymmetryState: symmetryState.hydrateSymmetryState,
        parseTextToAction: editorSession.parseTextToAction,
        requestLoadAction: editorSession.requestLoadAction,
        onCloseImportModal: NOOP,
        onInfoNotice: setInfoNotice,
        getTabLimitNotice,
      });

      const analysisState = useStructureAnalysis({
        activeTabId: workspaceTabs.activeTabId,
        analysisTabs: workspaceTabs.analysisTabs,
        structure: editorSession.structure,
        sourceLabel: editorSession.sourceLabel,
        formula: editorSession.formula,
        isAnalysisTabActive: false,
      });

      const projectStorageOpts = useMemo(() => ({ backend: projectBackend }), []);
      const projectWorkspace = useProjectWorkspace({
        storageOptions: projectStorageOpts,
      });

      const electronicCacheOpts = useMemo(() => ({ backend: electronicBackend }), []);
      const electronicWorkspace = useElectronicWorkspace({
        projectIndex: projectWorkspace.projectIndex,
        readNodeFileText: projectWorkspace.readNodeFileText,
        readProjectFileTailText: projectWorkspace.readProjectFileTailText,
        openProjectFileStream: projectWorkspace.openProjectFileStream,
        resolveEffectiveElementColor: viewportState.resolveEffectiveElementColor,
        electronicCacheOptions: electronicCacheOpts,
        electronicCacheGuard: projectWorkspace.electronicCacheGuard,
        plotPrefsStorage: null,
      });

      const chromeInput = useMemo<WorkspacePanelChromeInput>(
        () => ({
          projectTreeOpen: true,
          inspectorOpen: true,
          mobileSheetSnap: 'collapsed',
          setMobileSheetSnap: NOOP,
          handleCloseProjectTreeOverlay: NOOP,
          handleCloseInspectorOverlay: NOOP,
          handleMobileSheetVisualHeightChange: NOOP,
          mobileSheetAnimateToRef,
        }),
        [],
      );

      const handleUpdateSettingsStable = useCallback(
        (patch: Parameters<UseViewportSettingsReturn['handleUpdateSettings']>[0]) => {
          viewportState.handleUpdateSettings(patch);
        },
        [viewportState.handleUpdateSettings],
      );

      const slices = useWorkspacePanelSlices({
        deviceProfile: staticDeviceProfile,
        chrome: chromeInput,
        mainView: '3d',
        activeTreeNodeId: null,
        activeTreeFilePath: null,
        editorSession,
        viewportState,
        symmetryState,
        analysisState,
        analysisTabs: workspaceTabs.analysisTabs,
        projectWorkspace,
        electronicWorkspace,
        bridge: staticBridge,
        onUpdateSettingsWithThemeSync: handleUpdateSettingsStable,
        onClearMeasurement: NOOP,
        onClearInspectorSelection: NOOP,
        onSelectAnalysisAtoms: NOOP,
        onAnalysisTabActiveChange: NOOP,
        onOpenBatchAnalysisFromSidebar: NOOP,
        onOpenBatchAnalysisFromAnalysis: NOOP,
        onOpenFileViewer: NOOP,
        onBinaryFileNotice: NOOP,
      });

      latestSnapshot = {
        editorSession,
        viewportState,
        symmetryState,
        analysisState,
        workspaceTabs,
        projectWorkspace,
        electronicWorkspace,
      };

      return React.createElement(
        React.Fragment,
        null,
        React.createElement(EditorMemoChild, { value: editorSession }),
        React.createElement(ViewportMemoChild, { value: viewportState }),
        React.createElement(SymmetryMemoChild, { value: symmetryState }),
        React.createElement(AnalysisMemoChild, { value: analysisState }),
        React.createElement(TabsMemoChild, { value: workspaceTabs }),
        React.createElement(ProjectMemoChild, { value: projectWorkspace }),
        React.createElement(ElectronicMemoChild, { value: electronicWorkspace }),
        React.createElement(InspectorDisplayMemoChild, { slice: slices.inspectorDisplaySlice }),
        React.createElement(InspectorSymmetryMemoChild, { slice: slices.inspectorSymmetrySlice }),
        React.createElement(ProjectTreeDataMemoChild, { slice: slices.projectTreeDataSlice }),
      );
    }

    const tree = await renderReactTree(React.createElement(SevenHooksHarness));

    // Allow initial cold-start project hydration to settle cleanly
    await act(async () => {
      await flushMicrotasks(12);
    });

    const baseline = { ...latestSnapshot };
    const countsBefore = { ...renderCounts };

    // Trigger 3 consecutive unrelated parent state updates
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        triggerUnrelatedUpdate();
      });
    }

    // All 7 core Hook return objects must maintain strict referential identity
    expect(Object.is(baseline.editorSession, latestSnapshot.editorSession)).toBe(true);
    expect(Object.is(baseline.viewportState, latestSnapshot.viewportState)).toBe(true);
    expect(Object.is(baseline.symmetryState, latestSnapshot.symmetryState)).toBe(true);
    expect(Object.is(baseline.analysisState, latestSnapshot.analysisState)).toBe(true);
    expect(Object.is(baseline.workspaceTabs, latestSnapshot.workspaceTabs)).toBe(true);
    expect(Object.is(baseline.projectWorkspace, latestSnapshot.projectWorkspace)).toBe(true);
    expect(Object.is(baseline.electronicWorkspace, latestSnapshot.electronicWorkspace)).toBe(true);

    // 0 redundant React.memo child re-renders across all 7 Hook probes and slice probes
    expect(renderCounts).toEqual(countsBefore);

    // Scoped state update in projectWorkspace must NOT re-render unrelated Inspector slices or other Hooks
    await act(async () => {
      latestSnapshot.projectWorkspace.toggleNodeSelected('calc/relax');
    });
    expect(renderCounts.project).toBe(countsBefore.project + 1);
    expect(renderCounts.projectTreeDataSlice).toBe(countsBefore.projectTreeDataSlice + 1);
    expect(renderCounts.editor).toBe(countsBefore.editor);
    expect(renderCounts.viewport).toBe(countsBefore.viewport);
    expect(renderCounts.symmetry).toBe(countsBefore.symmetry);
    expect(renderCounts.analysis).toBe(countsBefore.analysis);
    expect(renderCounts.tabs).toBe(countsBefore.tabs);
    expect(renderCounts.electronic).toBe(countsBefore.electronic);
    expect(renderCounts.inspectorDisplaySlice).toBe(countsBefore.inspectorDisplaySlice);
    expect(renderCounts.inspectorSymmetrySlice).toBe(countsBefore.inspectorSymmetrySlice);

    await tree.unmount();
  });

  it('keeps auxiliary Hooks stable and prevents redundant WorkspaceBannerStack / WorkspaceModalsHost re-renders via React.Profiler (A3-03 v1.0.1)', async () => {
    const projectBackend = createMemoryProjectStorage();
    const electronicBackend = createMemoryProjectStorage();
    const initialTab = createDefaultWorkspaceTab();

    // Assert real production components are wrapped in React.memo
    const BannerStackMemo = WorkspaceBannerStack as unknown as {
      readonly $$typeof?: symbol;
      readonly type: React.ComponentType<WorkspaceBannerStackProps>;
      readonly compare:
        | ((prev: WorkspaceBannerStackProps, next: WorkspaceBannerStackProps) => boolean)
        | null;
    };
    const ModalsHostMemo = WorkspaceModalsHost as unknown as {
      readonly $$typeof?: symbol;
      readonly type: React.ComponentType<WorkspaceModalsHostProps>;
      readonly compare:
        | ((prev: WorkspaceModalsHostProps, next: WorkspaceModalsHostProps) => boolean)
        | null;
    };
    expect(BannerStackMemo.$$typeof).toBe(Symbol.for('react.memo'));
    expect(ModalsHostMemo.$$typeof).toBe(Symbol.for('react.memo'));

    const profilerCommits = {
      bannerStack: 0,
      modalsHost: 0,
    };

    // Place React.Profiler inside each component's exact React.memo boundary so onRender
    // fires strictly when the real component body actually executes instead of bailing out
    const ProfiledWorkspaceBannerStack = memo(function ProfiledWorkspaceBannerStack(
      props: WorkspaceBannerStackProps,
    ) {
      return React.createElement(
        Profiler,
        {
          id: 'WorkspaceBannerStack',
          onRender: () => {
            profilerCommits.bannerStack += 1;
          },
        },
        React.createElement(BannerStackMemo.type, props),
      );
    }, BannerStackMemo.compare ?? undefined);

    const ProfiledWorkspaceModalsHost = memo(function ProfiledWorkspaceModalsHost(
      props: WorkspaceModalsHostProps,
    ) {
      return React.createElement(
        Profiler,
        {
          id: 'WorkspaceModalsHost',
          onRender: () => {
            profilerCommits.modalsHost += 1;
          },
        },
        React.createElement(ModalsHostMemo.type, props),
      );
    }, ModalsHostMemo.compare ?? undefined);

    let triggerUnrelatedUpdate!: () => void;
    let triggerZenModeToggle!: () => void;
    let triggerModalTargetUpdate!: () => void;
    let triggerOpenUnfoldingKpoints!: () => void;
    let triggerCloseUnfoldingKpoints!: () => void;

    let latestRefs!: {
      appVersion: UseAppVersionCheckResult;
      modals: WorkspaceModalControls;
      bridge: ReturnType<typeof useProjectElectronicBridge>;
      handleRequestApplyUpdate: () => void;
      handleConfirmDiscardAndUpdate: () => void;
      openUnfoldingKpointsModal: WorkspaceModalControls['openUnfoldingKpointsModal'];
    };

    const getTabLimitNotice = (max: number): string => `Limit ${max}`;
    const handleCaptureSnapshot = async (): Promise<Blob> => new Blob();

    function BannerAndModalsMemoHarness() {
      const [, setUnrelatedTick] = useState(0);
      const [mainView, setMainView] = useState<WorkspaceMainView>('3d');
      const [zenMode, setZenMode] = useState(false);
      const [parseError, setParseError] = useState<ParseErrorState | null>(null);
      const [operationError, setOperationError] = useState<string | null>(null);
      const [infoNotice, setInfoNotice] = useState<string | null>(null);
      const viewportRef = useRef(null);

      triggerUnrelatedUpdate = () => setUnrelatedTick((n) => n + 1);
      triggerZenModeToggle = () => setZenMode((prev) => !prev);

      const appVersion = useAppVersionCheck();
      const modals = useWorkspaceModalControls();
      triggerModalTargetUpdate = () => modals.setImportTarget('new-tab');
      triggerOpenUnfoldingKpoints = () =>
        modals.openUnfoldingKpointsModal([
          [2, 0, 0],
          [0, 2, 0],
          [0, 0, 1],
        ]);
      triggerCloseUnfoldingKpoints = () => modals.closeUnfoldingKpointsModal();

      const editorSession = useEditorSession({
        initialEditor: initialTab.editor,
        disableBeforeUnload: true,
        onClearTransientViewport: NOOP,
        onNewStructureViewportReset: NOOP,
        onProjectArchiveViewportRestore: NOOP,
        onLargeEditViewportGuard: NOOP,
        onResetSymmetryForLoad: NOOP,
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

      const symmetryState = useSymmetryState({
        structure: editorSession.structure,
        editorRef: editorSession.editorRef,
        setEditor: editorSession.setEditor,
        runEdit: editorSession.runEdit,
        onClearLastPickedAtom: NOOP,
        onStandardizeCameraReset: NOOP,
        onOperationError: setOperationError,
      });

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
      });

      const analysisState = useStructureAnalysis({
        activeTabId: workspaceTabs.activeTabId,
        analysisTabs: workspaceTabs.analysisTabs,
        structure: editorSession.structure,
        sourceLabel: editorSession.sourceLabel,
        formula: editorSession.formula,
        isAnalysisTabActive: false,
      });

      const projectStorageOpts = useMemo(() => ({ backend: projectBackend }), []);
      const projectWorkspace = useProjectWorkspace({
        storageOptions: projectStorageOpts,
      });

      const electronicCacheOpts = useMemo(() => ({ backend: electronicBackend }), []);
      const electronicWorkspace = useElectronicWorkspace({
        projectIndex: projectWorkspace.projectIndex,
        readNodeFileText: projectWorkspace.readNodeFileText,
        readProjectFileTailText: projectWorkspace.readProjectFileTailText,
        openProjectFileStream: projectWorkspace.openProjectFileStream,
        resolveEffectiveElementColor: viewportState.resolveEffectiveElementColor,
        electronicCacheOptions: electronicCacheOpts,
        electronicCacheGuard: projectWorkspace.electronicCacheGuard,
        plotPrefsStorage: null,
      });

      const activeWorkspaceTabItem =
        workspaceTabs.tabItems.find((tab) => tab.isActive) ?? null;
      const activeTreeNodeId =
        activeWorkspaceTabItem?.projectNodeId ?? projectWorkspace.activeNodeId;
      const activeTreeFilePath = activeWorkspaceTabItem?.projectFilePath ?? null;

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
        requestLoadAction: editorSession.requestLoadAction,
        dismissInfoWarnings: editorSession.dismissInfoWarnings,
        onCloseImportModal: modals.closeImport,
        revealProjectTreePanel: NOOP,
        closeProjectTreePanels: NOOP,
        onOperationError: setOperationError,
        onInfoNotice: setInfoNotice,
      });

      // Exact App.tsx destructured applyUpdate wiring
      const { applyUpdate } = appVersion;
      const { allowNextUnloadOnce } = workspaceTabs;

      const handleRequestApplyUpdate = useCallback(() => {
        if (workspaceTabs.anyTabDirty) {
          modals.openPendingUpdateConfirm();
          return;
        }
        void applyUpdate();
      }, [workspaceTabs.anyTabDirty, modals.openPendingUpdateConfirm, applyUpdate]);

      const handleConfirmDiscardAndUpdate = useCallback(() => {
        modals.closePendingUpdateConfirm();
        allowNextUnloadOnce();
        void applyUpdate();
      }, [modals.closePendingUpdateConfirm, allowNextUnloadOnce, applyUpdate]);

      const handleDismissParseError = useCallback(() => setParseError(null), []);
      const handleDismissOperationError = useCallback(() => setOperationError(null), []);
      const handleDismissInfoNotice = useCallback(() => setInfoNotice(null), []);
      const handleReloadStaleResourceClick = useCallback(() => {
        void bridge.handleReloadStaleResource();
      }, [bridge.handleReloadStaleResource]);

      latestRefs = {
        appVersion,
        modals,
        bridge,
        handleRequestApplyUpdate,
        handleConfirmDiscardAndUpdate,
        openUnfoldingKpointsModal: modals.openUnfoldingKpointsModal,
      };

      return React.createElement(
        React.Fragment,
        null,
        React.createElement(ProfiledWorkspaceBannerStack, {
          mainView,
          zenMode,
          isCompactAxisBar: false,
          headerTier: 'wide',
          appUpdateStatus: appVersion.status,
          pwaBannerVisible: appVersion.bannerVisible,
          isApplyingUpdate: appVersion.isApplyingUpdate,
          onRequestApplyUpdate: handleRequestApplyUpdate,
          onDismissPwaBanner: appVersion.dismissBanner,
          staleActiveResource: projectWorkspace.staleActiveResource,
          onReloadStaleResource: handleReloadStaleResourceClick,
          onDismissStaleActiveResource: projectWorkspace.dismissStaleActiveResource,
          combinedWarnings: editorSession.combinedWarnings,
          structureKey: editorSession.structureKey,
          loadNoticeKey: editorSession.loadNoticeKey,
          infoWarningsEligible: editorSession.infoWarningsEligible,
          onDismissInfoWarnings: editorSession.dismissInfoWarnings,
          parseError,
          onDismissParseError: handleDismissParseError,
          operationError,
          onDismissOperationError: handleDismissOperationError,
          infoNotice,
          infoNoticeKey: 0,
          onDismissInfoNotice: handleDismissInfoNotice,
          onExitZenMode: NOOP,
        }),
        React.createElement(ProfiledWorkspaceModalsHost, {
          modals,
          onConfirmDiscardAndUpdate: handleConfirmDiscardAndUpdate,
          onRequestApplyUpdate: handleRequestApplyUpdate,
          parseError,
          activeTreeNodeId,
          viewportRef,
          onCaptureSnapshot: handleCaptureSnapshot,
          editorSession,
          viewportState,
          symmetryState,
          analysisState,
          workspaceTabs,
          projectWorkspace,
          electronicWorkspace,
          appVersion,
          projectHandlers: bridge,
        }),
      );
    }

    const tree = await renderReactTree(React.createElement(BannerAndModalsMemoHarness));

    // Allow initial cold-start project hydration to settle cleanly
    await act(async () => {
      await flushMicrotasks(12);
    });

    const baselineRefs = { ...latestRefs };
    const commitsBefore = { ...profilerCommits };
    expect(commitsBefore.bannerStack).toBeGreaterThanOrEqual(1);
    expect(commitsBefore.modalsHost).toBeGreaterThanOrEqual(1);

    // Positive control: 3 consecutive unrelated parent renders MUST produce 0 redundant commits
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        triggerUnrelatedUpdate();
      });
    }

    expect(Object.is(baselineRefs.appVersion, latestRefs.appVersion)).toBe(true);
    expect(Object.is(baselineRefs.modals, latestRefs.modals)).toBe(true);
    expect(Object.is(baselineRefs.bridge, latestRefs.bridge)).toBe(true);
    expect(
      Object.is(baselineRefs.handleRequestApplyUpdate, latestRefs.handleRequestApplyUpdate),
    ).toBe(true);
    expect(
      Object.is(
        baselineRefs.handleConfirmDiscardAndUpdate,
        latestRefs.handleConfirmDiscardAndUpdate,
      ),
    ).toBe(true);
    expect(
      Object.is(baselineRefs.openUnfoldingKpointsModal, latestRefs.openUnfoldingKpointsModal),
    ).toBe(true);
    expect(profilerCommits).toEqual(commitsBefore);

    // Negative control 1: targeted WorkspaceBannerStack prop update increments ONLY bannerStack (+1)
    await act(async () => {
      triggerZenModeToggle();
    });
    expect(profilerCommits.bannerStack).toBe(commitsBefore.bannerStack + 1);
    expect(profilerCommits.modalsHost).toBe(commitsBefore.modalsHost);

    // Negative control 2: targeted WorkspaceModalsHost modal control update increments ONLY modalsHost (+1)
    await act(async () => {
      triggerModalTargetUpdate();
    });
    expect(profilerCommits.bannerStack).toBe(commitsBefore.bannerStack + 1);
    expect(profilerCommits.modalsHost).toBe(commitsBefore.modalsHost + 1);

    // Negative control 3: opening & closing UnfoldingKpointsModal increments ONLY modalsHost while keeping callback identity & bannerStack untouched
    const modalsBeforeOpen = profilerCommits.modalsHost;
    await act(async () => {
      triggerOpenUnfoldingKpoints();
    });
    expect(latestRefs.modals.unfoldingKpointsModalOpen).toBe(true);
    expect(latestRefs.modals.unfoldingKpointsInitialMatrix).toEqual([
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 1],
    ]);
    expect(profilerCommits.bannerStack).toBe(commitsBefore.bannerStack + 1);
    expect(profilerCommits.modalsHost).toBeGreaterThanOrEqual(modalsBeforeOpen + 1);
    expect(
      Object.is(baselineRefs.openUnfoldingKpointsModal, latestRefs.openUnfoldingKpointsModal),
    ).toBe(true);

    // Unrelated parent updates while modal state stays unchanged produce 0 redundant commits
    const modalsAfterOpen = profilerCommits.modalsHost;
    await act(async () => {
      triggerUnrelatedUpdate();
    });
    expect(profilerCommits.bannerStack).toBe(commitsBefore.bannerStack + 1);
    expect(profilerCommits.modalsHost).toBe(modalsAfterOpen);

    await act(async () => {
      triggerCloseUnfoldingKpoints();
    });
    expect(latestRefs.modals.unfoldingKpointsModalOpen).toBe(false);
    expect(latestRefs.modals.unfoldingKpointsInitialMatrix).toBeNull();
    expect(profilerCommits.bannerStack).toBe(commitsBefore.bannerStack + 1);

    await tree.unmount();
  });

  it('synchronously clears editorRef.current.isDirty inside handleExportSuccess before React commits (DW-06)', async () => {
    const initialEditor = createEditorState(loadSampleStructure('cspbbr3'));

    const mounted = await renderHook(() => {
      const [, setParseError] = useState<ParseErrorState | null>(null);
      const [, setOperationError] = useState<string | null>(null);
      const [, setInfoNotice] = useState<string | null>(null);
      return useEditorSession({
        initialEditor,
        disableBeforeUnload: true,
        onClearTransientViewport: NOOP,
        onNewStructureViewportReset: NOOP,
        onProjectArchiveViewportRestore: NOOP,
        onLargeEditViewportGuard: NOOP,
        onResetSymmetryForLoad: NOOP,
        onCloseImportModal: NOOP,
        onOpenAddAtomWithFrac: NOOP,
        onParseError: setParseError,
        onOperationError: setOperationError,
        onInfoNotice: setInfoNotice,
      });
    });

    expect(mounted.result.current.editor.isDirty).toBe(false);
    expect(mounted.result.current.editorRef.current.isDirty).toBe(false);

    // Perform a real atomic substitution so both state and ref become dirty
    await act(async () => {
      const edited = mounted.result.current.runEdit('Substitute Pb -> Sn', (s) =>
        substituteAtoms(s, [1], 'Sn'),
      );
      expect(edited).toBe(true);
    });

    expect(mounted.result.current.editor.isDirty).toBe(true);
    expect(mounted.result.current.editorRef.current.isDirty).toBe(true);

    // DW-06: Call handleExportSuccess() and check editorRef.current.isDirty SYNCHRONOUSLY
    // before React flushes setState/commit
    let syncDirtyImmediatelyAfterCall = true;
    await act(async () => {
      mounted.result.current.handleExportSuccess();
      syncDirtyImmediatelyAfterCall = mounted.result.current.editorRef.current.isDirty;
    });

    expect(syncDirtyImmediatelyAfterCall).toBe(false);
    expect(mounted.result.current.editorRef.current.isDirty).toBe(false);
    expect(mounted.result.current.editor.isDirty).toBe(false);

    await mounted.unmount();
  });

  it('enforces 16-tab maximum and intercepts PWA update while any tab is dirty until confirmed (A4-04)', async () => {
    expect(MAX_WORKSPACE_TABS).toBe(16);
    const initialTab = createDefaultWorkspaceTab();
    const notices: string[] = [];

    let swUpdateApplyCalls = 0;
    let reloadCalls = 0;
    const swEnv: Partial<AppVersionEnvironment> = {
      version: '0.13.3',
      isServiceWorkerSupported: () => true,
      hasActiveController: () => true,
      isOnline: () => true,
      getRegistration: async () => ({
        waiting: { postMessage: () => {} },
        update: async () => {},
      }),
      reloadPage: () => {
        reloadCalls += 1;
      },
      waitForControllerChange: async () => {},
      applyUpdateResetTimeoutMs: 5000,
    };
    const versionController = createAppVersionController(swEnv);
    versionController.init((opts) => {
      opts?.onNeedRefresh?.();
      return async () => {
        swUpdateApplyCalls += 1;
      };
    });

    const mounted = await renderHook(() => {
      const [, setParseError] = useState<ParseErrorState | null>(null);
      const [, setOperationError] = useState<string | null>(null);
      const [, setInfoNoticeState] = useState<string | null>(null);
      const viewportRef = useRef(null);

      const onInfoNotice = useCallback((next: React.SetStateAction<string | null>) => {
        setInfoNoticeState((prev) => {
          const resolved = typeof next === 'function' ? next(prev) : next;
          if (resolved !== null) notices.push(resolved);
          return resolved;
        });
      }, []);

      const editorSession = useEditorSession({
        initialEditor: initialTab.editor,
        disableBeforeUnload: true,
        onClearTransientViewport: NOOP,
        onNewStructureViewportReset: NOOP,
        onProjectArchiveViewportRestore: NOOP,
        onLargeEditViewportGuard: NOOP,
        onResetSymmetryForLoad: NOOP,
        onCloseImportModal: NOOP,
        onOpenAddAtomWithFrac: NOOP,
        onParseError: setParseError,
        onOperationError: setOperationError,
        onInfoNotice,
      });

      const viewportState = useViewportSettings({
        editor: editorSession.editor,
        setEditor: editorSession.setEditor,
        viewportRef,
        onInfoNotice,
      });

      const symmetryState = useSymmetryState({
        structure: editorSession.structure,
        editorRef: editorSession.editorRef,
        setEditor: editorSession.setEditor,
        runEdit: editorSession.runEdit,
        onClearLastPickedAtom: NOOP,
        onStandardizeCameraReset: NOOP,
        onOperationError: setOperationError,
      });

      const modals = useWorkspaceModalControls();

      const getTabLimitNotice = useCallback((max: number) => `MAX_TABS_${max}`, []);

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
        activeAxisPreset: viewportState.activeAxisPreset,
        symprec: symmetryState.symprec,
        symmetryAnalysis: symmetryState.symmetryAnalysis,
        hydrateEditorSession: editorSession.hydrateEditorSession,
        hydrateViewportSession: viewportState.hydrateViewportSession,
        hydrateSymmetryState: symmetryState.hydrateSymmetryState,
        parseTextToAction: editorSession.parseTextToAction,
        requestLoadAction: editorSession.requestLoadAction,
        onCloseImportModal: modals.closeImport,
        onInfoNotice,
        getTabLimitNotice,
      });

      // Shared production dirty-tab update interception wiring used by App.tsx
      const handleRequestApplyUpdate = useCallback(() => {
        requestApplyPwaUpdate({
          anyTabDirty: workspaceTabs.anyTabDirty,
          openPendingUpdateConfirm: modals.openPendingUpdateConfirm,
          applyUpdate: versionController.applyUpdate,
        });
      }, [workspaceTabs.anyTabDirty, modals.openPendingUpdateConfirm]);

      const handleConfirmDiscardAndUpdate = useCallback(() => {
        confirmDiscardAndApplyPwaUpdate({
          closePendingUpdateConfirm: modals.closePendingUpdateConfirm,
          allowNextUnloadOnce: workspaceTabs.allowNextUnloadOnce,
          applyUpdate: versionController.applyUpdate,
        });
      }, [modals.closePendingUpdateConfirm, workspaceTabs.allowNextUnloadOnce]);

      return {
        editorSession,
        workspaceTabs,
        modals,
        handleRequestApplyUpdate,
        handleConfirmDiscardAndUpdate,
      };
    });

    // 1. Open tabs up to MAX_WORKSPACE_TABS (16)
    for (let i = 2; i <= MAX_WORKSPACE_TABS; i += 1) {
      await act(async () => {
        mounted.result.current.workspaceTabs.handleDuplicateActiveTab();
      });
    }
    expect(mounted.result.current.workspaceTabs.tabCount).toBe(16);
    expect(mounted.result.current.workspaceTabs.canAddTab).toBe(false);

    // Attempting to open a 17th tab via duplicate or project pinned tab MUST be blocked
    await act(async () => {
      mounted.result.current.workspaceTabs.handleDuplicateActiveTab();
    });
    expect(mounted.result.current.workspaceTabs.tabCount).toBe(16);
    expect(notices).toContain('MAX_TABS_16');

    let openedOverflow = true;
    await act(async () => {
      openedOverflow = mounted.result.current.workspaceTabs.handleOpenProjectPinnedTab({
        structure: loadSampleStructure('mg-hcp'),
        sourceLabel: 'overflow/POSCAR',
        projectNodeId: 'node-overflow',
        projectFilePath: 'overflow/POSCAR',
      });
    });
    expect(openedOverflow).toBe(false);
    expect(mounted.result.current.workspaceTabs.tabCount).toBe(16);

    // 2. Clean tabs allow direct update without confirmation modal
    vi.useFakeTimers();
    try {
      expect(mounted.result.current.workspaceTabs.anyTabDirty).toBe(false);
      await act(async () => {
        mounted.result.current.handleRequestApplyUpdate();
        await flushMicrotasks(8);
      });
      expect(mounted.result.current.modals.pendingUpdateConfirm).toBe(false);
      expect(swUpdateApplyCalls).toBe(1);
      expect(versionController.getSnapshot().isApplyingUpdate).toBe(true);

      // Advance deterministic timer past 5000ms reset guard so a subsequent update attempt is permitted
      await act(async () => {
        vi.advanceTimersByTime(5000);
        await flushMicrotasks(4);
      });
      expect(versionController.getSnapshot().isApplyingUpdate).toBe(false);
    } finally {
      vi.useRealTimers();
    }

    // 3. Dirty a tab, switch away to a clean tab -> anyTabDirty stays true (background dirty tab)
    const tabIds = mounted.result.current.workspaceTabs.tabItems.map((t) => t.id);
    await act(async () => {
      mounted.result.current.editorSession.runEdit('Sub Pb -> Sn', (s) =>
        substituteAtoms(s, [1], 'Sn'),
      );
    });
    await act(async () => {
      mounted.result.current.workspaceTabs.handleSwitchTab(tabIds[0]!);
    });

    expect(mounted.result.current.editorSession.editor.isDirty).toBe(false);
    expect(mounted.result.current.workspaceTabs.anyTabDirty).toBe(true);

    // Unload guard intercepts browser beforeunload when any tab is dirty
    const blockedUnloadEvent = createTestEvent('beforeunload');
    fakeWindow.dispatchEvent(blockedUnloadEvent);
    expect(blockedUnloadEvent.defaultPrevented).toBe(true);

    // Requesting PWA update while dirty opens in-app confirmation and does NOT apply update yet
    await act(async () => {
      mounted.result.current.handleRequestApplyUpdate();
      await flushMicrotasks(6);
    });
    expect(mounted.result.current.modals.pendingUpdateConfirm).toBe(true);
    expect(swUpdateApplyCalls).toBe(1);

    // Confirming discard closes modal, bypasses next beforeunload once, and executes applyUpdate()
    await act(async () => {
      mounted.result.current.handleConfirmDiscardAndUpdate();
      await flushMicrotasks(8);
    });
    expect(mounted.result.current.modals.pendingUpdateConfirm).toBe(false);
    expect(swUpdateApplyCalls).toBe(2);
    expect(reloadCalls).toBe(0);

    const allowedUnloadEvent = createTestEvent('beforeunload');
    fakeWindow.dispatchEvent(allowedUnloadEvent);
    expect(allowedUnloadEvent.defaultPrevented).toBe(false);

    // Bypass is strictly one-shot: a subsequent beforeunload while still dirty is blocked again
    const secondUnloadEvent = createTestEvent('beforeunload');
    fakeWindow.dispatchEvent(secondUnloadEvent);
    expect(secondUnloadEvent.defaultPrevented).toBe(true);

    versionController.dispose();
    await mounted.unmount();
  });

  it('renders unified WorkspaceTabBar in electronic mode with Q1 single + button, zero accept attribute, single-tab close button, and 0-tab empty hint', async () => {
    const sample3DTabs = [
      {
        id: 'tab-3d-1',
        formula: 'CsPbBr3',
        sourceLabel: 'CsPbBr3',
        isDirty: false,
        isActive: true,
      },
    ];

    // 1. 0 electronic tabs -> subtle empty hint + single trailing '+' button + zero accept attribute
    const emptyTree = await renderReactTree(
      React.createElement(WorkspaceTabBar, {
        viewMode: 'electronic',
        tabs: sample3DTabs,
        maxTabs: MAX_WORKSPACE_TABS,
        canAddTab: true,
        onSelectTab: NOOP,
        onCloseTab: NOOP,
        onNewTab: NOOP,
        onDuplicateTab: NOOP,
        electronicTabs: [],
        maxElectronicTabs: MAX_ELECTRONIC_TABS,
        canAddElectronicTab: true,
        onSelectElectronicTab: NOOP,
        onCloseElectronicTab: NOOP,
        onAddElectronicFiles: NOOP,
      }),
    );

    const navEmpty = emptyTree.container.querySelector('[data-testid="workspace-tab-bar"]');
    expect(navEmpty?.getAttribute('data-view-mode')).toBe('electronic');
    expect(
      emptyTree.container.querySelector('[data-testid="electronic-tab-empty-hint"]'),
    ).not.toBeNull();
    expect(
      emptyTree.container.querySelector('[data-testid="electronic-tab-add-button"]'),
    ).not.toBeNull();
    // Q1: Duplicate button is hidden in electronic mode (only 1 trailing action button)
    const buttonsInEmpty = emptyTree.container.querySelectorAll('button');
    expect(buttonsInEmpty).toHaveLength(1);
    const fileInput = emptyTree.container.querySelector(
      '[data-testid="electronic-tab-file-input"]',
    ) as HTMLInputElement | null;
    expect(fileInput).not.toBeNull();
    expect(fileInput?.type).toBe('file');
    expect(fileInput?.hasAttribute('accept')).toBe(false);
    expect(fileInput?.accept).toBeUndefined();
    await emptyTree.unmount();

    // 2. Single electronic tab still displays close 'X' button so user can cleanly close back to empty state
    const singleTree = await renderReactTree(
      React.createElement(WorkspaceTabBar, {
        viewMode: 'electronic',
        tabs: sample3DTabs,
        maxTabs: MAX_WORKSPACE_TABS,
        canAddTab: true,
        onSelectTab: NOOP,
        onCloseTab: NOOP,
        onNewTab: NOOP,
        onDuplicateTab: NOOP,
        electronicTabs: [
          {
            id: 'etab-1',
            sourceMode: 'project',
            projectId: 'proj-1',
            groupId: 'matA',
            title: 'matA',
            fullPath: 'series/matA',
            structureFormula: 'CsPbBr3',
            status: 'ready',
            isActive: true,
          },
        ],
        maxElectronicTabs: MAX_ELECTRONIC_TABS,
        canAddElectronicTab: true,
        onSelectElectronicTab: NOOP,
        onCloseElectronicTab: NOOP,
        onAddElectronicFiles: NOOP,
      }),
    );

    const tabEl = singleTree.container.querySelector('[data-testid="electronic-tab-etab-1"]');
    expect(tabEl).not.toBeNull();
    // Tab itself has 2 buttons: tab selector + close 'X' button
    expect(tabEl?.querySelectorAll('button')).toHaveLength(2);
    expect(
      singleTree.container.querySelector('[data-testid="electronic-tab-empty-hint"]'),
    ).toBeNull();
    await singleTree.unmount();
  });

  it('supports vertical-to-horizontal wheel scroll and middle-click close across 3D and electronic tabs, including sole 3D tab rebuild and dirty guard (Decision 1)', async () => {
    const getElementReactProps = (node: unknown): Record<string, unknown> | null => {
      const record = node as Record<string, unknown> | null;
      if (!record) return null;
      for (const key of Object.keys(record)) {
        if (key.startsWith('__reactProps$')) {
          return (record[key] as Record<string, unknown>) ?? null;
        }
      }
      return null;
    };

    const makeMiddleMouseEvent = (button = 1) => {
      let prevented = false;
      let stopped = false;
      return {
        button,
        get defaultPrevented() {
          return prevented;
        },
        get propagationStopped() {
          return stopped;
        },
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
      };
    };

    const makeWheelEvent = (deltaY: number, deltaX = 0, deltaMode = 0) => {
      let prevented = false;
      let stopped = false;
      return {
        type: 'wheel',
        deltaY,
        deltaX,
        deltaMode,
        get defaultPrevented() {
          return prevented;
        },
        get propagationStopped() {
          return stopped;
        },
        returnValue: undefined as unknown,
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
      };
    };

    // 1. Wheel horizontal scroll & middle-click close on 3D and electronic tabs
    const onCloseTab = vi.fn();
    const onCloseElectronicTab = vi.fn();

    const mounted3D = await renderReactTree(
      React.createElement(WorkspaceTabBar, {
        viewMode: '3d',
        tabs: [
          {
            id: 'tab-a',
            formula: 'CsPbBr3',
            sourceLabel: 'CsPbBr3',
            isDirty: false,
            isActive: true,
          },
          {
            id: 'tab-b',
            formula: 'Mg',
            sourceLabel: 'Mg',
            isDirty: false,
            isActive: false,
          },
        ],
        maxTabs: MAX_WORKSPACE_TABS,
        canAddTab: true,
        onSelectTab: NOOP,
        onCloseTab,
        onNewTab: NOOP,
        onDuplicateTab: NOOP,
      }),
    );

    const tablist3D = mounted3D.container.querySelector('[role="tablist"]');
    expect(tablist3D).not.toBeNull();
    Object.defineProperty(tablist3D, 'scrollWidth', { value: 640, configurable: true });
    Object.defineProperty(tablist3D, 'clientWidth', { value: 240, configurable: true });
    (tablist3D as unknown as { scrollLeft: number }).scrollLeft = 0;

    const wheel3D = makeWheelEvent(120, 0, 0);
    tablist3D!.dispatchEvent(wheel3D);
    expect(wheel3D.defaultPrevented).toBe(true);
    expect(wheel3D.propagationStopped).toBe(true);
    expect((tablist3D as unknown as { scrollLeft: number }).scrollLeft).toBe(120);

    // Non-overflowing strip should not prevent default or mutate scrollLeft
    Object.defineProperty(tablist3D, 'scrollWidth', { value: 200, configurable: true });
    const nonOverflowWheel = makeWheelEvent(80, 0, 0);
    tablist3D!.dispatchEvent(nonOverflowWheel);
    expect(nonOverflowWheel.defaultPrevented).toBe(false);
    expect((tablist3D as unknown as { scrollLeft: number }).scrollLeft).toBe(120);

    // Middle-click tab-b in 3D mode
    const tabBButton = mounted3D.container
      .querySelector('[data-testid="workspace-tab-tab-b"]')
      ?.querySelector('[role="tab"]');
    expect(tabBButton).not.toBeNull();
    const tabBProps = getElementReactProps(tabBButton);
    const md3D = makeMiddleMouseEvent(1);
    await act(async () => {
      (tabBProps?.onMouseDown as ((e: unknown) => void) | undefined)?.(md3D);
    });
    expect(md3D.defaultPrevented).toBe(true);
    expect(md3D.propagationStopped).toBe(true);
    expect(onCloseTab).not.toHaveBeenCalled();

    const auxLeftIgnored = makeMiddleMouseEvent(0);
    await act(async () => {
      (tabBProps?.onAuxClick as ((e: unknown) => void) | undefined)?.(auxLeftIgnored);
    });
    expect(onCloseTab).not.toHaveBeenCalled();

    const aux3D = makeMiddleMouseEvent(1);
    await act(async () => {
      (tabBProps?.onAuxClick as ((e: unknown) => void) | undefined)?.(aux3D);
    });
    expect(aux3D.defaultPrevented).toBe(true);
    expect(aux3D.propagationStopped).toBe(true);
    expect(onCloseTab).toHaveBeenCalledTimes(1);
    expect(onCloseTab).toHaveBeenCalledWith('tab-b');
    await mounted3D.unmount();

    // Electronic mode: wheel horizontal scroll & middle-click close
    const mountedElec = await renderReactTree(
      React.createElement(WorkspaceTabBar, {
        viewMode: 'electronic',
        tabs: [
          {
            id: 'tab-a',
            formula: 'CsPbBr3',
            sourceLabel: 'CsPbBr3',
            isDirty: false,
            isActive: true,
          },
        ],
        maxTabs: MAX_WORKSPACE_TABS,
        canAddTab: true,
        onSelectTab: NOOP,
        onCloseTab: NOOP,
        onNewTab: NOOP,
        onDuplicateTab: NOOP,
        electronicTabs: [
          {
            id: 'etab-1',
            sourceMode: 'project',
            projectId: 'proj-1',
            groupId: 'matA',
            title: 'matA',
            fullPath: 'series/matA',
            structureFormula: 'CsPbBr3',
            status: 'ready',
            isActive: true,
          },
          {
            id: 'etab-2',
            sourceMode: 'project',
            projectId: 'proj-1',
            groupId: 'matB',
            title: 'matB',
            fullPath: 'series/matB',
            structureFormula: 'Mg',
            status: 'ready',
            isActive: false,
          },
        ],
        maxElectronicTabs: MAX_ELECTRONIC_TABS,
        canAddElectronicTab: true,
        onSelectElectronicTab: NOOP,
        onCloseElectronicTab,
        onAddElectronicFiles: NOOP,
      }),
    );

    const tablistElec = mountedElec.container.querySelector('[role="tablist"]');
    Object.defineProperty(tablistElec, 'scrollWidth', { value: 520, configurable: true });
    Object.defineProperty(tablistElec, 'clientWidth', { value: 200, configurable: true });
    (tablistElec as unknown as { scrollLeft: number }).scrollLeft = 10;

    const wheelElec = makeWheelEvent(3, 0, 1); // DOM_DELTA_LINE (3 * 16 = 48px)
    tablistElec!.dispatchEvent(wheelElec);
    expect(wheelElec.defaultPrevented).toBe(true);
    expect((tablistElec as unknown as { scrollLeft: number }).scrollLeft).toBe(58);

    const etab2Button = mountedElec.container
      .querySelector('[data-testid="electronic-tab-etab-2"]')
      ?.querySelector('[role="tab"]');
    const etab2Props = getElementReactProps(etab2Button);
    const mdElec = makeMiddleMouseEvent(1);
    const auxElec = makeMiddleMouseEvent(1);
    await act(async () => {
      (etab2Props?.onMouseDown as ((e: unknown) => void) | undefined)?.(mdElec);
      (etab2Props?.onAuxClick as ((e: unknown) => void) | undefined)?.(auxElec);
    });
    expect(mdElec.defaultPrevented).toBe(true);
    expect(auxElec.defaultPrevented).toBe(true);
    expect(onCloseElectronicTab).toHaveBeenCalledTimes(1);
    expect(onCloseElectronicTab).toHaveBeenCalledWith('etab-2');
    await mountedElec.unmount();

    // 2. Decision 1 integration: sole remaining 3D tab middle-click rebuilds fresh sample when clean,
    // and triggers pendingCloseTab dirty confirmation dialog when dirty.
    const initialTab = createDefaultWorkspaceTab();
    function SoleTabHarness({
      onApiReady,
    }: {
      readonly onApiReady: (api: {
        readonly editorSession: UseEditorSessionReturn;
        readonly workspaceTabs: UseWorkspaceTabsReturn;
      }) => void;
    }) {
      const viewportRef = useRef<null>(null);
      const [, setOperationError] = useState<string | null>(null);
      const [, setParseError] = useState<ParseErrorState | null>(null);
      const [, setInfoNotice] = useState<string | null>(null);

      const editorSession = useEditorSession({
        initialEditor: initialTab.editor,
        disableBeforeUnload: true,
        onClearTransientViewport: NOOP,
        onNewStructureViewportReset: NOOP,
        onProjectArchiveViewportRestore: NOOP,
        onLargeEditViewportGuard: NOOP,
        onResetSymmetryForLoad: NOOP,
        onCloseImportModal: NOOP,
        onOpenAddAtomWithFrac: NOOP,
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

      const symmetryState = useSymmetryState({
        structure: editorSession.structure,
        editorRef: editorSession.editorRef,
        setEditor: editorSession.setEditor,
        runEdit: editorSession.runEdit,
        onClearLastPickedAtom: NOOP,
        onStandardizeCameraReset: NOOP,
        onOperationError: setOperationError,
      });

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
        activeAxisPreset: viewportState.activeAxisPreset,
        symprec: symmetryState.symprec,
        symmetryAnalysis: symmetryState.symmetryAnalysis,
        hydrateEditorSession: editorSession.hydrateEditorSession,
        hydrateViewportSession: viewportState.hydrateViewportSession,
        hydrateSymmetryState: symmetryState.hydrateSymmetryState,
        parseTextToAction: editorSession.parseTextToAction,
        requestLoadAction: editorSession.requestLoadAction,
        onCloseImportModal: NOOP,
        onInfoNotice: setInfoNotice,
        getTabLimitNotice: (max) => `MAX_TABS_${max}`,
      });

      onApiReady({ editorSession, workspaceTabs });

      return React.createElement(WorkspaceTabBar, {
        viewMode: '3d',
        tabs: workspaceTabs.tabItems,
        maxTabs: MAX_WORKSPACE_TABS,
        canAddTab: workspaceTabs.canAddTab,
        onSelectTab: workspaceTabs.handleSwitchTab,
        onCloseTab: workspaceTabs.handleRequestCloseTab,
        onNewTab: () => workspaceTabs.handleImportSelectSample('cspbbr3-cubic', 'new-tab'),
        onDuplicateTab: workspaceTabs.handleDuplicateActiveTab,
      });
    }

    let latestApi!: {
      readonly editorSession: UseEditorSessionReturn;
      readonly workspaceTabs: UseWorkspaceTabsReturn;
    };
    const soleMounted = await renderReactTree(
      React.createElement(SoleTabHarness, {
        onApiReady: (api) => {
          latestApi = api;
        },
      }),
    );

    expect(latestApi.workspaceTabs.tabCount).toBe(1);
    const firstSoleTabId = latestApi.workspaceTabs.activeTabId;
    const firstTabWrapper = soleMounted.container.querySelector(
      `[data-testid="workspace-tab-${firstSoleTabId}"]`,
    );
    expect(firstTabWrapper).not.toBeNull();
    // Single 3D tab hides X button (1 button total) yet supports middle-click close
    expect(firstTabWrapper?.querySelectorAll('button')).toHaveLength(1);

    // Load mg-hcp cleanly so rebuilding CsPbBr3 clearly changes formula & tab ID
    await act(async () => {
      latestApi.workspaceTabs.handleImportSelectSample('mg-hcp', 'replace');
    });
    expect(latestApi.editorSession.formula).toBe('Mg₂');
    expect(latestApi.editorSession.editor.isDirty).toBe(false);

    const soleCleanTabBtn = soleMounted.container
      .querySelector(`[data-testid="workspace-tab-${firstSoleTabId}"]`)
      ?.querySelector('[role="tab"]');
    const soleCleanProps = getElementReactProps(soleCleanTabBtn);
    const cleanMd = makeMiddleMouseEvent(1);
    const cleanAux = makeMiddleMouseEvent(1);
    await act(async () => {
      (soleCleanProps?.onMouseDown as ((e: unknown) => void) | undefined)?.(cleanMd);
      (soleCleanProps?.onAuxClick as ((e: unknown) => void) | undefined)?.(cleanAux);
    });
    expect(cleanMd.defaultPrevented).toBe(true);
    expect(cleanAux.defaultPrevented).toBe(true);
    expect(latestApi.workspaceTabs.tabCount).toBe(1);
    expect(latestApi.workspaceTabs.activeTabId).not.toBe(firstSoleTabId);
    expect(latestApi.workspaceTabs.pendingCloseTab).toBeNull();
    expect(latestApi.editorSession.activeSampleId).toBe('cspbbr3');

    // Now dirty the sole tab and middle-click close -> MUST open pendingCloseTab confirmation instead of discarding
    const rebuiltTabId = latestApi.workspaceTabs.activeTabId;
    await act(async () => {
      latestApi.editorSession.runEdit('Sub Pb -> Sn', (s) =>
        substituteAtoms(s, [1], 'Sn'),
      );
    });
    expect(latestApi.editorSession.editor.isDirty).toBe(true);

    const soleDirtyTabBtn = soleMounted.container
      .querySelector(`[data-testid="workspace-tab-${rebuiltTabId}"]`)
      ?.querySelector('[role="tab"]');
    const soleDirtyProps = getElementReactProps(soleDirtyTabBtn);
    const dirtyMd = makeMiddleMouseEvent(1);
    const dirtyAux = makeMiddleMouseEvent(1);
    await act(async () => {
      (soleDirtyProps?.onMouseDown as ((e: unknown) => void) | undefined)?.(dirtyMd);
      (soleDirtyProps?.onAuxClick as ((e: unknown) => void) | undefined)?.(dirtyAux);
    });
    expect(dirtyMd.defaultPrevented).toBe(true);
    expect(dirtyAux.defaultPrevented).toBe(true);
    expect(latestApi.workspaceTabs.activeTabId).toBe(rebuiltTabId);
    expect(latestApi.workspaceTabs.pendingCloseTab?.id).toBe(rebuiltTabId);
    expect(latestApi.editorSession.editor.isDirty).toBe(true);

    // Confirming closes and rebuilds default sample cleanly
    await act(async () => {
      latestApi.workspaceTabs.handleConfirmCloseTab();
    });
    expect(latestApi.workspaceTabs.pendingCloseTab).toBeNull();
    expect(latestApi.workspaceTabs.activeTabId).not.toBe(rebuiltTabId);
    expect(latestApi.editorSession.editor.isDirty).toBe(false);

    await soleMounted.unmount();
  });

  it('supports tablist ArrowLeft/ArrowRight skipping collapsed groups (Q4), portaled z-[60] tab menus with 3D-only duplicate, and project/view auto-close', async () => {
    const selectedHistory: string[] = [];
    const duplicatedIds: Array<string | undefined> = [];
    let currentActiveId = 't1';
    let switchProject!: (nextProjectId: string | null) => void;
    let switchViewMode!: (nextView: '3d' | 'electronic') => void;

    function GroupedTabBarHarness() {
      const [viewMode, setViewMode] = useState<'3d' | 'electronic'>('3d');
      const [projectId, setProjectId] = useState<string | null>('proj-a');
      const [activeId, setActiveId] = useState('t1');
      const [groups, setGroups] = useState<
        readonly {
          readonly id: string;
          readonly title: string;
          readonly colorToken: 'group-1' | 'group-2' | 'group-3' | 'group-4' | 'group-5' | 'group-6';
          readonly collapsed: boolean;
        }[]
      >([
        { id: 'g1', title: 'Collapsed Group', colorToken: 'group-1', collapsed: true },
      ]);
      const [tabGroupMap, setTabGroupMap] = useState<Record<string, string | undefined>>({
        t1: undefined,
        t2: 'g1',
        t3: 'g1',
        t4: undefined,
      });

      switchProject = setProjectId;
      switchViewMode = setViewMode;

      const tabItems = [
        { id: 't1', formula: 'CsPbBr3', sourceLabel: 'A', isDirty: false, isActive: activeId === 't1', groupId: tabGroupMap.t1 },
        { id: 't2', formula: 'Mg2', sourceLabel: 'B', isDirty: false, isActive: activeId === 't2', groupId: tabGroupMap.t2 },
        { id: 't3', formula: 'CaTiO3', sourceLabel: 'C', isDirty: false, isActive: activeId === 't3', groupId: tabGroupMap.t3 },
        { id: 't4', formula: 'Si8', sourceLabel: 'D', isDirty: false, isActive: activeId === 't4', groupId: tabGroupMap.t4 },
      ];

      return React.createElement(WorkspaceTabBar, {
        viewMode,
        projectId,
        tabs: tabItems,
        tabGroups: groups,
        maxTabs: MAX_WORKSPACE_TABS,
        canAddTab: true,
        onSelectTab: (id: string) => {
          currentActiveId = id;
          selectedHistory.push(id);
          setActiveId(id);
        },
        onCloseTab: NOOP,
        onNewTab: NOOP,
        onDuplicateTab: (tabId?: string) => {
          duplicatedIds.push(tabId);
        },
        onCreateTabGroup: (tabId: string, title: string) => {
          const created = { id: 'g-new', title, colorToken: 'group-2' as const, collapsed: false };
          setGroups((prev) => [...prev, created]);
          setTabGroupMap((prev) => ({ ...prev, [tabId]: created.id }));
          return created;
        },
        onToggleTabGroupCollapsed: (groupId: string) => {
          setGroups((prev) =>
            prev.map((g) => (g.id === groupId ? { ...g, collapsed: !g.collapsed } : g)),
          );
        },
        onRenameTabGroup: (groupId: string, nextTitle: string) => {
          setGroups((prev) =>
            prev.map((g) => (g.id === groupId ? { ...g, title: nextTitle } : g)),
          );
        },
        onRecolorTabGroup: (groupId: string, colorToken) => {
          setGroups((prev) =>
            prev.map((g) => (g.id === groupId ? { ...g, colorToken } : g)),
          );
        },
        onUngroupTabGroup: (groupId: string) => {
          setGroups((prev) => prev.filter((g) => g.id !== groupId));
        },
        electronicTabs: [
          {
            id: 'et1',
            sourceMode: 'project',
            projectId: 'proj-a',
            groupId: 'matA',
            title: 'matA',
            fullPath: 'matA',
            structureFormula: 'CsPbBr3',
            status: 'ready',
            isActive: true,
          },
        ],
        onCreateElectronicTabGroup: (tabId: string, title: string) => ({
          id: `eg-${tabId}`,
          title,
          colorToken: 'group-1' as const,
          collapsed: false,
        }),
      });
    }

    const mounted = await renderReactTree(React.createElement(GroupedTabBarHarness));

    // Trailing quick-group & duplicate buttons are removed (only single '+' remains in trailing bar)
    expect(
      mounted.container.querySelector('[data-testid="workspace-tab-group-action-button"]'),
    ).toBeNull();
    const navEl = mounted.container.querySelector('[data-testid="workspace-tab-bar"]');
    const trailingBar = navEl?.childNodes[1];
    expect((trailingBar as unknown as { querySelectorAll: (s: string) => unknown[] })?.querySelectorAll('button')).toHaveLength(1);

    // Collapsed group hides member tabs t2 and t3 and renders plain monospace count '2'
    expect(mounted.container.querySelector('[data-testid="workspace-tab-t2"]')).toBeNull();
    expect(mounted.container.querySelector('[data-testid="workspace-tab-t3"]')).toBeNull();
    expect(
      mounted.container.querySelector('[data-testid="tab-group-count-g1"]')?.textContent,
    ).toBe('2');

    const getElementReactProps = (node: unknown): Record<string, unknown> | null => {
      const record = node as Record<string, unknown> | null;
      if (!record) return null;
      for (const key of Object.keys(record)) {
        if (key.startsWith('__reactProps$')) {
          return (record[key] as Record<string, unknown>) ?? null;
        }
      }
      return null;
    };

    const tablist = mounted.container.querySelector('[role="tablist"]');
    const tablistProps = getElementReactProps(tablist);

    const makeArrowKeyEvent = (key: 'ArrowLeft' | 'ArrowRight') => {
      let defaultPrevented = false;
      let stopped = false;
      return {
        key,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        nativeEvent: { isComposing: false },
        target: tablist,
        preventDefault: () => {
          defaultPrevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
        get defaultPrevented() {
          return defaultPrevented;
        },
        get stopped() {
          return stopped;
        },
      };
    };

    // At t1 (first visible): ArrowLeft clamps without wrapping (Q4)
    const leftAtStart = makeArrowKeyEvent('ArrowLeft');
    await act(async () => {
      (tablistProps?.onKeyDown as ((e: unknown) => void) | undefined)?.(leftAtStart);
    });
    expect(leftAtStart.defaultPrevented).toBe(true);
    expect(currentActiveId).toBe('t1');

    // ArrowRight from t1 skips collapsed g1 (t2, t3) and lands directly on t4
    const rightSkip = makeArrowKeyEvent('ArrowRight');
    await act(async () => {
      (tablistProps?.onKeyDown as ((e: unknown) => void) | undefined)?.(rightSkip);
    });
    expect(currentActiveId).toBe('t4');
    expect(selectedHistory).toEqual(['t4']);

    // At t4 (last visible): ArrowRight clamps without wrapping (Q4)
    const rightAtEnd = makeArrowKeyEvent('ArrowRight');
    await act(async () => {
      (tablistProps?.onKeyDown as ((e: unknown) => void) | undefined)?.(rightAtEnd);
    });
    expect(currentActiveId).toBe('t4');

    // Right-click 3D tab t4 -> portaled context menu renders in document.body with z-[60] and includes 3D-only Duplicate
    const tabT4 = mounted.container.querySelector('[data-testid="workspace-tab-t4"]');
    const tabT4Props = getElementReactProps(tabT4);
    await act(async () => {
      (tabT4Props?.onContextMenu as ((e: unknown) => void) | undefined)?.({
        clientX: 200,
        clientY: 48,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
    });

    // Portal renders directly under document.body (outside tab bar nav stacking context)
    expect(
      mounted.container.querySelector('[data-testid="tab-group-context-menu"]'),
    ).toBeNull();
    const portaledMenu = document.body.querySelector('[data-testid="tab-group-context-menu"]');
    expect(portaledMenu).not.toBeNull();
    expect(String(getElementReactProps(portaledMenu)?.className ?? '')).toContain('z-[60]');

    // 3D-only Duplicate menu item invokes onDuplicateTab with the right-clicked tabId ('t4')
    const duplicateBtn = document.body.querySelector('[data-testid="tab-menu-duplicate-tab"]');
    expect(duplicateBtn).not.toBeNull();
    await act(async () => {
      (getElementReactProps(duplicateBtn)?.onClick as (() => void) | undefined)?.();
    });
    expect(duplicatedIds).toEqual(['t4']);
    expect(document.body.querySelector('[data-testid="tab-group-context-menu"]')).toBeNull();

    // Re-open context menu on t4 -> Add to new group -> immediately opens portaled rename/color popover (Q3)
    await act(async () => {
      (tabT4Props?.onContextMenu as ((e: unknown) => void) | undefined)?.({
        clientX: 200,
        clientY: 48,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
    });
    const addNewBtn = document.body.querySelector('[data-testid="tab-menu-add-new-group"]');
    expect(addNewBtn).not.toBeNull();
    await act(async () => {
      (getElementReactProps(addNewBtn)?.onClick as (() => void) | undefined)?.();
    });
    const managePopover = document.body.querySelector(
      '[data-testid="tab-group-manage-popover"]',
    );
    expect(managePopover).not.toBeNull();
    expect(String(getElementReactProps(managePopover)?.className ?? '')).toContain('z-[60]');
    expect(
      document.body.querySelector('[data-testid="tab-group-rename-input"]'),
    ).not.toBeNull();

    // Switching projectId automatically dismisses any open portaled popover
    await act(async () => {
      switchProject('proj-b');
    });
    expect(
      document.body.querySelector('[data-testid="tab-group-manage-popover"]'),
    ).toBeNull();

    // Electronic view context menu omits Duplicate item (3D-only per Q1)
    await act(async () => {
      switchViewMode('electronic');
    });
    const eTab = mounted.container.querySelector('[data-testid="electronic-tab-et1"]');
    await act(async () => {
      (getElementReactProps(eTab)?.onContextMenu as ((e: unknown) => void) | undefined)?.({
        clientX: 160,
        clientY: 48,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
    });
    expect(document.body.querySelector('[data-testid="tab-group-context-menu"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="tab-menu-duplicate-tab"]')).toBeNull();

    // Switching viewMode closes open popover
    await act(async () => {
      switchViewMode('3d');
    });
    expect(document.body.querySelector('[data-testid="tab-group-context-menu"]')).toBeNull();

    await mounted.unmount();
  });

  it('opens electronic + split menu when folder capability exists, routes pickDirectory and webkitdirectory without accept, and degrades on mobile Safari', async () => {
    const getElementReactProps = (node: unknown): Record<string, unknown> | null => {
      const record = node as Record<string, unknown> | null;
      if (!record) return null;
      for (const key of Object.keys(record)) {
        if (key.startsWith('__reactProps$')) {
          return (record[key] as Record<string, unknown>) ?? null;
        }
      }
      return null;
    };

    const pickedFolders: ElectronicFolderInput[] = [];
    const pickDirectorySpy = vi.fn(async (): Promise<FileSystemDirectoryHandleLike | null> => ({
      kind: 'directory',
      name: 'BandBatch',
      async *entries() {
        // empty mock directory handle
      },
      async getDirectoryHandle() {
        throw new DOMException('Not found', 'NotFoundError');
      },
      async getFileHandle() {
        throw new DOMException('Not found', 'NotFoundError');
      },
    }));

    const baseBridge = createWebPlatformBridge();
    setPlatformBridgeForTesting({
      ...baseBridge,
      getCapabilities: () => ({
        runtime: 'web',
        supportsDirectoryHandle: true,
        supportsFileHandle: true,
        supportsLiveDirectoryObserver: false,
        supportsWebkitDirectoryInput: true,
      }),
      picker: {
        ...baseBridge.picker,
        pickDirectory: pickDirectorySpy,
      },
    });

    try {
      // 1. Desktop Chromium path (supportsDirectoryHandle = true)
      const desktopMounted = await renderReactTree(
        React.createElement(WorkspaceTabBar, {
          viewMode: 'electronic',
          tabs: [
            {
              id: 't1',
              formula: 'Si',
              sourceLabel: 'POSCAR',
              isDirty: false,
              isActive: true,
            },
          ],
          maxTabs: MAX_WORKSPACE_TABS,
          canAddTab: true,
          onSelectTab: vi.fn(),
          onCloseTab: vi.fn(),
          onNewTab: vi.fn(),
          electronicTabs: [],
          maxElectronicTabs: MAX_ELECTRONIC_TABS,
          canAddElectronicTab: true,
          onAddElectronicFiles: vi.fn(),
          onLoadElectronicFolder: (input) => {
            pickedFolders.push(input);
          },
          supportsElectronicFolderHandle: true,
          supportsElectronicWebkitDirectory: true,
        }),
      );

      // Closed state preserves single + button and zero accept attributes on file inputs
      expect(desktopMounted.container.querySelectorAll('button')).toHaveLength(1);
      const fileInput = desktopMounted.container.querySelector(
        '[data-testid="electronic-tab-file-input"]',
      ) as HTMLInputElement | null;
      const folderInput = desktopMounted.container.querySelector(
        '[data-testid="electronic-tab-folder-input"]',
      ) as HTMLInputElement | null;
      expect(fileInput?.getAttribute('accept')).toBeNull();
      expect(folderInput?.getAttribute('accept')).toBeNull();
      expect(folderInput?.hasAttribute('webkitdirectory')).toBe(true);

      const addBtn = desktopMounted.container.querySelector(
        '[data-testid="electronic-tab-add-button"]',
      ) as HTMLButtonElement | null;
      expect(addBtn?.getAttribute('aria-haspopup')).toBe('menu');

      // Click + opens portaled split menu with role="menu" and >=36px touch-target menuitems
      await act(async () => {
        (getElementReactProps(addBtn)?.onClick as ((e: unknown) => void) | undefined)?.({
          currentTarget: addBtn,
        });
      });
      const menu = document.body.querySelector('[data-testid="electronic-add-split-menu"]');
      expect(menu).not.toBeNull();
      expect(menu?.getAttribute('role')).toBe('menu');
      const selectFilesItem = document.body.querySelector(
        '[data-testid="electronic-add-select-files"]',
      );
      const selectFolderItem = document.body.querySelector(
        '[data-testid="electronic-add-select-folder"]',
      );
      expect(selectFilesItem?.getAttribute('role')).toBe('menuitem');
      expect(selectFilesItem?.getAttribute('data-touch-target')).toBe('true');
      expect(selectFolderItem?.getAttribute('role')).toBe('menuitem');
      expect(selectFolderItem?.getAttribute('data-touch-target')).toBe('true');

      // Escape dismisses split menu
      await act(async () => {
        fakeWindow.dispatchEvent({
          ...createTestEvent('keydown'),
          key: 'Escape',
          stopPropagation: vi.fn(),
        } as unknown as Parameters<typeof fakeWindow.dispatchEvent>[0]);
      });
      expect(document.body.querySelector('[data-testid="electronic-add-split-menu"]')).toBeNull();

      // Re-open and dismiss via outside pointerdown
      await act(async () => {
        (getElementReactProps(addBtn)?.onClick as ((e: unknown) => void) | undefined)?.({
          currentTarget: addBtn,
        });
      });
      expect(
        document.body.querySelector('[data-testid="electronic-add-split-menu"]'),
      ).not.toBeNull();
      await act(async () => {
        fakeWindow.dispatchEvent({
          ...createTestEvent('pointerdown'),
          target: document.body,
        } as unknown as Parameters<typeof fakeWindow.dispatchEvent>[0]);
      });
      expect(document.body.querySelector('[data-testid="electronic-add-split-menu"]')).toBeNull();

      // Re-open and select "Select folder" -> calls platform.picker.pickDirectory({ id: 'cellstudio-electronic-folder' })
      await act(async () => {
        (getElementReactProps(addBtn)?.onClick as ((e: unknown) => void) | undefined)?.({
          currentTarget: addBtn,
        });
      });
      const selectFolderBtn = document.body.querySelector(
        '[data-testid="electronic-add-select-folder"]',
      );
      await act(async () => {
        (getElementReactProps(selectFolderBtn)?.onClick as (() => void) | undefined)?.();
        await flushMicrotasks();
      });
      expect(pickDirectorySpy).toHaveBeenCalledWith({ id: 'cellstudio-electronic-folder' });
      expect(pickedFolders).toHaveLength(1);
      expect(pickedFolders[0]!.kind).toBe('directory-handles');

      await desktopMounted.unmount();

      // 2. Webkitdirectory fallback (Firefox / Desktop Safari: handle = false, webkitDir = true)
      const webkitFolders: ElectronicFolderInput[] = [];
      const webkitMounted = await renderReactTree(
        React.createElement(WorkspaceTabBar, {
          viewMode: 'electronic',
          tabs: [
            {
              id: 't1',
              formula: 'Si',
              sourceLabel: 'POSCAR',
              isDirty: false,
              isActive: true,
            },
          ],
          maxTabs: MAX_WORKSPACE_TABS,
          canAddTab: true,
          onSelectTab: vi.fn(),
          onCloseTab: vi.fn(),
          onNewTab: vi.fn(),
          electronicTabs: [],
          maxElectronicTabs: MAX_ELECTRONIC_TABS,
          canAddElectronicTab: true,
          onAddElectronicFiles: vi.fn(),
          onLoadElectronicFolder: (input) => {
            webkitFolders.push(input);
          },
          supportsElectronicFolderHandle: false,
          supportsElectronicWebkitDirectory: true,
        }),
      );
      const webkitFolderInput = webkitMounted.container.querySelector(
        '[data-testid="electronic-tab-folder-input"]',
      ) as HTMLInputElement | null;
      expect(webkitFolderInput).not.toBeNull();
      expect(webkitFolderInput?.getAttribute('accept')).toBeNull();
      const folderClickSpy = vi.fn();
      (webkitFolderInput as unknown as { click: () => void }).click = folderClickSpy;

      const webkitAddBtn = webkitMounted.container.querySelector(
        '[data-testid="electronic-tab-add-button"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        (getElementReactProps(webkitAddBtn)?.onClick as ((e: unknown) => void) | undefined)?.({
          currentTarget: webkitAddBtn,
        });
      });
      const webkitSelectFolderBtn = document.body.querySelector(
        '[data-testid="electronic-add-select-folder"]',
      );
      await act(async () => {
        (getElementReactProps(webkitSelectFolderBtn)?.onClick as (() => void) | undefined)?.();
      });
      expect(folderClickSpy).toHaveBeenCalledTimes(1);

      const mockFile = new File(['dummy'], 'EIGENVAL');
      await act(async () => {
        (getElementReactProps(webkitFolderInput)?.onChange as ((e: unknown) => void) | undefined)?.(
          {
            target: {
              files: [mockFile],
              value: 'C:\\fakepath\\EIGENVAL',
            },
          },
        );
      });
      expect(webkitFolders).toHaveLength(1);
      expect(webkitFolders[0]!.kind).toBe('file-list');

      await webkitMounted.unmount();

      // 3. Mobile / iOS Safari degradation (both directory APIs unavailable)
      const mobileMounted = await renderReactTree(
        React.createElement(WorkspaceTabBar, {
          viewMode: 'electronic',
          tabs: [
            {
              id: 't1',
              formula: 'Si',
              sourceLabel: 'POSCAR',
              isDirty: false,
              isActive: true,
            },
          ],
          maxTabs: MAX_WORKSPACE_TABS,
          canAddTab: true,
          onSelectTab: vi.fn(),
          onCloseTab: vi.fn(),
          onNewTab: vi.fn(),
          electronicTabs: [],
          maxElectronicTabs: MAX_ELECTRONIC_TABS,
          canAddElectronicTab: true,
          onAddElectronicFiles: vi.fn(),
          onLoadElectronicFolder: vi.fn(),
          supportsElectronicFolderHandle: false,
          supportsElectronicWebkitDirectory: false,
        }),
      );
      expect(
        mobileMounted.container.querySelector('[data-testid="electronic-tab-folder-input"]'),
      ).toBeNull();
      const mobileFileInput = mobileMounted.container.querySelector(
        '[data-testid="electronic-tab-file-input"]',
      ) as HTMLInputElement | null;
      const mobileFileClickSpy = vi.fn();
      (mobileFileInput as unknown as { click: () => void }).click = mobileFileClickSpy;
      const mobileAddBtn = mobileMounted.container.querySelector(
        '[data-testid="electronic-tab-add-button"]',
      ) as HTMLButtonElement | null;
      expect(mobileAddBtn?.getAttribute('aria-haspopup')).toBeNull();

      await act(async () => {
        (getElementReactProps(mobileAddBtn)?.onClick as ((e: unknown) => void) | undefined)?.({
          currentTarget: mobileAddBtn,
        });
      });
      expect(document.body.querySelector('[data-testid="electronic-add-split-menu"]')).toBeNull();
      expect(mobileFileClickSpy).toHaveBeenCalledTimes(1);

      await mobileMounted.unmount();
    } finally {
      setPlatformBridgeForTesting(null);
    }
  });
});


