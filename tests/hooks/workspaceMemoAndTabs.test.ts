import { Profiler, memo, useCallback, useMemo, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { substituteAtoms } from '../../src/core';
import { createEditorState } from '../../src/editor';
import {
  MAX_ELECTRONIC_TABS,
  MAX_WORKSPACE_TABS,
  createAppVersionController,
  createDefaultWorkspaceTab,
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
import { createMemoryProjectStorage } from '../../src/project';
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

    let latestRefs!: {
      appVersion: UseAppVersionCheckResult;
      modals: WorkspaceModalControls;
      bridge: ReturnType<typeof useProjectElectronicBridge>;
      handleRequestApplyUpdate: () => void;
      handleConfirmDiscardAndUpdate: () => void;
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

  it('enforces 12-tab maximum and intercepts PWA update while any tab is dirty until confirmed (A4-04)', async () => {
    expect(MAX_WORKSPACE_TABS).toBe(12);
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

      // Exact App.tsx:667-679 dirty-tab update interception wiring
      const handleRequestApplyUpdate = useCallback(() => {
        if (workspaceTabs.anyTabDirty) {
          modals.openPendingUpdateConfirm();
          return;
        }
        void versionController.applyUpdate();
      }, [workspaceTabs.anyTabDirty, modals.openPendingUpdateConfirm]);

      const handleConfirmDiscardAndUpdate = useCallback(() => {
        modals.closePendingUpdateConfirm();
        workspaceTabs.allowNextUnloadOnce();
        void versionController.applyUpdate();
      }, [modals.closePendingUpdateConfirm, workspaceTabs.allowNextUnloadOnce]);

      return {
        editorSession,
        workspaceTabs,
        modals,
        handleRequestApplyUpdate,
        handleConfirmDiscardAndUpdate,
      };
    });

    // 1. Open tabs up to MAX_WORKSPACE_TABS (12)
    for (let i = 2; i <= MAX_WORKSPACE_TABS; i += 1) {
      await act(async () => {
        mounted.result.current.workspaceTabs.handleDuplicateActiveTab();
      });
    }
    expect(mounted.result.current.workspaceTabs.tabCount).toBe(12);
    expect(mounted.result.current.workspaceTabs.canAddTab).toBe(false);

    // Attempting to open a 13th tab via duplicate or project pinned tab MUST be blocked
    await act(async () => {
      mounted.result.current.workspaceTabs.handleDuplicateActiveTab();
    });
    expect(mounted.result.current.workspaceTabs.tabCount).toBe(12);
    expect(notices).toContain('MAX_TABS_12');

    let opened13th = true;
    await act(async () => {
      opened13th = mounted.result.current.workspaceTabs.handleOpenProjectPinnedTab({
        structure: loadSampleStructure('mg-hcp'),
        sourceLabel: 'overflow/POSCAR',
        projectNodeId: 'node-overflow',
        projectFilePath: 'overflow/POSCAR',
      });
    });
    expect(opened13th).toBe(false);
    expect(mounted.result.current.workspaceTabs.tabCount).toBe(12);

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
});
