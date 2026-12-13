import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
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
import { useI18n } from '../i18n';
import type { PendingLoadAction } from './useEditorSession';
import type { UseElectronicWorkspaceReturn } from './useElectronicWorkspace';
import type { FolderImportInput, UseProjectWorkspaceReturn } from './useProjectWorkspace';
import type { OpenProjectTabPayload, WorkspaceTabDisplayItem } from './useWorkspaceTabs';

export type WorkspaceMainView = '3d' | 'electronic';

export interface UseProjectElectronicBridgeOptions {
  readonly mainView: WorkspaceMainView;
  readonly setMainView: Dispatch<SetStateAction<WorkspaceMainView>>;
  readonly projectWorkspace: UseProjectWorkspaceReturn;
  readonly electronicWorkspace: UseElectronicWorkspaceReturn;
  readonly activeTreeNodeId: string | null;
  readonly activeTreeFilePath: string | null;
  readonly activeWorkspaceTabItem: WorkspaceTabDisplayItem | null;
  readonly tabItems: readonly WorkspaceTabDisplayItem[];
  readonly handleSwitchTab: (tabId: string) => void;
  readonly handleOpenProjectPinnedTab: (payload: OpenProjectTabPayload) => boolean;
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
  handleSwitchTab,
  handleOpenProjectPinnedTab,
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
    clearElectronicWorkspace,
  } = electronicWorkspace;

  const reloadStaleSeqRef = useRef<number>(0);
  const openNodeSeqRef = useRef<number>(0);
  const activeTabIdRef = useRef<string | null>(activeWorkspaceTabItem?.id ?? null);
  activeTabIdRef.current = activeWorkspaceTabItem?.id ?? null;

  useEffect(() => {
    return () => {
      reloadStaleSeqRef.current += 1;
      openNodeSeqRef.current += 1;
    };
  }, []);

  const finalizeProjectImport = useCallback(
    (index: ProjectIndex | null): boolean => {
      if (!index) return false;
      onCloseImportModal();
      revealProjectTreePanel();
      onInfoNotice(
        index.calculationCount > 0
          ? t('projectTree.importedNotice', {
              name: index.name,
              count: index.calculationCount,
            })
          : t('importModal.projectNoCalculations'),
      );
      return true;
    },
    [onCloseImportModal, revealProjectTreePanel, onInfoNotice, t],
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
    clearStaleActiveResourceForTarget,
    reloadActiveElectronic,
    loadProjectNodeStructure,
    activeWorkspaceTabItem,
    activeTreeFilePath,
    onOperationError,
    requestLoadAction,
    t,
  ]);

  const handleClearProject = useCallback(() => {
    reloadStaleSeqRef.current += 1;
    openNodeSeqRef.current += 1;
    onCloseFileViewer?.();
    void clearProject();
    if (electronicWorkspace.sourceMode === 'project') {
      clearElectronicWorkspace();
    }
    closeProjectTreePanels();
  }, [
    onCloseFileViewer,
    clearProject,
    electronicWorkspace.sourceMode,
    clearElectronicWorkspace,
    closeProjectTreePanels,
  ]);

  const handleSwitchProject = useCallback(
    async (projectId: string): Promise<boolean> => {
      if (projectId === projectWorkspace.activeProjectId) return true;
      reloadStaleSeqRef.current += 1;
      openNodeSeqRef.current += 1;
      onCloseFileViewer?.();
      onOperationError(null);
      const targetEntry = projectWorkspace.registeredProjects.find(
        (entry) => entry.projectId === projectId,
      );
      const ok = await switchProject(projectId);
      if (ok) {
        if (electronicWorkspace.sourceMode === 'project') {
          clearElectronicWorkspace();
        }
        onInfoNotice(
          t('projectTree.switchProjectNotice', {
            name: targetEntry?.name ?? projectId,
          }),
        );
      }
      return ok;
    },
    [
      projectWorkspace.activeProjectId,
      projectWorkspace.registeredProjects,
      onCloseFileViewer,
      onOperationError,
      switchProject,
      electronicWorkspace.sourceMode,
      clearElectronicWorkspace,
      onInfoNotice,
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
      onInfoNotice,
      t,
      projectName,
    ],
  );

  const handleRemoveProject = useCallback(
    async (projectId: string): Promise<boolean> => {
      const isActive = projectId === projectWorkspace.activeProjectId;
      const remainingCount = projectWorkspace.registeredProjects.filter(
        (entry) => entry.projectId !== projectId,
      ).length;
      const targetEntry = projectWorkspace.registeredProjects.find(
        (entry) => entry.projectId === projectId,
      );
      if (isActive) {
        reloadStaleSeqRef.current += 1;
        openNodeSeqRef.current += 1;
        onCloseFileViewer?.();
      }
      const ok = await removeProject(projectId);
      if (ok) {
        if (isActive && electronicWorkspace.sourceMode === 'project') {
          clearElectronicWorkspace();
        }
        if (remainingCount === 0) {
          closeProjectTreePanels();
        }
        onInfoNotice(
          t('projectTree.removeProjectDoneNotice', {
            name: targetEntry?.name ?? projectName,
          }),
        );
      }
      return ok;
    },
    [
      projectWorkspace.activeProjectId,
      projectWorkspace.registeredProjects,
      onCloseFileViewer,
      removeProject,
      electronicWorkspace.sourceMode,
      clearElectronicWorkspace,
      closeProjectTreePanels,
      onInfoNotice,
      t,
      projectName,
    ],
  );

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
      setMainView,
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

  return useMemo(
    () => ({
      electronicGapSummary,
      activeElectronicNodeIds,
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
      handleOpenProjectNode,
      handleOpenStructureNodeById,
      handleOpenStructureFileEntry,
      handleSelectElectronicGroupById,
      handleChangeMainView,
    }),
    [
      electronicGapSummary,
      activeElectronicNodeIds,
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
      handleOpenProjectNode,
      handleOpenStructureNodeById,
      handleOpenStructureFileEntry,
      handleSelectElectronicGroupById,
      handleChangeMainView,
    ],
  );
}
