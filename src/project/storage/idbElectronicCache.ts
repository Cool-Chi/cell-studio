/**
 * Binary parsed electronic structure cache operations (`electronic_cache` store)
 * with multi-project dynamic quota governance:
 * - Single-entry cap: 30 MB
 * - Dynamic cumulative cap: min(max(1, projectCount) * 80 MB, 320 MB, floor(remainingQuota * 0.25))
 * - Cross-project LRU eviction (non-active electronic cache -> non-active files -> active electronic cache)
 * - Targeted sync-diff invalidation by source file paths
 * - Strictly stores compact typed-array payloads only (never raw PROCAR/OUTCAR/WAVECAR/CHGCAR)
 */
import {
  decodeElectronicCachePayload,
  encodeElectronicCachePayload,
  estimateElectronicCacheBytes,
  type DecodedElectronicCachePayload,
  type ElectronicCacheInput,
} from '../electronicCacheCodec';
import {
  computeDynamicElectronicCacheBudget,
  isElectronicCacheEntryMatchedByPaths,
  isQuotaExceededError,
  normalizeCachePath,
  planCrossProjectCombinedEvictions,
  planCrossProjectElectronicEvictions,
} from './cachePolicy';
import { resolveFallbackBackend, resolvePrimaryBackend } from './idbConnection';
import {
  MAX_ELECTRONIC_CACHE_ENTRY_BYTES,
  MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO,
  MAX_ELECTRONIC_CACHE_TOTAL_BYTES,
  MAX_GLOBAL_ELECTRONIC_CACHE_BYTES,
  type ElectronicCacheEntrySummary,
  type ElectronicCacheOptions,
  type ElectronicCacheRecord,
  type LoadElectronicCacheResult,
  type ProjectStorageBackend,
  type ProjectStorageOptions,
  type SaveElectronicCacheResult,
  type StorageEstimateLike,
} from './storageTypes';

async function queryDefaultStorageEstimate(): Promise<StorageEstimateLike | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return null;
    }
    return await navigator.storage.estimate();
  } catch {
    return null;
  }
}

async function syncElectronicRegistryBytes(
  backend: ProjectStorageBackend,
  projectIds: Iterable<string>,
  alsoSyncFiles: boolean = false,
): Promise<void> {
  const uniqueIds = Array.from(new Set(projectIds)).filter((id) => id.length > 0);
  if (uniqueIds.length === 0) return;
  if (!backend.getProjectRegistryEntry || !backend.putProjectRegistryEntry) return;

  const allElectronic = (await backend.listElectronicCacheMeta?.()) ?? [];
  const allFiles = alsoSyncFiles ? ((await backend.listAllFileRecordsMeta?.()) ?? []) : null;

  for (const pid of uniqueIds) {
    const existing = await backend.getProjectRegistryEntry(pid);
    if (!existing) continue;
    let cachedElectronicBytes = 0;
    for (const item of allElectronic) {
      if (item.projectId === pid) {
        cachedElectronicBytes += Math.max(0, item.approxBytes);
      }
    }
    let cachedFileBytes = existing.cachedFileBytes;
    if (allFiles) {
      cachedFileBytes = 0;
      for (const file of allFiles) {
        if (file.projectId === pid) {
          cachedFileBytes += Math.max(0, file.size);
        }
      }
    }
    if (
      existing.cachedElectronicBytes !== cachedElectronicBytes ||
      existing.cachedFileBytes !== cachedFileBytes
    ) {
      await backend.putProjectRegistryEntry({
        ...existing,
        cachedElectronicBytes,
        cachedFileBytes,
      });
    }
  }
}

/**
 * Compute the dynamic effective byte budget for `electronic_cache`:
 * `min(max(1, projectCount) * 80 MB, 320 MB, floor(remainingQuota * 25%))`.
 */
