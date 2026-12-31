/**
 * Concurrency-bounded asynchronous `FileSystemDirectoryHandle` walker and targeted
 * metadata / KPOINTS Line-mode prober.
 *
 * Strictly short-circuits blacklisted directories and large VASP files without calling
 * `getFile()`, enforces `DIR_WALK_CONCURRENCY = 6`, propagates handle permission errors,
 * and emits throttled real-time scan/probe progress.
 */
import { isHandlePermissionError } from '../../platform/handleErrors';
import type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
} from '../../platform/handleTypes';
import type { ProjectIndex, RawProjectFileInput } from '../types';
import { normalizeArchivePath } from '../zipReader';
import {
  detectKpointsLineModeHeader,
  isBlacklistedDirSegment,
  isIgnoredLargeVaspFile,
  isIgnoredNoiseFile,
  isWavecarFile,
} from './fileClassifier';
import { scanProjectFiles } from './treeBuilder';

export const DIR_WALK_CONCURRENCY = 6;

const MAX_KPOINTS_LINE_MODE_SNIFF_BYTES = 4096;
const KPOINTS_HEADER_SLICE_BYTES = 512;

const STAGE_CONV_RE = /^(?:conv|converge|convergence|ktest|encut|test)\d*$/;
const STAGE_BAND_RE = /^(?:band|bands|bs|bandstructure|nscf)\d*$/;
const STAGE_DOS_RE = /^(?:dos|pdos|tdos)\d*$/;
const STAGE_SCF_RE = /^(?:scf|static|chg|singlepoint)\d*$/;
const STAGE_RELAX_RE = /^(?:relax|opt|vcrelax|geom)\d*$/;
const BULK_PATH_SEGMENT_RE = /^bulk(?:[_\-\s.]|$)/i;

type ScannerStageName = 'conv' | 'band' | 'dos' | 'scf' | 'relax' | null;

function classifyScannerStageName(dirName: string): ScannerStageName {
  const trimmed = dirName.trim();
  if (!trimmed) return null;
  const tokens = trimmed
    .split(/[_\-\s.]+/)
    .filter((token) => token.length > 0)
    .map((token) => token.toLowerCase());
  if (tokens.length === 0) return null;

  const hasAdjacent = (first: string, second: string): boolean => {
    for (let i = 0; i < tokens.length - 1; i++) {
      if (tokens[i] === first && tokens[i + 1] === second) return true;
    }
    return false;
  };

  if (tokens.some((tok) => STAGE_CONV_RE.test(tok))) return 'conv';
  if (
    tokens.some((tok) => STAGE_BAND_RE.test(tok)) ||
    hasAdjacent('band', 'structure')
  ) {
    return 'band';
  }
  if (tokens.some((tok) => STAGE_DOS_RE.test(tok))) return 'dos';
  if (
    tokens.some((tok) => STAGE_SCF_RE.test(tok)) ||
    hasAdjacent('single', 'point')
  ) {
    return 'scf';
  }
  if (
    tokens.some((tok) => STAGE_RELAX_RE.test(tok)) ||
    hasAdjacent('vc', 'relax')
  ) {
    return 'relax';
  }
  return null;
}

function pathContainsBulk(dirPath: string): boolean {
  if (!dirPath) return false;
  const lower = dirPath.toLowerCase();
  if (lower.includes('bulk')) return true;
  return dirPath.split('/').some((seg) => BULK_PATH_SEGMENT_RE.test(seg));
}

export interface DirectoryScanProgress {
  readonly phase: 'walking' | 'probing';
  readonly scannedDirs: number;
  readonly scannedFiles: number;
  readonly probedFiles: number;
  readonly totalProbeFiles: number;
}

export interface ScanDirectoryHandleOptions {
  readonly projectName?: string;
  readonly projectId?: string;
  readonly importedAt?: number;
  /**
   * Optional set of normalized project-relative (or raw source) file paths whose real
   * `(size, lastModified)` metadata should be probed via `fileHandle.getFile()`.
   * All other files skip `getFile()` and are emitted with `size: 0, sizeKnown: false`.
   */
  readonly probePaths?: Iterable<string>;
  /** Optional throttled scan progress callback reporting scanned directories and files. */
  readonly onProgress?: (progress: DirectoryScanProgress) => void;
  /** Minimum interval in ms between progress emissions (default: 60). */
  readonly progressIntervalMs?: number;
}

