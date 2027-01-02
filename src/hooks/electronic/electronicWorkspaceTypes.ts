import type {
  BandEdgeAnalysisResult,
  BandGapResult,
  BandProjectionStyle,
  BandStructureData,
  DosData,
  DosOrientation,
  GammaHalfAxis,
  PlotAspectRatioPreset,
  PlotLayoutMode,
  PlotLegendPosition,
  ProjectedBandData,
  ResolvedFermiResult,
  SpinDisplayFilter,
  UnfoldedBandData,
  UnfoldingColorMode,
  UnfoldingDiagnostics,
  UnfoldingKPathVertex,
  UnfoldingKpointsMetadata,
} from '../../analysis/electronic';
import type { Mat3, StructureState } from '../../core';
import type { TranslateFn } from '../../i18n';
import type {
  ElectronicCacheOptions,
  ElectronicGroup,
  ElectronicGroupOverride,
  FileSystemDirectoryHandleLike,
  HandlePermissionState,
  PersistedHandleKind,
  ProjectIndex,
  ResolvedElectronicBundle,
} from '../../project';
import type {
  ElectronicCacheGuard,
  FileSystemEntryLike,
  MutableBox,
  OpenProjectBinarySourceResult,
  OpenProjectFileStreamResult,
  OpenProjectWorkerPayloadResult,
  ReadNodeFileTextResult,
  StateSetter,
} from '../project/projectWorkspaceTypes';
import type { TabGroup, TabGroupColorToken } from '../tabGroups';
import type { StorageLike } from '../useViewportSettings';
import type {
  ElectronicParserWorkerClient,
  ElectronicParserWorkerFactory,
} from './electronicParserWorkerClient';
import type {
  BandUnfoldingWorkerClient,
  UnfoldingWorkerFactory,
} from './unfoldingWorkerClient';

export const OUTCAR_TAIL_BYTES = 256 * 1024;
export const STANDALONE_FILE_CHUNK_BYTES = 256 * 1024;
export const ELECTRONIC_PLOT_PREFS_STORAGE_KEY = 'cellstudio-electronic-plot-prefs-v1';
export const ELECTRONIC_GAP_PAIR_MEMORY_STORAGE_KEY = 'cellstudio-electronic-gap-pair-memory-v1';
export const MAX_ELECTRONIC_GAP_PAIR_MEMORY_ENTRIES = 64;

/** Maximum number of pinned electronic structure tabs per project workspace. */
export const MAX_ELECTRONIC_TABS = 16;

/** Maximum number of full parsed electronic payloads kept warm in JS Heap LRU pool. */
export const MAX_ELECTRONIC_HOT_CACHE = 4;

/** Project scope key used for standalone electronic binary cache entries in IndexedDB. */
export const STANDALONE_ELECTRONIC_CACHE_PROJECT_ID = '__standalone__';

export type ElectronicWorkspaceStatus = 'idle' | 'loading' | 'ready' | 'error';
export type UnfoldingStatus = 'idle' | 'computing' | 'ready' | 'error';
export type ElectronicSourceMode = 'none' | 'project' | 'standalone';
export type ElectronicTabSourceMode = Exclude<ElectronicSourceMode, 'none'>;
export type ElectronicFermiMode = 'auto' | 'vbm' | 'manual';
export type ElectronicFileRoleKey =
  | 'eigenval'
  | 'procar'
  | 'kpoints'
  | 'doscar'
  | 'structure'
  | 'outcar'
  | 'wavecar';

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
  readonly phase: 'pairing' | 'reading' | 'procar' | 'doscar' | 'analyzing' | 'unfolding';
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

export type ProjectionPresetMode = 'by-element' | 'by-shell' | 'custom';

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
  /** When true, switching tabs/groups applies the in-memory locked projection color table to matching species/channels. */
  readonly lockProjectionColors: boolean;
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
  readonly showUnfolded: boolean;
  readonly unfoldMinWeight: number;
  readonly unfoldPointScale: number;
  readonly unfoldColorMode: UnfoldingColorMode;
  /** Session-only custom energy axis title override; blank falls back to automatic VBM/E_F title. */
  readonly energyAxisTitleOverride: string;
  /** Session-only relative legend position [0, 1] x [0, 1] inside legendBounds; null uses default top-right. */
  readonly legendPosition: PlotLegendPosition | null;
}

export const DEFAULT_ELECTRONIC_PLOT_SETTINGS: ElectronicPlotSettings = {
  layoutMode: 'auto',
  dosOrientation: 'horizontal',
  energyWindow: null,
  lockEnergyWindow: false,
  lockProjectionColors: false,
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
  showUnfolded: false,
  unfoldMinWeight: 0.03,
  unfoldPointScale: 1.0,
  unfoldColorMode: 'projected',
  energyAxisTitleOverride: '',
  legendPosition: null,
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
  readonly lockProjectionColors: boolean;
  readonly showUnfolded: boolean;
  readonly unfoldMinWeight: number;
  readonly unfoldPointScale: number;
  readonly unfoldColorMode: UnfoldingColorMode;
}

