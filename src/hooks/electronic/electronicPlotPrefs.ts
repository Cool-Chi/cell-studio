import type {
  BandGapResult,
  BandProjectionStyle,
  BandStructureData,
  DosData,
  PlotAspectRatioPreset,
  UnfoldingColorMode,
} from '../../analysis/electronic';
import { PLATFORM_STORAGE_ADAPTER } from '../../platform';
import type { StorageLike } from '../useViewportSettings';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  ELECTRONIC_PLOT_PREFS_STORAGE_KEY,
  type ElectronicColorOverrides,
  type ElectronicPlotSettings,
  type ElectronicProjectionChannel,
  type PersistedElectronicPlotPrefs,
  type ResolvedElectronicProjectionChannel,
} from './electronicWorkspaceTypes';

const VALID_ASPECT_RATIO_PRESETS = new Set<PlotAspectRatioPreset>(['auto', '16:9', '4:3']);
const VALID_PROJECTION_STYLES = new Set<BandProjectionStyle>(['plain', 'colorline', 'fatband']);
const VALID_UNFOLD_COLOR_MODES = new Set<UnfoldingColorMode>([
  'monochrome',
  'weight-colormap',
  'projected',
]);

const FALLBACK_CHANNEL_PALETTE = [
  '#2563EB',
  '#DC2626',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#0891B2',
] as const;

export function resolveElectronicPrefsStorage(
  override: StorageLike | null | undefined,
): StorageLike | null {
  return override !== undefined ? override : PLATFORM_STORAGE_ADAPTER;
}

function validateNumberInRange(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  if (raw < min || raw > max) return fallback;
  return raw;
}

function validateBoolean(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

export function extractPersistedElectronicPlotPrefs(
  settings: ElectronicPlotSettings,
): PersistedElectronicPlotPrefs {
  return {
    dosSmearing: settings.dosSmearing,
    lineWidth: settings.lineWidth,
    dosFillOpacity: settings.dosFillOpacity,
    aspectRatioPreset: settings.aspectRatioPreset,
    fontScale: settings.fontScale,
    showLegend: settings.showLegend,
    projectionStyle: settings.projectionStyle,
    fatbandScale: settings.fatbandScale,
    spinDownDashed: settings.spinDownDashed,
    skipBandGap: settings.skipBandGap,
    lockEnergyWindow: settings.lockEnergyWindow,
    showUnfolded: settings.showUnfolded,
    unfoldMinWeight: settings.unfoldMinWeight,
    unfoldPointScale: settings.unfoldPointScale,
    unfoldColorMode: settings.unfoldColorMode,
  };
}

export function sanitizePersistedElectronicPlotPrefs(
  raw: unknown,
): PersistedElectronicPlotPrefs {
  const defaults = extractPersistedElectronicPlotPrefs(DEFAULT_ELECTRONIC_PLOT_SETTINGS);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }
  const obj = raw as Record<string, unknown>;
  const aspectRaw = obj.aspectRatioPreset;
  const projRaw = obj.projectionStyle;
  const unfoldColorRaw = obj.unfoldColorMode;

  return {
    dosSmearing: validateNumberInRange(obj.dosSmearing, 0, 0.3, defaults.dosSmearing),
    lineWidth: validateNumberInRange(obj.lineWidth, 1.0, 3.0, defaults.lineWidth),
    dosFillOpacity: validateNumberInRange(obj.dosFillOpacity, 0, 0.6, defaults.dosFillOpacity),
    aspectRatioPreset:
      typeof aspectRaw === 'string' &&
      VALID_ASPECT_RATIO_PRESETS.has(aspectRaw as PlotAspectRatioPreset)
        ? (aspectRaw as PlotAspectRatioPreset)
        : defaults.aspectRatioPreset,
    fontScale: validateNumberInRange(obj.fontScale, 1.0, 1.3, defaults.fontScale),
    showLegend: validateBoolean(obj.showLegend, defaults.showLegend),
    projectionStyle:
      typeof projRaw === 'string' &&
      VALID_PROJECTION_STYLES.has(projRaw as BandProjectionStyle)
        ? (projRaw as BandProjectionStyle)
        : defaults.projectionStyle,
    fatbandScale: validateNumberInRange(obj.fatbandScale, 0.4, 2.4, defaults.fatbandScale),
    spinDownDashed: validateBoolean(obj.spinDownDashed, defaults.spinDownDashed),
    skipBandGap: validateBoolean(obj.skipBandGap, defaults.skipBandGap),
    lockEnergyWindow: validateBoolean(obj.lockEnergyWindow, defaults.lockEnergyWindow),
    showUnfolded: validateBoolean(obj.showUnfolded, defaults.showUnfolded),
    unfoldMinWeight: validateNumberInRange(
      obj.unfoldMinWeight,
      0,
      1,
      defaults.unfoldMinWeight,
    ),
    unfoldPointScale: validateNumberInRange(
      obj.unfoldPointScale,
      0.3,
      3.0,
      defaults.unfoldPointScale,
    ),
    unfoldColorMode:
      typeof unfoldColorRaw === 'string' &&
      VALID_UNFOLD_COLOR_MODES.has(unfoldColorRaw as UnfoldingColorMode)
        ? (unfoldColorRaw as UnfoldingColorMode)
        : defaults.unfoldColorMode,
  };
}

