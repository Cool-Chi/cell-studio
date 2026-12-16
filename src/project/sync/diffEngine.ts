/**
 * Pure headless snapshot diffing, FileSystemObserver blacklist path filtering,
 * and non-disruptive active-resource staleness detection.
 *
 * Headless purity guarantee: zero DOM, FileSystemObserver host, handle API,
 * React, Three.js, or WASM dependencies.
 */
import type { FileSystemChangeRecordLike } from '../../platform/webTypes';
import {
  collectCalculationNodes,
  isBlacklistedDirSegment,
  isIgnoredLargeVaspFile,
  isIgnoredNoiseFile,
  isWavecarFile,
} from '../projectScanner';
import type { ProjectIndex } from '../types';
import { normalizeArchivePath } from '../zipReader';
import type {
  ActiveResourceWatchContext,
  ProjectFileFingerprint,
  ProjectSnapshotDiff,
  ProjectSnapshotInput,
  StaleActiveResource,
} from './syncTypes';

export interface ObserverBatchClassification {
  readonly hasErrorOrUnknown: boolean;
  readonly hasRelevantChange: boolean;
  readonly changedPaths: readonly string[];
}

export function buildRelativeToSourcePathMap(index: ProjectIndex | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!index) return map;
  for (const node of collectCalculationNodes(index.rootNodes)) {
    const bundle = node.calculation;
    if (!bundle) continue;
    for (const file of bundle.files) {
      if (!map.has(file.relativePath)) {
        map.set(file.relativePath, file.sourcePath);
      }
    }
    if (bundle.wavecarFile && !map.has(bundle.wavecarFile.relativePath)) {
      map.set(bundle.wavecarFile.relativePath, bundle.wavecarFile.sourcePath);
    }
  }
  return map;
}

function isIgnoredPathComponents(components: readonly string[] | null | undefined): boolean {
  if (!components || components.length === 0) return false;
  for (const segment of components) {
    if (isBlacklistedDirSegment(segment)) {
      return true;
    }
  }
  const leaf = components[components.length - 1];
  if (!leaf) return false;
  if (isWavecarFile(leaf)) return false;
  return isIgnoredNoiseFile(leaf) || isIgnoredLargeVaspFile(leaf);
}

/**
 * Return `true` when a `FileSystemObserver` change record refers exclusively to
 * blacklisted directories (`.git`, `node_modules`, `__MACOSX`), OS noise, or ignored
 * giant VASP binary files (`CHGCAR`, `AECCAR*`, `LOCPOT`, etc.).
 * `WAVECAR` is explicitly passed through so disk overwrites invalidate `electronic_cache`.
 */
export function isIgnoredObserverRecord(record: FileSystemChangeRecordLike): boolean {
  if (record.type === 'errored' || record.type === 'unknown') {
    return false;
  }
  const targetComponents = record.relativePathComponents;
  if (!targetComponents || targetComponents.length === 0) {
    return false;
  }
  const targetIgnored = isIgnoredPathComponents(targetComponents);
  if (!targetIgnored) return false;

  const movedFrom = record.relativePathMovedFrom;
  if (movedFrom && movedFrom.length > 0) {
    return isIgnoredPathComponents(movedFrom);
  }
  return true;
}

/**
 * Classify a batch of `FileSystemObserver` change records, extracting non-ignored
 * changed paths and detecting `errored`/`unknown` downgrade signals.
 */
export function classifyObserverRecords(
  records: readonly FileSystemChangeRecordLike[],
): ObserverBatchClassification {
  const hasErrorOrUnknown = records.some(
    (record) => record.type === 'errored' || record.type === 'unknown',
  );
  if (hasErrorOrUnknown) {
    return {
      hasErrorOrUnknown: true,
      hasRelevantChange: false,
      changedPaths: [],
    };
  }

  let hasRelevantChange = false;
  const changedPaths: string[] = [];
  for (const record of records) {
    if (isIgnoredObserverRecord(record)) {
      continue;
    }
    hasRelevantChange = true;
    if (record.relativePathComponents && record.relativePathComponents.length > 0) {
      const joined = record.relativePathComponents.join('/');
      const normalized = normalizeArchivePath(joined) ?? joined.trim();
      if (normalized) {
        changedPaths.push(normalized);
      }
    }
    if (record.relativePathMovedFrom && record.relativePathMovedFrom.length > 0) {
      const movedJoined = record.relativePathMovedFrom.join('/');
      const movedNorm = normalizeArchivePath(movedJoined) ?? movedJoined.trim();
      if (movedNorm) {
        changedPaths.push(movedNorm);
      }
    }
  }

  return {
    hasErrorOrUnknown: false,
    hasRelevantChange,
    changedPaths,
  };
}

