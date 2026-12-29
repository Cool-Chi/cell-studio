import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  Eraser,
  FolderOpen,
  KeyRound,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { ProjectImportProgress } from '../../hooks';
import { useI18n } from '../../i18n';
import type {
  DirectoryScanProgress,
  HandlePermissionState,
  LiveSyncEngineMode,
  PersistedHandleKind,
  ProjectCacheQuotaSummary,
  ProjectCacheWarningCode,
  ProjectIndex,
  ProjectRegistryEntry,
} from '../../project';
import { Button } from '../ui';

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = 1024 * 1024;

/**
 * Pure helper sorting registered projects by `lastOpenedAt` descending
 * (tie-breaking stably by project name).
 */
export function sortRegisteredProjectsByLastOpened(
  projects: readonly ProjectRegistryEntry[],
): ProjectRegistryEntry[] {
  return [...projects].sort((a, b) => {
    if (b.lastOpenedAt !== a.lastOpenedAt) {
      return b.lastOpenedAt - a.lastOpenedAt;
    }
    return a.name.localeCompare(b.name);
  });
}

/**
 * Pure helper formatting a project's cached byte usage against its effective
 * total budget in compact monospace MB units (e.g. `42 / 250 MB`).
 */
export function formatCacheUsageFraction(
  usedBytes: number,
  budgetBytes: number,
): string {
  const safeUsed = Number.isFinite(usedBytes) && usedBytes > 0 ? usedBytes : 0;
  const safeBudget =
    Number.isFinite(budgetBytes) && budgetBytes > 0 ? budgetBytes : BYTES_PER_MB;

  if (safeBudget >= BYTES_PER_MB) {
    const usedMb = safeUsed / BYTES_PER_MB;
    const budgetMb = Math.round(safeBudget / BYTES_PER_MB);
    const usedText =
      safeUsed === 0
        ? '0'
        : usedMb < 1
          ? usedMb.toFixed(1)
          : String(Math.round(usedMb));
    return `${usedText} / ${budgetMb} MB`;
  }

  const usedKb = Math.round(safeUsed / BYTES_PER_KB);
  const budgetKb = Math.max(1, Math.round(safeBudget / BYTES_PER_KB));
  return `${usedKb} / ${budgetKb} KB`;
}

export function isFolderProjectSourceKind(
  sourceKind: ProjectRegistryEntry['sourceKind'],
): boolean {
  return sourceKind === 'directory-handle' || sourceKind === 'folder-upload';
}

export interface ProjectConnectionBarProps {
  readonly projectIndex: ProjectIndex | null;
  readonly registeredProjects: readonly ProjectRegistryEntry[];
  readonly activeProjectId: string | null;
  readonly cacheQuotaSummary: ProjectCacheQuotaSummary;
  readonly importProgress: ProjectImportProgress;
  readonly storageWarnings: readonly ProjectCacheWarningCode[];
  readonly isOverlayMode: boolean;
  readonly useTouchTargetSizing: boolean;
  readonly canOpenFolder: boolean;
  readonly supportsDirectoryHandle: boolean;
  readonly mountedHandleKind: PersistedHandleKind | null;
  readonly handlePermission: HandlePermissionState;
  readonly syncEngineMode: LiveSyncEngineMode;
  readonly isSyncing: boolean;
  readonly syncProgress: DirectoryScanProgress | null;
  readonly onOpenZipAction: () => void;
  readonly onOpenFolderAction: () => void;
  readonly onSwitchProject?: (projectId: string) => void;
  readonly onClearProjectCache?: (projectId: string) => void;
  readonly onRemoveProject?: (projectId: string) => void;
  readonly onClearProject: () => void;
  readonly onCloseOverlay: () => void;
  readonly onSyncNow?: () => void;
  readonly onReconnectHandle?: () => void;
}

