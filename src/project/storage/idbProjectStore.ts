/**
 * High-level project metadata, lightweight structure file cache, read-through
 * single-file cache, UI state patch, and native handle persistence operations
 * with transparent memory fallback on IndexedDB unavailability or quota errors.
 */
import type { PersistedProjectHandleRecord } from '../../platform/handleTypes';
import {
  applyCachedFlagsToProjectIndex,
  isDataCloneError,
  isQuotaExceededError,
  measureUtf8Bytes,
  normalizeInputFilesMap,
  planStructureCacheSelection,
} from './cachePolicy';
import { resolveFallbackBackend, resolvePrimaryBackend } from './idbConnection';
import {
  MAX_CACHED_ELECTRONIC_FILE_BYTES,
  MAX_CACHED_FILE_BYTES,
  MAX_PROJECT_CACHE_BYTES,
  type CacheSingleProjectFileResult,
  type CachedProjectFileRecord,
  type LoadPersistedHandleResult,
  type LoadPersistedProjectResult,
  type PersistedProjectState,
  type PersistedProjectUiPatch,
  type ProjectCacheMode,
  type ProjectCacheWarningCode,
  type ProjectStorageBackend,
  type ProjectStorageOptions,
  type SavePersistedHandleResult,
  type SavePersistedProjectResult,
  type UpdatePersistedProjectUiResult,
} from './storageTypes';

/**
 * Load the persisted project metadata and UI state (`referenceNodeId`,
 * `expandedNodeIds`, `activeNodeId`). Falls back to in-memory cache cleanly.
 */
