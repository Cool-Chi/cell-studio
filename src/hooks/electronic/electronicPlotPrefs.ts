import {
  getOrbitalShell,
  type BandGapResult,
  type BandProjectionStyle,
  type BandStructureData,
  type DosData,
  type PlotAspectRatioPreset,
  type PlotLegendPosition,
  type UnfoldingColorMode,
} from '../../analysis/electronic';
import { PLATFORM_STORAGE_ADAPTER } from '../../platform';
import type { StorageLike } from '../useViewportSettings';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  ELECTRONIC_GAP_PAIR_MEMORY_STORAGE_KEY,
  ELECTRONIC_PLOT_PREFS_STORAGE_KEY,
  MAX_ELECTRONIC_GAP_PAIR_MEMORY_ENTRIES,
  type ElectronicColorOverrides,
  type ElectronicPlotSettings,
  type ElectronicProjectionChannel,
  type PersistedElectronicPlotPrefs,
  type ProjectionPresetMode,
  type ResolvedElectronicProjectionChannel,
} from './electronicWorkspaceTypes';

export const MAX_ENERGY_AXIS_TITLE_OVERRIDE_LENGTH = 120;

const VALID_ASPECT_RATIO_PRESETS = new Set<PlotAspectRatioPreset>(['auto', '16:9', '4:3']);
const VALID_PROJECTION_STYLES = new Set<BandProjectionStyle>(['plain', 'colorline', 'fatband']);
const VALID_UNFOLD_COLOR_MODES = new Set<UnfoldingColorMode>([
  'monochrome',
  'weight-colormap',
  'projected',
]);

/**
 * 12 mid-luminance swatches designed for >= 3.0:1 WCAG contrast on both
 * pure white (#FFFFFF) publication backgrounds and dark (#0F131A) canvases.
 */
export const UNIVERSAL_ELECTRONIC_PALETTE = [
  '#2563EB',
  '#0891B2',
  '#0D9488',
  '#059669',
  '#558B2F',
  '#D97706',
  '#EA580C',
  '#DC2626',
  '#DB2777',
  '#C026D3',
  '#7C3AED',
  '#64748B',
] as const;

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
    lockProjectionColors: settings.lockProjectionColors,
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
    lockProjectionColors: validateBoolean(
      obj.lockProjectionColors,
      defaults.lockProjectionColors,
    ),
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

export function sanitizeEnergyAxisTitleOverride(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Normalize line breaks/tabs to single spaces and strip ASCII control chars
  let cleaned = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13) {
      cleaned += ' ';
    } else if (code >= 32 && code !== 127) {
      cleaned += raw[i]!;
    }
  }
  const bounded = cleaned.slice(0, MAX_ENERGY_AXIS_TITLE_OVERRIDE_LENGTH);
  return bounded.trim().length === 0 ? '' : bounded;
}

export function sanitizeLegendPosition(raw: unknown): PlotLegendPosition | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const rawRx = obj.rx;
  const rawRy = obj.ry;
  if (
    typeof rawRx !== 'number' ||
    !Number.isFinite(rawRx) ||
    typeof rawRy !== 'number' ||
    !Number.isFinite(rawRy)
  ) {
    return null;
  }
  const clamp01 = (v: number): number => {
    const clamped = v < 0 ? 0 : v > 1 ? 1 : v;
    return Math.round(clamped * 10000) / 10000;
  };
  return {
    rx: clamp01(rawRx),
    ry: clamp01(rawRy),
  };
}

/**
 * Clamp a degenerate band-gap pair index safely to `[0, totalPairs - 1]`.
 * Invalid, non-integer, negative, or out-of-range indices always reset to `0`.
 */
export function clampActiveGapPairIndex(
  rawIndex: unknown,
  totalPairs?: number | null,
): number {
  if (
    typeof rawIndex !== 'number' ||
    !Number.isFinite(rawIndex) ||
    !Number.isInteger(rawIndex) ||
    rawIndex < 0
  ) {
    return 0;
  }
  if (totalPairs !== undefined && totalPairs !== null) {
    if (!Number.isFinite(totalPairs) || totalPairs <= 0) {
      return 0;
    }
    const maxCount = Math.floor(totalPairs);
    if (rawIndex >= maxCount) {
      return 0;
    }
  }
  return rawIndex;
}

