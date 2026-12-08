import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Flag,
  Folder,
  FolderOpen,
  ListChecks,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { ProjectImportProgress, ProjectTreeMode } from '../hooks';
import { useI18n } from '../i18n';
import {
  isWithinDrawerEdgeGuard,
  useExitPresence,
  useReducedMotion,
  useSwipeDismissDrawer,
} from '../motion';
import {
  nodeHasElectronicData,
  type DirectoryScanProgress,
  type ElectronicGroup,
  type HandlePermissionState,
  type LiveSyncEngineMode,
  type PersistedHandleKind,
  type ProjectCacheWarningCode,
  type ProjectFilterMode,
  type ProjectIndex,
  type ProjectTreeNode,
} from '../project';
import type { MainCanvasView } from './AppHeader';
import { Button, SegmentedControl, Switch, type SegmentedControlOption } from './ui';

type ProjectSidebarView = 'files' | 'electronic';

export interface ProjectTreeSidebarProps {
  readonly projectIndex: ProjectIndex | null;
  readonly filteredRootNodes: readonly ProjectTreeNode[];
  readonly electronicGroups?: readonly ElectronicGroup[];
  readonly importProgress: ProjectImportProgress;
  readonly storageWarnings: readonly ProjectCacheWarningCode[];
  readonly searchQuery: string;
  readonly filterMode: ProjectFilterMode;
  readonly expandedNodeIds: ReadonlySet<string>;
  readonly activeNodeId: string | null;
  readonly activeFilePath: string | null;
  readonly selectedNodeIds: ReadonlySet<string>;
  readonly projectReferenceNodeId: string | null;
  readonly mode: ProjectTreeMode;
  readonly open: boolean;
  readonly onCloseOverlay: () => void;
  readonly supportsHoverReveal?: boolean;
  readonly useTouchTargetSizing?: boolean;
  readonly onChangeSearchQuery: (query: string) => void;
  readonly onChangeFilterMode: (mode: ProjectFilterMode) => void;
  readonly onToggleNodeExpanded: (nodeId: string) => void;
  readonly onSetNodeExpanded: (nodeId: string, expanded: boolean) => void;
  readonly onToggleNodeSelected: (nodeId: string) => void;
  readonly onSelectNodesByFolderName: (folderName: string) => void;
  readonly onClearNodeSelection: () => void;
  readonly onSetReferenceNodeId: (nodeId: string | null) => void;
  readonly onOpenNodePreview: (node: ProjectTreeNode) => void;
  readonly onOpenNodePinned: (node: ProjectTreeNode) => void;
  readonly onOpenNodeStructureFile: (node: ProjectTreeNode, filePath: string) => void;
  readonly onImportZipFile: (file: File) => void;
  readonly onImportFolderFiles: (files: FileList) => void;
  readonly onClearProject: () => void;
  readonly onOpenBatchAnalysis?: () => void;
  readonly mainView?: MainCanvasView;
  readonly activeElectronicGroupId?: string | null;
  readonly activeElectronicNodeIds?: ReadonlySet<string>;
  readonly onPlotElectronicNode?: (node: ProjectTreeNode) => void;
  readonly onSelectElectronicGroup?: (group: ElectronicGroup) => void;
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

interface VisibleTreeRow {
  readonly node: ProjectTreeNode;
  readonly depth: number;
  readonly parentId: string | null;
  readonly hasChildren: boolean;
  readonly isExpanded: boolean;
}

function detectWebkitDirectorySupport(): boolean {
  if (typeof document === 'undefined') return false;
  const probe = document.createElement('input');
  return 'webkitdirectory' in probe;
}

function flattenVisibleTree(
  nodes: readonly ProjectTreeNode[],
  expandedIds: ReadonlySet<string>,
  forceExpandAll: boolean,
): VisibleTreeRow[] {
  const rows: VisibleTreeRow[] = [];

  const walk = (
    list: readonly ProjectTreeNode[],
    depth: number,
    parentId: string | null,
  ) => {
    for (const node of list) {
      const hasChildren = node.children.length > 0;
      const isExpanded = hasChildren && (forceExpandAll || expandedIds.has(node.id));
      rows.push({
        node,
        depth,
        parentId,
        hasChildren,
        isExpanded,
      });
      if (isExpanded) {
        walk(node.children, depth + 1, node.id);
      }
    }
  };

  walk(nodes, 0, null);
  return rows;
}

export function ProjectTreeSidebar({
  projectIndex,
  filteredRootNodes,
  electronicGroups = [],
  importProgress,
  storageWarnings,
  searchQuery,
  filterMode,
  expandedNodeIds,
  activeNodeId,
  activeFilePath,
  selectedNodeIds,
  projectReferenceNodeId,
  mode,
  open,
  onCloseOverlay,
  supportsHoverReveal = true,
  useTouchTargetSizing = false,
  onChangeSearchQuery,
  onChangeFilterMode,
  onToggleNodeExpanded,
  onSetNodeExpanded,
  onToggleNodeSelected,
  onSelectNodesByFolderName,
  onClearNodeSelection,
  onSetReferenceNodeId,
  onOpenNodePreview,
  onOpenNodePinned,
  onOpenNodeStructureFile,
  onImportZipFile,
  onImportFolderFiles,
  onClearProject,
  onOpenBatchAnalysis,
  mainView = '3d',
  activeElectronicGroupId = null,
  activeElectronicNodeIds,
  onPlotElectronicNode,
  onSelectElectronicGroup,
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
}: ProjectTreeSidebarProps) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const [batchMode, setBatchMode] = useState(false);
  const [sidebarView, setSidebarView] = useState<ProjectSidebarView>(() =>
    mainView === 'electronic' ? 'electronic' : 'files',
  );
  const [electronicSearch, setElectronicSearch] = useState('');
  const [showAuxiliaryGroups, setShowAuxiliaryGroups] = useState(false);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [mobileEntered, setMobileEntered] = useState(false);

