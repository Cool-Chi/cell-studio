import { memo, useMemo } from 'react';
import {
  ArrowDownLeft,
  ArrowDownRight,
  ArrowUpLeft,
  ArrowUpRight,
  Maximize2,
  MoveHorizontal,
  MoveVertical,
  RotateCcw,
} from 'lucide-react';
import {
  resolveEnergyAxisTitle,
  type DosOrientation,
  type EnergySliderTrackMode,
  type EnergySliderTrackResult,
  type FermiSource,
  type PlotAspectRatioPreset,
  type SpinGapInfo,
} from '../../../analysis/electronic';
import {
  applyLockEnergyWindowToggle,
  type ElectronicPlotSettings,
} from '../../../hooks';
import { useI18n } from '../../../i18n';
import {
  Button,
  CollapsibleSection,
  DualRangeSlider,
  SegmentedControl,
  SliderField,
  Switch,
  type SegmentedControlOption,
} from '../../ui';
import {
  LEGEND_CORNER_POSITIONS,
  matchesLegendCorner,
  type LegendCornerKey,
} from '../legendDragMath';

const ENERGY_AXIS_TITLE_PRESET_VALUES = [
  '',
  'E - E_VBM (eV)',
  'E - E_F (eV)',
  'Energy (eV)',
] as const;

const LEGEND_CORNER_KEYS: readonly LegendCornerKey[] = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
];

const LEGEND_CORNER_ICONS: Readonly<Record<LegendCornerKey, typeof ArrowUpLeft>> = {
  'top-left': ArrowUpLeft,
  'top-right': ArrowUpRight,
  'bottom-left': ArrowDownLeft,
  'bottom-right': ArrowDownRight,
};

export const DOS_MAX_SLIDER_MIN = 10;
export const DOS_MAX_SLIDER_MAX = 200;
export const DOS_MAX_SLIDER_STEP = 1;

export type EnergyWindowActionMode = 'to-full' | 'to-auto' | 'auto-idle';

/**
 * Resolve the single state-toggle button mode for the Energy Window header:
 * - `'to-full'`: default Auto window on fine (±8 eV) track with a wider dataset -> show "Full range"
 * - `'to-auto'`: full-range track or manually adjusted energy window -> show "Auto"
 * - `'auto-idle'`: default Auto window on a dataset already narrower than ±8 eV -> show active "Auto"
 */
export function resolveEnergyWindowActionMode(
  isEnergyAuto: boolean,
  trackMode: EnergySliderTrackMode,
  canExpandFull: boolean,
): EnergyWindowActionMode {
  if (isEnergyAuto && trackMode === 'fine') {
    return canExpandFull ? 'to-full' : 'auto-idle';
  }
  return 'to-auto';
}

export interface ElectronicAxesSectionProps {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly resolvedLayout: 'linked' | 'band' | 'dos';
  readonly hasDos: boolean;
  readonly hasBandGap: boolean;
  readonly hasLegendItems?: boolean;
  readonly fermiSource?: FermiSource | null;
  readonly hasFermi?: boolean;
  readonly activeSpinGap: SpinGapInfo | null;
  readonly plotSettings: ElectronicPlotSettings;
  readonly activeEnergyWindow: readonly [number, number];
  readonly energySliderTrack: EnergySliderTrackResult;
  readonly energyWindowActionMode: EnergyWindowActionMode;
  readonly skipBandGapHint: string | null;
  readonly activeDosMaxValue: number;
  readonly isDosMaxAuto: boolean;
  readonly autoDosMax: number;
  readonly activeSmearing: number;
  readonly activeLineWidth: number;
  readonly activeDosFillOpacity: number;
  readonly activeFontScale: number;
  readonly onEnergyWindowAction: () => void;
  readonly onSchedulePlotSettingsPatch: (patch: Partial<ElectronicPlotSettings>) => void;
  readonly onUpdatePlotSettings: (patch: Partial<ElectronicPlotSettings>) => void;
  readonly onResetAllPlotSettings: () => void;
}

