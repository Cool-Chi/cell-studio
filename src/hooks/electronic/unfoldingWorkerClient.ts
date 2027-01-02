/**
 * Zero-React main-thread client for the ES Module band-unfolding Web Worker.
 *
 * Lifecycle policy:
 * - Spawns a dedicated ES Module Web Worker per unfolding request via
 *   `new URL('../../workers/bandUnfolding.worker.ts', import.meta.url)` (ADR-009 safe)
 *   and calls `worker.terminate()` immediately upon completion, error, or abort so
 *   large complex plane-wave buffers never linger in memory.
 * - Guards against race conditions with monotonic request sequence numbers and
 *   immediate `AbortSignal` termination.
 * - Automatically falls back to event-loop-yielding async execution in environments
 *   without `Worker` (e.g. Vitest Node runtime).
 *
 * Architecture invariant: zero React, Three.js, or `src/components/` imports.
 */
import {
  UnfoldingError,
  unfoldWavecar,
  type BinarySliceReader,
  type UnfoldingComputationResult,
  type UnfoldingProgress,
} from '../../analysis/electronic/unfolding';
import type {
  BinarySliceSourceLike,
  UnfoldingWorkerRequest,
  UnfoldingWorkerResponse,
  UnfoldingWorkerRunParams,
} from '../../workers/unfoldingWorkerProtocol';

export type { BinarySliceSourceLike, UnfoldingWorkerRunParams };

