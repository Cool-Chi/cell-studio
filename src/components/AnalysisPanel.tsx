import { memo, useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Download,
  Layers,
} from 'lucide-react';
import {
  formatSingleReportCsv,
  formatSingleReportMarkdown,
  type CutoffMode,
  type PerovskiteSiteRole,
  type StructureAnalysisReport,
} from '../analysis';
import type {
  PerTabAnalysisSettings,
  ProjectReferenceCandidate,
  SharedAnalysisSettings,
  SiblingPoscarCandidate,
  WorkspaceTabAnalysisSource,
} from '../hooks/useStructureAnalysis';
import { useCopyFeedback } from '../hooks/useCopyFeedback';
import { usePersistedSectionState } from '../hooks';
import { useI18n } from '../i18n';
import { getElementColor } from '../viewer';
import { AnalysisBondsSection } from './analysis/AnalysisBondsSection';
import {
  formatAnalysisSectionSummaries,
  partitionAnalysisBondRows,
  triggerCsvDownload,
} from './analysis/analysisFormatters';
import { AnalysisLatticeSection } from './analysis/AnalysisLatticeSection';
import { AnalysisOctahedraSection } from './analysis/AnalysisOctahedraSection';
import { AnalysisReferenceSection } from './analysis/AnalysisReferenceSection';
import { AnalysisToleranceSection } from './analysis/AnalysisToleranceSection';
import { Button } from './ui';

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

export const AnalysisPanel = memo(function AnalysisPanel({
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
  const { copied: copiedMarkdown, copy: copyMarkdown } = useCopyFeedback();
  const [copyError, setCopyError] = useState<string | null>(null);
  const {
    overrides: sectionOverrides,
    toggleSection: togglePersistedSection,
    setMany: setManySections,
  } = usePersistedSectionState('analysis', ALL_ANALYSIS_SECTION_KEYS);

  const isPoscarSource = useMemo(() => {
    const trimmed = sourceLabel.trim();
    return /\bposcar\b/i.test(trimmed) && !/\bcontcar\b/i.test(trimmed);
  }, [sourceLabel]);

  const partitionedRows = useMemo(() => partitionAnalysisBondRows(report), [report]);
  const { bondRows, cationDistanceRows, generalPairRows } = partitionedRows;

  const hasReferenceCandidates =
    projectReferenceOption !== null ||
    siblingPoscarOption !== null ||
    analysisTabs.length > 1;

  const isPerovskite = report?.perovskite.isPerovskite ?? false;

  const smartExpanded = useMemo<Record<AnalysisSectionKey, boolean>>(
    () => ({
      reference: hasReferenceCandidates,
      lattice: false,
      perovskite: isPerovskite,
      bonds: true,
      octahedral: false,
    }),
    [hasReferenceCandidates, isPerovskite],
  );

  const toggleSection = useCallback(
    (key: AnalysisSectionKey) => {
      togglePersistedSection(key, smartExpanded[key]);
    },
    [smartExpanded, togglePersistedSection],
  );

  const handleToggleReference = useCallback(() => toggleSection('reference'), [toggleSection]);
  const handleToggleLattice = useCallback(() => toggleSection('lattice'), [toggleSection]);
  const handleTogglePerovskite = useCallback(() => toggleSection('perovskite'), [toggleSection]);
  const handleToggleBonds = useCallback(() => toggleSection('bonds'), [toggleSection]);
  const handleToggleOctahedral = useCallback(() => toggleSection('octahedral'), [toggleSection]);

  if (!report) {
    return null;
  }

  const isSectionExpanded = (key: AnalysisSectionKey): boolean =>
    sectionOverrides[key] ?? smartExpanded[key];

  const allExpanded = ALL_ANALYSIS_SECTION_KEYS.every((key) => isSectionExpanded(key));

  const handleToggleAllSections = () => {
    const next = !allExpanded;
    setManySections({
      reference: next,
      lattice: next,
      perovskite: next,
      bonds: next,
      octahedral: next,
    });
  };

  const handleCopyMarkdown = async () => {
    setCopyError(null);
    const md = formatSingleReportMarkdown(report, locale);
    const ok = await copyMarkdown(md);
    if (!ok) {
      setCopyError(t('analysis.copyFailed'));
    }
  };

  const handleExportCsv = () => {
    const csv = formatSingleReportCsv(report);
    triggerCsvDownload(csv, report.structureName);
  };

  const summaries = formatAnalysisSectionSummaries(report, partitionedRows, isSelfReference, {
    referenceSelf: t('analysis.referenceSummaryRef'),
    pairCount: (count) => t('analysis.pairCountSummary', { count }),
  });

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
            className="ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-1 text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)] transition-[color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
          >
            {allExpanded ? (
              <ChevronsDownUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronsUpDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{allExpanded ? t('analysis.collapseAll') : t('analysis.expandAll')}</span>
          </button>
        </div>

        {copyError && (
          <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]">
            {copyError}
          </p>
        )}
      </section>

      <AnalysisReferenceSection
        report={report}
        summary={summaries.reference}
        expanded={isSectionExpanded('reference')}
        onToggle={handleToggleReference}
        analysisTabs={analysisTabs}
        referenceSelectValue={referenceSelectValue}
        isSelfReference={isSelfReference}
        selfReferenceKind={selfReferenceKind}
        projectReferenceOption={projectReferenceOption}
        siblingPoscarOption={siblingPoscarOption}
        isLoadingReference={isLoadingReference}
        referenceLoadError={referenceLoadError}
        onSelectReferenceValue={onSelectReferenceValue}
      />

      <AnalysisLatticeSection
        report={report}
        summary={summaries.lattice}
        expanded={isSectionExpanded('lattice')}
        onToggle={handleToggleLattice}
        formulaUnitsZOverride={activeTabSettings.formulaUnitsZ}
        onSetFormulaUnitsZ={onSetFormulaUnitsZ}
      />

      <AnalysisToleranceSection
        report={report}
        summary={summaries.perovskite}
        expanded={isSectionExpanded('perovskite')}
        onToggle={handleTogglePerovskite}
        sharedSettings={sharedSettings}
        activeTabSettings={activeTabSettings}
        resolveElementColor={resolveElementColor}
        onSetSiteAssignment={onSetSiteAssignment}
        onClearSiteAssignments={onClearSiteAssignments}
        onSetShannonPresetOverride={onSetShannonPresetOverride}
        onSetShannonRadiusOverride={onSetShannonRadiusOverride}
        onClearShannonOverrides={onClearShannonOverrides}
      />

      <AnalysisBondsSection
        report={report}
        summary={summaries.bonds}
        expanded={isSectionExpanded('bonds')}
        onToggle={handleToggleBonds}
        activeTabSettings={activeTabSettings}
        bondRows={bondRows}
        cationDistanceRows={cationDistanceRows}
        generalPairRows={generalPairRows}
        onSetCutoffMode={onSetCutoffMode}
        onSetPairCutoffOverride={onSetPairCutoffOverride}
        onClearPairCutoffOverrides={onClearPairCutoffOverrides}
        onSetCovalentScale={onSetCovalentScale}
      />

      <AnalysisOctahedraSection
        report={report}
        summary={summaries.octahedral}
        expanded={isSectionExpanded('octahedral')}
        onToggle={handleToggleOctahedral}
        selectedAtomIds={selectedAtomIds}
        resolveElementColor={resolveElementColor}
        onSelectAtoms={onSelectAtoms}
      />
    </div>
  );
});
