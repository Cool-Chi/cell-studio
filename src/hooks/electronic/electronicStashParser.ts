import {
  extractFermiFromOutcarText,
  extractNonCollinearFromOutcarText,
  parseDoscar,
  parseEigenval,
  parseKpointsLineMode,
  parseProcarStream,
  type BandStructureData,
  type DosData,
  type ElectronicStructureContext,
  type KpointsLineModeData,
  type ProjectedBandData,
} from '../../analysis/electronic';
import type { TranslateFn } from '../../i18n';
import { isAbortError, type ResolvedElectronicBundle } from '../../project';
import type {
  OpenProjectFileStreamResult,
  ReadNodeFileTextResult,
} from '../project/projectWorkspaceTypes';
import {
  collectDosWarnings,
  createEmptyStash,
  makeLoadedFileMeta,
  parseStructureTextSafe,
} from './electronicLoadHelpers';
import {
  OUTCAR_TAIL_BYTES,
  STANDALONE_FILE_CHUNK_BYTES,
  type ElectronicFileRoleKey,
  type ElectronicLoadedFileItem,
  type ElectronicParseProgress,
  type ElectronicRawStash,
} from './electronicWorkspaceTypes';

function createBrowserFileStream(file: File): AsyncIterable<Uint8Array> {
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
          // Ignore secondary cancel failures
        }
        reader.releaseLock();
      }
      return;
    }
    for (let offset = 0; offset < file.size; offset += STANDALONE_FILE_CHUNK_BYTES) {
      const end = Math.min(file.size, offset + STANDALONE_FILE_CHUNK_BYTES);
      const buf = await file.slice(offset, end).arrayBuffer();
      if (buf.byteLength > 0) yield new Uint8Array(buf);
    }
  })();
}

export interface ReadBundleFilesParams {
  readonly bundle: ResolvedElectronicBundle;
  readonly readNodeFileText: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<ReadNodeFileTextResult>;
  readonly readProjectFileTailText: (
    nodeId: string,
    fileRelativePath: string,
    tailBytes?: number,
  ) => Promise<ReadNodeFileTextResult>;
  readonly isStale: () => boolean;
  readonly onProgress: (progress: ElectronicParseProgress) => void;
  readonly t: TranslateFn;
}

export type ReadBundleFilesResult =
  | { readonly aborted: true }
  | {
      readonly aborted: false;
      readonly stash: ElectronicRawStash;
      readonly uncached: ElectronicLoadedFileItem[];
      readonly warnings: string[];
    };

/**
 * Reads all non-stream bundle files (Structure, KPOINTS, DOSCAR, EIGENVAL,
 * OUTCAR 256 KB tail) sequentially with step progress, and attaches the PROCAR
 * project stream reference without buffering PROCAR into memory.
 */
