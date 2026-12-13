/**
 * Shared constants, quota limits, and TypeScript contracts for the CellStudio
 * multi-project IndexedDB v3 persistence and binary electronic cache layer.
 *
 * Pure definitions module: zero IndexedDB, DOM, React, Three.js, or WASM imports.
 */
import type {
  DecodedElectronicCachePayload,
  SerializedElectronicCachePayload,
} from '../electronicCacheCodec';
import type { PersistedProjectHandleRecord } from '../../platform/handleTypes';
import type {
  ElectronicGroupOverride,
  ProjectCacheQuotaSummary,
  ProjectFileEntry,
  ProjectIndex,
  ProjectRegistryEntry,
  ProjectSourceKind,
} from '../types';

export const PROJECT_CACHE_DB_NAME = 'cellstudio-project-cache';
export const PROJECT_CACHE_DB_VERSION = 3;
export const PROJECT_CACHE_PROJECTS_STORE = 'projects';
export const PROJECT_CACHE_META_STORE = 'meta';
export const PROJECT_CACHE_FILES_STORE = 'files';
export const PROJECT_CACHE_HANDLES_STORE = 'handles';
export const PROJECT_CACHE_ELECTRONIC_STORE = 'electronic_cache';
export const PROJECT_CACHE_META_KEY = 'active';
export const PROJECT_CACHE_HANDLE_KEY = 'active';
export const PROJECT_CACHE_ACTIVE_PROJECT_KEY = '__active_project_id__';

/** Maximum cached size for a single structure file (2 MB). */
export const MAX_CACHED_FILE_BYTES = 2 * 1024 * 1024;

/** Maximum cached size for a single lightweight electronic file (KPOINTS / EIGENVAL / DOSCAR, 4 MB). */
export const MAX_CACHED_ELECTRONIC_FILE_BYTES = 4 * 1024 * 1024;

/** Base per-project budget for lightweight structure/text files in the `files` store (50 MB). */
export const MAX_PROJECT_CACHE_BYTES = 50 * 1024 * 1024;

/** Global hard cap across all registered projects in the `files` store (250 MB). */
export const MAX_GLOBAL_PROJECT_CACHE_BYTES = 250 * 1024 * 1024;

/** Maximum size for a single parsed binary electronic cache entry (30 MB). */
export const MAX_ELECTRONIC_CACHE_ENTRY_BYTES = 30 * 1024 * 1024;

/** Base per-project budget for the `electronic_cache` store (80 MB). */
export const MAX_ELECTRONIC_CACHE_TOTAL_BYTES = 80 * 1024 * 1024;

/** Global hard cap across all registered projects in the `electronic_cache` store (320 MB). */
export const MAX_GLOBAL_ELECTRONIC_CACHE_BYTES = 320 * 1024 * 1024;

/** Maximum fraction of remaining browser storage quota allowed per cache class (25%). */
export const MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO = 0.25;

/** Maximum fraction of remaining browser storage quota allowed for the `files` store (25%). */
export const MAX_PROJECT_CACHE_FREE_SPACE_RATIO = 0.25;

export type ProjectStorageMode = 'indexeddb' | 'memory';

export type ProjectCacheMode = 'full' | 'handle-light' | 'handle-lazy';

export type ProjectCacheWarningCode =
  | 'idb-unavailable'
  | 'quota-exceeded'
  | 'size-limit-skipped'
  | 'budget-limit-reached'
  | 'handle-uncloneable';

export interface PersistedProjectState {
  readonly index: ProjectIndex;
  readonly referenceNodeId: string | null;
  readonly expandedNodeIds: readonly string[];
  readonly activeNodeId: string | null;
  readonly groupOverrides?: Readonly<Record<string, ElectronicGroupOverride>>;
}

export interface PersistedProjectUiPatch {
  readonly index?: ProjectIndex;
  readonly referenceNodeId?: string | null;
  readonly expandedNodeIds?: readonly string[];
  readonly activeNodeId?: string | null;
  readonly groupOverrides?: Readonly<Record<string, ElectronicGroupOverride>>;
}