export interface ScanDirectoryHandleResult {
  readonly index: ProjectIndex;
  readonly rawFiles: readonly RawProjectFileInput[];
  readonly skippedErrorCount: number;
  readonly ignoredLargeFileCount: number;
}

interface ScannedFileCandidate {
  readonly name: string;
  readonly lowerName: string;
  readonly path: string;
  readonly dirPrefix: string;
  readonly handle: FileSystemFileHandleLike;
  readonly isWavecar?: boolean;
}

interface ScannedDirMeta {
  readonly prefix: string;
  readonly name: string;
  readonly parentPrefix: string | null;
  readonly childDirNames: string[];
  readonly fileLowerNames: Set<string>;
}

interface ProbeTask {
  readonly index: number;
  readonly candidate: ScannedFileCandidate;
  readonly sniffKpoints: boolean;
}

function predictUnwrapRootPrefix(candidates: readonly ScannedFileCandidate[]): string | null {
  if (candidates.length === 0) return null;
  const firstSegments = candidates[0]!.path.split('/');
  if (firstSegments.length < 2) return null;
  const candidateRoot = firstSegments[0]!;
  for (const item of candidates) {
    const segs = item.path.split('/');
    if (segs.length <= 2 || segs[0] !== candidateRoot) {
      return null;
    }
  }
  return `${candidateRoot}/`;
}

function shouldSniffAmbiguousKpoints(
  candidate: ScannedFileCandidate,
  dirMetaByPrefix: ReadonlyMap<string, ScannedDirMeta>,
): boolean {
  if (candidate.lowerName !== 'kpoints') return false;
  const dirMeta = dirMetaByPrefix.get(candidate.dirPrefix);
  if (!dirMeta) return false;
  // Must contain EIGENVAL and NOT contain PROCAR
  if (!dirMeta.fileLowerNames.has('eigenval') || dirMeta.fileLowerNames.has('procar')) {
    return false;
  }
  // Directory name must not be an explicit VASP stage (`conv`/`relax`/`scf`/`band`/`dos`)
  if (classifyScannerStageName(dirMeta.name) !== null) {
    return false;
  }
  // Path must not contain `bulk`
  if (pathContainsBulk(dirMeta.prefix)) {
    return false;
  }
  // Parent directory must not have any explicit `band` or `dos` stage subdirectories
  if (dirMeta.parentPrefix !== null) {
    const parentMeta = dirMetaByPrefix.get(dirMeta.parentPrefix);
    if (parentMeta) {
      for (const siblingDir of parentMeta.childDirNames) {
        const siblingStage = classifyScannerStageName(siblingDir);
        if (siblingStage === 'band' || siblingStage === 'dos') {
          return false;
        }
      }
    }
  }
  return true;
}

/**
 * Recursively scan a native `FileSystemDirectoryHandle` into a normalized `ProjectIndex`
 * using a concurrency-bounded directory queue (`DIR_WALK_CONCURRENCY = 6`).
 *
 * - Strictly short-circuits blacklisted directories (`.git`, `node_modules`, `__MACOSX`)
 *   and blacklisted large VASP files (`WAVECAR`, `CHGCAR`, `AECCAR*`, etc.).
 * - Zero `getFile()` calls on general files by default: constructs the directory tree
 *   solely from `dirHandle.entries()` and marks unprobed files with `sizeKnown: false`.
 * - Calls `fileHandle.getFile()` ONLY for:
 *   1. Paths explicitly requested via `options.probePaths`, OR
 *   2. Ambiguous flat generic `KPOINTS` files (directory name is not `conv`/`relax`/`scf`/
 *      `band`/`dos`, path does not contain `bulk`, directory contains `EIGENVAL` without
 *      `PROCAR`, and parent directory has no explicit `band`/`dos` stage subdirectories)
 *      to inspect the first 512 bytes for Line-mode syntax.
 * - Deterministic path sorting before tree assembly guarantees stable output regardless
 *   of concurrent completion order.
 */
