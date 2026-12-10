import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import type { ProjectImportProgress, ProjectTreeMode } from '../hooks';
import { useI18n } from '../i18n';
import {
  isWithinDrawerEdgeGuard,
  useExitPresence,
  useReducedMotion,
  useSwipeDismissDrawer,
} from '../motion';
import { supportsWebkitDirectoryInput } from '../platform';
import type {
  DirectoryScanProgress,
  ElectronicGroup,
  HandlePermissionState,
  LiveSyncEngineMode,
  PersistedHandleKind,
  ProjectCacheWarningCode,
  ProjectFilterMode,
  ProjectIndex,
  ProjectTreeNode,
} from '../project';
import type { MainCanvasView } from './AppHeader';
import { ProjectConnectionBar } from './project/ProjectConnectionBar';
import { ProjectElectronicGroupList } from './project/ProjectElectronicGroupList';
import { ProjectTreeFileView } from './project/ProjectTreeFileView';
import { SegmentedControl, type SegmentedControlOption } from './ui';

type ProjectSidebarView = 'files' | 'electronic';

export interface ProjectTreeLayoutSlice {
  readonly mode: ProjectTreeMode;
  readonly open: boolean;
  readonly onCloseOverlay: () => void;
  readonly supportsHoverReveal?: boolean;
  readonly useTouchTargetSizing?: boolean;
  readonly mainView?: MainCanvasView;
}

export interface ProjectTreeDataSlice {
  readonly projectIndex: ProjectIndex | null;
  readonly filteredRootNodes: readonly ProjectTreeNode[];
  readonly importProgress: ProjectImportProgress;
  readonly storageWarnings: readonly ProjectCacheWarningCode[];
  readonly searchQuery: string;
  readonly filterMode: ProjectFilterMode;
  readonly expandedNodeIds: ReadonlySet<string>;
  readonly activeNodeId: string | null;
  readonly activeFilePath: string | null;
  readonly selectedNodeIds: ReadonlySet<string>;
  readonly projectReferenceNodeId: string | null;
  readonly onChangeSearchQuery: (query: string) => void;
  readonly onChangeFilterMode: (mode: ProjectFilterMode) => void;
  readonly onToggleNodeExpanded: (nodeId: string) => void;
  readonly onSetNodeExpanded: (nodeId: string, expanded: boolean) => void;
  readonly onToggleNodeSelected: (nodeId: string) => void;
  readonly onSelectNodesByFolderName: (folderName: string) => void;
  readonly onClearNodeSelection: () => void;
  readonly onSetReferenceNodeId: (nodeId: string | null) => void;
  readonly onOpenNodePinned: (node: ProjectTreeNode) => void;
  readonly onOpenNodeStructureFile: (node: ProjectTreeNode, filePath: string) => void;
  readonly onImportZipFile: (file: File) => void;
  readonly onImportFolderFiles: (files: FileList) => void;
  readonly onClearProject: () => void;
  readonly onOpenBatchAnalysis?: () => void;
}

export interface ProjectTreeElectronicSlice {
  readonly electronicGroups?: readonly ElectronicGroup[];
  readonly activeElectronicGroupId?: string | null;
  readonly activeElectronicNodeIds?: ReadonlySet<string>;
  readonly onPlotElectronicNode?: (node: ProjectTreeNode) => void;
  readonly onSelectElectronicGroup?: (group: ElectronicGroup) => void;
}

export interface ProjectTreeLiveSyncSlice {
  readonly supportsDirectoryHandle?: boolean;
  readonly supportsFileHandle?: boolean;
  readonly mountedHandleKind?: PersistedHandleKind | null;
  readonly handlePermission?: HandlePermissionState;
  readonly syncEngineMode?: LiveSyncEngineMode;
  readonly isSyncing?: boolean;
  readonly syncProgress?: DirectoryScanProgress | null;
  readonly onSyncNow?: () => void;
  readonly onReconnectHandle?: () => void;
  readonly onPickDirectoryHandle?: () => void;
  readonly onPickZipHandle?: () => void;
}

export interface ProjectTreeSidebarProps {
  readonly layout: ProjectTreeLayoutSlice;
  readonly tree: ProjectTreeDataSlice;
  readonly electronic: ProjectTreeElectronicSlice;
  readonly liveSync: ProjectTreeLiveSyncSlice;
}

const EMPTY_ELECTRONIC_GROUPS: readonly ElectronicGroup[] = [];

