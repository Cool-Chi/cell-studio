import { useMemo, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { substituteAtoms } from '../../src/core';
import { applyEdit } from '../../src/editor';
import type { CameraSnapshotState } from '../../src/io';
import { createMemoryProjectStorage, scanProjectFiles, savePersistedProject } from '../../src/project';
import {
  STANDALONE_PROJECT_SESSION_KEY,
  countDirtyTabsForProject,
  createDefaultWorkspaceTab,
  createFreshProjectSession,
  deleteProjectSession,
  hasBackgroundDirtyTabs,
  hasGlobalAnyDirtyTab,
  resolveProjectSessionKey,
  saveProjectSession,
  selectNextFallbackProjectId,
  syncColorPaletteAcrossProjectSessions,
  syncThemeAcrossProjectSessions,
  updateTabSnapshot,
  useEditorSession,
  useElectronicWorkspace,
  useProjectWorkspace,
  useSymmetryState,
  useViewportSettings,
  useWorkspaceTabs,
  type ProjectWorkspaceSession,
} from '../../src/hooks';
import {
  useProjectElectronicBridge,
  type WorkspaceMainView,
} from '../../src/hooks/useProjectElectronicBridge';
import { useWorkspaceModalControls } from '../../src/hooks/useWorkspaceModalControls';
import type { ViewportCanvasHandle } from '../../src/renderer';
import { flushMicrotasks } from '../helpers/deferred';
import {
  act,
  createTestEvent,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
  type FakeWindow,
} from '../helpers/reactHookHarness';

const POSCAR_A = [
  'MatA',
  '1.0',
  '5.80 0.00 0.00',
  '0.00 5.80 0.00',
  '0.00 0.00 5.80',
  'Pb Br',
  '1 2',
  'Direct',
  '0.0 0.0 0.0',
  '0.5 0.0 0.0',
  '0.0 0.5 0.0',
].join('\n');

const POSCAR_B = [
  'MatB',
  '1.0',
  '6.10 0.00 0.00',
  '0.00 6.10 0.00',
  '0.00 0.00 6.10',
  'Sn I',
  '1 2',
  'Direct',
  '0.0 0.0 0.0',
  '0.5 0.0 0.0',
  '0.0 0.5 0.0',
].join('\n');

const CAMERA_A: CameraSnapshotState = {
  position: [11, 7, 13],
  target: [1.5, 1.5, 1.5],
  up: [0, 1, 0],
  projection: 'orthographic',
  orthoHalfHeight: 6.5,
  fov: 38,
};

const CAMERA_B: CameraSnapshotState = {
  position: [-8, 12, 9],
  target: [2.0, 2.0, 2.0],
  up: [0, 0, 1],
  projection: 'perspective',
  orthoHalfHeight: 5.0,
  fov: 45,
};

function makeFolderFile(relativePath: string, content: string): File {
  const file = new File([content], relativePath.split('/').pop() ?? relativePath, {
    type: 'text/plain',
    lastModified: 1_720_000_000_000,
  });
  Object.defineProperty(file, 'webkitRelativePath', {
    value: relativePath,
    configurable: true,
  });
  return file;
}

describe('hooks/project/projectWorkspaceSessions pure session manager', () => {
  it('resolves empty keys to __standalone__ and initializes clean Q4 default sessions', () => {
    expect(resolveProjectSessionKey(null)).toBe(STANDALONE_PROJECT_SESSION_KEY);
    expect(resolveProjectSessionKey(undefined)).toBe(STANDALONE_PROJECT_SESSION_KEY);
    expect(resolveProjectSessionKey('   ')).toBe(STANDALONE_PROJECT_SESSION_KEY);
    expect(resolveProjectSessionKey('proj-a')).toBe('proj-a');

    const fresh = createFreshProjectSession('proj-a', {
      theme: 'light',
      colorPalette: 'vesta',
    });
    expect(fresh.projectKey).toBe('proj-a');
    expect(fresh.tabs3D.tabs).toHaveLength(1);
    expect(fresh.tabs3D.tabs[0]?.activeSampleId).toBe('cspbbr3');
    expect(fresh.tabs3D.tabs[0]?.settings.theme).toBe('light');
    expect(fresh.tabs3D.tabs[0]?.settings.colorPalette).toBe('vesta');
    expect(fresh.tabsElectronic.tabs).toHaveLength(0);
    expect(fresh.tabsElectronic.activeTabId).toBeNull();
    expect(fresh.activeCanvasView).toBe('3d');
  });

  it('tracks per-project dirty counts (Q2) and cross-project global dirty status (ADR-066)', () => {
    const cleanA = createFreshProjectSession('proj-a');
    const sessionB = createFreshProjectSession('proj-b');
    const tabB = sessionB.tabs3D.tabs[0]!;
    const dirtyEditorB = applyEdit(tabB.editor, 'Dope Sn', (s) =>
      substituteAtoms(s, [1], 'Sn'),
    );
    const dirtyB: ProjectWorkspaceSession = {
      ...sessionB,
      tabs3D: updateTabSnapshot(sessionB.tabs3D, tabB.id, { editor: dirtyEditorB }),
    };

    let sessions = new Map<string, ProjectWorkspaceSession>();
    sessions = saveProjectSession(sessions, cleanA);
    sessions = saveProjectSession(sessions, dirtyB);

    // Active project is proj-a (clean), background proj-b is dirty
    expect(
      countDirtyTabsForProject(sessions, 'proj-a', 'proj-a', cleanA.tabs3D, false),
    ).toBe(0);
    expect(
      countDirtyTabsForProject(sessions, 'proj-b', 'proj-a', cleanA.tabs3D, false),
    ).toBe(1);
    expect(hasBackgroundDirtyTabs(sessions, 'proj-a')).toBe(true);
    expect(hasGlobalAnyDirtyTab(sessions, 'proj-a', cleanA.tabs3D, false)).toBe(true);

    // Deleting proj-b clears background dirty status immediately
    sessions = deleteProjectSession(sessions, 'proj-b');
    expect(hasBackgroundDirtyTabs(sessions, 'proj-a')).toBe(false);
    expect(hasGlobalAnyDirtyTab(sessions, 'proj-a', cleanA.tabs3D, false)).toBe(false);
  });

  it('syncs theme and global color palette across background project sessions immutably', () => {
    const sA = createFreshProjectSession('proj-a', { theme: 'dark', colorPalette: 'cpk' });
    const sB = createFreshProjectSession('proj-b', { theme: 'dark', colorPalette: 'cpk' });
    let sessions = new Map<string, ProjectWorkspaceSession>();
    sessions = saveProjectSession(sessions, sA);
    sessions = saveProjectSession(sessions, sB);

    const themed = syncThemeAcrossProjectSessions(sessions, 'light', 'proj-a');
    expect(themed.get('proj-a')?.tabs3D.tabs[0]?.settings.theme).toBe('dark');
    expect(themed.get('proj-b')?.tabs3D.tabs[0]?.settings.theme).toBe('light');

    const paletted = syncColorPaletteAcrossProjectSessions(themed, 'muted', 'proj-a');
    expect(paletted.get('proj-a')?.tabs3D.tabs[0]?.settings.colorPalette).toBe('cpk');
    expect(paletted.get('proj-b')?.tabs3D.tabs[0]?.settings.colorPalette).toBe('muted');
  });

  it('selectNextFallbackProjectId matches backend listProjects() deterministic tie-breaker order', async () => {
    const backend = createMemoryProjectStorage();
    const idxA = scanProjectFiles([{ path: 'A/POSCAR', size: POSCAR_A.length }], {
      projectName: 'A',
      sourceType: 'folder',
      projectId: 'proj-b-tie',
    });
    const idxB = scanProjectFiles([{ path: 'B/POSCAR', size: POSCAR_B.length }], {
      projectName: 'B',
      sourceType: 'folder',
      projectId: 'proj-a-tie',
    });
    const idxActive = scanProjectFiles([{ path: 'C/POSCAR', size: POSCAR_A.length }], {
      projectName: 'C',
      sourceType: 'folder',
      projectId: 'proj-active',
    });

    await savePersistedProject(
      { index: idxA, referenceNodeId: null, expandedNodeIds: [], activeNodeId: null },
      new Map(),
      { backend, now: () => 5_000 },
    );
    await savePersistedProject(
      { index: idxB, referenceNodeId: null, expandedNodeIds: [], activeNodeId: null },
      new Map(),
      { backend, now: () => 5_000 },
    );
    await savePersistedProject(
      { index: idxActive, referenceNodeId: null, expandedNodeIds: [], activeNodeId: null },
      new Map(),
      { backend, now: () => 9_000 },
    );

    const listed = (await backend.listProjects?.()) ?? [];
    // Same lastOpenedAt & createdAt -> projectId asc ('proj-a-tie' before 'proj-b-tie')
    expect(listed.map((entry) => entry.projectId)).toEqual([
      'proj-active',
      'proj-a-tie',
      'proj-b-tie',
    ]);
    expect(selectNextFallbackProjectId(listed, 'proj-active')).toBe('proj-a-tie');
    expect(selectNextFallbackProjectId([], 'proj-active')).toBeNull();
  });

  it('preserves 3D and electronic tab order and tabGroups inside per-project workspace sessions (ADR-073)', () => {
    const sA = createFreshProjectSession('proj-a');
    const tab3DId = sA.tabs3D.tabs[0]!.id;
    const grouped3D = {
      ...sA.tabs3D,
      tabs: sA.tabs3D.tabs.map((t) => ({ ...t, groupId: 'grp-3d-1' })),
      tabGroups: [
        {
          id: 'grp-3d-1',
          title: 'Relaxed',
          colorToken: 'group-2' as const,
          collapsed: true,
        },
      ],
    };
    const groupedElectronic = {
      ...sA.tabsElectronic,
      tabGroups: [
        {
          id: 'grp-e-1',
          title: 'HSE06 Bands',
          colorToken: 'group-5' as const,
          collapsed: false,
        },
      ],
    };

    let sessions = new Map<string, ProjectWorkspaceSession>();
    sessions = saveProjectSession(sessions, {
      ...sA,
      tabs3D: grouped3D,
      tabsElectronic: groupedElectronic,
    });
    sessions = saveProjectSession(sessions, createFreshProjectSession('proj-b'));

    const restoredA = sessions.get('proj-a');
    expect(restoredA?.tabs3D.tabGroups).toEqual(grouped3D.tabGroups);
    expect(restoredA?.tabs3D.tabs[0]?.id).toBe(tab3DId);
    expect(restoredA?.tabs3D.tabs[0]?.groupId).toBe('grp-3d-1');
    expect(restoredA?.tabsElectronic.tabGroups).toEqual(groupedElectronic.tabGroups);
    expect(sessions.get('proj-b')?.tabs3D.tabGroups).toEqual([]);
    expect(sessions.get('proj-b')?.tabsElectronic.tabGroups).toEqual([]);
  });
});

describe('hooks/useProjectElectronicBridge per-project session isolation, Q2 remove guard, Q4 init, and global beforeunload', () => {
  let fakeWindow: FakeWindow;

  beforeEach(() => {
    fakeWindow = installTestDomGlobals().window;
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('isolates 3D tabs, camera poses (isFreshLoad: false), active view, enforces Q2 dirty project remove modal, and blocks beforeunload on background dirty projects', async () => {
    const projectBackend = createMemoryProjectStorage();
    const electronicBackend = createMemoryProjectStorage();
    const initialTab = createDefaultWorkspaceTab();
    const NOOP = (): void => {};

    let mockCamera: CameraSnapshotState | null = CAMERA_A;
    const fakeViewportHandle = {
      getCameraState: () => mockCamera,
    } as unknown as ViewportCanvasHandle;

    const mounted = await renderHook(() => {
      const [mainView, setMainView] = useState<WorkspaceMainView>('3d');
      const [hasBackgroundDirtyTabsState, setHasBackgroundDirtyTabsState] = useState(false);
      const [, setParseError] = useState<unknown>(null);
      const [, setOperationError] = useState<string | null>(null);
      const [, setInfoNotice] = useState<string | null>(null);
      const viewportRef = useRef<ViewportCanvasHandle | null>(fakeViewportHandle);

      const modals = useWorkspaceModalControls();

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
        onParseError: setParseError as never,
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
        getTabLimitNotice: (max) => `Limit ${max}`,
        hasBackgroundDirtyTabs: hasBackgroundDirtyTabsState,
      });

      const storageOpts = useMemo(() => ({ backend: projectBackend }), []);
      const projectWorkspace = useProjectWorkspace({ storageOptions: storageOpts });

      const electronicCacheOpts = useMemo(() => ({ backend: electronicBackend }), []);
      const electronicWorkspace = useElectronicWorkspace({
        projectIndex: projectWorkspace.projectIndex,
        readNodeFileText: projectWorkspace.readNodeFileText,
        readProjectFileTailText: projectWorkspace.readProjectFileTailText,
        openProjectFileStream: projectWorkspace.openProjectFileStream,
        resolveEffectiveElementColor: viewportState.resolveEffectiveElementColor,
        electronicGroups: projectWorkspace.electronicGroups,
        groupOverrides: projectWorkspace.groupOverrides,
        electronicCacheOptions: electronicCacheOpts,
        electronicCacheGuard: projectWorkspace.electronicCacheGuard,
        plotPrefsStorage: null,
      });

      const activeWorkspaceTabItem =
        workspaceTabs.tabItems.find((tab) => tab.isActive) ?? null;

      const bridge = useProjectElectronicBridge({
        mainView,
        setMainView,
        projectWorkspace,
        electronicWorkspace,
        activeTreeNodeId: activeWorkspaceTabItem?.projectNodeId ?? projectWorkspace.activeNodeId,
        activeTreeFilePath: activeWorkspaceTabItem?.projectFilePath ?? null,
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
        onBackgroundDirtyChange: setHasBackgroundDirtyTabsState,
        requestLoadAction: editorSession.requestLoadAction,
        dismissInfoWarnings: editorSession.dismissInfoWarnings,
        onCloseImportModal: modals.closeImport,
        revealProjectTreePanel: NOOP,
        closeProjectTreePanels: NOOP,
        onOperationError: setOperationError,
        onInfoNotice: setInfoNotice,
      });

      return {
        mainView,
        modals,
        editorSession,
        workspaceTabs,
        projectWorkspace,
        electronicWorkspace,
        bridge,
      };
    });

    await act(async () => {
      await flushMicrotasks(12);
    });

    // 1. Edit standalone default tab -> dirty in '__standalone__'
    await act(async () => {
      mounted.result.current.editorSession.runEdit('Standalone edit', (s) =>
        substituteAtoms(s, [0], 'Rb'),
      );
    });
    expect(mounted.result.current.editorSession.editor.isDirty).toBe(true);

    // 2. Import Project A -> Q4 saves standalone snapshot and initializes Project A with clean default CsPbBr3
    await act(async () => {
      const ok = await mounted.result.current.bridge.handleImportProjectFolder([
        makeFolderFile('ProjA/calcA/POSCAR', POSCAR_A),
      ]);
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });
    const projAId = mounted.result.current.projectWorkspace.activeProjectId!;
    expect(projAId).toBeTruthy();
    expect(mounted.result.current.editorSession.editor.isDirty).toBe(false);
    expect(mounted.result.current.electronicWorkspace.electronicTabs).toHaveLength(0);
    // Standalone dirty tab lives in background -> global anyTabDirty MUST stay true and block beforeunload
    expect(mounted.result.current.workspaceTabs.anyTabDirty).toBe(true);
    const unloadEvent = createTestEvent('beforeunload');
    fakeWindow.dispatchEvent(unloadEvent);
    expect(unloadEvent.defaultPrevented).toBe(true);

    // Open calcA in Project A, edit it to make Project A dirty, and set camera A
    mockCamera = CAMERA_A;
    const nodeA = mounted.result.current.projectWorkspace.projectIndex!.rootNodes[0]!;
    await act(async () => {
      await mounted.result.current.bridge.handleOpenProjectNode(nodeA);
      await flushMicrotasks(8);
    });
    await act(async () => {
      mounted.result.current.editorSession.runEdit('ProjA edit', (s) =>
        substituteAtoms(s, [0], 'Sn'),
      );
    });
    expect(mounted.result.current.editorSession.editor.isDirty).toBe(true);

    // 3. Import Project B -> saves Project A snapshot (with CAMERA_A and dirty edit), initializes clean Project B
    mockCamera = CAMERA_A;
    await act(async () => {
      const ok = await mounted.result.current.bridge.handleImportProjectFolder([
        makeFolderFile('ProjB/calcB/POSCAR', POSCAR_B),
      ]);
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });
    const projBId = mounted.result.current.projectWorkspace.activeProjectId!;
    expect(projBId).not.toBe(projAId);
    expect(mounted.result.current.editorSession.editor.isDirty).toBe(false);

    // Switch Project B to electronic view and change camera to B
    mockCamera = CAMERA_B;
    await act(async () => {
      mounted.result.current.bridge.handleChangeMainView('electronic');
      await flushMicrotasks(6);
    });
    expect(mounted.result.current.mainView).toBe('electronic');

    // 4. Switch back to Project A -> restores 3D view, dirty edit, and saved CAMERA_A (isFreshLoad: false)
    const cameraResetBeforeSwitch = mounted.result.current.editorSession.cameraResetKey;
    await act(async () => {
      const ok = await mounted.result.current.bridge.handleSwitchProject(projAId);
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.mainView).toBe('3d');
    expect(mounted.result.current.editorSession.editor.isDirty).toBe(true);
    expect(mounted.result.current.editorSession.consumePendingCameraState()).toEqual(CAMERA_A);
    // ADR-062: cameraResetKey did NOT bump on session restore (isFreshLoad: false)
    expect(mounted.result.current.editorSession.cameraResetKey).toBe(cameraResetBeforeSwitch);

    // Switch back to Project B -> restores 'electronic' view!
    await act(async () => {
      const ok = await mounted.result.current.bridge.handleSwitchProject(projBId);
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.mainView).toBe('electronic');

    // 5. Q2: Attempting to remove background dirty Project A opens in-app ModalShell instead of removing
    await act(async () => {
      const removedImmediately = await mounted.result.current.bridge.handleRemoveProject(projAId);
      expect(removedImmediately).toBe(false);
    });
    expect(mounted.result.current.modals.pendingRemoveProject).toEqual({
      projectId: projAId,
      projectName: 'ProjA',
      dirtyTabCount: 1,
    });
    expect(
      mounted.result.current.projectWorkspace.registeredProjects.some(
        (p) => p.projectId === projAId,
      ),
    ).toBe(true);

    // Canceling closes modal and keeps Project A intact
    await act(async () => {
      mounted.result.current.bridge.handleCancelRemoveProject();
    });
    expect(mounted.result.current.modals.pendingRemoveProject).toBeNull();

    // Confirming discards dirty snapshot and removes Project A
    await act(async () => {
      await mounted.result.current.bridge.handleRemoveProject(projAId);
    });
    expect(mounted.result.current.modals.pendingRemoveProject?.projectId).toBe(projAId);
    await act(async () => {
      mounted.result.current.bridge.handleConfirmRemoveProject();
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.modals.pendingRemoveProject).toBeNull();
    expect(
      mounted.result.current.projectWorkspace.registeredProjects.some(
        (p) => p.projectId === projAId,
      ),
    ).toBe(false);

    // 6. Removing clean active Project B removes immediately and restores '__standalone__' session (with its dirty edit!)
    await act(async () => {
      const removedB = await mounted.result.current.bridge.handleRemoveProject(projBId);
      expect(removedB).toBe(true);
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.projectWorkspace.activeProjectId).toBeNull();
    expect(mounted.result.current.mainView).toBe('3d');
    expect(mounted.result.current.editorSession.editor.isDirty).toBe(true);

    await mounted.unmount();
  });

  it('evicts outgoing project RAM electronic hot cache on handleSwitchProject and handleClearProjectCache (Phase 5)', async () => {
    const projectBackend = createMemoryProjectStorage();
    const initialTab = createDefaultWorkspaceTab();
    const NOOP = (): void => {};
    const evictHotCacheSpy = vi.fn((projectId: string): readonly string[] => [projectId]);

    const mounted = await renderHook(() => {
      const [mainView, setMainView] = useState<WorkspaceMainView>('3d');
      const [, setInfoNotice] = useState<string | null>(null);
      const viewportRef = useRef<ViewportCanvasHandle | null>(null);
      const modals = useWorkspaceModalControls();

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
        onParseError: NOOP,
        onOperationError: NOOP,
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
        onOperationError: NOOP,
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
        getTabLimitNotice: (max) => `Limit ${max}`,
      });

      const storageOpts = useMemo(() => ({ backend: projectBackend }), []);
      const projectWorkspace = useProjectWorkspace({ storageOptions: storageOpts });

      const electronicWorkspace = useElectronicWorkspace({
        projectIndex: projectWorkspace.projectIndex,
        readNodeFileText: projectWorkspace.readNodeFileText,
        readProjectFileTailText: projectWorkspace.readProjectFileTailText,
        openProjectFileStream: projectWorkspace.openProjectFileStream,
        resolveEffectiveElementColor: viewportState.resolveEffectiveElementColor,
        electronicGroups: projectWorkspace.electronicGroups,
        groupOverrides: projectWorkspace.groupOverrides,
        electronicCacheGuard: projectWorkspace.electronicCacheGuard,
        plotPrefsStorage: null,
      });

      const spiedElectronicWorkspace = useMemo(
        () => ({
          ...electronicWorkspace,
          evictHotCacheForProject: evictHotCacheSpy,
        }),
        [electronicWorkspace],
      );

      const bridge = useProjectElectronicBridge({
        mainView,
        setMainView,
        projectWorkspace,
        electronicWorkspace: spiedElectronicWorkspace,
        activeTreeNodeId: projectWorkspace.activeNodeId,
        activeTreeFilePath: null,
        activeWorkspaceTabItem: null,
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
        onOperationError: NOOP,
        onInfoNotice: setInfoNotice,
      });

      return { projectWorkspace, bridge };
    });

    await act(async () => {
      await flushMicrotasks(12);
    });

    await act(async () => {
      await mounted.result.current.bridge.handleImportProjectFolder([
        makeFolderFile('SwitchA/calcA/POSCAR', POSCAR_A),
      ]);
      await flushMicrotasks(12);
    });
    const projAId = mounted.result.current.projectWorkspace.activeProjectId!;

    await act(async () => {
      await mounted.result.current.bridge.handleImportProjectFolder([
        makeFolderFile('SwitchB/calcB/POSCAR', POSCAR_B),
      ]);
      await flushMicrotasks(12);
    });
    const projBId = mounted.result.current.projectWorkspace.activeProjectId!;
    evictHotCacheSpy.mockClear();

    // Switching from B -> A must evict outgoing project B from RAM electronic hot cache
    await act(async () => {
      const ok = await mounted.result.current.bridge.handleSwitchProject(projAId);
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });
    expect(evictHotCacheSpy).toHaveBeenCalledWith(projBId);

    // Clearing project A's cache must also evict project A from RAM hot cache
    evictHotCacheSpy.mockClear();
    await act(async () => {
      const cleared = await mounted.result.current.bridge.handleClearProjectCache(projAId);
      expect(cleared).toBe(true);
      await flushMicrotasks(12);
    });
    expect(evictHotCacheSpy).toHaveBeenCalledWith(projAId);

    await mounted.unmount();
  });
});
