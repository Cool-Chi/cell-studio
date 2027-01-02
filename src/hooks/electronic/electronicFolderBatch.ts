/**
 * Pure TypeScript headless batch folder scanner & lazy per-tab file reader for
 * multi-subdirectory electronic structure imports (Phase 2 / ADR-088).
 *
 * Key invariants:
 * - Strictly zero React, DOM, Three.js, Node.js, or WASM imports (ADR-067).
 * - Transient `ProjectIndex` lives solely in memory during planning and is NEVER
 *   persisted to IndexedDB `projects`/`handles` stores or mutated into the 3D project tree.
 * - Preserves `ADR-075` (0 `getFile()` calls on `WAVECAR` during scan & initial band/DOS hydration)
 *   and `OUTCAR` 256 KB tail-only reads.
 */
import {
  buildElectronicGroups,
  collectFilesFromEntries,
  collectFilesFromList,
  deriveFolderProjectName,
  findProjectNodeById,
  normalizeArchivePath,
  openHandleFile,
  openHandleFileStreamWithMeta,
  readHandleFileTailTextWithMeta,
  readHandleFileTextWithMeta,
  resolveElectronicBundleForGroup,
  scanDirectoryHandle,
  scanProjectFiles,
  type CollectedFolderFile,
  type ElectronicGroup,
  type FileSystemDirectoryHandleLike,
  type FileSystemEntryLike,
  type ProjectFileEntry,
  type ProjectIndex,
  type ProjectTreeNode,
  type RawProjectFileInput,
  type ResolvedElectronicBundle,
} from '../../project';
import type {
  OpenProjectBinarySourceResult,
  OpenProjectFileStreamResult,
  OpenProjectWorkerPayloadResult,
  ReadNodeFileTextResult,
} from '../project/projectWorkspaceTypes';
import { readBrowserFileTailText, stripBom } from './electronicLoadHelpers';
import {
  OUTCAR_TAIL_BYTES,
  STANDALONE_FILE_CHUNK_BYTES,
  type ElectronicFolderInput,
  type ElectronicFolderTabSource,
} from './electronicWorkspaceTypes';

export interface PlannedElectronicFolderTab {
  readonly group: ElectronicGroup;
  readonly bundle: ResolvedElectronicBundle;
  readonly tabSource: ElectronicFolderTabSource;
}

export type PlanElectronicFolderBatchResult =
  | {
      readonly status: 'ready';
      readonly rootName: string;
      readonly usedAuxiliaryFallback: boolean;
      readonly items: readonly PlannedElectronicFolderTab[];
    }
  | {
      readonly status: 'vasprun-only';
      readonly rootName: string;
      readonly vasprunCount: number;
    }
  | {
      readonly status: 'empty';
      readonly rootName: string;
    };

const VASPRUN_BASENAME_RE = /^vasprun\.xml$/i;

function getBasename(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const slashIdx = normalized.lastIndexOf('/');
  return slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
}

function countVasprunXmlFiles(paths: readonly string[]): number {
  let count = 0;
  for (const p of paths) {
    if (VASPRUN_BASENAME_RE.test(getBasename(p))) {
      count += 1;
    }
  }
  return count;
}

function createMemoryFileByteStream(file: File): AsyncIterable<Uint8Array> {
  return (async function* () {
    if (typeof file.stream === 'function') {
      const reader = file.stream().getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            yield value;
          }
        }
      } finally {
        try {
          await reader.cancel();
        } catch {
          // Ignore secondary cancel failures when stream already closed
        }
        reader.releaseLock();
      }
      return;
    }
    for (let offset = 0; offset < file.size; offset += STANDALONE_FILE_CHUNK_BYTES) {
      const end = Math.min(file.size, offset + STANDALONE_FILE_CHUNK_BYTES);
      const buf = await file.slice(offset, end).arrayBuffer();
      if (buf.byteLength > 0) {
        yield new Uint8Array(buf);
      }
    }
  })();
}

function collectBundleFileEntries(bundle: ResolvedElectronicBundle): ProjectFileEntry[] {
  const entries: ProjectFileEntry[] = [];
  const seen = new Set<string>();
  const add = (entry: ProjectFileEntry | null | undefined): void => {
    if (!entry) return;
    if (seen.has(entry.relativePath)) return;
    seen.add(entry.relativePath);
    entries.push(entry);
  };

  add(bundle.eigenval?.entry);
  add(bundle.procar?.entry);
  add(bundle.kpoints?.entry);
  add(bundle.doscar?.entry);
  add(bundle.wavecar?.entry);
  add(bundle.bandStructureFile?.entry);
  add(bundle.dosStructureFile?.entry);
  add(bundle.primaryFermiCandidate?.source.entry);
  for (const candidate of bundle.fermiCandidates) {
    add(candidate.source.entry);
  }
  for (const paired of bundle.pairedFiles) {
    add(paired.entry);
  }

  return entries;
}

