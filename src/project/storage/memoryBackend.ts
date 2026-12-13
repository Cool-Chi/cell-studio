/**
 * In-memory `ProjectStorageBackend` backed by `Map` stores for private browsing,
 * `QuotaExceededError` degradation, and deterministic unit testing.
 *
 * Zero IndexedDB, DOM, React, Three.js, or WASM dependencies.
 */
import type { PersistedProjectHandleRecord } from '../../platform/handleTypes';
import type { ProjectRegistryEntry } from '../types';
import {
  buildNamespacedFileKey,
  inferFileCacheTier,
  normalizeCachePath,
  parseNamespacedFileKey,
} from './cachePolicy';
import {
  PROJECT_CACHE_HANDLE_KEY,
  type CachedProjectFileRecord,
  type CachedProjectFileSummary,
  type ElectronicCacheEntrySummary,
  type ElectronicCacheRecord,
  type MultiProjectFileSummary,
  type PersistedProjectState,
  type ProjectStorageBackend,
} from './storageTypes';

/**
 * Create an isolated in-memory `ProjectStorageBackend` with full multi-project
 * v3 registry parity.
 */
export function createMemoryProjectStorage(): ProjectStorageBackend {
  let activeProjectId: string | null = null;
  const projectsMap = new Map<string, ProjectRegistryEntry>();
  const metaMap = new Map<string, PersistedProjectState>();
  const filesMap = new Map<string, CachedProjectFileRecord>();
  const handlesMap = new Map<string, PersistedProjectHandleRecord>();
  const electronicCacheMap = new Map<string, ElectronicCacheRecord>();

  const resolveProjectId = (explicitProjectId?: string): string | null => {
    if (explicitProjectId) return explicitProjectId;
    if (activeProjectId) return activeProjectId;
    const firstMetaKey = metaMap.keys().next();
    return firstMetaKey.done ? null : firstMetaKey.value;
  };

  const toNormalizedFileRecord = (
    record: CachedProjectFileRecord,
    fallbackProjectId: string,
  ): CachedProjectFileRecord => {
    const parsed = parseNamespacedFileKey(record.path, fallbackProjectId);
    const projectId = record.projectId || parsed.projectId || fallbackProjectId;
    const relativePath = record.relativePath
      ? normalizeCachePath(record.relativePath)
      : parsed.relativePath;
    const storageKey = projectId
      ? buildNamespacedFileKey(projectId, relativePath)
      : relativePath;
    return {
      path: storageKey,
      text: record.text,
      size: record.size,
      ...(projectId ? { projectId } : {}),
      relativePath,
      tier: record.tier ?? inferFileCacheTier(relativePath),
    };
  };

  return {
    mode: 'memory',
    async loadMeta(projectId?: string): Promise<PersistedProjectState | null> {
      const targetId = resolveProjectId(projectId);
      if (!targetId) return null;
      return metaMap.get(targetId) ?? null;
    },
    async saveProject(
      state: PersistedProjectState,
      files: readonly CachedProjectFileRecord[],
    ): Promise<void> {
      const pid = state.index.id;
      for (const [key, entry] of Array.from(filesMap.entries())) {
        const entryProjectId = entry.projectId ?? parseNamespacedFileKey(key).projectId;
        if (entryProjectId === pid) {
          filesMap.delete(key);
        }
      }
      for (const file of files) {
        const normalized = toNormalizedFileRecord(file, pid);
        filesMap.set(normalized.path, normalized);
      }
      metaMap.set(pid, state);
      activeProjectId = pid;
    },
    async updateMeta(state: PersistedProjectState, projectId?: string): Promise<void> {
      const pid = projectId ?? state.index.id;
      metaMap.set(pid, state);
    },
    async getFileText(path: string, projectId?: string): Promise<string | null> {
      const normalized = normalizeCachePath(path);
      const targetPid = resolveProjectId(projectId);
      if (targetPid) {
        const scoped = filesMap.get(buildNamespacedFileKey(targetPid, normalized));
        if (scoped) return scoped.text;
      }
      if (!projectId) {
        const legacy = filesMap.get(normalized) ?? filesMap.get(path);
        if (legacy) return legacy.text;
      }
      return null;
    },
    async putFileRecord(record: CachedProjectFileRecord, projectId?: string): Promise<void> {
      const targetPid = projectId ?? record.projectId ?? activeProjectId ?? '';
      const normalized = toNormalizedFileRecord(record, targetPid);
      filesMap.set(normalized.path, normalized);
    },
    async deleteFileRecord(storageKey: string): Promise<void> {
      filesMap.delete(storageKey);
    },
    async listFileRecordsMeta(projectId?: string): Promise<readonly CachedProjectFileSummary[]> {
      const targetPid = resolveProjectId(projectId);
      const summaries: CachedProjectFileSummary[] = [];
      for (const entry of filesMap.values()) {
        const parsed = parseNamespacedFileKey(entry.path);
        const entryPid = entry.projectId ?? parsed.projectId;
        if (targetPid && entryPid && entryPid !== targetPid) {
          continue;
        }
        summaries.push({
          path: entry.relativePath ?? parsed.relativePath,
          size: entry.size,
        });
      }
      return summaries;
    },
    async listAllFileRecordsMeta(): Promise<readonly MultiProjectFileSummary[]> {
      return Array.from(filesMap.values()).map((entry) => {
        const parsed = parseNamespacedFileKey(entry.path);
        const relativePath = entry.relativePath ?? parsed.relativePath;
        return {
          storageKey: entry.path,
          projectId: entry.projectId ?? parsed.projectId,
          relativePath,
          size: entry.size,
          tier: entry.tier ?? inferFileCacheTier(relativePath),
        };
      });
    },
    async clearProjectFiles(projectId: string): Promise<void> {
      for (const [key, entry] of Array.from(filesMap.entries())) {
        const entryPid = entry.projectId ?? parseNamespacedFileKey(key).projectId;
        if (entryPid === projectId) {
          filesMap.delete(key);
        }
      }
    },
    async clear(): Promise<void> {
      activeProjectId = null;
      projectsMap.clear();
      metaMap.clear();
      filesMap.clear();
      handlesMap.clear();
      electronicCacheMap.clear();
    },
    async loadHandle(projectId?: string): Promise<PersistedProjectHandleRecord | null> {
      const targetPid = resolveProjectId(projectId);
      if (targetPid && handlesMap.has(targetPid)) {
        return handlesMap.get(targetPid) ?? null;
      }
      if (!projectId && handlesMap.has(PROJECT_CACHE_HANDLE_KEY)) {
        return handlesMap.get(PROJECT_CACHE_HANDLE_KEY) ?? null;
      }
      return null;
    },
    async listHandles(): Promise<readonly PersistedProjectHandleRecord[]> {
      return Array.from(handlesMap.values());
    },
    async saveHandle(record: PersistedProjectHandleRecord, projectId?: string): Promise<void> {
      const resolvedKey =
        projectId ??
        record.projectId ??
        (record.key && record.key !== PROJECT_CACHE_HANDLE_KEY ? record.key : activeProjectId) ??
        PROJECT_CACHE_HANDLE_KEY;
      const storedRecord: PersistedProjectHandleRecord = {
        ...record,
        key: resolvedKey,
        ...(resolvedKey !== PROJECT_CACHE_HANDLE_KEY ? { projectId: resolvedKey } : {}),
      };
      handlesMap.set(resolvedKey, storedRecord);
      if (resolvedKey !== PROJECT_CACHE_HANDLE_KEY && handlesMap.has(PROJECT_CACHE_HANDLE_KEY)) {
        handlesMap.delete(PROJECT_CACHE_HANDLE_KEY);
      }
    },
    async clearHandle(projectId?: string): Promise<void> {
      if (projectId) {
        handlesMap.delete(projectId);
        const legacy = handlesMap.get(PROJECT_CACHE_HANDLE_KEY);
        if (legacy && (!legacy.projectId || legacy.projectId === projectId)) {
          handlesMap.delete(PROJECT_CACHE_HANDLE_KEY);
        }
        return;
      }
      if (activeProjectId) {
        handlesMap.delete(activeProjectId);
      }
      handlesMap.delete(PROJECT_CACHE_HANDLE_KEY);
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
    async listElectronicCacheMeta(
      projectId?: string,
    ): Promise<readonly ElectronicCacheEntrySummary[]> {
      const results: ElectronicCacheEntrySummary[] = [];
      for (const entry of electronicCacheMap.values()) {
        if (projectId && entry.projectId !== projectId) {
          continue;
        }
        results.push({
          key: entry.key,
          ...(entry.projectId ? { projectId: entry.projectId } : {}),
          approxBytes: entry.approxBytes,
          lastAccessedAt: entry.lastAccessedAt,
          savedAt: entry.savedAt,
          ...(entry.sourcePaths ? { sourcePaths: entry.sourcePaths } : {}),
        });
      }
      return results;
    },
    async clearElectronicCache(projectId?: string): Promise<void> {
      if (!projectId) {
        electronicCacheMap.clear();
        return;
      }
      for (const [key, entry] of Array.from(electronicCacheMap.entries())) {
        if (entry.projectId === projectId || entry.projectId === undefined) {
          electronicCacheMap.delete(key);
        }
      }
    },
    async getActiveProjectId(): Promise<string | null> {
      return activeProjectId;
    },
    async setActiveProjectId(projectId: string | null): Promise<void> {
      activeProjectId = projectId;
    },
    async listProjects(): Promise<readonly ProjectRegistryEntry[]> {
      return Array.from(projectsMap.values()).sort((a, b) => {
        if (b.lastOpenedAt !== a.lastOpenedAt) return b.lastOpenedAt - a.lastOpenedAt;
        if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
        return a.projectId.localeCompare(b.projectId);
      });
    },
    async getProjectRegistryEntry(projectId: string): Promise<ProjectRegistryEntry | null> {
      return projectsMap.get(projectId) ?? null;
    },
    async putProjectRegistryEntry(entry: ProjectRegistryEntry): Promise<void> {
      projectsMap.set(entry.projectId, entry);
    },
    async deleteProjectData(projectId: string): Promise<void> {
      projectsMap.delete(projectId);
      metaMap.delete(projectId);
      handlesMap.delete(projectId);
      const legacyHandle = handlesMap.get(PROJECT_CACHE_HANDLE_KEY);
      if (legacyHandle && (!legacyHandle.projectId || legacyHandle.projectId === projectId)) {
        handlesMap.delete(PROJECT_CACHE_HANDLE_KEY);
      }
      for (const [key, entry] of Array.from(filesMap.entries())) {
        const entryPid = entry.projectId ?? parseNamespacedFileKey(key).projectId;
        if (entryPid === projectId) {
          filesMap.delete(key);
        }
      }
      for (const [key, entry] of Array.from(electronicCacheMap.entries())) {
        if (entry.projectId === projectId) {
          electronicCacheMap.delete(key);
        }
      }
      if (activeProjectId === projectId) {
        activeProjectId = null;
      }
    },
  };
}

