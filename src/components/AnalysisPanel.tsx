import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Layers,
} from 'lucide-react';
import {
  formatSingleReportCsv,
  formatSingleReportMarkdown,
  type CutoffMode,
  type FormulaStep,
  type PairBondStats,
  type PerovskiteSiteRole,
  type StructureAnalysisReport,
} from '../analysis';
import {
  ANALYSIS_REF_PROJECT_VALUE,
  ANALYSIS_REF_SIBLING_POSCAR_VALUE,
  type PerTabAnalysisSettings,
  type ProjectReferenceCandidate,
  type SharedAnalysisSettings,
  type SiblingPoscarCandidate,
  type WorkspaceTabAnalysisSource,
} from '../hooks/useStructureAnalysis';
import { useI18n } from '../i18n';
import { getElementColor } from '../viewer';
import { MathFormulaList } from './MathFormulaView';
import { Button, CollapsibleSection, SegmentedControl } from './ui';

type AnalysisSectionKey = 'reference' | 'lattice' | 'perovskite' | 'bonds' | 'octahedral';

const ALL_ANALYSIS_SECTION_KEYS: readonly AnalysisSectionKey[] = [
  'reference',
  'lattice',
  'perovskite',
  'bonds',
  'octahedral',
];

export interface AnalysisPanelProps {
  readonly report: StructureAnalysisReport | null;
  readonly sourceLabel: string;
  readonly analysisTabs: readonly WorkspaceTabAnalysisSource[];
  readonly referenceSelectValue: string;
  readonly isSelfReference: boolean;
  readonly selfReferenceKind: 'project' | 'tab' | null;
  readonly projectReferenceOption: ProjectReferenceCandidate | null;
  readonly siblingPoscarOption: SiblingPoscarCandidate | null;
  readonly isLoadingReference: boolean;
  readonly referenceLoadError: string | null;
  readonly sharedSettings: SharedAnalysisSettings;
  readonly activeTabSettings: PerTabAnalysisSettings;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly onSelectReferenceValue: (value: string) => void;
  readonly onSetFormulaUnitsZ: (z: number | undefined) => void;
  readonly onSetCutoffMode: (mode: CutoffMode | undefined) => void;
  readonly onSetPairCutoffOverride: (pairKey: string, value: number | undefined) => void;
  readonly onClearPairCutoffOverrides: () => void;
  readonly onSetCovalentScale: (scale: number | undefined) => void;
  readonly onSetSiteAssignment: (element: string, role: PerovskiteSiteRole | undefined) => void;
  readonly onClearSiteAssignments: () => void;
  readonly onSetShannonPresetOverride: (element: string, presetId: string | undefined) => void;
  readonly onSetShannonRadiusOverride: (element: string, radius: number | undefined) => void;
  readonly onClearShannonOverrides: () => void;
  readonly onSelectAtoms: (atomIds: readonly string[]) => void;
  /** Optional batch comparison trigger. */
  readonly onOpenBatchAnalysis?: () => void;
  readonly resolveElementColor?: (symbol: string) => string;
}

const INPUT_CLASS =
  'min-h-8 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] tabular-nums transition-[border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]';

const SELECT_CLASS =
  'min-h-8 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] transition-[border-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]';

function formatNumber(value: number | null, digits: number): string {
  if (value === null || !Number.isFinite(value)) return '-';
  return value.toFixed(digits);
}

function formatSigned(value: number, digits: number): string {
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}`;
}

function formatSignedPct(value: number, digits: number): string {
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}%`;
}

function formatTabOptionLabel(tab: WorkspaceTabAnalysisSource): string {
  const label = tab.sourceLabel.trim();
  if (!label || label === tab.formula) {
    return tab.formula;
  }
  return `${tab.formula} · ${label}`;
}

function isExactAtomIdSelection(
  selectedAtomIds: ReadonlySet<string>,
  targetIds: readonly string[],
): boolean {
  if (targetIds.length === 0) return false;
  const uniqueTarget = new Set(targetIds);
  if (selectedAtomIds.size !== uniqueTarget.size) return false;
  for (const id of uniqueTarget) {
    if (!selectedAtomIds.has(id)) return false;
  }
  return true;
}

function sanitizeFilenameBase(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'structure';
}

function triggerCsvDownload(csvText: string, filenameBase: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${sanitizeFilenameBase(filenameBase)}_analysis.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

interface DisclosureButtonProps {
  readonly label: string;
  readonly open: boolean;
  readonly onToggle: () => void;
}

function DisclosureButton({ label, open, onToggle }: DisclosureButtonProps) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex w-full items-center justify-between gap-2 py-1 text-left text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)] transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
    >
      <span className="truncate">{label}</span>
      {open ? (
        <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
      ) : (
        <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
      )}
    </button>
  );
}

interface FormulaStepsDisclosureProps {
  readonly label: string;
  readonly steps: readonly FormulaStep[];
  readonly report: StructureAnalysisReport;
}

function FormulaStepsDisclosure({ label, steps, report }: FormulaStepsDisclosureProps) {
  const [open, setOpen] = useState(false);

  if (steps.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <DisclosureButton label={label} open={open} onToggle={() => setOpen((prev) => !prev)} />
      {open && <MathFormulaList steps={steps} report={report} />}
    </div>
  );
}

interface DecimalDraftInputProps {
  readonly value: number | null;
  readonly ariaLabel: string;
  readonly placeholder?: string;
  readonly min?: number;
  readonly max?: number;
  readonly digits?: number;
  readonly className?: string;
  readonly onCommit: (next: number | undefined) => void;
}

