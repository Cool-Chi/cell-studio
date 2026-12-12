import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Download } from 'lucide-react';
import {
  formatBatchBenchmarkCsv,
  formatBatchBenchmarkMarkdown,
  type CutoffMode,
} from '../analysis';
import { formatChemicalFormula } from '../hooks/useEditorSession';
import type { LoadNodeStructureResult } from '../hooks/useProjectWorkspace';
import {
  buildProjectBatchNodeList,
  computeBatchBenchmarkRows,
  type PerTabAnalysisSettings,
  type SharedAnalysisSettings,
  type WorkspaceTabAnalysisSource,
} from '../hooks/useStructureAnalysis';
import { useCopyFeedback } from '../hooks/useCopyFeedback';
import { useI18n } from '../i18n';
import { downloadTextFile } from '../platform';
import type { ProjectIndex, ProjectTreeNode } from '../project';
import { Button, ModalShell, SegmentedControl } from './ui';

export type BatchAnalysisSourceMode = 'open-tabs' | 'project-nodes';

export interface BatchAnalysisModalProps {
  readonly open: boolean;
  readonly initialSource?: BatchAnalysisSourceMode;
  readonly analysisTabs: readonly WorkspaceTabAnalysisSource[];
  readonly activeTabId: string;
  readonly maxTabs: number;
  readonly referenceTabId: string | null;
  readonly initialCutoffMode: CutoffMode;
  readonly sharedSettings: SharedAnalysisSettings;
  readonly perTabSettingsByTabId: Readonly<Record<string, PerTabAnalysisSettings>>;
  readonly projectIndex?: ProjectIndex | null;
  readonly selectedProjectNodeIds?: ReadonlySet<string>;
  readonly projectReferenceNodeId?: string | null;
  readonly activeProjectNodeId?: string | null;
  readonly loadProjectNodeStructure?: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<LoadNodeStructureResult>;
  readonly onSetReferenceTabId: (tabId: string | null) => void;
  readonly onSelectTab: (tabId: string) => void;
  readonly onOpenProjectNode?: (node: ProjectTreeNode) => void;
  readonly onClose: () => void;
}

interface SkippedProjectNode {
  readonly id: string;
  readonly label: string;
  readonly reason: string;
}

interface ProjectBatchLoadProgress {
  readonly active: boolean;
  readonly done: number;
  readonly total: number;
}

const BATCH_PARSE_CHUNK_SIZE = 8;
const EMPTY_NODE_ID_SET: ReadonlySet<string> = new Set();
const EMPTY_PER_TAB_MAP: Readonly<Record<string, PerTabAnalysisSettings>> = {};

const SELECT_CLASS =
  'min-h-8 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] transition-[border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]';

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

function formatFixed(value: number | null, digits: number): string {
  if (value === null || !Number.isFinite(value)) return '-';
  return value.toFixed(digits);
}

function formatDistortionD(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '-';
  if (value === 0) return '0.00000';
  if (Math.abs(value) < 1e-4) return value.toExponential(3);
  return value.toFixed(5);
}

function formatSignedPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '-';
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

function formatTabOptionLabel(tab: WorkspaceTabAnalysisSource): string {
  const label = tab.sourceLabel.trim();
  if (!label || label === tab.formula) {
    return tab.formula;
  }
  return `${tab.formula} · ${label}`;
}

function formatSkippedNodeNames(skipped: readonly SkippedProjectNode[]): string {
  const preview = skipped.slice(0, 4).map((item) => item.label);
  const remaining = skipped.length - preview.length;
  return remaining > 0 ? `${preview.join(', ')} (+${remaining})` : preview.join(', ');
}

function downloadBatchCsv(csvText: string): void {
  downloadTextFile(csvText, 'cellstudio-batch-analysis.csv', 'text/csv;charset=utf-8');
}

