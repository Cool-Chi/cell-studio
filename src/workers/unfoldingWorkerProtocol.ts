/**
 * Zero-dependency message protocol shared between the ES Module band-unfolding
 * Web Worker and the zero-React main-thread client.
 *
 * Architecture invariant:
 * - Strictly unidirectional imports toward `src/core/types` and `src/analysis/electronic/unfolding/types`.
 * - Zero React, Three.js, DOM, components, hooks, renderer, or motion dependencies.
 */
import type { Mat3 } from '../core/types';
import type {
  GammaHalfAxis,
  SampledPrimitiveKPath,
  UnfoldingComputationResult,
  UnfoldingErrorCode,
  UnfoldingKPathVertex,
  UnfoldingProgress,
} from '../analysis/electronic/unfolding/types';

/**
 * Minimal sliceable binary source compatible with browser `File`, `Blob`,
 * `FileSystemFileLike`, and headless unit-test doubles.
 */
export interface BinarySliceSourceLike {
  readonly size: number;
  readonly name?: string;
  slice(start?: number, end?: number): {
    arrayBuffer(): Promise<ArrayBuffer>;
  };
}

export interface UnfoldingWorkerRunParams {
  readonly transformMatrix: Mat3;
  readonly vertices?: readonly UnfoldingKPathVertex[];
  readonly pointsPerSegment?: number;
  readonly sampledPath?: SampledPrimitiveKPath;
  readonly primitiveLattice?: Mat3 | null;
  readonly referenceEFermi?: number | null;
  readonly energyWindowRel?: readonly [number, number] | null;
  readonly gammaHalfAxis?: 'auto' | GammaHalfAxis;
  readonly scfKpointOffset?: number;
  readonly kMatchTolerance?: number;
  readonly sourceLabel?: string;
  /** Minimum interval in ms between throttled progress callbacks (default: 40). */
  readonly progressThrottleMs?: number;
}

export interface UnfoldingWorkerRunRequest {
  readonly type: 'run';
  readonly seq: number;
  readonly source: Blob;
  readonly params: UnfoldingWorkerRunParams;
}

export interface UnfoldingWorkerCancelRequest {
  readonly type: 'cancel';
  readonly seq: number;
}

export type UnfoldingWorkerRequest =
  | UnfoldingWorkerRunRequest
  | UnfoldingWorkerCancelRequest;

export interface UnfoldingWorkerProgressResponse {
  readonly type: 'progress';
  readonly seq: number;
  readonly progress: UnfoldingProgress;
}

export interface UnfoldingWorkerResultResponse {
  readonly type: 'result';
  readonly seq: number;
  readonly result: UnfoldingComputationResult;
}

export interface UnfoldingWorkerErrorResponse {
  readonly type: 'error';
  readonly seq: number;
  readonly code: UnfoldingErrorCode | 'UNKNOWN';
  readonly message: string;
}

export type UnfoldingWorkerResponse =
  | UnfoldingWorkerProgressResponse
  | UnfoldingWorkerResultResponse
  | UnfoldingWorkerErrorResponse;

/**
 * Collect all unique transferable `ArrayBuffer` instances backing an
 * `UnfoldingComputationResult` for zero-copy `postMessage` transfer back to
 * the main thread.
 */
export function collectUnfoldingTransferables(
  result: UnfoldingComputationResult,
): ArrayBuffer[] {
  const seen = new Set<ArrayBuffer>();
  const addView = (view: ArrayBufferView | null | undefined): void => {
    if (!view) return;
    if (view.buffer instanceof ArrayBuffer) {
      seen.add(view.buffer);
    }
  };

  const { unfolded, header } = result;
  addView(unfolded.kDistances);
  addView(unfolded.kPointsPrimFrac);
  addView(unfolded.primToSuperKIndex);
  addView(unfolded.energiesUp);
  addView(unfolded.energiesDown);
  addView(unfolded.weightsUp);
  addView(unfolded.weightsDown);

  addView(header.nplws);
  addView(header.kPointsFrac);
  addView(header.energiesUp);
  addView(header.energiesDown);
  addView(header.occupationsUp);
  addView(header.occupationsDown);

  return Array.from(seen);
}
