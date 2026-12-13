import type { TranslationKey } from '../../i18n';
import {
  cacheSingleProjectFile,
  extractZipEntryStream,
  extractZipEntryTailText,
  extractZipEntryText,
  findProjectNodeById,
  isContcarName,
  isHandlePermissionError,
  loadCachedProjectFile,
  openHandleFileStreamWithMeta,
  readHandleFileTailTextWithMeta,
  readHandleFileTextWithMeta,
  updatePersistedProjectUiState,
  type HandleFileSource,
  type ProjectFileEntry,
  type ProjectTreeNode,
} from '../../project';
import {
  findFallbackPoscarEntry,
  markNodeEmptyContcarFallback,
  parseStructureFromText,
  stripUtf8Bom,
} from './projectWorkspaceHelpers';
import type {
  LoadNodeStructureErrorCode,
  LoadNodeStructureResult,
  OpenProjectFileStreamResult,
  ProjectLiveSyncController,
  ProjectWorkspaceRefs,
  ProjectWorkspaceRuntimeContext,
  ReadNodeFileTextResult,
} from './projectWorkspaceTypes';

type FileFailure = {
  readonly ok: false;
  readonly code: LoadNodeStructureErrorCode;
  readonly message: string;
};

type FileTargetResolution =
  | { readonly ok: true; readonly node: ProjectTreeNode; readonly fileEntry: ProjectFileEntry }
  | FileFailure;

function resolveCalculationFileTarget(
  refs: ProjectWorkspaceRefs,
  nodeId: string,
  filePath: string | undefined,
  mode: 'structure-or-override' | 'exact-file',
): FileTargetResolution {
  const t = refs.tRef.current;
  const index = refs.projectIndexRef.current;
  if (!index) return { ok: false, code: 'no-project', message: t('runtime.projectNoActive') };

  const node = findProjectNodeById(index.rootNodes, nodeId);
  if (!node || !node.calculation) {
    return { ok: false, code: 'node-not-found', message: t('runtime.projectNodeNotFound', { nodeId }) };
  }

  const targetPath =
    mode === 'structure-or-override' ? filePath ?? node.calculation.primaryStructurePath : filePath;
  if (!targetPath) {
    return {
      ok: false,
      code: 'no-structure-file',
      message: t('runtime.projectNoReadableStructure', { name: node.name }),
    };
  }

  const fileEntry =
    mode === 'structure-or-override'
      ? node.calculation.structureFiles.find((f) => f.relativePath === targetPath) ??
        node.calculation.files.find((f) => f.relativePath === targetPath) ??
        null
      : node.calculation.files.find((f) => f.relativePath === targetPath) ?? null;

  if (!fileEntry) {
    return {
      ok: false,
      code: 'file-not-found',
      message: t('runtime.projectFileNotFound', { path: targetPath, name: node.name }),
    };
  }
  return { ok: true, node, fileEntry };
}

function resolveObservedEntryStat(
  fileEntry: ProjectFileEntry,
  size: number,
  lastModified: number | undefined,
  allowUnknownZeroSize: boolean,
): ProjectFileEntry {
  if (fileEntry.sizeKnown !== false && fileEntry.size === size) return fileEntry;
  return {
    ...fileEntry,
    size,
    sizeKnown: allowUnknownZeroSize ? size > 0 || fileEntry.sizeKnown === true : true,
    ...(lastModified !== undefined ? { lastModified } : {}),
  };
}

function makeReadFailure(
  refs: ProjectWorkspaceRefs,
  err: unknown,
  fallbackKey: TranslationKey,
  fileName: string,
): FileFailure {
  return {
    ok: false,
    code: 'read-failed',
    message: err instanceof Error ? err.message : refs.tRef.current(fallbackKey, { name: fileName }),
  };
}

function makeUncachedFailure(
  refs: ProjectWorkspaceRefs,
  path: string,
  includeDropHint: boolean,
): FileFailure {
  return {
    ok: false,
    code: 'uncached-after-reload',
    message: refs.tRef.current(
      includeDropHint ? 'runtime.projectUncachedReloadOrDrop' : 'runtime.projectUncachedReload',
      { path },
    ),
  };
}

function sliceTailText(text: string, tailBytes: number): string {
  return text.length > tailBytes ? text.slice(text.length - tailBytes) : text;
}

function createSessionFileAsyncStream(file: File): AsyncIterable<Uint8Array> {
  return (async function* () {
    if (typeof file.stream === 'function') {
      const reader = file.stream().getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) yield value;
        }
      } finally {
        try {
          await reader.cancel();
        } catch {
          // Ignore secondary cancel error
        }
        reader.releaseLock();
      }
      return;
    }
    const chunkSize = 256 * 1024;
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      const buf = await file
        .slice(offset, Math.min(file.size, offset + chunkSize))
        .arrayBuffer();
      if (buf.byteLength > 0) yield new Uint8Array(buf);
    }
  })();
}

