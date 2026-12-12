import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeBandGap,
  extractFermiFromOutcarText,
  parseDoscar,
  parseEigenval,
  parseKpointsLineMode,
  parseProcarStream,
  resolveReferenceFermi,
  type BandGapResult,
  type BandProjectionStyle,
  type BandStructureData,
  type DosData,
  type DosOrientation,
  type ElectronicStructureContext,
  type KpointsLineModeData,
  type PlotAspectRatioPreset,
  type PlotLayoutMode,
  type ProjectedBandData,
  type ResolvedFermiResult,
  type SpinDisplayFilter,
} from '../analysis/electronic';
import { parsePoscar, type StructureState } from '../core';
import { detectImportFormat, parseCif, parseXyz } from '../io';
import {
  applyManualGroupOverride,
  buildElectronicCacheKey,
  buildElectronicGroups,
  isAbortError,
  loadElectronicCacheEntry,
  resolveElectronicBundle,
  resolveElectronicBundleForGroup,
  saveElectronicCacheEntry,
  type ElectronicCacheOptions,
  type ElectronicGroup,
  type ElectronicGroupOverride,
  type HandlePermissionState,
  type PersistedHandleKind,
  type ProjectIndex,
  type ResolvedElectronicBundle,
} from '../project';
import {
  getStorageItem,
  removeStorageItem,
  setStorageItem,
  type PlatformStorage,
} from '../platform';
import type {
  ElectronicCacheGuard,
  OpenProjectFileStreamResult,
  ReadNodeFileTextResult,
} from './useProjectWorkspace';
import type { StorageLike } from './useViewportSettings';
import { formatChemicalFormula } from './useEditorSession';
import { useI18n } from '../i18n';

const OUTCAR_TAIL_BYTES = 256 * 1024;
const STANDALONE_FILE_CHUNK_BYTES = 256 * 1024;

export const ELECTRONIC_PLOT_PREFS_STORAGE_KEY = 'cellstudio-electronic-plot-prefs-v1';

export type ElectronicWorkspaceStatus = 'idle' | 'loading' | 'ready' | 'error';
export type ElectronicSourceMode = 'none' | 'project' | 'standalone';
export type ElectronicFermiMode = 'auto' | 'vbm' | 'manual';
export type ElectronicFileRoleKey =
  | 'eigenval'
  | 'procar'
  | 'kpoints'
  | 'doscar'
  | 'structure'
  | 'outcar';

export interface ElectronicLoadedFileItem {
  readonly role: ElectronicFileRoleKey;
  readonly name: string;
  readonly path: string;
  readonly size: number;
  readonly sizeKnown?: boolean;
  readonly status: 'loaded' | 'uncached' | 'error';
  readonly note?: string;
}

export interface ElectronicParseProgress {
  readonly active: boolean;
  readonly phase: 'pairing' | 'reading' | 'procar' | 'analyzing';
  readonly fileName: string | null;
  readonly bytesRead: number;
  readonly totalBytes: number | null;
  readonly percent: number | null;
}

export interface ElectronicProjectionChannel {
  readonly id: string;
  readonly species: string;
  /** `'tot'` for full element total, `'s'|'p'|'d'|'f'` for shell, or specific lm label. */
  readonly orbital: string;
  readonly label: string;
  readonly enabled: boolean;
  /** `null` inherits dynamically from M9.5 `resolveElementColor`. */
  readonly customColor: string | null;
}

export interface ResolvedElectronicProjectionChannel extends ElectronicProjectionChannel {
  readonly resolvedColor: string;
}

/**
 * Two-tier custom color override registry persisted across projection preset switches.
 * Resolution priority:
 * 1. `channels["species:orbital"]` (orbital-specific override)
 * 2. `species["species"]` (element-level override inherited by untouched sub-orbitals)
 * 3. Live M9.5 element palette (`resolveEffectiveElementColor`)
 */
export interface ElectronicColorOverrides {
  readonly species: Readonly<Record<string, string>>;
  readonly channels: Readonly<Record<string, string>>;
}

export const EMPTY_ELECTRONIC_COLOR_OVERRIDES: ElectronicColorOverrides = {
  species: {},
  channels: {},
};

export interface ElectronicPlotSettings {
  readonly layoutMode: PlotLayoutMode;
  readonly dosOrientation: DosOrientation;
  /** Explicit [eMin, eMax] relative to E_F (eV), or null for smart default [-4, 4] with auto-fit fallback. */
  readonly energyWindow: readonly [number, number] | null;
  /** When true, switching project electronic groups preserves the active [eMin, eMax] window. */
  readonly lockEnergyWindow: boolean;
  readonly dosMax: number | null;
  readonly dosSmearing: number;
  readonly dosFillOpacity: number;
  readonly projectionStyle: BandProjectionStyle;
  readonly fatbandScale: number;
  readonly lineWidth: number;
  readonly spinDisplay: SpinDisplayFilter;
  readonly spinDownDashed: boolean;
  readonly aspectRatioPreset: PlotAspectRatioPreset;
  readonly showGapMarkers: boolean;
  readonly activeGapPairIndex: number;
  readonly skipBandGap: boolean;
  readonly showLegend: boolean;
  readonly fontScale: number;
}

export const DEFAULT_ELECTRONIC_PLOT_SETTINGS: ElectronicPlotSettings = {
  layoutMode: 'auto',
  dosOrientation: 'horizontal',
  energyWindow: null,
  lockEnergyWindow: false,
  dosMax: 120,
  dosSmearing: 0.05,
  dosFillOpacity: 0.22,
  projectionStyle: 'colorline',
  fatbandScale: 1.0,
  lineWidth: 1.7,
  spinDisplay: 'both',
  spinDownDashed: true,
  aspectRatioPreset: 'auto',
  showGapMarkers: true,
  activeGapPairIndex: 0,
  skipBandGap: false,
  showLegend: true,
  fontScale: 1.0,
};

export interface PersistedElectronicPlotPrefs {
  readonly dosSmearing: number;
  readonly lineWidth: number;
  readonly dosFillOpacity: number;
  readonly aspectRatioPreset: PlotAspectRatioPreset;
  readonly fontScale: number;
  readonly showLegend: boolean;
  readonly projectionStyle: BandProjectionStyle;
  readonly fatbandScale: number;
  readonly spinDownDashed: boolean;
  readonly skipBandGap: boolean;
  readonly lockEnergyWindow: boolean;
}

const VALID_ASPECT_RATIO_PRESETS = new Set<PlotAspectRatioPreset>(['auto', '16:9', '4:3']);
const VALID_PROJECTION_STYLES = new Set<BandProjectionStyle>(['plain', 'colorline', 'fatband']);

const PLATFORM_STORAGE_ADAPTER: PlatformStorage = {
  getItem: (key) => getStorageItem(key),
  setItem: (key, value) => setStorageItem(key, value),
  removeItem: (key) => removeStorageItem(key),
};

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

export interface UseElectronicWorkspaceOptions {
  readonly projectIndex: ProjectIndex | null;
  readonly readNodeFileText: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<ReadNodeFileTextResult>;
  readonly readProjectFileTailText: (
    nodeId: string,
    fileRelativePath: string,
    tailBytes?: number,
  ) => Promise<ReadNodeFileTextResult>;
  readonly openProjectFileStream: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectFileStreamResult>;
  /** M9.5 live element color resolver (`resolveEffectiveElementColor`). */
  readonly resolveEffectiveElementColor: (symbol: string) => string;
  /** Optional stage-semantic electronic groups from `useProjectWorkspace`. */
  readonly electronicGroups?: readonly ElectronicGroup[];
  /** Optional manual group pairing overrides from `useProjectWorkspace`. */
  readonly groupOverrides?: Readonly<Record<string, ElectronicGroupOverride>>;
  /** Optional synchronous mutation-epoch guard from `useProjectWorkspace` for cache coherence. */
  readonly electronicCacheGuard?: ElectronicCacheGuard;
  /**
   * When `true`, the active project is backed by a live File System Access handle.
   * Electronic bundles still use Write-Through + Cache-First `electronic_cache` with
   * stable group-path keys (invalidated via `liveFolderSync` diffs).
   */
  readonly isHandleMounted?: boolean;
  /** Active persisted native handle kind (`'directory' | 'zip-file' | null`), even while permission is `'prompt'`. */
  readonly mountedHandleKind?: PersistedHandleKind | null;
  /** Current File System Access handle permission state (`'granted' | 'prompt' | 'denied' | 'none'`). */
  readonly handlePermission?: HandlePermissionState;
  /** Optional IndexedDB binary cache options (primarily for deterministic testing). */
  readonly electronicCacheOptions?: ElectronicCacheOptions;
  /** Optional storage override for persisted plot style preferences (primarily for testing). */
  readonly plotPrefsStorage?: StorageLike | null;
}

export interface UseElectronicWorkspaceReturn {
  readonly status: ElectronicWorkspaceStatus;
  readonly sourceMode: ElectronicSourceMode;
  readonly groupId: string | null;
  readonly groupName: string | null;
  readonly structureFormula: string | null;
  readonly activeGroup: ElectronicGroup | null;
  readonly activeBundle: ResolvedElectronicBundle | null;
  readonly activeSourcePaths: readonly string[];
  readonly loadedFromBinaryCache: boolean;
  readonly needsHandleReconnect: boolean;
  readonly loadedFiles: readonly ElectronicLoadedFileItem[];
  readonly uncachedFiles: readonly ElectronicLoadedFileItem[];
  readonly progress: ElectronicParseProgress;
  readonly errorMessage: string | null;
  readonly warningMessages: readonly string[];
  readonly bandData: BandStructureData | null;
  readonly projectedBand: ProjectedBandData | null;
  readonly dosData: DosData | null;
  readonly bandGap: BandGapResult | null;
  readonly fermiMode: ElectronicFermiMode;
  readonly setFermiMode: (mode: ElectronicFermiMode) => void;
  readonly manualEFermi: number | null;
  readonly setManualEFermi: (value: number | null) => void;
  readonly resolvedFermi: ResolvedFermiResult;
  readonly availableSpecies: readonly string[];
  readonly availableOrbitals: readonly string[];
  readonly projectionChannels: readonly ResolvedElectronicProjectionChannel[];
  readonly loadElectronicFromProjectNode: (nodeId: string) => Promise<boolean>;
  readonly loadElectronicFromGroup: (
    groupOrId: ElectronicGroup | string,
    options?: {
      readonly bypassCache?: boolean;
      readonly ignoreStoredOverride?: boolean;
    },
  ) => Promise<boolean>;
  readonly reloadActiveElectronic: () => Promise<boolean>;
  readonly loadStandaloneElectronicFiles: (
    files: FileList | readonly File[],
    options?: { readonly replace?: boolean },
  ) => Promise<boolean>;
  readonly cancelElectronicLoad: () => void;
  readonly clearElectronicWorkspace: () => void;
  readonly toggleProjectionChannel: (channelId: string) => void;
  readonly addProjectionChannel: (
    species: string,
    orbital: string,
    customColor?: string | null,
  ) => void;
  readonly removeProjectionChannel: (channelId: string) => void;
  readonly setProjectionChannelColor: (
    channelId: string,
    color: string | null,
  ) => void;
  readonly resetProjectionChannelColors: () => void;
  readonly applyProjectionPreset: (preset: 'by-element' | 'by-shell') => void;
  readonly plotSettings: ElectronicPlotSettings;
  readonly updatePlotSettings: (patch: Partial<ElectronicPlotSettings>) => void;
  readonly cycleGapMarkerPair: () => void;
  readonly resetPlotSettings: () => void;
  readonly previewContainerSize: { readonly width: number; readonly height: number } | null;
  readonly setPreviewContainerSize: (
    size: { readonly width: number; readonly height: number } | null,
  ) => void;
}

