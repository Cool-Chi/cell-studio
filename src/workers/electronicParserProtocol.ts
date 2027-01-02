/**
 * Shared message protocol, zero-copy three-source payload contract,
 * chunk-stream decoder (with raw DEFLATE bomb guard), and Transferable
 * ArrayBuffer collectors for the dedicated electronic parser Web Worker.
 *
 * Architecture invariant: zero React, Three.js, components, hooks, renderer,
 * motion, or `node:*` imports.
 */
import type { ProcarParseResult } from '../analysis/electronic/procarParser';
import type {
  DosData,
  ElectronicStructureContext,
} from '../analysis/electronic/types';

/** Default progress throttle interval (ms) for electronic parser Worker emissions. */
export const DEFAULT_ELECTRONIC_PARSER_PROGRESS_MS = 50;

/** Default chunk size (256 KiB) for legacy `Blob.slice().arrayBuffer()` fallback. */
const LEGACY_BLOB_SLICE_BYTES = 256 * 1024;

/**
 * Three-source zero-copy binary payload accepted by `electronicParser.worker.ts`:
 * - `'blob'`: local `File`, native handle `File`, or ZIP `METHOD_STORE` `Blob.slice()`
 * - `'deflate-blob'`: ZIP `METHOD_DEFLATE` raw compressed slice decompressed inside Worker
 * - `'bytes'`: `<= 4 MB` IDB / memory cached text encoded to UTF-8 `Uint8Array` Transferable
 */
export type ElectronicParserPayload =
  | {
      readonly kind: 'blob';
      readonly blob: Blob;
      readonly totalBytes: number;
    }
  | {
      readonly kind: 'deflate-blob';
      readonly blob: Blob;
      readonly uncompressedSize: number;
      readonly maxInflateBytes: number;
    }
  | {
      readonly kind: 'bytes';
      readonly bytes: Uint8Array;
      readonly totalBytes: number;
    };

export interface ElectronicParserProgressEvent {
  readonly loadedBytes: number;
  readonly totalBytes: number | null;
  readonly percent: number | null;
}

export type ElectronicParserWorkerErrorCode =
  | 'PARSE_ERROR'
  | 'DEFLATE_LIMIT'
  | 'ABORTED'
  | 'UNKNOWN';

export interface ParseDoscarWorkerRequest {
  readonly type: 'parse-doscar';
  readonly seq: number;
  readonly payload: ElectronicParserPayload;
  readonly context?: ElectronicStructureContext;
  readonly isNonCollinear?: boolean;
  readonly progressIntervalMs?: number;
}

export interface ParseProcarWorkerRequest {
  readonly type: 'parse-procar';
  readonly seq: number;
  readonly payload: ElectronicParserPayload;
  readonly context?: ElectronicStructureContext;
  readonly progressIntervalMs?: number;
}

export type ElectronicParserWorkerRequest =
  | ParseDoscarWorkerRequest
  | ParseProcarWorkerRequest;

export type ElectronicParserWorkerResponse =
  | {
      readonly type: 'progress';
      readonly seq: number;
      readonly loadedBytes: number;
      readonly totalBytes: number | null;
      readonly percent: number | null;
    }
  | {
      readonly type: 'doscar-result';
      readonly seq: number;
      readonly result: DosData;
    }
  | {
      readonly type: 'procar-result';
      readonly seq: number;
      readonly result: ProcarParseResult;
    }
  | {
      readonly type: 'error';
      readonly seq: number;
      readonly code: ElectronicParserWorkerErrorCode;
      readonly message: string;
      readonly line?: number;
    };

/**
 * Thrown when a raw DEFLATE stream declares or inflates past `maxInflateBytes`
 * (ZIP decompression bomb guard).
 */
export class ElectronicDeflateLimitError extends Error {
  readonly maxInflateBytes: number;

  constructor(message: string, maxInflateBytes: number) {
    super(message);
    this.name = 'ElectronicDeflateLimitError';
    this.maxInflateBytes = maxInflateBytes;
  }
}

export function createElectronicAbortError(message = 'Electronic parsing aborted.'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isElectronicAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

export function getPayloadTotalBytes(payload: ElectronicParserPayload): number | null {
  if (payload.kind === 'deflate-blob') {
    return Number.isFinite(payload.uncompressedSize) && payload.uncompressedSize > 0
      ? payload.uncompressedSize
      : null;
  }
  return Number.isFinite(payload.totalBytes) && payload.totalBytes > 0
    ? payload.totalBytes
    : null;
}

export function computeElectronicPercent(
  loadedBytes: number,
  totalBytes: number | null | undefined,
): number | null {
  if (typeof totalBytes !== 'number' || !Number.isFinite(totalBytes) || totalBytes <= 0) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round((loadedBytes / totalBytes) * 100)));
}

/**
 * Collect Transferable backing ArrayBuffers for outgoing worker requests.
 * Only transfers `'bytes'` when the Uint8Array owns the entire ArrayBuffer
 * (zero offset and full length) so caller slices are never unexpectedly detached.
 * `'blob'` and `'deflate-blob'` are zero-copy via structured clone of Blob handles.
 */
export function collectPayloadTransferables(payload: ElectronicParserPayload): Transferable[] {
  if (payload.kind !== 'bytes') {
    return [];
  }
  const { bytes } = payload;
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return [bytes.buffer];
  }
  return [];
}

function pushUniqueArrayBuffer(
  seen: Set<ArrayBuffer>,
  out: Transferable[],
  view: ArrayBufferView | null | undefined,
): void {
  if (!view) return;
  const buf = view.buffer;
  if (buf instanceof ArrayBuffer && !seen.has(buf)) {
    seen.add(buf);
    out.push(buf);
  }
}