export async function computeEffectiveElectronicCacheBudget(
  options?: ElectronicCacheOptions,
): Promise<number> {
  const perProjectBase =
    options?.maxTotalElectronicBytes ?? MAX_ELECTRONIC_CACHE_TOTAL_BYTES;
  const globalHardCap =
    options?.globalMaxElectronicBytes ??
    (options?.maxTotalElectronicBytes !== undefined
      ? options.maxTotalElectronicBytes
      : MAX_GLOBAL_ELECTRONIC_CACHE_BYTES);
  const freeSpaceRatio =
    options?.freeSpaceRatio ?? MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO;

  let projectCount = 1;
  try {
    const primary = resolvePrimaryBackend(options);
    const fallback = resolveFallbackBackend(options);
    const backend = primary && primary.listProjects ? primary : fallback;
    const projects = (await backend.listProjects?.()) ?? [];
    projectCount = Math.max(1, projects.length);
  } catch {
    projectCount = 1;
  }

  let estimate: StorageEstimateLike | null | undefined = null;
  try {
    estimate = options?.estimateStorage
      ? await options.estimateStorage()
      : await queryDefaultStorageEstimate();
  } catch {
    estimate = null;
  }

  return computeDynamicElectronicCacheBudget(projectCount, estimate, {
    perProjectBaseBytes: perProjectBase,
    globalHardCapBytes: globalHardCap,
    freeSpaceRatio,
  });
}

/**
 * Persist a compact parsed electronic structure payload into the `electronic_cache`
 * store with per-entry (30 MB), dynamic multi-project total (up to 320 MB),
 * remaining-quota (25%), and cross-project LRU eviction caps.
 * Never throws on `QuotaExceededError` or disabled IndexedDB.
 */
