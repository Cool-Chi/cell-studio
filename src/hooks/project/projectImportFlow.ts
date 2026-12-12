import type { TranslationKey } from '../../i18n';
import {
  ZipReaderError,
  extractZipEntryText,
  persistActiveProjectHandle,
  pickProjectDirectoryHandle,
  pickProjectZipFileWithHandle,
  planStructureCacheSelection,
  readZipIndex,
  savePersistedProject,
  scanDirectoryHandle,
  scanProjectFiles,
  stripZipExtension,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type FileSystemFileLike,
  type HandleFileSource,
  type LiveFolderSource,
  type PersistedHandleKind,
  type PersistedProjectHandleRecord,
  type PersistedProjectState,
  type ProjectCacheMode,
  type ProjectCacheWarningCode,
  type ProjectIndex,
  type RawProjectFileInput,
  type ZipEntryRecord,
  type ZipFileSignature,
} from '../../project';
import {
  collectDefaultExpandedIds,
  collectFilesFromEntries,
  collectFilesFromList,
  createErrorImportProgress,
  createScanningImportProgress,
  deriveFolderProjectName,
  isFileSystemEntryArray,
  mergeWarnings,
  stripUtf8Bom,
  yieldToEventLoop,
} from './projectWorkspaceHelpers';
import {
  CACHE_EXTRACTION_BATCH_SIZE,
  type FolderImportInput,
  type ProjectLiveSyncController,
  type ProjectWorkspaceRuntimeContext,
} from './projectWorkspaceTypes';

export interface ProjectImportController {
  readonly importProjectFromFolder: (
    input: FolderImportInput,
    projectNameHint?: string,
  ) => Promise<ProjectIndex | null>;
  readonly importProjectFromZip: (file: File) => Promise<ProjectIndex | null>;
  readonly importProjectFromDirectoryHandle: (
    dirHandle: FileSystemDirectoryHandleLike,
  ) => Promise<ProjectIndex | null>;
  readonly importProjectFromZipHandle: (
    fileHandle: FileSystemFileHandleLike,
    preloadedFile?: FileSystemFileLike,
  ) => Promise<ProjectIndex | null>;
  readonly pickAndImportDirectoryHandle: () => Promise<ProjectIndex | null>;
  readonly pickAndImportZipHandle: () => Promise<ProjectIndex | null>;
}

function buildZipRawInputs(
  entries: readonly ZipEntryRecord[],
  lastModified: number,
  checkFiniteLastModified: boolean,
): {
  readonly entryBySourcePath: Map<string, ZipEntryRecord>;
  readonly rawInputs: RawProjectFileInput[];
} {
  const entryBySourcePath = new Map<string, ZipEntryRecord>();
  const rawInputs: RawProjectFileInput[] = [];
  const includeLastModified = !checkFiniteLastModified || Number.isFinite(lastModified);
  for (const entry of entries) {
    entryBySourcePath.set(entry.path, entry);
    rawInputs.push({
      path: entry.path,
      size: entry.uncompressedSize,
      ...(includeLastModified ? { lastModified } : {}),
    });
  }
  return { entryBySourcePath, rawInputs };
}

/**
 * Pure TypeScript coordinator for all project import sources (folder drop/input,
 * ZIP archive, native directory handle, native ZIP handle, and native pickers).
 */