export interface UnfoldingKPathSpec {
  readonly vertices: readonly UnfoldingKPathVertex[];
  readonly pointsPerSegment: number;
  readonly energyWindowRel?: readonly [number, number] | null;
  readonly gammaHalfAxis?: 'auto' | GammaHalfAxis;
  readonly scfKpointOffset?: number;
}

export interface ElectronicTabUnfoldingConfig {
  readonly enabled: boolean;
  readonly matrix: Mat3;
  readonly kpathSpec: UnfoldingKPathSpec | null;
  readonly wavecarPath: string | null;
  readonly unfoldedCacheKey: string | null;
}

export interface RunBandUnfoldingInput {
  readonly matrix?: Mat3;
  readonly kpathSpec?: UnfoldingKPathSpec | null;
  readonly wavecarPath?: string | null;
  readonly wavecarNodeId?: string | null;
  readonly wavecarFile?: File | null;
  readonly energyWindowRel?: readonly [number, number] | null;
  readonly gammaHalfAxis?: 'auto' | GammaHalfAxis;
  readonly scfKpointOffset?: number;
  readonly forceRecompute?: boolean;
}

export interface ElectronicTabFermiOverride {
  readonly mode: ElectronicFermiMode;
  readonly manualEFermi: number | null;
}

export const DEFAULT_ELECTRONIC_TAB_FERMI_OVERRIDE: ElectronicTabFermiOverride = {
  mode: 'auto',
  manualEFermi: null,
};

export type ActiveProjectTarget =
  | { readonly kind: 'group'; readonly groupId: string }
  | { readonly kind: 'node'; readonly nodeId: string };

/**
 * Lightweight immutable metadata record for a pinned electronic structure tab.
 * Heavy parsed typed-array payloads live separately in the 4-entry RAM LRU hot cache pool
 * and IndexedDB `electronic_cache` to prevent OOM across up to 16 open tabs.
 */
export interface ElectronicTab {
  readonly id: string;
  readonly sourceMode: ElectronicTabSourceMode;
  readonly projectId: string | null;
  readonly groupId: string | null;
  /** Optional user-created UI tab group id (kept separate from VASP project ElectronicGroup id). */
  readonly tabGroupId?: string;
  readonly projectTarget: ActiveProjectTarget | null;
  /** Compact leaf label rendered inside WorkspaceTabBar. */
  readonly title: string;
  /** Full path / display label shown in tooltips and ElectronicCanvasTopBar. */
  readonly fullPath: string;
  readonly structureFormula: string | null;
  readonly sourcePaths: readonly string[];
  /** IndexedDB `electronic_cache` key for transparent cold-tab Cache-First rehydration. */
  readonly cacheKey: string | null;
  readonly groupOverride: ElectronicGroupOverride | null;
  readonly fermiOverride: ElectronicTabFermiOverride;
  readonly status: ElectronicWorkspaceStatus;
  readonly loadedFromBinaryCache: boolean;
  readonly needsHandleReconnect: boolean;
  readonly loadedFiles: readonly ElectronicLoadedFileItem[];
  readonly uncachedFiles: readonly ElectronicLoadedFileItem[];
  readonly warningMessages: readonly string[];
  readonly errorMessage: string | null;
  readonly activeGroup: ElectronicGroup | null;
  readonly activeBundle: ResolvedElectronicBundle | null;
  /** Lightweight immutable band-unfolding configuration (never stores heavy typed arrays). */
  readonly unfoldingConfig: ElectronicTabUnfoldingConfig | null;
  /** Per-tab memorized degenerate band-gap candidate pair index (defaults to 0). */
  readonly activeGapPairIndex?: number;
}

export interface ElectronicTabsState {
  readonly tabs: readonly ElectronicTab[];
  readonly tabGroups: readonly TabGroup[];
  readonly activeTabId: string | null;
}

export interface ElectronicTabDisplayItem {
  readonly id: string;
  readonly title: string;
  readonly fullPath: string;
  readonly structureFormula: string | null;
  readonly sourceMode: ElectronicTabSourceMode;
  readonly status: ElectronicWorkspaceStatus;
  readonly isActive: boolean;
  readonly projectId: string | null;
  readonly groupId: string | null;
  readonly tabGroupId?: string;
}

export interface RawFermiCandidate {
  readonly eFermi: number;
  readonly label: string;
}