export const ProjectConnectionBar = memo(function ProjectConnectionBar({
  projectIndex,
  registeredProjects,
  activeProjectId,
  cacheQuotaSummary,
  importProgress,
  storageWarnings,
  isOverlayMode,
  useTouchTargetSizing,
  canOpenFolder,
  supportsDirectoryHandle,
  mountedHandleKind,
  handlePermission,
  syncEngineMode,
  isSyncing,
  syncProgress,
  onOpenZipAction,
  onOpenFolderAction,
  onSwitchProject,
  onClearProjectCache,
  onRemoveProject,
  onClearProject,
  onCloseOverlay,
  onSyncNow,
  onReconnectHandle,
}: ProjectConnectionBarProps) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const switcherContainerRef = useRef<HTMLDivElement | null>(null);

  const headerIconBtnClass = useTouchTargetSizing ? 'h-9! w-9!' : 'h-7! w-7!';
  const menuActionBtnClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-8 w-8';
  const closeOverlayBtnClass = useTouchTargetSizing ? 'h-9! w-9!' : 'h-8! w-8!';
  const confirmActionBtnClass = useTouchTargetSizing ? 'h-9! px-3!' : 'h-8! px-2.5!';
  const reconnectActionBtnClass = useTouchTargetSizing
    ? 'h-9! shrink-0 px-2.5!'
    : 'h-7! shrink-0 px-2!';

  const sortedProjects = useMemo(
    () => sortRegisteredProjectsByLastOpened(registeredProjects),
    [registeredProjects],
  );

  const hasSwitcher = projectIndex !== null || sortedProjects.length > 0;

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setConfirmRemoveId(null);
  }, []);

  // Outside click and Escape key close the multi-project dropdown cleanly
  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const container = switcherContainerRef.current;
      if (!container) return;
      if (event.target instanceof Node && !container.contains(event.target)) {
        closeMenu();
      }
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [menuOpen, closeMenu]);

  // Close menu if no projects remain
  useEffect(() => {
    if (!hasSwitcher && menuOpen) {
      closeMenu();
    }
  }, [hasSwitcher, menuOpen, closeMenu]);

  const isImporting =
    importProgress.status === 'scanning' || importProgress.status === 'caching';

  const progressRatio =
    importProgress.status === 'caching' && importProgress.totalFiles > 0
      ? Math.min(
          100,
          Math.round((importProgress.processedFiles / importProgress.totalFiles) * 100),
        )
      : null;

  const scanDirsCount = importProgress.scannedDirs ?? 0;
  const scanFilesCount = importProgress.scannedFiles ?? 0;
  const hasScanCounts = scanDirsCount > 0 || scanFilesCount > 0;
  const hasSyncCounts =
    syncProgress !== null &&
    (syncProgress.scannedDirs > 0 || syncProgress.scannedFiles > 0);
  const syncProbePercent =
    syncProgress !== null &&
    syncProgress.phase === 'probing' &&
    syncProgress.totalProbeFiles > 0
      ? Math.min(
          100,
          Math.round((syncProgress.probedFiles / syncProgress.totalProbeFiles) * 100),
        )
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

  const activeStatusDotClass =
    mountedHandleKind !== null && handlePermission === 'granted'
      ? 'bg-[var(--color-success)]'
      : mountedHandleKind !== null && handlePermission === 'prompt'
        ? 'bg-[var(--color-warning)]'
        : 'bg-[var(--color-text-muted)]';

  const activeStatusTitle =
    mountedHandleKind !== null && handlePermission === 'granted'
      ? t('projectTree.statusLinked')
      : mountedHandleKind !== null && handlePermission === 'prompt'
        ? t('projectTree.statusPermissionPaused')
        : t('projectTree.statusCachedOnly');

  const handleSelectProject = useCallback(
    (projectId: string) => {
      closeMenu();
      if (projectId !== activeProjectId) {
        onSwitchProject?.(projectId);
      }
    },
    [activeProjectId, closeMenu, onSwitchProject],
  );

  const handleConfirmRemove = useCallback(
    (projectId: string) => {
      setConfirmRemoveId(null);
      if (onRemoveProject) {
        onRemoveProject(projectId);
      } else if (projectId === activeProjectId) {
        onClearProject();
      }
      if (sortedProjects.length <= 1) {
        closeMenu();
      }
    },
    [
      onRemoveProject,
      activeProjectId,
      onClearProject,
      sortedProjects.length,
      closeMenu,
    ],
  );

  return (
    <>
      {/* Sidebar Header with Multi-Project Dropdown Switcher */}
      <div
        ref={switcherContainerRef}
        className="relative flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--color-border)] px-2.5 py-1.5"
      >
        {hasSwitcher ? (
          <button
            type="button"
            data-testid="project-switcher-trigger"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={t('projectTree.switcherAria')}
            title={projectIndex?.name ?? t('projectTree.title')}
            onClick={() => {
              setMenuOpen((prev) => !prev);
              setConfirmRemoveId(null);
            }}
            className="flex min-h-9 min-w-0 flex-1 touch-none items-center gap-2 rounded-md px-1.5 text-left transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
          >
            <span
              title={activeStatusTitle}
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${activeStatusDotClass}`}
            />
            <span className="min-w-0 flex-1 truncate text-[length:var(--text-body)] font-semibold leading-[1.35] text-[var(--color-text)]">
              {projectIndex ? projectIndex.name : t('projectTree.title')}
            </span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-[var(--color-text-muted)] transition-[transform] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${
                menuOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>
        ) : (
          <div className="flex min-h-9 min-w-0 flex-1 items-center px-1.5">
            <h2
              title={t('projectTree.title')}
              className="truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]"
            >
              {t('projectTree.title')}
            </h2>
          </div>
        )}

        {isOverlayMode && (
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onCloseOverlay}
            aria-label={t('projectTree.closeDrawerAria')}
            title={t('projectTree.closeDrawerAria')}
            className={`${closeOverlayBtnClass} shrink-0`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}

        {/* Multi-Project Switcher Dropdown Menu */}
        {menuOpen && hasSwitcher && (
          <div
            role="menu"
            data-testid="project-switcher-menu"
            data-no-drawer-swipe
            aria-label={t('projectTree.switcherMenuAria')}
            className="absolute left-2 right-2 top-full z-40 mt-1 overflow-hidden rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] shadow-xl"
          >
            <div className="max-h-72 touch-pan-y overscroll-contain divide-y divide-[var(--color-border)] overflow-y-auto">
              {sortedProjects.map((entry) => {
                const isActive =
                  entry.projectId === (activeProjectId ?? projectIndex?.id);
                const isConfirmingRemove = confirmRemoveId === entry.projectId;
                const entryUsedBytes =
                  entry.cachedFileBytes + entry.cachedElectronicBytes;
                const usageText = formatCacheUsageFraction(
                  entryUsedBytes,
                  cacheQuotaSummary.totalEffectiveBudgetBytes,
                );
                const sourceLabel = isFolderProjectSourceKind(entry.sourceKind)
                  ? t('projectTree.sourceFolder')
                  : t('projectTree.sourceZip');
                const rowDotClass = isActive
                  ? activeStatusDotClass
                  : entry.hasPersistedHandle
                    ? 'bg-[var(--color-warning)]'
                    : 'bg-[var(--color-text-muted)]';
                const rowDotTitle = isActive
                  ? activeStatusTitle
                  : entry.hasPersistedHandle
                    ? t('projectTree.statusPermissionPaused')
                    : t('projectTree.statusCachedOnly');

                if (isConfirmingRemove) {
                  return (
                    <div
                      key={entry.projectId}
                      data-testid={`project-remove-confirm-${entry.projectId}`}
                      className="space-y-2 bg-[var(--color-danger-subtle)] px-2.5 py-2"
                    >
                      <p className="truncate text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-danger)]">
                        {t('projectTree.removeProjectConfirm', {
                          name: entry.name,
                        })}
                      </p>
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmRemoveId(null)}
                          className={confirmActionBtnClass}
                        >
                          {t('common.cancel')}
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => handleConfirmRemove(entry.projectId)}
                          className={confirmActionBtnClass}
                        >
                          {t('common.confirm')}
                        </Button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={entry.projectId}
                    className={`flex items-center gap-1 px-2 py-1.5 ${
                      isActive ? 'bg-[var(--color-accent-subtle)]' : ''
                    }`}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleSelectProject(entry.projectId)}
                      className="flex min-h-9 min-w-0 flex-1 flex-col justify-center overflow-hidden rounded px-1 py-0.5 text-left transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                    >
                      <span className="flex w-full min-w-0 items-center gap-1.5">
                        <span
                          title={rowDotTitle}
                          aria-hidden="true"
                          className={`h-2 w-2 shrink-0 rounded-full ${rowDotClass}`}
                        />
                        <span
                          title={entry.rootPathLabel || entry.name}
                          className={`min-w-0 flex-1 truncate text-[length:var(--text-sm)] leading-[1.35] ${
                            isActive
                              ? 'font-semibold text-[var(--color-text)]'
                              : 'font-medium text-[var(--color-text)]'
                          }`}
                        >
                          {entry.name}
                        </span>
                        {isActive && (
                          <Check
                            className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]"
                            aria-hidden="true"
                          />
                        )}
                      </span>
                      <span
                        title={`${sourceLabel} · ${usageText}`}
                        className="mt-0.5 block w-full min-w-0 truncate pl-3.5 font-mono text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)] tabular-nums"
                      >
                        {sourceLabel} · {usageText}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {onClearProjectCache && (
                        <button
                          type="button"
                          disabled={entryUsedBytes === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            onClearProjectCache(entry.projectId);
                          }}
                          aria-label={t('projectTree.clearCacheAria', {
                            name: entry.name,
                          })}
                          title={t('projectTree.clearCache')}
                          className={`inline-flex ${menuActionBtnClass} items-center justify-center rounded text-[var(--color-text-muted)] transition-[background-color,color,opacity] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] disabled:pointer-events-none disabled:opacity-35`}
                        >
                          <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmRemoveId(entry.projectId);
                        }}
                        aria-label={t('projectTree.removeProjectAria', {
                          name: entry.name,
                        })}
                        title={t('projectTree.removeProject')}
                        className={`inline-flex ${menuActionBtnClass} items-center justify-center rounded text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {sortedProjects.length === 0 && projectIndex && (
                <div className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[length:var(--text-sm)] font-semibold text-[var(--color-text)]">
                      {projectIndex.name}
                    </p>
                    <p className="font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)] tabular-nums">
                      {projectIndex.sourceType === 'folder'
                        ? t('projectTree.sourceFolder')
                        : t('projectTree.sourceZip')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onClearProject();
                    }}
                    aria-label={t('projectTree.clearProjectAria')}
                    title={t('projectTree.clearProjectTitle')}
                    className={`inline-flex ${menuActionBtnClass} items-center justify-center rounded text-[var(--color-text-muted)] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            {/* Import New Project Footer */}
            <div className="border-t border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-2">
              <p className="mb-1.5 px-1 text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]">
                {t('projectTree.importNewProject')}
              </p>
              <div className="flex items-center gap-1.5">
                {canOpenFolder && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      closeMenu();
                      onOpenFolderAction();
                    }}
                    className="min-h-9! flex-1 justify-center px-2!"
                  >
                    <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{t('projectTree.openFolder')}</span>
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    closeMenu();
                    onOpenZipAction();
                  }}
                  className="min-h-9! flex-1 justify-center px-2!"
                >
                  <Archive className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{t('projectTree.importZip')}</span>
                </Button>
              </div>
            </div>
          </div>
        )}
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
                      className={`h-3.5 w-3.5 ${
                        isSyncing ? 'animate-spin text-[var(--color-accent)]' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </Button>
                )}
              </>
            ) : (
              <>
                <span className="min-w-0 truncate">
                  {t('projectTree.permissionPaused')}
                </span>
                {onReconnectHandle && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onReconnectHandle}
                    aria-label={t('projectTree.reconnectHandleAria')}
                    className={reconnectActionBtnClass}
                  >
                    <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('projectTree.reconnectHandle')}</span>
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
                  style={{
                    transform: `scaleX(${Math.max(0.04, syncProbePercent / 100)})`,
                  }}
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
          <span className="min-w-0 flex-1 break-words">
            {importProgress.errorMessage}
          </span>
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
                onClick={onOpenFolderAction}
                className="w-full justify-center"
              >
                <FolderOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('projectTree.openFolder')}</span>
              </Button>
            )}

            <Button
              variant={supportsDirectoryHandle ? 'secondary' : 'primary'}
              size="md"
              onClick={onOpenZipAction}
              className="w-full justify-center"
            >
              <Archive className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('projectTree.importZip')}</span>
            </Button>
          </div>
        </div>
      )}

      {/* Non-blocking cache or skipped large-file notices */}
      {projectIndex &&
        (projectIndex.ignoredLargeFileCount > 0 || warningLines.length > 0) && (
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
    </>
  );
});
