/**
 * Thin ES Module Web Worker for VASP band unfolding (Popescu & Zunger 2012).
 *
 * Uses a local `DedicatedWorkerScopeLike` interface to cast `globalThis` without
 * modifying `tsconfig.json` or adding `/// <reference lib="webworker" />`.
 *
 * Architecture invariant: zero React, Three.js, components, hooks, renderer, or motion imports.
 */
import {
  UnfoldingError,
  unfoldWavecar,
  type BinarySliceReader,
  type UnfoldingProgress,
} from '../analysis/electronic/unfolding';
import {
  collectUnfoldingTransferables,
  type UnfoldingWorkerRequest,
  type UnfoldingWorkerResponse,
} from './unfoldingWorkerProtocol';

interface DedicatedWorkerScopeLike {
  onmessage: ((event: MessageEvent<UnfoldingWorkerRequest>) => void) | null;
  postMessage(message: UnfoldingWorkerResponse, transfer?: Transferable[]): void;
}

const workerScope = globalThis as unknown as DedicatedWorkerScopeLike;

const DEFAULT_PROGRESS_THROTTLE_MS = 40;

let activeSeq: number | null = null;
let activeAbortController: AbortController | null = null;

function createBlobSliceReader(source: Blob, sourceLabel: string): BinarySliceReader {
  const totalBytes = Number.isFinite(source.size) && source.size >= 0 ? source.size : 0;
  return {
    byteLength: totalBytes,
    sourceLabel,
    async readSlice(offset: number, length: number): Promise<ArrayBuffer> {
      const safeStart = Math.max(0, Math.min(totalBytes, offset));
      const safeEnd = Math.max(
        safeStart,
        Math.min(totalBytes, safeStart + Math.max(0, length)),
      );
      return await source.slice(safeStart, safeEnd).arrayBuffer();
    },
  };
}

function getNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

workerScope.onmessage = (event: MessageEvent<UnfoldingWorkerRequest>): void => {
  const message = event.data;
  if (!message) return;

  if (message.type === 'cancel') {
    if (activeSeq === message.seq && activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
      activeSeq = null;
    }
    return;
  }

  if (message.type !== 'run') return;

  if (activeAbortController) {
    activeAbortController.abort();
  }

  const { seq, source, params } = message;
  const controller = new AbortController();
  activeSeq = seq;
  activeAbortController = controller;

  const throttleMs =
    typeof params.progressThrottleMs === 'number' &&
    Number.isFinite(params.progressThrottleMs) &&
    params.progressThrottleMs >= 0
      ? params.progressThrottleMs
      : DEFAULT_PROGRESS_THROTTLE_MS;

  let lastProgressAt = -Infinity;
  let lastPhase: UnfoldingProgress['phase'] | null = null;

  const emitProgress = (progress: UnfoldingProgress): void => {
    if (controller.signal.aborted || activeSeq !== seq) return;
    const now = getNowMs();
    const isPhaseTransition = progress.phase !== lastPhase;
    const isTerminal = progress.fraction >= 1;
    if (!isPhaseTransition && !isTerminal && now - lastProgressAt < throttleMs) {
      return;
    }
    lastProgressAt = now;
    lastPhase = progress.phase;
    workerScope.postMessage({
      type: 'progress',
      seq,
      progress,
    });
  };

  const inferredName =
    params.sourceLabel ??
    ('name' in source && typeof (source as File).name === 'string' && (source as File).name
      ? (source as File).name
      : 'WAVECAR');

  const reader = createBlobSliceReader(source, inferredName);

  void unfoldWavecar({
    reader,
    transformMatrix: params.transformMatrix,
    ...(params.vertices !== undefined ? { vertices: params.vertices } : {}),
    ...(params.pointsPerSegment !== undefined
      ? { pointsPerSegment: params.pointsPerSegment }
      : {}),
    ...(params.sampledPath !== undefined ? { sampledPath: params.sampledPath } : {}),
    ...(params.primitiveLattice !== undefined
      ? { primitiveLattice: params.primitiveLattice }
      : {}),
    ...(params.referenceEFermi !== undefined
      ? { referenceEFermi: params.referenceEFermi }
      : {}),
    ...(params.energyWindowRel !== undefined
      ? { energyWindowRel: params.energyWindowRel }
      : {}),
    ...(params.gammaHalfAxis !== undefined ? { gammaHalfAxis: params.gammaHalfAxis } : {}),
    ...(params.scfKpointOffset !== undefined ? { scfKpointOffset: params.scfKpointOffset } : {}),
    ...(params.kMatchTolerance !== undefined
      ? { kMatchTolerance: params.kMatchTolerance }
      : {}),
    signal: controller.signal,
    onProgress: emitProgress,
  })
    .then((result) => {
      if (activeSeq === seq) {
        activeSeq = null;
        activeAbortController = null;
      }
      if (controller.signal.aborted) return;
      const transferables = collectUnfoldingTransferables(result);
      workerScope.postMessage(
        {
          type: 'result',
          seq,
          result,
        },
        transferables,
      );
    })
    .catch((err: unknown) => {
      if (activeSeq === seq) {
        activeSeq = null;
        activeAbortController = null;
      }
      const code = err instanceof UnfoldingError ? err.code : 'UNKNOWN';
      const errorMessage = err instanceof Error ? err.message : String(err);
      workerScope.postMessage({
        type: 'error',
        seq,
        code,
        message: errorMessage,
      });
    });
};
