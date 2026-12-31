/**
 * Lightweight aggregation facade for the CellStudio VASP project scanner and
 * recursive calculation tree engine.
 *
 * Delegates pure filename blacklisting and role classification, headless calculation
 * tree construction and querying, and concurrency-bounded directory handle walking to
 * single-responsibility submodules under `./scanner/`.
 */
export {
  classifyProjectFileCategory,
  classifyProjectFileMetadata,
  classifyVaspFileRole,
  detectKpointsLineModeHeader,
  getPreferredTextPreviewMode,
  isBlacklistedDirSegment,
  isContcarName,
  isIgnoredLargeVaspFile,
  isIgnoredNoiseFile,
  isKnownEmptyFile,
  isPoscarName,
  isPotentiallyNonEmptyFile,
  isTextViewableFileName,
  isWavecarFile,
  stripZipExtension,
  type ProjectFileMetadataClassification,
} from './scanner/fileClassifier';

export {
  collectCalculationNodes,
  collectCalculationNodesByFolderName,
  filterProjectTree,
  findProjectNodeById,
  findRawTreeNodeById,
  scanProjectFiles,
} from './scanner/treeBuilder';

export {
  DIR_WALK_CONCURRENCY,
  collectFilesFromEntries,
  collectFilesFromList,
  deriveFolderProjectName,
  scanDirectoryHandle,
  type CollectedFolderFile,
  type DirectoryScanProgress,
  type FileSystemEntryLike,
  type ScanDirectoryHandleOptions,
  type ScanDirectoryHandleResult,
} from './scanner/directoryWalker';
