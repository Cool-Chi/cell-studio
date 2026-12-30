import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Atom, ChevronRight, Orbit, RotateCcw } from 'lucide-react';
import {
  getStrokeDasharrayForLineStyle,
  resolveOrbitalLineStyle,
  type SpinDisplayFilter,
} from '../../../analysis/electronic';
import type {
  ElectronicColorOverrides,
  ElectronicPlotSettings,
  ProjectionPresetMode,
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
import {
  ElectronicColorPopover,
  type ColorPopoverAnchorRect,
} from './ElectronicColorPopover';

const CANONICAL_MAIN_SHELLS = ['s', 'p', 'd', 'f'] as const;
const CANONICAL_MAIN_SHELL_SET = new Set<string>(CANONICAL_MAIN_SHELLS);

export interface SpeciesProjectionGroup {
  readonly species: string;
  readonly totChannel: ResolvedElectronicProjectionChannel | null;
  readonly mainShellChannels: readonly ResolvedElectronicProjectionChannel[];
  readonly lmSubChannels: readonly ResolvedElectronicProjectionChannel[];
}

/**
 * Group the flat full-toggle projection channel catalog by species while separating
 * the collapsed header channel (`tot`), main angular-momentum shells (`s`/`p`/`d`/`f`),
 * and optional LORBIT=11 lm sub-orbitals.
 */
export function groupProjectionChannelsBySpecies(
  availableSpecies: readonly string[],
  projectionChannels: readonly ResolvedElectronicProjectionChannel[],
): readonly SpeciesProjectionGroup[] {
  const bySpecies = new Map<string, ResolvedElectronicProjectionChannel[]>();
  const orderedSpecies: string[] = [];
  const seenSpecies = new Set<string>();

  for (const rawSpecies of availableSpecies) {
    const species = rawSpecies.trim();
    if (!species || seenSpecies.has(species)) continue;
    seenSpecies.add(species);
    orderedSpecies.push(species);
    bySpecies.set(species, []);
  }

  for (const ch of projectionChannels) {
    const species = ch.species.trim();
    if (!species) continue;
    if (!seenSpecies.has(species)) {
      seenSpecies.add(species);
      orderedSpecies.push(species);
      bySpecies.set(species, []);
    }
    bySpecies.get(species)!.push(ch);
  }

  return orderedSpecies.map((species) => {
    const list = bySpecies.get(species) ?? [];
    let totChannel: ResolvedElectronicProjectionChannel | null = null;
    const shellByName = new Map<string, ResolvedElectronicProjectionChannel>();
    const lmSubChannels: ResolvedElectronicProjectionChannel[] = [];

    for (const ch of list) {
      if (ch.orbital === 'tot') {
        totChannel = ch;
      } else if (CANONICAL_MAIN_SHELL_SET.has(ch.orbital)) {
        shellByName.set(ch.orbital, ch);
      } else {
        lmSubChannels.push(ch);
      }
    }

    const mainShellChannels: ResolvedElectronicProjectionChannel[] = [];
    for (const shell of CANONICAL_MAIN_SHELLS) {
      const hit = shellByName.get(shell);
      if (hit) {
        mainShellChannels.push(hit);
      }
    }

    return {
      species,
      totChannel,
      mainShellChannels,
      lmSubChannels,
    };
  });
}

function buildEffectiveColorSnapshot(
  channels: readonly ResolvedElectronicProjectionChannel[],
  colorDrafts: Readonly<Record<string, string>>,
): ElectronicColorOverrides {
  const species: Record<string, string> = {};
  const channelsMap: Record<string, string> = {};

  for (const ch of channels) {
    const cleanSpecies = ch.species.trim();
    if (!cleanSpecies) continue;
    const effectiveColor = colorDrafts[ch.id] ?? ch.resolvedColor;
    if (ch.orbital === 'tot') {
      species[cleanSpecies] = effectiveColor;
    } else {
      if (!species[cleanSpecies]) {
        species[cleanSpecies] = effectiveColor;
      }
      if (colorDrafts[ch.id] !== undefined || ch.customColor !== null) {
        channelsMap[ch.id] = effectiveColor;
      }
    }
  }

  return {
    species,
    channels: channelsMap,
  };
}

function readAnchorRect(el: HTMLElement): ColorPopoverAnchorRect {
  if (typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    };
  }
  return { left: 0, right: 28, top: 0, bottom: 28, width: 28, height: 28 };
}