export const ProjectTreeSidebar = memo(function ProjectTreeSidebar({
  layout,
  tree,
  electronic,
  liveSync,
}: ProjectTreeSidebarProps) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();

  const {
    mode,
    open,
    onCloseOverlay,
    supportsHoverReveal = true,
    useTouchTargetSizing = false,
    mainView = '3d',
  } = layout;

  const {
    projectIndex,
    filteredRootNodes,
    importProgress,
    storageWarnings,
    searchQuery,
    filterMode,
    expandedNodeIds,
    activeNodeId,
    activeFilePath,
    selectedNodeIds,
    projectReferenceNodeId,
    onChangeSearchQuery,
    onChangeFilterMode,
    onToggleNodeExpanded,
    onSetNodeExpanded,
    onToggleNodeSelected,
    onSelectNodesByFolderName,
    onClearNodeSelection,
    onSetReferenceNodeId,
    onOpenNodePinned,
    onOpenNodeStructureFile,
    onImportZipFile,
    onImportFolderFiles,
    onClearProject,
    onOpenBatchAnalysis,
  } = tree;

  const {
    electronicGroups = EMPTY_ELECTRONIC_GROUPS,
    activeElectronicGroupId = null,
    activeElectronicNodeIds,
    onPlotElectronicNode,
    onSelectElectronicGroup,
  } = electronic;

  const {
    supportsDirectoryHandle = false,
    supportsFileHandle = false,
    mountedHandleKind = null,
    handlePermission = 'none',
    syncEngineMode = 'inactive',
    isSyncing = false,
    syncProgress = null,
    onSyncNow,
    onReconnectHandle,
    onPickDirectoryHandle,
    onPickZipHandle,
  } = liveSync;

  const [batchMode, setBatchMode] = useState(false);
  const [sidebarView, setSidebarView] = useState<ProjectSidebarView>(() =>
    mainView === 'electronic' ? 'electronic' : 'files',
  );
  const [electronicSearch, setElectronicSearch] = useState('');
  const [showAuxiliaryGroups, setShowAuxiliaryGroups] = useState(false);
  const [mobileEntered, setMobileEntered] = useState(false);

  const prevMainViewRef = useRef<MainCanvasView>(mainView);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const folderSupport = useMemo(() => supportsWebkitDirectoryInput(), []);
  const canOpenFolder = supportsDirectoryHandle || folderSupport;

  // Auto-switch sidebar tab to Electronic when entering Band & DOS view while preserving manual switch-back
  useEffect(() => {
    if (mainView === 'electronic' && prevMainViewRef.current !== 'electronic') {
      setSidebarView('electronic');
    }
    prevMainViewRef.current = mainView;
  }, [mainView]);

  // Configure non-standard webkitdirectory attribute imperatively (unfiltered file inputs)
  useEffect(() => {
    const input = folderInputRef.current;
    if (!input || !folderSupport) return;
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
  }, [folderSupport, projectIndex]);

  // Reset batch mode and electronic search when project is cleared
  useEffect(() => {
    if (!projectIndex) {
      setBatchMode(false);
      setElectronicSearch('');
      setShowAuxiliaryGroups(false);
    }
  }, [projectIndex]);

  const isOverlayMode = mode === 'overlay-drawer';

  // Overlay slide-over drawer presence & GPU entrance synchronization
  const overlayDrawerPresent = useExitPresence(
    isOverlayMode && open,
    reducedMotion ? 0 : 150,
  );
  const swipeDrawer = useSwipeDismissDrawer({
    enabled: isOverlayMode,
    open,
    side: 'left',
    onClose: onCloseOverlay,
  });

  useEffect(() => {
    if (!isOverlayMode || !open) {
      setMobileEntered(false);
      return;
    }
    if (reducedMotion) {
      setMobileEntered(true);
      return;
    }
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setMobileEntered(true);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [isOverlayMode, open, reducedMotion]);

  // Close overlay drawer on Escape
  useEffect(() => {
    if (!isOverlayMode || !open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseOverlay();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOverlayMode, open, onCloseOverlay]);

  const handleZipInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) {
        onImportZipFile(file);
      }
    },
    [onImportZipFile],
  );

  const handleFolderInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (files && files.length > 0) {
        onImportFolderFiles(files);
      }
      e.target.value = '';
    },
    [onImportFolderFiles],
  );

  const handleOpenZipAction = useCallback(() => {
    if (supportsFileHandle && onPickZipHandle) {
      onPickZipHandle();
      return;
    }
    zipInputRef.current?.click();
  }, [supportsFileHandle, onPickZipHandle]);

  const handleOpenFolderAction = useCallback(() => {
    if (supportsDirectoryHandle && onPickDirectoryHandle) {
      onPickDirectoryHandle();
      return;
    }
    folderInputRef.current?.click();
  }, [supportsDirectoryHandle, onPickDirectoryHandle]);

  const handleToggleBatchMode = useCallback(() => {
    setBatchMode((prev) => !prev);
  }, []);

  const sidebarViewOptions = useMemo<readonly SegmentedControlOption<ProjectSidebarView>[]>(
    () => [
      { value: 'files', label: t('projectTree.viewFiles') },
      { value: 'electronic', label: t('projectTree.viewElectronic') },
    ],
    [t],
  );

  const handleScrimClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (typeof window !== 'undefined') {
      if (isWithinDrawerEdgeGuard(event.clientX, window.innerWidth, 'left')) {
        return;
      }
    }
    onCloseOverlay();
  };

  const sidebarContent = (
    <div className="flex h-full min-h-0 flex-col bg-[var(--color-surface)] text-[var(--color-text)]">
      {/* Intentionally unfiltered file inputs to support extensionless VASP files */}
      <input
        ref={zipInputRef}
        type="file"
        aria-label={t('importModal.projectZipInputAria')}
        onChange={handleZipInputChange}
        className="sr-only"
      />
      {folderSupport && (
        <input
          ref={folderInputRef}
          type="file"
          multiple
          aria-label={t('importModal.projectFolderInputAria')}
          onChange={handleFolderInputChange}
          className="sr-only"
        />
      )}

      <ProjectConnectionBar
        projectIndex={projectIndex}
        importProgress={importProgress}
        storageWarnings={storageWarnings}
        isOverlayMode={isOverlayMode}
        useTouchTargetSizing={useTouchTargetSizing}
        canOpenFolder={canOpenFolder}
        supportsDirectoryHandle={supportsDirectoryHandle}
        mountedHandleKind={mountedHandleKind}
        handlePermission={handlePermission}
        syncEngineMode={syncEngineMode}
        isSyncing={isSyncing}
        syncProgress={syncProgress}
        onOpenZipAction={handleOpenZipAction}
        onOpenFolderAction={handleOpenFolderAction}
        onClearProject={onClearProject}
        onCloseOverlay={onCloseOverlay}
        onSyncNow={onSyncNow}
        onReconnectHandle={onReconnectHandle}
      />

      {/* Loaded Project Dual View (Files / Electronic Groups) */}
      {projectIndex && (
        <>
          <div className="shrink-0 border-b border-[var(--color-border)] px-3 py-2">
            <SegmentedControl
              options={sidebarViewOptions}
              value={sidebarView}
              onChange={setSidebarView}
              ariaLabel={t('projectTree.viewSwitchAria')}
              size="sm"
              fullWidth
            />
          </div>

          {sidebarView === 'files' ? (
            <ProjectTreeFileView
              projectIndex={projectIndex}
              filteredRootNodes={filteredRootNodes}
              searchQuery={searchQuery}
              filterMode={filterMode}
              expandedNodeIds={expandedNodeIds}
              activeNodeId={activeNodeId}
              activeFilePath={activeFilePath}
              selectedNodeIds={selectedNodeIds}
              projectReferenceNodeId={projectReferenceNodeId}
              batchMode={batchMode}
              onToggleBatchMode={handleToggleBatchMode}
              isOverlayMode={isOverlayMode}
              mainView={mainView}
              activeElectronicGroupId={activeElectronicGroupId}
              activeElectronicNodeIds={activeElectronicNodeIds}
              supportsHoverReveal={supportsHoverReveal}
              useTouchTargetSizing={useTouchTargetSizing}
              onCloseOverlay={onCloseOverlay}
              onChangeSearchQuery={onChangeSearchQuery}
              onChangeFilterMode={onChangeFilterMode}
              onToggleNodeExpanded={onToggleNodeExpanded}
              onSetNodeExpanded={onSetNodeExpanded}
              onToggleNodeSelected={onToggleNodeSelected}
              onSelectNodesByFolderName={onSelectNodesByFolderName}
              onClearNodeSelection={onClearNodeSelection}
              onSetReferenceNodeId={onSetReferenceNodeId}
              onOpenNodePinned={onOpenNodePinned}
              onOpenNodeStructureFile={onOpenNodeStructureFile}
              onPlotElectronicNode={onPlotElectronicNode}
              onOpenBatchAnalysis={onOpenBatchAnalysis}
            />
          ) : (
            <ProjectElectronicGroupList
              electronicGroups={electronicGroups}
              activeElectronicGroupId={activeElectronicGroupId}
              electronicSearch={electronicSearch}
              showAuxiliaryGroups={showAuxiliaryGroups}
              isOverlayMode={isOverlayMode}
              onChangeElectronicSearch={setElectronicSearch}
              onChangeShowAuxiliaryGroups={setShowAuxiliaryGroups}
              onSelectElectronicGroup={onSelectElectronicGroup}
              onCloseOverlay={onCloseOverlay}
            />
          )}
        </>
      )}
    </div>
  );

  // Docked mode: collapsible 268px left rail with asymmetric 220ms/150ms width + GPU slide motion (zero md: visibility overrides)
  if (!isOverlayMode) {
    const dockedDurationClass = reducedMotion
      ? 'duration-0'
      : open
        ? 'duration-[220ms]'
        : 'duration-[150ms]';

    return (
      <div
        data-testid="project-tree-sidebar"
        data-project-tree-mode="docked"
        data-open={open ? 'true' : 'false'}
        aria-hidden={!open || undefined}
        inert={!open}
        className={`h-full shrink-0 overflow-hidden transition-[width] ${dockedDurationClass} [transition-timing-function:var(--ease-instrument)] ${
          open ? 'w-[268px]' : 'w-0'
        }`}
      >
        <aside
          aria-label={t('projectTree.panelAria')}
          className={`flex h-full w-[268px] flex-col bg-[var(--color-surface)] will-change-[transform,opacity] transition-[transform,opacity] ${dockedDurationClass} [transition-timing-function:var(--ease-instrument)] ${
            open
              ? 'border-r border-[var(--color-border)] [transform:translate3d(0,0,0)] opacity-100'
              : 'pointer-events-none border-r border-transparent [transform:translate3d(-100%,0,0)] opacity-0'
          }`}
        >
          {sidebarContent}
        </aside>
      </div>
    );
  }

  // Overlay drawer mode: GPU slide-over left drawer with asymmetric 220ms/150ms motion & edge-swipe guard
  if (!overlayDrawerPresent) return null;

  const drawerVisible = open && mobileEntered;
  const durationClass = reducedMotion
    ? 'duration-0'
    : drawerVisible
      ? 'duration-[220ms]'
      : 'duration-[150ms]';

  return (
    <div
      className="fixed inset-0 z-50 flex"
      role="dialog"
      aria-modal="true"
      aria-label={t('projectTree.drawerAria')}
      data-testid="project-tree-mobile-drawer"
      data-project-tree-mode="overlay-drawer"
      onPointerDown={swipeDrawer.onPointerDown}
      onPointerMove={swipeDrawer.onPointerMove}
      onPointerUp={swipeDrawer.onPointerUp}
      onPointerCancel={swipeDrawer.onPointerCancel}
      onClickCapture={swipeDrawer.onClickCapture}
    >
      {/* Scrim backdrop (supports both tap-to-close and left-swipe dismiss) */}
      <div
        ref={swipeDrawer.scrimRef}
        aria-hidden="true"
        onClick={handleScrimClick}
        className={`fixed inset-0 touch-none bg-black/40 transition-[opacity] ${durationClass} [transition-timing-function:var(--ease-instrument)] ${
          drawerVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />

      {/* Slide-over drawer sheet (explicit GPU transform: translate3d + left-swipe dismiss) */}
      <aside
        ref={swipeDrawer.drawerRef}
        className={`relative z-10 flex h-full w-[min(84vw,312px)] max-w-full touch-pan-y flex-col border-r border-[var(--color-border)] bg-[var(--color-surface)] shadow-2xl will-change-transform transition-[transform] ${durationClass} [transition-timing-function:var(--ease-instrument)] ${
          drawerVisible
            ? '[transform:translate3d(0,0,0)]'
            : '[transform:translate3d(-100%,0,0)]'
        }`}
      >
        {sidebarContent}
      </aside>
    </div>
  );
});
