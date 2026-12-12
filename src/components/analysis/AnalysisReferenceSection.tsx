import { memo } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { StructureAnalysisReport } from '../../analysis';
import {
  ANALYSIS_REF_PROJECT_VALUE,
  ANALYSIS_REF_SIBLING_POSCAR_VALUE,
  type ProjectReferenceCandidate,
  type SiblingPoscarCandidate,
  type WorkspaceTabAnalysisSource,
} from '../../hooks/useStructureAnalysis';
import { useI18n } from '../../i18n';
import { CollapsibleSection } from '../ui';
import {
  formatSigned,
  formatSignedPct,
  formatTabOptionLabel,
} from './analysisFormatters';
import {
  FormulaStepsDisclosure,
  SELECT_CLASS,
} from './AnalysisSectionPrimitives';

export interface AnalysisReferenceSectionProps {
  readonly report: StructureAnalysisReport;
  readonly summary?: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly analysisTabs: readonly WorkspaceTabAnalysisSource[];
  readonly referenceSelectValue: string;
  readonly isSelfReference: boolean;
  readonly selfReferenceKind: 'project' | 'tab' | null;
  readonly projectReferenceOption: ProjectReferenceCandidate | null;
  readonly siblingPoscarOption: SiblingPoscarCandidate | null;
  readonly isLoadingReference: boolean;
  readonly referenceLoadError: string | null;
  readonly onSelectReferenceValue: (value: string) => void;
}

export const AnalysisReferenceSection = memo(function AnalysisReferenceSection({
  report,
  summary,
  expanded,
  onToggle,
  analysisTabs,
  referenceSelectValue,
  isSelfReference,
  selfReferenceKind,
  projectReferenceOption,
  siblingPoscarOption,
  isLoadingReference,
  referenceLoadError,
  onSelectReferenceValue,
}: AnalysisReferenceSectionProps) {
  const { t } = useI18n();
  const { referenceComparison } = report;

  return (
    <CollapsibleSection
      testId="analysis-section-reference"
      title={t('analysis.referenceTitle')}
      summary={summary}
      expanded={expanded}
      onToggle={onToggle}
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
  );
});
