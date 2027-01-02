/**
 * Zero-React main-thread client for the dedicated ES Module electronic parser
 * Web Worker (`src/workers/electronicParser.worker.ts`, ADR-076 / ADR-093).
 *
 * Lifecycle policy:
 * - Spawns a dedicated ES Module Worker per parse request via
 *   `new URL('../../workers/electronicParser.worker.ts', import.meta.url)`
 *   and immediately calls `worker.terminate()` on completion, error,
 *   `AbortSignal` trigger, or `dispose()` for < 50 ms hard preemption and
 *   immediate Worker heap reclamation.
 * - Falls back cleanly to main-thread streaming (`yieldOnProgress: true`,
 *   ADR-055) when `forceFallback` is enabled or `typeof Worker === 'undefined'`.
 *
 * Architecture invariant: zero React, Three.js, or `src/components/` imports.
 */
import { parseDoscarStream } from '../../analysis/electronic/doscarParser';
import {
  parseProcarStream,
  type ProcarParseResult,
} from '../../analysis/electronic/procarParser';
import {
  ElectronicParseError,
  type DosData,
  type ElectronicStructureContext,
} from '../../analysis/electronic/types';
import {
  DEFAULT_ELECTRONIC_PARSER_PROGRESS_MS,
  ElectronicDeflateLimitError,
  collectPayloadTransferables,
  computeElectronicPercent,
  createElectronicAbortError,
  getPayloadTotalBytes,
  payloadToChunkIterable,
  type ElectronicParserPayload,
  type ElectronicParserProgressEvent,
  type ElectronicParserWorkerRequest,
  type ElectronicParserWorkerResponse,
} from '../../workers/electronicParserProtocol';

export type {
  ElectronicParserPayload,
  ElectronicParserProgressEvent,
};