export interface ProjectFileAccessController {
  readonly readNodeFileText: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<ReadNodeFileTextResult>;
  readonly readProjectFileTailText: (
    nodeId: string,
    fileRelativePath: string,
    tailBytes?: number,
  ) => Promise<ReadNodeFileTextResult>;
  readonly openProjectFileStream: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectFileStreamResult>;
  readonly loadNodeStructure: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<LoadNodeStructureResult>;
}

/**
 * Pure TypeScript coordinator for on-demand project file access, Read-Through
 * structure caching, handle-lazy concurrency-bounded reads, zero-copy streaming,
 * and deferred 0-byte CONTCAR fallback to sibling POSCAR.
 */
export function createProjectFileAccessController(
  ctx: ProjectWorkspaceRuntimeContext,
  liveSync: Pick<ProjectLiveSyncController, 'handlePermissionDowngradeToPrompt'>,
): ProjectFileAccessController {
  const { refs, setters, refreshRegistryAndQuota } = ctx;

  const getScopedStorageOptions = () => {
    const activeId = refs.activeProjectIdRef.current ?? refs.projectIndexRef.current?.id;
    return activeId
      ? { ...refs.storageOptionsRef.current, projectId: activeId }
      : refs.storageOptionsRef.current;
  };

  // Bounded handle read with unified permission-downgrade fallthrough vs hard read-failed error
  const tryHandleAccess = async <TResult>(
    fileName: string,
    fallbackKey: TranslationKey,
    task: (handleSource: HandleFileSource) => Promise<TResult>,
  ): Promise<
    { readonly status: 'hit'; readonly value: TResult } |
    { readonly status: 'fallthrough' } |
    { readonly status: 'error'; readonly failure: FileFailure }
  > => {
    const handleSource = refs.activeHandleSourceRef.current;
    if (!handleSource) return { status: 'fallthrough' };
    try {
      const value = await refs.handleReadLimiterRef.current.run(() => task(handleSource));
      return { status: 'hit', value };
    } catch (err) {
      if (isHandlePermissionError(err)) {
        liveSync.handlePermissionDowngradeToPrompt();
        return { status: 'fallthrough' };
      }
      return { status: 'error', failure: makeReadFailure(refs, err, fallbackKey, fileName) };
    }
  };

  const readNodeFileText = async (
    nodeId: string,
    overrideFilePath?: string,
  ): Promise<ReadNodeFileTextResult> => {
    const resolved = resolveCalculationFileTarget(refs, nodeId, overrideFilePath, 'structure-or-override');
    if (!resolved.ok) return resolved;
    const { node, fileEntry } = resolved;

    // 1. In-memory session cache hit
    const fromMemory = refs.memoryTextCacheRef.current.get(fileEntry.relativePath);
    if (fromMemory !== undefined) return { ok: true, text: fromMemory, node, fileEntry };

    // 2. Live mounted File System Access handle (preferred over IndexedDB, bounded to 4 concurrent reads)
    const handleAttempt = await tryHandleAccess(
      fileEntry.name,
      'runtime.projectReadHandleFailed',
      (handleSource) => readHandleFileTextWithMeta(handleSource, fileEntry.sourcePath),
    );
    if (handleAttempt.status === 'error') return handleAttempt.failure;
    if (handleAttempt.status === 'hit') {
      const { text, size, lastModified } = handleAttempt.value;
      refs.watcherRef.current?.recordKnownFileStat(fileEntry.relativePath, size, lastModified);
      refs.memoryTextCacheRef.current.set(fileEntry.relativePath, text);
      if (fileEntry.role === 'structure') {
        void cacheSingleProjectFile(fileEntry.relativePath, text, getScopedStorageOptions())
          .then((res) => {
            if (res.cached) {
              void refreshRegistryAndQuota(() => !refs.isMountedRef.current);
            }
          })
          .catch(() => {});
      }
      return { ok: true, text, node, fileEntry: resolveObservedEntryStat(fileEntry, size, lastModified, false) };
    }

    // 3. IndexedDB persistent cache hit
    const fromDb = await loadCachedProjectFile(fileEntry.relativePath, getScopedStorageOptions());
    if (fromDb !== null) {
      refs.memoryTextCacheRef.current.set(fileEntry.relativePath, fromDb);
      return { ok: true, text: fromDb, node, fileEntry };
    }

    // 4. On-demand read from current session folder File handle
    const sessionFolderFile = refs.folderFilesBySourcePathRef.current.get(fileEntry.sourcePath);
    if (sessionFolderFile) {
      try {
        const text = stripUtf8Bom(await sessionFolderFile.text());
        refs.memoryTextCacheRef.current.set(fileEntry.relativePath, text);
        return { ok: true, text, node, fileEntry };
      } catch (err) {
        return makeReadFailure(refs, err, 'runtime.projectReadFileFailed', fileEntry.name);
      }
    }

    // 5. On-demand extraction from current session ZIP handle
    const zipSession = refs.activeZipSessionRef.current;
    const zipEntry = zipSession?.entryBySourcePath.get(fileEntry.sourcePath);
    if (zipSession && zipEntry) {
      try {
        const text = await extractZipEntryText(zipSession.file, zipEntry);
        refs.memoryTextCacheRef.current.set(fileEntry.relativePath, text);
        return { ok: true, text, node, fileEntry };
      } catch (err) {
        return makeReadFailure(refs, err, 'runtime.projectExtractZipFailed', fileEntry.name);
      }
    }

    return makeUncachedFailure(refs, fileEntry.relativePath, false);
  };

  const readProjectFileTailText = async (
    nodeId: string,
    fileRelativePath: string,
    tailBytes: number = 256 * 1024,
  ): Promise<ReadNodeFileTextResult> => {
    const resolved = resolveCalculationFileTarget(refs, nodeId, fileRelativePath, 'exact-file');
    if (!resolved.ok) return resolved;
    const { node, fileEntry } = resolved;

    // 1. Live mounted native handle: zero-copy tail slice directly from disk / ZIP
    const handleAttempt = await tryHandleAccess(
      fileEntry.name,
      'runtime.projectReadTailHandleFailed',
      (handleSource) => readHandleFileTailTextWithMeta(handleSource, fileEntry.sourcePath, tailBytes),
    );
    if (handleAttempt.status === 'error') return handleAttempt.failure;
    if (handleAttempt.status === 'hit') {
      const { text, size, lastModified } = handleAttempt.value;
      refs.watcherRef.current?.recordKnownFileStat(fileEntry.relativePath, size, lastModified);
      return { ok: true, text, node, fileEntry: resolveObservedEntryStat(fileEntry, size, lastModified, false) };
    }

    // 2. Check in-memory text cache
    const fromMemory = refs.memoryTextCacheRef.current.get(fileEntry.relativePath);
    if (fromMemory !== undefined) return { ok: true, text: sliceTailText(fromMemory, tailBytes), node, fileEntry };

    // 3. Session folder handle: slice only the final tailBytes
    const sessionFolderFile = refs.folderFilesBySourcePathRef.current.get(fileEntry.sourcePath);
    if (sessionFolderFile) {
      try {
        const start = Math.max(0, sessionFolderFile.size - tailBytes);
        const rawText = await sessionFolderFile.slice(start, sessionFolderFile.size).text();
        return { ok: true, text: stripUtf8Bom(rawText), node, fileEntry };
      } catch (err) {
        return makeReadFailure(refs, err, 'runtime.projectReadTailFailed', fileEntry.name);
      }
    }

    // 4. Session ZIP handle: streaming 256 KB sliding tail window
    const zipSession = refs.activeZipSessionRef.current;
    const zipEntry = zipSession?.entryBySourcePath.get(fileEntry.sourcePath);
    if (zipSession && zipEntry) {
      try {
        const text = await extractZipEntryTailText(zipSession.file, zipEntry, tailBytes);
        return { ok: true, text, node, fileEntry };
      } catch (err) {
        return makeReadFailure(refs, err, 'runtime.projectExtractTailZipFailed', fileEntry.name);
      }
    }

    // 5. Fallback to IndexedDB cache if present
    const fromDb = await loadCachedProjectFile(fileEntry.relativePath, getScopedStorageOptions());
    if (fromDb !== null) return { ok: true, text: sliceTailText(fromDb, tailBytes), node, fileEntry };

    return makeUncachedFailure(refs, fileEntry.relativePath, true);
  };

  const openProjectFileStream = async (
    nodeId: string,
    fileRelativePath: string,
  ): Promise<OpenProjectFileStreamResult> => {
    const resolved = resolveCalculationFileTarget(refs, nodeId, fileRelativePath, 'exact-file');
    if (!resolved.ok) return resolved;
    const { node, fileEntry } = resolved;

    // 1. Live mounted native handle zero-copy stream (single-resolve stream + real totalBytes)
    const handleAttempt = await tryHandleAccess(
      fileEntry.name,
      'runtime.projectStreamHandleFailed',
      async (handleSource) => ({
        kind: handleSource.kind,
        opened: await openHandleFileStreamWithMeta(handleSource, fileEntry.sourcePath),
      }),
    );
    if (handleAttempt.status === 'error') return handleAttempt.failure;
    if (handleAttempt.status === 'hit') {
      const { kind, opened } = handleAttempt.value;
      const totalBytes =
        opened.totalBytes !== null && opened.totalBytes > 0 ? opened.totalBytes : fileEntry.size;
      const observedLastModified = opened.lastModified ?? fileEntry.lastModified;
      if (kind === 'directory' && opened.totalBytes !== null) {
        refs.watcherRef.current?.recordKnownFileStat(
          fileEntry.relativePath,
          opened.totalBytes,
          opened.lastModified,
        );
      }
      return {
        ok: true,
        stream: opened.stream,
        totalBytes,
        node,
        fileEntry: resolveObservedEntryStat(fileEntry, totalBytes, observedLastModified, true),
      };
    }

    // 2. Session folder File stream
    const sessionFolderFile = refs.folderFilesBySourcePathRef.current.get(fileEntry.sourcePath);
    if (sessionFolderFile) {
      return {
        ok: true,
        stream: createSessionFileAsyncStream(sessionFolderFile),
        totalBytes: sessionFolderFile.size,
        node,
        fileEntry,
      };
    }

    // 3. Session ZIP stream
    const zipSession = refs.activeZipSessionRef.current;
    const zipEntry = zipSession?.entryBySourcePath.get(fileEntry.sourcePath);
    if (zipSession && zipEntry) {
      return {
        ok: true,
        stream: extractZipEntryStream(zipSession.file, zipEntry),
        totalBytes: zipEntry.uncompressedSize,
        node,
        fileEntry,
      };
    }

    // 4. Cached text fallback (in-memory or IndexedDB)
    const cachedText =
      refs.memoryTextCacheRef.current.get(fileEntry.relativePath) ??
      (await loadCachedProjectFile(fileEntry.relativePath, getScopedStorageOptions()));
    if (cachedText !== null) {
      const encoded = new TextEncoder().encode(cachedText);
      const singleChunkStream: AsyncIterable<Uint8Array> = (async function* () {
        yield encoded;
      })();
      return { ok: true, stream: singleChunkStream, totalBytes: encoded.byteLength, node, fileEntry };
    }

    return makeUncachedFailure(refs, fileEntry.relativePath, true);
  };

  const loadNodeStructure = async (
    nodeId: string,
    overrideFilePath?: string,
  ): Promise<LoadNodeStructureResult> => {
    const readResult = await readNodeFileText(nodeId, overrideFilePath);
    if (!readResult.ok) return readResult;

    let activeRead = readResult;
    let usedEmptyContcarFallback =
      !overrideFilePath && Boolean(readResult.node.calculation?.emptyContcarFallback);

    // Deferred 0-byte CONTCAR fallback: transparently fall back to sibling POSCAR when CONTCAR is empty.
    if (
      !overrideFilePath &&
      isContcarName(readResult.fileEntry.name) &&
      readResult.text.trim().length === 0
    ) {
      const fallbackPoscar = findFallbackPoscarEntry(
        readResult.node,
        readResult.fileEntry.relativePath,
      );
      if (fallbackPoscar) {
        const fallbackRead = await readNodeFileText(nodeId, fallbackPoscar.relativePath);
        if (fallbackRead.ok) {
          activeRead = fallbackRead;
          usedEmptyContcarFallback = true;

          const currentIdx = refs.projectIndexRef.current;
          if (currentIdx) {
            const patchedIndex = markNodeEmptyContcarFallback(
              currentIdx,
              nodeId,
              readResult.fileEntry.relativePath,
              fallbackRead.fileEntry.relativePath,
            );
            if (patchedIndex !== currentIdx) {
              refs.projectIndexRef.current = patchedIndex;
              setters.setProjectIndex(patchedIndex);
              refs.watcherRef.current?.updateBaseline(patchedIndex);
              void updatePersistedProjectUiState(
                { index: patchedIndex },
                getScopedStorageOptions(),
              ).catch(() => {});
              const patchedNode = findProjectNodeById(patchedIndex.rootNodes, nodeId);
              if (patchedNode) activeRead = { ...fallbackRead, node: patchedNode };
            }
          }
        }
      }
    }

    try {
      const { structure, ioWarnings } = parseStructureFromText(
        activeRead.text,
        activeRead.fileEntry.name,
        refs.xyzVacuumPaddingRef.current,
      );
      return {
        ok: true,
        structure,
        node: activeRead.node,
        fileEntry: activeRead.fileEntry,
        ioWarnings,
        usedEmptyContcarFallback,
      };
    } catch (err) {
      return {
        ok: false,
        code: 'parse-failed',
        message:
          err instanceof Error
            ? err.message
            : refs.tRef.current('runtime.projectParseStructureFailed', {
                name: activeRead.fileEntry.name,
              }),
      };
    }
  };

  return {
    readNodeFileText,
    readProjectFileTailText,
    openProjectFileStream,
    loadNodeStructure,
  };
}
