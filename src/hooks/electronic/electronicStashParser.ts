import {
  extractFermiFromOutcarText,
  extractNonCollinearFromOutcarText,
  parseDoscarStream,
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
  OpenProjectWorkerPayloadResult,
  ReadNodeFileTextResult,
} from '../project/projectWorkspaceTypes';
import {
  collectDosWarnings,
  createEmptyStash,
  makeLoadedFileMeta,
  parseStructureTextSafe,
} from './electronicLoadHelpers';
import {
  createElectronicParserWorkerClient,
  type ElectronicParserPayload,
  type ElectronicParserWorkerClient,
  type ElectronicParserWorkerFactory,
} from './electronicParserWorkerClient';
import {
  OUTCAR_TAIL_BYTES,
  type ElectronicFileRoleKey,
  type ElectronicLoadedFileItem,
  type ElectronicParseProgress,
  type ElectronicRawStash,
} from './electronicWorkspaceTypes';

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
 * Reads lightweight non-stream bundle files (Structure, KPOINTS, EIGENVAL,
 * OUTCAR 256 KB tail) sequentially with step progress, and attaches deferred
 * zero-copy project source references for PROCAR and DOSCAR without buffering
 * either file into `memoryTextCacheRef` or IndexedDB `files` (ADR-038 / ADR-093).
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
    (bundle.eigenval ? 1 : 0) +
    (outcarCandidates.length > 0 ? 1 : 0) +
    (bundle.procar ? 1 : 0) +
    (bundle.doscar ? 1 : 0);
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

  // 3. EIGENVAL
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

  // 4. OUTCAR tail (256 KB, ADR-037) multi-candidate polling for Fermi reference & SOC hint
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
      if (readableOutcarCount > 0) {
        const primaryOutcar = outcarCandidates[0]?.source.entry;
        const primaryName =
          primaryOutcar?.relativePath || primaryOutcar?.name || 'OUTCAR';
        if (!bundle.doscar) {
          warnings.push(
            t('runtime.electronicNoFermiInOutcar', { name: primaryName }),
          );
        } else {
          // Defer until DOSCAR Worker parse completes so warning emits iff DOSCAR fails/is uncached
          nextStash.outcarNoFermiWarningName = primaryName;
        }
      }
      if (uncachedOutcars.length > 0) {
        const firstUncached = uncachedOutcars[0]!;
        const uncachedOutcarItem: ElectronicLoadedFileItem = {
          ...makeLoadedFileMeta('outcar', firstUncached.entry),
          status: 'uncached',
          note: firstUncached.message,
        };
        if (!bundle.doscar || !(bundle.doscar.isSibling || !bundle.hasBand)) {
          uncached.push(uncachedOutcarItem);
        } else {
          nextStash.pendingUncachedOutcar = uncachedOutcarItem;
        }
      }
    }
  }

  // 5. Deferred zero-copy PROCAR source reference
  if (bundle.procar) {
    nextStash.procarProjectSource = {
      nodeId: bundle.procar.nodeId,
      relativePath: bundle.procar.entry.relativePath,
    };
    nextStash.procarMeta = makeLoadedFileMeta('procar', bundle.procar.entry);
  }

  // 6. Deferred zero-copy DOSCAR source reference (never buffered via readNodeFileText)
  if (bundle.doscar) {
    nextStash.doscarProjectSource = {
      nodeId: bundle.doscar.nodeId,
      relativePath: bundle.doscar.entry.relativePath,
    };
    nextStash.doscarIsSibling = bundle.doscar.isSibling || !bundle.hasBand;
    nextStash.doscarMeta = makeLoadedFileMeta('doscar', bundle.doscar.entry);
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
  readonly openProjectWorkerPayload?: (
    nodeId: string,
    fileRelativePath: string,
  ) => Promise<OpenProjectWorkerPayloadResult>;
  /** Legacy compatibility reader used ONLY when `openProjectWorkerPayload` is not provided. */
  readonly readNodeFileText?: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<ReadNodeFileTextResult>;
  readonly parserWorkerClient?: ElectronicParserWorkerClient;
  readonly parserWorkerFactory?: ElectronicParserWorkerFactory;
  readonly forceParserFallback?: boolean;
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

function getPayloadReportedTotalBytes(payload: ElectronicParserPayload): number | null {
  if (payload.kind === 'deflate-blob') {
    return payload.uncompressedSize > 0 ? payload.uncompressedSize : null;
  }
  return payload.totalBytes > 0 ? payload.totalBytes : null;
}

/**
 * Parses stashed KPOINTS, EIGENVAL, and offloads PROCAR & DOSCAR through
 * `electronicParserWorkerClient` in strict PROCAR-before-DOSCAR order (so
 * 4-component SOC detection disambiguates 16-column DOSCAR), emitting
 * `phase: 'procar'` / `phase: 'doscar'` progress and enforcing ADR-073
 * AbortSignal + generation staleness guards.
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
    openProjectWorkerPayload,
    readNodeFileText,
    parserWorkerClient,
    parserWorkerFactory,
    forceParserFallback,
    onProgress,
    t,
  } = params;

  const warnings: string[] = [...extraWarnings];
  const loaded: ElectronicLoadedFileItem[] = [];
  const uncached: ElectronicLoadedFileItem[] = [...extraUncached];

  if (stash.structureMeta) loaded.push(stash.structureMeta);
  if (stash.kpointsMeta) loaded.push(stash.kpointsMeta);
  if (stash.eigenvalMeta) loaded.push(stash.eigenvalMeta);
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

  const ownedTempClientRef: { current: ElectronicParserWorkerClient | null } = {
    current: null,
  };
  const getWorkerClient = (): ElectronicParserWorkerClient => {
    if (parserWorkerClient) return parserWorkerClient;
    if (!ownedTempClientRef.current) {
      ownedTempClientRef.current = createElectronicParserWorkerClient({
        ...(parserWorkerFactory ? { workerFactory: parserWorkerFactory } : {}),
        ...(forceParserFallback ? { forceFallback: true } : {}),
      });
    }
    return ownedTempClientRef.current;
  };

  try {
    // 1. Parse PROCAR before DOSCAR so 4-component SOC detection disambiguates 16-column DOSCAR
    let nextProjected: ProjectedBandData | null = stash.procarProjected;
    let nextProcarBand: BandStructureData | null = stash.procarBandStructure;

    const needsProcarParse =
      (stash.procarFile !== null || stash.procarProjectSource !== null) &&
      (nextProjected === null || stash.procarContextKey !== contextKey);

    if (needsProcarParse) {
      let procarPayload: ElectronicParserPayload | null = null;
      let fallbackStream: AsyncIterable<Uint8Array> | null = null;
      let totalBytes: number | null = null;
      const procarName = stash.procarMeta?.name ?? 'PROCAR';

      if (stash.procarFile) {
        procarPayload = {
          kind: 'blob',
          blob: stash.procarFile,
          totalBytes: stash.procarFile.size,
        };
        totalBytes = stash.procarFile.size;
      } else if (stash.procarProjectSource) {
        if (openProjectWorkerPayload) {
          const opened = await openProjectWorkerPayload(
            stash.procarProjectSource.nodeId,
            stash.procarProjectSource.relativePath,
          );
          if (isStale()) return { aborted: true };
          if (opened.ok) {
            procarPayload = opened.payload;
            totalBytes = getPayloadReportedTotalBytes(opened.payload);
            if (stash.procarMeta && totalBytes !== null && totalBytes > 0) {
              stash.procarMeta = {
                ...stash.procarMeta,
                size: totalBytes,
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
        } else {
          // Legacy fallback when caller only provides openProjectFileStream (e.g. unit test mocks)
          const opened = await openProjectFileStream(
            stash.procarProjectSource.nodeId,
            stash.procarProjectSource.relativePath,
          );
          if (isStale()) return { aborted: true };
          if (opened.ok) {
            fallbackStream = opened.stream;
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
      }

      if (procarPayload || fallbackStream) {
        onProgress({
          active: true,
          phase: 'procar',
          fileName: procarName,
          bytesRead: 0,
          totalBytes,
          percent: totalBytes && totalBytes > 0 ? 0 : null,
        });

        try {
          const parsedProcar = procarPayload
            ? await getWorkerClient().parseProcar({
                payload: procarPayload,
                context,
                signal,
                ...(parserWorkerFactory ? { workerFactory: parserWorkerFactory } : {}),
                ...(forceParserFallback !== undefined
                  ? { forceFallback: forceParserFallback }
                  : {}),
                onProgress: (ev) => {
                  if (isStale()) return;
                  onProgress({
                    active: true,
                    phase: 'procar',
                    fileName: procarName,
                    bytesRead: ev.loadedBytes,
                    totalBytes: ev.totalBytes,
                    percent: ev.percent,
                  });
                },
              })
            : await parseProcarStream(fallbackStream!, {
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

    // 2. Parse DOSCAR with merged OUTCAR + PROCAR non-collinear SOC hint (v1.3.10 contract)
    const resolvedIsNonCollinear: boolean | undefined =
      stash.outcarIsNonCollinear === true || nextProjected?.isNonCollinear === true
        ? true
        : stash.outcarIsNonCollinear === false
          ? false
          : undefined;
    const doscarContextKey = `${stash.structureMeta?.path ?? 'none'}|nc:${resolvedIsNonCollinear ?? 'auto'}`;

    let nextDos: DosData | null = stash.doscarData;
    const needsDoscarParse =
      (stash.doscarFile !== null || stash.doscarProjectSource !== null) &&
      (nextDos === null || stash.doscarContextKey !== doscarContextKey);

    if (needsDoscarParse) {
      let doscarPayload: ElectronicParserPayload | null = null;
      let fallbackDosStream: AsyncIterable<Uint8Array> | null = null;
      let totalBytes: number | null = null;
      const doscarName = stash.doscarMeta?.name ?? 'DOSCAR';

      if (stash.doscarFile) {
        doscarPayload = {
          kind: 'blob',
          blob: stash.doscarFile,
          totalBytes: stash.doscarFile.size,
        };
        totalBytes = stash.doscarFile.size;
      } else if (stash.doscarProjectSource) {
        if (openProjectWorkerPayload) {
          const opened = await openProjectWorkerPayload(
            stash.doscarProjectSource.nodeId,
            stash.doscarProjectSource.relativePath,
          );
          if (isStale()) return { aborted: true };
          if (opened.ok) {
            doscarPayload = opened.payload;
            totalBytes = getPayloadReportedTotalBytes(opened.payload);
            if (stash.doscarMeta && totalBytes !== null && totalBytes > 0) {
              stash.doscarMeta = {
                ...stash.doscarMeta,
                size: totalBytes,
                sizeKnown: true,
              };
            }
          } else if (opened.code === 'uncached-after-reload') {
            if (stash.doscarMeta) {
              uncached.push({
                ...stash.doscarMeta,
                status: 'uncached',
                note: opened.message,
              });
            }
          } else {
            warnings.push(`DOSCAR: ${opened.message}`);
          }
        } else if (readNodeFileText) {
          // Legacy fallback when caller does not supply openProjectWorkerPayload (e.g. older unit test harnesses)
          const legacyText = await readNodeFileText(
            stash.doscarProjectSource.nodeId,
            stash.doscarProjectSource.relativePath,
          );
          if (isStale()) return { aborted: true };
          if (legacyText.ok) {
            const bytes = new TextEncoder().encode(legacyText.text);
            doscarPayload = {
              kind: 'bytes',
              bytes,
              totalBytes: bytes.byteLength,
            };
            totalBytes = bytes.byteLength;
            if (stash.doscarMeta && bytes.byteLength > 0) {
              stash.doscarMeta = {
                ...stash.doscarMeta,
                size: bytes.byteLength,
                sizeKnown: true,
              };
            }
          } else if (legacyText.code === 'uncached-after-reload') {
            if (stash.doscarMeta) {
              uncached.push({
                ...stash.doscarMeta,
                status: 'uncached',
                note: legacyText.message,
              });
            }
          } else {
            warnings.push(`DOSCAR: ${legacyText.message}`);
          }
        } else {
          const opened = await openProjectFileStream(
            stash.doscarProjectSource.nodeId,
            stash.doscarProjectSource.relativePath,
          );
          if (isStale()) return { aborted: true };
          if (opened.ok) {
            fallbackDosStream = opened.stream;
            totalBytes = opened.totalBytes;
            if (stash.doscarMeta && opened.totalBytes > 0) {
              stash.doscarMeta = {
                ...stash.doscarMeta,
                size: opened.totalBytes,
                sizeKnown: true,
              };
            }
          } else if (opened.code === 'uncached-after-reload') {
            if (stash.doscarMeta) {
              uncached.push({
                ...stash.doscarMeta,
                status: 'uncached',
                note: opened.message,
              });
            }
          } else {
            warnings.push(`DOSCAR: ${opened.message}`);
          }
        }
      }

      if (doscarPayload || fallbackDosStream) {
        onProgress({
          active: true,
          phase: 'doscar',
          fileName: doscarName,
          bytesRead: 0,
          totalBytes,
          percent: totalBytes && totalBytes > 0 ? 0 : null,
        });

        try {
          nextDos = doscarPayload
            ? await getWorkerClient().parseDoscar({
                payload: doscarPayload,
                context,
                ...(resolvedIsNonCollinear !== undefined
                  ? { isNonCollinear: resolvedIsNonCollinear }
                  : {}),
                signal,
                ...(parserWorkerFactory ? { workerFactory: parserWorkerFactory } : {}),
                ...(forceParserFallback !== undefined
                  ? { forceFallback: forceParserFallback }
                  : {}),
                onProgress: (ev) => {
                  if (isStale()) return;
                  onProgress({
                    active: true,
                    phase: 'doscar',
                    fileName: doscarName,
                    bytesRead: ev.loadedBytes,
                    totalBytes: ev.totalBytes,
                    percent: ev.percent,
                  });
                },
              })
            : await parseDoscarStream(fallbackDosStream!, context, {
                ...(resolvedIsNonCollinear !== undefined
                  ? { isNonCollinear: resolvedIsNonCollinear }
                  : {}),
                ...(totalBytes !== null ? { totalBytes } : {}),
                signal,
                onProgress: (loadedBytes, total) => {
                  if (isStale()) return;
                  const effectiveTotal = total ?? totalBytes;
                  const percent =
                    effectiveTotal !== null && effectiveTotal > 0
                      ? Math.min(100, Math.round((loadedBytes / effectiveTotal) * 100))
                      : null;
                  onProgress({
                    active: true,
                    phase: 'doscar',
                    fileName: doscarName,
                    bytesRead: loadedBytes,
                    totalBytes: effectiveTotal,
                    percent,
                  });
                },
              });

          if (isStale()) return { aborted: true };

          stash.doscarData = nextDos;
          stash.doscarContextKey = doscarContextKey;
          warnings.push(...collectDosWarnings(nextDos, t));
        } catch (err) {
          if (isAbortError(err) || signal.aborted) {
            return { aborted: true };
          }
          warnings.push(
            err instanceof Error
              ? `DOSCAR: ${err.message}`
              : t('runtime.electronicParseDoscarFailed'),
          );
        }
      }
    } else if (nextDos !== null) {
      warnings.push(...collectDosWarnings(nextDos, t));
    }

    // Resolve deferred OUTCAR warnings / uncached entries once DOSCAR availability is known
    if (nextDos === null && stash.outcarFermi === null) {
      if (stash.outcarNoFermiWarningName) {
        warnings.push(
          t('runtime.electronicNoFermiInOutcar', { name: stash.outcarNoFermiWarningName }),
        );
      }
      if (stash.pendingUncachedOutcar) {
        uncached.push(stash.pendingUncachedOutcar);
      }
    }

    if (stash.doscarMeta && nextDos !== null) {
      loaded.push(stash.doscarMeta);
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
  } finally {
    ownedTempClientRef.current?.dispose();
  }
}
