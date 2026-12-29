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
import { FolderTree, ListTree } from 'lucide-react';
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
  HandlePermissionState,
  LiveSyncEngineMode,
  PersistedHandleKind,
  ProjectCacheQuotaSummary,
  ProjectCacheWarningCode,
  ProjectFileEntry,
  ProjectIndex,
  ProjectOverviewTree,
  ProjectRegistryEntry,
} from '../project';
import type { MainCanvasView } from './AppHeader';
import { ProjectConnectionBar } from './project/ProjectConnectionBar';
import { ProjectOverviewTreeView } from './project/ProjectOverviewTreeView';
import { ProjectTreeFileView } from './project/ProjectTreeFileView';
import { SegmentedControl, type SegmentedControlOption } from './ui';

type ProjectSidebarView = 'overview' | 'files';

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
  readonly registeredProjects: readonly ProjectRegistryEntry[];
  readonly activeProjectId: string | null;
  readonly cacheQuotaSummary: ProjectCacheQuotaSummary;
  readonly overviewTree: ProjectOverviewTree;
  readonly importProgress: ProjectImportProgress;
  readonly storageWarnings: readonly ProjectCacheWarningCode[];
  readonly activeNodeId: string | null;
  readonly activeFilePath: string | null;
  readonly overviewExpandedFolderIds?: ReadonlySet<string>;
  readonly onToggleOverviewFolderExpanded?: (folderId: string) => void;
  readonly onSetOverviewFolderExpanded?: (folderId: string, expanded: boolean) => void;
  readonly selectedNodeIds: ReadonlySet<string>;
  readonly projectReferenceNodeId: string | null;
  readonly onToggleNodeSelected: (nodeId: string) => void;
  readonly onClearNodeSelection: () => void;
  readonly onSetReferenceNodeId: (nodeId: string | null) => void;
  readonly onOpenStructureByNodeId: (
    nodeId: string,
    overrideFilePath?: string,
  ) => void;
  readonly onOpenFileViewer?: (file: ProjectFileEntry) => void;
  readonly onBinaryFileNotice?: (file: ProjectFileEntry) => void;
  readonly onImportZipFile: (file: File) => void;
  readonly onImportFolderFiles: (files: FileList) => void;
  readonly onSwitchProject?: (projectId: string) => void;
  readonly onClearProjectCache?: (projectId: string) => void;
  readonly onRemoveProject?: (projectId: string) => void;
  readonly onClearProject: () => void;
  readonly onOpenBatchAnalysis?: () => void;
}

export interface ProjectTreeElectronicSlice {
  readonly activeElectronicGroupId?: string | null;
  readonly onSelectElectronicGroupById?: (groupId: string) => void;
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
    registeredProjects,
    activeProjectId,
    cacheQuotaSummary,
    overviewTree,
    importProgress,
    storageWarnings,
    activeNodeId,
    activeFilePath,
    overviewExpandedFolderIds,
    onToggleOverviewFolderExpanded,
    onSetOverviewFolderExpanded,
    selectedNodeIds,
    projectReferenceNodeId,
    onToggleNodeSelected,
    onClearNodeSelection,
    onSetReferenceNodeId,
    onOpenStructureByNodeId,
    onOpenFileViewer,
    onBinaryFileNotice,
    onImportZipFile,
    onImportFolderFiles,
    onSwitchProject,
    onClearProjectCache,
    onRemoveProject,
    onClearProject,
    onOpenBatchAnalysis,
  } = tree;

  const { activeElectronicGroupId = null, onSelectElectronicGroupById } =
    electronic;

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

  const [sidebarView, setSidebarView] = useState<ProjectSidebarView>('overview');
  const [mobileEntered, setMobileEntered] = useState(false);

  const prevProjectIdRef = useRef<string | null>(projectIndex?.id ?? null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const folderSupport = useMemo(() => supportsWebkitDirectoryInput(), []);
  const canOpenFolder = supportsDirectoryHandle || folderSupport;

  // Default to Overview tab whenever a project is newly loaded or switched
  useEffect(() => {
    const nextId = projectIndex?.id ?? null;
    if (nextId !== prevProjectIdRef.current) {
      prevProjectIdRef.current = nextId;
      if (nextId !== null) {
        setSidebarView('overview');
      }
    }
  }, [projectIndex]);

  // Configure non-standard webkitdirectory attribute imperatively (unfiltered file inputs)
  useEffect(() => {
    const input = folderInputRef.current;
    if (!input || !folderSupport) return;
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
  }, [folderSupport, projectIndex]);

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

  // Close overlay drawer on Escape (bubble phase so open dropdown menus intercept first)
  useEffect(() => {
    if (!isOverlayMode || !open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseOverlay();
      }
    };
    window.addEventListener('keydown', onKeyDown, false);
    return () => window.removeEventListener('keydown', onKeyDown, false);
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

  const handleSelectElectronicGroup = useCallback(
    (groupId: string) => {
      onSelectElectronicGroupById?.(groupId);
    },
    [onSelectElectronicGroupById],
  );

  const sidebarViewOptions = useMemo<
    readonly SegmentedControlOption<ProjectSidebarView>[]
  >(
    () => [
      {
        value: 'overview',
        label: t('projectTree.viewOverview'),
        icon: <ListTree className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'files',
        label: t('projectTree.viewFiles'),
        icon: <FolderTree className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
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
        registeredProjects={registeredProjects}
        activeProjectId={activeProjectId}
        cacheQuotaSummary={cacheQuotaSummary}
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
        onSwitchProject={onSwitchProject}
        onClearProjectCache={onClearProjectCache}
        onRemoveProject={onRemoveProject}
        onClearProject={onClearProject}
        onCloseOverlay={onCloseOverlay}
        onSyncNow={onSyncNow}
        onReconnectHandle={onReconnectHandle}
      />

      {/* Loaded Project Dual-Track Views (Overview / Files) */}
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

          {sidebarView === 'overview' ? (
            <ProjectOverviewTreeView
              projectId={projectIndex.id}
              overviewTree={overviewTree}
              mainView={mainView}
              activeNodeId={activeNodeId}
              activeFilePath={activeFilePath}
              activeElectronicGroupId={activeElectronicGroupId}
              expandedFolderIds={overviewExpandedFolderIds}
              onToggleFolderExpanded={onToggleOverviewFolderExpanded}
              onSetFolderExpanded={onSetOverviewFolderExpanded}
              selectedNodeIds={selectedNodeIds}
              projectReferenceNodeId={projectReferenceNodeId}
              isOverlayMode={isOverlayMode}
              supportsHoverReveal={supportsHoverReveal}
              useTouchTargetSizing={useTouchTargetSizing}
              onCloseOverlay={onCloseOverlay}
              onToggleNodeSelected={onToggleNodeSelected}
              onClearNodeSelection={onClearNodeSelection}
              onSetReferenceNodeId={onSetReferenceNodeId}
              onOpenStructureByNodeId={onOpenStructureByNodeId}
              onSelectElectronicGroupById={handleSelectElectronicGroup}
              onOpenBatchAnalysis={onOpenBatchAnalysis}
            />
          ) : (
            <ProjectTreeFileView
              projectIndex={projectIndex}
              isOverlayMode={isOverlayMode}
              useTouchTargetSizing={useTouchTargetSizing}
              onCloseOverlay={onCloseOverlay}
              onOpenFileViewer={onOpenFileViewer}
              onBinaryFileNotice={onBinaryFileNotice}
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