export async function scanDirectoryHandle(
  dirHandle: FileSystemDirectoryHandleLike,
  options?: ScanDirectoryHandleOptions,
): Promise<ScanDirectoryHandleResult> {
  const candidates: ScannedFileCandidate[] = [];
  const dirMetaByPrefix = new Map<string, ScannedDirMeta>();
  let ignoredLargeFileCount = 0;
  let skippedErrorCount = 0;
  let scannedDirs = 0;
  const onProgress = options?.onProgress;
  const progressIntervalMs =
    typeof options?.progressIntervalMs === 'number' &&
    Number.isFinite(options.progressIntervalMs) &&
    options.progressIntervalMs >= 0
      ? options.progressIntervalMs
      : 60;
  let lastProgressEmitMs = -Infinity;
  const getNowMs = (): number =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  const emitProgress = (
    phase: 'walking' | 'probing',
    probedFiles: number,
    totalProbeFiles: number,
    force: boolean = false,
  ): void => {
    if (!onProgress) return;
    const now = getNowMs();
    if (!force && now - lastProgressEmitMs < progressIntervalMs) {
      return;
    }
    lastProgressEmitMs = now;
    onProgress({
      phase,
      scannedDirs,
      scannedFiles: candidates.length,
      probedFiles,
      totalProbeFiles,
    });
  };

  // Step 1: Concurrency-bounded BFS/work-queue directory traversal (zero getFile() calls)
  const dirQueue: Array<{
    readonly handle: FileSystemDirectoryHandleLike;
    readonly prefix: string;
    readonly name: string;
    readonly parentPrefix: string | null;
  }> = [
    {
      handle: dirHandle,
      prefix: '',
      name: dirHandle.name,
      parentPrefix: null,
    },
  ];

  let activeWorkers = 0;
  let fatalPermissionError: unknown = null;

  await new Promise<void>((resolve, reject) => {
    const schedule = () => {
      if (fatalPermissionError !== null) {
        if (activeWorkers === 0) {
          reject(fatalPermissionError);
        }
        return;
      }

      if (dirQueue.length === 0 && activeWorkers === 0) {
        resolve();
        return;
      }

      while (
        activeWorkers < DIR_WALK_CONCURRENCY &&
        dirQueue.length > 0 &&
        fatalPermissionError === null
      ) {
        const task = dirQueue.shift()!;
        activeWorkers += 1;

        void (async () => {
          const meta: ScannedDirMeta = {
            prefix: task.prefix,
            name: task.name,
            parentPrefix: task.parentPrefix,
            childDirNames: [],
            fileLowerNames: new Set(),
          };
          dirMetaByPrefix.set(task.prefix, meta);

          try {
            let iterator: AsyncIterator<
              [string, { readonly kind: 'file' | 'directory'; readonly name: string }]
            >;
            try {
              iterator = task.handle.entries()[Symbol.asyncIterator]();
            } catch (err) {
              if (isHandlePermissionError(err)) {
                fatalPermissionError = err;
                return;
              }
              skippedErrorCount += 1;
              return;
            }

            while (fatalPermissionError === null) {
              let step: IteratorResult<
                [string, { readonly kind: 'file' | 'directory'; readonly name: string }]
              >;
              try {
                step = await iterator.next();
              } catch (err) {
                if (isHandlePermissionError(err)) {
                  fatalPermissionError = err;
                  return;
                }
                skippedErrorCount += 1;
                break;
              }
              if (step.done) break;

              const [entryName, handle] = step.value;
              const name = entryName || handle.name;
              if (!name) continue;

              if (handle.kind === 'directory') {
                if (isBlacklistedDirSegment(name)) {
                  continue;
                }
                meta.childDirNames.push(name);
                const childPrefix = task.prefix ? `${task.prefix}/${name}` : name;
                dirQueue.push({
                  handle: handle as FileSystemDirectoryHandleLike,
                  prefix: childPrefix,
                  name,
                  parentPrefix: task.prefix,
                });
                continue;
              }

              if (isIgnoredNoiseFile(name)) {
                continue;
              }
              const isWavecar = isWavecarFile(name);
              if (!isWavecar && isIgnoredLargeVaspFile(name)) {
                ignoredLargeFileCount += 1;
                continue;
              }

              const rawPath = task.prefix ? `${task.prefix}/${name}` : name;
              const normalizedPath = normalizeArchivePath(rawPath);
              if (!normalizedPath) continue;

              const lowerName = name.trim().toLowerCase();
              if (!isWavecar) {
                meta.fileLowerNames.add(lowerName);
              }
              candidates.push({
                name,
                lowerName,
                path: normalizedPath,
                dirPrefix: task.prefix,
                handle: handle as FileSystemFileHandleLike,
                ...(isWavecar ? { isWavecar: true } : {}),
              });
              emitProgress('walking', 0, 0);
            }
          } finally {
            scannedDirs += 1;
            emitProgress('walking', 0, 0);
            activeWorkers -= 1;
            schedule();
          }
        })();
      }
    };

    schedule();
  });

  emitProgress('walking', 0, 0, true);

  // Deterministic path sort before probing and tree construction
  candidates.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  // Build normalized probe target set (matching both raw sourcePath and unwrapped relativePath)
  const probeSet = new Set<string>();
  if (options?.probePaths) {
    for (const rawProbe of options.probePaths) {
      const normalized = normalizeArchivePath(rawProbe) ?? rawProbe.trim();
      if (normalized) {
        probeSet.add(normalized);
      }
    }
  }

  // Predict outer single-container unwrapping (mirrors `scanProjectFiles`) so probePaths
  // supplied as unwrapped `relativePath` match wrapped directories cleanly.
  const unwrapRootPrefix = probeSet.size > 0 ? predictUnwrapRootPrefix(candidates) : null;

  const rawFiles: Array<RawProjectFileInput | null> = new Array(candidates.length);
  const probeTasks: ProbeTask[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i]!;
    if (candidate.isWavecar) {
      // ADR-041 hard guard: never call getFile() on WAVECAR during directory walks
      rawFiles[i] = {
        path: candidate.path,
        size: 0,
        sizeKnown: false,
      };
      continue;
    }

    const unwrappedPath =
      unwrapRootPrefix && candidate.path.startsWith(unwrapRootPrefix)
        ? candidate.path.slice(unwrapRootPrefix.length)
        : candidate.path;
    const isRequestedProbe =
      probeSet.size > 0 &&
      (probeSet.has(candidate.path) || probeSet.has(unwrappedPath));
    const sniffKpoints = shouldSniffAmbiguousKpoints(candidate, dirMetaByPrefix);

    if (isRequestedProbe || sniffKpoints) {
      rawFiles[i] = null;
      probeTasks.push({ index: i, candidate, sniffKpoints });
    } else {
      rawFiles[i] = {
        path: candidate.path,
        size: 0,
        sizeKnown: false,
      };
    }
  }

  // Step 2: Execute targeted getFile() probes (only for probePaths or ambiguous flat KPOINTS)
  if (probeTasks.length > 0) {
    let taskCursor = 0;
    let probedFiles = 0;
    const totalProbeFiles = probeTasks.length;
    emitProgress('probing', 0, totalProbeFiles, true);
    const workerCount = Math.min(DIR_WALK_CONCURRENCY, probeTasks.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (taskCursor < probeTasks.length) {
          const task = probeTasks[taskCursor++]!;
          const { candidate, sniffKpoints } = task;
          try {
            const file = await candidate.handle.getFile();
            const safeSize =
              Number.isFinite(file.size) && file.size >= 0 ? file.size : 0;
            const safeLastModified =
              Number.isFinite(file.lastModified) && file.lastModified >= 0
                ? file.lastModified
                : undefined;

            let kpointsLineMode: boolean | undefined;
            if (
              sniffKpoints &&
              safeSize > 0 &&
              safeSize < MAX_KPOINTS_LINE_MODE_SNIFF_BYTES
            ) {
              try {
                const slice = file.slice(
                  0,
                  Math.min(safeSize, KPOINTS_HEADER_SLICE_BYTES),
                );
                const headerBuf = await slice.arrayBuffer();
                const headerText = new TextDecoder('utf-8', { fatal: false }).decode(
                  headerBuf,
                );
                kpointsLineMode = detectKpointsLineModeHeader(headerText);
              } catch {
                // Non-fatal sniff error; leave kpointsLineMode undefined
              }
            }

            rawFiles[task.index] = {
              path: candidate.path,
              size: safeSize,
              sizeKnown: true,
              ...(safeLastModified !== undefined
                ? { lastModified: safeLastModified }
                : {}),
              ...(kpointsLineMode !== undefined ? { kpointsLineMode } : {}),
            };
          } catch (err) {
            if (isHandlePermissionError(err)) {
              throw err;
            }
            skippedErrorCount += 1;
            rawFiles[task.index] = null;
          } finally {
            probedFiles += 1;
            emitProgress('probing', probedFiles, totalProbeFiles);
          }
        }
      }),
    );
    emitProgress('probing', totalProbeFiles, totalProbeFiles, true);
  }

  const finalRawFiles: RawProjectFileInput[] = [];
  for (const item of rawFiles) {
    if (item !== null) {
      finalRawFiles.push(item);
    }
  }

  const scanned = scanProjectFiles(finalRawFiles, {
    projectName: options?.projectName ?? dirHandle.name,
    sourceType: 'folder',
    projectId: options?.projectId,
    importedAt: options?.importedAt,
  });

  const index: ProjectIndex =
    ignoredLargeFileCount > 0
      ? {
          ...scanned,
          ignoredLargeFileCount: scanned.ignoredLargeFileCount + ignoredLargeFileCount,
        }
      : scanned;

  return {
    index,
    rawFiles: finalRawFiles,
    skippedErrorCount,
    ignoredLargeFileCount: index.ignoredLargeFileCount,
  };
}