export interface RawFermiInputs {
  readonly siblingDoscar: RawFermiCandidate | null;
  readonly siblingOutcar: RawFermiCandidate | null;
  readonly localDoscar: RawFermiCandidate | null;
  readonly localOutcar: RawFermiCandidate | null;
}

export const EMPTY_RAW_FERMI_INPUTS: RawFermiInputs = {
  siblingDoscar: null,
  siblingOutcar: null,
  localDoscar: null,
  localOutcar: null,
};

export interface ElectronicRawStash {
  eigenvalText: string | null;
  eigenvalMeta: ElectronicLoadedFileItem | null;
  kpointsText: string | null;
  kpointsMeta: ElectronicLoadedFileItem | null;
  doscarFile: File | null;
  doscarProjectSource: { readonly nodeId: string; readonly relativePath: string } | null;
  doscarIsSibling: boolean;
  doscarMeta: ElectronicLoadedFileItem | null;
  doscarData: DosData | null;
  /** Tracks whether DOSCAR must be re-parsed (e.g. structure or SOC hint changed). */
  doscarContextKey: string | null;
  outcarFermi: number | null;
  outcarIsSibling: boolean;
  outcarIsNonCollinear: boolean | null;
  outcarMeta: ElectronicLoadedFileItem | null;
  /** Deferred OUTCAR missing E-fermi warning target (emitted only when DOSCAR also unavailable). */
  outcarNoFermiWarningName?: string | null;
  /** Deferred uncached OUTCAR record (emitted when no sibling DOSCAR provides E-fermi). */
  pendingUncachedOutcar?: ElectronicLoadedFileItem | null;
  structure: StructureState | null;
  structureMeta: ElectronicLoadedFileItem | null;
  procarFile: File | null;
  procarProjectSource: { readonly nodeId: string; readonly relativePath: string } | null;
  procarMeta: ElectronicLoadedFileItem | null;
  procarProjected: ProjectedBandData | null;
  procarBandStructure: BandStructureData | null;
  /** Tracks whether PROCAR must be re-parsed (e.g. structure or KPOINTS changed). */
  procarContextKey: string | null;
  /** Lightweight parsed `# CellStudio-Unfold v1` KPOINTS metadata (never raw text). */
  unfoldingKpointsMeta: UnfoldingKpointsMetadata | null;
  /** Standalone RAM-only WAVECAR File reference (never persisted to IndexedDB). */
  wavecarFile: File | null;
  wavecarMeta: ElectronicLoadedFileItem | null;
}

export interface ElectronicHotCacheEntry {
  readonly tabId: string;
  readonly projectId: string | null;
  readonly groupId: string | null;
  readonly cacheKey: string | null;
  readonly sourcePaths: readonly string[];
  readonly bandData: BandStructureData | null;
  readonly projectedBand: ProjectedBandData | null;
  readonly dosData: DosData | null;
  readonly unfoldedBand: UnfoldedBandData | null;
  readonly unfoldingDiagnostics?: UnfoldingDiagnostics | null;
  readonly rawFermiInputs: RawFermiInputs;
  readonly structureFormula: string | null;
  readonly stash: ElectronicRawStash;
  readonly channelsState: readonly ElectronicProjectionChannel[];
  readonly colorOverrides: ElectronicColorOverrides;
}

export interface ElectronicHotCachePool {
  readonly maxSize: number;
  readonly size: () => number;
  readonly has: (tabId: string) => boolean;
  readonly keys: () => readonly string[];
  readonly get: (tabId: string) => ElectronicHotCacheEntry | null;
  readonly peek: (tabId: string) => ElectronicHotCacheEntry | null;
  readonly set: (
    tabId: string,
    entry: ElectronicHotCacheEntry,
  ) => readonly ElectronicHotCacheEntry[];
  readonly delete: (tabId: string) => boolean;
  readonly invalidateByPaths: (
    projectId: string | null,
    changedPaths: readonly string[],
  ) => readonly string[];
  readonly evictByProject: (projectId: string) => readonly string[];
  readonly clear: () => void;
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
  /** Zero-copy Worker payload opener (`blob`, `deflate-blob`, or `bytes`) for PROCAR / DOSCAR. */
  readonly openProjectWorkerPayload?: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectWorkerPayloadResult>;
  /** Optional random-access binary slice opener for project WAVECAR band unfolding. */
  readonly openProjectBinarySource?: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectBinarySourceResult>;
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
  /** When `true` (e.g. ephemeral built-in demo), bypasses IndexedDB `electronic_cache` reads and writes while keeping RAM hot cache. */
  readonly disablePersistentElectronicCache?: boolean;
  /** Optional storage override for persisted plot style preferences (primarily for testing). */
  readonly plotPrefsStorage?: StorageLike | null;
  /** Optional Web Worker factory override for DOSCAR/PROCAR parsing (primarily for deterministic tests). */
  readonly parserWorkerFactory?: ElectronicParserWorkerFactory;
  /** Optional flag forcing main-thread streaming fallback for DOSCAR/PROCAR (primarily for tests). */
  readonly forceParserFallback?: boolean;
  /** Optional Web Worker factory override for band unfolding (primarily for deterministic tests). */
  readonly unfoldingWorkerFactory?: UnfoldingWorkerFactory;
  /** Optional flag forcing main-thread async unfolding fallback (primarily for tests). */
  readonly forceUnfoldingFallback?: boolean;
  /** Optional non-blocking notice handler (e.g. 12 electronic tab limit). */
  readonly onInfoNotice?: (message: string) => void;
}