export interface ElectronicParserWorkerLike {
  onmessage: ((event: MessageEvent<ElectronicParserWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror?: ((event: MessageEvent) => void) | null;
  postMessage(message: ElectronicParserWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
}

export type ElectronicParserWorkerFactory = () => ElectronicParserWorkerLike;

export interface ParseDoscarWorkerOptions {
  readonly payload: ElectronicParserPayload;
  readonly context?: ElectronicStructureContext;
  readonly isNonCollinear?: boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: ElectronicParserProgressEvent) => void;
  readonly progressIntervalMs?: number;
  readonly forceFallback?: boolean;
  readonly workerFactory?: ElectronicParserWorkerFactory;
}

export interface ParseProcarWorkerOptions {
  readonly payload: ElectronicParserPayload;
  readonly context?: ElectronicStructureContext;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: ElectronicParserProgressEvent) => void;
  readonly progressIntervalMs?: number;
  readonly forceFallback?: boolean;
  readonly workerFactory?: ElectronicParserWorkerFactory;
}

export interface ElectronicParserWorkerClient {
  parseDoscar(options: ParseDoscarWorkerOptions): Promise<DosData>;
  parseProcar(options: ParseProcarWorkerOptions): Promise<ProcarParseResult>;
  dispose(): void;
}

export interface CreateElectronicParserWorkerClientOptions {
  readonly workerFactory?: ElectronicParserWorkerFactory;
  readonly forceFallback?: boolean;
}

function getNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function createDefaultElectronicParserWorker(): ElectronicParserWorkerLike {
  return new Worker(
    new URL('../../workers/electronicParser.worker.ts', import.meta.url),
    { type: 'module' },
  ) as unknown as ElectronicParserWorkerLike;
}

function reconstructWorkerError(
  code: 'PARSE_ERROR' | 'DEFLATE_LIMIT' | 'ABORTED' | 'UNKNOWN',
  message: string,
  line?: number,
): Error {
  if (code === 'PARSE_ERROR') {
    // ElectronicParseError constructor prepends `Line N: ` when `line` is supplied,
    // so strip any already-prepended prefix to keep the message clean and exact.
    const cleanMessage =
      line !== undefined && message.startsWith(`Line ${line}: `)
        ? message.slice(`Line ${line}: `.length)
        : message;
    return new ElectronicParseError(cleanMessage, line);
  }
  if (code === 'DEFLATE_LIMIT') {
    return new ElectronicDeflateLimitError(message, 0);
  }
  if (code === 'ABORTED') {
    return createElectronicAbortError(message);
  }
  return new Error(message);
}

function createThrottledProgressEmitter(
  declaredTotalBytes: number | null,
  throttleMs: number,
  signal: AbortSignal | undefined,
  onProgress: ((progress: ElectronicParserProgressEvent) => void) | undefined,
): ((loadedBytes: number, totalBytes?: number | null) => void) | undefined {
  if (!onProgress) return undefined;
  let lastEmittedAt = -Infinity;
  return (loadedBytes: number, totalBytes?: number | null): void => {
    if (signal?.aborted) return;
    const effectiveTotal =
      typeof totalBytes === 'number' && Number.isFinite(totalBytes) && totalBytes > 0
        ? totalBytes
        : declaredTotalBytes;
    const now = getNowMs();
    const isTerminal = effectiveTotal !== null && loadedBytes >= effectiveTotal;
    if (!isTerminal && now - lastEmittedAt < throttleMs) {
      return;
    }
    lastEmittedAt = now;
    onProgress({
      loadedBytes,
      totalBytes: effectiveTotal,
      percent: computeElectronicPercent(loadedBytes, effectiveTotal),
    });
  };
}

async function runFallbackDoscar(options: ParseDoscarWorkerOptions): Promise<DosData> {
  const { payload, context, isNonCollinear, signal, onProgress } = options;
  if (signal?.aborted) {
    throw createElectronicAbortError('DOSCAR parsing aborted.');
  }
  const throttleMs =
    typeof options.progressIntervalMs === 'number' &&
    Number.isFinite(options.progressIntervalMs) &&
    options.progressIntervalMs >= 0
      ? options.progressIntervalMs
      : DEFAULT_ELECTRONIC_PARSER_PROGRESS_MS;
  const declaredTotalBytes = getPayloadTotalBytes(payload);
  const emitProgress = createThrottledProgressEmitter(
    declaredTotalBytes,
    throttleMs,
    signal,
    onProgress,
  );
  const chunks = payloadToChunkIterable(payload, signal);
  const result = await parseDoscarStream(chunks, context, {
    ...(isNonCollinear !== undefined ? { isNonCollinear } : {}),
    ...(declaredTotalBytes !== null ? { totalBytes: declaredTotalBytes } : {}),
    progressIntervalMs: throttleMs,
    yieldOnProgress: true,
    ...(signal ? { signal } : {}),
    ...(emitProgress ? { onProgress: emitProgress } : {}),
  });
  if (signal?.aborted) {
    throw createElectronicAbortError('DOSCAR parsing aborted.');
  }
  return result;
}

async function runFallbackProcar(
  options: ParseProcarWorkerOptions,
): Promise<ProcarParseResult> {
  const { payload, context, signal, onProgress } = options;
  if (signal?.aborted) {
    throw createElectronicAbortError('PROCAR parsing aborted.');
  }
  const throttleMs =
    typeof options.progressIntervalMs === 'number' &&
    Number.isFinite(options.progressIntervalMs) &&
    options.progressIntervalMs >= 0
      ? options.progressIntervalMs
      : DEFAULT_ELECTRONIC_PARSER_PROGRESS_MS;
  const declaredTotalBytes = getPayloadTotalBytes(payload);
  const emitProgress = createThrottledProgressEmitter(
    declaredTotalBytes,
    throttleMs,
    signal,
    onProgress,
  );
  const chunks = payloadToChunkIterable(payload, signal);
  const result = await parseProcarStream(chunks, {
    ...(context ?? {}),
    totalBytes: declaredTotalBytes,
    progressIntervalMs: throttleMs,
    yieldOnProgress: true,
    ...(signal ? { signal } : {}),
    ...(emitProgress ? { onProgress: emitProgress } : {}),
  });
  if (signal?.aborted) {
    throw createElectronicAbortError('PROCAR parsing aborted.');
  }
  return result;
}

/**
 * Create a zero-React client managing single-shot ES Module parser Workers
 * with immediate `worker.terminate()` lifecycle cleanup and main-thread fallback.
 */
export function createElectronicParserWorkerClient(
  clientOptions?: CreateElectronicParserWorkerClientOptions,
): ElectronicParserWorkerClient {
  let nextSeq = 0;
  const activeCleanupHandlers = new Set<() => void>();

  const runWorkerRequest = <TResult>(args: {
    readonly buildRequest: (seq: number) => ElectronicParserWorkerRequest;
    readonly expectedResultType: 'doscar-result' | 'procar-result';
    readonly payload: ElectronicParserPayload;
    readonly signal?: AbortSignal;
    readonly onProgress?: (progress: ElectronicParserProgressEvent) => void;
    readonly workerFactory?: ElectronicParserWorkerFactory;
  }): Promise<TResult> => {
    const seq = ++nextSeq;
    const factory =
      args.workerFactory ??
      clientOptions?.workerFactory ??
      createDefaultElectronicParserWorker;

    return new Promise<TResult>((resolve, reject) => {
      let settled = false;
      let worker: ElectronicParserWorkerLike;

      try {
        worker = factory();
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      const cleanup = (): void => {
        activeCleanupHandlers.delete(disposeAndReject);
        if (args.signal) {
          args.signal.removeEventListener('abort', onAbort);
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

      const resolveOnce = (result: TResult): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const onAbort = (): void => {
        rejectOnce(createElectronicAbortError('Electronic parsing aborted.'));
      };

      const disposeAndReject = (): void => {
        rejectOnce(createElectronicAbortError('Electronic parser client was disposed.'));
      };

      activeCleanupHandlers.add(disposeAndReject);
      if (args.signal) {
        if (args.signal.aborted) {
          onAbort();
          return;
        }
        args.signal.addEventListener('abort', onAbort, { once: true });
      }

      worker.onmessage = (event: MessageEvent<ElectronicParserWorkerResponse>): void => {
        if (settled) return;
        const msg = event.data;
        if (!msg || msg.seq !== seq) {
          return;
        }
        if (msg.type === 'progress') {
          args.onProgress?.({
            loadedBytes: msg.loadedBytes,
            totalBytes: msg.totalBytes,
            percent: msg.percent,
          });
          return;
        }
        if (msg.type === args.expectedResultType) {
          resolveOnce(msg.result as TResult);
          return;
        }
        if (msg.type === 'error') {
          rejectOnce(reconstructWorkerError(msg.code, msg.message, msg.line));
        }
      };

      worker.onerror = (event: ErrorEvent): void => {
        const message =
          event?.message || 'Unexpected error inside electronic parser Web Worker.';
        rejectOnce(new Error(message));
      };

      if ('onmessageerror' in worker) {
        worker.onmessageerror = (): void => {
          rejectOnce(new Error('Failed to deserialize electronic parser Web Worker message.'));
        };
      }

      try {
        const request = args.buildRequest(seq);
        const transferables = collectPayloadTransferables(args.payload);
        if (transferables.length > 0) {
          worker.postMessage(request, transferables);
        } else {
          worker.postMessage(request);
        }
      } catch (err) {
        rejectOnce(err instanceof Error ? err : new Error(String(err)));
      }
    });
  };

  const shouldUseWorker = (
    forceFallback: boolean | undefined,
    workerFactory: ElectronicParserWorkerFactory | undefined,
  ): boolean => {
    const effectiveFallback = forceFallback ?? clientOptions?.forceFallback ?? false;
    if (effectiveFallback) return false;
    const effectiveFactory = workerFactory ?? clientOptions?.workerFactory;
    return effectiveFactory !== undefined || typeof Worker !== 'undefined';
  };

  const parseDoscar = async (options: ParseDoscarWorkerOptions): Promise<DosData> => {
    if (options.signal?.aborted) {
      throw createElectronicAbortError('DOSCAR parsing aborted.');
    }
    if (!shouldUseWorker(options.forceFallback, options.workerFactory)) {
      return await runFallbackDoscar(options);
    }
    return await runWorkerRequest<DosData>({
      buildRequest: (seq) => ({
        type: 'parse-doscar',
        seq,
        payload: options.payload,
        ...(options.context !== undefined ? { context: options.context } : {}),
        ...(options.isNonCollinear !== undefined
          ? { isNonCollinear: options.isNonCollinear }
          : {}),
        ...(options.progressIntervalMs !== undefined
          ? { progressIntervalMs: options.progressIntervalMs }
          : {}),
      }),
      expectedResultType: 'doscar-result',
      payload: options.payload,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      ...(options.workerFactory ? { workerFactory: options.workerFactory } : {}),
    });
  };

  const parseProcar = async (
    options: ParseProcarWorkerOptions,
  ): Promise<ProcarParseResult> => {
    if (options.signal?.aborted) {
      throw createElectronicAbortError('PROCAR parsing aborted.');
    }
    if (!shouldUseWorker(options.forceFallback, options.workerFactory)) {
      return await runFallbackProcar(options);
    }
    return await runWorkerRequest<ProcarParseResult>({
      buildRequest: (seq) => ({
        type: 'parse-procar',
        seq,
        payload: options.payload,
        ...(options.context !== undefined ? { context: options.context } : {}),
        ...(options.progressIntervalMs !== undefined
          ? { progressIntervalMs: options.progressIntervalMs }
          : {}),
      }),
      expectedResultType: 'procar-result',
      payload: options.payload,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      ...(options.workerFactory ? { workerFactory: options.workerFactory } : {}),
    });
  };

  const dispose = (): void => {
    for (const cleanup of Array.from(activeCleanupHandlers)) {
      cleanup();
    }
    activeCleanupHandlers.clear();
  };

  return { parseDoscar, parseProcar, dispose };
}
