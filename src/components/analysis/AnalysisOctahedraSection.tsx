import { memo, useState } from 'react';
import type { StructureAnalysisReport } from '../../analysis';
import { useI18n } from '../../i18n';
import { CollapsibleSection } from '../ui';
import { formatNumber, isExactAtomIdSelection } from './analysisFormatters';
import {
  DisclosureButton,
  FormulaStepsDisclosure,
} from './AnalysisSectionPrimitives';

export interface AnalysisOctahedraSectionProps {
  readonly report: StructureAnalysisReport;
  readonly summary?: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly selectedAtomIds: ReadonlySet<string>;
  readonly resolveElementColor: (symbol: string) => string;
  readonly onSelectAtoms: (atomIds: readonly string[]) => void;
}

export const AnalysisOctahedraSection = memo(function AnalysisOctahedraSection({
  report,
  summary,
  expanded,
  onToggle,
  selectedAtomIds,
  resolveElementColor,
  onSelectAtoms,
}: AnalysisOctahedraSectionProps) {
  const { t } = useI18n();
  const [octahedraListOpen, setOctahedraListOpen] = useState(false);
  const [bridgesListOpen, setBridgesListOpen] = useState(false);

  const { octahedral } = report;
  const hasDopantBridges =
    octahedral.tiltDopantAdjacent !== null && octahedral.tiltRemoteHost !== null;

  return (
    <CollapsibleSection
      testId="analysis-section-octahedral"
      title={t('analysis.octahedralTitle')}
      summary={summary}
      expanded={expanded}
      onToggle={onToggle}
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
                    const axisSummary = octahedral.tiltByAxis[axis];
                    return (
                      <div key={axis}>
                        <div className="text-[var(--color-text-muted)]">
                          {axis} ({axisSummary.count})
                        </div>
                        <div className="font-medium text-[var(--color-text)]">
                          {axisSummary.meanTiltDeg !== null
                            ? `${axisSummary.meanTiltDeg.toFixed(2)}°`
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
  );
});
