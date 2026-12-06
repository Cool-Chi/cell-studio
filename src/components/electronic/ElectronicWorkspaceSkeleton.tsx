import {
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  Activity,
  AlertTriangle,
  FolderTree,
  Upload,
  X,
} from 'lucide-react';
import type { SpinGapInfo } from '../../analysis/electronic';
import type { UseElectronicWorkspaceReturn } from '../../hooks';
import { useI18n } from '../../i18n';
import { collectElectronicGroups, type ProjectIndex, type ProjectTreeNode } from '../../project';
import { Button } from '../ui';

export interface ElectronicWorkspaceSkeletonProps {
  readonly workspace: UseElectronicWorkspaceReturn;
  readonly projectIndex: ProjectIndex | null;
  readonly onSelectProjectGroup: (node: ProjectTreeNode) => void;
}

function formatEv(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-';
  return `${value.toFixed(3)} eV`;
}

function formatGapSummary(
  info: SpinGapInfo,
  labels: { readonly direct: string; readonly indirect: string; readonly metal: string },
): string {
  if (info.isMetal) return labels.metal;
  const kind = info.isDirect ? labels.direct : labels.indirect;
  return `${info.gapEv.toFixed(3)} eV · ${kind}`;
}

export function ElectronicWorkspaceSkeleton({
  workspace,
  projectIndex,
  onSelectProjectGroup,
}: ElectronicWorkspaceSkeletonProps) {
  const { t } = useI18n();
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const projectGroups = useMemo<readonly ProjectTreeNode[]>(() => {
    if (!projectIndex) return [];
    return collectElectronicGroups(projectIndex.rootNodes).slice(0, 6);
  }, [projectIndex]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      void workspace.loadStandaloneElectronicFiles(files);
    }
    event.target.value = '';
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.currentTarget === event.target) {
      setDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    const files = event.dataTransfer.files;
    if (files && files.length > 0) {
      void workspace.loadStandaloneElectronicFiles(files);
    }
  };

  const isLoading = workspace.status === 'loading' || workspace.progress.active;
  const hasData = workspace.bandData !== null || workspace.dosData !== null;
  const gapLabels = {
    direct: t('electronic.gapDirect'),
    indirect: t('electronic.gapIndirect'),
    metal: t('electronic.gapMetal'),
  };

  return (
    <section
      aria-label={t('electronic.canvasAria')}
      data-testid="electronic-workspace-canvas"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative z-10 flex h-full w-full flex-col overflow-y-auto bg-[var(--color-canvas)] px-4 py-5 pb-20 text-[var(--color-text)] md:px-8 md:py-7 md:pb-8 ${
        dragActive ? 'ring-2 ring-inset ring-[var(--color-accent)]' : ''
      }`}
    >
      {/* Intentionally zero accept= attribute across all file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        aria-label={t('electronic.fileInputAria')}
        onChange={handleFileChange}
        className="sr-only"
      />

      {/* Active Parsing Progress Bar */}
      {isLoading && (
        <div
          aria-live="polite"
          className="mx-auto mb-5 w-full max-w-2xl border-b border-[var(--color-border)] pb-4"
        >
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 truncate text-[length:var(--text-body)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums">
              {workspace.progress.percent !== null
                ? t('electronic.parsingProgress', {
                    name: workspace.progress.fileName ?? 'VASP',
                    percent: workspace.progress.percent,
                  })
                : t('electronic.parsingFile', {
                    name: workspace.progress.fileName ?? 'VASP',
                  })}
            </p>
            <Button
              variant="secondary"
              size="sm"
              onClick={workspace.cancelElectronicLoad}
            >
              <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('electronic.cancelParse')}</span>
            </Button>
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-sm bg-[var(--color-border)]">
            <div
              className="h-full origin-left bg-[var(--color-accent)] transition-[transform] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)]"
              style={{
                transform: `scaleX(${
                  workspace.progress.percent !== null
                    ? Math.max(0.06, workspace.progress.percent / 100)
                    : 0.3
                })`,
              }}
            />
          </div>
        </div>
      )}

      {/* Error Notice */}
      {workspace.errorMessage && (
        <div
          role="alert"
          className="mx-auto mb-5 flex w-full max-w-2xl items-start gap-2.5 rounded-lg border border-[var(--color-danger)]/30 bg-[var(--color-danger-subtle)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-danger)]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{workspace.errorMessage}</span>
        </div>
      )}

      {/* Empty State: Dual-Track Drop Zone + Project Group Shortcuts */}
      {!hasData && !isLoading && (
        <div className="mx-auto my-auto flex w-full max-w-xl flex-col gap-6 py-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-[var(--color-accent)]">
              <Activity className="h-5 w-5 shrink-0" aria-hidden="true" />
              <h1 className="text-[length:var(--text-lg)] font-semibold leading-[1.3] text-[var(--color-text)]">
                {t('electronic.emptyTitle')}
              </h1>
            </div>
            <p className="text-[length:var(--text-body)] leading-[1.55] text-[var(--color-text-muted)]">
              {t('electronic.emptyDesc')}
            </p>
          </div>

          <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface)] p-5">
            <Button
              variant="primary"
              size="md"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('electronic.selectFiles')}</span>
            </Button>
            <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
              {t('electronic.dropHint')}
            </p>
          </div>

          {projectGroups.length > 0 && (
            <div className="space-y-2.5 border-t border-[var(--color-border)] pt-4">
              <p className="text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)]">
                {t('electronic.projectGroupsTitle')}
              </p>
              <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
                {projectGroups.map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => onSelectProjectGroup(node)}
                    aria-label={t('electronic.loadGroupAria', { name: node.name })}
                    className="flex min-h-10 w-full items-center justify-between gap-3 px-2 py-2 text-left text-[length:var(--text-body)] leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                  >
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <FolderTree
                        className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                        aria-hidden="true"
                      />
                      <span className="truncate font-medium">{node.name}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                      {node.relativePath || '.'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Loaded State Skeleton Summary (Phase 3 replaces central stage with interactive SVG plots) */}
      {hasData && (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
          {/* Header Row */}
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-[var(--color-border)] pb-3">
            <div className="min-w-0 space-y-0.5">
              <h1 className="truncate text-[length:var(--text-lg)] font-semibold leading-[1.3] text-[var(--color-text)]">
                {workspace.groupName ?? t('electronic.panelTitle')}
              </h1>
              <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                {workspace.sourceMode === 'project'
                  ? `${t('electronic.sourceProject')} · ${
                      workspace.activeBundle?.isFlat
                        ? t('electronic.sourceFlat')
                        : t('electronic.sourcePaired')
                    }`
                  : t('electronic.sourceStandalone')}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.addFiles')}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={workspace.clearElectronicWorkspace}
              >
                <span>{t('electronic.clearWorkspace')}</span>
              </Button>
            </div>
          </div>

          {/* Uncached Large Files Gentle Notice */}
          {workspace.uncachedFiles.length > 0 && (
            <div className="flex items-start gap-2.5 border-b border-[var(--color-border)] pb-3 text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-warning)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1">
                {t('electronic.uncachedNotice', {
                  names: workspace.uncachedFiles.map((f) => f.name).join(', '),
                })}
              </p>
            </div>
          )}

          {/* Parsed Electronic Structure Metrics */}
          <div className="grid grid-cols-1 gap-4 border-b border-[var(--color-border)] pb-5 sm:grid-cols-2">
            {workspace.bandData && (
              <div className="space-y-1">
                <p className="text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)]">
                  Band Structure
                </p>
                <p className="font-mono text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text)] tabular-nums">
                  {t('electronic.bandMetrics', {
                    kpts: workspace.bandData.nKpoints,
                    bands: workspace.bandData.nBands,
                    spin: workspace.bandData.spinMode,
                  })}
                </p>
                <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
                  {workspace.bandData.reciprocalCorrected
                    ? t('electronic.reciprocalYes')
                    : t('electronic.reciprocalNo')}
                </p>
                {workspace.projectedBand && (
                  <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-accent)]">
                    {t('electronic.procarLoaded')} (
                    {workspace.projectedBand.speciesNames.join(', ')})
                  </p>
                )}
              </div>
            )}

            {workspace.dosData && (
              <div className="space-y-1">
                <p className="text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)]">
                  Density of States (DOS)
                </p>
                <p className="font-mono text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text)] tabular-nums">
                  {t('electronic.dosMetrics', {
                    grid: workspace.dosData.nGrid,
                    spin: workspace.dosData.spinMode,
                  })}
                </p>
                <p className="font-mono text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)] tabular-nums">
                  DOSCAR E_F = {formatEv(workspace.dosData.eFermi)}
                </p>
                {workspace.dosData.hasPartial && (
                  <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-accent)]">
                    {t('electronic.pdosLoaded')} (
                    {workspace.dosData.speciesNames.join(', ')})
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Band Gap Readout Preview */}
          {workspace.bandGap && (
            <div className="space-y-2 border-b border-[var(--color-border)] pb-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)]">
                  {t('electronic.gapLabel')}
                </span>
                <span className="font-mono text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-accent)] tabular-nums">
                  {formatGapSummary(workspace.bandGap.overall, gapLabels)}
                </span>
              </div>

              {workspace.bandGap.overall.vbm && workspace.bandGap.overall.cbm && (
                <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)] tabular-nums">
                  <span>
                    {t('electronic.vbmLabel')}: {formatEv(workspace.bandGap.overall.vbm.energy)}
                    {workspace.bandGap.overall.vbm.kLabel
                      ? ` (${workspace.bandGap.overall.vbm.kLabel})`
                      : ''}
                  </span>
                  <span>
                    {t('electronic.cbmLabel')}: {formatEv(workspace.bandGap.overall.cbm.energy)}
                    {workspace.bandGap.overall.cbm.kLabel
                      ? ` (${workspace.bandGap.overall.cbm.kLabel})`
                      : ''}
                  </span>
                </div>
              )}

              {workspace.bandGap.spinDown && (
                <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)] tabular-nums">
                  <span>
                    {t('electronic.gapSpinUp')}:{' '}
                    {formatGapSummary(workspace.bandGap.spinUp, gapLabels)}
                  </span>
                  <span>
                    {t('electronic.gapSpinDown')}:{' '}
                    {formatGapSummary(workspace.bandGap.spinDown, gapLabels)}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Phase 3 Plot Stage Placeholder Notice */}
          <div className="flex min-h-[200px] flex-col items-center justify-center rounded-lg border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] px-6 py-10 text-center">
            <Activity
              className="mb-2.5 h-6 w-6 text-[var(--color-text-muted)]"
              aria-hidden="true"
            />
            <p className="max-w-md text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
              {t('electronic.phase3Notice')}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