export function sanitizeElectronicPlotSettingsPatch(
  patch: Partial<ElectronicPlotSettings>,
): Partial<ElectronicPlotSettings> {
  let next: Partial<ElectronicPlotSettings> = patch;
  const ensureCopy = (): Record<string, unknown> => {
    if (next === patch) {
      next = { ...patch };
    }
    return next as Record<string, unknown>;
  };

  if ('energyAxisTitleOverride' in patch) {
    ensureCopy().energyAxisTitleOverride = sanitizeEnergyAxisTitleOverride(
      patch.energyAxisTitleOverride,
    );
  }
  if ('legendPosition' in patch) {
    ensureCopy().legendPosition = sanitizeLegendPosition(patch.legendPosition);
  }
  if ('activeGapPairIndex' in patch) {
    ensureCopy().activeGapPairIndex = clampActiveGapPairIndex(
      patch.activeGapPairIndex,
    );
  }
  return next;
}

/**
 * Load the per-plot degenerate band-gap pair memory table (oldest -> newest, max 64 LRU).
 */
export function loadGapPairMemoryMap(
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): Map<string, number> {
  const result = new Map<string, number>();
  if (!storage) return result;
  try {
    const rawText = storage.getItem(ELECTRONIC_GAP_PAIR_MEMORY_STORAGE_KEY);
    if (!rawText) return result;
    const parsed: unknown = JSON.parse(rawText);
    const appendEntry = (key: unknown, val: unknown): void => {
      if (typeof key !== 'string') return;
      const trimmed = key.trim();
      if (!trimmed) return;
      const safeIndex = clampActiveGapPairIndex(val);
      if (result.has(trimmed)) {
        result.delete(trimmed);
      }
      result.set(trimmed, safeIndex);
    };

    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (Array.isArray(item) && item.length >= 2) {
          appendEntry(item[0], item[1]);
        }
      }
    } else if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        appendEntry(k, v);
      }
    }

    while (result.size > MAX_ELECTRONIC_GAP_PAIR_MEMORY_ENTRIES) {
      const oldestKey = result.keys().next().value;
      if (oldestKey === undefined) break;
      result.delete(oldestKey);
    }
  } catch {
    return new Map<string, number>();
  }
  return result;
}

export function readMemorizedGapPairIndex(
  cacheKey: string | null | undefined,
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
  totalPairs?: number | null,
): number {
  if (!cacheKey || !cacheKey.trim()) return 0;
  const map = loadGapPairMemoryMap(storage);
  const hit = map.get(cacheKey.trim());
  if (hit === undefined) return 0;
  return clampActiveGapPairIndex(hit, totalPairs);
}

export function writeMemorizedGapPairIndex(
  cacheKey: string | null | undefined,
  pairIndex: number,
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): void {
  if (!storage || !cacheKey) return;
  const trimmedKey = cacheKey.trim();
  if (!trimmedKey) return;
  const safeIndex = clampActiveGapPairIndex(pairIndex);
  try {
    const map = loadGapPairMemoryMap(storage);
    if (map.has(trimmedKey)) {
      map.delete(trimmedKey);
    }
    map.set(trimmedKey, safeIndex);
    while (map.size > MAX_ELECTRONIC_GAP_PAIR_MEMORY_ENTRIES) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
    storage.setItem(
      ELECTRONIC_GAP_PAIR_MEMORY_STORAGE_KEY,
      JSON.stringify(Array.from(map.entries())),
    );
  } catch {
    // Ignore storage quota or privacy-mode failures
  }
}

export function clearGapPairMemory(
  storage: StorageLike | null = PLATFORM_STORAGE_ADAPTER,
): void {
  if (!storage) return;
  try {
    if (typeof storage.removeItem === 'function') {
      storage.removeItem(ELECTRONIC_GAP_PAIR_MEMORY_STORAGE_KEY);
    } else {
      storage.setItem(ELECTRONIC_GAP_PAIR_MEMORY_STORAGE_KEY, '');
    }
  } catch {
    // Ignore storage removal failures
  }
}