export interface WorkerLike {
  onmessage: ((event: MessageEvent<UnfoldingWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror?: ((event: MessageEvent) => void) | null;
  postMessage(message: UnfoldingWorkerRequest): void;
  terminate(): void;
}

export type UnfoldingWorkerFactory = () => WorkerLike;

export interface RunBandUnfoldingOptions {
  readonly source: BinarySliceSourceLike;
  readonly params: UnfoldingWorkerRunParams;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: UnfoldingProgress) => void;
  /** Force main-thread async fallback even when `Worker` is globally defined. */
  readonly forceFallback?: boolean;
  /** Optional worker factory override for deterministic unit tests. */
  readonly workerFactory?: UnfoldingWorkerFactory;
}

export interface BandUnfoldingWorkerClient {
  /** Execute a band unfolding request in an isolated Worker (or async fallback). */
  run(options: RunBandUnfoldingOptions): Promise<UnfoldingComputationResult>;
  /** Immediately terminate all in-flight Workers owned by this client. */
  dispose(): void;
}

export interface CreateBandUnfoldingWorkerClientOptions {
  readonly workerFactory?: UnfoldingWorkerFactory;
}

const DEFAULT_PROGRESS_THROTTLE_MS = 40;
const FALLBACK_YIELD_BUDGET_MS = 12;

function getNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function createDefaultUnfoldingWorker(): WorkerLike {
  return new Worker(
    new URL('../../workers/bandUnfolding.worker.ts', import.meta.url),
    { type: 'module' },
  ) as unknown as WorkerLike;
}

function createYieldingSliceReader(
  source: BinarySliceSourceLike,
  sourceLabel: string,
  signal?: AbortSignal,
): BinarySliceReader {
  const totalBytes = Number.isFinite(source.size) && source.size >= 0 ? source.size : 0;
  let lastYieldAt = getNowMs();

  return {
    byteLength: totalBytes,
    sourceLabel,
    async readSlice(offset: number, length: number): Promise<ArrayBuffer> {
      if (signal?.aborted) {
        throw new UnfoldingError('ABORTED', 'Band unfolding was cancelled.');
      }
      const now = getNowMs();
      if (now - lastYieldAt >= FALLBACK_YIELD_BUDGET_MS) {
        await yieldToEventLoop();
        lastYieldAt = getNowMs();
        if (signal?.aborted) {
          throw new UnfoldingError('ABORTED', 'Band unfolding was cancelled.');
        }
      }
      const safeStart = Math.max(0, Math.min(totalBytes, offset));
      const safeEnd = Math.max(
        safeStart,
        Math.min(totalBytes, safeStart + Math.max(0, length)),
      );
      return await source.slice(safeStart, safeEnd).arrayBuffer();
    },
  };
}

async function runFallbackUnfolding(
  options: RunBandUnfoldingOptions,
): Promise<UnfoldingComputationResult> {
  const { source, params, signal, onProgress } = options;
  if (signal?.aborted) {
    throw new UnfoldingError('ABORTED', 'Band unfolding was cancelled.');
  }

  const throttleMs =
    typeof params.progressThrottleMs === 'number' &&
    Number.isFinite(params.progressThrottleMs) &&
    params.progressThrottleMs >= 0
      ? params.progressThrottleMs
      : DEFAULT_PROGRESS_THROTTLE_MS;

  let lastProgressAt = -Infinity;
  let lastPhase: UnfoldingProgress['phase'] | null = null;

  const throttledProgress = onProgress
    ? (progress: UnfoldingProgress): void => {
        if (signal?.aborted) return;
        const now = getNowMs();
        const isPhaseTransition = progress.phase !== lastPhase;
        const isTerminal = progress.fraction >= 1;
        if (!isPhaseTransition && !isTerminal && now - lastProgressAt < throttleMs) {
          return;
        }
        lastProgressAt = now;
        lastPhase = progress.phase;
        onProgress(progress);
      }
    : undefined;

  const sourceLabel = params.sourceLabel ?? source.name ?? 'WAVECAR';
  const reader = createYieldingSliceReader(source, sourceLabel, signal);

  // Yield once before kicking off heavy synchronous FFT / G-vector loops
  await yieldToEventLoop();
  if (signal?.aborted) {
    throw new UnfoldingError('ABORTED', 'Band unfolding was cancelled.');
  }

  const result = await unfoldWavecar({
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
    ...(signal ? { signal } : {}),
    ...(throttledProgress ? { onProgress: throttledProgress } : {}),
  });

  if (signal?.aborted) {
    throw new UnfoldingError('ABORTED', 'Band unfolding was cancelled.');
  }

  return result;
}

/**
 * Create a stateful client that tracks monotonic request sequence numbers and
 * spawns/terminates a dedicated ES Module Web Worker per unfolding run.
 */
export function createBandUnfoldingWorkerClient(
  clientOptions?: CreateBandUnfoldingWorkerClientOptions,
): BandUnfoldingWorkerClient {
  let nextSeq = 0;
  const activeCleanupHandlers = new Set<() => void>();

  const run = async (
    options: RunBandUnfoldingOptions,
  ): Promise<UnfoldingComputationResult> => {
    const { source, params, signal, onProgress, forceFallback } = options;
    if (signal?.aborted) {
      throw new UnfoldingError('ABORTED', 'Band unfolding was cancelled.');
    }

    const customFactory = options.workerFactory ?? clientOptions?.workerFactory;
    const canUseBrowserWorker =
      !forceFallback &&
      typeof Worker !== 'undefined' &&
      typeof Blob !== 'undefined' &&
      source instanceof Blob;
    const shouldUseWorker = !forceFallback && (customFactory !== undefined || canUseBrowserWorker);

    if (!shouldUseWorker) {
      return await runFallbackUnfolding(options);
    }

    const seq = ++nextSeq;
    const factory = customFactory ?? createDefaultUnfoldingWorker;

    return await new Promise<UnfoldingComputationResult>((resolve, reject) => {
      let settled = false;
      let worker: WorkerLike;

      try {
        worker = factory();
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      const cleanup = (): void => {
        activeCleanupHandlers.delete(abortAndCleanup);
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        worker.onmessage = null;
        worker.onerror = null;
        if ('onmessageerror' in worker) {
          worker.onmessageerror = null;
        }
        try {
          worker.terminate();
        } catch {
          // Ignore secondary termination errors
        }
      };

      const rejectOnce = (err: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const resolveOnce = (result: UnfoldingComputationResult): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const onAbort = (): void => {
        rejectOnce(new UnfoldingError('ABORTED', 'Band unfolding was cancelled.'));
      };

      const abortAndCleanup = (): void => {
        rejectOnce(new UnfoldingError('ABORTED', 'Band unfolding client was disposed.'));
      };

      activeCleanupHandlers.add(abortAndCleanup);
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      worker.onmessage = (event: MessageEvent<UnfoldingWorkerResponse>): void => {
        if (settled) return;
        const msg = event.data;
        if (!msg || msg.seq !== seq) {
          return;
        }
        if (msg.type === 'progress') {
          onProgress?.(msg.progress);
          return;
        }
        if (msg.type === 'result') {
          resolveOnce(msg.result);
          return;
        }
        if (msg.type === 'error') {
          if (msg.code === 'UNKNOWN') {
            rejectOnce(new Error(msg.message));
          } else {
            rejectOnce(new UnfoldingError(msg.code, msg.message));
          }
        }
      };

      worker.onerror = (event: ErrorEvent): void => {
        const message =
          event?.message || 'Unexpected error inside band unfolding Web Worker.';
        rejectOnce(new Error(message));
      };

      if ('onmessageerror' in worker) {
        worker.onmessageerror = (): void => {
          rejectOnce(new Error('Failed to deserialize band unfolding Web Worker message.'));
        };
      }

      try {
        worker.postMessage({
          type: 'run',
          seq,
          source: source as Blob,
          params,
        });
      } catch (err) {
        rejectOnce(err instanceof Error ? err : new Error(String(err)));
      }
    });
  };

  const dispose = (): void => {
    for (const cleanup of Array.from(activeCleanupHandlers)) {
      cleanup();
    }
    activeCleanupHandlers.clear();
  };

  return { run, dispose };
}

/**
 * Convenience one-shot helper executing a single band unfolding run with
 * automatic Worker lifecycle cleanup and non-Worker environment fallback.
 */
export function runBandUnfolding(
  options: RunBandUnfoldingOptions,
): Promise<UnfoldingComputationResult> {
  const client = createBandUnfoldingWorkerClient(
    options.workerFactory ? { workerFactory: options.workerFactory } : undefined,
  );
  return client.run(options);
}