export async function readBundleFilesIntoStash(
  params: ReadBundleFilesParams,
): Promise<ReadBundleFilesResult> {
  const {
    bundle,
    readNodeFileText,
    readProjectFileTailText,
    isStale,
    onProgress,
    t,
  } = params;

  const nextStash = createEmptyStash();
  const uncached: ElectronicLoadedFileItem[] = [];
  const warnings: string[] = [];

  const recordUncached = (
    role: ElectronicFileRoleKey,
    entry: {
      readonly name: string;
      readonly relativePath: string;
      readonly size: number;
      readonly sizeKnown?: boolean;
    },
    note: string,
  ): void => {
    uncached.push({
      ...makeLoadedFileMeta(role, entry),
      status: 'uncached',
      note,
    });
  };

  const structSource = bundle.bandStructureFile ?? bundle.dosStructureFile;
  const outcarCandidates = bundle.fermiCandidates.filter((c) => c.kind === 'outcar');
  const totalReadSteps =
    (structSource ? 1 : 0) +
    (bundle.kpoints ? 1 : 0) +
    (bundle.doscar ? 1 : 0) +
    (bundle.eigenval ? 1 : 0) +
    (outcarCandidates.length > 0 ? 1 : 0) +
    (bundle.procar ? 1 : 0);
  let completedReadSteps = 0;

  const emitReadStageProgress = (fileName: string): void => {
    if (isStale()) return;
    const percent =
      totalReadSteps > 0
        ? Math.min(99, Math.round((completedReadSteps / totalReadSteps) * 100))
        : null;
    onProgress({
      active: true,
      phase: 'reading',
      fileName,
      bytesRead: completedReadSteps,
      totalBytes: totalReadSteps > 0 ? totalReadSteps : null,
      percent,
    });
  };

  // 1. Structure (for reciprocal lattice + species ordering)
  if (structSource) {
    emitReadStageProgress(structSource.entry.name);
    const res = await readNodeFileText(
      structSource.nodeId,
      structSource.entry.relativePath,
    );
    if (isStale()) return { aborted: true };
    completedReadSteps += 1;
    if (res.ok) {
      const parsedStruct = parseStructureTextSafe(res.text, structSource.entry.name);
      if (parsedStruct) {
        nextStash.structure = parsedStruct;
        nextStash.structureMeta = makeLoadedFileMeta('structure', res.fileEntry);
      } else {
        warnings.push(
          t('runtime.electronicParseStructureFailed', {
            name: structSource.entry.relativePath,
          }),
        );
      }
    } else if (res.code === 'uncached-after-reload') {
      recordUncached('structure', structSource.entry, res.message);
    }
  }

  // 2. KPOINTS (Line-mode)
  if (bundle.kpoints) {
    emitReadStageProgress(bundle.kpoints.entry.name);
    const res = await readNodeFileText(
      bundle.kpoints.nodeId,
      bundle.kpoints.entry.relativePath,
    );
    if (isStale()) return { aborted: true };
    completedReadSteps += 1;
    if (res.ok) {
      nextStash.kpointsText = res.text;
      nextStash.kpointsMeta = makeLoadedFileMeta('kpoints', res.fileEntry);
    } else if (res.code === 'uncached-after-reload') {
      recordUncached('kpoints', bundle.kpoints.entry, res.message);
    }
  }

  // 3. DOSCAR
  if (bundle.doscar) {
    emitReadStageProgress(bundle.doscar.entry.name);
    const res = await readNodeFileText(
      bundle.doscar.nodeId,
      bundle.doscar.entry.relativePath,
    );
    if (isStale()) return { aborted: true };
    completedReadSteps += 1;
    if (res.ok) {
      nextStash.doscarText = res.text;
      nextStash.doscarIsSibling = bundle.doscar.isSibling || !bundle.hasBand;
      nextStash.doscarMeta = makeLoadedFileMeta('doscar', res.fileEntry);
    } else if (res.code === 'uncached-after-reload') {
      recordUncached('doscar', bundle.doscar.entry, res.message);
    }
  }

  // 4. EIGENVAL
  if (bundle.eigenval) {
    emitReadStageProgress(bundle.eigenval.entry.name);
    const res = await readNodeFileText(
      bundle.eigenval.nodeId,
      bundle.eigenval.entry.relativePath,
    );
    if (isStale()) return { aborted: true };
    completedReadSteps += 1;
    if (res.ok) {
      nextStash.eigenvalText = res.text;
      nextStash.eigenvalMeta = makeLoadedFileMeta('eigenval', res.fileEntry);
    } else if (res.code === 'uncached-after-reload') {
      recordUncached('eigenval', bundle.eigenval.entry, res.message);
    }
  }

  // 5. OUTCAR tail (256 KB, ADR-037) multi-candidate polling for Fermi reference & SOC hint
  if (outcarCandidates.length > 0) {
    let readableOutcarCount = 0;
    const uncachedOutcars: Array<{
      readonly entry: (typeof outcarCandidates)[number]['source']['entry'];
      readonly message: string;
    }> = [];

    for (const candidate of outcarCandidates) {
      emitReadStageProgress(candidate.source.entry.name);
      const res = await readProjectFileTailText(
        candidate.source.nodeId,
        candidate.source.entry.relativePath,
        OUTCAR_TAIL_BYTES,
      );
      if (isStale()) return { aborted: true };
      if (res.ok) {
        readableOutcarCount += 1;
        const detectedNonCollinear = extractNonCollinearFromOutcarText(res.text);
        if (detectedNonCollinear === true) {
          nextStash.outcarIsNonCollinear = true;
        } else if (
          detectedNonCollinear === false &&
          nextStash.outcarIsNonCollinear === null
        ) {
          nextStash.outcarIsNonCollinear = false;
        }

        const ef = extractFermiFromOutcarText(res.text);
        if (ef !== null) {
          nextStash.outcarFermi = ef;
          nextStash.outcarIsSibling = candidate.source.isSibling;
          nextStash.outcarMeta = makeLoadedFileMeta('outcar', res.fileEntry);
          break;
        }
      } else if (res.code === 'uncached-after-reload') {
        uncachedOutcars.push({
          entry: candidate.source.entry,
          message: res.message,
        });
      }
    }

    completedReadSteps += 1;

    if (nextStash.outcarFermi === null) {
      if (readableOutcarCount > 0 && !nextStash.doscarText) {
        const primaryOutcar = outcarCandidates[0]?.source.entry;
        const primaryName =
          primaryOutcar?.relativePath || primaryOutcar?.name || 'OUTCAR';
        warnings.push(
          t('runtime.electronicNoFermiInOutcar', { name: primaryName }),
        );
      }
      if (
        uncachedOutcars.length > 0 &&
        (!nextStash.doscarText || !nextStash.doscarIsSibling)
      ) {
        const firstUncached = uncachedOutcars[0]!;
        recordUncached('outcar', firstUncached.entry, firstUncached.message);
      }
    }
  }

  // 6. PROCAR stream source reference
  if (bundle.procar) {
    nextStash.procarProjectSource = {
      nodeId: bundle.procar.nodeId,
      relativePath: bundle.procar.entry.relativePath,
    };
    nextStash.procarMeta = makeLoadedFileMeta('procar', bundle.procar.entry);
  }

  return {
    aborted: false,
    stash: nextStash,
    uncached,
    warnings,
  };
}