function DecimalDraftInput({
  value,
  ariaLabel,
  placeholder,
  min = 0.01,
  max,
  digits = 2,
  className = '',
  onCommit,
}: DecimalDraftInputProps) {
  const formatted = value !== null && Number.isFinite(value) ? value.toFixed(digits) : '';
  const [draft, setDraft] = useState(formatted);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatted);
    }
  }, [formatted, focused]);

  const commitDraft = () => {
    const trimmed = draft.trim();
    if (trimmed === '') {
      onCommit(undefined);
      return;
    }
    const parsed = Number.parseFloat(trimmed);
    if (!Number.isFinite(parsed) || parsed < min || (max !== undefined && parsed > max)) {
      setDraft(formatted);
      return;
    }
    onCommit(parsed);
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commitDraft();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(formatted);
          e.currentTarget.blur();
        }
      }}
      className={`${INPUT_CLASS} ${className}`.trim()}
    />
  );
}

interface PairGroupTableProps {
  readonly title: string;
  readonly rows: readonly PairBondStats[];
}

function PairGroupTable({ title, rows }: PairGroupTableProps) {
  const { t } = useI18n();
  if (rows.length === 0) return null;

  const getRoleLabel = (roleGroup: PairBondStats['roleGroup']): string | null => {
    if (roleGroup === 'host') return t('analysis.roleHost');
    if (roleGroup === 'dopant') return t('analysis.roleDopant');
    if (roleGroup === 'site-average') return t('analysis.roleSiteAverage');
    return null;
  };

  return (
    <div className="space-y-1.5">
      <h4 className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)]">
        {title}
      </h4>
      <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)] tabular-nums">
        <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,1.1fr)_auto] items-center gap-2 py-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
          <span>{t('analysis.colPair')}</span>
          <span className="text-right">{t('analysis.colMean')}</span>
          <span className="text-right">{t('analysis.colRange')}</span>
          <span className="min-w-9 text-right">{t('analysis.colCn')}</span>
        </div>
        {rows.map((stat) => {
          const roleText = getRoleLabel(stat.roleGroup);
          const rangeText =
            stat.min !== null && stat.max !== null
              ? `${stat.min.toFixed(2)}/${stat.max.toFixed(2)}`
              : '-';
          return (
            <div
              key={`${stat.roleGroup}-${stat.pairKey}`}
              className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,1.1fr)_auto] items-baseline gap-2 py-2 text-[length:var(--text-sm)] leading-[1.4]"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-[var(--color-text)]">{stat.pairKey}</div>
                {roleText && (
                  <div
                    className={`truncate ${
                      stat.roleGroup === 'dopant'
                        ? 'text-[var(--color-accent)]'
                        : 'text-[var(--color-text-muted)]'
                    }`}
                  >
                    {roleText}
                  </div>
                )}
              </div>
              <span className="text-right font-semibold text-[var(--color-text)]">
                {formatNumber(stat.mean, 3)}
              </span>
              <span className="text-right text-[var(--color-text-muted)]">{rangeText}</span>
              <span
                className={`min-w-9 text-right ${
                  stat.cnAnomaly
                    ? 'font-semibold text-[var(--color-warning)]'
                    : 'text-[var(--color-text)]'
                }`}
              >
                {stat.avgCN.toFixed(1)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function AnalysisPanel({
  report,
  sourceLabel,
  analysisTabs,
  referenceSelectValue,
  isSelfReference,
  selfReferenceKind,
  projectReferenceOption,
  siblingPoscarOption,
  isLoadingReference,
  referenceLoadError,
  sharedSettings,
  activeTabSettings,
  selectedAtomIds,
  onSelectReferenceValue,
  onSetFormulaUnitsZ,
  onSetCutoffMode,
  onSetPairCutoffOverride,
  onClearPairCutoffOverrides,
  onSetCovalentScale,
  onSetSiteAssignment,
  onClearSiteAssignments,
  onSetShannonPresetOverride,
  onSetShannonRadiusOverride,
  onClearShannonOverrides,
  onSelectAtoms,
  onOpenBatchAnalysis,
  resolveElementColor = getElementColor,
}: AnalysisPanelProps) {
  const { t, locale } = useI18n();
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [radiiOpen, setRadiiOpen] = useState(false);
  const [cutoffsOpen, setCutoffsOpen] = useState(false);
  const [octahedraListOpen, setOctahedraListOpen] = useState(false);
  const [bridgesListOpen, setBridgesListOpen] = useState(false);
  const [sectionOverrides, setSectionOverrides] = useState<
    Partial<Record<AnalysisSectionKey, boolean>>
  >({});
  const copyTimerRef = useRef<number | null>(null);

  const displayedZ = activeTabSettings.formulaUnitsZ ?? report?.lattice.formulaUnitsZ ?? 1;
  const [zDraft, setZDraft] = useState<string>(String(displayedZ));
  const [zFocused, setZFocused] = useState(false);

  useEffect(() => {
    if (!zFocused) {
      setZDraft(String(displayedZ));
    }
  }, [displayedZ, zFocused]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const isPoscarSource = useMemo(() => {
    const trimmed = sourceLabel.trim();
    return /\bposcar\b/i.test(trimmed) && !/\bcontcar\b/i.test(trimmed);
  }, [sourceLabel]);

  const bondRows = useMemo(() => {
    if (!report) return [];
    const specific = report.bonds.pairs.filter((p) => p.category === 'bond');
    const averages = report.bonds.siteAverages.filter((p) => p.category === 'bond');
    return [...specific, ...averages];
  }, [report]);

  const cationDistanceRows = useMemo(() => {
    if (!report) return [];
    const specific = report.bonds.pairs.filter((p) => p.category === 'cation-distance');
    const averages = report.bonds.siteAverages.filter((p) => p.category === 'cation-distance');
    return [...specific, ...averages];
  }, [report]);

  const generalPairRows = useMemo(() => {
    if (!report) return [];
    return report.bonds.pairs.filter((p) => p.category === 'general');
  }, [report]);

  const cutoffEntries = useMemo(() => {
    if (!report) return [];
    return Object.entries(report.bonds.pairCutoffs).sort(([a], [b]) => a.localeCompare(b));
  }, [report]);

  if (!report) {
    return null;
  }

  const hasAnyRadiiOrSiteOverride =
    Object.keys(sharedSettings.shannonPresetOverrides).length > 0 ||
    Object.keys(sharedSettings.shannonRadiusOverrides).length > 0 ||
    Object.keys(activeTabSettings.siteAssignments).length > 0;

  const hasAnyCutoffOverride = Object.keys(activeTabSettings.pairCutoffOverrides).length > 0;
  const effectiveCutoffMode = activeTabSettings.cutoffMode ?? report.bonds.effectiveCutoffMode;

  const zSourceLabel =
    report.lattice.zSource === 'manual'
      ? t('analysis.zSourceManual')
      : report.lattice.zSource === 'abx3-nb'
        ? t('analysis.zSourceAbx3')
        : t('analysis.zSourceGcd');

  const handleCopyMarkdown = async () => {
    setCopyError(null);
    const md = formatSingleReportMarkdown(report, locale);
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
      setCopyError(t('analysis.copyFailed'));
    }
  };

  const handleExportCsv = () => {
    const csv = formatSingleReportCsv(report);
    triggerCsvDownload(csv, report.structureName);
  };

  const commitZDraft = () => {
    const trimmed = zDraft.trim();
    if (trimmed === '') {
      onSetFormulaUnitsZ(undefined);
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed <= 0 || String(parsed) !== trimmed) {
      setZDraft(String(displayedZ));
      return;
    }
    onSetFormulaUnitsZ(parsed);
  };

  const cutoffModeOptions: readonly { readonly value: CutoffMode; readonly label: string }[] = [
    { value: 'halide-fixed', label: t('analysis.modeHalideFixed') },
    { value: 'adaptive', label: t('analysis.modeAdaptive') },
    { value: 'covalent', label: t('analysis.modeCovalent') },
  ];

  const { lattice, referenceComparison, perovskite, bonds, octahedral } = report;
  const hasDopantBridges =
    octahedral.tiltDopantAdjacent !== null && octahedral.tiltRemoteHost !== null;

  const hasReferenceCandidates =
    projectReferenceOption !== null ||
    siblingPoscarOption !== null ||
    analysisTabs.length > 1;

  const smartExpanded: Record<AnalysisSectionKey, boolean> = {
    reference: hasReferenceCandidates,
    lattice: false,
    perovskite: perovskite.isPerovskite,
    bonds: true,
    octahedral: false,
  };

  const isSectionExpanded = (key: AnalysisSectionKey): boolean =>
    sectionOverrides[key] ?? smartExpanded[key];

  const toggleSection = (key: AnalysisSectionKey) => {
    setSectionOverrides((prev) => ({
      ...prev,
      [key]: !(prev[key] ?? smartExpanded[key]),
    }));
  };

  const allExpanded = ALL_ANALYSIS_SECTION_KEYS.every((key) => isSectionExpanded(key));

  const handleToggleAllSections = () => {
    const next = !allExpanded;
    setSectionOverrides({
      reference: next,
      lattice: next,
      perovskite: next,
      bonds: next,
      octahedral: next,
    });
  };

  const referenceSummary = referenceComparison
    ? `ΔV ${formatSignedPct(referenceComparison.relativeVolumeChangePct, 2)}`
    : isSelfReference
      ? t('analysis.referenceSummaryRef')
      : undefined;

  const latticeSummary = `a_pc ${lattice.pseudocubicA.toFixed(3)} Å · Z=${lattice.formulaUnitsZ}`;

  const perovskiteSummary = perovskite.isPerovskite
    ? `t ${formatNumber(perovskite.toleranceFactor, 3)} · μ ${formatNumber(
        perovskite.octahedralFactor,
        3,
      )}`
    : '-';

  const totalPairRowCount =
    bondRows.length + cationDistanceRows.length + generalPairRows.length;
  const primaryBondRow =
    bondRows.find((row) => row.mean !== null) ??
    generalPairRows.find((row) => row.mean !== null) ??
    null;
  const bondsSummary =
    primaryBondRow && primaryBondRow.mean !== null
      ? `${primaryBondRow.pairKey} ${primaryBondRow.mean.toFixed(2)} Å`
      : totalPairRowCount > 0
        ? t('analysis.pairCountSummary', { count: totalPairRowCount })
        : undefined;

  const octahedralSummaryParts: string[] = [];
  if (octahedral.octahedra.length > 0) {
    if (octahedral.overall.meanD !== null) {
      octahedralSummaryParts.push(`D ${octahedral.overall.meanD.toFixed(3)}`);
    }
    if (octahedral.tiltOverall.meanTiltDeg !== null) {
      octahedralSummaryParts.push(`φ ${octahedral.tiltOverall.meanTiltDeg.toFixed(1)}°`);
    }
  }
  const octahedralSummary =
    octahedralSummaryParts.length > 0 ? octahedralSummaryParts.join(' · ') : undefined;

  return (
    <div className="text-[length:var(--text-body)]">
      {/* 1. Source & Action Bar */}
      <section className="space-y-2 border-b border-[var(--color-border)] pb-3">
        <div className="flex items-baseline justify-between gap-2 text-[length:var(--text-sm)] leading-[1.4]">
          <span className="shrink-0 text-[var(--color-text-muted)]">
            {t('analysis.sourceLabel')}
          </span>
          <span
            title={sourceLabel}
            className="min-w-0 truncate font-medium text-[var(--color-text)]"
          >
            {sourceLabel}
          </span>
        </div>

        {isPoscarSource && (
          <p className="flex items-start gap-1.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('analysis.poscarNotice')}</span>
          </p>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="secondary" size="sm" onClick={() => void handleCopyMarkdown()}>
            {copiedMarkdown ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-[var(--color-success)]" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{copiedMarkdown ? t('common.copied') : t('analysis.copyMarkdown')}</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={handleExportCsv}>
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('analysis.exportCsv')}</span>
          </Button>
          {onOpenBatchAnalysis && (
            <Button variant="secondary" size="sm" onClick={onOpenBatchAnalysis}>
              <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('analysis.batchCompare')}</span>
            </Button>
          )}
          <button
            type="button"
            data-testid="analysis-toggle-all-sections"
            onClick={handleToggleAllSections}
            className="ml-auto shrink-0 whitespace-nowrap rounded px-1.5 py-1 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)] transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
          >
            {allExpanded ? t('analysis.collapseAll') : t('analysis.expandAll')}
          </button>
        </div>

        {copyError && (
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]">
            {copyError}
          </p>
        )}
      </section>

      {/* 2. Reference Structure Comparison */}
      <CollapsibleSection
        testId="analysis-section-reference"
        title={t('analysis.referenceTitle')}
        summary={referenceSummary}
        expanded={isSectionExpanded('reference')}
        onToggle={() => toggleSection('reference')}
      >

        {projectReferenceOption === null &&
        siblingPoscarOption === null &&
        analysisTabs.length <= 1 ? (
          <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {t('analysis.referenceNeedMoreTabs')}
          </p>
        ) : (
          <div className="space-y-2.5">
            <select
              aria-label={t('analysis.referenceSelectAria')}
              value={referenceSelectValue}
              onChange={(e) => onSelectReferenceValue(e.target.value)}
              className={`w-full ${SELECT_CLASS}`}
            >
              <option value="">{t('analysis.referenceNone')}</option>

              {projectReferenceOption && (
                <optgroup label={t('analysis.referenceGroupProject')}>
                  <option value={ANALYSIS_REF_PROJECT_VALUE}>
                    {t('analysis.referenceProjectOption', {
                      label: projectReferenceOption.label,
                    })}
                  </option>
                </optgroup>
              )}

              {siblingPoscarOption && (
                <optgroup label={t('analysis.referenceGroupSibling')}>
                  <option value={ANALYSIS_REF_SIBLING_POSCAR_VALUE}>
                    {t('analysis.referenceSiblingPoscar', {
                      file: siblingPoscarOption.fileName,
                    })}
                  </option>
                </optgroup>
              )}

              {projectReferenceOption !== null || siblingPoscarOption !== null ? (
                <optgroup label={t('analysis.referenceGroupTabs')}>
                  {analysisTabs.map((tab) => (
                    <option key={tab.id} value={tab.id}>
                      {formatTabOptionLabel(tab)}
                    </option>
                  ))}
                </optgroup>
              ) : (
                analysisTabs.map((tab) => (
                  <option key={tab.id} value={tab.id}>
                    {formatTabOptionLabel(tab)}
                  </option>
                ))
              )}
            </select>

            {isLoadingReference && (
              <p
                aria-live="polite"
                className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]"
              >
                {t('analysis.referenceLoading')}
              </p>
            )}

            {referenceLoadError && (
              <p className="flex items-start gap-1.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {t('analysis.referenceLoadFailed', { reason: referenceLoadError })}
                </span>
              </p>
            )}

            {isSelfReference && (
              <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
                {selfReferenceKind === 'project'
                  ? t('analysis.referenceSelfProjectHint')
                  : t('analysis.referenceSelfHint')}
              </p>
            )}

            {referenceComparison && (
              <>
                <div className="space-y-2.5 rounded-lg bg-[var(--color-surface-subtle)] p-3 tabular-nums">
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                    <div>
                      <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                        {t('analysis.deltaVolume')}
                      </div>
                      <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                        {formatSigned(referenceComparison.deltaVolume, 2)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                        {t('analysis.deltaVolumePct')}
                      </div>
                      <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-accent)]">
                        {formatSignedPct(referenceComparison.relativeVolumeChangePct, 2)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-baseline justify-between gap-2 border-t border-[var(--color-border)] pt-2 text-[length:var(--text-sm)] leading-[1.4]">
                    <span className="text-[var(--color-text-muted)]">
                      {t('analysis.deltaApc')}
                    </span>
                    <span className="font-semibold text-[var(--color-text)]">
                      {formatSigned(referenceComparison.deltaPseudocubicA, 4)} (
                      {formatSignedPct(referenceComparison.relativeDeltaPseudocubicAPct, 2)})
                    </span>
                  </div>

                  <div className="space-y-1.5 border-t border-[var(--color-border)] pt-2 text-[length:var(--text-sm)] leading-[1.4]">
                    <div className="text-[var(--color-text-muted)]">
                      {t('analysis.deltaAxes')}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <div className="text-[var(--color-text-muted)]">Δa</div>
                        <div className="font-medium text-[var(--color-text)]">
                          {formatSigned(referenceComparison.deltaA, 3)}
                        </div>
                        <div className="text-[var(--color-text-muted)]">
                          {formatSignedPct(referenceComparison.relativeDeltaAPct, 2)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--color-text-muted)]">Δb</div>
                        <div className="font-medium text-[var(--color-text)]">
                          {formatSigned(referenceComparison.deltaB, 3)}
                        </div>
                        <div className="text-[var(--color-text-muted)]">
                          {formatSignedPct(referenceComparison.relativeDeltaBPct, 2)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--color-text-muted)]">Δc</div>
                        <div className="font-medium text-[var(--color-text)]">
                          {formatSigned(referenceComparison.deltaC, 3)}
                        </div>
                        <div className="text-[var(--color-text-muted)]">
                          {formatSignedPct(referenceComparison.relativeDeltaCPct, 2)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <FormulaStepsDisclosure
                  label={t('analysis.formulaDetails')}
                  steps={referenceComparison.formulaSteps}
                  report={report}
                />
              </>
            )}
          </div>
        )}
      </CollapsibleSection>

      {/* 3. Lattice Parameters & Pseudocubic Constant */}
      <CollapsibleSection
        testId="analysis-section-lattice"
        title={t('analysis.latticeTitle')}
        summary={latticeSummary}
        expanded={isSectionExpanded('lattice')}
        onToggle={() => toggleSection('lattice')}
      >

        <div className="grid grid-cols-3 gap-x-3 gap-y-2.5 rounded-lg bg-[var(--color-surface-subtle)] p-3 tabular-nums">
          <div>
            <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              a (Å)
            </div>
            <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {lattice.a.toFixed(4)}
            </div>
          </div>
          <div>
            <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              b (Å)
            </div>
            <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {lattice.b.toFixed(4)}
            </div>
          </div>
          <div>
            <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              c (Å)
            </div>
            <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {lattice.c.toFixed(4)}
            </div>
          </div>
          <div>
            <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              α (°)
            </div>
            <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {lattice.alpha.toFixed(2)}
            </div>
          </div>
          <div>
            <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              β (°)
            </div>
            <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {lattice.beta.toFixed(2)}
            </div>
          </div>
          <div>
            <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              γ (°)
            </div>
            <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {lattice.gamma.toFixed(2)}
            </div>
          </div>
          <div className="col-span-3 flex items-baseline justify-between gap-2 border-t border-[var(--color-border)] pt-2 text-[length:var(--text-sm)] leading-[1.4]">
            <span className="text-[var(--color-text-muted)]">V (Å³)</span>
            <span className="text-[length:var(--text-body)] font-semibold text-[var(--color-text)]">
              {lattice.volume.toFixed(2)}
            </span>
          </div>
          <div className="col-span-3 flex items-baseline justify-between gap-2 border-t border-[var(--color-border)] pt-2 text-[length:var(--text-sm)] leading-[1.4]">
            <span className="text-[var(--color-text-muted)]">{t('analysis.pseudocubicA')}</span>
            <span className="text-[length:var(--text-body)] font-semibold text-[var(--color-accent)]">
              {lattice.pseudocubicA.toFixed(4)} Å
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 text-[length:var(--text-sm)] leading-[1.4]">
          <div className="min-w-0">
            <div className="font-medium text-[var(--color-text)]">
              {t('analysis.formulaUnitsZ')}
            </div>
            <div className="text-[var(--color-text-muted)]">{zSourceLabel}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {activeTabSettings.formulaUnitsZ !== undefined && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onSetFormulaUnitsZ(undefined)}
                className="min-h-7! px-2!"
              >
                {t('analysis.zAuto')}
              </Button>
            )}
            <input
              type="text"
              inputMode="numeric"
              aria-label={t('analysis.zInputAria')}
              value={zDraft}
              onFocus={() => setZFocused(true)}
              onChange={(e) => setZDraft(e.target.value)}
              onBlur={() => {
                setZFocused(false);
                commitZDraft();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  setZDraft(String(displayedZ));
                  e.currentTarget.blur();
                }
              }}
              className={`w-20 text-right ${INPUT_CLASS}`}
            />
          </div>
        </div>

        <FormulaStepsDisclosure
          label={t('analysis.formulaDetails')}
          steps={lattice.formulaSteps}
          report={report}
        />
      </CollapsibleSection>

      {/* 4. Perovskite ABX3 Tolerance & Octahedral Factors */}
      <CollapsibleSection
        testId="analysis-section-perovskite"
        title={t('analysis.perovskiteTitle')}
        summary={perovskiteSummary}
        expanded={isSectionExpanded('perovskite')}
        onToggle={() => toggleSection('perovskite')}
      >

        {perovskite.isPerovskite ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-lg bg-[var(--color-surface-subtle)] p-3 tabular-nums">
            <div>
              <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                {t('analysis.toleranceFactor')}
              </div>
              <div className="text-[length:var(--text-heading)] font-semibold leading-[1.35] text-[var(--color-text)]">
                {formatNumber(perovskite.toleranceFactor, 4)}
              </div>
            </div>
            <div>
              <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                {t('analysis.octahedralFactor')}
              </div>
              <div className="text-[length:var(--text-heading)] font-semibold leading-[1.35] text-[var(--color-text)]">
                {formatNumber(perovskite.octahedralFactor, 4)}
              </div>
            </div>
            <div className="col-span-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t border-[var(--color-border)] pt-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              <span>r_A = {formatNumber(perovskite.rAEff, 3)} Å</span>
              <span>r_B = {formatNumber(perovskite.rBEff, 3)} Å</span>
              <span>r_X = {formatNumber(perovskite.rXEff, 3)} Å</span>
            </div>
          </div>
        ) : (
          <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {t('analysis.perovskiteNotDetected')}
          </p>
        )}

        {perovskite.missingRadiusElements.length > 0 && (
          <p className="flex items-start gap-1.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {t('analysis.missingRadiusWarning', {
                elements: perovskite.missingRadiusElements.join(', '),
              })}
            </span>
          </p>
        )}

        {/* Collapsible Shannon Radii & Site Assignment Drawer */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <DisclosureButton
                label={t('analysis.radiiSettingsToggle')}
                open={radiiOpen}
                onToggle={() => setRadiiOpen((prev) => !prev)}
              />
            </div>
            {hasAnyRadiiOrSiteOverride && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onClearShannonOverrides();
                  onClearSiteAssignments();
                }}
                className="min-h-7! shrink-0 px-2!"
              >
                {t('analysis.resetRadii')}
              </Button>
            )}
          </div>

          {radiiOpen && (
            <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
              {perovskite.resolvedRadii.map((item) => (
                <div key={item.element} className="space-y-2 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2 text-[length:var(--text-sm)] leading-[1.4] tabular-nums">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                        style={{ backgroundColor: resolveElementColor(item.element) }}
                        aria-hidden="true"
                      />
                      <span className="font-semibold text-[var(--color-text)]">{item.element}</span>
                      <span className="text-[var(--color-text-muted)]">×{item.count}</span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <select
                        aria-label={t('analysis.siteRoleAria', { element: item.element })}
                        value={activeTabSettings.siteAssignments[item.element] ?? item.site}
                        onChange={(e) =>
                          onSetSiteAssignment(
                            item.element,
                            e.target.value as PerovskiteSiteRole,
                          )
                        }
                        className={`w-14 ${SELECT_CLASS}`}
                      >
                        <option value="A">A</option>
                        <option value="B">B</option>
                        <option value="X">X</option>
                        <option value="none">{t('analysis.siteNone')}</option>
                      </select>

                      <DecimalDraftInput
                        value={sharedSettings.shannonRadiusOverrides[item.element] ?? item.radius}
                        ariaLabel={t('analysis.radiusInputAria', { element: item.element })}
                        placeholder="Å"
                        min={0.1}
                        max={4.0}
                        digits={2}
                        className="w-[70px] text-right"
                        onCommit={(val) => onSetShannonRadiusOverride(item.element, val)}
                      />
                    </div>
                  </div>

                  {item.availablePresets.length > 1 && (
                    <select
                      aria-label={t('analysis.presetSelectAria', { element: item.element })}
                      value={
                        sharedSettings.shannonPresetOverrides[item.element] ??
                        item.presetId ??
                        item.availablePresets[0]!.id
                      }
                      onChange={(e) => onSetShannonPresetOverride(item.element, e.target.value)}
                      className={`w-full ${SELECT_CLASS}`}
                    >
                      {item.availablePresets.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.label} ({preset.radius.toFixed(2)} Å)
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <FormulaStepsDisclosure
          label={t('analysis.formulaDetails')}
          steps={perovskite.formulaSteps}
          report={report}
        />
      </CollapsibleSection>

      {/* 5. Pairwise Distances & Coordination Number */}
      <CollapsibleSection
        testId="analysis-section-bonds"
        title={t('analysis.bondsTitle')}
        summary={bondsSummary}
        expanded={isSectionExpanded('bonds')}
        onToggle={() => toggleSection('bonds')}
      >

        <SegmentedControl<CutoffMode>
          options={cutoffModeOptions}
          value={effectiveCutoffMode}
          onChange={(mode) => onSetCutoffMode(mode)}
          ariaLabel={t('analysis.cutoffModeAria')}
          size="sm"
          fullWidth
        />

        {effectiveCutoffMode === 'covalent' && (
          <div className="flex items-center justify-between gap-3 text-[length:var(--text-sm)] leading-[1.4]">
            <span className="text-[var(--color-text-muted)]">
              {t('analysis.covalentScaleLabel')}
            </span>
            <DecimalDraftInput
              value={activeTabSettings.covalentScale ?? bonds.covalentScale}
              ariaLabel={t('analysis.covalentScaleAria')}
              min={1.0}
              max={1.5}
              digits={2}
              className="w-20 text-right"
              onCommit={(val) => onSetCovalentScale(val)}
            />
          </div>
        )}

        {bonds.hasCnAnomaly && (
          <p className="flex items-start gap-1.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('analysis.cnAnomalyWarning')}</span>
          </p>
        )}

        {bondRows.length === 0 &&
        cationDistanceRows.length === 0 &&
        generalPairRows.length === 0 ? (
          <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {t('analysis.noPairsFound')}
          </p>
        ) : (
          <div className="space-y-3.5">
            <PairGroupTable title={t('analysis.bondLengthGroup')} rows={bondRows} />
            <PairGroupTable
              title={t('analysis.cationDistanceGroup')}
              rows={cationDistanceRows}
            />
            <PairGroupTable title={t('analysis.generalPairsGroup')} rows={generalPairRows} />
          </div>
        )}

        {cutoffEntries.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <DisclosureButton
                  label={t('analysis.pairCutoffsToggle')}
                  open={cutoffsOpen}
                  onToggle={() => setCutoffsOpen((prev) => !prev)}
                />
              </div>
              {hasAnyCutoffOverride && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onClearPairCutoffOverrides}
                  className="min-h-7! shrink-0 px-2!"
                >
                  {t('analysis.resetCutoffs')}
                </Button>
              )}
            </div>

            {cutoffsOpen && (
              <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
                {cutoffEntries.map(([pairKey, cutoffVal]) => (
                  <div
                    key={pairKey}
                    className="flex items-center justify-between gap-2 py-2 text-[length:var(--text-sm)] leading-[1.4] tabular-nums"
                  >
                    <span
                      className={`font-medium ${
                        activeTabSettings.pairCutoffOverrides[pairKey] !== undefined
                          ? 'text-[var(--color-accent)]'
                          : 'text-[var(--color-text)]'
                      }`}
                    >
                      {pairKey}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <DecimalDraftInput
                        value={activeTabSettings.pairCutoffOverrides[pairKey] ?? cutoffVal}
                        ariaLabel={t('analysis.pairCutoffInputAria', { pair: pairKey })}
                        min={0.5}
                        max={12.0}
                        digits={2}
                        className="w-20 text-right"
                        onCommit={(val) => onSetPairCutoffOverride(pairKey, val)}
                      />
                      <span className="text-[var(--color-text-muted)]">Å</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CollapsibleSection>

      {/* 6. Octahedral Distortion, Tilting & 3D Linkage */}
      <CollapsibleSection
        testId="analysis-section-octahedral"
        title={t('analysis.octahedralTitle')}
        summary={octahedralSummary}
        expanded={isSectionExpanded('octahedral')}
        onToggle={() => toggleSection('octahedral')}
      >

        {octahedral.octahedra.length === 0 ? (
          <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {t('analysis.noOctahedra')}
          </p>
        ) : (
          <div className="space-y-3">
            <div className="space-y-2.5 rounded-lg bg-[var(--color-surface-subtle)] p-3 tabular-nums">
              <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                <div>
                  <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    {t('analysis.validOctahedra')}
                  </div>
                  <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                    {octahedral.overall.validCount} / {octahedral.overall.count}
                  </div>
                </div>
                <div>
                  <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    {t('analysis.meanTiltPhi')}
                  </div>
                  <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-accent)]">
                    {octahedral.tiltOverall.meanTiltDeg !== null
                      ? `${octahedral.tiltOverall.meanTiltDeg.toFixed(2)}°`
                      : '-'}
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    {t('analysis.meanMaxD')}
                  </div>
                  <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                    {formatNumber(octahedral.overall.meanD, 5)} /{' '}
                    {formatNumber(octahedral.overall.maxD, 5)}
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    {t('analysis.meanMaxSigma2')}
                  </div>
                  <div className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                    {formatNumber(octahedral.overall.meanSigma2, 2)} /{' '}
                    {formatNumber(octahedral.overall.maxSigma2, 2)} °²
                  </div>
                </div>
              </div>

              {octahedral.bridges.length > 0 && (
                <div className="space-y-1 border-t border-[var(--color-border)] pt-2 text-[length:var(--text-sm)] leading-[1.4]">
                  <div className="text-[var(--color-text-muted)]">{t('analysis.tiltByAxis')}</div>
                  <div className="grid grid-cols-3 gap-2">
                    {(['a', 'b', 'c'] as const).map((axis) => {
                      const summary = octahedral.tiltByAxis[axis];
                      return (
                        <div key={axis}>
                          <div className="text-[var(--color-text-muted)]">
                            {axis} ({summary.count})
                          </div>
                          <div className="font-medium text-[var(--color-text)]">
                            {summary.meanTiltDeg !== null
                              ? `${summary.meanTiltDeg.toFixed(2)}°`
                              : '-'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {octahedral.hostSummary && octahedral.dopantSummary && (
                <div className="space-y-1.5 border-t border-[var(--color-border)] pt-2 text-[length:var(--text-sm)] leading-[1.4]">
                  <div className="text-[var(--color-text-muted)]">
                    {t('analysis.hostVsDopantOcta')}
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-medium text-[var(--color-text)]">
                      {octahedral.hostSummary.label} ({octahedral.hostSummary.validCount})
                    </span>
                    <span className="text-[var(--color-text-muted)]">
                      D={formatNumber(octahedral.hostSummary.meanD, 4)} · σ²=
                      {formatNumber(octahedral.hostSummary.meanSigma2, 2)}°²
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-medium text-[var(--color-accent)]">
                      {octahedral.dopantSummary.label} ({octahedral.dopantSummary.validCount})
                    </span>
                    <span className="text-[var(--color-text-muted)]">
                      D={formatNumber(octahedral.dopantSummary.meanD, 4)} · σ²=
                      {formatNumber(octahedral.dopantSummary.meanSigma2, 2)}°²
                    </span>
                  </div>
                </div>
              )}

              {hasDopantBridges && octahedral.tiltDopantAdjacent && octahedral.tiltRemoteHost && (
                <div className="space-y-1.5 border-t border-[var(--color-border)] pt-2 text-[length:var(--text-sm)] leading-[1.4]">
                  <div className="text-[var(--color-text-muted)]">
                    {t('analysis.dopantVsRemoteBridges')}
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-medium text-[var(--color-accent)]">
                      {t('analysis.dopantBridgeTag')} ({octahedral.tiltDopantAdjacent.count})
                    </span>
                    <span className="text-[var(--color-text)]">
                      φ={formatNumber(octahedral.tiltDopantAdjacent.meanTiltDeg, 2)}°
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-medium text-[var(--color-text)]">
                      {t('analysis.hostBridgeTag')} ({octahedral.tiltRemoteHost.count})
                    </span>
                    <span className="text-[var(--color-text)]">
                      φ={formatNumber(octahedral.tiltRemoteHost.meanTiltDeg, 2)}°
                    </span>
                  </div>
                </div>
              )}
            </div>

            <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
              {t('analysis.clickRowHighlightHint')}
            </p>

            {/* Per-octahedron interactive list */}
            <div className="space-y-1.5">
              <DisclosureButton
                label={t('analysis.octahedraListToggle', { count: octahedral.octahedra.length })}
                open={octahedraListOpen}
                onToggle={() => setOctahedraListOpen((prev) => !prev)}
              />

              {octahedraListOpen && (
                <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)] tabular-nums">
                  {octahedral.octahedra.map((oct) => {
                    const isSelected = isExactAtomIdSelection(
                      selectedAtomIds,
                      oct.highlightAtomIds,
                    );
                    return (
                      <button
                        key={oct.centerAtomId}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => onSelectAtoms(oct.highlightAtomIds)}
                        className={`flex w-full items-center justify-between gap-2 px-1.5 py-2 text-left text-[length:var(--text-sm)] leading-[1.4] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                          isSelected
                            ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)]'
                            : 'hover:bg-[var(--color-surface-hover)]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                            style={{ backgroundColor: resolveElementColor(oct.centerElement) }}
                            aria-hidden="true"
                          />
                          <span className="truncate font-medium text-[var(--color-text)]">
                            {oct.centerElement} #{oct.centerAtomIndex + 1}
                          </span>
                          {oct.isDopantCenter && (
                            <span className="shrink-0 text-[var(--color-accent)]">
                              {t('analysis.roleDopant')}
                            </span>
                          )}
                        </span>
                        {oct.valid ? (
                          <span className="shrink-0 text-right text-[var(--color-text-muted)]">
                            D={formatNumber(oct.distortionIndexD, 4)} · σ²=
                            {formatNumber(oct.bondAngleVarianceSigma2, 1)}°²
                          </span>
                        ) : (
                          <span className="shrink-0 font-medium text-[var(--color-warning)]">
                            {t('analysis.invalidCnBadge', { cn: oct.cn })}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* B-X-B' bridge interactive list */}
            {octahedral.bridges.length > 0 && (
              <div className="space-y-1.5">
                <DisclosureButton
                  label={t('analysis.bridgesListToggle', { count: octahedral.bridges.length })}
                  open={bridgesListOpen}
                  onToggle={() => setBridgesListOpen((prev) => !prev)}
                />

                {bridgesListOpen && (
                  <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)] tabular-nums">
                    {octahedral.bridges.map((bridge, index) => {
                      const isSelected = isExactAtomIdSelection(
                        selectedAtomIds,
                        bridge.bridgeAtomIds,
                      );
                      return (
                        <button
                          key={`${bridge.b1AtomId}-${bridge.xAtomId}-${bridge.b2AtomId}-${index}`}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => onSelectAtoms(bridge.bridgeAtomIds)}
                          className={`flex w-full items-center justify-between gap-2 px-1.5 py-2 text-left text-[length:var(--text-sm)] leading-[1.4] transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                            isSelected
                              ? 'bg-[var(--color-accent-subtle)] text-[var(--color-text)]'
                              : 'hover:bg-[var(--color-surface-hover)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[var(--color-text)]">
                              {bridge.b1Element}-{bridge.xElement}-{bridge.b2Element}
                            </div>
                            <div className="flex items-center gap-1.5 text-[var(--color-text-muted)]">
                              <span>{t('analysis.axisTag', { axis: bridge.axis })}</span>
                              {hasDopantBridges && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span
                                    className={
                                      bridge.involvesDopant
                                        ? 'text-[var(--color-accent)]'
                                        : 'text-[var(--color-text-muted)]'
                                    }
                                  >
                                    {bridge.involvesDopant
                                      ? t('analysis.dopantBridgeTag')
                                      : t('analysis.hostBridgeTag')}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                          <span className="shrink-0 text-right text-[var(--color-text)]">
                            {bridge.bridgeAngleDeg.toFixed(1)}°{' '}
                            <span className="text-[var(--color-text-muted)]">
                              (φ={bridge.tiltAngleDeg.toFixed(1)}°)
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <FormulaStepsDisclosure
              label={t('analysis.formulaDefinitions')}
              steps={octahedral.formulaSteps}
              report={report}
            />
          </div>
        )}
      </CollapsibleSection>
    </div>
  );
}
