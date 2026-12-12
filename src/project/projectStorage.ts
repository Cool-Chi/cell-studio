/**
 * Lightweight aggregation facade for CellStudio project persistence and binary
 * electronic cache governance.
 *
 * Delegates pure cache planning, memory degradation, IndexedDB v2 connection
 * self-healing, project/handle store operations, and electronic cache LRU budget
 * management to dedicated single-responsibility submodules under `./storage/`.
 */
export {
  MAX_CACHED_ELECTRONIC_FILE_BYTES,
  MAX_CACHED_FILE_BYTES,
  MAX_ELECTRONIC_CACHE_ENTRY_BYTES,
  MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO,
  MAX_ELECTRONIC_CACHE_TOTAL_BYTES,
  MAX_PROJECT_CACHE_BYTES,
  PROJECT_CACHE_DB_VERSION,
  PROJECT_CACHE_ELECTRONIC_STORE,
  PROJECT_CACHE_FILES_STORE,
  PROJECT_CACHE_HANDLES_STORE,
  PROJECT_CACHE_META_KEY,
  PROJECT_CACHE_META_STORE,
  type CachePlanTier,
  type CacheSingleProjectFileResult,
  type CachedProjectFileRecord,
  type CachedProjectFileSummary,
  type ElectronicCacheEntrySummary,
  type ElectronicCacheOptions,
  type ElectronicCacheRecord,
  type LoadElectronicCacheResult,
  type LoadPersistedHandleResult,
  type LoadPersistedProjectResult,
  type PersistedProjectState,
  type PersistedProjectUiPatch,
  type ProjectCacheMode,
  type ProjectCacheWarningCode,
  type ProjectStorageBackend,
  type ProjectStorageLimits,
  type ProjectStorageMode,
  type ProjectStorageOptions,
  type SaveElectronicCacheResult,
  type SavePersistedHandleResult,
  type SavePersistedProjectResult,
  type StorageEstimateLike,
  type StructureCachePlan,
  type StructureCachePlanItem,
  type UpdatePersistedProjectUiResult,
} from './storage/storageTypes';

export {
  isCacheableElectronicFileName,
  planStructureCacheSelection,
} from './storage/cachePolicy';

export { createMemoryProjectStorage } from './storage/memoryBackend';

export { createIndexedDbProjectStorage } from './storage/idbConnection';

export {
  cacheSingleProjectFile,
  clearPersistedProject,
  loadCachedProjectFile,
  loadPersistedProject,
  loadPersistedProjectHandle,
  savePersistedProject,
  savePersistedProjectHandle,
  updatePersistedProjectUiState,
} from './storage/idbProjectStore';

export {
  computeEffectiveElectronicCacheBudget,
  invalidateElectronicCacheByPaths,
  loadElectronicCacheEntry,
  saveElectronicCacheEntry,
} from './storage/idbElectronicCache';
