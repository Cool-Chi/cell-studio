import type {
  BandGapResult,
  BandProjectionStyle,
  BandStructureData,
  DosData,
  DosOrientation,
  PlotAspectRatioPreset,
  PlotLayoutMode,
  ProjectedBandData,
  ResolvedFermiResult,
  SpinDisplayFilter,
} from '../../analysis/electronic';
import type { StructureState } from '../../core';
import type { TranslateFn } from '../../i18n';
import type {
  ElectronicCacheOptions,
  ElectronicGroup,
  ElectronicGroupOverride,
  HandlePermissionState,
  PersistedHandleKind,
  ProjectIndex,
  ResolvedElectronicBundle,
} from '../../project';
import type {
  ElectronicCacheGuard,
  MutableBox,
  OpenProjectFileStreamResult,
  ReadNodeFileTextResult,
  StateSetter,
} from '../project/projectWorkspaceTypes';
import type { StorageLike } from '../useViewportSettings';

export const OUTCAR_TAIL_BYTES = 256 * 1024;
export const STANDALONE_FILE_CHUNK_BYTES = 256 * 1024;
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

export type ActiveProjectTarget =
  | { readonly kind: 'group'; readonly groupId: string }
  | { readonly kind: 'node'; readonly nodeId: string };

export interface ElectronicSessionMeta {
  readonly sourceMode: ElectronicSourceMode;
  readonly groupId: string | null;
  readonly groupName: string | null;
  readonly activeGroup: ElectronicGroup | null;
  readonly activeBundle: ResolvedElectronicBundle | null;
  readonly activeProjectTarget: ActiveProjectTarget | null;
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
  readonly cacheSourcePaths?: readonly string[];
  readonly cacheWriteStartEpoch?: number;
  readonly sessionMeta?: ElectronicSessionMeta;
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
  readonly plotPrefsStorageRef: MutableBox<StorageLike | null | undefined>;
  readonly projectIndexRef: MutableBox<ProjectIndex | null>;
  readonly readNodeFileTextRef: MutableBox<UseElectronicWorkspaceOptions['readNodeFileText']>;
  readonly readProjectFileTailTextRef: MutableBox<
    UseElectronicWorkspaceOptions['readProjectFileTailText']
  >;
  readonly openProjectFileStreamRef: MutableBox<
    UseElectronicWorkspaceOptions['openProjectFileStream']
  >;
  readonly isHandleMountedRef: MutableBox<boolean>;
  readonly mountedHandleKindRef: MutableBox<PersistedHandleKind | null>;
  readonly handlePermissionRef: MutableBox<HandlePermissionState>;
  readonly electronicCacheOptionsRef: MutableBox<ElectronicCacheOptions | undefined>;
  readonly electronicCacheGuardRef: MutableBox<ElectronicCacheGuard | undefined>;
  readonly groupOverridesRef: MutableBox<
    Readonly<Record<string, ElectronicGroupOverride>> | undefined
  >;
  readonly effectiveGroupsRef: MutableBox<readonly ElectronicGroup[]>;
  readonly plotSettingsRef: MutableBox<ElectronicPlotSettings>;
  readonly stashRef: MutableBox<ElectronicRawStash>;
  readonly loadedGroupIdRef: MutableBox<string | null>;
  readonly activeProjectTargetRef: MutableBox<ActiveProjectTarget | null>;
  readonly committedSessionSnapshotRef: MutableBox<CommittedSessionSnapshot | null>;
  readonly abortControllerRef: MutableBox<AbortController | null>;
  readonly requestSeqRef: MutableBox<number>;
  readonly sourceModeRef: MutableBox<ElectronicSourceMode>;
  readonly groupIdRef: MutableBox<string | null>;
  readonly groupNameRef: MutableBox<string | null>;
  readonly activeGroupRef: MutableBox<ElectronicGroup | null>;
  readonly activeBundleRef: MutableBox<ResolvedElectronicBundle | null>;
  readonly bandDataRef: MutableBox<BandStructureData | null>;
  readonly dosDataRef: MutableBox<DosData | null>;
  readonly bandGapRef: MutableBox<BandGapResult | null>;
  readonly uncachedFilesRef: MutableBox<readonly ElectronicLoadedFileItem[]>;
  readonly availableSpeciesRef: MutableBox<readonly string[]>;
  readonly availableOrbitalsRef: MutableBox<readonly string[]>;
}

/** Strictly useState setter container (all setters have permanent identity in React). */
export interface ElectronicWorkspaceSetters {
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
  readonly loadStandaloneElectronicFiles: UseElectronicWorkspaceReturn['loadStandaloneElectronicFiles'];
  readonly clearElectronicWorkspace: UseElectronicWorkspaceReturn['clearElectronicWorkspace'];
  readonly toggleProjectionChannel: UseElectronicWorkspaceReturn['toggleProjectionChannel'];
  readonly addProjectionChannel: UseElectronicWorkspaceReturn['addProjectionChannel'];
  readonly removeProjectionChannel: UseElectronicWorkspaceReturn['removeProjectionChannel'];
  readonly setProjectionChannelColor: UseElectronicWorkspaceReturn['setProjectionChannelColor'];
  readonly resetProjectionChannelColors: UseElectronicWorkspaceReturn['resetProjectionChannelColors'];
  readonly applyProjectionPreset: UseElectronicWorkspaceReturn['applyProjectionPreset'];
  readonly updatePlotSettings: UseElectronicWorkspaceReturn['updatePlotSettings'];
  readonly cycleGapMarkerPair: UseElectronicWorkspaceReturn['cycleGapMarkerPair'];
  readonly resetPlotSettings: UseElectronicWorkspaceReturn['resetPlotSettings'];
  readonly setPreviewContainerSize: UseElectronicWorkspaceReturn['setPreviewContainerSize'];
}

export interface CommitElectronicPayloadParams {
  readonly band: BandStructureData | null;
  readonly projected: ProjectedBandData | null;
  readonly dos: DosData | null;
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