export const ElectronicAxesSection = memo(function ElectronicAxesSection({
  expanded,
  onToggle,
  resolvedLayout,
  hasDos,
  hasBandGap,
  hasLegendItems = false,
  fermiSource = null,
  hasFermi = true,
  activeSpinGap,
  plotSettings,
  activeEnergyWindow,
  energySliderTrack,
  energyWindowActionMode,
  skipBandGapHint,
  activeDosMaxValue,
  isDosMaxAuto,
  autoDosMax,
  activeSmearing,
  activeLineWidth,
  activeDosFillOpacity,
  activeFontScale,
  onEnergyWindowAction,
  onSchedulePlotSettingsPatch,
  onUpdatePlotSettings,
  onResetAllPlotSettings,
}: ElectronicAxesSectionProps) {
  const { t } = useI18n();

  const autoEnergyAxisTitle = resolveEnergyAxisTitle({
    fermiSource,
    hasFermi,
    fallbackLabel: t('electronic.energyAxisTitle'),
    absoluteFallbackLabel: t('electronic.energyAxisTitleAbsolute'),
  });
  const trimmedAxisOverride = plotSettings.energyAxisTitleOverride.trim();

  const legendCornerLabels: Readonly<Record<LegendCornerKey, string>> = useMemo(
    () => ({
      'top-left': t('electronic.legendCornerTopLeft'),
      'top-right': t('electronic.legendCornerTopRight'),
      'bottom-left': t('electronic.legendCornerBottomLeft'),
      'bottom-right': t('electronic.legendCornerBottomRight'),
    }),
    [t],
  );

  const dosOrientationOptions = useMemo<readonly SegmentedControlOption<DosOrientation>[]>(
    () => [
      {
        value: 'horizontal',
        label: t('electronic.dosOrientHorizontal'),
        icon: <MoveHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'vertical',
        label: t('electronic.dosOrientVertical'),
        icon: <MoveVertical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
    ],
    [t],
  );

  const aspectRatioOptions = useMemo<readonly SegmentedControlOption<PlotAspectRatioPreset>[]>(
    () => [
      { value: 'auto', label: t('electronic.aspectAuto') },
      { value: '16:9', label: t('electronic.aspect16x9') },
      { value: '4:3', label: t('electronic.aspect4x3') },
    ],
    [t],
  );

  return (
    <CollapsibleSection
      title={t('electronic.layoutAxesSection')}
      expanded={expanded}
      onToggle={onToggle}
    >
      <div className="space-y-3">
        {resolvedLayout === 'dos' && hasDos && (
          <div className="space-y-1.5">
            <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
              {t('electronic.dosOrientationLabel')}
            </span>
            <SegmentedControl
              options={dosOrientationOptions}
              value={plotSettings.dosOrientation}
              onChange={(next) => onUpdatePlotSettings({ dosOrientation: next })}
              ariaLabel={t('electronic.dosOrientationAria')}
              size="sm"
              fullWidth
            />
          </div>
        )}

        {/* Energy Window: Dual-Thumb Range Slider + Auto Reset + Lock Switch */}
        <div className="space-y-2">
          <DualRangeSlider
            label={t('electronic.energyWindowLabel')}
            value={activeEnergyWindow}
            min={energySliderTrack.trackBounds[0]}
            max={energySliderTrack.trackBounds[1]}
            step={0.1}
            minGap={0.5}
            onChange={(next) => onSchedulePlotSettingsPatch({ energyWindow: next })}
            formatRange={(val) =>
              t('electronic.energyRangeReadout', {
                min: val[0].toFixed(1),
                max: val[1].toFixed(1),
              })
            }
            formatBound={(v) => `${v.toFixed(1)} eV`}
            minThumbAriaLabel={t('electronic.energyMinThumbAria')}
            maxThumbAriaLabel={t('electronic.energyMaxThumbAria')}
            resetAction={
              <Button
                variant={energyWindowActionMode === 'auto-idle' ? 'secondary' : 'ghost'}
                size="sm"
                title={
                  energyWindowActionMode === 'to-full'
                    ? t('electronic.energyTrackToFullTitle')
                    : t('electronic.energyWindowResetAutoTitle')
                }
                data-testid="electronic-energy-action-btn"
                data-action-mode={energyWindowActionMode}
                onClick={onEnergyWindowAction}
                className="min-h-7! px-2!"
              >
                {energyWindowActionMode === 'to-full' ? (
                  <Maximize2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {energyWindowActionMode === 'to-full'
                    ? t('electronic.energyTrackFullLabel')
                    : t('electronic.presetAuto')}
                </span>
              </Button>
            }
          />

          <div className="space-y-1">
            <Switch
              checked={plotSettings.lockEnergyWindow}
              onChange={(checked) =>
                onUpdatePlotSettings(
                  applyLockEnergyWindowToggle(plotSettings, checked, activeEnergyWindow),
                )
              }
              label={t('electronic.lockEnergyWindowLabel')}
              size="sm"
            />
            {plotSettings.lockEnergyWindow && (
              <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                {t('electronic.lockEnergyWindowHint')}
              </p>
            )}
          </div>
        </div>

        {/* Skip Band Gap (Energy Axis Break) */}
        {hasBandGap && (
          <div className="space-y-1">
            <Switch
              checked={plotSettings.skipBandGap}
              onChange={(checked) => onUpdatePlotSettings({ skipBandGap: checked })}
              disabled={!activeSpinGap || activeSpinGap.isMetal}
              label={t('electronic.skipBandGapLabel')}
              size="sm"
            />
            {skipBandGapHint && (
              <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                {skipBandGapHint}
              </p>
            )}
          </div>
        )}

        {/* DOS Max: Single Slider + Auto Reset */}
        {hasDos && (
          <SliderField
            label={t('electronic.dosMaxLabel')}
            value={activeDosMaxValue}
            min={DOS_MAX_SLIDER_MIN}
            max={DOS_MAX_SLIDER_MAX}
            step={DOS_MAX_SLIDER_STEP}
            formatValue={(v) =>
              isDosMaxAuto
                ? t('electronic.dosMaxAutoReadout', { value: autoDosMax.toFixed(1) })
                : `${Math.round(v)}`
            }
            onChange={(v) => onSchedulePlotSettingsPatch({ dosMax: v })}
            resetAction={
              <Button
                variant={isDosMaxAuto ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => onUpdatePlotSettings({ dosMax: null })}
                className="min-h-7! px-2!"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.presetAuto')}</span>
              </Button>
            }
          />
        )}

        {/* Gaussian Smearing */}
        {hasDos && (
          <SliderField
            label={t('electronic.dosSmearingLabel')}
            value={activeSmearing}
            min={0}
            max={0.3}
            step={0.01}
            formatValue={(v) => `${v.toFixed(2)} eV`}
            onChange={(v) => onSchedulePlotSettingsPatch({ dosSmearing: v })}
          />
        )}

        {/* Line Width */}
        <SliderField
          label={t('electronic.lineWidthLabel')}
          value={activeLineWidth}
          min={1.0}
          max={3.0}
          step={0.1}
          formatValue={(v) => `${v.toFixed(1)} px`}
          onChange={(v) => onSchedulePlotSettingsPatch({ lineWidth: v })}
        />

        {/* DOS Fill Opacity */}
        {hasDos && (
          <SliderField
            label={t('electronic.dosFillOpacityLabel')}
            value={activeDosFillOpacity}
            min={0}
            max={0.6}
            step={0.02}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onSchedulePlotSettingsPatch({ dosFillOpacity: v })}
          />
        )}

        {/* Aspect Ratio Preset */}
        <div className="space-y-1.5">
          <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
            {t('electronic.aspectRatioLabel')}
          </span>
          <SegmentedControl
            options={aspectRatioOptions}
            value={plotSettings.aspectRatioPreset}
            onChange={(next) => onUpdatePlotSettings({ aspectRatioPreset: next })}
            ariaLabel={t('electronic.aspectRatioAria')}
            size="sm"
            fullWidth
          />
        </div>

        {/* Energy Axis Title Override */}
        <div className="space-y-2 border-t border-[var(--color-border)] pt-2.5">
          <label
            htmlFor="electronic-energy-axis-title-input"
            className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]"
          >
            {t('electronic.energyAxisTitleLabel')}
          </label>
          <div
            role="group"
            aria-label={t('electronic.energyAxisTitlePresetsAria')}
            data-testid="electronic-energy-axis-presets"
            className="grid grid-cols-2 gap-1.5"
          >
            {ENERGY_AXIS_TITLE_PRESET_VALUES.map((preset) => {
              const isActive =
                preset === ''
                  ? trimmedAxisOverride === ''
                  : trimmedAxisOverride === preset;
              const label = preset === '' ? t('electronic.presetAuto') : preset;
              return (
                <Button
                  key={preset || 'auto'}
                  variant={isActive ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={isActive}
                  data-testid={`electronic-energy-axis-preset-${preset === '' ? 'auto' : preset}`}
                  onClick={() =>
                    onUpdatePlotSettings({ energyAxisTitleOverride: preset })
                  }
                  className="min-w-0 justify-center truncate font-mono"
                >
                  <span className="truncate">{label}</span>
                </Button>
              );
            })}
          </div>
          <input
            id="electronic-energy-axis-title-input"
            type="text"
            maxLength={120}
            value={plotSettings.energyAxisTitleOverride}
            onChange={(e) =>
              onUpdatePlotSettings({ energyAxisTitleOverride: e.target.value })
            }
            placeholder={autoEnergyAxisTitle}
            aria-label={t('electronic.energyAxisTitleInputAria')}
            data-testid="electronic-energy-axis-input"
            className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
          />
        </div>

        {/* Font Scale */}
        <SliderField
          label={t('electronic.fontScaleLabel')}
          value={activeFontScale}
          min={1.0}
          max={1.3}
          step={0.05}
          formatValue={(v) => `${v.toFixed(2)}x`}
          onChange={(v) => onSchedulePlotSettingsPatch({ fontScale: v })}
        />

        <div className="space-y-2.5 border-t border-[var(--color-border)] pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Switch
              checked={plotSettings.showLegend}
              onChange={(checked) => onUpdatePlotSettings({ showLegend: checked })}
              label={t('electronic.showLegendLabel')}
              size="sm"
            />
            <Button variant="ghost" size="sm" onClick={onResetAllPlotSettings}>
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('electronic.resetPlotSettings')}</span>
            </Button>
          </div>

          {plotSettings.showLegend && hasLegendItems && (
            <div
              data-testid="electronic-legend-position-controls"
              className="space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]">
                  {t('electronic.legendPositionLabel')}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={plotSettings.legendPosition === null}
                  data-testid="electronic-legend-reset-btn"
                  onClick={() => onUpdatePlotSettings({ legendPosition: null })}
                  className="min-h-7! px-2!"
                >
                  <span>{t('electronic.legendResetBtn')}</span>
                </Button>
              </div>
              <div
                role="group"
                aria-label={t('electronic.legendPositionAria')}
                className="grid grid-cols-2 gap-1.5"
              >
                {LEGEND_CORNER_KEYS.map((corner) => {
                  const isActive = matchesLegendCorner(
                    plotSettings.legendPosition,
                    corner,
                  );
                  const CornerIcon = LEGEND_CORNER_ICONS[corner];
                  return (
                    <Button
                      key={corner}
                      variant={isActive ? 'secondary' : 'ghost'}
                      size="sm"
                      aria-pressed={isActive}
                      data-testid={`electronic-legend-corner-${corner}`}
                      onClick={() =>
                        onUpdatePlotSettings({
                          legendPosition: LEGEND_CORNER_POSITIONS[corner],
                        })
                      }
                      className="justify-center"
                    >
                      <CornerIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{legendCornerLabels[corner]}</span>
                    </Button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </CollapsibleSection>
  );
});
