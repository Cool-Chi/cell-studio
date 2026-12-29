import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Atom, Orbit, Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  getStrokeDasharrayForLineStyle,
  resolveOrbitalLineStyle,
  type SpinDisplayFilter,
} from '../../../analysis/electronic';
import type {
  ElectronicPlotSettings,
  ResolvedElectronicProjectionChannel,
} from '../../../hooks';
import { useI18n } from '../../../i18n';
import {
  Button,
  CollapsibleSection,
  SegmentedControl,
  SliderField,
  Switch,
  type SegmentedControlOption,
} from '../../ui';

export const PROJECTION_ADD_ICON_ONLY_WIDTH_PX = 280;

export function shouldCollapseProjectionAddLabel(rowWidth: number | null): boolean {
  return (
    rowWidth !== null &&
    Number.isFinite(rowWidth) &&
    rowWidth > 0 &&
    rowWidth < PROJECTION_ADD_ICON_ONLY_WIDTH_PX
  );
}

export interface ElectronicProjectionSectionProps {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly hasProjectedBand: boolean;
  readonly hasPdos: boolean;
  readonly isSpinPolarized: boolean;
  readonly useTouchTargetSizing: boolean;
  readonly plotSettings: ElectronicPlotSettings;
  readonly activeFatbandScale: number;
  readonly activeDosFillOpacity: number;
  readonly availableSpecies: readonly string[];
  readonly availableOrbitals: readonly string[];
  readonly projectionChannels: readonly ResolvedElectronicProjectionChannel[];
  readonly colorDrafts: Readonly<Record<string, string>>;
  readonly onSchedulePlotSettingsPatch: (patch: Partial<ElectronicPlotSettings>) => void;
  readonly onUpdatePlotSettings: (patch: Partial<ElectronicPlotSettings>) => void;
  readonly onApplyProjectionPreset: (preset: 'by-element' | 'by-shell') => void;
  readonly onResetProjectionChannelColors: () => void;
  readonly onAddProjectionChannel: (species: string, orbital: string) => void;
  readonly onToggleProjectionChannel: (id: string) => void;
  readonly onRemoveProjectionChannel: (id: string) => void;
  readonly onScheduleChannelColorChange: (channelId: string, color: string) => void;
}