export async function saveElectronicCacheEntry(
  key: string,
  input: ElectronicCacheInput,
  options?: ElectronicCacheOptions,
): Promise<SaveElectronicCacheResult> {
  const now = options?.now ?? Date.now;
  const maxEntryBytes = options?.maxEntryBytes ?? MAX_ELECTRONIC_CACHE_ENTRY_BYTES;
  const effectiveBudgetBytes = await computeEffectiveElectronicCacheBudget(options);

  const timestamp = now();
  const payload = encodeElectronicCachePayload({
    ...input,
    savedAt: input.savedAt ?? timestamp,
  });
  const approxBytes = estimateElectronicCacheBytes(payload);

  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const target = primary && primary.putElectronicCache ? primary : fallback;
  const unavailable = !primary || !primary.putElectronicCache;

  if (approxBytes > maxEntryBytes) {
    return {
      saved: false,
      approxBytes,
      evictedKeys: [],
      effectiveBudgetBytes,
      storageMode: target.mode,
      warning: 'size-limit-skipped',
    };
  }

  if (approxBytes > effectiveBudgetBytes) {
    return {
      saved: false,
      approxBytes,
      evictedKeys: [],
      effectiveBudgetBytes,
      storageMode: target.mode,
      warning: 'budget-limit-reached',
    };
  }

  const normalizedSourcePaths = options?.sourcePaths
    ? Array.from(
        new Set(
          options.sourcePaths
            .map((p) => normalizeCachePath(p))
            .filter((p) => p.length > 0),
        ),
      ).sort()
    : undefined;

  const evictAndWrite = async (
    storeBackend: ProjectStorageBackend,
  ): Promise<readonly string[]> => {
    const resolvedProjectId =
      options?.projectId ?? (await storeBackend.getActiveProjectId?.()) ?? undefined;
    const record: ElectronicCacheRecord = {
      key,
      ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
      payload,
      approxBytes,
      lastAccessedAt: timestamp,
      savedAt: payload.savedAt,
      ...(normalizedSourcePaths && normalizedSourcePaths.length > 0
        ? { sourcePaths: normalizedSourcePaths }
        : {}),
    };

    const existing = (await storeBackend.listElectronicCacheMeta?.()) ?? [];
    const projects = (await storeBackend.listProjects?.()) ?? [];
    const activeProjectId = resolvedProjectId ?? (await storeBackend.getActiveProjectId?.()) ?? null;

    const eviction = planCrossProjectElectronicEvictions({
      existingElectronic: existing,
      projects,
      activeProjectId,
      incomingKey: key,
      incomingBytes: approxBytes,
      effectiveElectronicBudgetBytes: effectiveBudgetBytes,
    });

    const affectedProjectIds = new Set<string>();
    if (resolvedProjectId) affectedProjectIds.add(resolvedProjectId);
    const existingByKey = new Map(existing.map((item) => [item.key, item]));

    for (const evictKey of eviction.evictedKeys) {
      await storeBackend.deleteElectronicCache?.(evictKey);
      const evictedPid = existingByKey.get(evictKey)?.projectId;
      if (evictedPid) affectedProjectIds.add(evictedPid);
    }

    await storeBackend.putElectronicCache?.(record);
    await syncElectronicRegistryBytes(storeBackend, affectedProjectIds, false);
    return eviction.evictedKeys;
  };

  if (unavailable) {
    const evictedKeys = await evictAndWrite(fallback);
    return {
      saved: true,
      approxBytes,
      evictedKeys,
      effectiveBudgetBytes,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const evictedKeys = await evictAndWrite(primary);
    return {
      saved: true,
      approxBytes,
      evictedKeys,
      effectiveBudgetBytes,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    if (isQuotaExceededError(err)) {
      // Cross-project 3-stage emergency eviction (never touches projects/meta/handles)
      try {
        const resolvedProjectId =
          options?.projectId ?? (await primary.getActiveProjectId?.()) ?? undefined;
        const record: ElectronicCacheRecord = {
          key,
          ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
          payload,
          approxBytes,
          lastAccessedAt: timestamp,
          savedAt: payload.savedAt,
          ...(normalizedSourcePaths && normalizedSourcePaths.length > 0
            ? { sourcePaths: normalizedSourcePaths }
            : {}),
        };

        const existingElectronic = (await primary.listElectronicCacheMeta?.()) ?? [];
        const existingFiles = (await primary.listAllFileRecordsMeta?.()) ?? [];
        const projects = (await primary.listProjects?.()) ?? [];
        const combinedPlan = planCrossProjectCombinedEvictions({
          existingElectronic,
          existingFiles,
          projects,
          activeProjectId: resolvedProjectId ?? null,
          bytesToFree: Math.max(approxBytes, 1024 * 1024),
          protectElectronicKey: key,
        });

        const affectedProjects = new Set<string>();
        if (resolvedProjectId) affectedProjects.add(resolvedProjectId);
        const elecByKey = new Map(existingElectronic.map((e) => [e.key, e]));

        for (const evictKey of combinedPlan.evictedElectronicKeys) {
          await primary.deleteElectronicCache?.(evictKey);
          const pid = elecByKey.get(evictKey)?.projectId;
          if (pid) affectedProjects.add(pid);
        }
        for (const evictedFile of combinedPlan.evictedFileRecords) {
          await primary.deleteFileRecord?.(evictedFile.storageKey);
          if (evictedFile.projectId) affectedProjects.add(evictedFile.projectId);
        }

        await primary.putElectronicCache?.(record);
        await syncElectronicRegistryBytes(
          primary,
          affectedProjects,
          combinedPlan.evictedFileRecords.length > 0,
        );
        return {
          saved: true,
          approxBytes,
          evictedKeys: combinedPlan.evictedElectronicKeys,
          effectiveBudgetBytes,
          storageMode: primary.mode,
          warning: null,
        };
      } catch {
        return {
          saved: false,
          approxBytes,
          evictedKeys: [],
          effectiveBudgetBytes,
          storageMode: 'memory',
          warning: 'quota-exceeded',
        };
      }
    }
    return {
      saved: false,
      approxBytes,
      evictedKeys: [],
      effectiveBudgetBytes,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }
}

/**
 * Load and validate a parsed electronic cache entry by key, updating `lastAccessedAt`
 * on hit for accurate LRU tracking.
 */
export async function loadElectronicCacheEntry(
  key: string,
  options?: ElectronicCacheOptions,
): Promise<LoadElectronicCacheResult> {
  const now = options?.now ?? Date.now;
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  const readFrom = async (
    storeBackend: ProjectStorageBackend,
  ): Promise<{ data: DecodedElectronicCachePayload | null; approxBytes: number }> => {
    const record = (await storeBackend.getElectronicCache?.(key)) ?? null;
    if (!record) return { data: null, approxBytes: 0 };
    const decoded = decodeElectronicCachePayload(record.payload);
    if (!decoded) {
      try {
        await storeBackend.deleteElectronicCache?.(key);
        if (record.projectId) {
          await syncElectronicRegistryBytes(storeBackend, [record.projectId], false);
        }
      } catch {
        // Ignore corrupt entry delete errors
      }
      return { data: null, approxBytes: 0 };
    }
    // Best-effort LRU touch
    try {
      await storeBackend.putElectronicCache?.({
        ...record,
        lastAccessedAt: now(),
      });
    } catch {
      // Ignore touch failure
    }
    return { data: decoded, approxBytes: record.approxBytes };
  };

  if (!primary || !primary.getElectronicCache) {
    const hit = await readFrom(fallback);
    return {
      data: hit.data,
      approxBytes: hit.approxBytes,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const hit = await readFrom(primary);
    if (hit.data) {
      return {
        data: hit.data,
        approxBytes: hit.approxBytes,
        storageMode: primary.mode,
        warning: null,
      };
    }
    const fallbackHit = await readFrom(fallback);
    return {
      data: fallbackHit.data,
      approxBytes: fallbackHit.approxBytes,
      storageMode: fallbackHit.data ? 'memory' : primary.mode,
      warning: null,
    };
  } catch (err) {
    const fallbackHit = await readFrom(fallback);
    return {
      data: fallbackHit.data,
      approxBytes: fallbackHit.approxBytes,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Invalidate all `electronic_cache` entries whose recorded `sourcePaths` (or key)
 * overlap any path in `changedPaths` (e.g., from `liveFolderSync` modified/removed diff).
 * Supports optional `options.projectId` scoping and updates `ProjectRegistryEntry` byte usage.
 */
export async function invalidateElectronicCacheByPaths(
  changedPaths: readonly string[],
  options?: ProjectStorageOptions,
): Promise<readonly string[]> {
  const normalizedChanged = Array.from(
    new Set(changedPaths.map((p) => normalizeCachePath(p)).filter((p) => p.length > 0)),
  );
  if (normalizedChanged.length === 0) return [];
  const changedSet = new Set(normalizedChanged);

  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const invalidatedKeys = new Set<string>();

  const invalidateInBackend = async (backend: ProjectStorageBackend | null): Promise<void> => {
    if (!backend?.listElectronicCacheMeta || !backend.deleteElectronicCache) return;
    let summaries: readonly ElectronicCacheEntrySummary[];
    try {
      summaries = await backend.listElectronicCacheMeta(options?.projectId);
    } catch {
      return;
    }

    const affectedProjectIds = new Set<string>();
    for (const summary of summaries) {
      if (!isElectronicCacheEntryMatchedByPaths(summary, normalizedChanged, changedSet)) {
        continue;
      }
      try {
        await backend.deleteElectronicCache(summary.key);
        invalidatedKeys.add(summary.key);
        if (summary.projectId) {
          affectedProjectIds.add(summary.projectId);
        }
      } catch {
        // Ignore individual delete failures
      }
    }

    if (affectedProjectIds.size > 0) {
      try {
        await syncElectronicRegistryBytes(backend, affectedProjectIds, false);
      } catch {
        // Ignore registry byte sync failures
      }
    }
  };

  await invalidateInBackend(fallback);
  if (primary && primary !== fallback) {
    await invalidateInBackend(primary);
  }

  return Array.from(invalidatedKeys);
}