export interface LoadStandaloneElectronicOptions {
  readonly replace?: boolean;
  /** When true (Q1 tab bar '+' button), always opens a new standalone electronic tab. */
  readonly forceNewTab?: boolean;
}

export type ElectronicFolderInput =
  | {
      readonly kind: 'directory-handles';
      readonly handles: readonly FileSystemDirectoryHandleLike[];
    }
  | {
      readonly kind: 'file-list';
      readonly files: FileList | readonly File[];
    }
  | {
      readonly kind: 'entries';
      readonly entries: readonly FileSystemEntryLike[];
    };

/**
 * Lightweight in-memory lazy file accessor retained per folder-batch electronic tab.
 * Stored exclusively in `pendingFolderSourcesRef` (never persisted to IndexedDB) and
 * released immediately when the corresponding tab is closed or cleared.
 */
export interface ElectronicFolderTabSource {
  readonly group: ElectronicGroup;
  readonly bundle: ResolvedElectronicBundle;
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
  readonly openProjectWorkerPayload?: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectWorkerPayloadResult>;
  readonly openWavecarBinarySource: (
    wavecarRelativePath?: string | null,
  ) => Promise<OpenProjectBinarySourceResult>;
}

export interface RestoreElectronicTabsOptions {
  /** When true (e.g. target project session was on 'electronic' view), rehydrates cold active tab. */
  readonly autoHydrateActive?: boolean;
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
  readonly unfoldedBand: UnfoldedBandData | null;
  readonly unfoldingStatus: UnfoldingStatus;
  readonly unfoldingError: string | null;
  readonly unfoldingConfig: ElectronicTabUnfoldingConfig | null;
  readonly unfoldingDiagnostics: UnfoldingDiagnostics | null;
  readonly bandGap: BandGapResult | null;
  readonly bandEdgeAnalysis?: BandEdgeAnalysisResult | null;
  readonly fermiMode: ElectronicFermiMode;
  readonly setFermiMode: (mode: ElectronicFermiMode) => void;
  readonly manualEFermi: number | null;
  readonly setManualEFermi: (value: number | null) => void;
  readonly resolvedFermi: ResolvedFermiResult;
  readonly availableSpecies: readonly string[];
  readonly availableOrbitals: readonly string[];
  readonly projectionChannels: readonly ResolvedElectronicProjectionChannel[];
  readonly activeProjectionPresetMode: ProjectionPresetMode;
  /** Pinned electronic tabs for WorkspaceTabBar (max 16). */
  readonly electronicTabs: readonly ElectronicTabDisplayItem[];
  readonly electronicTabGroups: readonly TabGroup[];
  readonly activeElectronicTabId: string | null;
  readonly canAddElectronicTab: boolean;
  readonly switchElectronicTab: (tabId: string) => Promise<boolean>;
  readonly closeElectronicTab: (tabId: string) => void;
  readonly reorderElectronicTabs: (
    draggedTabId: string,
    targetIndex: number,
    targetGroupId?: string,
  ) => void;
  readonly createElectronicTabGroup: (
    tabId: string,
    title: string,
    colorToken?: TabGroupColorToken,
  ) => TabGroup | null;
  readonly addElectronicTabToGroup: (tabId: string, groupId: string) => void;
  readonly removeElectronicTabFromGroup: (tabId: string) => void;
  readonly toggleElectronicTabGroupCollapsed: (groupId: string) => void;
  readonly renameElectronicTabGroup: (groupId: string, nextTitle: string) => void;
  readonly recolorElectronicTabGroup: (
    groupId: string,
    colorToken: TabGroupColorToken,
  ) => void;
  readonly ungroupElectronicTabGroup: (groupId: string) => void;
  readonly ensureActiveTabHydrated: () => Promise<boolean>;
  readonly captureTabsState: () => ElectronicTabsState;
  readonly restoreTabsState: (
    nextState: ElectronicTabsState,
    options?: RestoreElectronicTabsOptions,
  ) => void;
  readonly invalidateHotCacheByPaths: (
    projectId: string | null,
    changedPaths: readonly string[],
  ) => readonly string[];
  readonly evictHotCacheForProject: (projectId: string) => readonly string[];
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
    options?: LoadStandaloneElectronicOptions,
  ) => Promise<boolean>;
  readonly loadElectronicFolder: (input: ElectronicFolderInput) => Promise<boolean>;
  readonly runBandUnfolding: (input?: RunBandUnfoldingInput) => Promise<boolean>;
  readonly cancelBandUnfolding: () => void;
  readonly clearBandUnfolding: () => void;
  readonly attachStandaloneWavecar: (file: File) => void;
  readonly setUnfoldingConfig: (config: ElectronicTabUnfoldingConfig | null) => void;
  readonly setUnfoldingGammaHalfAxis: (axis: 'auto' | GammaHalfAxis) => void;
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
  readonly setLockProjectionColors: (
    locked: boolean,
    snapshotColors?: ElectronicColorOverrides,
  ) => void;
  readonly plotSettings: ElectronicPlotSettings;
  readonly updatePlotSettings: (patch: Partial<ElectronicPlotSettings>) => void;
  readonly cycleGapMarkerPair: () => void;
  readonly resetPlotSettings: () => void;
  readonly previewContainerSize: { readonly width: number; readonly height: number } | null;
  readonly setPreviewContainerSize: (
    size: { readonly width: number; readonly height: number } | null,
  ) => void;
}

