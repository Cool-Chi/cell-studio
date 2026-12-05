import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import {
  formatBatchBenchmarkCsv,
  formatBatchBenchmarkMarkdown,
  type CutoffMode,
} from '../analysis';
import {
  computeBatchBenchmarkRows,
  type PerTabAnalysisSettings,
  type SharedAnalysisSettings,
  type WorkspaceTabAnalysisSource,
} from '../hooks/useStructureAnalysis';
import { useI18n } from '../i18n';
import { Button, ModalShell, SegmentedControl } from './ui';

export interface BatchAnalysisModalProps {
  readonly open: boolean;
  readonly analysisTabs: readonly WorkspaceTabAnalysisSource[];
  readonly activeTabId: string;
  readonly maxTabs: number;
  readonly referenceTabId: string | null;
  readonly initialCutoffMode: CutoffMode;
  readonly sharedSettings: SharedAnalysisSettings;
  readonly perTabSettingsByTabId: Readonly<Record<string, PerTabAnalysisSettings>>;
  readonly onSetReferenceTabId: (tabId: string | null) => void;
  readonly onSelectTab: (tabId: string) => void;
  readonly onClose: () => void;
}

const SELECT_CLASS =
  'min-h-8 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] transition-[border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]';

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

function downloadBatchCsv(csvText: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'cellstudio-batch-analysis.csv';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function BatchAnalysisModal({
  open,
  analysisTabs,
  activeTabId,
  maxTabs,
  referenceTabId,
  initialCutoffMode,
  sharedSettings,
  perTabSettingsByTabId,
  onSetReferenceTabId,
  onSelectTab,
  onClose,
}: BatchAnalysisModalProps) {
  const { t, locale } = useI18n();
  const [batchCutoffMode, setBatchCutoffMode] = useState<CutoffMode>(initialCutoffMode);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const {
    referenceTabId: effectiveReferenceTabId,
    referenceLabel,
    rows,
  } = useMemo(
    () =>
      computeBatchBenchmarkRows({
        analysisTabs,
        referenceTabId,
        cutoffMode: batchCutoffMode,
        sharedSettings,
        perTabSettingsByTabId,
      }),
    [analysisTabs, referenceTabId, batchCutoffMode, sharedSettings, perTabSettingsByTabId],
  );

  const customRadiiCount = useMemo(() => {
    const uniqueElements = new Set([
      ...Object.keys(sharedSettings.shannonPresetOverrides),
      ...Object.keys(sharedSettings.shannonRadiusOverrides),
    ]);
    return uniqueElements.size;
  }, [sharedSettings]);

  const cutoffOptions: readonly { readonly value: CutoffMode; readonly label: string }[] = [
    { value: 'halide-fixed', label: t('analysis.modeHalideFixed') },
    { value: 'adaptive', label: t('analysis.modeAdaptive') },
    { value: 'covalent', label: t('analysis.modeCovalent') },
  ];

  const handleCopyMarkdown = async () => {
    setCopyError(null);
    const md = formatBatchBenchmarkMarkdown(rows, referenceLabel, locale);
    try {
      await navigator.clipboard.writeText(md);
      setCopiedMarkdown(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedMarkdown(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      setCopyError(t('batchAnalysis.copyFailed'));
    }
  };

  const handleDownloadCsv = () => {
    const csv = formatBatchBenchmarkCsv(rows, referenceLabel);
    downloadBatchCsv(csv);
  };

  const handleRowSelect = (tabId: string) => {
    onSelectTab(tabId);
    onClose();
  };

  const subHeader = (
    <div className="space-y-2 py-1">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-xs">
          <label
            htmlFor="batch-reference-tab-select"
            className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]"
          >
            {t('batchAnalysis.referenceLabel')}
          </label>
          <select
            id="batch-reference-tab-select"
            aria-label={t('batchAnalysis.referenceSelectAria')}
            value={effectiveReferenceTabId ?? ''}
            onChange={(e) => onSetReferenceTabId(e.target.value || null)}
            className={`w-full ${SELECT_CLASS}`}
          >
            {analysisTabs.map((tab) => (
              <option key={tab.id} value={tab.id}>
                {formatTabOptionLabel(tab)}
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

      {customRadiiCount > 0 && (
        <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
          {t('batchAnalysis.inheritedRadiiNote', { count: customRadiiCount })}
        </p>
      )}
    </div>
  );

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t('batchAnalysis.title')}
      subtitle={t('batchAnalysis.subtitle', { count: analysisTabs.length })}
      closeLabel={t('batchAnalysis.closeLabel')}
      size="xl"
      subHeader={subHeader}
      bodyClassName="px-0! py-0!"
      footerLeading={
        copyError ? (
          <span className="text-[var(--color-danger)]">{copyError}</span>
        ) : (
          <span>{t('batchAnalysis.rowClickHint')}</span>
        )
      }
      secondaryActions={
        <>
          <Button variant="secondary" size="sm" onClick={() => void handleCopyMarkdown()}>
            {copiedMarkdown ? (
              <Check className="h-4 w-4 shrink-0 text-[var(--color-success)]" aria-hidden="true" />
            ) : (
              <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>
              {copiedMarkdown ? t('common.copied') : t('batchAnalysis.copyMarkdown')}
            </span>
          </Button>
          <Button variant="secondary" size="sm" onClick={handleDownloadCsv}>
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
        {analysisTabs.length <= 1 && (
          <p className="border-b border-[var(--color-border)] bg-[var(--color-surface)] px-5 py-2.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
            {t('batchAnalysis.singleTabHint', { max: maxTabs })}
          </p>
        )}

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
                const isActive = row.id === activeTabId;
                const rowBgClass = isActive
                  ? 'bg-[var(--color-accent-subtle)] hover:bg-[var(--color-accent-subtle)]'
                  : 'bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)]';
                const stickyBgClass = isActive
                  ? 'bg-[var(--color-accent-subtle)] group-hover:bg-[var(--color-accent-subtle)]'
                  : 'bg-[var(--color-surface)] group-hover:bg-[var(--color-surface-hover)]';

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
                        aria-label={t('batchAnalysis.switchTabAria', {
                          name: row.sourceTag ? `${row.label} (${row.sourceTag})` : row.label,
                        })}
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
                      {row.isReference ? 'Ref (0.00%)' : formatSignedPct(row.relativeVolumeChangePct)}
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
      </div>
    </ModalShell>
  );
}