/**
 * Collect all unique backing `ArrayBuffer` instances from a parsed `DosData`
 * result for zero-copy `postMessage(..., transfer)` (2 to 5 buffers).
 */
export function collectDosTransferables(data: DosData): Transferable[] {
  const seen = new Set<ArrayBuffer>();
  const transferables: Transferable[] = [];
  pushUniqueArrayBuffer(seen, transferables, data.energies);
  pushUniqueArrayBuffer(seen, transferables, data.totalUp);
  pushUniqueArrayBuffer(seen, transferables, data.totalDown);
  pushUniqueArrayBuffer(seen, transferables, data.partialUp);
  pushUniqueArrayBuffer(seen, transferables, data.partialDown);
  return transferables;
}

/**
 * Collect all unique backing `ArrayBuffer` instances from a parsed
 * `ProcarParseResult` for zero-copy `postMessage(..., transfer)` (5 to 8 buffers).
 */
export function collectProcarTransferables(data: ProcarParseResult): Transferable[] {
  const seen = new Set<ArrayBuffer>();
  const transferables: Transferable[] = [];
  pushUniqueArrayBuffer(seen, transferables, data.projected.weightsUp);
  pushUniqueArrayBuffer(seen, transferables, data.projected.weightsDown);
  pushUniqueArrayBuffer(seen, transferables, data.bandStructure.kPointsFrac);
  pushUniqueArrayBuffer(seen, transferables, data.bandStructure.kDistances);
  pushUniqueArrayBuffer(seen, transferables, data.bandStructure.energiesUp);
  pushUniqueArrayBuffer(seen, transferables, data.bandStructure.energiesDown);
  pushUniqueArrayBuffer(seen, transferables, data.bandStructure.occupationsUp);
  pushUniqueArrayBuffer(seen, transferables, data.bandStructure.occupationsDown);
  return transferables;
}

function createBlobReadableStream(blob: Blob): ReadableStream<Uint8Array> {
  if (typeof blob.stream === 'function') {
    return blob.stream() as ReadableStream<Uint8Array>;
  }
  const totalSize = Number.isFinite(blob.size) && blob.size >= 0 ? blob.size : 0;
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset >= totalSize) {
        controller.close();
        return;
      }
      const end = Math.min(totalSize, offset + LEGACY_BLOB_SLICE_BYTES);
      const buf = await blob.slice(offset, end).arrayBuffer();
      offset = end;
      if (buf.byteLength > 0) {
        controller.enqueue(new Uint8Array(buf));
      }
    },
  });
}

async function* iterateBlobChunks(
  blob: Blob,
  signal?: AbortSignal,
): AsyncIterable<Uint8Array> {
  if (typeof blob.stream === 'function') {
    const reader = (blob.stream() as ReadableStream<Uint8Array>).getReader();
    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw createElectronicAbortError();
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          yield value;
        }
      }
    } finally {
      reader.releaseLock();
    }
    return;
  }

  // Legacy engine fallback without Blob.prototype.stream()
  const totalSize = Number.isFinite(blob.size) && blob.size >= 0 ? blob.size : 0;
  let offset = 0;
  while (offset < totalSize) {
    if (signal?.aborted) {
      throw createElectronicAbortError();
    }
    const end = Math.min(totalSize, offset + LEGACY_BLOB_SLICE_BYTES);
    const buf = await blob.slice(offset, end).arrayBuffer();
    offset = end;
    if (buf.byteLength > 0) {
      yield new Uint8Array(buf);
    }
  }
}

async function* iterateDeflateBlobChunks(
  blob: Blob,
  uncompressedSize: number,
  maxInflateBytes: number,
  signal?: AbortSignal,
): AsyncIterable<Uint8Array> {
  if (signal?.aborted) {
    throw createElectronicAbortError();
  }
  const safeLimit =
    Number.isFinite(maxInflateBytes) && maxInflateBytes > 0 ? maxInflateBytes : 0;
  if (uncompressedSize > safeLimit) {
    throw new ElectronicDeflateLimitError(
      `Compressed entry declares ${uncompressedSize} bytes, exceeding safety limit of ${safeLimit} bytes.`,
      safeLimit,
    );
  }
  if (typeof DecompressionStream !== 'function') {
    throw new Error(
      'This browser does not support streaming raw DEFLATE decompression (DecompressionStream).',
    );
  }

  const rawStream = createBlobReadableStream(blob);
  const inflatedStream = rawStream.pipeThrough(
    new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>,
  );
  const reader = inflatedStream.getReader();
  let inflatedBytes = 0;

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => {});
        throw createElectronicAbortError();
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      inflatedBytes += value.byteLength;
      if (inflatedBytes > safeLimit) {
        await reader.cancel().catch(() => {});
        throw new ElectronicDeflateLimitError(
          `Decompressed stream exceeded safety limit of ${safeLimit} bytes.`,
          safeLimit,
        );
      }
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Convert any `ElectronicParserPayload` into an `AsyncIterable<Uint8Array>`
 * suitable for `parseDoscarStream` and `parseProcarStream`.
 */
export async function* payloadToChunkIterable(
  payload: ElectronicParserPayload,
  signal?: AbortSignal,
): AsyncIterable<Uint8Array> {
  if (signal?.aborted) {
    throw createElectronicAbortError();
  }
  if (payload.kind === 'bytes') {
    if (payload.bytes.byteLength > 0) {
      yield payload.bytes;
    }
    return;
  }
  if (payload.kind === 'blob') {
    yield* iterateBlobChunks(payload.blob, signal);
    return;
  }
  yield* iterateDeflateBlobChunks(
    payload.blob,
    payload.uncompressedSize,
    payload.maxInflateBytes,
    signal,
  );
}