export const IDLE_PROGRESS: ElectronicParseProgress = {
  active: false,
  phase: 'pairing',
  fileName: null,
  bytesRead: 0,
  totalBytes: null,
  percent: null,
};

export const EMPTY_FERMI: ResolvedFermiResult = {
  eFermi: null,
  source: null,
  sourceLabel: null,
  nonScfWarning: false,
};

export interface ElectronicSessionMeta {
  readonly tabId: string | null;
  readonly projectId: string | null;
  readonly sourceMode: ElectronicSourceMode;
  readonly groupId: string | null;
  readonly groupName: string | null;
  readonly activeGroup: ElectronicGroup | null;
  readonly activeBundle: ResolvedElectronicBundle | null;
  readonly activeProjectTarget: ActiveProjectTarget | null;
  readonly cacheKey?: string | null;
  readonly sourcePaths?: readonly string[];
  readonly groupOverride?: ElectronicGroupOverride | null;
}

export interface CommittedSessionSnapshot extends ElectronicSessionMeta {
  readonly loadedFromBinaryCache: boolean;
  readonly needsHandleReconnect: boolean;
  readonly loadedFiles: readonly ElectronicLoadedFileItem[];
  readonly uncachedFiles: readonly ElectronicLoadedFileItem[];
  readonly warningMessages: readonly string[];
}

export interface ElectronicGroupTransition {
  readonly isSameGroup: boolean;
  readonly nextGroupId: string | null;
  readonly targetTabId?: string | null;
  readonly cacheSourcePaths?: readonly string[];
  readonly cacheWriteStartEpoch?: number;
  readonly cacheProjectId?: string | null;
  readonly sessionMeta?: ElectronicSessionMeta;
  readonly openFileStreamOverride?: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectFileStreamResult>;
  readonly openWorkerPayloadOverride?: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectWorkerPayloadResult>;
}

export interface PreviewContainerSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Strictly ref-only container passed into pure TS electronic controllers.
 * Never holds raw props, options, i18n functions, or state snapshots directly,
 * eliminating stale-closure risks inside `useMemo(..., [])` factories.
 */
