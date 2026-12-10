import { memo, useMemo } from 'react';
import { AlertTriangle, Archive, FolderOpen, RefreshCw, Trash2, X } from 'lucide-react';
import type { ProjectImportProgress } from '../../hooks';
import { useI18n } from '../../i18n';
import type {
  DirectoryScanProgress,
  HandlePermissionState,
  LiveSyncEngineMode,
  PersistedHandleKind,
  ProjectCacheWarningCode,
  ProjectIndex,
} from '../../project';
import { Button } from '../ui';

export interface ProjectConnectionBarProps {
  readonly projectIndex: ProjectIndex | null;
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
  readonly onClearProject: () => void;
  readonly onCloseOverlay: () => void;
  readonly onSyncNow?: () => void;
  readonly onReconnectHandle?: () => void;
}

export const ProjectConnectionBar = memo(function ProjectConnectionBar({
  projectIndex,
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
  onClearProject,
  onCloseOverlay,
  onSyncNow,
  onReconnectHandle,
}: ProjectConnectionBarProps) {
  const { t } = useI18n();

  const headerIconBtnClass = useTouchTargetSizing ? 'h-9! w-9!' : 'h-7! w-7!';
  const closeOverlayBtnClass = useTouchTargetSizing ? 'h-9! w-9!' : 'h-8! w-8!';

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

  return (
    <>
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
                onClick={onOpenZipAction}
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
                  onClick={onOpenFolderAction}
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
      {projectIndex && (projectIndex.ignoredLargeFileCount > 0 || warningLines.length > 0) && (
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
