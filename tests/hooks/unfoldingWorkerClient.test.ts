import { describe, expect, it, vi } from 'vitest';
import type { Mat3, Vec3 } from '../../src/core/types';
import {
  UnfoldingError,
  unfoldWavecar,
  type BinarySliceReader,
  type UnfoldingProgress,
} from '../../src/analysis/electronic/unfolding';
import {
  createBandUnfoldingWorkerClient,
  runBandUnfolding,
  type WorkerLike,
} from '../../src/hooks/electronic/unfoldingWorkerClient';
import type {
  UnfoldingWorkerRequest,
  UnfoldingWorkerResponse,
  UnfoldingWorkerRunParams,
} from '../../src/workers/unfoldingWorkerProtocol';
import {
  buildIndependentWavecar,
  findGVectorIndex,
  foldPrimitivePathIndependently,
  mulMat3Independent,
} from '../helpers/unfoldingTestFixture';

const PRIM_CUBIC: Mat3 = [
  [3.0, 0, 0],
  [0, 3.0, 0],
  [0, 0, 3.0],
];

const M_2X2X2: Mat3 = [
  [2, 0, 0],
  [0, 2, 0],
  [0, 0, 2],
];

const ASYM_M: Mat3 = [
  [2, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
];

const SUPER_CUBIC_2X2X2: Mat3 = mulMat3Independent(M_2X2X2, PRIM_CUBIC);

function createUnfoldingFixture() {
  const vertices = [
    { label: 'Γ', frac: [0, 0, 0] as Vec3 },
    { label: 'X', frac: [0.5, 0, 0] as Vec3 },
  ];
  const pointsPerSegment = 5;
  const folded = foldPrimitivePathIndependently(vertices, pointsPerSegment, M_2X2X2);

  const built = buildIndependentWavecar({
    lattice: SUPER_CUBIC_2X2X2,
    encut: 60,
    eFermi: 2.5,
    rtag: 45200,
    spinMode: 1,
    kPoints: folded.uniqueSuperKpoints.map((kFrac, idx) => ({
      kFrac,
      energiesUp: [-1.2 + idx * 0.25, 1.8 + idx * 0.15, 4.1 + idx * 0.1],
      buildCoeffs: (_ispin, _iband, _gAll, nplw) => {
        const arr = new Float64Array(nplw * 2);
        arr[0] = Math.SQRT1_2;
        if (nplw > 1) {
          arr[2] = Math.SQRT1_2;
        }
        return arr;
      },
    })),
  });

  const params: UnfoldingWorkerRunParams = {
    transformMatrix: M_2X2X2,
    vertices,
    pointsPerSegment,
    primitiveLattice: PRIM_CUBIC,
    referenceEFermi: 2.5,
    energyWindowRel: [-6, 6],
    sourceLabel: 'synthetic/band/WAVECAR',
  };

  return { buffer: built.buffer, blob: new Blob([built.buffer]), params };
}

describe('hooks/electronic/unfoldingWorkerClient', () => {
  it('falls back cleanly to event-loop-yielding async execution without Worker and matches unfoldWavecar bit-for-bit', async () => {
    const { buffer, blob, params } = createUnfoldingFixture();

    const directReader: BinarySliceReader = {
      byteLength: buffer.byteLength,
      sourceLabel: params.sourceLabel ?? 'synthetic/band/WAVECAR',
      async readSlice(offset: number, length: number): Promise<ArrayBuffer> {
        return buffer.slice(offset, offset + length);
      },
    };
    const expected = await unfoldWavecar({
      reader: directReader,
      transformMatrix: params.transformMatrix,
      vertices: params.vertices,
      pointsPerSegment: params.pointsPerSegment,
      primitiveLattice: params.primitiveLattice,
      referenceEFermi: params.referenceEFermi,
      energyWindowRel: params.energyWindowRel,
    });

    const progressEvents: UnfoldingProgress[] = [];
    const actual = await runBandUnfolding({
      source: blob,
      params,
      forceFallback: true,
      onProgress: (p) => progressEvents.push(p),
    });

    expect(actual.unfolded.nPrimKpoints).toBe(expected.unfolded.nPrimKpoints);
    expect(actual.unfolded.nSuperBands).toBe(expected.unfolded.nSuperBands);
    expect(Array.from(actual.unfolded.energiesUp)).toEqual(
      Array.from(expected.unfolded.energiesUp),
    );
    expect(Array.from(actual.unfolded.weightsUp)).toEqual(
      Array.from(expected.unfolded.weightsUp),
    );
    expect(Array.from(actual.unfolded.primToSuperKIndex)).toEqual(
      Array.from(expected.unfolded.primToSuperKIndex),
    );
    expect(actual.unfolded.ticks).toEqual(expected.unfolded.ticks);
    expect(actual.unfolded.segmentBreaks).toEqual(expected.unfolded.segmentBreaks);
    expect(actual.unfolded.computedEnergyWindowRel).toEqual([-6, 6]);
    expect(actual.header.eFermi).toBeCloseTo(2.5, 6);

    // Progress reporting is monotonic and reaches completion
    expect(progressEvents.length).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < progressEvents.length; i++) {
      expect(progressEvents[i]!.completedSuperKpoints).toBeGreaterThanOrEqual(
        progressEvents[i - 1]!.completedSuperKpoints,
      );
    }
    const lastProgress = progressEvents[progressEvents.length - 1]!;
    expect(lastProgress.completedSuperKpoints).toBe(lastProgress.totalSuperKpoints);
    expect(lastProgress.fraction).toBeCloseTo(1, 6);
  });

  it('aborts fallback execution immediately when AbortSignal is pre-aborted or aborted mid-run', async () => {
    const { blob, params } = createUnfoldingFixture();

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      runBandUnfolding({
        source: blob,
        params,
        forceFallback: true,
        signal: preAborted.signal,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof UnfoldingError && err.code === 'ABORTED',
    );

    const midController = new AbortController();
    const slowSource = {
      size: blob.size,
      slice(start?: number, end?: number) {
        const sub = blob.slice(start, end);
        return {
          async arrayBuffer(): Promise<ArrayBuffer> {
            midController.abort();
            return sub.arrayBuffer();
          },
        };
      },
    };
    await expect(
      runBandUnfolding({
        source: slowSource,
        params,
        forceFallback: true,
        signal: midController.signal,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof UnfoldingError && err.code === 'ABORTED',
    );
  });

  it('spawns a fresh Worker per run, filters stale seq messages, and calls terminate() immediately on completion, error, or abort', async () => {
    const { buffer, blob, params } = createUnfoldingFixture();
    const directReader: BinarySliceReader = {
      byteLength: buffer.byteLength,
      sourceLabel: params.sourceLabel ?? 'synthetic/band/WAVECAR',
      async readSlice(offset: number, length: number): Promise<ArrayBuffer> {
        return buffer.slice(offset, offset + length);
      },
    };
    const referenceResult = await unfoldWavecar({
      reader: directReader,
      transformMatrix: params.transformMatrix,
      vertices: params.vertices,
      pointsPerSegment: params.pointsPerSegment,
      primitiveLattice: params.primitiveLattice,
      referenceEFermi: params.referenceEFermi,
      energyWindowRel: params.energyWindowRel,
    });

    interface MockWorkerRecord {
      readonly worker: WorkerLike;
      readonly posted: UnfoldingWorkerRequest[];
      readonly terminateSpy: ReturnType<typeof vi.fn>;
      emit(msg: UnfoldingWorkerResponse): void;
    }

    const spawned: MockWorkerRecord[] = [];
    const client = createBandUnfoldingWorkerClient({
      workerFactory: () => {
        const posted: UnfoldingWorkerRequest[] = [];
        const terminateSpy = vi.fn();
        const worker: WorkerLike = {
          onmessage: null,
          onerror: null,
          onmessageerror: null,
          postMessage(msg: UnfoldingWorkerRequest) {
            posted.push(msg);
          },
          terminate: terminateSpy,
        };
        spawned.push({
          worker,
          posted,
          terminateSpy,
          emit(msg: UnfoldingWorkerResponse) {
            worker.onmessage?.({ data: msg } as MessageEvent<UnfoldingWorkerResponse>);
          },
        });
        return worker;
      },
    });

    // 1. Successful Worker run: ignores stale seq, forwards progress, resolves result, terminates immediately
    const progressSeen: UnfoldingProgress[] = [];
    const run1Promise = client.run({
      source: blob,
      params,
      onProgress: (p) => progressSeen.push(p),
    });

    expect(spawned).toHaveLength(1);
    const w1 = spawned[0]!;
    expect(w1.posted).toHaveLength(1);
    const seq1 = w1.posted[0]!.seq;
    expect(w1.posted[0]!.type).toBe('run');

    // Stale/mismatched seq message must be ignored
    w1.emit({
      type: 'progress',
      seq: seq1 + 99,
      progress: {
        phase: 'unfolding',
        completedSuperKpoints: 99,
        totalSuperKpoints: 99,
        fraction: 1,
      },
    });
    w1.emit({
      type: 'progress',
      seq: seq1,
      progress: {
        phase: 'unfolding',
        completedSuperKpoints: 1,
        totalSuperKpoints: 2,
        fraction: 0.5,
      },
    });
    w1.emit({
      type: 'result',
      seq: seq1,
      result: referenceResult,
    });

    const res1 = await run1Promise;
    expect(res1.unfolded.nPrimKpoints).toBe(referenceResult.unfolded.nPrimKpoints);
    expect(progressSeen).toHaveLength(1);
    expect(progressSeen[0]!.completedSuperKpoints).toBe(1);
    expect(w1.terminateSpy).toHaveBeenCalledTimes(1);

    // 2. Worker error spawns a brand-new Worker with incremented seq and terminates immediately on error
    const run2Promise = client.run({ source: blob, params });
    expect(spawned).toHaveLength(2);
    const w2 = spawned[1]!;
    expect(w2.posted[0]!.seq).toBeGreaterThan(seq1);
    w2.emit({
      type: 'error',
      seq: w2.posted[0]!.seq,
      code: 'INVALID_WAVECAR_HEADER',
      message: 'Synthetic header failure',
    });
    await expect(run2Promise).rejects.toSatisfy(
      (err: unknown) => err instanceof UnfoldingError && err.code === 'INVALID_WAVECAR_HEADER',
    );
    expect(w2.terminateSpy).toHaveBeenCalledTimes(1);

    // 3. AbortSignal immediately terminates in-flight Worker and rejects with ABORTED
    const abortCtrl = new AbortController();
    const run3Promise = client.run({
      source: blob,
      params,
      signal: abortCtrl.signal,
    });
    expect(spawned).toHaveLength(3);
    const w3 = spawned[2]!;
    abortCtrl.abort();
    await expect(run3Promise).rejects.toSatisfy(
      (err: unknown) => err instanceof UnfoldingError && err.code === 'ABORTED',
    );
    expect(w3.terminateSpy).toHaveBeenCalledTimes(1);

    // 4. dispose() terminates any still-active Worker immediately
    const run4Promise = client.run({ source: blob, params });
    expect(spawned).toHaveLength(4);
    const w4 = spawned[3]!;
    client.dispose();
    await expect(run4Promise).rejects.toSatisfy(
      (err: unknown) => err instanceof UnfoldingError && err.code === 'ABORTED',
    );
    expect(w4.terminateSpy).toHaveBeenCalledTimes(1);
  });

  it('forwards scfKpointOffset, gammaHalfAxis, and asymmetric M != M^T on both Worker and main-thread fallback paths', async () => {
    const superLat = mulMat3Independent(ASYM_M, PRIM_CUBIC);
    const built = buildIndependentWavecar({
      lattice: superLat,
      encut: 50,
      eFermi: 0,
      rtag: 45210,
      kPoints: [
        // SCF prefix Gamma (-8.5 eV)
        { kFrac: [0, 0, 0], energiesUp: [-8.5, -7.5] },
        // Band-section Gamma (+0.9 eV, +1.9 eV)
        {
          kFrac: [0, 0, 0],
          energiesUp: [0.9, 1.9],
          buildCoeffs: (_ispin, iband, gAll, nplw) => {
            const arr = new Float64Array(nplw * 2);
            const idx =
              iband === 0
                ? findGVectorIndex(gAll, [1, 1, 0])
                : findGVectorIndex(gAll, [1, 0, 0]);
            expect(idx).toBeGreaterThanOrEqual(0);
            arr[idx * 2] = 1.0;
            return arr;
          },
        },
        { kFrac: [0.5, 0, 0], energiesUp: [0.4, 2.4] },
      ],
    });

    const params: UnfoldingWorkerRunParams = {
      transformMatrix: ASYM_M,
      vertices: [
        { label: 'Γ', frac: [0, 0, 0] },
        { label: 'X', frac: [0.5, 0, 0] },
      ],
      pointsPerSegment: 2,
      primitiveLattice: PRIM_CUBIC,
      referenceEFermi: 0,
      energyWindowRel: [-6, 6],
      scfKpointOffset: 1,
      gammaHalfAxis: 'auto',
      sourceLabel: 'asym-hybrid/WAVECAR',
    };

    // 1. Fallback execution honors scfKpointOffset=1 and asymmetric M != M^T
    const fallbackRes = await runBandUnfolding({
      source: new Blob([built.buffer]),
      params,
      forceFallback: true,
    });
    expect(fallbackRes.wavecarMode).toBe('standard');
    expect(fallbackRes.gammaHalfAxis).toBeUndefined();
    expect(fallbackRes.matchedKpoints).toBe(3);
    expect(fallbackRes.missingKpoints).toBe(0);
    expect(fallbackRes.unfolded.primToSuperKIndex[0]).toBe(1);
    expect(fallbackRes.unfolded.energiesUp[0]).toBeCloseTo(0.9, 6);
    expect(fallbackRes.unfolded.weightsUp[0]).toBeCloseTo(1.0, 6);
    expect(fallbackRes.unfolded.weightsUp[1]).toBeCloseTo(0.0, 6);
    expect(fallbackRes.unfolded.weightsUp[4]).toBeCloseTo(0.0, 6);
    expect(fallbackRes.unfolded.weightsUp[5]).toBeCloseTo(1.0, 6);

    // 2. Worker client forwards scfKpointOffset and gammaHalfAxis verbatim in posted run message
    const posted: UnfoldingWorkerRequest[] = [];
    const client = createBandUnfoldingWorkerClient({
      workerFactory: () => {
        const worker: WorkerLike = {
          onmessage: null,
          onerror: null,
          onmessageerror: null,
          postMessage(msg: UnfoldingWorkerRequest) {
            posted.push(msg);
            if (msg.type === 'run') {
              queueMicrotask(() => {
                worker.onmessage?.({
                  data: {
                    type: 'result',
                    seq: msg.seq,
                    result: fallbackRes,
                  },
                } as MessageEvent<UnfoldingWorkerResponse>);
              });
            }
          },
          terminate: vi.fn(),
        };
        return worker;
      },
    });

    const workerRes = await client.run({
      source: new Blob([built.buffer]),
      params: { ...params, gammaHalfAxis: 'z' },
    });
    expect(posted).toHaveLength(1);
    const req = posted[0]!;
    expect(req.type).toBe('run');
    if (req.type === 'run') {
      expect(req.params.scfKpointOffset).toBe(1);
      expect(req.params.gammaHalfAxis).toBe('z');
    }
    expect(workerRes.wavecarMode).toBe('standard');
  });
});