/**
 * Minimal structural typing for WebKit drag-and-drop `FileSystemEntry` objects
 * so desktop recursive folder drops work cleanly under strict TypeScript.
 */
export interface FileSystemEntryLike {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  readonly fullPath?: string;
  file?: (
    successCallback: (file: File) => void,
    errorCallback?: (error: unknown) => void,
  ) => void;
  createReader?: () => {
    readEntries(
      successCallback: (entries: readonly FileSystemEntryLike[]) => void,
      errorCallback?: (error: unknown) => void,
    ): void;
  };
}

export interface CollectedFolderFile {
  readonly sourcePath: string;
  readonly file: File;
}

function readAllDirectoryEntries(
  dirEntry: FileSystemEntryLike,
): Promise<readonly FileSystemEntryLike[]> {
  return new Promise((resolve, reject) => {
    if (typeof dirEntry.createReader !== 'function') {
      resolve([]);
      return;
    }
    const reader = dirEntry.createReader();
    const collected: FileSystemEntryLike[] = [];
    const readNextBatch = () => {
      reader.readEntries(
        (batch) => {
          if (!batch || batch.length === 0) {
            resolve(collected);
            return;
          }
          collected.push(...batch);
          readNextBatch();
        },
        (err) => reject(err),
      );
    };
    readNextBatch();
  });
}

