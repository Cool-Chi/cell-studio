/**
 * In-memory `ProjectStorageBackend` backed by `Map` stores for private browsing,
 * `QuotaExceededError` degradation, and deterministic unit testing.
 *
 * Zero IndexedDB, DOM, React, Three.js, or WASM dependencies.
 */
import type { PersistedProjectHandleRecord } from '../../platform/handleTypes';
import type {
  CachedProjectFileRecord,
  CachedProjectFileSummary,
  ElectronicCacheEntrySummary,
  ElectronicCacheRecord,
  PersistedProjectState,
  ProjectStorageBackend,
} from './storageTypes';

/**
 * Create an isolated in-memory `ProjectStorageBackend`.
 */
export function createMemoryProjectStorage(): ProjectStorageBackend {
  let meta: PersistedProjectState | null = null;
  let activeHandle: PersistedProjectHandleRecord | null = null;
  const filesMap = new Map<string, CachedProjectFileRecord>();
  const electronicCacheMap = new Map<string, ElectronicCacheRecord>();

  return {
    mode: 'memory',
    async loadMeta(): Promise<PersistedProjectState | null> {
      return meta;
    },
    async saveProject(
      state: PersistedProjectState,
      files: readonly CachedProjectFileRecord[],
    ): Promise<void> {
      filesMap.clear();
      for (const file of files) {
        filesMap.set(file.path, file);
      }
      meta = state;
    },
    async updateMeta(state: PersistedProjectState): Promise<void> {
      meta = state;
    },
    async getFileText(path: string): Promise<string | null> {
      return filesMap.get(path)?.text ?? null;
    },
    async putFileRecord(record: CachedProjectFileRecord): Promise<void> {
      filesMap.set(record.path, record);
    },
    async listFileRecordsMeta(): Promise<readonly CachedProjectFileSummary[]> {
      return Array.from(filesMap.values()).map((entry) => ({
        path: entry.path,
        size: entry.size,
      }));
    },
    async clear(): Promise<void> {
      meta = null;
      activeHandle = null;
      filesMap.clear();
      electronicCacheMap.clear();
    },
    async loadHandle(): Promise<PersistedProjectHandleRecord | null> {
      return activeHandle;
    },
    async saveHandle(record: PersistedProjectHandleRecord): Promise<void> {
      activeHandle = record;
    },
    async clearHandle(): Promise<void> {
      activeHandle = null;
    },
    async getElectronicCache(key: string): Promise<ElectronicCacheRecord | null> {
      return electronicCacheMap.get(key) ?? null;
    },
    async putElectronicCache(record: ElectronicCacheRecord): Promise<void> {
      electronicCacheMap.set(record.key, record);
    },
    async deleteElectronicCache(key: string): Promise<void> {
      electronicCacheMap.delete(key);
    },
    async listElectronicCacheMeta(): Promise<readonly ElectronicCacheEntrySummary[]> {
      return Array.from(electronicCacheMap.values()).map((entry) => ({
        key: entry.key,
        approxBytes: entry.approxBytes,
        lastAccessedAt: entry.lastAccessedAt,
        savedAt: entry.savedAt,
        ...(entry.sourcePaths ? { sourcePaths: entry.sourcePaths } : {}),
      }));
    },
    async clearElectronicCache(): Promise<void> {
      electronicCacheMap.clear();
    },
  };
}