function makeUniqueRootPrefix(rawName: string, usedPrefixes: Set<string>): string {
  const base = rawName.trim().replace(/[\\/]+/g, '_') || 'folder';
  let candidate = base;
  let suffix = 2;
  while (usedPrefixes.has(candidate)) {
    candidate = `${base}_${suffix++}`;
  }
  usedPrefixes.add(candidate);
  return candidate;
}

type DirectoryHandleLookup = (sourcePath: string) => {
  readonly dirHandle: FileSystemDirectoryHandleLike;
  readonly localSourcePath: string;
} | null;

function makeSyntheticBundleNode(bundle: ResolvedElectronicBundle): ProjectTreeNode {
  return {
    id: bundle.targetNodeId,
    name: bundle.groupName,
    relativePath: bundle.groupName,
    isCalculation: true,
    calculation: null,
    children: [],
    descendantCalculationCount: 1,
  };
}

function buildBundleNodeMap(
  tempIndex: ProjectIndex,
  bundle: ResolvedElectronicBundle,
): ReadonlyMap<string, ProjectTreeNode> {
  const map = new Map<string, ProjectTreeNode>();
  const fallbackNode =
    findProjectNodeById(tempIndex.rootNodes, bundle.targetNodeId) ??
    makeSyntheticBundleNode(bundle);

  const registerSource = (
    src: { readonly nodeId: string; readonly entry: ProjectFileEntry } | null | undefined,
  ): void => {
    if (!src) return;
    const node = findProjectNodeById(tempIndex.rootNodes, src.nodeId) ?? fallbackNode;
    map.set(src.entry.relativePath, node);
  };

  registerSource(bundle.eigenval);
  registerSource(bundle.procar);
  registerSource(bundle.kpoints);
  registerSource(bundle.doscar);
  registerSource(bundle.bandStructureFile);
  registerSource(bundle.dosStructureFile);
  registerSource(bundle.wavecar);
  for (const candidate of bundle.fermiCandidates) {
    registerSource(candidate.source);
  }
  for (const paired of bundle.pairedFiles) {
    registerSource(paired);
  }
  return map;
}