function readFileFromEntry(fileEntry: FileSystemEntryLike): Promise<File | null> {
  return new Promise((resolve) => {
    if (typeof fileEntry.file !== 'function') {
      resolve(null);
      return;
    }
    fileEntry.file(
      (file) => resolve(file),
      () => resolve(null),
    );
  });
}

export async function collectFilesFromEntries(
  entries: readonly FileSystemEntryLike[],
): Promise<CollectedFolderFile[]> {
  const results: CollectedFolderFile[] = [];

  const walk = async (entry: FileSystemEntryLike, prefix: string): Promise<void> => {
    if (entry.isDirectory) {
      if (isBlacklistedDirSegment(entry.name)) return;
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      const children = await readAllDirectoryEntries(entry);
      for (const child of children) {
        await walk(child, nextPrefix);
      }
      return;
    }

    if (entry.isFile) {
      const file = await readFileFromEntry(entry);
      if (!file) return;
      const rawPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      const normalized = normalizeArchivePath(rawPath);
      if (!normalized) return;
      results.push({ sourcePath: normalized, file });
    }
  };

  for (const entry of entries) {
    await walk(entry, '');
  }
  return results;
}

export function collectFilesFromList(
  list: FileList | readonly File[],
): CollectedFolderFile[] {
  const results: CollectedFolderFile[] = [];
  for (const file of Array.from(list)) {
    const webkitRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    const rawRel = typeof webkitRel === 'string' && webkitRel.length > 0 ? webkitRel : file.name;
    const normalized = normalizeArchivePath(rawRel);
    if (normalized) {
      results.push({ sourcePath: normalized, file });
    }
  }
  return results;
}

export function deriveFolderProjectName(
  collected: readonly CollectedFolderFile[],
  hint?: string,
): string {
  if (hint && hint.trim().length > 0) return hint.trim();
  const firstPath = collected[0]?.sourcePath;
  if (firstPath && firstPath.includes('/')) {
    const topSegment = firstPath.split('/')[0]?.trim();
    if (topSegment) return topSegment;
  }
  return 'Project';
}