export async function loadPersistedProject(
  options?: ProjectStorageOptions,
): Promise<LoadPersistedProjectResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  if (!primary) {
    const state = await fallback.loadMeta();
    return {
      state,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const state = await primary.loadMeta();
    if (state) {
      return {
        state,
        storageMode: primary.mode,
        warning: null,
      };
    }
    // If IndexedDB had no record, check whether fallback memory store holds an active session
    const fallbackState = await fallback.loadMeta();
    if (fallbackState) {
      return {
        state: fallbackState,
        storageMode: 'memory',
        warning: null,
      };
    }
    return {
      state: null,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    const state = await fallback.loadMeta();
    return {
      state,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Read a single cached structure file's text by `relativePath`.
 * Checks fallback memory cache first, then the primary IndexedDB backend.
 */
export async function loadCachedProjectFile(
  relativePath: string,
  options?: ProjectStorageOptions,
): Promise<string | null> {
  const fallback = resolveFallbackBackend(options);
  const fromFallback = await fallback.getFileText(relativePath);
  if (fromFallback !== null) {
    return fromFallback;
  }

  const primary = resolvePrimaryBackend(options);
  if (!primary) return null;

  try {
    return await primary.getFileText(relativePath);
  } catch {
    return null;
  }
}

/**
 * Read-through single-file cache write for handle-lazy projects.
 * Writes ONLY into the `files` store (never rewrites `meta`), enforcing the
 * per-file cap (`<= 2 MB` default) and cumulative `files` store budget (`<= 50 MB` default).
 * Never throws on `QuotaExceededError` or unavailable IndexedDB.
 */
export async function cacheSingleProjectFile(
  relativePath: string,
  text: string,
  options?: ProjectStorageOptions,
): Promise<CacheSingleProjectFileResult> {
  const maxFileBytes = options?.maxFileBytes ?? MAX_CACHED_FILE_BYTES;
  const maxTotalBytes = options?.maxTotalBytes ?? MAX_PROJECT_CACHE_BYTES;
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const targetMode = primary && primary.putFileRecord ? primary.mode : 'memory';

  const actualBytes = measureUtf8Bytes(text);
  if (actualBytes <= 0) {
    return {
      cached: false,
      size: 0,
      storageMode: targetMode,
      warning: null,
    };
  }

  if (actualBytes > maxFileBytes) {
    return {
      cached: false,
      size: actualBytes,
      storageMode: targetMode,
      warning: 'size-limit-skipped',
    };
  }

  const record: CachedProjectFileRecord = {
    path: relativePath,
    text,
    size: actualBytes,
  };

  const checkBudgetAndPut = async (
    backend: ProjectStorageBackend,
  ): Promise<{ readonly cached: boolean; readonly warning: ProjectCacheWarningCode | null }> => {
    if (!backend.putFileRecord) {
      return { cached: false, warning: 'idb-unavailable' };
    }
    if (backend.listFileRecordsMeta) {
      const existing = await backend.listFileRecordsMeta();
      let usedWithoutSelf = 0;
      for (const item of existing) {
        if (item.path !== relativePath) {
          usedWithoutSelf += Math.max(0, item.size);
        }
      }
      if (usedWithoutSelf + actualBytes > maxTotalBytes) {
        return { cached: false, warning: 'budget-limit-reached' };
      }
    }
    await backend.putFileRecord(record);
    return { cached: true, warning: null };
  };

  if (!primary || !primary.putFileRecord) {
    const res = await checkBudgetAndPut(fallback);
    return {
      cached: res.cached,
      size: actualBytes,
      storageMode: 'memory',
      warning: res.warning ?? 'idb-unavailable',
    };
  }

  try {
    const res = await checkBudgetAndPut(primary);
    return {
      cached: res.cached,
      size: actualBytes,
      storageMode: primary.mode,
      warning: res.warning,
    };
  } catch (err) {
    const warning: ProjectCacheWarningCode = isQuotaExceededError(err)
      ? 'quota-exceeded'
      : 'idb-unavailable';
    try {
      await checkBudgetAndPut(fallback);
    } catch {
      // Ignore fallback write errors
    }
    return {
      cached: false,
      size: actualBytes,
      storageMode: 'memory',
      warning,
    };
  }
}

/**
 * Persist a project index and lightweight structure files (`role === 'structure'`,
 * `0 < size <= 2 MB`, up to `50 MB` total, primary structures prioritized first).
 *
 * Non-structure files are excluded from the `files` store (metadata stays in `meta`).
 * On IndexedDB unavailability or `QuotaExceededError`, degrades transparently to
 * the in-memory fallback backend with non-blocking warnings.
 */
export async function savePersistedProject(
  state: PersistedProjectState,
  files: ReadonlyMap<string, string> | readonly CachedProjectFileRecord[],
  options?: ProjectStorageOptions,
): Promise<SavePersistedProjectResult> {
  const maxFileBytes = options?.maxFileBytes ?? MAX_CACHED_FILE_BYTES;
  const maxElectronicFileBytes =
    options?.maxElectronicFileBytes ?? MAX_CACHED_ELECTRONIC_FILE_BYTES;
  const maxTotalBytes = options?.maxTotalBytes ?? MAX_PROJECT_CACHE_BYTES;
  const cacheMode: ProjectCacheMode = options?.cacheMode ?? 'full';

  const fileTextMap = normalizeInputFilesMap(files);
  const plan = planStructureCacheSelection(state.index, {
    maxFileBytes,
    maxElectronicFileBytes,
    maxTotalBytes,
    cacheMode,
  });

  const acceptedRecords: CachedProjectFileRecord[] = [];
  const acceptedPaths = new Set<string>();
  let totalCachedBytes = 0;
  let skippedOversizeCount = plan.skippedOversizeCount;
  let skippedBudgetCount = plan.skippedBudgetCount;

  for (const item of plan.selected) {
    const text = fileTextMap.get(item.entry.relativePath);
    if (typeof text !== 'string') continue;
    const actualBytes = measureUtf8Bytes(text);
    if (actualBytes <= 0) continue;
    const itemCap =
      item.tier === 'electronic' ? maxElectronicFileBytes : maxFileBytes;
    if (actualBytes > itemCap) {
      skippedOversizeCount += 1;
      continue;
    }
    if (totalCachedBytes + actualBytes > maxTotalBytes) {
      skippedBudgetCount += 1;
      continue;
    }
    acceptedRecords.push({
      path: item.entry.relativePath,
      text,
      size: actualBytes,
    });
    acceptedPaths.add(item.entry.relativePath);
    totalCachedBytes += actualBytes;
  }

  const warnings: ProjectCacheWarningCode[] = [];
  if (skippedOversizeCount > 0) {
    warnings.push('size-limit-skipped');
  }
  if (skippedBudgetCount > 0) {
    warnings.push('budget-limit-reached');
  }

  const updatedIndex = applyCachedFlagsToProjectIndex(state.index, acceptedPaths);
  const updatedState: PersistedProjectState = {
    ...state,
    index: updatedIndex,
  };

  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  const cleanupStaleStores = async (target: ProjectStorageBackend | null): Promise<void> => {
    if (!target) return;
    if (!options?.preserveElectronicCache) {
      try {
        await target.clearElectronicCache?.();
      } catch {
        // Ignore cleanup failures
      }
    }
    if (!options?.preserveHandle) {
      try {
        await target.clearHandle?.();
      } catch {
        // Ignore cleanup failures
      }
    }
  };

  if (!primary) {
    await fallback.saveProject(updatedState, acceptedRecords);
    await cleanupStaleStores(fallback);
    warnings.push('idb-unavailable');
    return {
      persisted: false,
      storageMode: 'memory',
      cachedFileCount: acceptedRecords.length,
      skippedOversizeCount,
      skippedBudgetCount,
      totalCachedBytes,
      warnings,
      state: updatedState,
    };
  }

  try {
    await primary.saveProject(updatedState, acceptedRecords);
    await cleanupStaleStores(primary);
    // Clear any stale fallback session when primary persistence succeeds
    await fallback.clear();
    return {
      persisted: primary.mode === 'indexeddb',
      storageMode: primary.mode,
      cachedFileCount: acceptedRecords.length,
      skippedOversizeCount,
      skippedBudgetCount,
      totalCachedBytes,
      warnings,
      state: updatedState,
    };
  } catch (err) {
    await fallback.saveProject(updatedState, acceptedRecords);
    await cleanupStaleStores(fallback);
    warnings.push(isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable');
    return {
      persisted: false,
      storageMode: 'memory',
      cachedFileCount: acceptedRecords.length,
      skippedOversizeCount,
      skippedBudgetCount,
      totalCachedBytes,
      warnings,
      state: updatedState,
    };
  }
}

/**
 * Lightweight metadata-only update for project UI state (`referenceNodeId`,
 * `expandedNodeIds`, `activeNodeId`) without rewriting cached structure files.
 */
export async function updatePersistedProjectUiState(
  patch: PersistedProjectUiPatch,
  options?: ProjectStorageOptions,
): Promise<UpdatePersistedProjectUiResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  const applyPatch = (current: PersistedProjectState): PersistedProjectState => ({
    ...current,
    ...(patch.index !== undefined ? { index: patch.index } : {}),
    ...(patch.referenceNodeId !== undefined
      ? { referenceNodeId: patch.referenceNodeId }
      : {}),
    ...(patch.expandedNodeIds !== undefined
      ? { expandedNodeIds: [...patch.expandedNodeIds] }
      : {}),
    ...(patch.activeNodeId !== undefined ? { activeNodeId: patch.activeNodeId } : {}),
    ...(patch.groupOverrides !== undefined
      ? { groupOverrides: { ...patch.groupOverrides } }
      : {}),
  });

  if (!primary) {
    const current = await fallback.loadMeta();
    if (!current) {
      return { updated: false, storageMode: 'memory', warning: 'idb-unavailable' };
    }
    await fallback.updateMeta(applyPatch(current));
    return { updated: true, storageMode: 'memory', warning: 'idb-unavailable' };
  }

  try {
    const current = await primary.loadMeta();
    if (current) {
      await primary.updateMeta(applyPatch(current));
      return { updated: true, storageMode: primary.mode, warning: null };
    }
    // Check fallback store if project was saved in memory degradation mode
    const fallbackCurrent = await fallback.loadMeta();
    if (fallbackCurrent) {
      await fallback.updateMeta(applyPatch(fallbackCurrent));
      return { updated: true, storageMode: 'memory', warning: null };
    }
    return { updated: false, storageMode: primary.mode, warning: null };
  } catch (err) {
    const warning: ProjectCacheWarningCode = isQuotaExceededError(err)
      ? 'quota-exceeded'
      : 'idb-unavailable';
    const fallbackCurrent = await fallback.loadMeta();
    if (fallbackCurrent) {
      await fallback.updateMeta(applyPatch(fallbackCurrent));
      return { updated: true, storageMode: 'memory', warning };
    }
    return { updated: false, storageMode: 'memory', warning };
  }
}

/**
 * Clear persisted project metadata, cached files, active handle, and electronic binary
 * cache across both IndexedDB and the in-memory fallback store.
 */
export async function clearPersistedProject(options?: ProjectStorageOptions): Promise<void> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  await fallback.clear();
  await fallback.clearHandle?.();
  await fallback.clearElectronicCache?.();
  if (!primary) return;

  try {
    await primary.clear();
  } catch {
    // Ignore storage clear errors when IndexedDB is blocked or unavailable
  }
  try {
    await primary.clearHandle?.();
  } catch {
    // Ignore handle clear failures
  }
  try {
    await primary.clearElectronicCache?.();
  } catch {
    // Ignore electronic cache clear failures
  }
}

/**
 * Persist the active File System Access handle into the IndexedDB `handles` store.
 * Gracefully skips when the runtime cannot structured-clone handles (`DataCloneError`).
 */
export async function savePersistedProjectHandle(
  record: PersistedProjectHandleRecord,
  options?: ProjectStorageOptions,
): Promise<SavePersistedHandleResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  if (!primary || !primary.saveHandle) {
    await fallback.saveHandle?.(record);
    return {
      saved: false,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    await primary.saveHandle(record);
    await fallback.clearHandle?.();
    return {
      saved: true,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    if (isDataCloneError(err)) {
      await fallback.saveHandle?.(record);
      return {
        saved: false,
        storageMode: 'memory',
        warning: 'handle-uncloneable',
      };
    }
    await fallback.saveHandle?.(record);
    return {
      saved: false,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Load the active persisted File System Access handle record, or `null` if none exists.
 */
export async function loadPersistedProjectHandle(
  options?: ProjectStorageOptions,
): Promise<LoadPersistedHandleResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  if (!primary || !primary.loadHandle) {
    const record = (await fallback.loadHandle?.()) ?? null;
    return {
      record,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const record = await primary.loadHandle();
    if (record) {
      return {
        record,
        storageMode: primary.mode,
        warning: null,
      };
    }
    const fallbackRecord = (await fallback.loadHandle?.()) ?? null;
    if (fallbackRecord) {
      return {
        record: fallbackRecord,
        storageMode: 'memory',
        warning: null,
      };
    }
    return {
      record: null,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    const record = (await fallback.loadHandle?.()) ?? null;
    return {
      record,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}
