import { memo, useMemo, useState } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import type { CutoffMode, PairBondStats, StructureAnalysisReport } from '../../analysis';
import type { PerTabAnalysisSettings } from '../../hooks/useStructureAnalysis';
import { useI18n } from '../../i18n';
import { Button, CollapsibleSection, SegmentedControl } from '../ui';
import { formatNumber } from './analysisFormatters';
import {
  DecimalDraftInput,
  DisclosureButton,
} from './AnalysisSectionPrimitives';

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

export interface AnalysisBondsSectionProps {
  readonly report: StructureAnalysisReport;
  readonly summary?: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly activeTabSettings: PerTabAnalysisSettings;
  readonly bondRows: readonly PairBondStats[];
  readonly cationDistanceRows: readonly PairBondStats[];
  readonly generalPairRows: readonly PairBondStats[];
  readonly onSetCutoffMode: (mode: CutoffMode | undefined) => void;
  readonly onSetPairCutoffOverride: (pairKey: string, value: number | undefined) => void;
  readonly onClearPairCutoffOverrides: () => void;
  readonly onSetCovalentScale: (scale: number | undefined) => void;
}

export const AnalysisBondsSection = memo(function AnalysisBondsSection({
  report,
  summary,
  expanded,
  onToggle,
  activeTabSettings,
  bondRows,
  cationDistanceRows,
  generalPairRows,
  onSetCutoffMode,
  onSetPairCutoffOverride,
  onClearPairCutoffOverrides,
  onSetCovalentScale,
}: AnalysisBondsSectionProps) {
  const { t } = useI18n();
  const [cutoffsOpen, setCutoffsOpen] = useState(false);
  const { bonds } = report;

  const cutoffEntries = useMemo(
    () => Object.entries(bonds.pairCutoffs).sort(([a], [b]) => a.localeCompare(b)),
    [bonds.pairCutoffs],
  );

  const hasAnyCutoffOverride = Object.keys(activeTabSettings.pairCutoffOverrides).length > 0;
  const effectiveCutoffMode = activeTabSettings.cutoffMode ?? bonds.effectiveCutoffMode;

  const cutoffModeOptions: readonly { readonly value: CutoffMode; readonly label: string }[] = [
    { value: 'halide-fixed', label: t('analysis.modeHalideFixed') },
    { value: 'adaptive', label: t('analysis.modeAdaptive') },
    { value: 'covalent', label: t('analysis.modeCovalent') },
  ];

  return (
    <CollapsibleSection
      testId="analysis-section-bonds"
      title={t('analysis.bondsTitle')}
      summary={summary}
      expanded={expanded}
      onToggle={onToggle}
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
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('analysis.resetCutoffs')}</span>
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
  );
});