interface ActiveColorPopoverState {
  readonly channelId: string;
  readonly channelLabel: string;
  readonly anchor: ColorPopoverAnchorRect;
  readonly triggerEl: HTMLButtonElement | null;
}

interface ChannelLinePreviewProps {
  readonly orbital: string;
  readonly color: string;
  readonly hasPdos: boolean;
  readonly activeDosFillOpacity: number;
}

function ChannelLinePreview({
  orbital,
  color,
  hasPdos,
  activeDosFillOpacity,
}: ChannelLinePreviewProps) {
  const chDash = getStrokeDasharrayForLineStyle(resolveOrbitalLineStyle(orbital));
  return (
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
          fill={color}
          fillOpacity={Math.min(0.35, Math.max(0.14, activeDosFillOpacity))}
        />
      )}
      <line
        x1={1}
        y1={5}
        x2={23}
        y2={5}
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeDasharray={chDash}
      />
    </svg>
  );
}

export interface ElectronicProjectionSectionProps {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly activeTabKey?: string;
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
  readonly activeProjectionPresetMode: ProjectionPresetMode;
  readonly colorDrafts: Readonly<Record<string, string>>;
  readonly onSchedulePlotSettingsPatch: (patch: Partial<ElectronicPlotSettings>) => void;
  readonly onUpdatePlotSettings: (patch: Partial<ElectronicPlotSettings>) => void;
  readonly onApplyProjectionPreset: (preset: 'by-element' | 'by-shell') => void;
  readonly onResetProjectionChannelColors: () => void;
  readonly onSetLockProjectionColors: (
    locked: boolean,
    snapshotColors?: ElectronicColorOverrides,
  ) => void;
  readonly onToggleProjectionChannel: (id: string) => void;
  readonly onScheduleChannelColorChange: (channelId: string, color: string) => void;
}