/**
 * Extract flat `(relativePath, size, sizeKnown, lastModified)` fingerprints from a `ProjectIndex`.
 */
export function collectProjectFileFingerprints(
  index: ProjectIndex | null | undefined,
): ProjectFileFingerprint[] {
  if (!index) return [];
  const fingerprints: ProjectFileFingerprint[] = [];
  const seen = new Set<string>();
  const calcNodes = collectCalculationNodes(index.rootNodes);

  for (const node of calcNodes) {
    const bundle = node.calculation;
    if (!bundle) continue;
    for (const file of bundle.files) {
      if (seen.has(file.relativePath)) continue;
      seen.add(file.relativePath);
      fingerprints.push({
        relativePath: file.relativePath,
        size: file.size,
        ...(file.sizeKnown !== undefined ? { sizeKnown: file.sizeKnown } : {}),
        ...(file.lastModified !== undefined ? { lastModified: file.lastModified } : {}),
      });
    }
    if (bundle.wavecarFile && !seen.has(bundle.wavecarFile.relativePath)) {
      const wf = bundle.wavecarFile;
      seen.add(wf.relativePath);
      fingerprints.push({
        relativePath: wf.relativePath,
        size: wf.size,
        ...(wf.sizeKnown !== undefined ? { sizeKnown: wf.sizeKnown } : {}),
        ...(wf.lastModified !== undefined ? { lastModified: wf.lastModified } : {}),
      });
    }
  }

  return fingerprints;
}

export function toFingerprintMap(
  input: ProjectSnapshotInput | null | undefined,
): Map<string, ProjectFileFingerprint> {
  const map = new Map<string, ProjectFileFingerprint>();
  if (!input) return map;

  const list: readonly ProjectFileFingerprint[] = Array.isArray(input)
    ? input
    : collectProjectFileFingerprints(input as ProjectIndex);

  for (const item of list) {
    const normalized = normalizeArchivePath(item.relativePath) ?? item.relativePath.trim();
    if (!normalized) continue;
    map.set(normalized, {
      relativePath: normalized,
      size: item.size,
      ...(item.sizeKnown !== undefined ? { sizeKnown: item.sizeKnown } : {}),
      ...(item.lastModified !== undefined ? { lastModified: item.lastModified } : {}),
    });
  }
  return map;
}

/**
 * Pure snapshot diff comparing two project file snapshots by `(relativePath, size, lastModified)`.
 * Entries with `sizeKnown === false` on either side are never flagged as modified, preventing
 * false positives between fast zero-`getFile()` scans and targeted metadata probes.
 */
export function diffProjectSnapshots(
  prevFiles: ProjectSnapshotInput | null | undefined,
  nextFiles: ProjectSnapshotInput | null | undefined,
): ProjectSnapshotDiff {
  const prevMap = toFingerprintMap(prevFiles);
  const nextMap = toFingerprintMap(nextFiles);

  const addedPaths: string[] = [];
  const removedPaths: string[] = [];
  const modifiedPaths: string[] = [];

  for (const [path, nextEntry] of nextMap.entries()) {
    const prevEntry = prevMap.get(path);
    if (!prevEntry) {
      addedPaths.push(path);
      continue;
    }
    if (prevEntry.sizeKnown === false || nextEntry.sizeKnown === false) {
      continue;
    }
    const sizeChanged = prevEntry.size !== nextEntry.size;
    const mtimeChanged =
      prevEntry.lastModified !== undefined &&
      nextEntry.lastModified !== undefined &&
      prevEntry.lastModified !== nextEntry.lastModified;
    if (sizeChanged || mtimeChanged) {
      modifiedPaths.push(path);
    }
  }

  for (const path of prevMap.keys()) {
    if (!nextMap.has(path)) {
      removedPaths.push(path);
    }
  }

  addedPaths.sort();
  removedPaths.sort();
  modifiedPaths.sort();

  return {
    addedPaths,
    removedPaths,
    modifiedPaths,
    hasTreeStructuralChange: addedPaths.length > 0 || removedPaths.length > 0,
  };
}

/**
 * Merge `FileSystemObserver`-reported `WAVECAR` overwrite paths directly into
 * `diff.modifiedPaths` without ever calling `fileHandle.getFile()` on `WAVECAR`.
 * Supports both unwrapped `relativePath` and original `sourcePath` resolution.
 */
