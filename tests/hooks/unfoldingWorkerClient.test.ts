import { describe, expect, it, vi } from 'vitest';
import { mulMat3 } from '../../src/core/math';
import type { Mat3, Vec3 } from '../../src/core/types';
import {
  UnfoldingError,
  generateGvectors,
  generateUnfoldingKpoints,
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

const SUPER_CUBIC_2X2X2: Mat3 = mulMat3(M_2X2X2, PRIM_CUBIC);

function buildSyntheticWavecarBuffer(options: {
  readonly kPoints: ReadonlyArray<{
    readonly kFrac: Vec3;
    readonly energiesUp: readonly number[];
  }>;
  readonly lattice?: Mat3;
  readonly encut?: number;
  readonly eFermi?: number;
}): ArrayBuffer {
  const rtag = 45200;
  const spinMode = 1;
  const lattice = options.lattice ?? SUPER_CUBIC_2X2X2;
  const encut = options.encut ?? 60;
  const eFermi = options.eFermi ?? 2.5;
  const bytesPerComplex = 8;

  const nKpoints = options.kPoints.length;
  const nBands = options.kPoints[0]!.energiesUp.length;

  const gAllByK: Int32Array[] = [];
  const nplws: number[] = [];
  let maxNplw = 0;

  for (let ik = 0; ik < nKpoints; ik++) {
    const kSpec = options.kPoints[ik]!;
    const gAll = generateGvectors(lattice, encut, kSpec.kFrac);
    gAllByK.push(gAll);
    const nplw = gAll.length / 3;
    nplws.push(nplw);
    if (nplw > maxNplw) maxNplw = nplw;
  }

  const headerBytes = Math.max(104, (4 + 3 * nBands) * 8);
  const coeffBytes = maxNplw * bytesPerComplex;
  const recl = Math.max(headerBytes, coeffBytes, 128);

  const totalRecords = 2 + spinMode * nKpoints * (nBands + 1);
  const buffer = new ArrayBuffer(totalRecords * recl);
  const view = new DataView(buffer);

  view.setFloat64(0, recl, true);
  view.setFloat64(8, spinMode, true);
  view.setFloat64(16, rtag, true);

  const rec1 = recl;
  view.setFloat64(rec1 + 0, nKpoints, true);
  view.setFloat64(rec1 + 8, nBands, true);
  view.setFloat64(rec1 + 16, encut, true);
  let latOff = rec1 + 24;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      view.setFloat64(latOff, lattice[r]![c]!, true);
      latOff += 8;
    }
  }
  view.setFloat64(rec1 + 96, eFermi, true);

  for (let ik = 0; ik < nKpoints; ik++) {
    const kSpec = options.kPoints[ik]!;
    const nplw = nplws[ik]!;
    const kHeaderRec = 2 + ik * (nBands + 1);
    const kOff = kHeaderRec * recl;

    view.setFloat64(kOff + 0, nplw, true);
    view.setFloat64(kOff + 8, kSpec.kFrac[0], true);
    view.setFloat64(kOff + 16, kSpec.kFrac[1], true);
    view.setFloat64(kOff + 24, kSpec.kFrac[2], true);

    for (let b = 0; b < nBands; b++) {
      const bMetaOff = kOff + (4 + 3 * b) * 8;
      view.setFloat64(bMetaOff, kSpec.energiesUp[b]!, true);
      view.setFloat64(bMetaOff + 8, 0, true);
      view.setFloat64(bMetaOff + 16, kSpec.energiesUp[b]! <= eFermi ? 1 : 0, true);

      const bandOff = (kHeaderRec + 1 + b) * recl;
      // Place normalized plane-wave weight on G = (0, 0, 0) (index 0) and a secondary component on index 1
      view.setFloat32(bandOff + 0, Math.SQRT1_2, true);
      view.setFloat32(bandOff + 4, 0, true);
      if (nplw > 1) {
        view.setFloat32(bandOff + 8, Math.SQRT1_2, true);
        view.setFloat32(bandOff + 12, 0, true);
      }
    }
  }

  return buffer;
}

function createUnfoldingFixture() {
  const kPath = generateUnfoldingKpoints({
    primitiveLattice: PRIM_CUBIC,
    transformMatrix: M_2X2X2,
    vertices: [
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'X', frac: [0.5, 0, 0] },
    ],
    pointsPerSegment: 5,
  });

  const buffer = buildSyntheticWavecarBuffer({
    kPoints: kPath.uniqueSuperKpoints.map((entry, idx) => ({
      kFrac: entry.frac,
      energiesUp: [-1.2 + idx * 0.25, 1.8 + idx * 0.15, 4.1 + idx * 0.1],
    })),
    eFermi: 2.5,
  });

  const params: UnfoldingWorkerRunParams = {
    transformMatrix: M_2X2X2,
    sampledPath: kPath.sampledPath,
    primitiveLattice: PRIM_CUBIC,
    referenceEFermi: 2.5,
    energyWindowRel: [-6, 6],
    sourceLabel: 'synthetic/band/WAVECAR',
  };

  return { buffer, blob: new Blob([buffer]), params };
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
      sampledPath: params.sampledPath,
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
      sampledPath: params.sampledPath,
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
});