export interface ResolvePlotSettingsForTabSwitchOptions {
  readonly activeGapPairIndex?: number;
  readonly totalGapPairs?: number | null;
}

export function resolvePlotSettingsForGroupSwitch(
  prev: ElectronicPlotSettings,
  isSameGroup: boolean,
  options?: ResolvePlotSettingsForTabSwitchOptions,
): ElectronicPlotSettings {
  const targetGapPairIndex = clampActiveGapPairIndex(
    options?.activeGapPairIndex ?? 0,
    options?.totalGapPairs,
  );
  if (isSameGroup) {
    return prev.activeGapPairIndex === targetGapPairIndex
      ? prev
      : { ...prev, activeGapPairIndex: targetGapPairIndex };
  }
  const nextEnergyWindow = prev.lockEnergyWindow ? prev.energyWindow : null;
  if (
    prev.energyWindow === nextEnergyWindow &&
    prev.activeGapPairIndex === targetGapPairIndex
  ) {
    return prev;
  }
  return {
    ...prev,
    energyWindow: nextEnergyWindow,
    activeGapPairIndex: targetGapPairIndex,
  };
}

/**
 * Applies global plot style sharing when switching between electronic tabs:
 * preserves visual aesthetics globally while restoring the target tab's memorized
 * `activeGapPairIndex` (clamped safely against `totalGapPairs`) and respecting
 * `lockEnergyWindow`.
 */
