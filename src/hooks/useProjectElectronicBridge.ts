import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import {
  applyManualGroupOverride,
  buildElectronicGroups,
  findElectronicGroupForStructureNode,
  findPrimaryStructureNodeForElectronicGroup,
  findProjectNodeById,
  type ElectronicGroup,
  type ElectronicGroupOverride,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type ProjectFileEntry,
  type ProjectIndex,
  type ProjectTreeNode,
} from '../project';
import type { ColorPaletteId, ThemeMode } from '../viewer';
import { useI18n } from '../i18n';
import {
  STANDALONE_PROJECT_SESSION_KEY,
  countDirtyTabsForProject,
  createFreshProjectSession,
  deleteProjectSession,
  hasBackgroundDirtyTabs,
  resolveProjectSessionKey,
  saveProjectSession,
  selectNextFallbackProjectId,
  syncColorPaletteAcrossProjectSessions,
  syncThemeAcrossProjectSessions,
  type PendingRemoveProjectInfo,
  type ProjectWorkspaceSession,
  type WorkspaceMainView,
} from './project/projectWorkspaceSessions';
import type { PendingLoadAction } from './useEditorSession';
import type { UseElectronicWorkspaceReturn } from './useElectronicWorkspace';
import type { FolderImportInput, UseProjectWorkspaceReturn } from './useProjectWorkspace';
import type { OpenProjectTabPayload, WorkspaceTabDisplayItem } from './useWorkspaceTabs';
import type { WorkspaceTabsState } from './workspaceTabs';

export type { WorkspaceMainView };

export interface UseProjectElectronicBridgeOptions {
  readonly mainView: WorkspaceMainView;
  readonly setMainView: Dispatch<SetStateAction<WorkspaceMainView>>;
  readonly projectWorkspace: UseProjectWorkspaceReturn;
  readonly electronicWorkspace: UseElectronicWorkspaceReturn;
  readonly activeTreeNodeId: string | null;
  readonly activeTreeFilePath: string | null;
  readonly activeWorkspaceTabItem: WorkspaceTabDisplayItem | null;
  readonly tabItems: readonly WorkspaceTabDisplayItem[];
  readonly tabsState: WorkspaceTabsState;
  readonly liveActive3DDirty: boolean;
  readonly theme: ThemeMode;
  readonly globalColorPalette: ColorPaletteId;
  readonly handleSwitchTab: (tabId: string) => void;
  readonly handleOpenProjectPinnedTab: (payload: OpenProjectTabPayload) => boolean;
  readonly captureWorkspaceTabsState: () => WorkspaceTabsState;
  readonly replaceWorkspaceTabsState: (
    nextState: WorkspaceTabsState,
    options?: {
      readonly isFreshLoad?: boolean;
      readonly infoNotice?: string | null;
    },
  ) => void;
  readonly pendingRemoveProject: PendingRemoveProjectInfo | null;
  readonly onOpenPendingRemoveProject: (info: PendingRemoveProjectInfo) => void;
  readonly onClosePendingRemoveProject: () => void;
  readonly onBackgroundDirtyChange?: (dirty: boolean) => void;
  readonly requestLoadAction: (action: PendingLoadAction) => void;
  readonly dismissInfoWarnings: () => void;
  readonly onCloseImportModal: () => void;
  readonly onCloseFileViewer?: () => void;
  readonly revealProjectTreePanel: () => void;
  readonly closeProjectTreePanels: () => void;
  readonly onOperationError: Dispatch<SetStateAction<string | null>>;
  readonly onInfoNotice: Dispatch<SetStateAction<string | null>>;
}