export function loadPersistedElectronicPlotPrefs(
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): PersistedElectronicPlotPrefs {
  const defaults = extractPersistedElectronicPlotPrefs(DEFAULT_ELECTRONIC_PLOT_SETTINGS);
  if (!storage) return defaults;
  try {
    const rawText = storage.getItem(ELECTRONIC_PLOT_PREFS_STORAGE_KEY);
    if (!rawText) return defaults;
    const parsed: unknown = JSON.parse(rawText);
    return sanitizePersistedElectronicPlotPrefs(parsed);
  } catch {
    return defaults;
  }
}

export function savePersistedElectronicPlotPrefs(
  settings: ElectronicPlotSettings,
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): void {
  if (!storage) return;
  try {
    const sanitized = sanitizePersistedElectronicPlotPrefs(
      extractPersistedElectronicPlotPrefs(settings),
    );
    storage.setItem(ELECTRONIC_PLOT_PREFS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota or privacy-mode failures
  }
}

export function clearPersistedElectronicPlotPrefs(
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): void {
  if (!storage) return;
  try {
    if (typeof storage.removeItem === 'function') {
      storage.removeItem(ELECTRONIC_PLOT_PREFS_STORAGE_KEY);
    } else {
      storage.setItem(ELECTRONIC_PLOT_PREFS_STORAGE_KEY, '');
    }
  } catch {
    // Ignore storage removal failures
  }
}

export function resolvePlotSettingsForGroupSwitch(
  prev: ElectronicPlotSettings,
  isSameGroup: boolean,
): ElectronicPlotSettings {
  if (isSameGroup) {
    return prev.activeGapPairIndex === 0 ? prev : { ...prev, activeGapPairIndex: 0 };
  }
  const nextEnergyWindow = prev.lockEnergyWindow ? prev.energyWindow : null;
  if (
    prev.energyWindow === nextEnergyWindow &&
    prev.activeGapPairIndex === 0
  ) {
    return prev;
  }
  return {
    ...prev,
    energyWindow: nextEnergyWindow,
    activeGapPairIndex: 0,
  };
}

/**
 * Applies global plot style sharing when switching between electronic tabs:
 * preserves visual aesthetics globally while resetting `activeGapPairIndex` and
 * respecting `lockEnergyWindow`.
 */
export function resolvePlotSettingsForTabSwitch(
  prev: ElectronicPlotSettings,
  isSameTab: boolean,
): ElectronicPlotSettings {
  return resolvePlotSettingsForGroupSwitch(prev, isSameTab);
}

export function applyLockEnergyWindowToggle(
  prev: ElectronicPlotSettings,
  locked: boolean,
  currentDisplayedWindow: readonly [number, number],
): ElectronicPlotSettings {
  if (locked) {
    const capturedWindow: readonly [number, number] =
      prev.energyWindow ?? [currentDisplayedWindow[0], currentDisplayedWindow[1]];
    return {
      ...prev,
      lockEnergyWindow: true,
      energyWindow: capturedWindow,
    };
  }
  return {
    ...prev,
    lockEnergyWindow: false,
  };
}

export function buildChannelId(species: string, orbital: string): string {
  return `${species}:${orbital}`;
}

export function buildChannelLabel(species: string, orbital: string): string {
  return orbital === 'tot' ? species : `${species}-${orbital}`;
}

export function buildDefaultChannels(
  speciesNames: readonly string[],
): ElectronicProjectionChannel[] {
  return speciesNames.map((species) => ({
    id: buildChannelId(species, 'tot'),
    species,
    orbital: 'tot',
    label: buildChannelLabel(species, 'tot'),
    enabled: true,
    customColor: null,
  }));
}

function getFallbackChannelColor(index: number): string {
  return FALLBACK_CHANNEL_PALETTE[index % FALLBACK_CHANNEL_PALETTE.length]!;
}

/**
 * Return the active custom color override for a `(species, orbital)` pair, or `null`
 * if the channel should inherit dynamically from the M9.5 element palette.
 */
export function resolveElectronicChannelCustomOverride(
  species: string,
  orbital: string,
  overrides: ElectronicColorOverrides,
): string | null {
  const cleanSpecies = species.trim();
  const cleanOrbital = orbital.trim() || 'tot';
  if (cleanOrbital !== 'tot') {
    const channelOverride = overrides.channels[buildChannelId(cleanSpecies, cleanOrbital)];
    if (channelOverride) {
      return channelOverride;
    }
  }
  const speciesOverride = overrides.species[cleanSpecies];
  if (speciesOverride) {
    return speciesOverride;
  }
  return null;
}

/**
 * Resolve the effective display hex color for a projection channel using two-tier
 * override precedence: `species:orbital` > `species` > live M9.5 element palette.
 */
export function resolveElectronicChannelColor(
  species: string,
  orbital: string,
  overrides: ElectronicColorOverrides,
  resolvePaletteColor: (symbol: string) => string,
  fallbackIndex = 0,
): string {
  const custom = resolveElectronicChannelCustomOverride(species, orbital, overrides);
  if (custom) {
    return custom;
  }
  const cleanSpecies = species.trim();
  if (cleanSpecies && cleanSpecies !== 'All') {
    return resolvePaletteColor(cleanSpecies);
  }
  return getFallbackChannelColor(fallbackIndex);
}

/**
 * Pure immutable updater for two-tier custom color overrides.
 * Editing a `species:tot` channel updates the species-level override; editing any
 * orbital/shell channel (`species:s`, `species:p`, ...) updates the orbital-specific override.
 */
export function applyElectronicChannelColorOverride(
  overrides: ElectronicColorOverrides,
  channelId: string,
  color: string | null,
): ElectronicColorOverrides {
  const sepIdx = channelId.indexOf(':');
  if (sepIdx <= 0) {
    return overrides;
  }
  const species = channelId.slice(0, sepIdx).trim();
  const orbital = channelId.slice(sepIdx + 1).trim() || 'tot';
  if (!species) {
    return overrides;
  }

  if (orbital === 'tot') {
    const nextSpecies = { ...overrides.species };
    if (color === null) {
      delete nextSpecies[species];
    } else {
      nextSpecies[species] = color;
    }
    return {
      species: nextSpecies,
      channels: overrides.channels,
    };
  }

  const key = buildChannelId(species, orbital);
  const nextChannels = { ...overrides.channels };
  if (color === null) {
    delete nextChannels[key];
  } else {
    nextChannels[key] = color;
  }
  return {
    species: overrides.species,
    channels: nextChannels,
  };
}

export function syncProjectionChannelsList(
  prev: readonly ElectronicProjectionChannel[],
  speciesNames: readonly string[],
): readonly ElectronicProjectionChannel[] {
  if (speciesNames.length === 0) return [];
  const validSpecies = new Set(speciesNames);
  const preserved = prev.filter((ch) => validSpecies.has(ch.species));
  if (preserved.length > 0) {
    // Append any newly discovered species not yet represented
    const existingSpecies = new Set(preserved.map((ch) => ch.species));
    const additions = speciesNames
      .filter((sp) => !existingSpecies.has(sp))
      .map((sp) => ({
        id: buildChannelId(sp, 'tot'),
        species: sp,
        orbital: 'tot',
        label: buildChannelLabel(sp, 'tot'),
        enabled: true,
        customColor: null,
      }));
    return [...preserved, ...additions];
  }
  return buildDefaultChannels(speciesNames);
}

export function buildShellPresetChannels(
  speciesList: readonly string[],
  orbitalList: readonly string[],
): ElectronicProjectionChannel[] {
  const shells: string[] = [];
  if (orbitalList.some((o) => o.startsWith('s'))) shells.push('s');
  if (orbitalList.some((o) => o.startsWith('p'))) shells.push('p');
  if (orbitalList.some((o) => o.startsWith('d'))) shells.push('d');
  if (orbitalList.some((o) => o.startsWith('f'))) shells.push('f');

  if (shells.length === 0) {
    return buildDefaultChannels(speciesList);
  }

  const next: ElectronicProjectionChannel[] = [];
  for (const sp of speciesList) {
    for (const shell of shells) {
      next.push({
        id: buildChannelId(sp, shell),
        species: sp,
        orbital: shell,
        label: buildChannelLabel(sp, shell),
        enabled: true,
        customColor: null,
      });
    }
  }
  return next;
}

export function computeNextGapMarkerPlotSettings(
  prev: ElectronicPlotSettings,
  bandData: BandStructureData | null,
  dosData: DosData | null,
  bandGap: BandGapResult | null,
): ElectronicPlotSettings {
  const isSpinPol = bandData?.spinMode === 2 || dosData?.spinMode === 2;
  const activeGap =
    isSpinPol && prev.spinDisplay === 'up' && bandGap?.spinUp
      ? bandGap.spinUp
      : isSpinPol && prev.spinDisplay === 'down' && bandGap?.spinDown
        ? bandGap.spinDown
        : bandGap?.overall ?? null;
  const totalPairs = Math.max(1, activeGap?.degeneratePairs.length ?? 1);

  if (!prev.showGapMarkers) {
    return {
      ...prev,
      showGapMarkers: true,
      activeGapPairIndex: 0,
    };
  }
  const curr = ((prev.activeGapPairIndex % totalPairs) + totalPairs) % totalPairs;
  if (curr + 1 < totalPairs) {
    return {
      ...prev,
      showGapMarkers: true,
      activeGapPairIndex: curr + 1,
    };
  }
  return {
    ...prev,
    showGapMarkers: false,
    activeGapPairIndex: 0,
  };
}

export function resolveProjectionChannelsWithColors(
  channels: readonly ElectronicProjectionChannel[],
  colorOverrides: ElectronicColorOverrides,
  resolveEffectiveElementColor: (symbol: string) => string,
): readonly ResolvedElectronicProjectionChannel[] {
  return channels.map((ch, idx) => ({
    ...ch,
    customColor: resolveElectronicChannelCustomOverride(
      ch.species,
      ch.orbital,
      colorOverrides,
    ),
    resolvedColor: resolveElectronicChannelColor(
      ch.species,
      ch.orbital,
      colorOverrides,
      resolveEffectiveElementColor,
      idx,
    ),
  }));
}