export function resolvePlotSettingsForTabSwitch(
  prev: ElectronicPlotSettings,
  isSameTab: boolean,
  options?: ResolvePlotSettingsForTabSwitchOptions,
): ElectronicPlotSettings {
  return resolvePlotSettingsForGroupSwitch(prev, isSameTab, options);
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

const CANONICAL_MAIN_SHELLS = ['s', 'p', 'd', 'f'] as const;
const CANONICAL_MAIN_SHELL_SET = new Set<string>(CANONICAL_MAIN_SHELLS);

/**
 * Extract the ordered list of main angular-momentum shells ('s', 'p', 'd', 'f')
 * represented by `availableOrbitals`.
 */
export function extractAvailableMainShells(
  availableOrbitals: readonly string[],
): readonly string[] {
  const present = new Set<string>();
  for (const raw of availableOrbitals) {
    const clean = raw.trim();
    if (!clean) continue;
    const shell = getOrbitalShell(clean);
    if (CANONICAL_MAIN_SHELL_SET.has(shell)) {
      present.add(shell);
    }
  }
  return CANONICAL_MAIN_SHELLS.filter((shell) => present.has(shell));
}

function buildCandidateOrbitalOrder(availableOrbitals: readonly string[]): readonly string[] {
  const ordered: string[] = ['tot'];
  const seen = new Set<string>(['tot']);

  for (const shell of extractAvailableMainShells(availableOrbitals)) {
    if (!seen.has(shell)) {
      seen.add(shell);
      ordered.push(shell);
    }
  }

  for (const raw of availableOrbitals) {
    const clean = raw.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    ordered.push(clean);
  }

  return ordered;
}

/**
 * Build the complete full-toggle candidate projection channel catalog for all species:
 * `tot` (enabled: true by default), followed by detected main shells (`s`/`p`/`d`/`f`)
 * and any LORBIT=11 lm sub-orbitals (all enabled: false by default).
 */
export function buildFullCandidateChannels(
  speciesNames: readonly string[],
  availableOrbitals: readonly string[] = [],
): ElectronicProjectionChannel[] {
  if (speciesNames.length === 0) return [];
  const candidateOrbitals = buildCandidateOrbitalOrder(availableOrbitals);
  const next: ElectronicProjectionChannel[] = [];
  const seenSpecies = new Set<string>();

  for (const rawSpecies of speciesNames) {
    const species = rawSpecies.trim();
    if (!species || seenSpecies.has(species)) continue;
    seenSpecies.add(species);
    for (const orbital of candidateOrbitals) {
      next.push({
        id: buildChannelId(species, orbital),
        species,
        orbital,
        label: buildChannelLabel(species, orbital),
        enabled: orbital === 'tot',
        customColor: null,
      });
    }
  }
  return next;
}

/**
 * Synchronize projection channels against the full `species x availableOrbitals`
 * candidate catalog, preserving existing `enabled` and `customColor` flags for
 * matching channel ids without dropping disabled orbitals.
 */
export function syncProjectionChannelsList(
  prev: readonly ElectronicProjectionChannel[],
  speciesNames: readonly string[],
  availableOrbitals: readonly string[] = [],
): readonly ElectronicProjectionChannel[] {
  if (speciesNames.length === 0) return [];
  const candidates = buildFullCandidateChannels(speciesNames, availableOrbitals);
  if (prev.length === 0) {
    return candidates;
  }

  const prevById = new Map<string, ElectronicProjectionChannel>();
  const prevSpecies = new Set<string>();
  for (const ch of prev) {
    prevById.set(ch.id, ch);
    prevSpecies.add(ch.species);
  }

  return candidates.map((cand) => {
    const existing = prevById.get(cand.id);
    if (existing) {
      return {
        ...cand,
        enabled: existing.enabled,
        customColor: existing.customColor,
      };
    }
    if (prevSpecies.has(cand.species)) {
      return {
        ...cand,
        enabled: false,
        customColor: null,
      };
    }
    return cand;
  });
}

/**
 * Derive the active projection preset mode strictly from the current enabled set:
 * - `'by-element'` when enabled ids exactly equal `{ species:tot }` for all species;
 * - `'by-shell'` when enabled ids exactly equal `{ species:shell }` for all species and detected main shells;
 * - `'custom'` for any other state (coexisting `tot` + sub-orbitals, lm sub-orbitals, partial, or empty).
 */
export function deriveProjectionPresetMode(
  channels: readonly ElectronicProjectionChannel[],
  availableOrbitals: readonly string[],
): ProjectionPresetMode {
  if (channels.length === 0) return 'custom';

  const speciesSet = new Set<string>();
  const enabledIds = new Set<string>();
  for (const ch of channels) {
    speciesSet.add(ch.species);
    if (ch.enabled) {
      enabledIds.add(ch.id);
    }
  }
  if (speciesSet.size === 0 || enabledIds.size === 0) {
    return 'custom';
  }

  if (enabledIds.size === speciesSet.size) {
    let allTot = true;
    for (const sp of speciesSet) {
      if (!enabledIds.has(buildChannelId(sp, 'tot'))) {
        allTot = false;
        break;
      }
    }
    if (allTot) return 'by-element';
  }

  const mainShells = extractAvailableMainShells(availableOrbitals);
  if (mainShells.length > 0 && enabledIds.size === speciesSet.size * mainShells.length) {
    let allShells = true;
    for (const sp of speciesSet) {
      for (const shell of mainShells) {
        if (!enabledIds.has(buildChannelId(sp, shell))) {
          allShells = false;
          break;
        }
      }
      if (!allShells) break;
    }
    if (allShells) return 'by-shell';
  }

  return 'custom';
}

/**
 * Apply `'by-element'` or `'by-shell'` preset non-destructively over the full
 * candidate channel catalog, toggling `enabled` flags without dropping candidates
 * or custom colors.
 */
export function applyProjectionPresetToChannels(
  prev: readonly ElectronicProjectionChannel[],
  preset: 'by-element' | 'by-shell',
  speciesNames: readonly string[],
  availableOrbitals: readonly string[],
): readonly ElectronicProjectionChannel[] {
  if (speciesNames.length === 0) return [];
  const fullCatalog = syncProjectionChannelsList(prev, speciesNames, availableOrbitals);
  const mainShells = extractAvailableMainShells(availableOrbitals);
  const shellSet = new Set<string>(mainShells);

  if (preset === 'by-element' || shellSet.size === 0) {
    return fullCatalog.map((ch) => ({
      ...ch,
      enabled: ch.orbital === 'tot',
    }));
  }

  return fullCatalog.map((ch) => ({
    ...ch,
    enabled: shellSet.has(ch.orbital),
  }));
}

export function buildShellPresetChannels(
  speciesList: readonly string[],
  orbitalList: readonly string[],
): ElectronicProjectionChannel[] {
  const shells = extractAvailableMainShells(orbitalList);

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

export function isElectronicColorOverridesEmpty(
  overrides: ElectronicColorOverrides,
): boolean {
  return (
    Object.keys(overrides.species).length === 0 &&
    Object.keys(overrides.channels).length === 0
  );
}

/**
 * Capture a complete in-memory color snapshot of all currently presented species
 * and customized channels so cross-tab color locking prevents untouched species
 * from drifting across 3D per-tab palettes.
 */
export function snapshotEffectiveProjectionColors(
  channels: readonly ElectronicProjectionChannel[],
  colorOverrides: ElectronicColorOverrides,
  resolveEffectiveElementColor: (symbol: string) => string,
  extraSnapshot?: ElectronicColorOverrides,
): ElectronicColorOverrides {
  const species: Record<string, string> = { ...colorOverrides.species };
  const channelsMap: Record<string, string> = { ...colorOverrides.channels };

  const seenSpecies = new Set<string>();
  let speciesIndex = 0;

  for (const ch of channels) {
    const cleanSpecies = ch.species.trim();
    if (!cleanSpecies) continue;
    if (!seenSpecies.has(cleanSpecies)) {
      seenSpecies.add(cleanSpecies);
      if (!species[cleanSpecies]) {
        species[cleanSpecies] = resolveElectronicChannelColor(
          cleanSpecies,
          'tot',
          colorOverrides,
          resolveEffectiveElementColor,
          speciesIndex,
        );
      }
      speciesIndex += 1;
    }
    if (ch.orbital !== 'tot' && ch.customColor && !channelsMap[ch.id]) {
      channelsMap[ch.id] = ch.customColor;
    }
  }

  if (extraSnapshot) {
    for (const [sp, color] of Object.entries(extraSnapshot.species)) {
      const clean = sp.trim();
      if (clean && color) {
        species[clean] = color;
      }
    }
    for (const [chId, color] of Object.entries(extraSnapshot.channels)) {
      const clean = chId.trim();
      if (clean && color) {
        channelsMap[clean] = color;
      }
    }
  }

  return {
    species,
    channels: channelsMap,
  };
}

/**
 * Overlay locked color entries onto a target tab's base color overrides for
 * matching species and channels only. Never mutates `lockedOverrides` and leaves
 * unmatched species falling back to their default/3D palette.
 */
export function applyLockedColorOverrides(
  targetBaseOverrides: ElectronicColorOverrides,
  lockedOverrides: ElectronicColorOverrides,
  targetSpecies: readonly string[],
  targetChannels: readonly ElectronicProjectionChannel[],
): ElectronicColorOverrides {
  if (isElectronicColorOverridesEmpty(lockedOverrides)) {
    return targetBaseOverrides;
  }

  const nextSpecies: Record<string, string> = { ...targetBaseOverrides.species };
  const nextChannels: Record<string, string> = { ...targetBaseOverrides.channels };

  const speciesSet = new Set<string>();
  for (const sp of targetSpecies) {
    const clean = sp.trim();
    if (clean) speciesSet.add(clean);
  }
  for (const ch of targetChannels) {
    const clean = ch.species.trim();
    if (clean) speciesSet.add(clean);
  }

  for (const sp of speciesSet) {
    const lockedSpColor = lockedOverrides.species[sp];
    if (lockedSpColor) {
      nextSpecies[sp] = lockedSpColor;
    }
  }

  for (const ch of targetChannels) {
    if (ch.orbital === 'tot') continue;
    const lockedChColor = lockedOverrides.channels[ch.id];
    if (lockedChColor) {
      nextChannels[ch.id] = lockedChColor;
    } else if (lockedOverrides.species[ch.species]) {
      // Locked species color takes precedence over stale orbital overrides on the target tab.
      delete nextChannels[ch.id];
    }
  }

  for (const [key, color] of Object.entries(lockedOverrides.channels)) {
    const sepIdx = key.indexOf(':');
    if (sepIdx <= 0) continue;
    const sp = key.slice(0, sepIdx).trim();
    if (speciesSet.has(sp)) {
      nextChannels[key] = color;
    }
  }

  return {
    species: nextSpecies,
    channels: nextChannels,
  };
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