function createDirectoryHandleTabSource(
  tempIndex: ProjectIndex,
  group: ElectronicGroup,
  bundle: ResolvedElectronicBundle,
  lookupHandle: DirectoryHandleLookup,
): ElectronicFolderTabSource {
  const entriesByRelPath = new Map<string, ProjectFileEntry>();
  for (const entry of collectBundleFileEntries(bundle)) {
    entriesByRelPath.set(entry.relativePath, entry);
  }
  const nodesByRelPath = buildBundleNodeMap(tempIndex, bundle);
  const fallbackNode =
    findProjectNodeById(tempIndex.rootNodes, bundle.targetNodeId) ??
    makeSyntheticBundleNode(bundle);

  const resolveEntryAndHandle = (
    relativePath?: string,
  ): {
    readonly entry: ProjectFileEntry;
    readonly node: ProjectTreeNode;
    readonly dirHandle: FileSystemDirectoryHandleLike;
    readonly localSourcePath: string;
  } | null => {
    if (!relativePath) return null;
    const entry = entriesByRelPath.get(relativePath);
    if (!entry) return null;
    const sourcePath = entry.sourcePath || entry.relativePath;
    const resolved = lookupHandle(sourcePath);
    if (!resolved) return null;
    return {
      entry,
      node: nodesByRelPath.get(relativePath) ?? fallbackNode,
      dirHandle: resolved.dirHandle,
      localSourcePath: resolved.localSourcePath,
    };
  };

  const readNodeFileText = async (
    _nodeId: string,
    overrideFilePath?: string,
  ): Promise<ReadNodeFileTextResult> => {
    const resolved = resolveEntryAndHandle(overrideFilePath);
    if (!resolved) {
      return {
        ok: false,
        code: 'file-not-found',
        message: `File "${overrideFilePath ?? ''}" not found in folder batch.`,
      };
    }
    try {
      const readRes = await readHandleFileTextWithMeta(
        { kind: 'directory', handle: resolved.dirHandle },
        resolved.localSourcePath,
      );
      return {
        ok: true,
        text: readRes.text,
        node: resolved.node,
        fileEntry: {
          ...resolved.entry,
          size: readRes.size,
          sizeKnown: true,
          ...(readRes.lastModified !== undefined ? { lastModified: readRes.lastModified } : {}),
        },
      };
    } catch (err) {
      return {
        ok: false,
        code: 'read-failed',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  };

  const readProjectFileTailText = async (
    _nodeId: string,
    fileRelativePath: string,
    tailBytes: number = OUTCAR_TAIL_BYTES,
  ): Promise<ReadNodeFileTextResult> => {
    const resolved = resolveEntryAndHandle(fileRelativePath);
    if (!resolved) {
      return {
        ok: false,
        code: 'file-not-found',
        message: `File "${fileRelativePath}" not found in folder batch.`,
      };
    }
    try {
      const readRes = await readHandleFileTailTextWithMeta(
        { kind: 'directory', handle: resolved.dirHandle },
        resolved.localSourcePath,
        tailBytes,
      );
      return {
        ok: true,
        text: readRes.text,
        node: resolved.node,
        fileEntry: {
          ...resolved.entry,
          size: readRes.size,
          sizeKnown: true,
          ...(readRes.lastModified !== undefined ? { lastModified: readRes.lastModified } : {}),
        },
      };
    } catch (err) {
      return {
        ok: false,
        code: 'read-failed',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  };

  const openProjectFileStream = async (
    _nodeId: string,
    fileRelativePath: string,
  ): Promise<OpenProjectFileStreamResult> => {
    const resolved = resolveEntryAndHandle(fileRelativePath);
    if (!resolved) {
      return {
        ok: false,
        code: 'file-not-found',
        message: `File "${fileRelativePath}" not found in folder batch.`,
      };
    }
    try {
      const streamRes = await openHandleFileStreamWithMeta(
        { kind: 'directory', handle: resolved.dirHandle },
        resolved.localSourcePath,
        STANDALONE_FILE_CHUNK_BYTES,
      );
      return {
        ok: true,
        stream: streamRes.stream,
        totalBytes: streamRes.totalBytes ?? 0,
        node: resolved.node,
        fileEntry: {
          ...resolved.entry,
          size: streamRes.totalBytes ?? resolved.entry.size,
          sizeKnown: streamRes.totalBytes !== null,
          ...(streamRes.lastModified !== undefined
            ? { lastModified: streamRes.lastModified }
            : {}),
        },
      };
    } catch (err) {
      return {
        ok: false,
        code: 'read-failed',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  };

  const openWavecarBinarySource = async (
    wavecarRelativePath?: string | null,
  ): Promise<OpenProjectBinarySourceResult> => {
    const targetPath = wavecarRelativePath || bundle.wavecar?.entry.relativePath;
    const resolved = resolveEntryAndHandle(targetPath ?? undefined);
    if (!resolved) {
      return {
        ok: false,
        reason: 'not-found',
        message: `WAVECAR "${targetPath ?? ''}" not found in folder batch.`,
      };
    }
    try {
      // ADR-075: getFile() is deferred strictly until band unfolding actually runs.
      const file = await openHandleFile(resolved.dirHandle, resolved.localSourcePath);
      return {
        ok: true,
        kind: 'file',
        file: file as File,
        size: file.size,
        node: resolved.node,
        fileEntry: {
          ...resolved.entry,
          size: file.size,
          sizeKnown: true,
          ...(Number.isFinite(file.lastModified) ? { lastModified: file.lastModified } : {}),
        },
      };
    } catch (err) {
      return {
        ok: false,
        reason: 'read-error',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  };

  const openProjectWorkerPayload = async (
    _nodeId: string,
    fileRelativePath: string,
  ): Promise<OpenProjectWorkerPayloadResult> => {
    const resolved = resolveEntryAndHandle(fileRelativePath);
    if (!resolved) {
      return {
        ok: false,
        code: 'file-not-found',
        message: `File "${fileRelativePath}" not found in folder batch.`,
      };
    }
    try {
      const file = await openHandleFile(resolved.dirHandle, resolved.localSourcePath);
      const safeSize = Number.isFinite(file.size) && file.size >= 0 ? file.size : 0;
      const safeLastModified =
        Number.isFinite(file.lastModified) && file.lastModified >= 0
          ? file.lastModified
          : undefined;
      return {
        ok: true,
        payload: {
          kind: 'blob',
          blob: file as unknown as Blob,
          totalBytes: safeSize,
        },
        node: resolved.node,
        fileEntry: {
          ...resolved.entry,
          size: safeSize,
          sizeKnown: true,
          ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
        },
      };
    } catch (err) {
      return {
        ok: false,
        code: 'read-failed',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  };

  return {
    group,
    bundle,
    readNodeFileText,
    readProjectFileTailText,
    openProjectFileStream,
    openProjectWorkerPayload,
    openWavecarBinarySource,
  };
}

function createMemoryFilesTabSource(
  tempIndex: ProjectIndex,
  group: ElectronicGroup,
  bundle: ResolvedElectronicBundle,
  allFilesBySourcePath: ReadonlyMap<string, File>,
): ElectronicFolderTabSource {
  // Retain ONLY the File references needed by this specific tab's bundle so closing
  // a tab immediately releases its memory references for GC.
  const entriesByRelPath = new Map<string, ProjectFileEntry>();
  const tabFilesByRelPath = new Map<string, File>();
  const nodesByRelPath = buildBundleNodeMap(tempIndex, bundle);
  const fallbackNode =
    findProjectNodeById(tempIndex.rootNodes, bundle.targetNodeId) ??
    makeSyntheticBundleNode(bundle);

  for (const entry of collectBundleFileEntries(bundle)) {
    entriesByRelPath.set(entry.relativePath, entry);
    const sourceKey = entry.sourcePath || entry.relativePath;
    const file =
      allFilesBySourcePath.get(sourceKey) ?? allFilesBySourcePath.get(entry.relativePath);
    if (file) {
      tabFilesByRelPath.set(entry.relativePath, file);
    }
  }

  const readNodeFileText = async (
    _nodeId: string,
    overrideFilePath?: string,
  ): Promise<ReadNodeFileTextResult> => {
    if (!overrideFilePath) {
      return { ok: false, code: 'file-not-found', message: 'Missing file path.' };
    }
    const entry = entriesByRelPath.get(overrideFilePath);
    const file = tabFilesByRelPath.get(overrideFilePath);
    if (!entry || !file) {
      return {
        ok: false,
        code: 'file-not-found',
        message: `File "${overrideFilePath}" not found in folder batch.`,
      };
    }
    try {
      const text = stripBom(await file.text());
      return {
        ok: true,
        text,
        node: nodesByRelPath.get(overrideFilePath) ?? fallbackNode,
        fileEntry: {
          ...entry,
          size: file.size,
          sizeKnown: true,
          ...(Number.isFinite(file.lastModified) ? { lastModified: file.lastModified } : {}),
        },
      };
    } catch (err) {
      return {
        ok: false,
        code: 'read-failed',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  };

  const readProjectFileTailText = async (
    _nodeId: string,
    fileRelativePath: string,
    tailBytes: number = OUTCAR_TAIL_BYTES,
  ): Promise<ReadNodeFileTextResult> => {
    const entry = entriesByRelPath.get(fileRelativePath);
    const file = tabFilesByRelPath.get(fileRelativePath);
    if (!entry || !file) {
      return {
        ok: false,
        code: 'file-not-found',
        message: `File "${fileRelativePath}" not found in folder batch.`,
      };
    }
    try {
      const text = await readBrowserFileTailText(file, tailBytes);
      return {
        ok: true,
        text,
        node: nodesByRelPath.get(fileRelativePath) ?? fallbackNode,
        fileEntry: {
          ...entry,
          size: file.size,
          sizeKnown: true,
          ...(Number.isFinite(file.lastModified) ? { lastModified: file.lastModified } : {}),
        },
      };
    } catch (err) {
      return {
        ok: false,
        code: 'read-failed',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  };

  const openProjectFileStream = async (
    _nodeId: string,
    fileRelativePath: string,
  ): Promise<OpenProjectFileStreamResult> => {
    const entry = entriesByRelPath.get(fileRelativePath);
    const file = tabFilesByRelPath.get(fileRelativePath);
    if (!entry || !file) {
      return {
        ok: false,
        code: 'file-not-found',
        message: `File "${fileRelativePath}" not found in folder batch.`,
      };
    }
    return {
      ok: true,
      stream: createMemoryFileByteStream(file),
      totalBytes: file.size,
      node: nodesByRelPath.get(fileRelativePath) ?? fallbackNode,
      fileEntry: {
        ...entry,
        size: file.size,
        sizeKnown: true,
        ...(Number.isFinite(file.lastModified) ? { lastModified: file.lastModified } : {}),
      },
    };
  };

  const openWavecarBinarySource = async (
    wavecarRelativePath?: string | null,
  ): Promise<OpenProjectBinarySourceResult> => {
    const targetPath = wavecarRelativePath || bundle.wavecar?.entry.relativePath;
    if (!targetPath) {
      return {
        ok: false,
        reason: 'not-found',
        message: 'WAVECAR not found in folder batch.',
      };
    }
    const entry = entriesByRelPath.get(targetPath);
    const file = tabFilesByRelPath.get(targetPath);
    if (!entry || !file) {
      return {
        ok: false,
        reason: 'not-found',
        message: `WAVECAR "${targetPath}" not found in folder batch.`,
      };
    }
    return {
      ok: true,
      kind: 'file',
      file,
      size: file.size,
      node: nodesByRelPath.get(targetPath) ?? fallbackNode,
      fileEntry: {
        ...entry,
        size: file.size,
        sizeKnown: true,
        ...(Number.isFinite(file.lastModified) ? { lastModified: file.lastModified } : {}),
      },
    };
  };

  const openProjectWorkerPayload = async (
    _nodeId: string,
    fileRelativePath: string,
  ): Promise<OpenProjectWorkerPayloadResult> => {
    const entry = entriesByRelPath.get(fileRelativePath);
    const file = tabFilesByRelPath.get(fileRelativePath);
    if (!entry || !file) {
      return {
        ok: false,
        code: 'file-not-found',
        message: `File "${fileRelativePath}" not found in folder batch.`,
      };
    }
    return {
      ok: true,
      payload: {
        kind: 'blob',
        blob: file,
        totalBytes: file.size,
      },
      node: nodesByRelPath.get(fileRelativePath) ?? fallbackNode,
      fileEntry: {
        ...entry,
        size: file.size,
        sizeKnown: true,
        ...(Number.isFinite(file.lastModified) ? { lastModified: file.lastModified } : {}),
      },
    };
  };

  return {
    group,
    bundle,
    readNodeFileText,
    readProjectFileTailText,
    openProjectFileStream,
    openProjectWorkerPayload,
    openWavecarBinarySource,
  };
}

function selectBatchElectronicGroups(
  tempIndex: ProjectIndex,
): {
  readonly groups: readonly ElectronicGroup[];
  readonly usedAuxiliaryFallback: boolean;
} {
  const allGroups = buildElectronicGroups(tempIndex);
  const primaryGroups = allGroups.filter((group) => group.tier === 'primary');
  if (primaryGroups.length > 0) {
    return { groups: primaryGroups, usedAuxiliaryFallback: false };
  }
  const auxiliaryGroups = allGroups.filter((group) => group.tier === 'auxiliary');
  return { groups: auxiliaryGroups, usedAuxiliaryFallback: auxiliaryGroups.length > 0 };
}

function resolveBatchBundles(
  tempIndex: ProjectIndex,
  candidateGroups: readonly ElectronicGroup[],
): Array<{ readonly group: ElectronicGroup; readonly bundle: ResolvedElectronicBundle }> {
  const resolved: Array<{
    readonly group: ElectronicGroup;
    readonly bundle: ResolvedElectronicBundle;
  }> = [];
  for (const group of candidateGroups) {
    const bundle = resolveElectronicBundleForGroup(tempIndex, group);
    if (bundle && (bundle.hasBand || bundle.hasDos)) {
      resolved.push({ group, bundle });
    }
  }
  return resolved;
}

/**
 * Normalizes any supported folder input (`FileSystemDirectoryHandle`, multi-handle drop,
 * `FileList` / `File[]` with `webkitRelativePath`, or `FileSystemEntry[]`) into a
 * transient in-memory `ProjectIndex`, reuses `buildElectronicGroups` +
 * `resolveElectronicBundleForGroup`, and outputs an ordered batch-open plan with
 * zero eager file parsing and zero IndexedDB/3D project tree side effects.
 */
export async function planElectronicFolderBatch(
  input: ElectronicFolderInput,
): Promise<PlanElectronicFolderBatchResult> {
  if (input.kind === 'directory-handles') {
    const handles = input.handles.filter(
      (handle): handle is FileSystemDirectoryHandleLike => Boolean(handle && handle.kind === 'directory'),
    );
    if (handles.length === 0) {
      return { status: 'empty', rootName: 'Folder' };
    }

    let tempIndex: ProjectIndex;
    let rawPaths: string[];
    let rootName: string;
    let lookupHandle: DirectoryHandleLookup;

    if (handles.length === 1) {
      const singleHandle = handles[0]!;
      rootName = singleHandle.name || 'Folder';
      const scanned = await scanDirectoryHandle(singleHandle, {
        projectName: rootName,
      });
      tempIndex = scanned.index;
      rawPaths = scanned.rawFiles.map((item) => item.path);
      lookupHandle = (sourcePath: string) => ({
        dirHandle: singleHandle,
        localSourcePath: sourcePath,
      });
    } else {
      rootName = handles.map((h) => h.name || 'Folder').join(', ');
      const usedPrefixes = new Set<string>();
      const handleByPrefix = new Map<string, FileSystemDirectoryHandleLike>();
      const combinedRawFiles: RawProjectFileInput[] = [];
      rawPaths = [];

      for (const handle of handles) {
        const prefix = makeUniqueRootPrefix(handle.name || 'Folder', usedPrefixes);
        handleByPrefix.set(prefix, handle);
        const scanned = await scanDirectoryHandle(handle, {
          projectName: prefix,
        });
        for (const rawFile of scanned.rawFiles) {
          const prefixedPath = normalizeArchivePath(`${prefix}/${rawFile.path}`);
          if (!prefixedPath) continue;
          rawPaths.push(prefixedPath);
          combinedRawFiles.push({
            ...rawFile,
            path: prefixedPath,
          });
        }
      }

      tempIndex = scanProjectFiles(combinedRawFiles, {
        projectName: rootName,
        sourceType: 'folder',
      });
      lookupHandle = (sourcePath: string) => {
        const normalized = normalizeArchivePath(sourcePath) ?? sourcePath;
        const slashIdx = normalized.indexOf('/');
        if (slashIdx <= 0) return null;
        const prefix = normalized.slice(0, slashIdx);
        const localSourcePath = normalized.slice(slashIdx + 1);
        const dirHandle = handleByPrefix.get(prefix);
        if (!dirHandle || !localSourcePath) return null;
        return { dirHandle, localSourcePath };
      };
    }

    const { groups, usedAuxiliaryFallback } = selectBatchElectronicGroups(tempIndex);
    const validPairs = resolveBatchBundles(tempIndex, groups);
    if (validPairs.length === 0) {
      const vasprunCount = countVasprunXmlFiles(rawPaths);
      if (vasprunCount > 0) {
        return { status: 'vasprun-only', rootName, vasprunCount };
      }
      return { status: 'empty', rootName };
    }

    const items: PlannedElectronicFolderTab[] = validPairs.map(({ group, bundle }) => ({
      group,
      bundle,
      tabSource: createDirectoryHandleTabSource(tempIndex, group, bundle, lookupHandle),
    }));

    return {
      status: 'ready',
      rootName,
      usedAuxiliaryFallback,
      items,
    };
  }

  const collected: CollectedFolderFile[] =
    input.kind === 'entries'
      ? await collectFilesFromEntries(input.entries as readonly FileSystemEntryLike[])
      : collectFilesFromList(input.files);

  const rootName = deriveFolderProjectName(collected);
  if (collected.length === 0) {
    return { status: 'empty', rootName };
  }

  const rawInputs: RawProjectFileInput[] = collected.map((item) => ({
    path: item.sourcePath,
    size: item.file.size,
    sizeKnown: true,
    ...(Number.isFinite(item.file.lastModified)
      ? { lastModified: item.file.lastModified }
      : {}),
  }));
  const tempIndex = scanProjectFiles(rawInputs, {
    projectName: rootName,
    sourceType: 'folder',
  });

  const { groups, usedAuxiliaryFallback } = selectBatchElectronicGroups(tempIndex);
  const validPairs = resolveBatchBundles(tempIndex, groups);
  if (validPairs.length === 0) {
    const vasprunCount = countVasprunXmlFiles(collected.map((item) => item.sourcePath));
    if (vasprunCount > 0) {
      return { status: 'vasprun-only', rootName, vasprunCount };
    }
    return { status: 'empty', rootName };
  }

  const allFilesBySourcePath = new Map<string, File>();
  for (const item of collected) {
    allFilesBySourcePath.set(item.sourcePath, item.file);
  }

  const items: PlannedElectronicFolderTab[] = validPairs.map(({ group, bundle }) => ({
    group,
    bundle,
    tabSource: createMemoryFilesTabSource(tempIndex, group, bundle, allFilesBySourcePath),
  }));

  return {
    status: 'ready',
    rootName,
    usedAuxiliaryFallback,
    items,
  };
}