export function mergeObserverWavecarChanges(
  diff: ProjectSnapshotDiff,
  observerChangedPaths: ReadonlySet<string> | undefined,
  nextIndex: ProjectIndex | null | undefined,
): ProjectSnapshotDiff {
  if (!observerChangedPaths || observerChangedPaths.size === 0 || !nextIndex) {
    return diff;
  }

  const wavecarPathToRel = new Map<string, string>();
  for (const node of collectCalculationNodes(nextIndex.rootNodes)) {
    const wf = node.calculation?.wavecarFile;
    if (!wf) continue;
    wavecarPathToRel.set(wf.relativePath, wf.relativePath);
    if (wf.sourcePath) {
      wavecarPathToRel.set(wf.sourcePath, wf.relativePath);
    }
  }
  if (wavecarPathToRel.size === 0) {
    return diff;
  }

  const addedSet = new Set(diff.addedPaths);
  const removedSet = new Set(diff.removedPaths);
  const modifiedSet = new Set(diff.modifiedPaths);
  let mutated = false;

  for (const rawPath of observerChangedPaths) {
    const normalized = normalizeArchivePath(rawPath) ?? rawPath.trim();
    if (!normalized || !isWavecarFile(normalized)) continue;
    const relPath = wavecarPathToRel.get(normalized);
    if (!relPath || addedSet.has(relPath) || removedSet.has(relPath) || modifiedSet.has(relPath)) {
      continue;
    }
    modifiedSet.add(relPath);
    mutated = true;
  }

  if (!mutated) {
    return diff;
  }

  const nextModifiedPaths = Array.from(modifiedSet).sort();
  return {
    ...diff,
    modifiedPaths: nextModifiedPaths,
  };
}

/**
 * Return `true` if a `ProjectSnapshotDiff` contains any added, removed, or modified paths.
 */
export function hasSnapshotDiffChanges(diff: ProjectSnapshotDiff): boolean {
  return (
    diff.addedPaths.length > 0 ||
    diff.removedPaths.length > 0 ||
    diff.modifiedPaths.length > 0
  );
}

/**
 * Normalize and deduplicate a dynamic iterable of active project file paths.
 */
export function normalizeActivePaths(
  rawIterable: Iterable<string> | null | undefined,
): string[] {
  if (!rawIterable) return [];
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const rawPath of rawIterable) {
    const normalized = normalizeArchivePath(rawPath) ?? rawPath.trim();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    paths.push(normalized);
  }
  return paths;
}

/**
 * Non-disruptive active-resource staleness detector.
 *
 * Matches `modifiedPaths` and `removedPaths` against the focused 3D structure tab file
 * and the active electronic structure group's source paths. When both targets match
 * simultaneously, prioritizes the currently active view (`electronic` when
 * `activeView === 'electronic'`, otherwise `structure`).
 */
export function detectStaleActiveResource(
  diff: ProjectSnapshotDiff,
  context: ActiveResourceWatchContext,
): StaleActiveResource | null {
  if (diff.modifiedPaths.length === 0 && diff.removedPaths.length === 0) {
    return null;
  }

  const removedSet = new Set<string>(diff.removedPaths);
  const changedSet = new Set<string>([...diff.modifiedPaths, ...diff.removedPaths]);

  let structureHit: StaleActiveResource | null = null;
  if (context.structureFilePath) {
    const normalized =
      normalizeArchivePath(context.structureFilePath) ?? context.structureFilePath.trim();
    if (normalized && changedSet.has(normalized)) {
      structureHit = {
        target: 'structure',
        label:
          context.structureLabel && context.structureLabel.trim().length > 0
            ? context.structureLabel.trim()
            : normalized,
        paths: [normalized],
        isRemoved: removedSet.has(normalized),
      };
    }
  }

  let electronicHit: StaleActiveResource | null = null;
  if (context.electronicSourcePaths && context.electronicSourcePaths.length > 0) {
    const hitPaths: string[] = [];
    const seen = new Set<string>();
    for (const rawPath of context.electronicSourcePaths) {
      const normalized = normalizeArchivePath(rawPath) ?? rawPath.trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      if (changedSet.has(normalized)) {
        hitPaths.push(normalized);
      }
    }
    if (hitPaths.length > 0) {
      hitPaths.sort();
      electronicHit = {
        target: 'electronic',
        label:
          context.electronicLabel && context.electronicLabel.trim().length > 0
            ? context.electronicLabel.trim()
            : hitPaths[0]!,
        paths: hitPaths,
        isRemoved: hitPaths.some((p) => removedSet.has(p)),
      };
    }
  }

  if (structureHit && electronicHit) {
    return context.activeView === 'electronic' ? electronicHit : structureHit;
  }
  return structureHit ?? electronicHit ?? null;
}
