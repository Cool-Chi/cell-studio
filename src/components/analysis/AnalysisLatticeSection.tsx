import { memo, useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { StructureAnalysisReport } from '../../analysis';
import { useI18n } from '../../i18n';
import { Button, CollapsibleSection } from '../ui';
import {
  FormulaStepsDisclosure,
  INPUT_CLASS,
} from './AnalysisSectionPrimitives';

export interface AnalysisLatticeSectionProps {
  readonly report: StructureAnalysisReport;
  readonly summary?: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly formulaUnitsZOverride: number | undefined;
  readonly onSetFormulaUnitsZ: (z: number | undefined) => void;
}

export const AnalysisLatticeSection = memo(function AnalysisLatticeSection({
  report,
  summary,
  expanded,
  onToggle,
  formulaUnitsZOverride,
  onSetFormulaUnitsZ,
}: AnalysisLatticeSectionProps) {
  const { t } = useI18n();
  const { lattice } = report;

  const displayedZ = formulaUnitsZOverride ?? lattice.formulaUnitsZ ?? 1;
  const [zDraft, setZDraft] = useState<string>(String(displayedZ));
  const [zFocused, setZFocused] = useState(false);

  // Sync draft whenever active tab/structure Z changes while input is not actively focused
  useEffect(() => {
    if (!zFocused) {
      setZDraft(String(displayedZ));
    }
  }, [displayedZ, zFocused]);

  const zSourceLabel =
    lattice.zSource === 'manual'
      ? t('analysis.zSourceManual')
      : lattice.zSource === 'abx3-nb'
        ? t('analysis.zSourceAbx3')
        : t('analysis.zSourceGcd');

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

  return (
    <CollapsibleSection
      testId="analysis-section-lattice"
      title={t('analysis.latticeTitle')}
      summary={summary}
      expanded={expanded}
      onToggle={onToggle}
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
          {formulaUnitsZOverride !== undefined && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onSetFormulaUnitsZ(undefined)}
              className="min-h-7! px-2!"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('analysis.zAuto')}</span>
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
  );
});