interface ElectronicRawStash {
  eigenvalText: string | null;
  eigenvalMeta: ElectronicLoadedFileItem | null;
  kpointsText: string | null;
  kpointsMeta: ElectronicLoadedFileItem | null;
  doscarText: string | null;
  doscarIsSibling: boolean;
  doscarMeta: ElectronicLoadedFileItem | null;
  outcarFermi: number | null;
  outcarIsSibling: boolean;
  outcarMeta: ElectronicLoadedFileItem | null;
  structure: StructureState | null;
  structureMeta: ElectronicLoadedFileItem | null;
  procarFile: File | null;
  procarProjectSource: { readonly nodeId: string; readonly relativePath: string } | null;
  procarMeta: ElectronicLoadedFileItem | null;
  procarProjected: ProjectedBandData | null;
  procarBandStructure: BandStructureData | null;
  /** Tracks whether PROCAR must be re-parsed (e.g. structure or KPOINTS changed). */
  procarContextKey: string | null;
}

const IDLE_PROGRESS: ElectronicParseProgress = {
  active: false,
  phase: 'pairing',
  fileName: null,
  bytesRead: 0,
  totalBytes: null,
  percent: null,
};

const EMPTY_FERMI: ResolvedFermiResult = {
  eFermi: null,
  source: null,
  sourceLabel: null,
  nonScfWarning: false,
};

function collectBundleSourcePaths(bundle: ResolvedElectronicBundle | null): string[] {
  if (!bundle) return [];
  const paths: string[] = [];
  const seen = new Set<string>();
  const addPath = (path: string | undefined | null) => {
    if (!path || seen.has(path)) return;
    seen.add(path);
    paths.push(path);
  };
  addPath(bundle.eigenval?.entry.relativePath);
  addPath(bundle.procar?.entry.relativePath);
  addPath(bundle.kpoints?.entry.relativePath);
  addPath(bundle.doscar?.entry.relativePath);
  addPath(bundle.bandStructureFile?.entry.relativePath);
  addPath(bundle.dosStructureFile?.entry.relativePath);
  const outcarCandidate = bundle.fermiCandidates.find((c) => c.kind === 'outcar');
  addPath(outcarCandidate?.source.entry.relativePath);
  addPath(bundle.primaryFermiCandidate?.source.entry.relativePath);
  for (const paired of bundle.pairedFiles) {
    addPath(paired.entry.relativePath);
  }
  return paths;
}

export function computeBundleCacheKey(
  bundle: ResolvedElectronicBundle,
  options?: {
    readonly projectId?: string | null;
    readonly stablePathsOnly?: boolean;
  },
): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  const stablePathsOnly = Boolean(options?.stablePathsOnly);
  const addEntry = (
    entry: {
      readonly relativePath: string;
      readonly size: number;
      readonly lastModified?: number;
    } | null | undefined,
  ) => {
    if (!entry || seen.has(entry.relativePath)) return;
    seen.add(entry.relativePath);
    if (stablePathsOnly) {
      parts.push(entry.relativePath);
    } else {
      parts.push(`${entry.relativePath}:${entry.size}:${entry.lastModified ?? 0}`);
    }
  };
  addEntry(bundle.eigenval?.entry);
  addEntry(bundle.procar?.entry);
  addEntry(bundle.kpoints?.entry);
  addEntry(bundle.doscar?.entry);
  addEntry(bundle.bandStructureFile?.entry);
  addEntry(bundle.dosStructureFile?.entry);
  const outcarCandidate = bundle.fermiCandidates.find((c) => c.kind === 'outcar');
  addEntry(outcarCandidate?.source.entry);
  addEntry(bundle.primaryFermiCandidate?.source.entry);
  parts.sort();
  const projectPrefix =
    stablePathsOnly && options?.projectId ? `${options.projectId}::` : '';
  return buildElectronicCacheKey(bundle.groupId, `${projectPrefix}${parts.join('|')}`);
}

function buildLoadedFilesFromBundle(
  bundle: ResolvedElectronicBundle,
): ElectronicLoadedFileItem[] {
  const items: ElectronicLoadedFileItem[] = [];
  const seen = new Set<string>();
  const push = (
    role: ElectronicFileRoleKey,
    entry:
      | {
          readonly name: string;
          readonly relativePath: string;
          readonly size: number;
          readonly sizeKnown?: boolean;
        }
      | null
      | undefined,
  ) => {
    if (!entry || seen.has(`${role}:${entry.relativePath}`)) return;
    seen.add(`${role}:${entry.relativePath}`);
    items.push({
      role,
      name: entry.name,
      path: entry.relativePath,
      size: entry.size,
      ...(entry.sizeKnown !== undefined ? { sizeKnown: entry.sizeKnown } : {}),
      status: 'loaded',
    });
  };
  const structEntry = bundle.bandStructureFile?.entry ?? bundle.dosStructureFile?.entry;
  push('structure', structEntry);
  push('kpoints', bundle.kpoints?.entry);
  push('eigenval', bundle.eigenval?.entry);
  push('procar', bundle.procar?.entry);
  push('doscar', bundle.doscar?.entry);
  const outcarCandidate = bundle.fermiCandidates.find((c) => c.kind === 'outcar');
  push('outcar', outcarCandidate?.source.entry);
  return items;
}

function findMatchingGroupForNodeId(
  groups: readonly ElectronicGroup[],
  nodeId: string,
): ElectronicGroup | null {
  const exactId = groups.find((g) => g.id === nodeId);
  if (exactId) return exactId;

  const primaryContainer = groups.find(
    (g) => g.tier === 'primary' && g.containerNodeId === nodeId,
  );
  if (primaryContainer) return primaryContainer;

  const primaryMember = groups.find(
    (g) =>
      g.tier === 'primary' &&
      (g.bandNodeId === nodeId || g.dosNodeId === nodeId),
  );
  if (primaryMember) return primaryMember;

  const anyContainer = groups.find((g) => g.containerNodeId === nodeId);
  if (anyContainer) return anyContainer;

  return (
    groups.find((g) => g.bandNodeId === nodeId || g.dosNodeId === nodeId) ?? null
  );
}

function createEmptyStash(): ElectronicRawStash {
  return {
    eigenvalText: null,
    eigenvalMeta: null,
    kpointsText: null,
    kpointsMeta: null,
    doscarText: null,
    doscarIsSibling: false,
    doscarMeta: null,
    outcarFermi: null,
    outcarIsSibling: false,
    outcarMeta: null,
    structure: null,
    structureMeta: null,
    procarFile: null,
    procarProjectSource: null,
    procarMeta: null,
    procarProjected: null,
    procarBandStructure: null,
    procarContextKey: null,
  };
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function classifyStandaloneFileRole(fileName: string): ElectronicFileRoleKey | null {
  const lower = fileName.trim().toLowerCase();
  if (!lower) return null;

  if (
    lower === 'eigenval' ||
    lower.startsWith('eigenval.') ||
    lower.startsWith('eigenval_') ||
    lower.startsWith('eigenval-') ||
    lower.endsWith('_eigenval') ||
    lower.endsWith('-eigenval')
  ) {
    return 'eigenval';
  }
  if (
    lower === 'procar' ||
    lower.startsWith('procar.') ||
    lower.startsWith('procar_') ||
    lower.startsWith('procar-') ||
    lower.endsWith('_procar') ||
    lower.endsWith('-procar')
  ) {
    return 'procar';
  }
  if (
    lower === 'doscar' ||
    lower.startsWith('doscar.') ||
    lower.startsWith('doscar_') ||
    lower.startsWith('doscar-') ||
    lower.endsWith('_doscar') ||
    lower.endsWith('-doscar')
  ) {
    return 'doscar';
  }
  if (
    lower === 'kpoints' ||
    lower.startsWith('kpoints.') ||
    lower.startsWith('kpoints_') ||
    lower.startsWith('kpoints-') ||
    lower.endsWith('_kpoints') ||
    lower.endsWith('-kpoints')
  ) {
    return 'kpoints';
  }
  if (
    lower === 'outcar' ||
    lower.startsWith('outcar.') ||
    lower.startsWith('outcar_') ||
    lower.startsWith('outcar-') ||
    lower.endsWith('_outcar') ||
    lower.endsWith('-outcar')
  ) {
    return 'outcar';
  }
  if (
    lower === 'poscar' ||
    lower === 'contcar' ||
    lower.startsWith('poscar') ||
    lower.startsWith('contcar') ||
    lower.endsWith('.vasp') ||
    lower.endsWith('.cif') ||
    lower.endsWith('.xyz') ||
    lower.endsWith('.extxyz')
  ) {
    return 'structure';
  }
  return null;
}

function parseStructureTextSafe(text: string, fileName: string): StructureState | null {
  try {
    const format = detectImportFormat(text, fileName);
    if (format === 'cif') return parseCif(text).structure;
    if (format === 'xyz') return parseXyz(text, { vacuumPadding: 10 }).structure;
    return parsePoscar(text);
  } catch {
    return null;
  }
}

async function readBrowserFileTailText(
  file: File,
  tailBytes: number = OUTCAR_TAIL_BYTES,
): Promise<string> {
  const start = Math.max(0, file.size - tailBytes);
  const raw = await file.slice(start, file.size).text();
  return stripBom(raw);
}

function createBrowserFileStream(file: File): AsyncIterable<Uint8Array> {
  return (async function* () {
    if (typeof file.stream === 'function') {
      const reader = file.stream().getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            yield value;
          }
        }
      } finally {
        try {
          await reader.cancel();
        } catch {
          // Ignore secondary cancel failures
        }
        reader.releaseLock();
      }
      return;
    }

    for (let offset = 0; offset < file.size; offset += STANDALONE_FILE_CHUNK_BYTES) {
      const end = Math.min(file.size, offset + STANDALONE_FILE_CHUNK_BYTES);
      const buf = await file.slice(offset, end).arrayBuffer();
      if (buf.byteLength > 0) {
        yield new Uint8Array(buf);
      }
    }
  })();
}