export interface ElectronicWorkspaceRefs {
  readonly tRef: MutableBox<TranslateFn>;
  readonly onInfoNoticeRef: MutableBox<((message: string) => void) | undefined>;
  readonly plotPrefsStorageRef: MutableBox<StorageLike | null | undefined>;
  readonly projectIndexRef: MutableBox<ProjectIndex | null>;
  readonly readNodeFileTextRef: MutableBox<UseElectronicWorkspaceOptions['readNodeFileText']>;
  readonly readProjectFileTailTextRef: MutableBox<
    UseElectronicWorkspaceOptions['readProjectFileTailText']
  >;
  readonly openProjectFileStreamRef: MutableBox<
    UseElectronicWorkspaceOptions['openProjectFileStream']
  >;
  readonly openProjectWorkerPayloadRef?: MutableBox<
    UseElectronicWorkspaceOptions['openProjectWorkerPayload']
  >;
  readonly openProjectBinarySourceRef: MutableBox<
    UseElectronicWorkspaceOptions['openProjectBinarySource']
  >;
  readonly parserWorkerFactoryRef?: MutableBox<ElectronicParserWorkerFactory | undefined>;
  readonly forceParserFallbackRef?: MutableBox<boolean>;
  readonly parserWorkerClientRef?: MutableBox<ElectronicParserWorkerClient | null>;
  readonly unfoldingWorkerFactoryRef: MutableBox<UnfoldingWorkerFactory | undefined>;
  readonly forceUnfoldingFallbackRef: MutableBox<boolean>;
  readonly isHandleMountedRef: MutableBox<boolean>;
  readonly mountedHandleKindRef: MutableBox<PersistedHandleKind | null>;
  readonly handlePermissionRef: MutableBox<HandlePermissionState>;
  readonly electronicCacheOptionsRef: MutableBox<ElectronicCacheOptions | undefined>;
  readonly electronicCacheGuardRef: MutableBox<ElectronicCacheGuard | undefined>;
  readonly disablePersistentElectronicCacheRef?: MutableBox<boolean>;
  readonly groupOverridesRef: MutableBox<
    Readonly<Record<string, ElectronicGroupOverride>> | undefined
  >;
  readonly effectiveGroupsRef: MutableBox<readonly ElectronicGroup[]>;
  readonly plotSettingsRef: MutableBox<ElectronicPlotSettings>;
  readonly tabsStateRef: MutableBox<ElectronicTabsState>;
  readonly hotCacheRef: MutableBox<ElectronicHotCachePool>;
  readonly pendingFolderSourcesRef: MutableBox<Map<string, ElectronicFolderTabSource>>;
  readonly activeLoadedTabIdRef: MutableBox<string | null>;
  readonly previousCommittedTabIdRef: MutableBox<string | null>;
  readonly stashRef: MutableBox<ElectronicRawStash>;
  readonly loadedGroupIdRef: MutableBox<string | null>;
  readonly activeProjectTargetRef: MutableBox<ActiveProjectTarget | null>;
  readonly committedSessionSnapshotRef: MutableBox<CommittedSessionSnapshot | null>;
  readonly abortControllerRef: MutableBox<AbortController | null>;
  readonly requestSeqRef: MutableBox<number>;
  readonly unfoldingAbortControllerRef: MutableBox<AbortController | null>;
  readonly unfoldingSeqRef: MutableBox<number>;
  readonly unfoldingWorkerClientRef: MutableBox<BandUnfoldingWorkerClient | null>;
  readonly committedUnfoldingSnapshotRef: MutableBox<CommittedUnfoldingSnapshot | null>;
  readonly statusRef: MutableBox<ElectronicWorkspaceStatus>;
  readonly sourceModeRef: MutableBox<ElectronicSourceMode>;
  readonly groupIdRef: MutableBox<string | null>;
  readonly groupNameRef: MutableBox<string | null>;
  readonly activeGroupRef: MutableBox<ElectronicGroup | null>;
  readonly activeBundleRef: MutableBox<ResolvedElectronicBundle | null>;
  readonly bandDataRef: MutableBox<BandStructureData | null>;
  readonly projectedBandRef: MutableBox<ProjectedBandData | null>;
  readonly dosDataRef: MutableBox<DosData | null>;
  readonly unfoldedBandRef: MutableBox<UnfoldedBandData | null>;
  readonly unfoldingStatusRef: MutableBox<UnfoldingStatus>;
  readonly unfoldingErrorRef: MutableBox<string | null>;
  readonly unfoldingConfigRef: MutableBox<ElectronicTabUnfoldingConfig | null>;
  readonly unfoldingDiagnosticsRef: MutableBox<UnfoldingDiagnostics | null>;
  readonly rawFermiInputsRef: MutableBox<RawFermiInputs>;
  readonly structureFormulaRef: MutableBox<string | null>;
  readonly channelsStateRef: MutableBox<readonly ElectronicProjectionChannel[]>;
  readonly colorOverridesRef: MutableBox<ElectronicColorOverrides>;
  readonly resolveEffectiveElementColorRef: MutableBox<(symbol: string) => string>;
  readonly lockedColorOverridesRef: MutableBox<ElectronicColorOverrides>;
  readonly lockSnapshotPendingRef: MutableBox<boolean>;
  readonly bandGapRef: MutableBox<BandGapResult | null>;
  readonly loadedFilesRef: MutableBox<readonly ElectronicLoadedFileItem[]>;
  readonly uncachedFilesRef: MutableBox<readonly ElectronicLoadedFileItem[]>;
  readonly availableSpeciesRef: MutableBox<readonly string[]>;
  readonly availableOrbitalsRef: MutableBox<readonly string[]>;
}