export const ElectronicProjectionSection = memo(function ElectronicProjectionSection({
  expanded,
  onToggle,
  hasProjectedBand,
  hasPdos,
  isSpinPolarized,
  useTouchTargetSizing,
  plotSettings,
  activeFatbandScale,
  activeDosFillOpacity,
  availableSpecies,
  availableOrbitals,
  projectionChannels,
  colorDrafts,
  onSchedulePlotSettingsPatch,
  onUpdatePlotSettings,
  onApplyProjectionPreset,
  onResetProjectionChannelColors,
  onAddProjectionChannel,
  onToggleProjectionChannel,
  onRemoveProjectionChannel,
  onScheduleChannelColorChange,
}: ElectronicProjectionSectionProps) {
  const { t } = useI18n();
  const [selectedSpecies, setSelectedSpecies] = useState('');
  const [selectedOrbital, setSelectedOrbital] = useState('p');
  const addRowRef = useRef<HTMLDivElement | null>(null);
  const [addRowWidth, setAddRowWidth] = useState<number | null>(null);
  const hasSpecies = availableSpecies.length > 0;

  useEffect(() => {
    if (availableSpecies.length > 0 && !availableSpecies.includes(selectedSpecies)) {
      setSelectedSpecies(availableSpecies[0]!);
    }
  }, [availableSpecies, selectedSpecies]);

  useEffect(() => {
    if (!expanded || !hasSpecies) return;
    const el = addRowRef.current;
    if (!el) return;

    const updateWidth = (rawWidth: number) => {
      if (!Number.isFinite(rawWidth) || rawWidth <= 0) return;
      const rounded = Math.round(rawWidth);
      setAddRowWidth((prev) => (prev === rounded ? prev : rounded));
    };

    const initialWidth = typeof el.clientWidth === 'number' ? el.clientWidth : 0;
    updateWidth(initialWidth);

    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const measured =
        entry && entry.contentRect && entry.contentRect.width > 0
          ? entry.contentRect.width
          : typeof el.clientWidth === 'number'
            ? el.clientWidth
            : 0;
      updateWidth(measured);
    });

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [expanded, hasSpecies]);

  const isAddButtonIconOnly = shouldCollapseProjectionAddLabel(addRowWidth);

  const spinDisplayOptions = useMemo<readonly SegmentedControlOption<SpinDisplayFilter>[]>(
    () => [
      { value: 'both', label: t('electronic.spinBoth') },
      { value: 'up', label: t('electronic.gapSpinUp') },
      { value: 'down', label: t('electronic.gapSpinDown') },
    ],
    [t],
  );

  const orbitalSelectChoices = useMemo<readonly string[]>(
    () => [
      'tot',
      's',
      'p',
      'd',
      ...(availableOrbitals.some((o) => o.startsWith('f')) ? ['f'] : []),
      ...availableOrbitals.filter((o) => o !== 's' && o !== 'p' && o !== 'd' && o !== 'f'),
    ],
    [availableOrbitals],
  );

  const enabledCountSummary =
    projectionChannels.length > 0
      ? String(projectionChannels.filter((c) => c.enabled).length)
      : undefined;

  return (
    <CollapsibleSection
      title={t('electronic.projectionSpinSection')}
      summary={enabledCountSummary}
      expanded={expanded}
      onToggle={onToggle}
    >
      <div className="space-y-3">
        {hasProjectedBand && plotSettings.projectionStyle === 'fatband' && (
          <SliderField
            label={t('electronic.fatbandScaleLabel')}
            value={activeFatbandScale}
            min={0.4}
            max={2.4}
            step={0.1}
            formatValue={(v) => `${v.toFixed(1)}x`}
            onChange={(v) => onSchedulePlotSettingsPatch({ fatbandScale: v })}
          />
        )}

        {isSpinPolarized && (
          <div
            className={`space-y-2 ${
              hasProjectedBand && plotSettings.projectionStyle === 'fatband'
                ? 'border-t border-[var(--color-border)] pt-2.5'
                : ''
            }`}
          >
            <span className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text)]">
              {t('electronic.spinDisplayLabel')}
            </span>
            <SegmentedControl
              options={spinDisplayOptions}
              value={plotSettings.spinDisplay}
              onChange={(next) => onUpdatePlotSettings({ spinDisplay: next })}
              ariaLabel={t('electronic.spinDisplayAria')}
              size="sm"
              fullWidth
            />
            <Switch
              checked={plotSettings.spinDownDashed}
              onChange={(checked) => onUpdatePlotSettings({ spinDownDashed: checked })}
              label={t('electronic.spinDownDashedLabel')}
              size="sm"
            />
          </div>
        )}

        {availableSpecies.length > 0 && (
          <div
            className={`space-y-2.5 ${
              (hasProjectedBand && plotSettings.projectionStyle === 'fatband') ||
              isSpinPolarized
                ? 'border-t border-[var(--color-border)] pt-2.5'
                : ''
            }`}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onApplyProjectionPreset('by-element')}
              >
                <Atom className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.presetByElement')}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onApplyProjectionPreset('by-shell')}
              >
                <Orbit className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.presetByShell')}</span>
              </Button>
              <Button variant="ghost" size="sm" onClick={onResetProjectionChannelColors}>
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.resetColors')}</span>
              </Button>
            </div>

            {/* Add custom element + orbital channel */}
            <div ref={addRowRef} className="flex items-center gap-1.5">
              <select
                value={selectedSpecies}
                onChange={(e) => setSelectedSpecies(e.target.value)}
                aria-label={t('electronic.channelSpeciesAria')}
                className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 text-[length:var(--text-sm)] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none"
              >
                {availableSpecies.map((sp) => (
                  <option key={sp} value={sp}>
                    {sp}
                  </option>
                ))}
              </select>
              <select
                value={selectedOrbital}
                onChange={(e) => setSelectedOrbital(e.target.value)}
                aria-label={t('electronic.channelOrbitalAria')}
                className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none"
              >
                {orbitalSelectChoices.map((orb) => (
                  <option key={orb} value={orb}>
                    {orb}
                  </option>
                ))}
              </select>
              <Button
                variant="secondary"
                size="sm"
                iconOnly={isAddButtonIconOnly}
                aria-label={t('electronic.addChannelButton')}
                title={t('electronic.addChannelButton')}
                data-testid="electronic-add-channel-btn"
                data-icon-only={isAddButtonIconOnly ? 'true' : 'false'}
                onClick={() => onAddProjectionChannel(selectedSpecies, selectedOrbital)}
              >
                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {!isAddButtonIconOnly && <span>{t('electronic.addChannelButton')}</span>}
              </Button>
            </div>

            {/* Active Channel List with orbital line style + subtle fill preview */}
            <ul className="divide-y divide-[var(--color-border)]">
              {projectionChannels.map((ch) => {
                const chColor = colorDrafts[ch.id] ?? ch.resolvedColor;
                const chDash = getStrokeDasharrayForLineStyle(
                  resolveOrbitalLineStyle(ch.orbital),
                );
                return (
                  <li
                    key={ch.id}
                    className={`flex items-center justify-between gap-2 text-[length:var(--text-sm)] ${
                      useTouchTargetSizing ? 'py-0.5' : 'py-1.5'
                    }`}
                  >
                    <label
                      className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 ${
                        useTouchTargetSizing ? 'min-h-10 py-1.5' : ''
                      }`.trim()}
                    >
                      <input
                        type="checkbox"
                        checked={ch.enabled}
                        onChange={() => onToggleProjectionChannel(ch.id)}
                        className="h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                      />
                      <svg
                        width={24}
                        height={10}
                        viewBox="0 0 24 10"
                        aria-hidden="true"
                        className="shrink-0 overflow-visible"
                      >
                        {hasPdos && activeDosFillOpacity > 0 && (
                          <rect
                            x={0}
                            y={1}
                            width={24}
                            height={8}
                            rx={1}
                            fill={chColor}
                            fillOpacity={Math.min(
                              0.35,
                              Math.max(0.14, activeDosFillOpacity),
                            )}
                          />
                        )}
                        <line
                          x1={1}
                          y1={5}
                          x2={23}
                          y2={5}
                          stroke={chColor}
                          strokeWidth={2.2}
                          strokeLinecap="round"
                          strokeDasharray={chDash}
                        />
                      </svg>
                      <span className="truncate font-mono text-[var(--color-text)]">
                        {ch.label}
                      </span>
                    </label>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <input
                        type="color"
                        value={chColor}
                        onChange={(e) =>
                          onScheduleChannelColorChange(ch.id, e.target.value)
                        }
                        aria-label={t('electronic.channelColorAria', { label: ch.label })}
                        className={`${
                          useTouchTargetSizing ? 'h-8 w-9' : 'h-6 w-7'
                        } cursor-pointer rounded border border-[var(--color-border)] bg-transparent p-0.5`}
                      />
                      <button
                        type="button"
                        onClick={() => onRemoveProjectionChannel(ch.id)}
                        aria-label={t('electronic.removeChannelAria', { label: ch.label })}
                        className={`inline-flex ${
                          useTouchTargetSizing ? 'h-9 w-9' : 'h-7 w-7'
                        } items-center justify-center rounded text-[var(--color-text-muted)] transition-[color,background-color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </CollapsibleSection>
  );
});