export function BatchAnalysisModal({
  open,
  initialSource = 'open-tabs',
  analysisTabs,
  activeTabId,
  maxTabs,
  referenceTabId,
  initialCutoffMode,
  sharedSettings,
  perTabSettingsByTabId,
  projectIndex = null,
  selectedProjectNodeIds = EMPTY_NODE_ID_SET,
  projectReferenceNodeId = null,
  activeProjectNodeId = null,
  loadProjectNodeStructure,
  onSetReferenceTabId,
  onSelectTab,
  onOpenProjectNode,
  onClose,
}: BatchAnalysisModalProps) {
  const { t, locale } = useI18n();

  const hasProjectSelection =
    projectIndex !== null &&
    selectedProjectNodeIds.size > 0 &&
    typeof loadProjectNodeStructure === 'function';

  const resolvedInitialSource: BatchAnalysisSourceMode =
    initialSource === 'project-nodes' && hasProjectSelection
      ? 'project-nodes'
      : 'open-tabs';

  const [sourceMode, setSourceMode] =
    useState<BatchAnalysisSourceMode>(resolvedInitialSource);
  const [batchCutoffMode, setBatchCutoffMode] = useState<CutoffMode>(initialCutoffMode);
  const [localProjectRefNodeId, setLocalProjectRefNodeId] = useState<string | null>(
    projectReferenceNodeId,
  );
  const [projectSources, setProjectSources] = useState<
    readonly WorkspaceTabAnalysisSource[]
  >([]);
  const [projectNodesById, setProjectNodesById] = useState<
    ReadonlyMap<string, ProjectTreeNode>
  >(() => new Map());
  const [skippedNodes, setSkippedNodes] = useState<readonly SkippedProjectNode[]>([]);
  const [loadProgress, setLoadProgress] = useState<ProjectBatchLoadProgress>({
    active: false,
    done: 0,
    total: 0,
  });

  const { copied: copiedMarkdown, copy: copyMarkdown } = useCopyFeedback();
  const [copyError, setCopyError] = useState<string | null>(null);
  const prevOpenRef = useRef<boolean>(open);
  const tRef = useRef(t);
  tRef.current = t;

  // Sync initial source and local project reference if modal reopens before exit unmount
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setSourceMode(resolvedInitialSource);
      setLocalProjectRefNodeId(projectReferenceNodeId);
      setBatchCutoffMode(initialCutoffMode);
    }
    prevOpenRef.current = open;
  }, [open, resolvedInitialSource, projectReferenceNodeId, initialCutoffMode]);

  // If project selection disappears while in project-nodes mode, fall back cleanly
  useEffect(() => {
    if (sourceMode === 'project-nodes' && !hasProjectSelection) {
      setSourceMode('open-tabs');
    }
  }, [sourceMode, hasProjectSelection]);

  const projectBatchList = useMemo(
    () =>
      buildProjectBatchNodeList(
        projectIndex,
        selectedProjectNodeIds,
        projectReferenceNodeId,
      ),
    [projectIndex, selectedProjectNodeIds, projectReferenceNodeId],
  );

  // Chunked background parsing for selected project calculation nodes (breaks 12-tab cap)
  useEffect(() => {
    if (
      !open ||
      sourceMode !== 'project-nodes' ||
      !loadProjectNodeStructure ||
      projectBatchList.nodes.length === 0
    ) {
      setLoadProgress({ active: false, done: 0, total: 0 });
      return;
    }

    let cancelled = false;
    const nodes = projectBatchList.nodes;
    const total = nodes.length;
    setLoadProgress({ active: true, done: 0, total });
    setProjectSources([]);
    setSkippedNodes([]);

    const run = async () => {
      const resolvedSources: WorkspaceTabAnalysisSource[] = [];
      const resolvedNodeMap = new Map<string, ProjectTreeNode>();
      const failed: SkippedProjectNode[] = [];
      let completedCount = 0;

      try {
        for (let i = 0; i < total; i += BATCH_PARSE_CHUNK_SIZE) {
          if (cancelled) return;
          const chunk = nodes.slice(i, i + BATCH_PARSE_CHUNK_SIZE);
          const results = await Promise.all(
            chunk.map(async (node) => {
              try {
                return {
                  node,
                  result: await loadProjectNodeStructure(node.id),
                };
              } catch (err) {
                return {
                  node,
                  result: {
                    ok: false as const,
                    message:
                      err instanceof Error && err.message
                        ? err.message
                        : tRef.current('runtime.projectReadFileFailed', {
                            name: node.relativePath,
                          }),
                  },
                };
              }
            }),
          );
          if (cancelled) return;

          for (const { node, result } of results) {
            if (result.ok) {
              resolvedNodeMap.set(node.id, node);
              resolvedSources.push({
                id: node.id,
                formula: formatChemicalFormula(result.structure),
                sourceLabel: node.relativePath,
                isActive: false,
                structure: result.structure,
                projectNodeId: node.id,
                projectFilePath: result.fileEntry.relativePath,
              });
            } else {
              failed.push({
                id: node.id,
                label: node.relativePath,
                reason: result.message,
              });
            }
          }

          completedCount = Math.min(i + chunk.length, total);
          setLoadProgress({ active: completedCount < total, done: completedCount, total });

          if (completedCount < total) {
            await yieldToEventLoop();
          }
        }

        if (cancelled) return;
        setProjectNodesById(resolvedNodeMap);
        setProjectSources(resolvedSources);
        setSkippedNodes(failed);
        setLoadProgress({ active: false, done: total, total });
      } catch {
        if (cancelled) return;
        setProjectNodesById(resolvedNodeMap);
        setProjectSources(resolvedSources);
        setSkippedNodes(failed);
      } finally {
        if (!cancelled) {
          setLoadProgress((prev) =>
            prev.active ? { active: false, done: completedCount, total } : prev,
          );
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [
    open,
    sourceMode,
    projectBatchList.nodes,
    loadProjectNodeStructure,
  ]);

  const isProjectMode = sourceMode === 'project-nodes';
  const projectSourcesWithActive = useMemo<readonly WorkspaceTabAnalysisSource[]>(
    () =>
      projectSources.map((src) => ({
        ...src,
        isActive: src.id === activeProjectNodeId,
      })),
    [projectSources, activeProjectNodeId],
  );
  const activeSources = isProjectMode ? projectSourcesWithActive : analysisTabs;
  const activeReferenceId = isProjectMode ? localProjectRefNodeId : referenceTabId;

  const {
    referenceTabId: effectiveReferenceId,
    referenceLabel,
    rows,
  } = useMemo(
    () =>
      computeBatchBenchmarkRows({
        analysisTabs: activeSources,
        referenceTabId: activeReferenceId,
        cutoffMode: batchCutoffMode,
        sharedSettings,
        perTabSettingsByTabId: isProjectMode ? EMPTY_PER_TAB_MAP : perTabSettingsByTabId,
      }),
    [
      activeSources,
      activeReferenceId,
      batchCutoffMode,
      sharedSettings,
      isProjectMode,
      perTabSettingsByTabId,
    ],
  );

  const customRadiiCount = useMemo(() => {
    const uniqueElements = new Set([
      ...Object.keys(sharedSettings.shannonPresetOverrides),
      ...Object.keys(sharedSettings.shannonRadiusOverrides),
    ]);
    return uniqueElements.size;
  }, [sharedSettings]);

  const showSourceSwitcher =
    hasProjectSelection && (analysisTabs.length > 1 || initialSource === 'open-tabs');

  const sourceOptions: readonly {
    readonly value: BatchAnalysisSourceMode;
    readonly label: string;
  }[] = [
    {
      value: 'open-tabs',
      label: t('batchAnalysis.sourceOpenTabs', { count: analysisTabs.length }),
    },
    {
      value: 'project-nodes',
      label: t('batchAnalysis.sourceProjectNodes', { count: selectedProjectNodeIds.size }),
    },
  ];

  const cutoffOptions: readonly { readonly value: CutoffMode; readonly label: string }[] = [
    { value: 'halide-fixed', label: t('analysis.modeHalideFixed') },
    { value: 'adaptive', label: t('analysis.modeAdaptive') },
    { value: 'covalent', label: t('analysis.modeCovalent') },
  ];

  const handleCopyMarkdown = async () => {
    if (rows.length === 0) return;
    setCopyError(null);
    const md = formatBatchBenchmarkMarkdown(rows, referenceLabel, locale);
    const ok = await copyMarkdown(md);
    if (!ok) {
      setCopyError(t('batchAnalysis.copyFailed'));
    }
  };

  const handleDownloadCsv = () => {
    if (rows.length === 0) return;
    const csv = formatBatchBenchmarkCsv(rows, referenceLabel);
    downloadBatchCsv(csv);
  };

  const handleRowSelect = (rowId: string) => {
    if (isProjectMode) {
      const targetNode = projectNodesById.get(rowId);
      if (targetNode && onOpenProjectNode) {
        onOpenProjectNode(targetNode);
      }
      onClose();
      return;
    }
    onSelectTab(rowId);
    onClose();
  };

  const autoIncludedRefLoaded =
    isProjectMode &&
    projectBatchList.autoIncludedReferenceNodeId !== null &&
    projectNodesById.has(projectBatchList.autoIncludedReferenceNodeId);

  const exportDisabled = rows.length === 0 || (isProjectMode && loadProgress.active);

  const progressRatio =
    loadProgress.total > 0
      ? Math.min(100, Math.round((loadProgress.done / loadProgress.total) * 100))
      : 0;

  const subHeader = (
    <div className="space-y-2.5 py-1">
      {showSourceSwitcher && (
        <div className="flex items-center justify-between gap-2">
          <SegmentedControl<BatchAnalysisSourceMode>
            options={sourceOptions}
            value={sourceMode}
            onChange={setSourceMode}
            ariaLabel={t('batchAnalysis.sourceAria')}
            size="sm"
          />
        </div>
      )}

      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-xs">
          <label
            htmlFor="batch-reference-tab-select"
            className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]"
          >
            {isProjectMode
              ? t('batchAnalysis.referenceNodeLabel')
              : t('batchAnalysis.referenceLabel')}
          </label>
          <select
            id="batch-reference-tab-select"
            aria-label={
              isProjectMode
                ? t('batchAnalysis.referenceNodeSelectAria')
                : t('batchAnalysis.referenceSelectAria')
            }
            value={effectiveReferenceId ?? ''}
            disabled={activeSources.length === 0}
            onChange={(e) => {
              const nextVal = e.target.value || null;
              if (isProjectMode) {
                // Q2: keep project batch reference selection strictly local to this table
                setLocalProjectRefNodeId(nextVal);
              } else {
                onSetReferenceTabId(nextVal);
              }
            }}
            className={`w-full ${SELECT_CLASS}`}
          >
            {activeSources.map((item) => (
              <option key={item.id} value={item.id}>
                {formatTabOptionLabel(item)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1 sm:items-end">
          <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
            {t('batchAnalysis.cutoffModeLabel')}
          </span>
          <SegmentedControl<CutoffMode>
            options={cutoffOptions}
            value={batchCutoffMode}
            onChange={setBatchCutoffMode}
            ariaLabel={t('batchAnalysis.cutoffModeAria')}
            size="sm"
          />
        </div>
      </div>

      {(customRadiiCount > 0 || autoIncludedRefLoaded) && (
        <div className="space-y-0.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
          {autoIncludedRefLoaded && <p>{t('batchAnalysis.includedRefNote')}</p>}
          {customRadiiCount > 0 && (
            <p>{t('batchAnalysis.inheritedRadiiNote', { count: customRadiiCount })}</p>
          )}
        </div>
      )}
    </div>
  );

  const modalSubtitle = isProjectMode
    ? t('batchAnalysis.subtitleProjectNodes', {
        count:
          projectSources.length > 0 ? projectSources.length : projectBatchList.nodes.length,
      })
    : t('batchAnalysis.subtitle', { count: analysisTabs.length });

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t('batchAnalysis.title')}
      subtitle={modalSubtitle}
      closeLabel={t('batchAnalysis.closeLabel')}
      size="xl"
      subHeader={subHeader}
      bodyClassName="px-0! py-0!"
      footerLeading={
        copyError ? (
          <span className="text-[var(--color-danger)]">{copyError}</span>
        ) : (
          <span>
            {isProjectMode
              ? t('batchAnalysis.rowClickProjectHint')
              : t('batchAnalysis.rowClickHint')}
          </span>
        )
      }
      secondaryActions={
        <>
          <Button
            variant="secondary"
            size="sm"
            disabled={exportDisabled}
            onClick={() => void handleCopyMarkdown()}
          >
            {copiedMarkdown ? (
              <Check
                className="h-4 w-4 shrink-0 text-[var(--color-success)]"
                aria-hidden="true"
              />
            ) : (
              <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>
              {copiedMarkdown ? t('common.copied') : t('batchAnalysis.copyMarkdown')}
            </span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={exportDisabled}
            onClick={handleDownloadCsv}
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('batchAnalysis.downloadCsv')}</span>
          </Button>
        </>
      }
      primaryAction={
        <Button variant="primary" size="sm" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="flex flex-col">
        {!isProjectMode && analysisTabs.length <= 1 && (
          <p className="border-b border-[var(--color-border)] bg-[var(--color-surface)] px-5 py-2.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
            {t('batchAnalysis.singleTabHint', { max: maxTabs })}
          </p>
        )}

        {isProjectMode && loadProgress.active && (
          <div
            aria-live="polite"
            className="space-y-2 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-5 py-3"
          >
            <div className="flex items-center justify-between gap-3 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
              <p className="min-w-0 truncate text-[var(--color-text)]">
                {t('batchAnalysis.loadingNodes', {
                  done: loadProgress.done,
                  total: loadProgress.total,
                })}
              </p>
              {loadProgress.total > 0 && (
                <span className="shrink-0 font-mono text-[var(--color-text-muted)]">
                  {progressRatio}%
                </span>
              )}
            </div>
            <div className="h-1 w-full overflow-hidden rounded-sm bg-[var(--color-border)]">
              {loadProgress.done === 0 ? (
                <div className="progress-indeterminate-bar h-full bg-[var(--color-accent)]" />
              ) : (
                <div
                  className="h-full origin-left bg-[var(--color-accent)] transition-[transform] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)]"
                  style={{ transform: `scaleX(${Math.min(1, progressRatio / 100)})` }}
                />
              )}
            </div>
          </div>
        )}

        {isProjectMode && !loadProgress.active && skippedNodes.length > 0 && (
          <div
            role="status"
            className="flex items-start gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-5 py-2.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {t('batchAnalysis.skippedNotice', {
                count: skippedNodes.length,
                names: formatSkippedNodeNames(skippedNodes),
              })}
            </span>
          </div>
        )}

        {isProjectMode && !loadProgress.active && rows.length === 0 ? (
          <p className="px-5 py-8 text-center text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {t('batchAnalysis.noReadableNodes')}
          </p>
        ) : (
          <div className="overflow-x-auto overscroll-x-contain">
            <table className="w-full min-w-[1040px] border-collapse text-left text-[length:var(--text-sm)] leading-[1.45] tabular-nums">
              <thead>
                <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)]">
                  <th
                    scope="col"
                    className="sticky left-0 z-20 min-w-[152px] max-w-[204px] border-r border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-4 py-2.5 font-medium whitespace-nowrap text-[var(--color-text)] sm:min-w-[188px] sm:max-w-[240px]"
                  >
                    {t('batchAnalysis.colStructure')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                  >
                    {t('batchAnalysis.colAbc')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                  >
                    {t('batchAnalysis.colVolume')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                  >
                    {t('batchAnalysis.colDeltaV')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                  >
                    {t('batchAnalysis.colApc')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                  >
                    {t('batchAnalysis.colT')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                  >
                    {t('batchAnalysis.colMu')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                  >
                    {t('batchAnalysis.colMeanBX')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                  >
                    {t('batchAnalysis.colMeanAX')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                  >
                    {t('batchAnalysis.colMeanPhi')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                  >
                    {t('batchAnalysis.colMeanD')}
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-2.5 text-right font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                  >
                    {t('batchAnalysis.colMeanSigma2')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {rows.map((row) => {
                  const isActive = isProjectMode
                    ? row.id === activeProjectNodeId
                    : row.id === activeTabId;
                  const rowBgClass = isActive
                    ? 'bg-[var(--color-accent-subtle)] hover:bg-[var(--color-accent-subtle)]'
                    : 'bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)]';
                  const stickyBgClass = isActive
                    ? 'bg-[var(--color-accent-subtle)] group-hover:bg-[var(--color-accent-subtle)]'
                    : 'bg-[var(--color-surface)] group-hover:bg-[var(--color-surface-hover)]';

                  const rowAriaLabel = isProjectMode
                    ? t('batchAnalysis.openNodePreviewAria', {
                        name: row.sourceTag ?? row.label,
                      })
                    : t('batchAnalysis.switchTabAria', {
                        name: row.sourceTag ? `${row.label} (${row.sourceTag})` : row.label,
                      });

                  return (
                    <tr
                      key={row.id}
                      onClick={() => handleRowSelect(row.id)}
                      className={`group cursor-pointer transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${rowBgClass}`}
                    >
                      <th
                        scope="row"
                        className={`sticky left-0 z-10 min-w-[152px] max-w-[204px] border-r border-[var(--color-border)] px-4 py-2.5 text-left font-normal transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] sm:min-w-[188px] sm:max-w-[240px] ${stickyBgClass}`}
                      >
                        <button
                          type="button"
                          aria-label={rowAriaLabel}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRowSelect(row.id);
                          }}
                          className="block w-full min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                        >
                          <div className="flex items-baseline gap-1.5">
                            <span className="min-w-0 truncate font-semibold text-[var(--color-text)]">
                              {row.label}
                            </span>
                            {row.isReference && (
                              <span className="shrink-0 font-medium text-[var(--color-accent)]">
                                {t('batchAnalysis.referenceMarker')}
                              </span>
                            )}
                            {isActive && (
                              <span className="shrink-0 text-[var(--color-text-muted)]">
                                · {t('batchAnalysis.activeMarker')}
                              </span>
                            )}
                          </div>
                          {row.sourceTag && (
                            <div
                              title={row.sourceTag}
                              className="truncate text-[var(--color-text-muted)]"
                            >
                              {row.sourceTag}
                            </div>
                          )}
                        </button>
                      </th>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-[var(--color-text)]">
                        {row.a.toFixed(3)} / {row.b.toFixed(3)} / {row.c.toFixed(3)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-[var(--color-text)]">
                        {row.volume.toFixed(2)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-medium whitespace-nowrap ${
                          row.isReference
                            ? 'text-[var(--color-accent)]'
                            : 'text-[var(--color-text)]'
                        }`}
                      >
                        {row.isReference
                          ? 'Ref (0.00%)'
                          : formatSignedPct(row.relativeVolumeChangePct)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-[var(--color-text)]">
                        {row.pseudocubicA.toFixed(4)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-[var(--color-text)]">
                        {formatFixed(row.toleranceFactor, 4)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-[var(--color-text)]">
                        {formatFixed(row.octahedralFactor, 4)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-[var(--color-text)]">
                        {formatFixed(row.meanBX, 4)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-[var(--color-text)]">
                        {formatFixed(row.meanAX, 4)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-[var(--color-text)]">
                        {formatFixed(row.meanTiltDeg, 2)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-[var(--color-text)]">
                        {formatDistortionD(row.meanD)}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap text-[var(--color-text)]">
                        {formatFixed(row.meanSigma2, 2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
