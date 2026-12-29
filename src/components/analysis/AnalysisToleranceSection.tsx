import { memo, useState } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import type { PerovskiteSiteRole, StructureAnalysisReport } from '../../analysis';
import type {
  PerTabAnalysisSettings,
  SharedAnalysisSettings,
} from '../../hooks/useStructureAnalysis';
import { useI18n } from '../../i18n';
import { Button, CollapsibleSection } from '../ui';
import { formatNumber } from './analysisFormatters';
import {
  DecimalDraftInput,
  DisclosureButton,
  FormulaStepsDisclosure,
  SELECT_CLASS,
} from './AnalysisSectionPrimitives';

export interface AnalysisToleranceSectionProps {
  readonly report: StructureAnalysisReport;
  readonly summary?: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly sharedSettings: SharedAnalysisSettings;
  readonly activeTabSettings: PerTabAnalysisSettings;
  readonly resolveElementColor: (symbol: string) => string;
  readonly onSetSiteAssignment: (element: string, role: PerovskiteSiteRole | undefined) => void;
  readonly onClearSiteAssignments: () => void;
  readonly onSetShannonPresetOverride: (element: string, presetId: string | undefined) => void;
  readonly onSetShannonRadiusOverride: (element: string, radius: number | undefined) => void;
  readonly onClearShannonOverrides: () => void;
}

export const AnalysisToleranceSection = memo(function AnalysisToleranceSection({
  report,
  summary,
  expanded,
  onToggle,
  sharedSettings,
  activeTabSettings,
  resolveElementColor,
  onSetSiteAssignment,
  onClearSiteAssignments,
  onSetShannonPresetOverride,
  onSetShannonRadiusOverride,
  onClearShannonOverrides,
}: AnalysisToleranceSectionProps) {
  const { t } = useI18n();
  const [radiiOpen, setRadiiOpen] = useState(false);
  const { perovskite } = report;

  const hasAnyRadiiOrSiteOverride =
    Object.keys(sharedSettings.shannonPresetOverrides).length > 0 ||
    Object.keys(sharedSettings.shannonRadiusOverrides).length > 0 ||
    Object.keys(activeTabSettings.siteAssignments).length > 0;

  return (
    <CollapsibleSection
      testId="analysis-section-perovskite"
      title={t('analysis.perovskiteTitle')}
      summary={summary}
      expanded={expanded}
      onToggle={onToggle}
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
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('analysis.resetRadii')}</span>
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
  );
});