/** Strictly useState setter container (all setters have permanent identity in React). */
export interface ElectronicWorkspaceSetters {
  readonly setTabsState: StateSetter<ElectronicTabsState>;
  readonly setStatus: StateSetter<ElectronicWorkspaceStatus>;
  readonly setSourceMode: StateSetter<ElectronicSourceMode>;
  readonly setGroupId: StateSetter<string | null>;
  readonly setGroupName: StateSetter<string | null>;
  readonly setStructureFormula: StateSetter<string | null>;
  readonly setActiveGroup: StateSetter<ElectronicGroup | null>;
  readonly setActiveBundle: StateSetter<ResolvedElectronicBundle | null>;
  readonly setLoadedFromBinaryCache: StateSetter<boolean>;
  readonly setNeedsHandleReconnect: StateSetter<boolean>;
  readonly setLoadedFiles: StateSetter<readonly ElectronicLoadedFileItem[]>;
  readonly setUncachedFiles: StateSetter<readonly ElectronicLoadedFileItem[]>;
  readonly setProgress: StateSetter<ElectronicParseProgress>;
  readonly setErrorMessage: StateSetter<string | null>;
  readonly setWarningMessages: StateSetter<readonly string[]>;
  readonly setBandData: StateSetter<BandStructureData | null>;
  readonly setProjectedBand: StateSetter<ProjectedBandData | null>;
  readonly setDosData: StateSetter<DosData | null>;
  readonly setUnfoldedBand: StateSetter<UnfoldedBandData | null>;
  readonly setUnfoldingStatus: StateSetter<UnfoldingStatus>;
  readonly setUnfoldingError: StateSetter<string | null>;
  readonly setUnfoldingConfig: StateSetter<ElectronicTabUnfoldingConfig | null>;
  readonly setUnfoldingDiagnostics: StateSetter<UnfoldingDiagnostics | null>;
  readonly setFermiMode: StateSetter<ElectronicFermiMode>;
  readonly setManualEFermi: StateSetter<number | null>;
  readonly setRawFermiInputs: StateSetter<RawFermiInputs>;
  readonly setChannelsState: StateSetter<readonly ElectronicProjectionChannel[]>;
  readonly setColorOverrides: StateSetter<ElectronicColorOverrides>;
  readonly setPlotSettings: StateSetter<ElectronicPlotSettings>;
  readonly setPreviewContainerSizeState: StateSetter<PreviewContainerSize | null>;
}

export interface ElectronicWorkspaceRuntimeContext {
  readonly refs: ElectronicWorkspaceRefs;
  readonly setters: ElectronicWorkspaceSetters;
}

export interface ElectronicGroupLoaderController {
  readonly syncActiveHotEntryMetadata: () => void;
  readonly hydrateHotCacheEntry: (tab: ElectronicTab, entry: ElectronicHotCacheEntry) => void;
  readonly hydrateTabById: (
    tabId: string,
    options?: { readonly bypassCache?: boolean },
  ) => Promise<boolean>;
  readonly hydratePendingFolderTab: (
    tabId: string,
    folderSource: ElectronicFolderTabSource,
    options?: { readonly bypassCache?: boolean },
  ) => Promise<boolean>;
  readonly restoreCommittedSessionSnapshot: () => boolean;
  readonly rebuildFromStash: (
    reqSeq: number,
    signal: AbortSignal,
    extraUncached: readonly ElectronicLoadedFileItem[],
    extraWarnings: readonly string[],
    binaryCacheWriteKey?: string | null,
    groupTransition?: ElectronicGroupTransition,
  ) => Promise<boolean>;
  readonly loadElectronicFromGroup: UseElectronicWorkspaceReturn['loadElectronicFromGroup'];
  readonly loadElectronicFromProjectNode: UseElectronicWorkspaceReturn['loadElectronicFromProjectNode'];
  readonly reloadActiveElectronic: UseElectronicWorkspaceReturn['reloadActiveElectronic'];
  readonly cancelElectronicLoad: UseElectronicWorkspaceReturn['cancelElectronicLoad'];
}