export function createProjectImportController(
  ctx: ProjectWorkspaceRuntimeContext,
  liveSync: ProjectLiveSyncController,
): ProjectImportController {
  const { refs, setters, resetElectronicCacheGuard } = ctx;

  const reportImportError = (
    err: unknown,
    fallbackKey: TranslationKey,
    acceptZipReaderError = false,
  ): null => {
    const message =
      (acceptZipReaderError && err instanceof ZipReaderError) || err instanceof Error
        ? err.message
        : refs.tRef.current(fallbackKey);
    setters.setImportProgress(createErrorImportProgress(message));
    return null;
  };

  const clearNativeHandleState = (): void => {
    refs.persistedHandleRecordRef.current = null;
    refs.activeHandleSourceRef.current = null;
    setters.setMountedHandleKind(null);
    setters.setHandlePermission('none');
    setters.setLastSyncedAt(null);
  };

  const finalizeImportedProject = async (
    importSeq: number,
    scannedIndex: ProjectIndex,
    extractedTexts: ReadonlyMap<string, string>,
    saveExtraOptions?: {
      readonly cacheMode?: ProjectCacheMode;
      readonly preserveHandle?: boolean;
      readonly extraWarning?: ProjectCacheWarningCode | null;
    },
  ): Promise<ProjectIndex | null> => {
    const defaultExpanded = collectDefaultExpandedIds(scannedIndex.rootNodes);
    const initialState: PersistedProjectState = {
      index: scannedIndex,
      referenceNodeId: null,
      expandedNodeIds: defaultExpanded,
      activeNodeId: null,
      groupOverrides: {},
    };

    const saved = await savePersistedProject(initialState, extractedTexts, {
      ...refs.storageOptionsRef.current,
      ...(saveExtraOptions?.cacheMode ? { cacheMode: saveExtraOptions.cacheMode } : {}),
      ...(saveExtraOptions?.preserveHandle !== undefined
        ? { preserveHandle: saveExtraOptions.preserveHandle }
        : {}),
    });
    if (importSeq !== refs.importSeqRef.current) return null;

    const finalWarnings = mergeWarnings(saved.warnings, saveExtraOptions?.extraWarning);
    const nextExpanded = new Set(defaultExpanded);

    resetElectronicCacheGuard();
    refs.memoryTextCacheRef.current = new Map(extractedTexts);
    refs.groupOverridesRef.current = {};
    refs.expandedNodeIdsRef.current = nextExpanded;
    setters.setProjectIndex(saved.state.index);
    setters.setGroupOverridesState({});
    setters.setStaleActiveResource(null);
    setters.setProjectReferenceNodeIdState(null);
    setters.setActiveNodeIdState(null);
    setters.setSelectedNodeIdsState(new Set());
    setters.setExpandedNodeIds(nextExpanded);
    setters.setSearchQuery('');
    setters.setFilterMode('all');
    setters.setStorageMode(saved.storageMode);
    setters.setStorageWarnings(finalWarnings);
    setters.setImportProgress({
      status: 'ready',
      processedFiles: saved.cachedFileCount,
      totalFiles: saved.cachedFileCount,
      errorMessage: null,
      warnings: finalWarnings,
    });

    return saved.state.index;
  };

  // Shared handle-lazy mount finalizer (zero upfront pre-reading/decompression)
  const commitMountedHandleImport = async (params: {
    readonly importSeq: number;
    readonly kind: PersistedHandleKind;
    readonly scannedIndex: ProjectIndex;
    readonly persistedRecord: PersistedProjectHandleRecord | null;
    readonly extraWarning: ProjectCacheWarningCode | null;
    readonly activeSource: HandleFileSource;
    readonly liveSource: LiveFolderSource;
    readonly zipSignature?: ZipFileSignature;
  }): Promise<ProjectIndex | null> => {
    const {
      importSeq,
      kind,
      scannedIndex,
      persistedRecord,
      extraWarning,
      activeSource,
      liveSource,
      zipSignature,
    } = params;

    refs.folderFilesBySourcePathRef.current = new Map();
    refs.activeZipSessionRef.current = null;
    refs.persistedHandleRecordRef.current = persistedRecord;
    refs.activeHandleSourceRef.current = activeSource;
    setters.setMountedHandleKind(kind);
    setters.setHandlePermission('granted');

    const finalized = await finalizeImportedProject(importSeq, scannedIndex, new Map(), {
      cacheMode: 'handle-lazy',
      preserveHandle: true,
      extraWarning,
    });
    if (!finalized || importSeq !== refs.importSeqRef.current) return null;

    const watcher = await liveSync.startLiveWatcher(
      liveSource,
      finalized.name,
      finalized,
      zipSignature,
    );
    if (importSeq !== refs.importSeqRef.current) {
      liveSync.stopStaleWatcher(watcher);
      return null;
    }
    setters.setLastSyncedAt(Date.now());
    return finalized;
  };

  const extractBatchedCacheTexts = async <TItem>(
    items: readonly TItem[],
    importSeq: number,
    extractOne: (
      item: TItem,
    ) => Promise<{ readonly path: string; readonly text: string } | null>,
  ): Promise<Map<string, string> | null> => {
    const totalToCache = items.length;
    setters.setImportProgress({
      status: 'caching',
      processedFiles: 0,
      totalFiles: totalToCache,
      errorMessage: null,
      warnings: [],
    });

    const extractedTexts = new Map<string, string>();
    for (let i = 0; i < totalToCache; i += CACHE_EXTRACTION_BATCH_SIZE) {
      if (importSeq !== refs.importSeqRef.current) return null;

      const batch = items.slice(i, i + CACHE_EXTRACTION_BATCH_SIZE);
      const batchResults = await Promise.all(batch.map(extractOne));
      for (const res of batchResults) {
        if (res) extractedTexts.set(res.path, res.text);
      }

      const processed = Math.min(i + batch.length, totalToCache);
      setters.setImportProgress({
        status: 'caching',
        processedFiles: processed,
        totalFiles: totalToCache,
        errorMessage: null,
        warnings: [],
      });
      if (processed < totalToCache) await yieldToEventLoop();
    }

    return importSeq === refs.importSeqRef.current ? extractedTexts : null;
  };

  const importProjectFromDirectoryHandle = async (
    dirHandle: FileSystemDirectoryHandleLike,
  ): Promise<ProjectIndex | null> => {
    const importSeq = ++refs.importSeqRef.current;
    liveSync.stopActiveWatcher();
    setters.setImportProgress(
      createScanningImportProgress({ scannedDirs: 0, scannedFiles: 0 }),
    );

    try {
      const scannedResult = await scanDirectoryHandle(dirHandle, {
        projectName: dirHandle.name,
        onProgress: (scanProg) => {
          if (importSeq !== refs.importSeqRef.current) return;
          setters.setImportProgress(createScanningImportProgress(scanProg));
        },
      });
      if (importSeq !== refs.importSeqRef.current) return null;

      const persistedHandle = await persistActiveProjectHandle(
        'directory',
        dirHandle,
        refs.storageOptionsRef.current,
      );
      if (importSeq !== refs.importSeqRef.current) return null;

      return await commitMountedHandleImport({
        importSeq,
        kind: 'directory',
        scannedIndex: scannedResult.index,
        persistedRecord: persistedHandle.record,
        extraWarning: persistedHandle.warning,
        activeSource: { kind: 'directory', handle: dirHandle },
        liveSource: { kind: 'directory', handle: dirHandle },
      });
    } catch (err) {
      if (importSeq !== refs.importSeqRef.current) return null;
      return reportImportError(err, 'runtime.projectMountDirFailed');
    }
  };

  const importProjectFromZipHandle = async (
    fileHandle: FileSystemFileHandleLike,
    preloadedFile?: FileSystemFileLike,
  ): Promise<ProjectIndex | null> => {
    const importSeq = ++refs.importSeqRef.current;
    liveSync.stopActiveWatcher();
    setters.setImportProgress(createScanningImportProgress());

    try {
      const file = preloadedFile ?? (await fileHandle.getFile());
      if (importSeq !== refs.importSeqRef.current) return null;

      const zipIndex = await readZipIndex(file);
      if (importSeq !== refs.importSeqRef.current) return null;

      const { entryBySourcePath, rawInputs } = buildZipRawInputs(
        zipIndex.entries,
        file.lastModified,
        false,
      );
      const scannedIndex = scanProjectFiles(rawInputs, {
        projectName: stripZipExtension(file.name),
        sourceType: 'zip',
      });

      const persistedHandle = await persistActiveProjectHandle(
        'zip-file',
        fileHandle,
        refs.storageOptionsRef.current,
      );
      if (importSeq !== refs.importSeqRef.current) return null;

      return await commitMountedHandleImport({
        importSeq,
        kind: 'zip-file',
        scannedIndex,
        persistedRecord: persistedHandle.record,
        extraWarning: persistedHandle.warning,
        activeSource: {
          kind: 'zip-file',
          handle: fileHandle,
          cachedFile: file,
          zipEntriesByPath: entryBySourcePath,
        },
        liveSource: { kind: 'zip-file', handle: fileHandle },
        zipSignature: { size: file.size, lastModified: file.lastModified },
      });
    } catch (err) {
      if (importSeq !== refs.importSeqRef.current) return null;
      return reportImportError(err, 'runtime.projectMountZipFailed', true);
    }
  };

  const pickAndImportDirectoryHandle = async (): Promise<ProjectIndex | null> => {
    try {
      const handle = await pickProjectDirectoryHandle(refs.pickerHostRef.current);
      return handle ? await importProjectFromDirectoryHandle(handle) : null;
    } catch (err) {
      return reportImportError(err, 'runtime.projectDirPickerFailed');
    }
  };

  const pickAndImportZipHandle = async (): Promise<ProjectIndex | null> => {
    try {
      const picked = await pickProjectZipFileWithHandle(refs.pickerHostRef.current);
      return picked ? await importProjectFromZipHandle(picked.handle, picked.file) : null;
    } catch (err) {
      return reportImportError(err, 'runtime.projectZipPickerFailed');
    }
  };

  const importProjectFromFolder = async (
    input: FolderImportInput,
    projectNameHint?: string,
  ): Promise<ProjectIndex | null> => {
    const importSeq = ++refs.importSeqRef.current;
    liveSync.stopActiveWatcher();
    setters.setImportProgress(createScanningImportProgress());

    try {
      const collected = isFileSystemEntryArray(input)
        ? await collectFilesFromEntries(input)
        : collectFilesFromList(input);
      if (importSeq !== refs.importSeqRef.current) return null;

      const rawInputs: RawProjectFileInput[] = collected.map((item) => ({
        path: item.sourcePath,
        size: item.file.size,
        ...(Number.isFinite(item.file.lastModified)
          ? { lastModified: item.file.lastModified }
          : {}),
      }));
      const scannedIndex = scanProjectFiles(rawInputs, {
        projectName: deriveFolderProjectName(collected, projectNameHint),
        sourceType: 'folder',
      });

      const fileBySourcePath = new Map<string, File>();
      for (const item of collected) fileBySourcePath.set(item.sourcePath, item.file);

      const plan = planStructureCacheSelection(scannedIndex, refs.storageOptionsRef.current);
      const extractedTexts = await extractBatchedCacheTexts(
        plan.selected,
        importSeq,
        async (item) => {
          const sourceFile = fileBySourcePath.get(item.entry.sourcePath);
          if (!sourceFile) return null;
          try {
            return {
              path: item.entry.relativePath,
              text: stripUtf8Bom(await sourceFile.text()),
            };
          } catch {
            return null;
          }
        },
      );
      if (!extractedTexts) return null;

      refs.folderFilesBySourcePathRef.current = fileBySourcePath;
      refs.activeZipSessionRef.current = null;
      clearNativeHandleState();
      return await finalizeImportedProject(importSeq, scannedIndex, extractedTexts);
    } catch (err) {
      if (importSeq !== refs.importSeqRef.current) return null;
      return reportImportError(err, 'runtime.projectImportFolderFailed');
    }
  };

  const importProjectFromZip = async (file: File): Promise<ProjectIndex | null> => {
    const importSeq = ++refs.importSeqRef.current;
    liveSync.stopActiveWatcher();
    setters.setImportProgress(createScanningImportProgress());

    try {
      const zipIndex = await readZipIndex(file);
      if (importSeq !== refs.importSeqRef.current) return null;

      const { entryBySourcePath, rawInputs } = buildZipRawInputs(
        zipIndex.entries,
        file.lastModified,
        true,
      );
      const scannedIndex = scanProjectFiles(rawInputs, {
        projectName: stripZipExtension(file.name),
        sourceType: 'zip',
      });

      const plan = planStructureCacheSelection(scannedIndex, refs.storageOptionsRef.current);
      const extractedTexts = await extractBatchedCacheTexts(
        plan.selected,
        importSeq,
        async (item) => {
          const zipEntry = entryBySourcePath.get(item.entry.sourcePath);
          if (!zipEntry || !zipEntry.readable) return null;
          try {
            return {
              path: item.entry.relativePath,
              text: await extractZipEntryText(file, zipEntry),
            };
          } catch {
            return null;
          }
        },
      );
      if (!extractedTexts) return null;

      refs.activeZipSessionRef.current = { file, entryBySourcePath };
      refs.folderFilesBySourcePathRef.current = new Map();
      clearNativeHandleState();
      return await finalizeImportedProject(importSeq, scannedIndex, extractedTexts);
    } catch (err) {
      if (importSeq !== refs.importSeqRef.current) return null;
      return reportImportError(err, 'runtime.projectImportZipFailed', true);
    }
  };

  return {
    importProjectFromFolder,
    importProjectFromZip,
    importProjectFromDirectoryHandle,
    importProjectFromZipHandle,
    pickAndImportDirectoryHandle,
    pickAndImportZipHandle,
  };
}
