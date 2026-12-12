/**
 * Binary parsed electronic structure cache operations (`electronic_cache` store)
 * with strict quota governance:
 * - Single-entry cap: 30 MB
 * - Cumulative cap: 80 MB
 * - Dynamic remaining-quota cap: 25% of free browser storage with LRU eviction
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
  computeEffectiveBudgetFromEstimate,
  isElectronicCacheEntryMatchedByPaths,
  isQuotaExceededError,
  normalizeCachePath,
  selectElectronicLruEvictions,
} from './cachePolicy';
import { resolveFallbackBackend, resolvePrimaryBackend } from './idbConnection';
import {
  MAX_ELECTRONIC_CACHE_ENTRY_BYTES,
  MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO,
  MAX_ELECTRONIC_CACHE_TOTAL_BYTES,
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

/**
 * Compute the effective byte budget for `electronic_cache`:
 * `min(maxTotalElectronicBytes (80 MB), floor(remainingQuota * freeSpaceRatio (25%)))`.
 */
export async function computeEffectiveElectronicCacheBudget(
  options?: ElectronicCacheOptions,
): Promise<number> {
  const maxTotal =
    options?.maxTotalElectronicBytes ?? MAX_ELECTRONIC_CACHE_TOTAL_BYTES;
  const freeSpaceRatio =
    options?.freeSpaceRatio ?? MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO;

  let estimate: StorageEstimateLike | null | undefined = null;
  try {
    estimate = options?.estimateStorage
      ? await options.estimateStorage()
      : await queryDefaultStorageEstimate();
  } catch {
    estimate = null;
  }

  return computeEffectiveBudgetFromEstimate(estimate, maxTotal, freeSpaceRatio);
}

/**
 * Persist a compact parsed electronic structure payload into the `electronic_cache`
 * store with per-entry (30 MB), total (80 MB), remaining-quota (25%), and LRU eviction caps.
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

  const record: ElectronicCacheRecord = {
    key,
    payload,
    approxBytes,
    lastAccessedAt: timestamp,
    savedAt: payload.savedAt,
    ...(normalizedSourcePaths && normalizedSourcePaths.length > 0
      ? { sourcePaths: normalizedSourcePaths }
      : {}),
  };

  const evictAndWrite = async (
    storeBackend: ProjectStorageBackend,
  ): Promise<string[]> => {
    const existing = (await storeBackend.listElectronicCacheMeta?.()) ?? [];
    const keysToEvict = selectElectronicLruEvictions(
      existing,
      key,
      approxBytes,
      effectiveBudgetBytes,
    );

    for (const evictKey of keysToEvict) {
      await storeBackend.deleteElectronicCache?.(evictKey);
    }

    await storeBackend.putElectronicCache?.(record);
    return keysToEvict;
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
      // Best-effort emergency clear + retry once before degrading cleanly
      try {
        await primary.clearElectronicCache?.();
        await primary.putElectronicCache?.(record);
        return {
          saved: true,
          approxBytes,
          evictedKeys: [],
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
 * Returns the deduplicated list of invalidated cache keys.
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
      summaries = await backend.listElectronicCacheMeta();
    } catch {
      return;
    }

    for (const summary of summaries) {
      if (!isElectronicCacheEntryMatchedByPaths(summary, normalizedChanged, changedSet)) {
        continue;
      }
      try {
        await backend.deleteElectronicCache(summary.key);
        invalidatedKeys.add(summary.key);
      } catch {
        // Ignore individual delete failures
      }
    }
  };

  await invalidateInBackend(fallback);
  if (primary && primary !== fallback) {
    await invalidateInBackend(primary);
  }

  return Array.from(invalidatedKeys);
}