  const prevMainViewRef = useRef<MainCanvasView>(mainView);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const folderSupport = useMemo(() => detectWebkitDirectorySupport(), []);
  const canOpenFolder = supportsDirectoryHandle || folderSupport;

  // Auto-switch sidebar tab to Electronic when entering Band & DOS view while preserving manual switch-back
  useEffect(() => {
    if (mainView === 'electronic' && prevMainViewRef.current !== 'electronic') {
      setSidebarView('electronic');
    }
    prevMainViewRef.current = mainView;
  }, [mainView]);

  // Configure non-standard webkitdirectory attribute imperatively (no accept attribute)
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

  const forceExpandAll = searchQuery.trim().length > 0 || filterMode !== 'all';
  const visibleRows = useMemo(
    () => flattenVisibleTree(filteredRootNodes, expandedNodeIds, forceExpandAll),
    [filteredRootNodes, expandedNodeIds, forceExpandAll],
  );

  const focusRowById = useCallback((nodeId: string) => {
    setFocusedNodeId(nodeId);
    rowRefs.current.get(nodeId)?.focus();
  }, []);

  const handleZipInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      onImportZipFile(file);
    }
  };

  const handleFolderInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      onImportFolderFiles(files);
    }
    e.target.value = '';
  };

  const handleNodePrimaryClick = useCallback(
    (row: VisibleTreeRow) => {
      setFocusedNodeId(row.node.id);
      if (!row.node.isCalculation) {
        onToggleNodeExpanded(row.node.id);
        return;
      }
      if (batchMode) {
        onToggleNodeSelected(row.node.id);
        return;
      }
      const hasElectronic =
        row.node.calculation !== null &&
        (row.node.calculation.roleFlags.hasBand || row.node.calculation.roleFlags.hasDos);
      if (mainView === 'electronic' && hasElectronic && onPlotElectronicNode) {
        onPlotElectronicNode(row.node);
        if (isOverlayMode) {
          onCloseOverlay();
        }
        return;
      }
      onOpenNodePreview(row.node);
      if (isOverlayMode) {
        onCloseOverlay();
      }
    },
    [
      batchMode,
      isOverlayMode,
      mainView,
      onCloseOverlay,
      onOpenNodePreview,
      onPlotElectronicNode,
      onToggleNodeExpanded,
      onToggleNodeSelected,
    ],
  );

  const handleNodeDoubleClick = useCallback(
    (row: VisibleTreeRow) => {
      if (!row.node.isCalculation || batchMode) return;
      onOpenNodePinned(row.node);
      if (isOverlayMode) {
        onCloseOverlay();
      }
    },
    [batchMode, isOverlayMode, onCloseOverlay, onOpenNodePinned],
  );

  const handleRowKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>, rowIndex: number) => {
      const row = visibleRows[rowIndex];
      if (!row) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const next = visibleRows[Math.min(visibleRows.length - 1, rowIndex + 1)];
        if (next) focusRowById(next.node.id);
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        const prev = visibleRows[Math.max(0, rowIndex - 1)];
        if (prev) focusRowById(prev.node.id);
        return;
      }

      if (event.key === 'Home') {
        event.preventDefault();
        const first = visibleRows[0];
        if (first) focusRowById(first.node.id);
        return;
      }

      if (event.key === 'End') {
        event.preventDefault();
        const last = visibleRows[visibleRows.length - 1];
        if (last) focusRowById(last.node.id);
        return;
      }

      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (row.hasChildren && !row.isExpanded) {
          onSetNodeExpanded(row.node.id, true);
        } else if (row.hasChildren && row.isExpanded) {
          const firstChild = visibleRows[rowIndex + 1];
          if (firstChild && firstChild.parentId === row.node.id) {
            focusRowById(firstChild.node.id);
          }
        }
        return;
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (row.hasChildren && row.isExpanded && !forceExpandAll) {
          onSetNodeExpanded(row.node.id, false);
        } else if (row.parentId) {
          focusRowById(row.parentId);
        }
        return;
      }

      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        handleNodePrimaryClick(row);
      }
    },
    [
      visibleRows,
      focusRowById,
      forceExpandAll,
      onSetNodeExpanded,
      handleNodePrimaryClick,
    ],
  );

  const sidebarViewOptions: readonly SegmentedControlOption<ProjectSidebarView>[] = [
    { value: 'files', label: t('projectTree.viewFiles') },
    { value: 'electronic', label: t('projectTree.viewElectronic') },
  ];

  const filterOptions: readonly SegmentedControlOption<ProjectFilterMode>[] = [
    { value: 'all', label: t('projectTree.filterAll') },
    { value: 'has-structure', label: t('projectTree.filterStructure') },
    { value: 'has-contcar', label: t('projectTree.filterContcar') },
  ];

  const primaryElectronicGroups = useMemo(
    () => electronicGroups.filter((g) => g.tier === 'primary'),
    [electronicGroups],
  );
  const auxiliaryElectronicGroups = useMemo(
    () => electronicGroups.filter((g) => g.tier === 'auxiliary'),
    [electronicGroups],
  );

  const visibleElectronicGroups = useMemo(() => {
    const pool = showAuxiliaryGroups ? electronicGroups : primaryElectronicGroups;
    const trimmed = electronicSearch.trim().toLowerCase();
    if (!trimmed) return pool;
    return pool.filter((group) => {
      return (
        group.displayName.toLowerCase().includes(trimmed) ||
        group.sourceSummary.toLowerCase().includes(trimmed) ||
        (group.variantSuffix !== null && group.variantSuffix.toLowerCase().includes(trimmed))
      );
    });
  }, [electronicGroups, primaryElectronicGroups, showAuxiliaryGroups, electronicSearch]);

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

  const isImporting =
    importProgress.status === 'scanning' || importProgress.status === 'caching';

  const progressRatio =
    importProgress.status === 'caching' && importProgress.totalFiles > 0
      ? Math.min(100, Math.round((importProgress.processedFiles / importProgress.totalFiles) * 100))
      : null;

  const scanDirsCount = importProgress.scannedDirs ?? 0;
  const scanFilesCount = importProgress.scannedFiles ?? 0;
  const hasScanCounts = scanDirsCount > 0 || scanFilesCount > 0;
  const hasSyncCounts =
    syncProgress !== null && (syncProgress.scannedDirs > 0 || syncProgress.scannedFiles > 0);
  const syncProbePercent =
    syncProgress !== null &&
    syncProgress.phase === 'probing' &&
    syncProgress.totalProbeFiles > 0
      ? Math.min(100, Math.round((syncProgress.probedFiles / syncProgress.totalProbeFiles) * 100))
      : null;

  const warningLines = useMemo(() => {
    const lines: string[] = [];
    if (
      storageWarnings.includes('quota-exceeded') ||
      storageWarnings.includes('idb-unavailable')
    ) {
      lines.push(t('projectTree.warningMemoryMode'));
    }
    if (storageWarnings.includes('size-limit-skipped')) {
      lines.push(t('projectTree.warningSizeSkipped'));
    }
    if (storageWarnings.includes('budget-limit-reached')) {
      lines.push(t('projectTree.warningBudgetReached'));
    }
    return lines;
  }, [storageWarnings, t]);

  const showHandleStatusBar =
    projectIndex !== null &&
    mountedHandleKind !== null &&
    (handlePermission === 'granted' || handlePermission === 'prompt');

  const grantedStatusText =
    mountedHandleKind === 'zip-file'
      ? t('projectTree.localZipLinked')
      : syncEngineMode === 'observer'
        ? t('projectTree.liveWatching')
        : t('projectTree.localFolderLinked');

  const handleScrimClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (typeof window !== 'undefined') {
      if (isWithinDrawerEdgeGuard(event.clientX, window.innerWidth, 'left')) {
        return;
      }
    }
    onCloseOverlay();
  };

  const headerIconBtnClass = useTouchTargetSizing ? 'h-9! w-9!' : 'h-7! w-7!';
  const closeOverlayBtnClass = useTouchTargetSizing ? 'h-9! w-9!' : 'h-8! w-8!';
  const treeRowHeightClass = useTouchTargetSizing ? 'min-h-10' : 'min-h-9';
  const chevronBtnClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-6 w-5';
  const rowActionBtnSizeClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-6 w-6';
  const inactiveActionVisibilityClass = supportsHoverReveal
    ? 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
    : 'opacity-75 active:opacity-100';

  const sidebarContent = (
    <div className="flex h-full min-h-0 flex-col bg-[var(--color-surface)] text-[var(--color-text)]">
      {/* Intentionally no accept attribute across all file inputs */}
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

      {/* Sidebar Header */}
      <div className="flex shrink-0 touch-none items-center justify-between gap-2 border-b border-[var(--color-border)] px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h2
              title={projectIndex?.name ?? t('projectTree.title')}
              className="truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]"
            >
              {projectIndex ? projectIndex.name : t('projectTree.title')}
            </h2>
            {projectIndex && (
              <span className="shrink-0 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                {t('projectTree.calcCount', { count: projectIndex.calculationCount })}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {projectIndex && (
            <>
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                onClick={handleOpenZipAction}
                aria-label={t('projectTree.replaceZipTitle')}
                title={t('projectTree.replaceZipTitle')}
                className={headerIconBtnClass}
              >
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              {canOpenFolder && (
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  onClick={handleOpenFolderAction}
                  aria-label={t('projectTree.replaceFolderTitle')}
                  title={t('projectTree.replaceFolderTitle')}
                  className={headerIconBtnClass}
                >
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                onClick={onClearProject}
                aria-label={t('projectTree.clearProjectAria')}
                title={t('projectTree.clearProjectTitle')}
                className={`${headerIconBtnClass} text-[var(--color-text-muted)] hover:text-[var(--color-danger)]`}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </>
          )}
          {isOverlayMode && (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onCloseOverlay}
              aria-label={t('projectTree.closeDrawerAria')}
              title={t('projectTree.closeDrawerAria')}
              className={closeOverlayBtnClass}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {/* Native Handle Connection & Live Sync Status Strip */}
      {showHandleStatusBar && (
        <div
          data-testid="project-handle-status-bar"
          className={`shrink-0 border-b border-[var(--color-border)] text-[length:var(--text-sm)] leading-[1.4] ${
            handlePermission === 'prompt'
              ? 'bg-[var(--color-surface-subtle)] text-[var(--color-warning)]'
              : 'bg-[var(--color-surface-subtle)] text-[var(--color-text-muted)]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 px-3 py-1.5">
            {handlePermission === 'granted' ? (
              <>
                <span className="min-w-0 truncate tabular-nums">
                  {isSyncing
                    ? hasSyncCounts
                      ? t('projectTree.syncingProgress', {
                          dirs: syncProgress.scannedDirs,
                          files: syncProgress.scannedFiles,
                        })
                      : t('projectTree.syncingLabel')
                    : grantedStatusText}
                </span>
                {onSyncNow && (
                  <Button
                    variant="ghost"
                    size="sm"
                    iconOnly
                    disabled={isSyncing}
                    onClick={onSyncNow}
                    aria-label={t('projectTree.syncNowAria')}
                    title={t('projectTree.syncNowTitle')}
                    className={`${headerIconBtnClass} shrink-0`}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin text-[var(--color-accent)]' : ''}`}
                      aria-hidden="true"
                    />
                  </Button>
                )}
              </>
            ) : (
              <>
                <span className="min-w-0 truncate">{t('projectTree.permissionPaused')}</span>
                {onReconnectHandle && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onReconnectHandle}
                    aria-label={t('projectTree.reconnectHandleAria')}
                    className="h-7! shrink-0 px-2!"
                  >
                    {t('projectTree.reconnectHandle')}
                  </Button>
                )}
              </>
            )}
          </div>
          {handlePermission === 'granted' && isSyncing && (
            <div className="h-0.5 w-full overflow-hidden bg-[var(--color-border)]">
              {syncProbePercent !== null ? (
                <div
                  className="h-full origin-left bg-[var(--color-accent)] transition-[transform] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)]"
                  style={{ transform: `scaleX(${Math.max(0.04, syncProbePercent / 100)})` }}
                />
              ) : (
                <div className="progress-indeterminate-bar h-full bg-[var(--color-accent)]" />
              )}
            </div>
          )}
        </div>
      )}

      {/* Non-blocking import progress indicator */}
      {isImporting && (
        <div
          aria-live="polite"
          className="shrink-0 space-y-1.5 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2"
        >
          <div className="flex items-center justify-between gap-2 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
            <p className="min-w-0 truncate text-[var(--color-text)]">
              {importProgress.status === 'scanning'
                ? hasScanCounts
                  ? t('projectTree.statusScanningProgress', {
                      dirs: scanDirsCount,
                      files: scanFilesCount,
                    })
                  : t('projectTree.statusScanning')
                : t('projectTree.statusCaching', {
                    done: importProgress.processedFiles,
                    total: importProgress.totalFiles,
                  })}
            </p>
            {progressRatio !== null && (
              <span className="shrink-0 font-mono text-[var(--color-text-muted)]">
                {progressRatio}%
              </span>
            )}
          </div>
          <div className="h-1 w-full overflow-hidden rounded-sm bg-[var(--color-border)]">
            {progressRatio !== null ? (
              <div
                className="h-full origin-left bg-[var(--color-accent)] transition-[transform] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)]"
                style={{ transform: `scaleX(${Math.min(1, progressRatio / 100)})` }}
              />
            ) : (
              <div className="progress-indeterminate-bar h-full bg-[var(--color-accent)]" />
            )}
          </div>
        </div>
      )}

      {/* Import Error */}
      {importProgress.status === 'error' && importProgress.errorMessage && (
        <div
          role="alert"
          className="flex shrink-0 items-start gap-2 border-b border-[var(--color-border)] bg-[var(--color-danger-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{importProgress.errorMessage}</span>
        </div>
      )}

      {/* Empty State */}
      {!projectIndex && !isImporting && (
        <div className="flex flex-1 flex-col justify-center gap-4 px-4 py-6">
          <div className="space-y-1.5">
            <p className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {t('projectTree.emptyTitle')}
            </p>
            <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
              {t('projectTree.emptyDesc')}
            </p>
          </div>

          <div className="flex flex-col gap-2">
            {canOpenFolder && (
              <Button
                variant={supportsDirectoryHandle ? 'primary' : 'secondary'}
                size="md"
                onClick={handleOpenFolderAction}
                className="w-full justify-center"
              >
                <FolderOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('projectTree.openFolder')}</span>
              </Button>
            )}

            <Button
              variant={supportsDirectoryHandle ? 'secondary' : 'primary'}
              size="md"
              onClick={handleOpenZipAction}
              className="w-full justify-center"
            >
              <Archive className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('projectTree.importZip')}</span>
            </Button>
          </div>
        </div>
      )}

      {/* Loaded Project Controls + Dual View (Files / Electronic Groups) */}
      {projectIndex && (
        <>
          {/* Non-blocking cache or skipped large-file notices */}
          {(projectIndex.ignoredLargeFileCount > 0 || warningLines.length > 0) && (
            <div className="shrink-0 space-y-1 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.4]">
              {projectIndex.ignoredLargeFileCount > 0 && (
                <p className="text-[var(--color-text-muted)] tabular-nums">
                  {t('projectTree.ignoredLargeNotice', {
                    count: projectIndex.ignoredLargeFileCount,
                  })}
                </p>
              )}
              {warningLines.map((line) => (
                <p key={line} className="text-[var(--color-warning)]">
                  {line}
                </p>
              ))}
            </div>
          )}

          {/* Top Dual-View Switcher: Files / Electronic Groups */}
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
            <>
              {/* Search, Filter & Batch Mode Toolbar */}
              <div className="shrink-0 space-y-2 border-b border-[var(--color-border)] px-3 py-2.5">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--color-text-muted)]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onChangeSearchQuery(e.target.value)}
                placeholder={t('projectTree.searchPlaceholder')}
                aria-label={t('projectTree.searchAria')}
                className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] pl-8 pr-7 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onChangeSearchQuery('')}
                  aria-label={t('projectTree.clearSearchAria')}
                  className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <SegmentedControl
              options={filterOptions}
              value={filterMode}
              onChange={onChangeFilterMode}
              ariaLabel={t('projectTree.filterAria')}
              size="sm"
              fullWidth
            />

            <div className="flex items-center justify-between gap-2">
              <Button
                variant={batchMode ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setBatchMode((prev) => !prev)}
                className="h-7! px-2! text-[length:var(--text-sm)]!"
              >
                <ListChecks className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {batchMode
                    ? t('projectTree.batchSelectExit')
                    : t('projectTree.batchSelectToggle')}
                </span>
              </Button>

              {batchMode && selectedNodeIds.size > 0 && (
                <button
                  type="button"
                  onClick={onClearNodeSelection}
                  className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)] transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                >
                  {t('projectTree.clearSelection')}
                </button>
              )}
            </div>

            {/* Dynamic common subfolder quick-select strip in batch mode */}
            {batchMode && projectIndex.commonSubfolderNames.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {projectIndex.commonSubfolderNames.slice(0, 6).map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() => onSelectNodesByFolderName(item.name)}
                    className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] tabular-nums transition-[background-color,border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                  >
                    {t('projectTree.quickSelectFolder', {
                      name: item.name,
                      count: item.count,
                    })}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Recursive Directory Tree List */}
          <div
            role="tree"
            aria-label={t('projectTree.panelAria')}
            className="min-h-0 flex-1 touch-pan-y overflow-y-auto py-1"
          >
            {visibleRows.length === 0 ? (
              <p className="px-3 py-6 text-center text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
                {t('projectTree.noMatches')}
              </p>
            ) : (
              visibleRows.map((row, rowIndex) => {
                const { node, depth, hasChildren, isExpanded } = row;
                const isActive = node.id === activeNodeId;
                const isReference = node.id === projectReferenceNodeId;
                const isSelected = selectedNodeIds.has(node.id);
                const isFocused =
                  focusedNodeId === node.id ||
                  (focusedNodeId === null && rowIndex === 0);
                const bundle = node.calculation;
                const rowHasElectronic = nodeHasElectronicData(node);
                const isElectronicTarget =
                  mainView === 'electronic' &&
                  (node.id === activeElectronicGroupId ||
                    Boolean(activeElectronicNodeIds?.has(node.id)));
                const isRowHighlighted =
                  mainView === 'electronic' ? isElectronicTarget : isActive;
                const showStructureSwitcher =
                  mainView === '3d' &&
                  isActive &&
                  bundle !== null &&
                  (bundle.structureFiles.length > 1 || bundle.emptyContcarFallback);

                return (
                  <div key={node.id} className="select-none">
                    <div
                      ref={(el) => {
                        if (el) {
                          rowRefs.current.set(node.id, el);
                        } else {
                          rowRefs.current.delete(node.id);
                        }
                      }}
                      role="treeitem"
                      tabIndex={isFocused ? 0 : -1}
                      aria-expanded={hasChildren ? isExpanded : undefined}
                      aria-selected={batchMode ? isSelected : isRowHighlighted}
                      onFocus={() => setFocusedNodeId(node.id)}
                      onKeyDown={(e) => handleRowKeyDown(e, rowIndex)}
                      onClick={() => handleNodePrimaryClick(row)}
                      onDoubleClick={() => handleNodeDoubleClick(row)}
                      style={{ paddingLeft: `${8 + depth * 14}px` }}
                      className={`group flex ${treeRowHeightClass} cursor-pointer items-center gap-1 pr-2 text-[length:var(--text-sm)] leading-[1.4] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                        isRowHighlighted
                          ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)]'
                          : 'text-[var(--color-text)] hover:bg-[var(--color-surface-hover)]'
                      }`}
                    >
                      {/* Expand / collapse chevron */}
                      {hasChildren ? (
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleNodeExpanded(node.id);
                          }}
                          aria-label={
                            isExpanded
                              ? t('projectTree.collapseFolderAria', { name: node.name })
                              : t('projectTree.expandFolderAria', { name: node.name })
                          }
                          className={`inline-flex ${chevronBtnClass} shrink-0 items-center justify-center rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)]`}
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      ) : (
                        <span
                          className={`inline-block ${chevronBtnClass} shrink-0`}
                          aria-hidden="true"
                        />
                      )}

                      {/* Batch selection checkbox for calculation nodes */}
                      {batchMode && node.isCalculation ? (
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleNodeSelected(node.id);
                          }}
                          aria-label={t('projectTree.selectNodeAria', { name: node.name })}
                          className={`inline-flex ${chevronBtnClass} shrink-0 items-center justify-center text-[var(--color-accent)]`}
                        >
                          {isSelected ? (
                            <CheckSquare className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Square
                              className="h-4 w-4 text-[var(--color-text-muted)]"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      ) : !node.isCalculation ? (
                        <Folder
                          className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]"
                          aria-hidden="true"
                        />
                      ) : null}

                      {/* Folder / Calculation Name */}
                      <span
                        title={node.relativePath}
                        className={`min-w-0 flex-1 truncate ${
                          isActive
                            ? 'font-semibold text-[var(--color-text)]'
                            : node.isCalculation
                              ? 'font-medium text-[var(--color-text)]'
                              : 'text-[var(--color-text-muted)]'
                        }`}
                      >
                        {node.name}
                      </span>

                      {/* Group folder descendant calculation count + Plot Band/DOS shortcut */}
                      {!node.isCalculation && (
                        <div className="flex shrink-0 items-center gap-1">
                          <span className="shrink-0 text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums">
                            {node.descendantCalculationCount}
                          </span>
                          {rowHasElectronic && onPlotElectronicNode && (
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={(e) => {
                                e.stopPropagation();
                                onPlotElectronicNode(node);
                                if (isOverlayMode) {
                                  onCloseOverlay();
                                }
                              }}
                              aria-label={t('projectTree.plotElectronicAria', {
                                name: node.name,
                              })}
                              title={t('projectTree.plotElectronicTitle')}
                              className={`inline-flex ${rowActionBtnSizeClass} items-center justify-center rounded transition-[opacity,color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-accent)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                                isElectronicTarget
                                  ? 'text-[var(--color-accent)] opacity-100'
                                  : `text-[var(--color-text-muted)] ${inactiveActionVisibilityClass}`
                              }`}
                            >
                              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      )}

                      {/* Calculation node right metadata: Ref marker, minimal plain-text role flags & quick actions */}
                      {node.isCalculation && bundle && (
                        <div className="flex shrink-0 items-center gap-1">
                          {isReference && (
                            <span
                              title={t('projectTree.clearReferenceTitle')}
                              className="inline-flex items-center gap-0.5 font-semibold text-[var(--color-accent)]"
                            >
                              <Flag className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>{t('projectTree.referenceTag')}</span>
                            </span>
                          )}

                          {/* Minimal plain-text role markers (zero rounded pills) */}
                          <span className="inline-flex items-center gap-1 font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                            {bundle.roleFlags.hasContcar && (
                              <span title={t('projectTree.roleContcarTitle')}>C</span>
                            )}
                            {bundle.roleFlags.hasPoscar && (
                              <span title={t('projectTree.rolePoscarTitle')}>P</span>
                            )}
                            {!bundle.roleFlags.hasContcar &&
                              !bundle.roleFlags.hasPoscar &&
                              bundle.roleFlags.hasOtherStructure && (
                                <span title={t('projectTree.roleStructureTitle')}>S</span>
                              )}
                            {bundle.roleFlags.hasDos && (
                              <span title={t('projectTree.roleDosTitle')}>D</span>
                            )}
                            {bundle.roleFlags.hasBand && (
                              <span title={t('projectTree.roleBandTitle')}>B</span>
                            )}
                            {bundle.roleFlags.hasEnergy && (
                              <span title={t('projectTree.roleEnergyTitle')}>E</span>
                            )}
                          </span>

                          {/* Plot Band / DOS quick action */}
                          {(bundle.roleFlags.hasBand || bundle.roleFlags.hasDos) &&
                            onPlotElectronicNode && (
                              <button
                                type="button"
                                tabIndex={-1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onPlotElectronicNode(node);
                                  if (isOverlayMode) {
                                    onCloseOverlay();
                                  }
                                }}
                                aria-label={t('projectTree.plotElectronicAria', {
                                  name: node.name,
                                })}
                                title={t('projectTree.plotElectronicTitle')}
                                className={`inline-flex ${rowActionBtnSizeClass} items-center justify-center rounded transition-[opacity,color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-accent)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                                  isElectronicTarget
                                    ? 'text-[var(--color-accent)] opacity-100'
                                    : `text-[var(--color-text-muted)] ${inactiveActionVisibilityClass}`
                                }`}
                              >
                                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}

                          {/* Pin reference button */}
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSetReferenceNodeId(isReference ? null : node.id);
                            }}
                            aria-label={
                              isReference
                                ? t('projectTree.clearReferenceAria', { name: node.name })
                                : t('projectTree.setReferenceAria', { name: node.name })
                            }
                            title={
                              isReference
                                ? t('projectTree.clearReferenceTitle')
                                : t('projectTree.setReferenceTitle')
                            }
                            className={`inline-flex ${rowActionBtnSizeClass} items-center justify-center rounded transition-[opacity,color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                              isReference
                                ? 'text-[var(--color-accent)] opacity-100'
                                : `text-[var(--color-text-muted)] ${inactiveActionVisibilityClass}`
                            }`}
                          >
                            <Flag className="h-3 w-3" aria-hidden="true" />
                          </button>

                          {/* Open in new pinned tab (+) */}
                          {bundle.primaryStructurePath && (
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenNodePinned(node);
                                if (isOverlayMode) {
                                  onCloseOverlay();
                                }
                              }}
                              aria-label={t('projectTree.openInNewTabAria', {
                                name: node.name,
                              })}
                              title={t('projectTree.openInNewTabTitle')}
                              className={`inline-flex ${rowActionBtnSizeClass} items-center justify-center rounded text-[var(--color-text-muted)] transition-[opacity,color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${inactiveActionVisibilityClass}`}
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Active node inline CONTCAR <-> POSCAR switcher & 0-byte fallback notice */}
                    {showStructureSwitcher && bundle && (
                      <div
                        style={{ paddingLeft: `${28 + depth * 14}px` }}
                        className="space-y-1 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] py-1.5 pr-2.5"
                      >
                        {bundle.structureFiles.length > 1 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {bundle.structureFiles.map((file) => {
                              const isLoadedFile = activeFilePath === file.relativePath;
                              return (
                                <button
                                  key={file.relativePath}
                                  type="button"
                                  onClick={() => {
                                    onOpenNodeStructureFile(node, file.relativePath);
                                    if (isOverlayMode) {
                                      onCloseOverlay();
                                    }
                                  }}
                                  aria-label={t('projectTree.switchStructureAria', {
                                    file: file.name,
                                    node: node.name,
                                  })}
                                  className={`rounded border px-2 py-0.5 text-[length:var(--text-sm)] leading-[1.35] transition-[background-color,border-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                                    isLoadedFile
                                      ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)] font-semibold text-[var(--color-accent)]'
                                      : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]'
                                  }`}
                                >
                                  {file.name}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        {bundle.emptyContcarFallback && (
                          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-warning)]">
                            {t('projectTree.emptyContcarFallback')}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Sticky Batch Action Bar */}
          {batchMode && (
            <div className="shrink-0 space-y-2 border-t border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2.5">
              <div className="flex items-center justify-between gap-2 text-[length:var(--text-sm)] leading-[1.4]">
                <span className="font-medium text-[var(--color-text)] tabular-nums">
                  {t('projectTree.batchSelectedCount', { count: selectedNodeIds.size })}
                </span>
              </div>
              {!projectReferenceNodeId && (
                <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                  {t('projectTree.batchRefHint')}
                </p>
              )}
              <Button
                variant="primary"
                size="sm"
                disabled={selectedNodeIds.size === 0 || !onOpenBatchAnalysis}
                title={t('projectTree.batchAnalysisHint')}
                onClick={() => {
                  if (!onOpenBatchAnalysis || selectedNodeIds.size === 0) return;
                  if (isOverlayMode) {
                    onCloseOverlay();
                  }
                  onOpenBatchAnalysis();
                }}
                className="w-full justify-center"
              >
                {t('projectTree.batchAnalysisButton', { count: selectedNodeIds.size })}
              </Button>
            </div>
          )}
            </>
          ) : (
            <div
              data-testid="project-electronic-groups-view"
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              {/* Electronic Group Live Search */}
              <div className="shrink-0 border-b border-[var(--color-border)] px-3 py-2">
                <div className="relative flex items-center">
                  <Search
                    className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--color-text-muted)]"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={electronicSearch}
                    onChange={(e) => setElectronicSearch(e.target.value)}
                    placeholder={t('projectTree.electronicSearchPlaceholder')}
                    aria-label={t('projectTree.electronicSearchAria')}
                    className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] pl-8 pr-7 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                  />
                  {electronicSearch && (
                    <button
                      type="button"
                      onClick={() => setElectronicSearch('')}
                      aria-label={t('projectTree.clearSearchAria')}
                      className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {/* Complete Un-truncated Scrollable Electronic Groups List */}
              <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto divide-y divide-[var(--color-border)]">
                {visibleElectronicGroups.length === 0 ? (
                  <p className="px-3 py-6 text-center text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
                    {electronicGroups.length === 0
                      ? t('projectTree.noElectronicGroups')
                      : t('projectTree.noElectronicMatches')}
                  </p>
                ) : (
                  visibleElectronicGroups.map((group) => {
                    const isActiveGroup = group.id === activeElectronicGroupId;
                    return (
                      <button
                        key={group.id}
                        type="button"
                        onClick={() => {
                          onSelectElectronicGroup?.(group);
                          if (isOverlayMode) {
                            onCloseOverlay();
                          }
                        }}
                        aria-current={isActiveGroup ? 'true' : undefined}
                        className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                          isActiveGroup
                            ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)]'
                            : 'text-[var(--color-text)] hover:bg-[var(--color-surface-hover)]'
                        }`}
                      >
                        <div className="flex w-full items-baseline justify-between gap-2">
                          <span
                            title={group.displayName}
                            className={`min-w-0 flex-1 truncate text-[length:var(--text-sm)] leading-[1.4] ${
                              isActiveGroup ? 'font-semibold' : 'font-medium'
                            }`}
                          >
                            {group.displayName}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                            {group.tier === 'auxiliary' && (
                              <span className="font-sans text-[var(--color-text-muted)]">
                                {t('projectTree.auxiliaryBadge')}
                              </span>
                            )}
                            {group.hasManualOverride && (
                              <span className="font-sans text-[var(--color-accent)]">
                                {t('projectTree.manualOverrideMarker')}
                              </span>
                            )}
                            {group.capabilities.hasBand && (
                              <span title={t('projectTree.capBandTitle')}>B</span>
                            )}
                            {group.capabilities.hasDos && (
                              <span title={t('projectTree.capDosTitle')}>D</span>
                            )}
                            {group.capabilities.hasProcar && (
                              <span title={t('projectTree.capProcarTitle')}>P</span>
                            )}
                          </span>
                        </div>
                        {group.sourceSummary && (
                          <span
                            title={group.sourceSummary}
                            className="w-full truncate font-mono text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]"
                          >
                            {group.sourceSummary}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              {/* Bottom Auxiliary Calculations Toggle (SCF / Bulk) */}
              {auxiliaryElectronicGroups.length > 0 && (
                <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    {t('projectTree.showAuxiliaryCount', {
                      count: auxiliaryElectronicGroups.length,
                    })}
                  </span>
                  <Switch
                    checked={showAuxiliaryGroups}
                    onChange={setShowAuxiliaryGroups}
                    ariaLabel={t('projectTree.showAuxiliaryToggle')}
                  />
                </div>
              )}
            </div>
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
}