export interface ProjectRegistryEntryPatch {
  readonly name?: string;
  readonly sourceKind?: ProjectSourceKind;
  readonly lastOpenedAt?: number;
  readonly fileCount?: number;
  readonly nodeCount?: number;
  readonly cachedFileBytes?: number;
  readonly cachedElectronicBytes?: number;
  readonly hasPersistedHandle?: boolean;
  readonly rootPathLabel?: string;
}

export interface CachedProjectFileRecord {
  /** Storage key (`${projectId}::${relativePath}` in v3 multi-project stores, or legacy `relativePath`). */
  readonly path: string;
  readonly text: string;
  readonly size: number;
  readonly projectId?: string;
  readonly relativePath?: string;
  readonly tier?: CachePlanTier;
}

export interface CachedProjectFileSummary {
  readonly path: string;
  readonly size: number;
}

export interface MultiProjectFileSummary {
  readonly storageKey: string;
  readonly projectId: string;
  readonly relativePath: string;
  readonly size: number;
  readonly tier: CachePlanTier;
}

export interface ElectronicCacheRecord {
  readonly key: string;
  readonly projectId?: string;
  readonly payload: SerializedElectronicCachePayload;
  readonly approxBytes: number;
  readonly lastAccessedAt: number;
  readonly savedAt: number;
  /** Optional relative source file paths used to produce this entry for targeted sync-diff invalidation. */
  readonly sourcePaths?: readonly string[];
}

export interface ElectronicCacheEntrySummary {
  readonly key: string;
  readonly projectId?: string;
  readonly approxBytes: number;
  readonly lastAccessedAt: number;
  readonly savedAt: number;
  readonly sourcePaths?: readonly string[];
}

export interface StorageEstimateLike {
  readonly usage?: number;
  readonly quota?: number;
}

export type CachePlanTier = 'primary-structure' | 'secondary-structure' | 'electronic';

export interface StructureCachePlanItem {
  readonly nodeId: string;
  readonly entry: ProjectFileEntry;
  readonly isPrimary: boolean;
  readonly tier: CachePlanTier;
}

export interface StructureCachePlan {
  readonly selected: readonly StructureCachePlanItem[];
  readonly selectedPaths: ReadonlySet<string>;
  readonly plannedBytes: number;
  readonly skippedOversizeCount: number;
  readonly skippedBudgetCount: number;
}

export interface DynamicBudgetLimits {
  readonly perProjectBaseBytes?: number;
  readonly globalHardCapBytes?: number;
  readonly freeSpaceRatio?: number;
}

export interface CrossProjectEvictionPlan {
  readonly evictedElectronicKeys: readonly string[];
  readonly evictedFileRecords: readonly MultiProjectFileSummary[];
  readonly freedElectronicBytes: number;
  readonly freedFileBytes: number;
}

export interface ProjectStorageBackend {
  readonly mode: ProjectStorageMode;
  loadMeta(projectId?: string): Promise<PersistedProjectState | null>;
  saveProject(
    state: PersistedProjectState,
    files: readonly CachedProjectFileRecord[],
  ): Promise<void>;
  updateMeta(state: PersistedProjectState, projectId?: string): Promise<void>;
  getFileText(path: string, projectId?: string): Promise<string | null>;
  putFileRecord?(record: CachedProjectFileRecord, projectId?: string): Promise<void>;
  deleteFileRecord?(storageKey: string): Promise<void>;
  listFileRecordsMeta?(projectId?: string): Promise<readonly CachedProjectFileSummary[]>;
  listAllFileRecordsMeta?(): Promise<readonly MultiProjectFileSummary[]>;
  clearProjectFiles?(projectId: string): Promise<void>;
  clear(): Promise<void>;
  loadHandle?(projectId?: string): Promise<PersistedProjectHandleRecord | null>;
  listHandles?(): Promise<readonly PersistedProjectHandleRecord[]>;
  saveHandle?(record: PersistedProjectHandleRecord, projectId?: string): Promise<void>;
  clearHandle?(projectId?: string): Promise<void>;
  getElectronicCache?(key: string): Promise<ElectronicCacheRecord | null>;
  putElectronicCache?(record: ElectronicCacheRecord): Promise<void>;
  deleteElectronicCache?(key: string): Promise<void>;
  listElectronicCacheMeta?(projectId?: string): Promise<readonly ElectronicCacheEntrySummary[]>;
  clearElectronicCache?(projectId?: string): Promise<void>;
  // IndexedDB v3 multi-project registry & active pointer primitives
  getActiveProjectId?(): Promise<string | null>;
  setActiveProjectId?(projectId: string | null): Promise<void>;
  listProjects?(): Promise<readonly ProjectRegistryEntry[]>;
  getProjectRegistryEntry?(projectId: string): Promise<ProjectRegistryEntry | null>;
  putProjectRegistryEntry?(entry: ProjectRegistryEntry): Promise<void>;
  deleteProjectData?(projectId: string): Promise<void>;
}

