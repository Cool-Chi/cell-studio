import { useCallback, useRef, useState } from 'react';
import { PLATFORM_STORAGE_ADAPTER, type PlatformStorage } from '../platform';

export const PANEL_SECTIONS_STORAGE_KEY = 'cellstudio.panelSections.v1';

export type PanelSectionNamespace = 'display' | 'analysis' | 'electronic';

type PersistedSectionsRoot = Record<string, Record<string, boolean>>;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse and validate the full persisted collapsible-section override map.
 * Corrupt JSON or invalid entries safely degrade to an empty map.
 */
export function readAllPersistedPanelSections(
  storage: PlatformStorage = PLATFORM_STORAGE_ADAPTER,
): PersistedSectionsRoot {
  let raw: string | null = null;
  try {
    raw = storage.getItem(PANEL_SECTIONS_STORAGE_KEY);
  } catch {
    return {};
  }
  if (!raw) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isPlainRecord(parsed)) return {};

  const result: PersistedSectionsRoot = {};
  for (const [namespace, entry] of Object.entries(parsed)) {
    if (!isPlainRecord(entry)) continue;
    const cleanEntry: Record<string, boolean> = {};
    let hasValidEntry = false;
    for (const [key, value] of Object.entries(entry)) {
      if (typeof value === 'boolean') {
        cleanEntry[key] = value;
        hasValidEntry = true;
      }
    }
    if (hasValidEntry) {
      result[namespace] = cleanEntry;
    }
  }
  return result;
}

/**
 * Read persisted manual overrides for a single panel namespace, filtered strictly
 * to known section keys with boolean values.
 */
export function readPersistedSectionOverrides<TKey extends string>(
  namespace: PanelSectionNamespace,
  allowedKeys: readonly TKey[],
  storage: PlatformStorage = PLATFORM_STORAGE_ADAPTER,
): Partial<Record<TKey, boolean>> {
  const root = readAllPersistedPanelSections(storage);
  const sectionMap = root[namespace];
  if (!sectionMap) return {};

  const allowedSet = new Set<string>(allowedKeys);
  const overrides: Partial<Record<TKey, boolean>> = {};
  for (const [key, value] of Object.entries(sectionMap)) {
    if (allowedSet.has(key) && typeof value === 'boolean') {
      overrides[key as TKey] = value;
    }
  }
  return overrides;
}

/**
 * Persist manual overrides for a single panel namespace while preserving sibling
 * namespaces in the shared storage entry.
 */
export function writePersistedSectionOverrides<TKey extends string>(
  namespace: PanelSectionNamespace,
  overrides: Partial<Record<TKey, boolean>>,
  storage: PlatformStorage = PLATFORM_STORAGE_ADAPTER,
): boolean {
  const root = readAllPersistedPanelSections(storage);
  const cleanNamespace: Record<string, boolean> = {};
  let hasEntries = false;

  for (const [key, value] of Object.entries(overrides)) {
    if (typeof value === 'boolean') {
      cleanNamespace[key] = value;
      hasEntries = true;
    }
  }

  if (hasEntries) {
    root[namespace] = cleanNamespace;
  } else {
    delete root[namespace];
  }

  try {
    return storage.setItem(PANEL_SECTIONS_STORAGE_KEY, JSON.stringify(root));
  } catch {
    return false;
  }
}

export interface UsePersistedSectionStateReturn<TKey extends string> {
  readonly overrides: Partial<Record<TKey, boolean>>;
  readonly setSection: (key: TKey, expanded: boolean) => void;
  readonly toggleSection: (key: TKey, fallbackExpanded: boolean) => void;
  readonly setMany: (patch: Partial<Record<TKey, boolean>>) => void;
}

/**
 * Persist only user-toggled collapsible section overrides per panel namespace
 * through `PLATFORM_STORAGE_ADAPTER` (ADR-068 StrictMode pure state updates:
 * zero storage writes inside React `setState` updaters).
 *
 * Untouched sections remain `undefined` in `overrides` so each panel preserves
 * its smart contextual defaults.
 */
export function usePersistedSectionState<TKey extends string>(
  namespace: PanelSectionNamespace,
  allowedKeys: readonly TKey[],
  storage: PlatformStorage = PLATFORM_STORAGE_ADAPTER,
): UsePersistedSectionStateReturn<TKey> {
  const storageRef = useRef<PlatformStorage>(storage);
  storageRef.current = storage;

  const [overrides, setOverrides] = useState<Partial<Record<TKey, boolean>>>(() =>
    readPersistedSectionOverrides(namespace, allowedKeys, storage),
  );
  const overridesRef = useRef<Partial<Record<TKey, boolean>>>(overrides);
  overridesRef.current = overrides;

  const commitOverrides = useCallback(
    (next: Partial<Record<TKey, boolean>>) => {
      overridesRef.current = next;
      setOverrides(next);
      writePersistedSectionOverrides(namespace, next, storageRef.current);
    },
    [namespace],
  );

  const setSection = useCallback(
    (key: TKey, expanded: boolean) => {
      const prev = overridesRef.current;
      if (prev[key] === expanded) return;
      commitOverrides({ ...prev, [key]: expanded });
    },
    [commitOverrides],
  );

  const toggleSection = useCallback(
    (key: TKey, fallbackExpanded: boolean) => {
      const prev = overridesRef.current;
      const current = prev[key] ?? fallbackExpanded;
      commitOverrides({ ...prev, [key]: !current });
    },
    [commitOverrides],
  );

  const setMany = useCallback(
    (patch: Partial<Record<TKey, boolean>>) => {
      const prev = overridesRef.current;
      const next: Partial<Record<TKey, boolean>> = { ...prev };
      let changed = false;
      for (const [key, value] of Object.entries(patch) as [TKey, boolean | undefined][]) {
        if (typeof value === 'boolean' && next[key] !== value) {
          next[key] = value;
          changed = true;
        }
      }
      if (!changed) return;
      commitOverrides(next);
    },
    [commitOverrides],
  );

  return {
    overrides,
    setSection,
    toggleSection,
    setMany,
  };
}