export interface ElectronicSessionActionsController {
  readonly setFermiMode: UseElectronicWorkspaceReturn['setFermiMode'];
  readonly setManualEFermi: UseElectronicWorkspaceReturn['setManualEFermi'];
  readonly switchElectronicTab: UseElectronicWorkspaceReturn['switchElectronicTab'];
  readonly closeElectronicTab: UseElectronicWorkspaceReturn['closeElectronicTab'];
  readonly reorderElectronicTabs: UseElectronicWorkspaceReturn['reorderElectronicTabs'];
  readonly createElectronicTabGroup: UseElectronicWorkspaceReturn['createElectronicTabGroup'];
  readonly addElectronicTabToGroup: UseElectronicWorkspaceReturn['addElectronicTabToGroup'];
  readonly removeElectronicTabFromGroup: UseElectronicWorkspaceReturn['removeElectronicTabFromGroup'];
  readonly toggleElectronicTabGroupCollapsed: UseElectronicWorkspaceReturn['toggleElectronicTabGroupCollapsed'];
  readonly renameElectronicTabGroup: UseElectronicWorkspaceReturn['renameElectronicTabGroup'];
  readonly recolorElectronicTabGroup: UseElectronicWorkspaceReturn['recolorElectronicTabGroup'];
  readonly ungroupElectronicTabGroup: UseElectronicWorkspaceReturn['ungroupElectronicTabGroup'];
  readonly ensureActiveTabHydrated: UseElectronicWorkspaceReturn['ensureActiveTabHydrated'];
  readonly captureTabsState: UseElectronicWorkspaceReturn['captureTabsState'];
  readonly restoreTabsState: UseElectronicWorkspaceReturn['restoreTabsState'];
  readonly invalidateHotCacheByPaths: UseElectronicWorkspaceReturn['invalidateHotCacheByPaths'];
  readonly evictHotCacheForProject: UseElectronicWorkspaceReturn['evictHotCacheForProject'];
  readonly loadStandaloneElectronicFiles: UseElectronicWorkspaceReturn['loadStandaloneElectronicFiles'];
  readonly loadElectronicFolder: UseElectronicWorkspaceReturn['loadElectronicFolder'];
  readonly clearElectronicWorkspace: UseElectronicWorkspaceReturn['clearElectronicWorkspace'];
  readonly toggleProjectionChannel: UseElectronicWorkspaceReturn['toggleProjectionChannel'];
  readonly addProjectionChannel: UseElectronicWorkspaceReturn['addProjectionChannel'];
  readonly removeProjectionChannel: UseElectronicWorkspaceReturn['removeProjectionChannel'];
  readonly setProjectionChannelColor: UseElectronicWorkspaceReturn['setProjectionChannelColor'];
  readonly resetProjectionChannelColors: UseElectronicWorkspaceReturn['resetProjectionChannelColors'];
  readonly applyProjectionPreset: UseElectronicWorkspaceReturn['applyProjectionPreset'];
  readonly setLockProjectionColors: UseElectronicWorkspaceReturn['setLockProjectionColors'];
  readonly updatePlotSettings: UseElectronicWorkspaceReturn['updatePlotSettings'];
  readonly cycleGapMarkerPair: UseElectronicWorkspaceReturn['cycleGapMarkerPair'];
  readonly resetPlotSettings: UseElectronicWorkspaceReturn['resetPlotSettings'];
  readonly setPreviewContainerSize: UseElectronicWorkspaceReturn['setPreviewContainerSize'];
}

export interface CommittedUnfoldingSnapshot {
  readonly tabId: string | null;
  readonly unfoldedBand: UnfoldedBandData | null;
  readonly unfoldingStatus: UnfoldingStatus;
  readonly unfoldingError: string | null;
  readonly unfoldingConfig: ElectronicTabUnfoldingConfig | null;
  readonly unfoldingDiagnostics: UnfoldingDiagnostics | null;
}

export interface ElectronicUnfoldingActionsController {
  readonly abortInFlightUnfolding: (options?: { readonly restoreCommitted?: boolean }) => void;
  readonly runBandUnfolding: UseElectronicWorkspaceReturn['runBandUnfolding'];
  readonly cancelBandUnfolding: UseElectronicWorkspaceReturn['cancelBandUnfolding'];
  readonly clearBandUnfolding: UseElectronicWorkspaceReturn['clearBandUnfolding'];
  readonly attachStandaloneWavecar: UseElectronicWorkspaceReturn['attachStandaloneWavecar'];
  readonly setUnfoldingConfig: UseElectronicWorkspaceReturn['setUnfoldingConfig'];
  readonly setUnfoldingGammaHalfAxis: UseElectronicWorkspaceReturn['setUnfoldingGammaHalfAxis'];
}

export interface CommitElectronicPayloadParams {
  readonly targetTabId?: string | null;
  readonly band: BandStructureData | null;
  readonly projected: ProjectedBandData | null;
  readonly dos: DosData | null;
  readonly unfoldedBand?: UnfoldedBandData | null;
  readonly unfoldingConfig?: ElectronicTabUnfoldingConfig | null;
  readonly unfoldingDiagnostics?: UnfoldingDiagnostics | null;
  readonly rawFermiInputs: RawFermiInputs;
  readonly structureFormula: string | null;
  readonly loadedFromBinaryCache: boolean;
  readonly needsHandleReconnect: boolean;
  readonly loadedFiles: readonly ElectronicLoadedFileItem[];
  readonly uncachedFiles: readonly ElectronicLoadedFileItem[];
  readonly warnings: readonly string[];
  readonly isSameGroup: boolean;
  readonly nextGroupId: string | null;
  readonly sessionMeta?: ElectronicSessionMeta;
}
