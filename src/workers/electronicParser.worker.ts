/**
 * Dedicated ES Module Web Worker for streaming VASP DOSCAR and PROCAR parsing.
 *
 * Uses a local `DedicatedWorkerScopeLike` interface to cast `globalThis` without
 * modifying `tsconfig.json` or adding `/// <reference lib="webworker" />`.
 *
 * Key invariants:
 * - Zero React, Three.js, components, hooks, renderer, motion, or `node:*` imports.
 * - Accepts zero-copy three-source payloads (`blob`, `deflate-blob`, `bytes`),
 *   decompressing raw DEFLATE streams inside the Worker with `maxInflateBytes`
 *   bomb protection.
 * - Runs `parseDoscarStream` / `parseProcarStream` with `yieldOnProgress: false`,
 *   throttles progress messages (~50 ms), and transfers all backing Float32Array /
 *   Float64Array ArrayBuffers back via zero-copy Transferables.
 */
import { parseDoscarStream } from '../analysis/electronic/doscarParser';
import { parseProcarStream } from '../analysis/electronic/procarParser';
import { ElectronicParseError } from '../analysis/electronic/types';
import {
  DEFAULT_ELECTRONIC_PARSER_PROGRESS_MS,
  ElectronicDeflateLimitError,
  collectDosTransferables,
  collectProcarTransferables,
  computeElectronicPercent,
  getPayloadTotalBytes,
  isElectronicAbortError,
  payloadToChunkIterable,
  type ElectronicParserWorkerErrorCode,
  type ElectronicParserWorkerRequest,
  type ElectronicParserWorkerResponse,
} from './electronicParserProtocol';

export interface DedicatedWorkerScopeLike {
  onmessage: ((event: MessageEvent<ElectronicParserWorkerRequest>) => void) | null;
  postMessage(message: ElectronicParserWorkerResponse, transfer?: Transferable[]): void;
}

function getNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function classifyWorkerError(err: unknown): {
  readonly code: ElectronicParserWorkerErrorCode;
  readonly message: string;
  readonly line?: number;
} {
  if (err instanceof ElectronicParseError) {
    return {
      code: 'PARSE_ERROR',
      message: err.message,
      ...(err.line !== undefined ? { line: err.line } : {}),
    };
  }
  if (err instanceof ElectronicDeflateLimitError) {
    return {
      code: 'DEFLATE_LIMIT',
      message: err.message,
    };
  }
  if (isElectronicAbortError(err)) {
    return {
      code: 'ABORTED',
      message: err instanceof Error ? err.message : 'Electronic parsing aborted.',
    };
  }
  return {
    code: 'UNKNOWN',
    message: err instanceof Error ? err.message : String(err),
  };
}

/**
 * Bind message handlers for `electronicParser.worker.ts` onto the given worker
 * scope. Exported so real Worker integration tests can drive the production
 * handler directly without duplicating logic.
 */
export function attachElectronicParserWorker(scope: DedicatedWorkerScopeLike): void {
  let activeSeq: number | null = null;
  let activeAbortController: AbortController | null = null;

  scope.onmessage = (event: MessageEvent<ElectronicParserWorkerRequest>): void => {
    const message = event.data;
    if (!message) return;
    if (message.type !== 'parse-doscar' && message.type !== 'parse-procar') {
      return;
    }

    if (activeAbortController) {
      activeAbortController.abort();
    }

    const { seq, payload } = message;
    const controller = new AbortController();
    activeSeq = seq;
    activeAbortController = controller;

    const throttleMs =
      typeof message.progressIntervalMs === 'number' &&
      Number.isFinite(message.progressIntervalMs) &&
      message.progressIntervalMs >= 0
        ? message.progressIntervalMs
        : DEFAULT_ELECTRONIC_PARSER_PROGRESS_MS;

    const declaredTotalBytes = getPayloadTotalBytes(payload);
    let lastProgressAt = -Infinity;

    const emitProgress = (loadedBytes: number, totalBytes?: number | null): void => {
      if (controller.signal.aborted || activeSeq !== seq) return;
      const effectiveTotal =
        typeof totalBytes === 'number' && Number.isFinite(totalBytes) && totalBytes > 0
          ? totalBytes
          : declaredTotalBytes;
      const now = getNowMs();
      const isTerminal = effectiveTotal !== null && loadedBytes >= effectiveTotal;
      if (!isTerminal && now - lastProgressAt < throttleMs) {
        return;
      }
      lastProgressAt = now;
      scope.postMessage({
        type: 'progress',
        seq,
        loadedBytes,
        totalBytes: effectiveTotal,
        percent: computeElectronicPercent(loadedBytes, effectiveTotal),
      });
    };

    const chunks = payloadToChunkIterable(payload, controller.signal);

    if (message.type === 'parse-doscar') {
      void parseDoscarStream(chunks, message.context, {
        ...(message.isNonCollinear !== undefined
          ? { isNonCollinear: message.isNonCollinear }
          : {}),
        ...(declaredTotalBytes !== null ? { totalBytes: declaredTotalBytes } : {}),
        progressIntervalMs: throttleMs,
        yieldOnProgress: false,
        signal: controller.signal,
        onProgress: (loadedBytes, totalBytes) => {
          emitProgress(loadedBytes, totalBytes ?? declaredTotalBytes);
        },
      })
        .then((result) => {
          if (activeSeq === seq) {
            activeSeq = null;
            activeAbortController = null;
          }
          if (controller.signal.aborted) return;
          const transferables = collectDosTransferables(result);
          scope.postMessage(
            {
              type: 'doscar-result',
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
          const classified = classifyWorkerError(err);
          scope.postMessage({
            type: 'error',
            seq,
            code: classified.code,
            message: classified.message,
            ...(classified.line !== undefined ? { line: classified.line } : {}),
          });
        });
      return;
    }

    void parseProcarStream(chunks, {
      ...(message.context ?? {}),
      totalBytes: declaredTotalBytes,
      progressIntervalMs: throttleMs,
      yieldOnProgress: false,
      signal: controller.signal,
      onProgress: (bytesRead, totalBytes) => {
        emitProgress(bytesRead, totalBytes ?? declaredTotalBytes);
      },
    })
      .then((result) => {
        if (activeSeq === seq) {
          activeSeq = null;
          activeAbortController = null;
        }
        if (controller.signal.aborted) return;
        const transferables = collectProcarTransferables(result);
        scope.postMessage(
          {
            type: 'procar-result',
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
        const classified = classifyWorkerError(err);
        scope.postMessage({
          type: 'error',
          seq,
          code: classified.code,
          message: classified.message,
          ...(classified.line !== undefined ? { line: classified.line } : {}),
        });
      });
  };
}

// Auto-attach only inside a real DedicatedWorkerGlobalScope (avoid attaching
// when imported in Node/Vitest where `globalThis` is the test runner global).
const globalScopeCandidate = globalThis as unknown as DedicatedWorkerScopeLike & {
  window?: unknown;
  document?: unknown;
};
if (
  typeof globalScopeCandidate.postMessage === 'function' &&
  typeof globalScopeCandidate.window === 'undefined' &&
  typeof globalScopeCandidate.document === 'undefined'
) {
  attachElectronicParserWorker(globalScopeCandidate);
}