export interface ProjectStorageLimits {
  readonly maxFileBytes?: number;
  readonly maxElectronicFileBytes?: number;
  readonly maxTotalBytes?: number;
  readonly globalMaxFileBytes?: number;
  readonly fileFreeSpaceRatio?: number;
  /**
   * `'full'` (default) caches structures plus lightweight electronic text files.
   * `'handle-light'` caches only necessary structure files and skips Tier 3 electronic text files.
   * `'handle-lazy'` skips all upfront pre-extraction on handle import (relying on on-demand
   * handle reads and background single-file read-through caching).
   */
  readonly cacheMode?: ProjectCacheMode;
}

export interface ProjectStorageOptions extends ProjectStorageLimits {
  readonly backend?: ProjectStorageBackend;
  readonly fallbackBackend?: ProjectStorageBackend;
  /** Target project ID for multi-project operations (defaults to active project when omitted). */
  readonly projectId?: string;
  /** Source kind metadata persisted in `projects` registry on save. */
  readonly sourceKind?: ProjectSourceKind;
  /** Optional display label for project root path / handle name. */
  readonly rootPathLabel?: string;
  /** Optional browser storage estimate provider for deterministic tests. */
  readonly estimateStorage?: () => Promise<StorageEstimateLike | null | undefined>;
  /** Optional timestamp provider for deterministic tests. */
  readonly now?: () => number;
  /** Preserve active persisted handle during same-project handle refreshes. Default: `false`. */
  readonly preserveHandle?: boolean;
  /** Preserve existing `electronic_cache` entries during same-project refreshes. Default: `false`. */
  readonly preserveElectronicCache?: boolean;
}

export interface ElectronicCacheOptions extends ProjectStorageOptions {
  readonly maxEntryBytes?: number;
  readonly maxTotalElectronicBytes?: number;
  readonly globalMaxElectronicBytes?: number;
  readonly freeSpaceRatio?: number;
  /** Optional relative source paths associated with the cached electronic bundle for sync-diff invalidation. */
  readonly sourcePaths?: readonly string[];
}

export interface SaveElectronicCacheResult {
  readonly saved: boolean;
  readonly approxBytes: number;
  readonly evictedKeys: readonly string[];
  readonly effectiveBudgetBytes: number;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface LoadElectronicCacheResult {
  readonly data: DecodedElectronicCachePayload | null;
  readonly approxBytes: number;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface SavePersistedHandleResult {
  readonly saved: boolean;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface LoadPersistedHandleResult {
  readonly record: PersistedProjectHandleRecord | null;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface LoadPersistedProjectResult {
  readonly state: PersistedProjectState | null;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface SavePersistedProjectResult {
  readonly persisted: boolean;
  readonly storageMode: ProjectStorageMode;
  readonly cachedFileCount: number;
  readonly skippedOversizeCount: number;
  readonly skippedBudgetCount: number;
  readonly totalCachedBytes: number;
  readonly warnings: readonly ProjectCacheWarningCode[];
  readonly state: PersistedProjectState;
  readonly registryEntry?: ProjectRegistryEntry;
}

export interface UpdatePersistedProjectUiResult {
  readonly updated: boolean;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface CacheSingleProjectFileResult {
  readonly cached: boolean;
  readonly size: number;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface ClearProjectCacheResult {
  readonly cleared: boolean;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export interface RemoveProjectResult {
  readonly removed: boolean;
  readonly nextActiveProjectId: string | null;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}

export type { ProjectCacheQuotaSummary, ProjectRegistryEntry, ProjectSourceKind };