export function useProjectElectronicBridge({
  mainView,
  setMainView,
  projectWorkspace,
  electronicWorkspace,
  activeTreeNodeId,
  activeTreeFilePath,
  activeWorkspaceTabItem,
  tabItems,
  tabsState,
  liveActive3DDirty,
  theme,
  globalColorPalette,
  handleSwitchTab,
  handleOpenProjectPinnedTab,
  captureWorkspaceTabsState,
  replaceWorkspaceTabsState,
  pendingRemoveProject,
  onOpenPendingRemoveProject,
  onClosePendingRemoveProject,
  onBackgroundDirtyChange,
  requestLoadAction,
  dismissInfoWarnings,
  onCloseImportModal,
  onCloseFileViewer,
  revealProjectTreePanel,
  closeProjectTreePanels,
  onOperationError,
  onInfoNotice,
}: UseProjectElectronicBridgeOptions) {
  const { t } = useI18n();

  const {
    importProjectFromZip,
    importProjectFromFolder,
    importProjectFromDirectoryHandle,
    importProjectFromZipHandle,
    pickAndImportDirectoryHandle,
    pickAndImportZipHandle,
    switchProject,
    clearProjectCache,
    removeProject,
    reconnectHandle: reconnectProjectHandle,
    syncNow: syncProjectNow,
    clearStaleActiveResourceForTarget,
    setGroupOverride: setProjectGroupOverride,
    resetGroupOverride: resetProjectGroupOverride,
    loadNodeStructure: loadProjectNodeStructure,
    clearProject,
    setActiveNodeId: setProjectActiveNodeId,
  } = projectWorkspace;

  const {
    reloadActiveElectronic,
    loadElectronicFromProjectNode,
    loadElectronicFromGroup,
    switchElectronicTab,
    ensureActiveTabHydrated,
    captureTabsState: captureElectronicTabsState,
    restoreTabsState: restoreElectronicTabsState,
    evictHotCacheForProject,
    cancelBandUnfolding,
  } = electronicWorkspace;

  const reloadStaleSeqRef = useRef<number>(0);
  const openNodeSeqRef = useRef<number>(0);
  const projectSwitchSeqRef = useRef<number>(0);

  const activeTabIdRef = useRef<string | null>(activeWorkspaceTabItem?.id ?? null);
  activeTabIdRef.current = activeWorkspaceTabItem?.id ?? null;

  const mainViewRef = useRef<WorkspaceMainView>(mainView);
  mainViewRef.current = mainView;

  const tabsStateRef = useRef<WorkspaceTabsState>(tabsState);
  tabsStateRef.current = tabsState;

  const liveActive3DDirtyRef = useRef<boolean>(liveActive3DDirty);
  liveActive3DDirtyRef.current = liveActive3DDirty;

  const themeRef = useRef<ThemeMode>(theme);
  themeRef.current = theme;

  const globalColorPaletteRef = useRef<ColorPaletteId>(globalColorPalette);
  globalColorPaletteRef.current = globalColorPalette;

  const pendingRemoveProjectRef = useRef<PendingRemoveProjectInfo | null>(pendingRemoveProject);
  pendingRemoveProjectRef.current = pendingRemoveProject;

  /** Per-project in-memory workspace snapshots (keyed by projectId or '__standalone__'). */
  const sessionsMapRef = useRef<Map<string, ProjectWorkspaceSession>>(new Map());
  const activeSessionKeyRef = useRef<string>(STANDALONE_PROJECT_SESSION_KEY);
  const [sessionRevision, setSessionRevision] = useState<number>(0);

  useEffect(() => {
    return () => {
      reloadStaleSeqRef.current += 1;
      openNodeSeqRef.current += 1;
      projectSwitchSeqRef.current += 1;
    };
  }, []);

  // Bind initial hydrated project ID to the active session slot without disturbing live tabs.
  useEffect(() => {
    if (projectWorkspace.isHydrating) return;
    if (
      projectWorkspace.activeProjectId &&
      sessionsMapRef.current.size === 0 &&
      activeSessionKeyRef.current === STANDALONE_PROJECT_SESSION_KEY
    ) {
      activeSessionKeyRef.current = resolveProjectSessionKey(projectWorkspace.activeProjectId);
    }
  }, [projectWorkspace.isHydrating, projectWorkspace.activeProjectId]);

  // Synchronize cross-project background dirty status to App/useWorkspaceTabs beforeunload guard (ADR-066).
  useEffect(() => {
    const backgroundDirty = hasBackgroundDirtyTabs(
      sessionsMapRef.current,
      activeSessionKeyRef.current,
    );
    onBackgroundDirtyChange?.(backgroundDirty);
  }, [sessionRevision, onBackgroundDirtyChange]);

  const captureActiveSession = useCallback(
    (projectKey: string): ProjectWorkspaceSession => ({
      projectKey: resolveProjectSessionKey(projectKey),
      tabs3D: captureWorkspaceTabsState(),
      tabsElectronic: captureElectronicTabsState(),
      activeCanvasView: mainViewRef.current,
    }),
    [captureWorkspaceTabsState, captureElectronicTabsState],
  );

  const activateSessionForKey = useCallback(
    (
      targetKey: string,
      options?: {
        readonly infoNotice?: string | null;
      },
    ) => {
      const resolvedKey = resolveProjectSessionKey(targetKey);
      const existing = sessionsMapRef.current.get(resolvedKey);
      const nextSession =
        existing ??
        createFreshProjectSession(resolvedKey, {
          theme: themeRef.current,
          colorPalette: globalColorPaletteRef.current,
        });

      activeSessionKeyRef.current = resolvedKey;
      replaceWorkspaceTabsState(nextSession.tabs3D, {
        isFreshLoad: false,
      });
      if (options?.infoNotice) {
        onInfoNotice(options.infoNotice);
      }
      restoreElectronicTabsState(nextSession.tabsElectronic, {
        autoHydrateActive: nextSession.activeCanvasView === 'electronic',
      });
      setMainView(nextSession.activeCanvasView);
      setSessionRevision((prev) => prev + 1);
    },
    [replaceWorkspaceTabsState, onInfoNotice, restoreElectronicTabsState, setMainView],
  );

  const syncThemeAcrossSessions = useCallback((nextTheme: ThemeMode) => {
    sessionsMapRef.current = syncThemeAcrossProjectSessions(
      sessionsMapRef.current,
      nextTheme,
      activeSessionKeyRef.current,
    );
  }, []);

  const syncColorPaletteAcrossSessions = useCallback((nextPalette: ColorPaletteId) => {
    sessionsMapRef.current = syncColorPaletteAcrossProjectSessions(
      sessionsMapRef.current,
      nextPalette,
      activeSessionKeyRef.current,
    );
  }, []);

  const finalizeProjectImport = useCallback(
    (index: ProjectIndex | null): boolean => {
      if (!index) return false;
      onCloseImportModal();
      revealProjectTreePanel();

      const importNotice =
        index.calculationCount > 0
          ? t('projectTree.importedNotice', {
              name: index.name,
              count: index.calculationCount,
            })
          : t('importModal.projectNoCalculations');

      const outgoingKey = activeSessionKeyRef.current;
      const nextKey = resolveProjectSessionKey(index.id);
      if (nextKey !== outgoingKey) {
        cancelBandUnfolding?.();
        const outgoingSnapshot = captureActiveSession(outgoingKey);
        sessionsMapRef.current = saveProjectSession(sessionsMapRef.current, outgoingSnapshot);
        activateSessionForKey(nextKey, { infoNotice: importNotice });
      } else {
        onInfoNotice(importNotice);
      }
      return true;
    },
    [
      onCloseImportModal,
      revealProjectTreePanel,
      t,
      cancelBandUnfolding,
      captureActiveSession,
      activateSessionForKey,
      onInfoNotice,
    ],
  );

  const handleImportProjectZip = useCallback(
    async (file: File): Promise<boolean> => {
      onOperationError(null);
      const index = await importProjectFromZip(file);
      return finalizeProjectImport(index);
    },
    [onOperationError, importProjectFromZip, finalizeProjectImport],
  );

  const handleImportProjectFolder = useCallback(
    async (input: FolderImportInput): Promise<boolean> => {
      onOperationError(null);
      const index = await importProjectFromFolder(input);
      return finalizeProjectImport(index);
    },
    [onOperationError, importProjectFromFolder, finalizeProjectImport],
  );

  const handleImportProjectDirectoryHandle = useCallback(
    async (dirHandle: FileSystemDirectoryHandleLike): Promise<boolean> => {
      onOperationError(null);
      const index = await importProjectFromDirectoryHandle(dirHandle);
      return finalizeProjectImport(index);
    },
    [onOperationError, importProjectFromDirectoryHandle, finalizeProjectImport],
  );

  const handleImportProjectZipHandle = useCallback(
    async (fileHandle: FileSystemFileHandleLike): Promise<boolean> => {
      onOperationError(null);
      const index = await importProjectFromZipHandle(fileHandle);
      return finalizeProjectImport(index);
    },
    [onOperationError, importProjectFromZipHandle, finalizeProjectImport],
  );

  const handlePickProjectDirectoryHandle = useCallback(async (): Promise<boolean> => {
    onOperationError(null);
    const index = await pickAndImportDirectoryHandle();
    return finalizeProjectImport(index);
  }, [onOperationError, pickAndImportDirectoryHandle, finalizeProjectImport]);

  const handlePickProjectZipHandle = useCallback(async (): Promise<boolean> => {
    onOperationError(null);
    const index = await pickAndImportZipHandle();
    return finalizeProjectImport(index);
  }, [onOperationError, pickAndImportZipHandle, finalizeProjectImport]);

  const projectName = projectWorkspace.projectIndex?.name ?? '';

  const handleReconnectHandle = useCallback(async (): Promise<boolean> => {
    let superseded = false;
    const ok = await reconnectProjectHandle({
      onSuperseded: () => {
        superseded = true;
      },
    });
    if (ok) {
      onInfoNotice(
        t('projectTree.reconnectSuccessNotice', {
          name: projectName,
        }),
      );
    } else if (!superseded) {
      onInfoNotice(t('projectTree.reconnectFailedNotice'));
    }
    return ok;
  }, [reconnectProjectHandle, projectName, onInfoNotice, t]);

  const handleSyncNow = useCallback(async () => {
    const event = await syncProjectNow();
    if (!event) return;
    const totalChanged =
      event.diff.addedPaths.length +
      event.diff.modifiedPaths.length +
      event.diff.removedPaths.length;
    if (totalChanged > 0) {
      onInfoNotice(
        t('projectTree.syncCompletedChanges', {
          added: event.diff.addedPaths.length,
          updated: event.diff.modifiedPaths.length,
          removed: event.diff.removedPaths.length,
        }),
      );
    } else {
      onInfoNotice(t('projectTree.syncUpToDate'));
    }
  }, [syncProjectNow, onInfoNotice, t]);

  const handleReconnectForElectronic = useCallback(async () => {
    const ok = await handleReconnectHandle();
    if (ok) {
      void reloadActiveElectronic();
    }
  }, [handleReconnectHandle, reloadActiveElectronic]);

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
      openNodeSeqRef.current += 1;
      dismissInfoWarnings();
      setMainView('electronic');
      clearStaleActiveResourceForTarget('electronic');
      void loadElectronicFromProjectNode(node.id);
    },
    [
      dismissInfoWarnings,
      setMainView,
      clearStaleActiveResourceForTarget,
      loadElectronicFromProjectNode,
    ],
  );

  const handleSelectElectronicGroup = useCallback(
    (group: ElectronicGroup) => {
      openNodeSeqRef.current += 1;
      dismissInfoWarnings();
      setMainView('electronic');
      clearStaleActiveResourceForTarget('electronic');
      void loadElectronicFromGroup(group);
    },
    [
      dismissInfoWarnings,
      setMainView,
      clearStaleActiveResourceForTarget,
      loadElectronicFromGroup,
    ],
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
            ignoreStoredOverride: true,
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
            ignoreStoredOverride: true,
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

    const seq = ++reloadStaleSeqRef.current;

    if (stale.target === 'electronic') {
      cancelBandUnfolding?.();
      clearStaleActiveResourceForTarget('electronic');
      await reloadActiveElectronic();
      return;
    }

    const expectedTabId = activeTabIdRef.current;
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
    if (seq !== reloadStaleSeqRef.current || activeTabIdRef.current !== expectedTabId) {
      return;
    }
    clearStaleActiveResourceForTarget('structure');
    if (!loaded.ok) {
      onOperationError(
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
    cancelBandUnfolding,
    clearStaleActiveResourceForTarget,
    reloadActiveElectronic,
    loadProjectNodeStructure,
    activeWorkspaceTabItem,
    activeTreeFilePath,
    onOperationError,
    requestLoadAction,
    t,
  ]);

  const handleSwitchProject = useCallback(
    async (projectId: string): Promise<boolean> => {
      const previousProjectId = projectWorkspace.activeProjectId;
      if (projectId === previousProjectId) return true;
      const seq = ++projectSwitchSeqRef.current;
      reloadStaleSeqRef.current += 1;
      openNodeSeqRef.current += 1;
      cancelBandUnfolding?.();
      onCloseFileViewer?.();
      onOperationError(null);

      // Save outgoing project snapshot (including live camera, 3D tabs, electronic tabs, and active view)
      const outgoingKey = activeSessionKeyRef.current;
      const outgoingSnapshot = captureActiveSession(outgoingKey);
      sessionsMapRef.current = saveProjectSession(sessionsMapRef.current, outgoingSnapshot);

      const targetEntry = projectWorkspace.registeredProjects.find(
        (entry) => entry.projectId === projectId,
      );
      const ok = await switchProject(projectId);
      if (seq !== projectSwitchSeqRef.current) return false;
      if (!ok) {
        setSessionRevision((prev) => prev + 1);
        return false;
      }

      // Release outgoing project's heavy RAM electronic hot cache while preserving IDB cache
      if (previousProjectId && previousProjectId !== projectId) {
        evictHotCacheForProject(previousProjectId);
      }

      const switchNotice = t('projectTree.switchProjectNotice', {
        name: targetEntry?.name ?? projectId,
      });
      activateSessionForKey(resolveProjectSessionKey(projectId), {
        infoNotice: switchNotice,
      });
      return true;
    },
    [
      projectWorkspace.activeProjectId,
      projectWorkspace.registeredProjects,
      cancelBandUnfolding,
      onCloseFileViewer,
      onOperationError,
      captureActiveSession,
      switchProject,
      evictHotCacheForProject,
      activateSessionForKey,
      t,
    ],
  );

  const handleClearProjectCache = useCallback(
    async (projectId: string): Promise<boolean> => {
      const targetEntry = projectWorkspace.registeredProjects.find(
        (entry) => entry.projectId === projectId,
      );
      const ok = await clearProjectCache(projectId);
      if (ok) {
        evictHotCacheForProject(projectId);
        onInfoNotice(
          t('projectTree.clearCacheDoneNotice', {
            name: targetEntry?.name ?? projectName,
          }),
        );
      }
      return ok;
    },
    [
      projectWorkspace.registeredProjects,
      clearProjectCache,
      evictHotCacheForProject,
      onInfoNotice,
      t,
      projectName,
    ],
  );

  const executeRemoveProject = useCallback(
    async (projectId: string, displayName: string): Promise<boolean> => {
      const isActive = projectId === projectWorkspace.activeProjectId;
      const nextFallbackProjectId = selectNextFallbackProjectId(
        projectWorkspace.registeredProjects,
        projectId,
      );

      if (isActive) {
        projectSwitchSeqRef.current += 1;
        reloadStaleSeqRef.current += 1;
        openNodeSeqRef.current += 1;
        cancelBandUnfolding?.();
        onCloseFileViewer?.();
      }

      const ok = await removeProject(projectId);
      if (!ok) return false;

      // Drop removed project's workspace snapshot and RAM electronic hot cache
      sessionsMapRef.current = deleteProjectSession(sessionsMapRef.current, projectId);
      evictHotCacheForProject(projectId);

      const removedNotice = t('projectTree.removeProjectDoneNotice', {
        name: displayName,
      });

      if (isActive) {
        const nextSessionKey = nextFallbackProjectId
          ? resolveProjectSessionKey(nextFallbackProjectId)
          : STANDALONE_PROJECT_SESSION_KEY;
        activateSessionForKey(nextSessionKey, { infoNotice: removedNotice });
        if (!nextFallbackProjectId) {
          closeProjectTreePanels();
        }
      } else {
        setSessionRevision((prev) => prev + 1);
        onInfoNotice(removedNotice);
      }
      return true;
    },
    [
      projectWorkspace.activeProjectId,
      projectWorkspace.registeredProjects,
      cancelBandUnfolding,
      onCloseFileViewer,
      removeProject,
      evictHotCacheForProject,
      activateSessionForKey,
      closeProjectTreePanels,
      onInfoNotice,
      t,
    ],
  );

  const handleRemoveProject = useCallback(
    async (projectId: string): Promise<boolean> => {
      const targetEntry = projectWorkspace.registeredProjects.find(
        (entry) => entry.projectId === projectId,
      );
      const displayName =
        targetEntry?.name ??
        (projectId === projectWorkspace.activeProjectId ? projectName : projectId);

      const dirtyTabCount = countDirtyTabsForProject(
        sessionsMapRef.current,
        projectId,
        activeSessionKeyRef.current,
        tabsStateRef.current,
        liveActive3DDirtyRef.current,
      );
      if (dirtyTabCount > 0) {
        onOpenPendingRemoveProject({
          projectId,
          projectName: displayName,
          dirtyTabCount,
        });
        return false;
      }

      return executeRemoveProject(projectId, displayName);
    },
    [
      projectWorkspace.registeredProjects,
      projectWorkspace.activeProjectId,
      projectName,
      onOpenPendingRemoveProject,
      executeRemoveProject,
    ],
  );

  const handleConfirmRemoveProject = useCallback(() => {
    const pending = pendingRemoveProjectRef.current;
    if (!pending) return;
    onClosePendingRemoveProject();
    void executeRemoveProject(pending.projectId, pending.projectName);
  }, [onClosePendingRemoveProject, executeRemoveProject]);

  const handleCancelRemoveProject = useCallback(() => {
    onClosePendingRemoveProject();
  }, [onClosePendingRemoveProject]);

  const handleClearProject = useCallback(() => {
    const activeId =
      projectWorkspace.activeProjectId ?? projectWorkspace.projectIndex?.id ?? null;
    if (activeId) {
      void handleRemoveProject(activeId);
      return;
    }
    reloadStaleSeqRef.current += 1;
    openNodeSeqRef.current += 1;
    cancelBandUnfolding?.();
    onCloseFileViewer?.();
    void clearProject();
    closeProjectTreePanels();
  }, [
    projectWorkspace.activeProjectId,
    projectWorkspace.projectIndex?.id,
    handleRemoveProject,
    cancelBandUnfolding,
    onCloseFileViewer,
    clearProject,
    closeProjectTreePanels,
  ]);

  const handleOpenProjectNode = useCallback(
    async (node: ProjectTreeNode, overrideFilePath?: string) => {
      const seq = ++openNodeSeqRef.current;
      onOperationError(null);
      const loaded = await loadProjectNodeStructure(node.id, overrideFilePath);
      if (seq !== openNodeSeqRef.current) return;
      if (!loaded.ok) {
        onOperationError(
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
    [
      onOperationError,
      loadProjectNodeStructure,
      handleOpenProjectPinnedTab,
      setProjectActiveNodeId,
      setMainView,
      t,
    ],
  );

  const handleOpenStructureNodeById = useCallback(
    async (nodeId: string, overrideFilePath?: string) => {
      const index = projectWorkspace.projectIndex;
      if (!index) return;
      const node = findProjectNodeById(index.rootNodes, nodeId);
      if (!node) return;
      await handleOpenProjectNode(node, overrideFilePath);
    },
    [projectWorkspace.projectIndex, handleOpenProjectNode],
  );

  const handleOpenStructureFileEntry = useCallback(
    async (fileEntry: ProjectFileEntry): Promise<boolean> => {
      const index = projectWorkspace.projectIndex;
      if (!index) return false;
      const lastSlash = fileEntry.relativePath.lastIndexOf('/');
      const parentNodeId =
        lastSlash >= 0 ? fileEntry.relativePath.slice(0, lastSlash) : '.';
      let targetNode = findProjectNodeById(index.rootNodes, parentNodeId);
      if (!targetNode || !targetNode.calculation) {
        const findContaining = (
          nodes: readonly ProjectTreeNode[],
        ): ProjectTreeNode | null => {
          for (const node of nodes) {
            if (
              node.calculation?.files.some(
                (f) => f.relativePath === fileEntry.relativePath,
              )
            ) {
              return node;
            }
            if (node.children.length > 0) {
              const nested = findContaining(node.children);
              if (nested) return nested;
            }
          }
          return null;
        };
        targetNode = findContaining(index.rootNodes);
      }
      if (!targetNode) return false;
      await handleOpenProjectNode(targetNode, fileEntry.relativePath);
      return true;
    },
    [projectWorkspace.projectIndex, handleOpenProjectNode],
  );

  const handleSelectElectronicGroupById = useCallback(
    (groupId: string) => {
      const group = projectWorkspace.electronicGroups.find((g) => g.id === groupId);
      if (!group) return;
      handleSelectElectronicGroup(group);
    },
    [projectWorkspace.electronicGroups, handleSelectElectronicGroup],
  );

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
    (nextView: WorkspaceMainView) => {
      if (nextView === 'electronic') {
        openNodeSeqRef.current += 1;
      }
      if (nextView === mainView) return;
      const index = projectWorkspace.projectIndex;

      if (nextView === 'electronic') {
        dismissInfoWarnings();
        setMainView('electronic');
        if (!index) {
          void ensureActiveTabHydrated();
          return;
        }
        const matchedGroup = findElectronicGroupForStructureNode(
          projectWorkspace.electronicGroups,
          index,
          activeTreeNodeId,
        );
        if (!matchedGroup) {
          void ensureActiveTabHydrated();
          return;
        }
        const existingTab = electronicWorkspace.electronicTabs.find(
          (tab) =>
            tab.sourceMode === 'project' &&
            tab.projectId === index.id &&
            tab.groupId === matchedGroup.id,
        );
        if (existingTab) {
          if (existingTab.id !== electronicWorkspace.activeElectronicTabId) {
            void switchElectronicTab(existingTab.id);
          } else {
            void ensureActiveTabHydrated();
          }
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
      setMainView,
      projectWorkspace.projectIndex,
      projectWorkspace.electronicGroups,
      clearStaleActiveResourceForTarget,
      activeTreeNodeId,
      electronicWorkspace.electronicTabs,
      electronicWorkspace.activeElectronicTabId,
      electronicWorkspace.activeGroup,
      electronicWorkspace.groupId,
      switchElectronicTab,
      ensureActiveTabHydrated,
      loadElectronicFromGroup,
      tabItems,
      handleSwitchTab,
      handleOpenProjectNode,
    ],
  );

  return useMemo(
    () => ({
      electronicGapSummary,
      activeElectronicNodeIds,
      syncThemeAcrossSessions,
      syncColorPaletteAcrossSessions,
      handleImportProjectZip,
      handleImportProjectFolder,
      handleImportProjectDirectoryHandle,
      handleImportProjectZipHandle,
      handlePickProjectDirectoryHandle,
      handlePickProjectZipHandle,
      handleReconnectHandle,
      handleSyncNow,
      handleReconnectForElectronic,
      handlePlotElectronicNode,
      handleSelectElectronicGroup,
      handleSetGroupOverride,
      handleResetGroupOverride,
      handleReloadStaleResource,
      handleClearProject,
      handleSwitchProject,
      handleClearProjectCache,
      handleRemoveProject,
      handleConfirmRemoveProject,
      handleCancelRemoveProject,
      handleOpenProjectNode,
      handleOpenStructureNodeById,
      handleOpenStructureFileEntry,
      handleSelectElectronicGroupById,
      handleChangeMainView,
    }),
    [
      electronicGapSummary,
      activeElectronicNodeIds,
      syncThemeAcrossSessions,
      syncColorPaletteAcrossSessions,
      handleImportProjectZip,
      handleImportProjectFolder,
      handleImportProjectDirectoryHandle,
      handleImportProjectZipHandle,
      handlePickProjectDirectoryHandle,
      handlePickProjectZipHandle,
      handleReconnectHandle,
      handleSyncNow,
      handleReconnectForElectronic,
      handlePlotElectronicNode,
      handleSelectElectronicGroup,
      handleSetGroupOverride,
      handleResetGroupOverride,
      handleReloadStaleResource,
      handleClearProject,
      handleSwitchProject,
      handleClearProjectCache,
      handleRemoveProject,
      handleConfirmRemoveProject,
      handleCancelRemoveProject,
      handleOpenProjectNode,
      handleOpenStructureNodeById,
      handleOpenStructureFileEntry,
      handleSelectElectronicGroupById,
      handleChangeMainView,
    ],
  );
}