export interface ParseElectronicStashParams {
  readonly stash: ElectronicRawStash;
  readonly extraUncached: readonly ElectronicLoadedFileItem[];
  readonly extraWarnings: readonly string[];
  readonly signal: AbortSignal;
  readonly isStale: () => boolean;
  readonly openProjectFileStream: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectFileStreamResult>;
  readonly onProgress: (progress: ElectronicParseProgress) => void;
  readonly t: TranslateFn;
}

export type ParseElectronicStashResult =
  | { readonly aborted: true }
  | {
      readonly aborted: false;
      readonly band: BandStructureData | null;
      readonly projected: ProjectedBandData | null;
      readonly dos: DosData | null;
      readonly loaded: ElectronicLoadedFileItem[];
      readonly uncached: ElectronicLoadedFileItem[];
      readonly warnings: string[];
    };

/**
 * Parses stashed KPOINTS, DOSCAR, EIGENVAL, and streams PROCAR on demand with
 * real progress reporting and AbortSignal / sequence-number staleness checks.
 */
export async function parseElectronicStash(
  params: ParseElectronicStashParams,
): Promise<ParseElectronicStashResult> {
  const {
    stash,
    extraUncached,
    extraWarnings,
    signal,
    isStale,
    openProjectFileStream,
    onProgress,
    t,
  } = params;

  const warnings: string[] = [...extraWarnings];
  const loaded: ElectronicLoadedFileItem[] = [];
  const uncached: ElectronicLoadedFileItem[] = [...extraUncached];

  if (stash.structureMeta) loaded.push(stash.structureMeta);
  if (stash.kpointsMeta) loaded.push(stash.kpointsMeta);
  if (stash.eigenvalMeta) loaded.push(stash.eigenvalMeta);
  if (stash.doscarMeta) loaded.push(stash.doscarMeta);
  if (stash.outcarMeta) loaded.push(stash.outcarMeta);

  // Parse KPOINTS (optional)
  let parsedKpoints: KpointsLineModeData | null = null;
  if (stash.kpointsText) {
    try {
      parsedKpoints = parseKpointsLineMode(stash.kpointsText);
    } catch (err) {
      warnings.push(
        err instanceof Error
          ? `KPOINTS: ${err.message}`
          : t('runtime.electronicParseKpointsFailed'),
      );
    }
  }

  const outcarNonCollinear =
    stash.outcarIsNonCollinear === null ? undefined : stash.outcarIsNonCollinear;
  const context: ElectronicStructureContext = {
    structure: stash.structure,
    kpoints: parsedKpoints,
    ...(outcarNonCollinear !== undefined ? { isNonCollinear: outcarNonCollinear } : {}),
  };
  const contextKey = `${stash.structureMeta?.path ?? 'none'}|${stash.kpointsMeta?.path ?? 'none'}|${outcarNonCollinear ?? 'auto'}`;

  // Parse EIGENVAL (optional)
  let nextBand: BandStructureData | null = null;
  if (stash.eigenvalText) {
    try {
      nextBand = parseEigenval(stash.eigenvalText, context);
    } catch (err) {
      warnings.push(
        err instanceof Error
          ? `EIGENVAL: ${err.message}`
          : t('runtime.electronicParseEigenvalFailed'),
      );
    }
  }

  // Parse PROCAR stream before DOSCAR so 4-component SOC detection can disambiguate 16-column DOSCAR
  let nextProjected: ProjectedBandData | null = stash.procarProjected;
  let nextProcarBand: BandStructureData | null = stash.procarBandStructure;

  const needsProcarParse =
    (stash.procarFile !== null || stash.procarProjectSource !== null) &&
    (nextProjected === null || stash.procarContextKey !== contextKey);

  if (needsProcarParse) {
    let procarStream: AsyncIterable<Uint8Array> | null = null;
    let totalBytes: number | null = null;
    const procarName = stash.procarMeta?.name ?? 'PROCAR';

    if (stash.procarFile) {
      procarStream = createBrowserFileStream(stash.procarFile);
      totalBytes = stash.procarFile.size;
    } else if (stash.procarProjectSource) {
      const opened = await openProjectFileStream(
        stash.procarProjectSource.nodeId,
        stash.procarProjectSource.relativePath,
      );
      if (isStale()) return { aborted: true };
      if (opened.ok) {
        procarStream = opened.stream;
        totalBytes = opened.totalBytes;
        if (stash.procarMeta && opened.totalBytes > 0) {
          stash.procarMeta = {
            ...stash.procarMeta,
            size: opened.totalBytes,
            sizeKnown: true,
          };
        }
      } else if (opened.code === 'uncached-after-reload') {
        if (stash.procarMeta) {
          uncached.push({
            ...stash.procarMeta,
            status: 'uncached',
            note: opened.message,
          });
        }
      } else {
        warnings.push(`PROCAR: ${opened.message}`);
      }
    }

    if (procarStream) {
      onProgress({
        active: true,
        phase: 'procar',
        fileName: procarName,
        bytesRead: 0,
        totalBytes,
        percent: totalBytes && totalBytes > 0 ? 0 : null,
      });

      try {
        const parsedProcar = await parseProcarStream(procarStream, {
          ...context,
          totalBytes,
          signal,
          onProgress: (bytesRead, total) => {
            if (isStale()) return;
            const percent =
              total !== null && total > 0
                ? Math.min(100, Math.round((bytesRead / total) * 100))
                : null;
            onProgress({
              active: true,
              phase: 'procar',
              fileName: procarName,
              bytesRead,
              totalBytes: total,
              percent,
            });
          },
        });

        if (isStale()) return { aborted: true };

        nextProjected = parsedProcar.projected;
        nextProcarBand = parsedProcar.bandStructure;
        stash.procarProjected = nextProjected;
        stash.procarBandStructure = nextProcarBand;
        stash.procarContextKey = contextKey;
      } catch (err) {
        if (isAbortError(err) || signal.aborted) {
          return { aborted: true };
        }
        warnings.push(
          err instanceof Error
            ? `PROCAR: ${err.message}`
            : t('runtime.electronicParseProcarFailed'),
        );
      }
    }
  }

  // Parse DOSCAR (optional) with merged OUTCAR + PROCAR non-collinear SOC hint
  const resolvedIsNonCollinear: boolean | undefined =
    stash.outcarIsNonCollinear === true || nextProjected?.isNonCollinear === true
      ? true
      : stash.outcarIsNonCollinear === false
        ? false
        : undefined;

  let nextDos: DosData | null = null;
  if (stash.doscarText) {
    try {
      nextDos = parseDoscar(
        stash.doscarText,
        context,
        resolvedIsNonCollinear !== undefined
          ? { isNonCollinear: resolvedIsNonCollinear }
          : undefined,
      );
      warnings.push(...collectDosWarnings(nextDos, t));
    } catch (err) {
      warnings.push(
        err instanceof Error
          ? `DOSCAR: ${err.message}`
          : t('runtime.electronicParseDoscarFailed'),
      );
    }
  }

  if (stash.procarMeta && nextProjected !== null) {
    loaded.push(stash.procarMeta);
  }

  // Fall back to PROCAR-reconstructed BandStructureData when EIGENVAL is absent
  if (nextBand === null && nextProcarBand !== null) {
    nextBand = nextProcarBand;
  }

  if (isStale()) return { aborted: true };

  return {
    aborted: false,
    band: nextBand,
    projected: nextProjected,
    dos: nextDos,
    loaded,
    uncached,
    warnings,
  };
}