function buildChannelId(species: string, orbital: string): string {
  return `${species}:${orbital}`;
}

function buildChannelLabel(species: string, orbital: string): string {
  return orbital === 'tot' ? species : `${species}-${orbital}`;
}

function buildDefaultChannels(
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
  const palette = ['#2563EB', '#DC2626', '#059669', '#D97706', '#7C3AED', '#0891B2'];
  return palette[index % palette.length]!;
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

/**
 * Dual-track electronic structure workspace hook (M10 Phase 2).
 *
 * - Track 1: Project tree cross-directory automatic pairing + on-demand streaming.
 * - Track 2: Standalone file drop / incremental supplement merging (unfiltered file input).
 * - Live M9.5 palette linkage via `resolveEffectiveElementColor`.
 */
export function useElectronicWorkspace(
  options: UseElectronicWorkspaceOptions,
): UseElectronicWorkspaceReturn {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  const {
    projectIndex,
    readNodeFileText,
    readProjectFileTailText,
    openProjectFileStream,
    resolveEffectiveElementColor,
    electronicGroups: providedElectronicGroups,
    groupOverrides,
    electronicCacheGuard,
    isHandleMounted = false,
    mountedHandleKind = null,
    handlePermission = 'none',
    electronicCacheOptions,
    plotPrefsStorage,
  } = options;

  const plotPrefsStorageRef = useRef<StorageLike | null | undefined>(plotPrefsStorage);
  plotPrefsStorageRef.current = plotPrefsStorage;

  const resolvePrefsStorage = (): StorageLike | null =>
    plotPrefsStorageRef.current !== undefined
      ? plotPrefsStorageRef.current
      : PLATFORM_STORAGE_ADAPTER;

  const projectIndexRef = useRef<ProjectIndex | null>(projectIndex);
  projectIndexRef.current = projectIndex;

  const isHandleMountedRef = useRef<boolean>(isHandleMounted);
  isHandleMountedRef.current = isHandleMounted;

  const mountedHandleKindRef = useRef<PersistedHandleKind | null>(mountedHandleKind);
  mountedHandleKindRef.current = mountedHandleKind;

  const handlePermissionRef = useRef<HandlePermissionState>(handlePermission);
  handlePermissionRef.current = handlePermission;

  const electronicCacheOptionsRef = useRef<ElectronicCacheOptions | undefined>(
    electronicCacheOptions,
  );
  electronicCacheOptionsRef.current = electronicCacheOptions;

  const electronicCacheGuardRef = useRef<ElectronicCacheGuard | undefined>(
    electronicCacheGuard,
  );
  electronicCacheGuardRef.current = electronicCacheGuard;

  const groupOverridesRef = useRef<
    Readonly<Record<string, ElectronicGroupOverride>> | undefined
  >(groupOverrides);
  groupOverridesRef.current = groupOverrides;

  const effectiveGroups = useMemo<readonly ElectronicGroup[]>(() => {
    if (!projectIndex) return [];
    if (providedElectronicGroups) return providedElectronicGroups;
    const base = buildElectronicGroups(projectIndex);
    if (!groupOverrides || Object.keys(groupOverrides).length === 0) return base;
    return base.map((g) => {
      const ov = groupOverrides[g.id];
      return ov ? applyManualGroupOverride(g, ov, projectIndex) : g;
    });
  }, [projectIndex, providedElectronicGroups, groupOverrides]);

  const effectiveGroupsRef = useRef<readonly ElectronicGroup[]>(effectiveGroups);
  effectiveGroupsRef.current = effectiveGroups;

  const [status, setStatus] = useState<ElectronicWorkspaceStatus>('idle');
  const [sourceMode, setSourceMode] = useState<ElectronicSourceMode>('none');
  const [groupId, setGroupId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState<string | null>(null);
  const [structureFormula, setStructureFormula] = useState<string | null>(null);
  const [activeGroup, setActiveGroup] = useState<ElectronicGroup | null>(null);
  const [activeBundle, setActiveBundle] = useState<ResolvedElectronicBundle | null>(null);
  const [loadedFromBinaryCache, setLoadedFromBinaryCache] = useState<boolean>(false);
  const [needsHandleReconnect, setNeedsHandleReconnect] = useState<boolean>(false);
  const [loadedFiles, setLoadedFiles] = useState<readonly ElectronicLoadedFileItem[]>([]);
  const [uncachedFiles, setUncachedFiles] = useState<readonly ElectronicLoadedFileItem[]>([]);
  const [progress, setProgress] = useState<ElectronicParseProgress>(IDLE_PROGRESS);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [warningMessages, setWarningMessages] = useState<readonly string[]>([]);

  const [bandData, setBandData] = useState<BandStructureData | null>(null);
  const [projectedBand, setProjectedBand] = useState<ProjectedBandData | null>(null);
  const [dosData, setDosData] = useState<DosData | null>(null);

  const [fermiMode, setFermiMode] = useState<ElectronicFermiMode>('auto');
  const [manualEFermi, setManualEFermi] = useState<number | null>(null);
  const [rawFermiInputs, setRawFermiInputs] = useState<{
    readonly siblingDoscar: { readonly eFermi: number; readonly label: string } | null;
    readonly siblingOutcar: { readonly eFermi: number; readonly label: string } | null;
    readonly localDoscar: { readonly eFermi: number; readonly label: string } | null;
    readonly localOutcar: { readonly eFermi: number; readonly label: string } | null;
  }>({
    siblingDoscar: null,
    siblingOutcar: null,
    localDoscar: null,
    localOutcar: null,
  });

  const [channelsState, setChannelsState] = useState<
    readonly ElectronicProjectionChannel[]
  >([]);
  const [colorOverrides, setColorOverrides] = useState<ElectronicColorOverrides>(
    EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  );
  const [plotSettings, setPlotSettings] = useState<ElectronicPlotSettings>(() => ({
    ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
    ...loadPersistedElectronicPlotPrefs(
      plotPrefsStorage !== undefined ? plotPrefsStorage : PLATFORM_STORAGE_ADAPTER,
    ),
  }));
  const plotSettingsRef = useRef<ElectronicPlotSettings>(plotSettings);
  plotSettingsRef.current = plotSettings;
  const [previewContainerSize, setPreviewContainerSizeState] = useState<{
    readonly width: number;
    readonly height: number;
  } | null>(null);

  const stashRef = useRef<ElectronicRawStash>(createEmptyStash());
  const loadedGroupIdRef = useRef<string | null>(null);
  const activeProjectTargetRef = useRef<
    | { readonly kind: 'group'; readonly groupId: string }
    | { readonly kind: 'node'; readonly nodeId: string }
    | null
  >(null);
  const committedSessionSnapshotRef = useRef<{
    readonly sourceMode: ElectronicSourceMode;
    readonly groupId: string | null;
    readonly groupName: string | null;
    readonly activeGroup: ElectronicGroup | null;
    readonly activeBundle: ResolvedElectronicBundle | null;
    readonly activeProjectTarget:
      | { readonly kind: 'group'; readonly groupId: string }
      | { readonly kind: 'node'; readonly nodeId: string }
      | null;
    readonly loadedFromBinaryCache: boolean;
    readonly needsHandleReconnect: boolean;
    readonly loadedFiles: readonly ElectronicLoadedFileItem[];
    readonly uncachedFiles: readonly ElectronicLoadedFileItem[];
    readonly warningMessages: readonly string[];
  } | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef<number>(0);

  const clearLoadedPayloadForError = useCallback(() => {
    stashRef.current = createEmptyStash();
    loadedGroupIdRef.current = null;
    committedSessionSnapshotRef.current = null;
    setBandData(null);
    setProjectedBand(null);
    setDosData(null);
    setStructureFormula(null);
    setRawFermiInputs({
      siblingDoscar: null,
      siblingOutcar: null,
      localDoscar: null,
      localOutcar: null,
    });
    setChannelsState([]);
    setLoadedFromBinaryCache(false);
  }, []);

  const activeSourcePaths = useMemo<readonly string[]>(() => {
    if (sourceMode !== 'project') return [];
    return collectBundleSourcePaths(activeBundle);
  }, [sourceMode, activeBundle]);

  // Abort any in-flight stream parse on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const availableSpecies = useMemo<readonly string[]>(() => {
    if (projectedBand && projectedBand.speciesNames.length > 0) {
      return projectedBand.speciesNames;
    }
    if (dosData && dosData.hasPartial && dosData.speciesNames.length > 0) {
      return dosData.speciesNames;
    }
    return [];
  }, [projectedBand, dosData]);

  const availableOrbitals = useMemo<readonly string[]>(() => {
    if (projectedBand && projectedBand.orbitalLabels.length > 0) {
      return projectedBand.orbitalLabels;
    }
    if (dosData && dosData.hasPartial && dosData.orbitalLabels.length > 0) {
      return dosData.orbitalLabels;
    }
    return [];
  }, [projectedBand, dosData]);

  // Compute preliminary band gap to obtain VBM energy when user selects `vbm` Fermi mode
  const autoFermiForGap = useMemo<ResolvedFermiResult>(() => {
    return resolveReferenceFermi({
      siblingDoscar: rawFermiInputs.siblingDoscar,
      siblingOutcar: rawFermiInputs.siblingOutcar,
      localDoscar: rawFermiInputs.localDoscar,
      localOutcar: rawFermiInputs.localOutcar,
      preferredMode: 'auto',
    });
  }, [rawFermiInputs]);

  const preliminaryBandGap = useMemo<BandGapResult | null>(() => {
    if (!bandData) return null;
    return computeBandGap(bandData, autoFermiForGap.eFermi);
  }, [bandData, autoFermiForGap.eFermi]);

  const resolvedFermi = useMemo<ResolvedFermiResult>(() => {
    const vbmEnergy = preliminaryBandGap?.overall.vbm?.energy ?? null;
    if (
      !rawFermiInputs.siblingDoscar &&
      !rawFermiInputs.siblingOutcar &&
      !rawFermiInputs.localDoscar &&
      !rawFermiInputs.localOutcar &&
      vbmEnergy === null &&
      manualEFermi === null
    ) {
      return EMPTY_FERMI;
    }
    return resolveReferenceFermi({
      siblingDoscar: rawFermiInputs.siblingDoscar,
      siblingOutcar: rawFermiInputs.siblingOutcar,
      localDoscar: rawFermiInputs.localDoscar,
      localOutcar: rawFermiInputs.localOutcar,
      vbmEnergy,
      manualEFermi,
      preferredMode: fermiMode,
    });
  }, [rawFermiInputs, preliminaryBandGap, manualEFermi, fermiMode]);

  const bandGap = useMemo<BandGapResult | null>(() => {
    if (!bandData) return null;
    return computeBandGap(bandData, resolvedFermi.eFermi);
  }, [bandData, resolvedFermi.eFermi]);

  const sourceModeRef = useRef<ElectronicSourceMode>(sourceMode);
  sourceModeRef.current = sourceMode;
  const groupIdRef = useRef<string | null>(groupId);
  groupIdRef.current = groupId;
  const groupNameRef = useRef<string | null>(groupName);
  groupNameRef.current = groupName;
  const activeGroupRef = useRef<ElectronicGroup | null>(activeGroup);
  activeGroupRef.current = activeGroup;
  const activeBundleRef = useRef<ResolvedElectronicBundle | null>(activeBundle);
  activeBundleRef.current = activeBundle;
  const bandDataRef = useRef<BandStructureData | null>(bandData);
  bandDataRef.current = bandData;
  const dosDataRef = useRef<DosData | null>(dosData);
  dosDataRef.current = dosData;
  const bandGapRef = useRef<BandGapResult | null>(bandGap);
  bandGapRef.current = bandGap;
  const uncachedFilesRef = useRef<readonly ElectronicLoadedFileItem[]>(uncachedFiles);
  uncachedFilesRef.current = uncachedFiles;
  const availableSpeciesRef = useRef<readonly string[]>(availableSpecies);
  availableSpeciesRef.current = availableSpecies;
  const availableOrbitalsRef = useRef<readonly string[]>(availableOrbitals);
  availableOrbitalsRef.current = availableOrbitals;

  // Live M9.5 palette linkage + two-tier custom override resolution
  const projectionChannels = useMemo<readonly ResolvedElectronicProjectionChannel[]>(() => {
    return channelsState.map((ch, idx) => {
      const effectiveCustom = resolveElectronicChannelCustomOverride(
        ch.species,
        ch.orbital,
        colorOverrides,
      );
      const resolvedColor = resolveElectronicChannelColor(
        ch.species,
        ch.orbital,
        colorOverrides,
        resolveEffectiveElementColor,
        idx,
      );
      return {
        ...ch,
        customColor: effectiveCustom,
        resolvedColor,
      };
    });
  }, [channelsState, colorOverrides, resolveEffectiveElementColor]);

  const syncChannelsForSpecies = useCallback((speciesNames: readonly string[]) => {
    if (speciesNames.length === 0) {
      setChannelsState([]);
      return;
    }
    setChannelsState((prev) => {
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
    });
  }, []);

  const rebuildFromStash = useCallback(
    async (
      reqSeq: number,
      signal: AbortSignal,
      extraUncached: readonly ElectronicLoadedFileItem[],
      extraWarnings: readonly string[],
      binaryCacheWriteKey: string | null = null,
      groupTransition: {
        readonly isSameGroup: boolean;
        readonly nextGroupId: string | null;
        readonly cacheSourcePaths?: readonly string[];
        readonly cacheWriteStartEpoch?: number;
        readonly sessionMeta?: {
          readonly sourceMode: ElectronicSourceMode;
          readonly groupId: string | null;
          readonly groupName: string | null;
          readonly activeGroup: ElectronicGroup | null;
          readonly activeBundle: ResolvedElectronicBundle | null;
          readonly activeProjectTarget:
            | { readonly kind: 'group'; readonly groupId: string }
            | { readonly kind: 'node'; readonly nodeId: string }
            | null;
        };
      } = {
        isSameGroup: true,
        nextGroupId: loadedGroupIdRef.current,
      },
    ): Promise<boolean> => {
      const stash = stashRef.current;
      const warnings: string[] = [...extraWarnings];
      const loaded: ElectronicLoadedFileItem[] = [];
      const uncached: ElectronicLoadedFileItem[] = [...extraUncached];

      if (stash.structureMeta) loaded.push(stash.structureMeta);
      if (stash.kpointsMeta) loaded.push(stash.kpointsMeta);
      if (stash.eigenvalMeta) loaded.push(stash.eigenvalMeta);
      if (stash.doscarMeta) loaded.push(stash.doscarMeta);
      if (stash.outcarMeta) loaded.push(stash.outcarMeta);

      // Parse KPOINTS (optional)
      let parsedKpoints: KpointsLineModeData | null = null;
      if (stash.kpointsText) {
        try {
          parsedKpoints = parseKpointsLineMode(stash.kpointsText);
        } catch (err) {
          warnings.push(
            err instanceof Error
              ? `KPOINTS: ${err.message}`
              : tRef.current('runtime.electronicParseKpointsFailed'),
          );
        }
      }

      const context: ElectronicStructureContext = {
        structure: stash.structure,
        kpoints: parsedKpoints,
      };
      const contextKey = `${stash.structureMeta?.path ?? 'none'}|${stash.kpointsMeta?.path ?? 'none'}`;

      // Parse DOSCAR (optional)
      let nextDos: DosData | null = null;
      if (stash.doscarText) {
        try {
          nextDos = parseDoscar(stash.doscarText, context);
          if (nextDos.partialTruncation) {
            warnings.push(
              tRef.current('runtime.electronicDoscarPartialTruncated', {
                parsed: nextDos.partialTruncation.parsedIonCount,
                expected: nextDos.partialTruncation.expectedIonCount,
              }),
            );
          } else if (nextDos.warnings && nextDos.warnings.length > 0) {
            for (const dosWarning of nextDos.warnings) {
              warnings.push(`DOSCAR: ${dosWarning}`);
            }
          }
        } catch (err) {
          warnings.push(
            err instanceof Error
              ? `DOSCAR: ${err.message}`
              : tRef.current('runtime.electronicParseDoscarFailed'),
          );
        }
      }

      // Parse EIGENVAL (optional)
      let nextBand: BandStructureData | null = null;
      if (stash.eigenvalText) {
        try {
          nextBand = parseEigenval(stash.eigenvalText, context);
        } catch (err) {
          warnings.push(
            err instanceof Error
              ? `EIGENVAL: ${err.message}`
              : tRef.current('runtime.electronicParseEigenvalFailed'),
          );
        }
      }

      // Parse PROCAR stream if available and not yet parsed for current context
      let nextProjected: ProjectedBandData | null = stash.procarProjected;
      let nextProcarBand: BandStructureData | null = stash.procarBandStructure;

      const needsProcarParse =
        (stash.procarFile !== null || stash.procarProjectSource !== null) &&
        (nextProjected === null || stash.procarContextKey !== contextKey);

      if (needsProcarParse) {
        let procarStream: AsyncIterable<Uint8Array> | null = null;
        let totalBytes: number | null = null;
        const procarName = stash.procarMeta?.name ?? 'PROCAR';

        if (stash.procarFile) {
          procarStream = createBrowserFileStream(stash.procarFile);
          totalBytes = stash.procarFile.size;
        } else if (stash.procarProjectSource) {
          const opened = await openProjectFileStream(
            stash.procarProjectSource.nodeId,
            stash.procarProjectSource.relativePath,
          );
          if (reqSeq !== requestSeqRef.current || signal.aborted) return false;
          if (opened.ok) {
            procarStream = opened.stream;
            totalBytes = opened.totalBytes;
            if (stash.procarMeta && opened.totalBytes > 0) {
              stash.procarMeta = {
                ...stash.procarMeta,
                size: opened.totalBytes,
                sizeKnown: true,
              };
            }
          } else if (opened.code === 'uncached-after-reload') {
            if (stash.procarMeta) {
              uncached.push({
                ...stash.procarMeta,
                status: 'uncached',
                note: opened.message,
              });
            }
          } else {
            warnings.push(`PROCAR: ${opened.message}`);
          }
        }

        if (procarStream) {
          setProgress({
            active: true,
            phase: 'procar',
            fileName: procarName,
            bytesRead: 0,
            totalBytes,
            percent: totalBytes && totalBytes > 0 ? 0 : null,
          });

          try {
            const parsedProcar = await parseProcarStream(procarStream, {
              ...context,
              totalBytes,
              signal,
              onProgress: (bytesRead, total) => {
                if (reqSeq !== requestSeqRef.current || signal.aborted) return;
                const percent =
                  total !== null && total > 0
                    ? Math.min(100, Math.round((bytesRead / total) * 100))
                    : null;
                setProgress({
                  active: true,
                  phase: 'procar',
                  fileName: procarName,
                  bytesRead,
                  totalBytes: total,
                  percent,
                });
              },
            });

            if (reqSeq !== requestSeqRef.current || signal.aborted) return false;

            nextProjected = parsedProcar.projected;
            nextProcarBand = parsedProcar.bandStructure;
            stash.procarProjected = nextProjected;
            stash.procarBandStructure = nextProcarBand;
            stash.procarContextKey = contextKey;
          } catch (err) {
            if (isAbortError(err) || signal.aborted) {
              return false;
            }
            warnings.push(
              err instanceof Error
                ? `PROCAR: ${err.message}`
                : tRef.current('runtime.electronicParseProcarFailed'),
            );
          }
        }
      }

      if (stash.procarMeta && nextProjected !== null) {
        loaded.push(stash.procarMeta);
      }

      // Fall back to PROCAR-reconstructed BandStructureData when EIGENVAL is absent
      if (nextBand === null && nextProcarBand !== null) {
        nextBand = nextProcarBand;
      }

      if (reqSeq !== requestSeqRef.current || signal.aborted) return false;

      if (nextBand === null && nextDos === null) {
        const promptReconnectNeeded =
          handlePermissionRef.current === 'prompt' && uncached.length > 0;
        clearLoadedPayloadForError();
        setLoadedFiles(loaded);
        setUncachedFiles(uncached);
        setWarningMessages(warnings);
        setNeedsHandleReconnect(promptReconnectNeeded);
        setProgress(IDLE_PROGRESS);
        setStatus('error');
        setErrorMessage(
          promptReconnectNeeded
            ? null
            : (warnings[0] ?? tRef.current('runtime.electronicNoReadableData')),
        );
        return false;
      }

      // Populate Fermi reference candidates for reactive resolution
      const doscarLabel = stash.doscarMeta?.path ?? 'DOSCAR';
      const outcarLabel = stash.outcarMeta?.path ?? 'OUTCAR';

      const siblingDoscar =
        nextDos && stash.doscarIsSibling
          ? { eFermi: nextDos.eFermi, label: doscarLabel }
          : null;
      const localDoscar =
        nextDos && !stash.doscarIsSibling
          ? { eFermi: nextDos.eFermi, label: doscarLabel }
          : null;
      const siblingOutcar =
        stash.outcarFermi !== null && stash.outcarIsSibling
          ? { eFermi: stash.outcarFermi, label: outcarLabel }
          : null;
      const localOutcar =
        stash.outcarFermi !== null && !stash.outcarIsSibling
          ? { eFermi: stash.outcarFermi, label: outcarLabel }
          : null;

      setRawFermiInputs({
        siblingDoscar,
        siblingOutcar,
        localDoscar,
        localOutcar,
      });

      const resolvedFormula = stash.structure
        ? formatChemicalFormula(stash.structure)
        : null;
      const promptPartialUncached =
        handlePermissionRef.current === 'prompt' && uncached.length > 0;

      setLoadedFromBinaryCache(false);
      setNeedsHandleReconnect(promptPartialUncached);
      setStructureFormula(resolvedFormula);
      setBandData(nextBand);
      setProjectedBand(nextProjected);
      setDosData(nextDos);
      setLoadedFiles(loaded);
      setUncachedFiles(uncached);
      setWarningMessages(warnings);
      setErrorMessage(null);
      setProgress(IDLE_PROGRESS);
      setStatus('ready');
      loadedGroupIdRef.current = groupTransition.nextGroupId;
      if (groupTransition.sessionMeta) {
        committedSessionSnapshotRef.current = {
          ...groupTransition.sessionMeta,
          loadedFromBinaryCache: false,
          needsHandleReconnect: promptPartialUncached,
          loadedFiles: loaded,
          uncachedFiles: uncached,
          warningMessages: warnings,
        };
      }
      const nextPlotSettings = resolvePlotSettingsForGroupSwitch(
        plotSettingsRef.current,
        groupTransition.isSameGroup,
      );
      plotSettingsRef.current = nextPlotSettings;
      setPlotSettings(nextPlotSettings);

      const speciesForChannels =
        nextProjected && nextProjected.speciesNames.length > 0
          ? nextProjected.speciesNames
          : nextDos && nextDos.hasPartial && nextDos.speciesNames.length > 0
            ? nextDos.speciesNames
            : [];
      syncChannelsForSpecies(speciesForChannels);

      // Universal Write-Through binary electronic cache across all project sources
      // (native directory handles, mounted ZIP handles, and dropped archives).
      // Skip writing when partial files were uncached or when any source file mutated
      // after this load started (DW-03 / A2-04).
      const guard = electronicCacheGuardRef.current;
      const cacheSourcePaths = groupTransition.cacheSourcePaths ?? [];
      const cacheWriteStartEpoch = groupTransition.cacheWriteStartEpoch ?? 0;
      const mutatedDuringRead =
        cacheSourcePaths.length > 0 &&
        guard !== undefined &&
        guard.hasPathMutatedSince(cacheSourcePaths, cacheWriteStartEpoch);

      if (binaryCacheWriteKey && !promptPartialUncached && !mutatedDuringRead) {
        const autoFermi = resolveReferenceFermi({
          siblingDoscar,
          siblingOutcar,
          localDoscar,
          localOutcar,
          preferredMode: 'auto',
        });
        void saveElectronicCacheEntry(
          binaryCacheWriteKey,
          {
            band: nextBand,
            projected: nextProjected,
            dos: nextDos,
            fermi: autoFermi,
            structureFormula: resolvedFormula,
          },
          {
            ...electronicCacheOptionsRef.current,
            ...(cacheSourcePaths.length > 0 ? { sourcePaths: cacheSourcePaths } : {}),
          },
        )
          .then((saveResult) => {
            if (saveResult.saved && cacheSourcePaths.length > 0) {
              guard?.markPathsRevalidated(cacheSourcePaths, cacheWriteStartEpoch);
            }
          })
          .catch(() => {});
      }

      return true;
    },
    [clearLoadedPayloadForError, openProjectFileStream, syncChannelsForSpecies],
  );

  const loadResolvedProjectBundle = useCallback(
    async (
      bundle: ResolvedElectronicBundle,
      matchedGroup: ElectronicGroup | null,
      bypassCache: boolean,
    ): Promise<boolean> => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const reqSeq = ++requestSeqRef.current;

      setStatus('loading');
      setSourceMode('project');
      setGroupId(bundle.groupId);
      setGroupName(bundle.groupName);
      setActiveGroup(matchedGroup);
      setActiveBundle(bundle);
      setLoadedFromBinaryCache(false);
      setNeedsHandleReconnect(false);
      setErrorMessage(null);
      setWarningMessages([]);
      setUncachedFiles([]);
      setProgress({
        active: true,
        phase: 'reading',
        fileName: bundle.groupName,
        bytesRead: 0,
        totalBytes: null,
        percent: null,
      });

      const usesStableHandleKey =
        isHandleMountedRef.current ||
        mountedHandleKindRef.current !== null ||
        handlePermissionRef.current === 'prompt';
      const cacheKey = computeBundleCacheKey(bundle, {
        projectId: projectIndexRef.current?.id ?? null,
        stablePathsOnly: usesStableHandleKey,
      });
      const cacheSourcePaths = collectBundleSourcePaths(bundle);
      const pendingSessionMeta = {
        sourceMode: 'project' as const,
        groupId: bundle.groupId,
        groupName: bundle.groupName,
        activeGroup: matchedGroup,
        activeBundle: bundle,
        activeProjectTarget: activeProjectTargetRef.current,
      };
      const guard = electronicCacheGuardRef.current;
      const cacheLookupEpoch = guard?.captureReadEpoch() ?? 0;
      const hasDirtyInvalidated =
        guard?.hasDirtyInvalidatedPath(cacheSourcePaths) ?? false;

      // Universal Cache-First binary lookup across all project modes (including native handles
      // and cold browser reopen while permission is still `'prompt'`).
      if (cacheKey && !bypassCache && !hasDirtyInvalidated) {
        const cached = await loadElectronicCacheEntry(
          cacheKey,
          electronicCacheOptionsRef.current,
        );
        if (reqSeq !== requestSeqRef.current || controller.signal.aborted) return false;

        const cacheMutatedDuringLookup =
          guard !== undefined &&
          (guard.hasDirtyInvalidatedPath(cacheSourcePaths) ||
            guard.hasPathMutatedSince(cacheSourcePaths, cacheLookupEpoch));

        if (
          !cacheMutatedDuringLookup &&
          cached.data &&
          (cached.data.band !== null || cached.data.dos !== null)
        ) {
          const cachedFermi = cached.data.fermi;
          const nextRawFermi = {
            siblingDoscar:
              cachedFermi?.source === 'sibling-doscar' && cachedFermi.eFermi !== null
                ? {
                    eFermi: cachedFermi.eFermi,
                    label: cachedFermi.sourceLabel ?? 'DOSCAR',
                  }
                : null,
            siblingOutcar:
              cachedFermi?.source === 'sibling-outcar' && cachedFermi.eFermi !== null
                ? {
                    eFermi: cachedFermi.eFermi,
                    label: cachedFermi.sourceLabel ?? 'OUTCAR',
                  }
                : null,
            localDoscar:
              cachedFermi?.source === 'local-doscar' && cachedFermi.eFermi !== null
                ? {
                    eFermi: cachedFermi.eFermi,
                    label: cachedFermi.sourceLabel ?? 'DOSCAR',
                  }
                : cached.data.dos &&
                    (!cachedFermi || cachedFermi.eFermi === null)
                  ? {
                      eFermi: cached.data.dos.eFermi,
                      label: bundle.doscar?.entry.relativePath ?? 'DOSCAR',
                    }
                  : null,
            localOutcar:
              cachedFermi?.source === 'local-outcar' && cachedFermi.eFermi !== null
                ? {
                    eFermi: cachedFermi.eFermi,
                    label: cachedFermi.sourceLabel ?? 'OUTCAR',
                  }
                : null,
          };

          let cachedFormula: string | null =
            cached.data.structureFormula !== undefined
              ? cached.data.structureFormula
              : null;
          const structSourceForCache = bundle.bandStructureFile ?? bundle.dosStructureFile;
          if (
            cached.data.structureFormula === undefined &&
            structSourceForCache &&
            handlePermissionRef.current !== 'prompt'
          ) {
            const structRes = await readNodeFileText(
              structSourceForCache.nodeId,
              structSourceForCache.entry.relativePath,
            );
            if (reqSeq !== requestSeqRef.current || controller.signal.aborted) return false;
            if (structRes.ok) {
              const parsedStruct = parseStructureTextSafe(
                structRes.text,
                structSourceForCache.entry.name,
              );
              if (parsedStruct) {
                cachedFormula = formatChemicalFormula(parsedStruct);
              }
            }
          }

          const cachedWarnings: string[] = [];
          if (cached.data.dos?.partialTruncation) {
            cachedWarnings.push(
              tRef.current('runtime.electronicDoscarPartialTruncated', {
                parsed: cached.data.dos.partialTruncation.parsedIonCount,
                expected: cached.data.dos.partialTruncation.expectedIonCount,
              }),
            );
          } else if (cached.data.dos?.warnings && cached.data.dos.warnings.length > 0) {
            for (const dosWarning of cached.data.dos.warnings) {
              cachedWarnings.push(`DOSCAR: ${dosWarning}`);
            }
          }
          const cachedLoadedFiles = buildLoadedFilesFromBundle(bundle);
          stashRef.current = createEmptyStash();
          setRawFermiInputs(nextRawFermi);
          setStructureFormula(cachedFormula);
          setBandData(cached.data.band);
          setProjectedBand(cached.data.projected);
          setDosData(cached.data.dos);
          setLoadedFiles(cachedLoadedFiles);
          setUncachedFiles([]);
          setWarningMessages(cachedWarnings);
          setErrorMessage(null);
          setNeedsHandleReconnect(false);
          setLoadedFromBinaryCache(true);
          const isSameGroup =
            loadedGroupIdRef.current !== null &&
            loadedGroupIdRef.current === bundle.groupId;
          loadedGroupIdRef.current = bundle.groupId;
          committedSessionSnapshotRef.current = {
            ...pendingSessionMeta,
            loadedFromBinaryCache: true,
            needsHandleReconnect: false,
            loadedFiles: cachedLoadedFiles,
            uncachedFiles: [],
            warningMessages: cachedWarnings,
          };
          setProgress(IDLE_PROGRESS);
          setStatus('ready');
          const nextPlotSettings = resolvePlotSettingsForGroupSwitch(
            plotSettingsRef.current,
            isSameGroup,
          );
          plotSettingsRef.current = nextPlotSettings;
          setPlotSettings(nextPlotSettings);

          const speciesForChannels =
            cached.data.projected && cached.data.projected.speciesNames.length > 0
              ? cached.data.projected.speciesNames
              : cached.data.dos &&
                  cached.data.dos.hasPartial &&
                  cached.data.dos.speciesNames.length > 0
                ? cached.data.dos.speciesNames
                : [];
          syncChannelsForSpecies(speciesForChannels);
          return true;
        }
      }

      const diskReadStartEpoch = electronicCacheGuardRef.current?.captureReadEpoch() ?? 0;
      const nextStash = createEmptyStash();
      const uncached: ElectronicLoadedFileItem[] = [];
      const warnings: string[] = [];

      const recordUncached = (
        role: ElectronicFileRoleKey,
        entry: {
          readonly name: string;
          readonly relativePath: string;
          readonly size: number;
          readonly sizeKnown?: boolean;
        },
        note: string,
      ) => {
        uncached.push({
          role,
          name: entry.name,
          path: entry.relativePath,
          size: entry.size,
          ...(entry.sizeKnown !== undefined ? { sizeKnown: entry.sizeKnown } : {}),
          status: 'uncached',
          note,
        });
      };

      const structSource = bundle.bandStructureFile ?? bundle.dosStructureFile;
      const outcarCandidate =
        bundle.fermiCandidates.find((c) => c.kind === 'outcar') ?? null;
      const totalReadSteps =
        (structSource ? 1 : 0) +
        (bundle.kpoints ? 1 : 0) +
        (bundle.doscar ? 1 : 0) +
        (bundle.eigenval ? 1 : 0) +
        (outcarCandidate ? 1 : 0) +
        (bundle.procar ? 1 : 0);
      let completedReadSteps = 0;

      const emitReadStageProgress = (fileName: string) => {
        if (reqSeq !== requestSeqRef.current || controller.signal.aborted) return;
        const percent =
          totalReadSteps > 0
            ? Math.min(99, Math.round((completedReadSteps / totalReadSteps) * 100))
            : null;
        setProgress({
          active: true,
          phase: 'reading',
          fileName,
          bytesRead: completedReadSteps,
          totalBytes: totalReadSteps > 0 ? totalReadSteps : null,
          percent,
        });
      };

      // 1. Structure (for reciprocal lattice + species ordering)
      if (structSource) {
        emitReadStageProgress(structSource.entry.name);
        const res = await readNodeFileText(
          structSource.nodeId,
          structSource.entry.relativePath,
        );
        if (reqSeq !== requestSeqRef.current || controller.signal.aborted) return false;
        completedReadSteps += 1;
        if (res.ok) {
          const parsedStruct = parseStructureTextSafe(res.text, structSource.entry.name);
          if (parsedStruct) {
            nextStash.structure = parsedStruct;
            nextStash.structureMeta = {
              role: 'structure',
              name: res.fileEntry.name,
              path: res.fileEntry.relativePath,
              size: res.fileEntry.size,
              ...(res.fileEntry.sizeKnown !== undefined
                ? { sizeKnown: res.fileEntry.sizeKnown }
                : {}),
              status: 'loaded',
            };
          } else {
            warnings.push(
              tRef.current('runtime.electronicParseStructureFailed', {
                name: structSource.entry.relativePath,
              }),
            );
          }
        } else if (res.code === 'uncached-after-reload') {
          recordUncached('structure', structSource.entry, res.message);
        }
      }

      // 2. KPOINTS (Line-mode)
      if (bundle.kpoints) {
        emitReadStageProgress(bundle.kpoints.entry.name);
        const res = await readNodeFileText(
          bundle.kpoints.nodeId,
          bundle.kpoints.entry.relativePath,
        );
        if (reqSeq !== requestSeqRef.current || controller.signal.aborted) return false;
        completedReadSteps += 1;
        if (res.ok) {
          nextStash.kpointsText = res.text;
          nextStash.kpointsMeta = {
            role: 'kpoints',
            name: res.fileEntry.name,
            path: res.fileEntry.relativePath,
            size: res.fileEntry.size,
            ...(res.fileEntry.sizeKnown !== undefined
              ? { sizeKnown: res.fileEntry.sizeKnown }
              : {}),
            status: 'loaded',
          };
        } else if (res.code === 'uncached-after-reload') {
          recordUncached('kpoints', bundle.kpoints.entry, res.message);
        }
      }

      // 3. DOSCAR
      if (bundle.doscar) {
        emitReadStageProgress(bundle.doscar.entry.name);
        const res = await readNodeFileText(
          bundle.doscar.nodeId,
          bundle.doscar.entry.relativePath,
        );
        if (reqSeq !== requestSeqRef.current || controller.signal.aborted) return false;
        completedReadSteps += 1;
        if (res.ok) {
          nextStash.doscarText = res.text;
          nextStash.doscarIsSibling = bundle.doscar.isSibling || !bundle.hasBand;
          nextStash.doscarMeta = {
            role: 'doscar',
            name: res.fileEntry.name,
            path: res.fileEntry.relativePath,
            size: res.fileEntry.size,
            ...(res.fileEntry.sizeKnown !== undefined
              ? { sizeKnown: res.fileEntry.sizeKnown }
              : {}),
            status: 'loaded',
          };
        } else if (res.code === 'uncached-after-reload') {
          recordUncached('doscar', bundle.doscar.entry, res.message);
        }
      }

      // 4. EIGENVAL
      if (bundle.eigenval) {
        emitReadStageProgress(bundle.eigenval.entry.name);
        const res = await readNodeFileText(
          bundle.eigenval.nodeId,
          bundle.eigenval.entry.relativePath,
        );
        if (reqSeq !== requestSeqRef.current || controller.signal.aborted) return false;
        completedReadSteps += 1;
        if (res.ok) {
          nextStash.eigenvalText = res.text;
          nextStash.eigenvalMeta = {
            role: 'eigenval',
            name: res.fileEntry.name,
            path: res.fileEntry.relativePath,
            size: res.fileEntry.size,
            ...(res.fileEntry.sizeKnown !== undefined
              ? { sizeKnown: res.fileEntry.sizeKnown }
              : {}),
            status: 'loaded',
          };
        } else if (res.code === 'uncached-after-reload') {
          recordUncached('eigenval', bundle.eigenval.entry, res.message);
        }
      }

      // 5. OUTCAR tail (256 KB) for Fermi reference
      if (outcarCandidate) {
        emitReadStageProgress(outcarCandidate.source.entry.name);
        const res = await readProjectFileTailText(
          outcarCandidate.source.nodeId,
          outcarCandidate.source.entry.relativePath,
          OUTCAR_TAIL_BYTES,
        );
        if (reqSeq !== requestSeqRef.current || controller.signal.aborted) return false;
        completedReadSteps += 1;
        if (res.ok) {
          const ef = extractFermiFromOutcarText(res.text);
          if (ef !== null) {
            nextStash.outcarFermi = ef;
            nextStash.outcarIsSibling = outcarCandidate.source.isSibling;
            nextStash.outcarMeta = {
              role: 'outcar',
              name: res.fileEntry.name,
              path: res.fileEntry.relativePath,
              size: res.fileEntry.size,
              ...(res.fileEntry.sizeKnown !== undefined
                ? { sizeKnown: res.fileEntry.sizeKnown }
                : {}),
              status: 'loaded',
            };
          }
        } else if (res.code === 'uncached-after-reload') {
          if (!nextStash.doscarText || !nextStash.doscarIsSibling) {
            recordUncached('outcar', outcarCandidate.source.entry, res.message);
          }
        }
      }

      // 6. PROCAR stream source reference
      if (bundle.procar) {
        nextStash.procarProjectSource = {
          nodeId: bundle.procar.nodeId,
          relativePath: bundle.procar.entry.relativePath,
        };
        nextStash.procarMeta = {
          role: 'procar',
          name: bundle.procar.entry.name,
          path: bundle.procar.entry.relativePath,
          size: bundle.procar.entry.size,
          ...(bundle.procar.entry.sizeKnown !== undefined
            ? { sizeKnown: bundle.procar.entry.sizeKnown }
            : {}),
          status: 'loaded',
        };
      }

      const isSameGroup =
        loadedGroupIdRef.current !== null &&
        loadedGroupIdRef.current === bundle.groupId;
      stashRef.current = nextStash;
      return await rebuildFromStash(
        reqSeq,
        controller.signal,
        uncached,
        warnings,
        cacheKey,
        {
          isSameGroup,
          nextGroupId: bundle.groupId,
          cacheSourcePaths,
          cacheWriteStartEpoch: diskReadStartEpoch,
          sessionMeta: pendingSessionMeta,
        },
      );
    },
    [
      readNodeFileText,
      readProjectFileTailText,
      rebuildFromStash,
      syncChannelsForSpecies,
    ],
  );

  const failPreLoadError = useCallback(
    (message: string) => {
      requestSeqRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      activeProjectTargetRef.current = null;
      clearLoadedPayloadForError();
      setSourceMode('none');
      setGroupId(null);
      setGroupName(null);
      setActiveGroup(null);
      setActiveBundle(null);
      setNeedsHandleReconnect(false);
      setLoadedFiles([]);
      setUncachedFiles([]);
      setWarningMessages([]);
      setProgress(IDLE_PROGRESS);
      setStatus('error');
      setErrorMessage(message);
    },
    [clearLoadedPayloadForError],
  );

  const loadElectronicFromGroup = useCallback(
    async (
      groupOrId: ElectronicGroup | string,
      loadOptions?: {
        readonly bypassCache?: boolean;
        readonly ignoreStoredOverride?: boolean;
      },
    ): Promise<boolean> => {
      const index = projectIndexRef.current;
      if (!index) {
        failPreLoadError(tRef.current('runtime.projectNoActive'));
        return false;
      }

      let targetGroup: ElectronicGroup | null = null;
      if (typeof groupOrId === 'string') {
        targetGroup =
          effectiveGroupsRef.current.find((g) => g.id === groupOrId) ?? null;
      } else {
        const override = loadOptions?.ignoreStoredOverride
          ? undefined
          : groupOverridesRef.current?.[groupOrId.id];
        targetGroup =
          override && !groupOrId.hasManualOverride
            ? applyManualGroupOverride(groupOrId, override, index)
            : groupOrId;
      }

      if (!targetGroup) {
        failPreLoadError(tRef.current('runtime.electronicGroupNotFound'));
        return false;
      }

      const bundle = resolveElectronicBundleForGroup(index, targetGroup);
      if (!bundle || (!bundle.hasBand && !bundle.hasDos)) {
        failPreLoadError(tRef.current('runtime.electronicGroupEmpty'));
        return false;
      }

      activeProjectTargetRef.current = { kind: 'group', groupId: targetGroup.id };
      return await loadResolvedProjectBundle(
        bundle,
        targetGroup,
        Boolean(loadOptions?.bypassCache),
      );
    },
    [failPreLoadError, loadResolvedProjectBundle],
  );

  const loadElectronicFromProjectNode = useCallback(
    async (nodeId: string): Promise<boolean> => {
      const index = projectIndexRef.current;
      if (!index) {
        failPreLoadError(tRef.current('runtime.projectNoActive'));
        return false;
      }

      // Prefer stage-semantic ElectronicGroup (with manual overrides) when matched
      const matchedGroup = findMatchingGroupForNodeId(
        effectiveGroupsRef.current,
        nodeId,
      );
      if (matchedGroup) {
        const groupBundle = resolveElectronicBundleForGroup(index, matchedGroup);
        if (groupBundle && (groupBundle.hasBand || groupBundle.hasDos)) {
          activeProjectTargetRef.current = { kind: 'group', groupId: matchedGroup.id };
          return await loadResolvedProjectBundle(groupBundle, matchedGroup, false);
        }
      }

      const bundle = resolveElectronicBundle(index, nodeId);
      if (!bundle || (!bundle.hasBand && !bundle.hasDos)) {
        failPreLoadError(tRef.current('runtime.electronicFolderEmpty'));
        return false;
      }

      activeProjectTargetRef.current = { kind: 'node', nodeId };
      return await loadResolvedProjectBundle(bundle, null, false);
    },
    [failPreLoadError, loadResolvedProjectBundle],
  );

  const reloadActiveElectronic = useCallback(async (): Promise<boolean> => {
    const index = projectIndexRef.current;
    const target = activeProjectTargetRef.current;
    if (!index || !target) return false;

    if (target.kind === 'group') {
      const refreshedGroup =
        effectiveGroupsRef.current.find((g) => g.id === target.groupId) ?? null;
      if (refreshedGroup) {
        return await loadElectronicFromGroup(refreshedGroup, { bypassCache: true });
      }
    }

    const fallbackNodeId =
      target.kind === 'node' ? target.nodeId : target.groupId;
    const bundle = resolveElectronicBundle(index, fallbackNodeId);
    if (!bundle || (!bundle.hasBand && !bundle.hasDos)) {
      return false;
    }
    return await loadResolvedProjectBundle(bundle, null, true);
  }, [loadElectronicFromGroup, loadResolvedProjectBundle]);

  const loadStandaloneElectronicFiles = useCallback(
    async (
      filesInput: FileList | readonly File[],
      opts?: { readonly replace?: boolean },
    ): Promise<boolean> => {
      const files = Array.from(filesInput);
      if (files.length === 0) return false;

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const reqSeq = ++requestSeqRef.current;

      const shouldReplace = Boolean(opts?.replace);
      const baseStash: ElectronicRawStash = shouldReplace
        ? createEmptyStash()
        : { ...stashRef.current };

      const nextStandaloneName =
        files.length === 1
          ? (files[0]?.name ?? tRef.current('runtime.electronicStandaloneGroupName'))
          : tRef.current('runtime.electronicStandaloneGroupName');
      const currentSourceMode = sourceModeRef.current;
      const nextSessionMeta =
        shouldReplace || currentSourceMode === 'none'
          ? {
              sourceMode: 'standalone' as const,
              groupId: null,
              groupName: nextStandaloneName,
              activeGroup: null,
              activeBundle: null,
              activeProjectTarget: null,
            }
          : {
              sourceMode: currentSourceMode,
              groupId: groupIdRef.current,
              groupName: groupNameRef.current,
              activeGroup: activeGroupRef.current,
              activeBundle: activeBundleRef.current,
              activeProjectTarget: activeProjectTargetRef.current,
            };

      if (shouldReplace) {
        activeProjectTargetRef.current = null;
        setActiveGroup(null);
        setActiveBundle(null);
        setGroupId(null);
        setLoadedFromBinaryCache(false);
      }

      setStatus('loading');
      if (shouldReplace || currentSourceMode === 'none') {
        setSourceMode('standalone');
        setGroupName(nextStandaloneName);
      }
      setErrorMessage(null);
      setProgress({
        active: true,
        phase: 'reading',
        fileName: files[0]?.name ?? null,
        bytesRead: 0,
        totalBytes: null,
        percent: null,
      });

      const warnings: string[] = [];
      let matchedCount = 0;

      for (const file of files) {
        if (reqSeq !== requestSeqRef.current || controller.signal.aborted) return false;

        const role = classifyStandaloneFileRole(file.name);
        if (!role) {
          warnings.push(tRef.current('runtime.electronicSkippedFile', { name: file.name }));
          continue;
        }
        matchedCount += 1;

        if (role === 'procar') {
          baseStash.procarFile = file;
          baseStash.procarProjectSource = null;
          baseStash.procarProjected = null;
          baseStash.procarBandStructure = null;
          baseStash.procarContextKey = null;
          baseStash.procarMeta = {
            role: 'procar',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
          continue;
        }

        if (role === 'outcar') {
          const tail = await readBrowserFileTailText(file, OUTCAR_TAIL_BYTES);
          if (reqSeq !== requestSeqRef.current || controller.signal.aborted) return false;
          const ef = extractFermiFromOutcarText(tail);
          if (ef !== null) {
            baseStash.outcarFermi = ef;
            baseStash.outcarIsSibling = false;
            baseStash.outcarMeta = {
              role: 'outcar',
              name: file.name,
              path: file.name,
              size: file.size,
              status: 'loaded',
            };
          } else {
            warnings.push(tRef.current('runtime.electronicNoFermiInOutcar', { name: file.name }));
          }
          continue;
        }

        const text = stripBom(await file.text());
        if (reqSeq !== requestSeqRef.current || controller.signal.aborted) return false;

        if (role === 'structure') {
          const parsedStruct = parseStructureTextSafe(text, file.name);
          if (parsedStruct) {
            baseStash.structure = parsedStruct;
            baseStash.structureMeta = {
              role: 'structure',
              name: file.name,
              path: file.name,
              size: file.size,
              status: 'loaded',
            };
          } else {
            warnings.push(
              tRef.current('runtime.electronicParseStructureFailed', { name: file.name }),
            );
          }
        } else if (role === 'kpoints') {
          baseStash.kpointsText = text;
          baseStash.kpointsMeta = {
            role: 'kpoints',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
        } else if (role === 'eigenval') {
          baseStash.eigenvalText = text;
          baseStash.eigenvalMeta = {
            role: 'eigenval',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
        } else if (role === 'doscar') {
          baseStash.doscarText = text;
          baseStash.doscarIsSibling = false;
          baseStash.doscarMeta = {
            role: 'doscar',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
        }
      }

      if (matchedCount === 0) {
        setProgress(IDLE_PROGRESS);
        const committed = committedSessionSnapshotRef.current;
        if ((bandDataRef.current || dosDataRef.current) && committed) {
          activeProjectTargetRef.current = committed.activeProjectTarget;
          setSourceMode(committed.sourceMode);
          setGroupId(committed.groupId);
          setGroupName(committed.groupName);
          setActiveGroup(committed.activeGroup);
          setActiveBundle(committed.activeBundle);
          setLoadedFromBinaryCache(committed.loadedFromBinaryCache);
          setNeedsHandleReconnect(committed.needsHandleReconnect);
          setLoadedFiles(committed.loadedFiles);
          setUncachedFiles(committed.uncachedFiles);
          setWarningMessages(committed.warningMessages);
          setStatus('ready');
        } else {
          setStatus('error');
        }
        setErrorMessage(warnings[0] ?? tRef.current('runtime.electronicNoRecognizedFiles'));
        return false;
      }

      stashRef.current = baseStash;

      // Filter out any previously uncached roles that were just supplemented by standalone drop
      const remainingUncached = uncachedFilesRef.current.filter((item) => {
        if (item.role === 'procar' && baseStash.procarFile) return false;
        if (item.role === 'outcar' && baseStash.outcarFermi !== null) return false;
        if (item.role === 'doscar' && baseStash.doscarText !== null) return false;
        if (item.role === 'eigenval' && baseStash.eigenvalText !== null) return false;
        if (item.role === 'kpoints' && baseStash.kpointsText !== null) return false;
        if (item.role === 'structure' && baseStash.structure !== null) return false;
        return true;
      });

      return await rebuildFromStash(
        reqSeq,
        controller.signal,
        shouldReplace ? [] : remainingUncached,
        warnings,
        null,
        {
          isSameGroup: !shouldReplace,
          nextGroupId: shouldReplace ? null : loadedGroupIdRef.current,
          sessionMeta: nextSessionMeta,
        },
      );
    },
    [rebuildFromStash],
  );

  const cancelElectronicLoad = useCallback(() => {
    requestSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setProgress(IDLE_PROGRESS);
    setErrorMessage(null);

    const committed = committedSessionSnapshotRef.current;
    if ((bandDataRef.current !== null || dosDataRef.current !== null) && committed) {
      activeProjectTargetRef.current = committed.activeProjectTarget;
      setSourceMode(committed.sourceMode);
      setGroupId(committed.groupId);
      setGroupName(committed.groupName);
      setActiveGroup(committed.activeGroup);
      setActiveBundle(committed.activeBundle);
      setLoadedFromBinaryCache(committed.loadedFromBinaryCache);
      setNeedsHandleReconnect(committed.needsHandleReconnect);
      setLoadedFiles(committed.loadedFiles);
      setUncachedFiles(committed.uncachedFiles);
      setWarningMessages(committed.warningMessages);
      setStatus('ready');
      return;
    }

    activeProjectTargetRef.current = null;
    setSourceMode('none');
    setGroupId(null);
    setGroupName(null);
    setActiveGroup(null);
    setActiveBundle(null);
    setLoadedFromBinaryCache(false);
    setNeedsHandleReconnect(false);
    setLoadedFiles([]);
    setUncachedFiles([]);
    setWarningMessages([]);
    setStatus('idle');
  }, []);

  const clearElectronicWorkspace = useCallback(() => {
    requestSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    stashRef.current = createEmptyStash();
    loadedGroupIdRef.current = null;
    activeProjectTargetRef.current = null;
    committedSessionSnapshotRef.current = null;
    setStatus('idle');
    setSourceMode('none');
    setGroupId(null);
    setGroupName(null);
    setStructureFormula(null);
    setActiveGroup(null);
    setActiveBundle(null);
    setLoadedFromBinaryCache(false);
    setNeedsHandleReconnect(false);
    setLoadedFiles([]);
    setUncachedFiles([]);
    setProgress(IDLE_PROGRESS);
    setErrorMessage(null);
    setWarningMessages([]);
    setBandData(null);
    setProjectedBand(null);
    setDosData(null);
    setFermiMode('auto');
    setManualEFermi(null);
    setRawFermiInputs({
      siblingDoscar: null,
      siblingOutcar: null,
      localDoscar: null,
      localOutcar: null,
    });
    setChannelsState([]);
    setColorOverrides(EMPTY_ELECTRONIC_COLOR_OVERRIDES);
    const nextPlotSettings: ElectronicPlotSettings = {
      ...plotSettingsRef.current,
      energyWindow: null,
      dosMax: DEFAULT_ELECTRONIC_PLOT_SETTINGS.dosMax,
      activeGapPairIndex: 0,
    };
    plotSettingsRef.current = nextPlotSettings;
    setPlotSettings(nextPlotSettings);
  }, []);

  const toggleProjectionChannel = useCallback((channelId: string) => {
    setChannelsState((prev) =>
      prev.map((ch) => (ch.id === channelId ? { ...ch, enabled: !ch.enabled } : ch)),
    );
  }, []);

  const addProjectionChannel = useCallback(
    (species: string, orbital: string, customColor: string | null = null) => {
      const cleanSpecies = species.trim();
      const cleanOrbital = orbital.trim() || 'tot';
      if (!cleanSpecies) return;
      const id = buildChannelId(cleanSpecies, cleanOrbital);
      if (customColor !== null) {
        setColorOverrides((prev) => applyElectronicChannelColorOverride(prev, id, customColor));
      }
      setChannelsState((prev) => {
        if (prev.some((ch) => ch.id === id)) {
          return prev.map((ch) =>
            ch.id === id
              ? {
                  ...ch,
                  enabled: true,
                  customColor: customColor !== null ? customColor : ch.customColor,
                }
              : ch,
          );
        }
        return [
          ...prev,
          {
            id,
            species: cleanSpecies,
            orbital: cleanOrbital,
            label: buildChannelLabel(cleanSpecies, cleanOrbital),
            enabled: true,
            customColor,
          },
        ];
      });
    },
    [],
  );

  const removeProjectionChannel = useCallback((channelId: string) => {
    setChannelsState((prev) => prev.filter((ch) => ch.id !== channelId));
  }, []);

  const setProjectionChannelColor = useCallback(
    (channelId: string, color: string | null) => {
      setColorOverrides((prev) => applyElectronicChannelColorOverride(prev, channelId, color));
      setChannelsState((prev) =>
        prev.map((ch) => (ch.id === channelId ? { ...ch, customColor: color } : ch)),
      );
    },
    [],
  );

  const resetProjectionChannelColors = useCallback(() => {
    setColorOverrides(EMPTY_ELECTRONIC_COLOR_OVERRIDES);
    setChannelsState((prev) =>
      prev.map((ch) => (ch.customColor === null ? ch : { ...ch, customColor: null })),
    );
  }, []);

  const applyProjectionPreset = useCallback((preset: 'by-element' | 'by-shell') => {
    const speciesList = availableSpeciesRef.current;
    const orbitalList = availableOrbitalsRef.current;
    if (speciesList.length === 0) return;
    if (preset === 'by-element') {
      setChannelsState(buildDefaultChannels(speciesList));
      return;
    }

    const shells: string[] = [];
    const hasS = orbitalList.some((o) => o.startsWith('s'));
    const hasP = orbitalList.some((o) => o.startsWith('p'));
    const hasD = orbitalList.some((o) => o.startsWith('d'));
    const hasF = orbitalList.some((o) => o.startsWith('f'));
    if (hasS) shells.push('s');
    if (hasP) shells.push('p');
    if (hasD) shells.push('d');
    if (hasF) shells.push('f');

    if (shells.length === 0) {
      setChannelsState(buildDefaultChannels(speciesList));
      return;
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
    setChannelsState(next);
  }, []);

  const updatePlotSettings = useCallback((patch: Partial<ElectronicPlotSettings>) => {
    const next: ElectronicPlotSettings = { ...plotSettingsRef.current, ...patch };
    plotSettingsRef.current = next;
    setPlotSettings(next);
    savePersistedElectronicPlotPrefs(next, resolvePrefsStorage());
  }, []);

  const cycleGapMarkerPair = useCallback(() => {
    const prev = plotSettingsRef.current;
    const currentBandData = bandDataRef.current;
    const currentDosData = dosDataRef.current;
    const currentBandGap = bandGapRef.current;
    const isSpinPol = currentBandData?.spinMode === 2 || currentDosData?.spinMode === 2;
    const activeGap =
      isSpinPol && prev.spinDisplay === 'up' && currentBandGap?.spinUp
        ? currentBandGap.spinUp
        : isSpinPol && prev.spinDisplay === 'down' && currentBandGap?.spinDown
          ? currentBandGap.spinDown
          : currentBandGap?.overall ?? null;
    const totalPairs = Math.max(1, activeGap?.degeneratePairs.length ?? 1);
    let next: ElectronicPlotSettings;
    if (!prev.showGapMarkers) {
      next = {
        ...prev,
        showGapMarkers: true,
        activeGapPairIndex: 0,
      };
    } else {
      const curr = ((prev.activeGapPairIndex % totalPairs) + totalPairs) % totalPairs;
      if (curr + 1 < totalPairs) {
        next = {
          ...prev,
          showGapMarkers: true,
          activeGapPairIndex: curr + 1,
        };
      } else {
        next = {
          ...prev,
          showGapMarkers: false,
          activeGapPairIndex: 0,
        };
      }
    }
    plotSettingsRef.current = next;
    setPlotSettings(next);
  }, []);

  const resetPlotSettings = useCallback(() => {
    clearPersistedElectronicPlotPrefs(resolvePrefsStorage());
    plotSettingsRef.current = DEFAULT_ELECTRONIC_PLOT_SETTINGS;
    setPlotSettings(DEFAULT_ELECTRONIC_PLOT_SETTINGS);
  }, []);

  const setPreviewContainerSize = useCallback(
    (next: { readonly width: number; readonly height: number } | null) => {
      setPreviewContainerSizeState((prev) => {
        if (next === null) return prev === null ? prev : null;
        const w = Math.round(next.width);
        const h = Math.round(next.height);
        if (w <= 0 || h <= 0) return prev;
        if (prev && Math.abs(prev.width - w) < 1 && Math.abs(prev.height - h) < 1) {
          return prev;
        }
        return { width: w, height: h };
      });
    },
    [],
  );

  return useMemo(
    () => ({
      status,
      sourceMode,
      groupId,
      groupName,
      structureFormula,
      activeGroup,
      activeBundle,
      activeSourcePaths,
      loadedFromBinaryCache,
      needsHandleReconnect,
      loadedFiles,
      uncachedFiles,
      progress,
      errorMessage,
      warningMessages,
      bandData,
      projectedBand,
      dosData,
      bandGap,
      fermiMode,
      setFermiMode,
      manualEFermi,
      setManualEFermi,
      resolvedFermi,
      availableSpecies,
      availableOrbitals,
      projectionChannels,
      loadElectronicFromProjectNode,
      loadElectronicFromGroup,
      reloadActiveElectronic,
      loadStandaloneElectronicFiles,
      cancelElectronicLoad,
      clearElectronicWorkspace,
      toggleProjectionChannel,
      addProjectionChannel,
      removeProjectionChannel,
      setProjectionChannelColor,
      resetProjectionChannelColors,
      applyProjectionPreset,
      plotSettings,
      updatePlotSettings,
      cycleGapMarkerPair,
      resetPlotSettings,
      previewContainerSize,
      setPreviewContainerSize,
    }),
    [
      status,
      sourceMode,
      groupId,
      groupName,
      structureFormula,
      activeGroup,
      activeBundle,
      activeSourcePaths,
      loadedFromBinaryCache,
      needsHandleReconnect,
      loadedFiles,
      uncachedFiles,
      progress,
      errorMessage,
      warningMessages,
      bandData,
      projectedBand,
      dosData,
      bandGap,
      fermiMode,
      manualEFermi,
      resolvedFermi,
      availableSpecies,
      availableOrbitals,
      projectionChannels,
      loadElectronicFromProjectNode,
      loadElectronicFromGroup,
      reloadActiveElectronic,
      loadStandaloneElectronicFiles,
      cancelElectronicLoad,
      clearElectronicWorkspace,
      toggleProjectionChannel,
      addProjectionChannel,
      removeProjectionChannel,
      setProjectionChannelColor,
      resetProjectionChannelColors,
      applyProjectionPreset,
      plotSettings,
      updatePlotSettings,
      cycleGapMarkerPair,
      resetPlotSettings,
      previewContainerSize,
      setPreviewContainerSize,
    ],
  );
}
