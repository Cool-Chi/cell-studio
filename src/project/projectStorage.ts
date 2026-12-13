/**
 * Lightweight aggregation facade for CellStudio multi-project persistence and binary
 * electronic cache governance (IndexedDB v3).
 *
 * Delegates pure cache planning, dynamic quota formulas, cross-project LRU eviction,
 * memory degradation, IndexedDB v3 migration and self-healing, project/handle store
 * operations, and electronic cache governance to dedicated submodules under `./storage/`.
 */
export {
  MAX_CACHED_ELECTRONIC_FILE_BYTES,
  MAX_CACHED_FILE_BYTES,
  MAX_ELECTRONIC_CACHE_ENTRY_BYTES,
  MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO,
  MAX_ELECTRONIC_CACHE_TOTAL_BYTES,
  MAX_GLOBAL_ELECTRONIC_CACHE_BYTES,
  MAX_GLOBAL_PROJECT_CACHE_BYTES,
  MAX_PROJECT_CACHE_BYTES,
  MAX_PROJECT_CACHE_FREE_SPACE_RATIO,
  PROJECT_CACHE_ACTIVE_PROJECT_KEY,
  PROJECT_CACHE_DB_VERSION,
  PROJECT_CACHE_ELECTRONIC_STORE,
  PROJECT_CACHE_FILES_STORE,
  PROJECT_CACHE_HANDLES_STORE,
  PROJECT_CACHE_HANDLE_KEY,
  PROJECT_CACHE_META_KEY,
  PROJECT_CACHE_META_STORE,
  PROJECT_CACHE_PROJECTS_STORE,
  type CachePlanTier,
  type CacheSingleProjectFileResult,
  type CachedProjectFileRecord,
  type CachedProjectFileSummary,
  type ClearProjectCacheResult,
  type CrossProjectEvictionPlan,
  type DynamicBudgetLimits,
  type ElectronicCacheEntrySummary,
  type ElectronicCacheOptions,
  type ElectronicCacheRecord,
  type LoadElectronicCacheResult,
  type LoadPersistedHandleResult,
  type LoadPersistedProjectResult,
  type MultiProjectFileSummary,
  type PersistedProjectState,
  type PersistedProjectUiPatch,
  type ProjectCacheMode,
  type ProjectCacheQuotaSummary,
  type ProjectCacheWarningCode,
  type ProjectRegistryEntry,
  type ProjectRegistryEntryPatch,
  type ProjectSourceKind,
  type ProjectStorageBackend,
  type ProjectStorageLimits,
  type ProjectStorageMode,
  type ProjectStorageOptions,
  type RemoveProjectResult,
  type SaveElectronicCacheResult,
  type SavePersistedHandleResult,
  type SavePersistedProjectResult,
  type StorageEstimateLike,
  type StructureCachePlan,
  type StructureCachePlanItem,
  type UpdatePersistedProjectUiResult,
} from './storage/storageTypes';

export {
  applyCachedFlagsToProjectIndex,
  buildNamespacedFileKey,
  computeDynamicElectronicCacheBudget,
  computeDynamicFileCacheBudget,
  countProjectIndexMetrics,
  deriveProjectSourceKind,
  inferFileCacheTier,
  isCacheableElectronicFileName,
  parseNamespacedFileKey,
  planCrossProjectCombinedEvictions,
  planCrossProjectElectronicEvictions,
  planCrossProjectFileEvictions,
  planStructureCacheSelection,
} from './storage/cachePolicy';

export { createMemoryProjectStorage } from './storage/memoryBackend';

export { createIndexedDbProjectStorage } from './storage/idbConnection';

export {
  cacheSingleProjectFile,
  clearPersistedProject,
  clearProjectCacheData,
  computeProjectCacheQuotaSummary,
  deletePersistedProjectHandle,
  getActiveProjectId,
  listPersistedProjectHandles,
  listRegisteredProjects,
  loadCachedProjectFile,
  loadPersistedProject,
  loadPersistedProjectHandle,
  removePersistedProject,
  savePersistedProject,
  savePersistedProjectHandle,
  setActiveProjectId,
  updatePersistedProjectUiState,
  updateProjectRegistryMetadata,
} from './storage/idbProjectStore';

export {
  computeEffectiveElectronicCacheBudget,
  invalidateElectronicCacheByPaths,
  loadElectronicCacheEntry,
  saveElectronicCacheEntry,
} from './storage/idbElectronicCache';