export const ElectronicProjectionSection = memo(function ElectronicProjectionSection({
  expanded,
  onToggle,
  activeTabKey = '',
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
  activeProjectionPresetMode,
  colorDrafts,
  onSchedulePlotSettingsPatch,
  onUpdatePlotSettings,
  onApplyProjectionPreset,
  onResetProjectionChannelColors,
  onSetLockProjectionColors,
  onToggleProjectionChannel,
  onScheduleChannelColorChange,
}: ElectronicProjectionSectionProps) {
  const { t } = useI18n();
  const [expandedSpecies, setExpandedSpecies] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [expandedLmSpecies, setExpandedLmSpecies] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [activeColorPopover, setActiveColorPopover] =
    useState<ActiveColorPopoverState | null>(null);

  const speciesKey = availableSpecies.join('\0');

  // Reset all species/lm groups to collapsed and close popover on tab or species change
  useEffect(() => {
    setExpandedSpecies(new Set());
    setExpandedLmSpecies(new Set());
    setActiveColorPopover(null);
  }, [activeTabKey, speciesKey]);

  const channelById = useMemo(() => {
    const map = new Map<string, ResolvedElectronicProjectionChannel>();
    for (const ch of projectionChannels) {
      map.set(ch.id, ch);
    }
    return map;
  }, [projectionChannels]);

  useEffect(() => {
    if (activeColorPopover && !channelById.has(activeColorPopover.channelId)) {
      setActiveColorPopover(null);
    }
  }, [activeColorPopover, channelById]);

  const speciesGroups = useMemo(
    () => groupProjectionChannelsBySpecies(availableSpecies, projectionChannels),
    [availableSpecies, projectionChannels],
  );

  const spinDisplayOptions = useMemo<readonly SegmentedControlOption<SpinDisplayFilter>[]>(
    () => [
      { value: 'both', label: t('electronic.spinBoth') },
      { value: 'up', label: t('electronic.gapSpinUp') },
      { value: 'down', label: t('electronic.gapSpinDown') },
    ],
    [t],
  );

  const presetOptions = useMemo<readonly SegmentedControlOption<ProjectionPresetMode>[]>(
    () => [
      {
        value: 'by-element',
        label: t('electronic.presetByElement'),
        icon: <Atom className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'by-shell',
        label: t('electronic.presetByShell'),
        icon: <Orbit className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
        disabled: availableOrbitals.length === 0,
      },
    ],
    [availableOrbitals.length, t],
  );

  const handleToggleSpeciesExpanded = useCallback((species: string) => {
    setExpandedSpecies((prev) => {
      const next = new Set(prev);
      if (next.has(species)) {
        next.delete(species);
      } else {
        next.add(species);
      }
      return next;
    });
  }, []);

  const handleToggleLmExpanded = useCallback((species: string) => {
    setExpandedLmSpecies((prev) => {
      const next = new Set(prev);
      if (next.has(species)) {
        next.delete(species);
      } else {
        next.add(species);
      }
      return next;
    });
  }, []);

  const handleToggleColorPopover = useCallback(
    (channel: ResolvedElectronicProjectionChannel, triggerEl: HTMLButtonElement) => {
      setActiveColorPopover((prev) => {
        if (prev && prev.channelId === channel.id) {
          return null;
        }
        return {
          channelId: channel.id,
          channelLabel: channel.label,
          anchor: readAnchorRect(triggerEl),
          triggerEl,
        };
      });
    },
    [],
  );

  const handleCloseColorPopover = useCallback(() => {
    setActiveColorPopover(null);
  }, []);

  const handleLockProjectionColorsChange = useCallback(
    (checked: boolean) => {
      if (checked) {
        onSetLockProjectionColors(
          true,
          buildEffectiveColorSnapshot(projectionChannels, colorDrafts),
        );
      } else {
        onSetLockProjectionColors(false);
      }
    },
    [colorDrafts, onSetLockProjectionColors, projectionChannels],
  );

  const enabledCountSummary =
    projectionChannels.length > 0
      ? String(projectionChannels.filter((c) => c.enabled).length)
      : undefined;

  const touchTargetAttr = useTouchTargetSizing ? 'true' : undefined;
  const triggerSizeClass = useTouchTargetSizing ? 'h-9 w-9' : 'h-7 w-7';
  const switchHitWrapperClass = useTouchTargetSizing
    ? 'inline-flex min-h-9 min-w-9 shrink-0 cursor-pointer items-center justify-center'
    : 'inline-flex shrink-0 items-center justify-center';

  const activePopoverChannel = activeColorPopover
    ? (channelById.get(activeColorPopover.channelId) ?? null)
    : null;
  const activePopoverColor = activePopoverChannel
    ? (colorDrafts[activePopoverChannel.id] ?? activePopoverChannel.resolvedColor)
    : null;

  const renderChannelControls = (ch: ResolvedElectronicProjectionChannel) => {
    const chColor = colorDrafts[ch.id] ?? ch.resolvedColor;
    const isPopoverOpen = activeColorPopover?.channelId === ch.id;
    return (
      <div className="flex shrink-0 items-center gap-1.5">
        <span
          data-testid={`projection-channel-switch-wrap-${ch.id}`}
          data-touch-target={touchTargetAttr}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              onToggleProjectionChannel(ch.id);
            }
          }}
          className={switchHitWrapperClass}
        >
          <Switch
            checked={ch.enabled}
            onChange={() => onToggleProjectionChannel(ch.id)}
            ariaLabel={t('electronic.toggleChannelAria', { label: ch.label })}
            size="sm"
          />
        </span>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={isPopoverOpen}
          aria-label={t('electronic.channelColorAria', { label: ch.label })}
          data-testid={`projection-color-trigger-${ch.id}`}
          data-touch-target={touchTargetAttr}
          onClick={(event) => handleToggleColorPopover(ch, event.currentTarget)}
          className={`inline-flex ${triggerSizeClass} shrink-0 items-center justify-center rounded-sm border border-[var(--color-border)] bg-[var(--color-surface-subtle)] transition-[border-color,background-color] [transition-duration:var(--duration-ui)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
        >
          <span
            className="h-4 w-4 rounded-sm border border-[var(--color-border-strong)]"
            style={{ backgroundColor: chColor }}
            aria-hidden="true"
          />
        </button>
      </div>
    );
  };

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
            {/* Merged single preset segmented toggle + reset colors action */}
            <div className="flex flex-wrap items-center gap-1.5">
              <SegmentedControl
                options={presetOptions}
                value={activeProjectionPresetMode}
                onChange={(next) => {
                  if (next === 'by-element' || next === 'by-shell') {
                    onApplyProjectionPreset(next);
                  }
                }}
                ariaLabel={t('electronic.projectionPresetAria')}
                size="sm"
                fullWidth
                className={`min-w-0 flex-1 ${
                  useTouchTargetSizing ? '[&>button]:min-h-9' : ''
                }`.trim()}
              />
              <Button
                variant="ghost"
                size="sm"
                data-testid="electronic-reset-colors-btn"
                data-touch-target={touchTargetAttr}
                onClick={onResetProjectionChannelColors}
                className={useTouchTargetSizing ? 'min-h-9!' : undefined}
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.resetColors')}</span>
              </Button>
            </div>

            {/* Cross-tab projection color lock switch (pinned above species list) */}
            <div
              data-testid="electronic-lock-colors-row"
              data-touch-target={touchTargetAttr}
              className={`space-y-1 border-t border-[var(--color-border)] pt-2 ${
                useTouchTargetSizing ? 'min-h-9' : ''
              }`.trim()}
            >
              <Switch
                checked={plotSettings.lockProjectionColors}
                onChange={handleLockProjectionColorsChange}
                label={t('electronic.lockProjectionColorsLabel')}
                size="sm"
              />
              {plotSettings.lockProjectionColors && (
                <p
                  data-testid="electronic-lock-colors-hint"
                  className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                >
                  {t('electronic.lockProjectionColorsHint')}
                </p>
              )}
            </div>

            {/* Per-species collapsible full-toggle projection list */}
            <ul
              data-testid="projection-species-list"
              className="divide-y divide-[var(--color-border)] border-t border-[var(--color-border)]"
            >
              {speciesGroups.map((group) => {
                const { species, totChannel, mainShellChannels, lmSubChannels } = group;
                const hasExpandableOrbitals =
                  mainShellChannels.length > 0 || lmSubChannels.length > 0;
                const isExpanded = hasExpandableOrbitals && expandedSpecies.has(species);
                const isLmExpanded = expandedLmSpecies.has(species);
                const totColor = totChannel
                  ? (colorDrafts[totChannel.id] ?? totChannel.resolvedColor)
                  : '#2563EB';
                const panelId = `projection-species-panel-${species}`;
                const lmPanelId = `projection-lm-panel-${species}`;

                return (
                  <li
                    key={species}
                    data-testid={`projection-species-group-${species}`}
                    className="py-1"
                  >
                    {/* Collapsed/Header Row: expand toggle + species label + tot switch + tot color trigger */}
                    <div
                      className={`flex items-center justify-between gap-1.5 text-[length:var(--text-sm)] ${
                        useTouchTargetSizing ? 'min-h-9' : 'min-h-8'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!hasExpandableOrbitals}
                          aria-expanded={hasExpandableOrbitals ? isExpanded : undefined}
                          aria-controls={hasExpandableOrbitals ? panelId : undefined}
                          aria-label={t(
                            isExpanded
                              ? 'electronic.collapseSpeciesAria'
                              : 'electronic.expandSpeciesAria',
                            { species },
                          )}
                          data-testid={`projection-species-toggle-${species}`}
                          data-touch-target={touchTargetAttr}
                          onClick={() => handleToggleSpeciesExpanded(species)}
                          className={`inline-flex ${triggerSizeClass} shrink-0 items-center justify-center rounded-sm text-[var(--color-text-muted)] transition-[color,background-color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] disabled:pointer-events-none disabled:opacity-35`}
                        >
                          <ChevronRight
                            className={`h-4 w-4 shrink-0 transition-transform [transition-duration:var(--duration-ui)] ${
                              isExpanded ? 'rotate-90' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                        {totChannel && (
                          <ChannelLinePreview
                            orbital="tot"
                            color={totColor}
                            hasPdos={hasPdos}
                            activeDosFillOpacity={activeDosFillOpacity}
                          />
                        )}
                        <span className="min-w-0 flex-1 truncate font-mono font-medium text-[var(--color-text)]">
                          {species}
                        </span>
                      </div>

                      {totChannel && renderChannelControls(totChannel)}
                    </div>

                    {/* Expanded Main Shells + Optional LORBIT=11 Detailed Sub-Orbitals */}
                    {isExpanded && (
                      <div
                        id={panelId}
                        data-testid={`projection-species-panel-${species}`}
                        className="mt-1 ml-3.5 space-y-1 border-l border-[var(--color-border)] pl-2.5"
                      >
                        {mainShellChannels.map((ch) => {
                          const chColor = colorDrafts[ch.id] ?? ch.resolvedColor;
                          return (
                            <div
                              key={ch.id}
                              data-testid={`projection-channel-row-${ch.id}`}
                              className={`flex items-center justify-between gap-1.5 text-[length:var(--text-sm)] ${
                                useTouchTargetSizing ? 'min-h-9' : 'min-h-7'
                              }`}
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                <ChannelLinePreview
                                  orbital={ch.orbital}
                                  color={chColor}
                                  hasPdos={hasPdos}
                                  activeDosFillOpacity={activeDosFillOpacity}
                                />
                                <span className="min-w-0 truncate font-mono text-[var(--color-text)]">
                                  {ch.orbital}
                                </span>
                              </div>
                              {renderChannelControls(ch)}
                            </div>
                          );
                        })}

                        {lmSubChannels.length > 0 && (
                          <div className="pt-0.5">
                            <button
                              type="button"
                              aria-expanded={isLmExpanded}
                              aria-controls={lmPanelId}
                              aria-label={t('electronic.detailedSubOrbitalsAria', {
                                species,
                              })}
                              data-testid={`projection-lm-toggle-${species}`}
                              data-touch-target={touchTargetAttr}
                              onClick={() => handleToggleLmExpanded(species)}
                              className={`flex w-full ${
                                useTouchTargetSizing ? 'min-h-9' : 'min-h-7'
                              } items-center gap-1.5 rounded-sm px-1 text-left text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)] transition-[color,background-color] [transition-duration:var(--duration-ui)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]`}
                            >
                              <ChevronRight
                                className={`h-3.5 w-3.5 shrink-0 transition-transform [transition-duration:var(--duration-ui)] ${
                                  isLmExpanded ? 'rotate-90' : ''
                                }`}
                                aria-hidden="true"
                              />
                              <span className="min-w-0 truncate">
                                {t('electronic.detailedSubOrbitalsLabel')}
                              </span>
                            </button>

                            {isLmExpanded && (
                              <div
                                id={lmPanelId}
                                data-testid={`projection-lm-panel-${species}`}
                                className="mt-1 ml-2.5 space-y-1 border-l border-[var(--color-border)] pl-2.5"
                              >
                                {lmSubChannels.map((ch) => {
                                  const chColor = colorDrafts[ch.id] ?? ch.resolvedColor;
                                  return (
                                    <div
                                      key={ch.id}
                                      data-testid={`projection-channel-row-${ch.id}`}
                                      className={`flex items-center justify-between gap-1.5 text-[length:var(--text-sm)] ${
                                        useTouchTargetSizing ? 'min-h-9' : 'min-h-7'
                                      }`}
                                    >
                                      <div className="flex min-w-0 flex-1 items-center gap-2">
                                        <ChannelLinePreview
                                          orbital={ch.orbital}
                                          color={chColor}
                                          hasPdos={hasPdos}
                                          activeDosFillOpacity={activeDosFillOpacity}
                                        />
                                        <span className="min-w-0 truncate font-mono text-[var(--color-text)]">
                                          {ch.orbital}
                                        </span>
                                      </div>
                                      {renderChannelControls(ch)}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {activeColorPopover && activePopoverChannel && activePopoverColor && (
        <ElectronicColorPopover
          channelId={activeColorPopover.channelId}
          channelLabel={activeColorPopover.channelLabel}
          currentColor={activePopoverColor}
          anchor={activeColorPopover.anchor}
          triggerEl={activeColorPopover.triggerEl}
          useTouchTargetSizing={useTouchTargetSizing}
          onSelectColor={onScheduleChannelColorChange}
          onClose={handleCloseColorPopover}
        />
      )}
    </CollapsibleSection>
  );
});
