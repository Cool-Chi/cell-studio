import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Mat3, Vec3 } from '../../src/core/types';
import type {
  UnfoldingWorkerRequest,
  UnfoldingWorkerResponse,
  UnfoldingWorkerRunParams,
} from '../../src/workers/unfoldingWorkerProtocol';
import { createDeferred } from '../helpers/deferred';
import {
  buildIndependentWavecar,
  findGVectorIndex,
  foldPrimitivePathIndependently,
  mulMat3Independent,
} from '../helpers/unfoldingTestFixture';

interface PostedWorkerRecord {
  readonly message: UnfoldingWorkerResponse;
  readonly transfer: readonly Transferable[] | undefined;
}

interface WorkerGlobalHarness {
  onmessage: ((event: MessageEvent<UnfoldingWorkerRequest>) => void) | null;
  postMessage: (message: UnfoldingWorkerResponse, transfer?: Transferable[]) => void;
}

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

function buildValidWavecarBuffer(options?: {
  readonly rtag?: 45200 | 53300;
  readonly eFermi?: number;
}): {
  readonly buffer: ArrayBuffer;
  readonly params: UnfoldingWorkerRunParams;
} {
  const rtag = options?.rtag ?? 45200;
  const eFermi = options?.eFermi ?? 2.0;
  const encut = 55;
  const vertices = [
    { label: 'Γ', frac: [0, 0, 0] as Vec3 },
    { label: 'X', frac: [0.5, 0, 0] as Vec3 },
  ];
  const pointsPerSegment = 4;
  const folded = foldPrimitivePathIndependently(vertices, pointsPerSegment, M_2X2X2);

  const built = buildIndependentWavecar({
    lattice: SUPER_CUBIC_2X2X2,
    encut,
    eFermi,
    rtag,
    spinMode: 1,
    kPoints: folded.uniqueSuperKpoints.map((kFrac, idx) => ({
      kFrac,
      energiesUp: [-1.0 + idx * 0.2, 2.4 + idx * 0.15],
    })),
  });

  return {
    buffer: built.buffer,
    params: {
      transformMatrix: M_2X2X2,
      vertices,
      pointsPerSegment,
      primitiveLattice: PRIM_CUBIC,
      referenceEFermi: eFermi,
      energyWindowRel: [-6, 6],
      sourceLabel: 'worker-test/WAVECAR',
      progressThrottleMs: 0,
    },
  };
}

describe('workers/bandUnfolding.worker (real worker entrypoint)', () => {
  const globalRecord = globalThis as unknown as Record<string, unknown>;
  let prevPostMessageDesc: PropertyDescriptor | undefined;
  let prevOnMessageDesc: PropertyDescriptor | undefined;
  let posted: PostedWorkerRecord[] = [];
  let waiters: Array<{
    readonly predicate: (rec: PostedWorkerRecord) => boolean;
    readonly resolve: (rec: PostedWorkerRecord) => void;
  }> = [];

  const waitForPosted = (
    predicate: (rec: PostedWorkerRecord) => boolean,
    timeoutMs = 1500,
  ): Promise<PostedWorkerRecord> => {
    const existing = posted.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise<PostedWorkerRecord>((resolve, reject) => {
      const entry = {
        predicate,
        resolve: (rec: PostedWorkerRecord) => {
          clearTimeout(timer);
          resolve(rec);
        },
      };
      const timer = setTimeout(() => {
        waiters = waiters.filter((w) => w !== entry);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for worker postMessage`));
      }, timeoutMs);
      waiters.push(entry);
    });
  };

  const dispatchWorkerMessage = (request: UnfoldingWorkerRequest): void => {
    const handler = (globalThis as unknown as WorkerGlobalHarness).onmessage;
    if (typeof handler !== 'function') {
      throw new Error('bandUnfolding.worker.ts did not register globalThis.onmessage');
    }
    handler({ data: request } as MessageEvent<UnfoldingWorkerRequest>);
  };

  beforeAll(async () => {
    prevPostMessageDesc = Object.getOwnPropertyDescriptor(globalRecord, 'postMessage');
    prevOnMessageDesc = Object.getOwnPropertyDescriptor(globalRecord, 'onmessage');

    Object.defineProperty(globalRecord, 'postMessage', {
      value: (message: UnfoldingWorkerResponse, transfer?: Transferable[]) => {
        const record: PostedWorkerRecord = { message, transfer };
        posted.push(record);
        for (const waiter of [...waiters]) {
          if (waiter.predicate(record)) {
            waiters = waiters.filter((w) => w !== waiter);
            waiter.resolve(record);
          }
        }
      },
      configurable: true,
      writable: true,
      enumerable: true,
    });

    await import('../../src/workers/bandUnfolding.worker');
  });

  beforeEach(() => {
    posted = [];
    waiters = [];
  });

  afterAll(() => {
    if (prevPostMessageDesc) {
      Object.defineProperty(globalRecord, 'postMessage', prevPostMessageDesc);
    } else {
      delete globalRecord.postMessage;
    }
    if (prevOnMessageDesc) {
      Object.defineProperty(globalRecord, 'onmessage', prevOnMessageDesc);
    } else {
      delete globalRecord.onmessage;
    }
  });

  it('executes a real run request, emits progress, returns accurate unfolded weights, and attaches valid Transferables', async () => {
    const { buffer, params } = buildValidWavecarBuffer();
    const source = new Blob([buffer]);

    dispatchWorkerMessage({
      type: 'run',
      seq: 1,
      source,
      params,
    });

    const resultRecord = await waitForPosted(
      (rec) => rec.message.type === 'result' && rec.message.seq === 1,
    );

    expect(resultRecord.message.type).toBe('result');
    if (resultRecord.message.type !== 'result') return;

    const { result } = resultRecord.message;
    expect(result.missingKpoints).toBe(0);
    expect(result.unfolded.nPrimKpoints).toBe(5);
    expect(result.unfolded.nSuperBands).toBe(2);
    expect(result.header.eFermi).toBeCloseTo(2.0, 6);

    // Pure G=(0,0,0) plane wave: weight = 1.0 at Gamma (p=0) and 0.0 at X (p=4)
    expect(result.unfolded.weightsUp[0 * 2 + 0]).toBeCloseTo(1.0, 6);
    expect(result.unfolded.weightsUp[0 * 2 + 1]).toBeCloseTo(1.0, 6);
    expect(result.unfolded.weightsUp[4 * 2 + 0]).toBeCloseTo(0.0, 6);
    expect(result.unfolded.weightsUp[4 * 2 + 1]).toBeCloseTo(0.0, 6);

    // Progress messages emitted with seq = 1
    const progressMsgs = posted.filter(
      (rec) => rec.message.type === 'progress' && rec.message.seq === 1,
    );
    expect(progressMsgs.length).toBeGreaterThanOrEqual(1);

    // Transferables must be unique ArrayBuffers covering the typed array outputs
    const transfer = resultRecord.transfer ?? [];
    expect(transfer.length).toBeGreaterThanOrEqual(4);
    expect(new Set(transfer).size).toBe(transfer.length);
    for (const item of transfer) {
      expect(item).toBeInstanceOf(ArrayBuffer);
    }
    expect(transfer).toContain(result.unfolded.energiesUp.buffer);
    expect(transfer).toContain(result.unfolded.weightsUp.buffer);
    expect(transfer).toContain(result.unfolded.primToSuperKIndex.buffer);
  });

  it('honors cancel requests by aborting the matching active seq without posting a result', async () => {
    const { buffer, params } = buildValidWavecarBuffer();
    const baseBlob = new Blob([buffer]);
    const sliceGate = createDeferred<void>();
    const firstSliceEntered = createDeferred<void>();
    let sliceCalls = 0;

    const stalledBlob = {
      size: baseBlob.size,
      slice(start?: number, end?: number) {
        const sub = baseBlob.slice(start, end);
        sliceCalls += 1;
        const callIndex = sliceCalls;
        return {
          async arrayBuffer(): Promise<ArrayBuffer> {
            if (callIndex === 1) {
              firstSliceEntered.resolve();
              await sliceGate.promise;
            }
            return sub.arrayBuffer();
          },
        };
      },
    } as unknown as Blob;

    dispatchWorkerMessage({
      type: 'run',
      seq: 20,
      source: stalledBlob,
      params,
    });

    await firstSliceEntered.promise;

    // Non-matching cancel seq must be ignored; matching seq=20 aborts
    dispatchWorkerMessage({ type: 'cancel', seq: 999 });
    dispatchWorkerMessage({ type: 'cancel', seq: 20 });
    sliceGate.resolve();

    const errorRecord = await waitForPosted(
      (rec) => rec.message.type === 'error' && rec.message.seq === 20,
    );
    expect(errorRecord.message.type).toBe('error');
    if (errorRecord.message.type === 'error') {
      expect(errorRecord.message.code).toBe('ABORTED');
      expect(errorRecord.message.message.length).toBeGreaterThan(0);
    }
    expect(
      posted.some((rec) => rec.message.type === 'result' && rec.message.seq === 20),
    ).toBe(false);
  });

  it('serializes invalid and unsupported WAVECAR inputs into typed error responses', async () => {
    const { params } = buildValidWavecarBuffer();

    // 1. Truncated / corrupt WAVECAR
    dispatchWorkerMessage({
      type: 'run',
      seq: 31,
      source: new Blob([new Uint8Array(64)]),
      params,
    });
    const invalidRec = await waitForPosted(
      (rec) => rec.message.type === 'error' && rec.message.seq === 31,
    );
    expect(invalidRec.message.type).toBe('error');
    if (invalidRec.message.type === 'error') {
      expect(invalidRec.message.code).toBe('INVALID_WAVECAR_HEADER');
      expect(invalidRec.message.message.length).toBeGreaterThan(0);
    }

    // 2. Unsupported VASP 5.x rtag 53300
    const vasp5 = buildValidWavecarBuffer({ rtag: 53300 });
    dispatchWorkerMessage({
      type: 'run',
      seq: 32,
      source: new Blob([vasp5.buffer]),
      params: vasp5.params,
    });
    const rtagRec = await waitForPosted(
      (rec) => rec.message.type === 'error' && rec.message.seq === 32,
    );
    expect(rtagRec.message.type).toBe('error');
    if (rtagRec.message.type === 'error') {
      expect(rtagRec.message.code).toBe('UNSUPPORTED_VASP5_RTAG');
      expect(rtagRec.message.message.length).toBeGreaterThan(0);
    }
  });

  it('unfolds an asymmetric non-diagonal matrix M != M^T accurately through the real Worker protocol', async () => {
    const superLat = mulMat3Independent(ASYM_M, PRIM_CUBIC);
    const built = buildIndependentWavecar({
      lattice: superLat,
      encut: 50,
      eFermi: 0,
      rtag: 45210,
      kPoints: [
        {
          kFrac: [0, 0, 0],
          energiesUp: [-1.1, 1.6],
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
        { kFrac: [0.5, 0, 0], energiesUp: [-0.3, 2.2] },
      ],
    });

    dispatchWorkerMessage({
      type: 'run',
      seq: 41,
      source: new Blob([built.buffer]),
      params: {
        transformMatrix: ASYM_M,
        vertices: [
          { label: 'Γ', frac: [0, 0, 0] },
          { label: 'X', frac: [0.5, 0, 0] },
        ],
        pointsPerSegment: 2,
        primitiveLattice: PRIM_CUBIC,
        referenceEFermi: 0,
        energyWindowRel: [-6, 6],
        sourceLabel: 'asym/WAVECAR',
        progressThrottleMs: 0,
      },
    });

    const rec = await waitForPosted(
      (r) => r.message.type === 'result' && r.message.seq === 41,
    );
    expect(rec.message.type).toBe('result');
    if (rec.message.type !== 'result') return;

    const { result } = rec.message;
    expect(result.missingKpoints).toBe(0);
    expect(result.matchedKpoints).toBe(3);
    expect(result.wavecarMode).toBe('standard');
    expect(result.gammaHalfAxis).toBeUndefined();
    // p=0 (G): band 0 (G_S=(1,1,0)) = 1.0, band 1 (G_S=(1,0,0)) = 0.0
    expect(result.unfolded.weightsUp[0]).toBeCloseTo(1.0, 6);
    expect(result.unfolded.weightsUp[1]).toBeCloseTo(0.0, 6);
    expect(result.unfolded.energiesUp[0]).toBeCloseTo(-1.1, 6);
    // p=2 (X): band 0 = 0.0, band 1 = 1.0
    expect(result.unfolded.weightsUp[4]).toBeCloseTo(0.0, 6);
    expect(result.unfolded.weightsUp[5]).toBeCloseTo(1.0, 6);
    expect(result.unfolded.energiesUp[5]).toBeCloseTo(1.6, 6);
  });

  it('forwards scfKpointOffset and gammaHalfAxis through Worker protocol and returns full diagnostics metadata', async () => {
    // 1. scfKpointOffset skips SCF prefix Gamma (-9.9 eV) and matches band-section Gamma (+1.5 eV)
    const hybrid = buildIndependentWavecar({
      lattice: SUPER_CUBIC_2X2X2,
      encut: 45,
      eFermi: 0,
      rtag: 45200,
      kPoints: [
        { kFrac: [0, 0, 0], energiesUp: [-9.9] },
        { kFrac: [0, 0, 0], energiesUp: [1.5] },
      ],
    });

    dispatchWorkerMessage({
      type: 'run',
      seq: 51,
      source: new Blob([hybrid.buffer]),
      params: {
        transformMatrix: M_2X2X2,
        vertices: [
          { label: 'Γ', frac: [0, 0, 0] },
          { label: 'X', frac: [0.5, 0, 0] },
        ],
        pointsPerSegment: 2, // midpoint folds to (0.5,0,0) -> missing
        primitiveLattice: PRIM_CUBIC,
        referenceEFermi: 0,
        energyWindowRel: [-6, 6],
        scfKpointOffset: 1,
        progressThrottleMs: 0,
      },
    });

    const hybridRec = await waitForPosted(
      (r) => r.message.type === 'result' && r.message.seq === 51,
    );
    expect(hybridRec.message.type).toBe('result');
    if (hybridRec.message.type !== 'result') return;
    expect(hybridRec.message.result.unfolded.primToSuperKIndex[0]).toBe(1);
    expect(hybridRec.message.result.unfolded.energiesUp[0]).toBeCloseTo(1.5, 6);
    expect(hybridRec.message.result.matchedKpoints).toBe(2);
    expect(hybridRec.message.result.missingKpoints).toBe(1);
    expect(
      hybridRec.message.result.warnings.some((w) => w.code === 'MISSING_SUPERCELL_KPOINT'),
    ).toBe(true);
    expect(hybridRec.message.result.wavecarMode).toBe('standard');

    // 2. Explicit gammaHalfAxis: 'z' on an NGZhalf WAVECAR
    const M_3X1X3: Mat3 = [
      [3, 0, 0],
      [0, 1, 0],
      [0, 0, 3],
    ];
    const gammaZ = buildIndependentWavecar({
      lattice: mulMat3Independent(M_3X1X3, PRIM_CUBIC),
      encut: 45,
      eFermi: 0,
      rtag: 45210,
      gammaHalfAxis: 'z',
      kPoints: [
        {
          kFrac: [0, 0, 0],
          energiesUp: [0.4],
          buildCoeffs: (_ispin, _iband, gAll, nplw) => {
            const arr = new Float64Array(nplw * 2);
            const idx = findGVectorIndex(gAll, [-1, 0, 1]);
            expect(idx).toBeGreaterThan(0);
            arr[idx * 2] = 1.0;
            return arr;
          },
        },
      ],
    });

    dispatchWorkerMessage({
      type: 'run',
      seq: 52,
      source: new Blob([gammaZ.buffer]),
      params: {
        transformMatrix: M_3X1X3,
        sampledPath: {
          nPrimKpoints: 3,
          kPointsPrimFrac: Float64Array.from([0, 0, 0, 1 / 3, 0, 2 / 3, 2 / 3, 0, 1 / 3]),
          kDistances: Float64Array.from([0, 1, 2]),
          segmentBreaks: [],
          ticks: [],
          pointLabels: ['G', 'k1', 'k2'],
        },
        primitiveLattice: PRIM_CUBIC,
        gammaHalfAxis: 'z',
        progressThrottleMs: 0,
      },
    });

    const gammaRec = await waitForPosted(
      (r) => r.message.type === 'result' && r.message.seq === 52,
    );
    expect(gammaRec.message.type).toBe('result');
    if (gammaRec.message.type !== 'result') return;
    expect(gammaRec.message.result.wavecarMode).toBe('gamma');
    expect(gammaRec.message.result.gammaHalfAxis).toBe('z');
    expect(gammaRec.message.result.unfolded.weightsUp[0]).toBeCloseTo(0.0, 6);
    expect(gammaRec.message.result.unfolded.weightsUp[1]).toBeCloseTo(0.5, 6);
    expect(gammaRec.message.result.unfolded.weightsUp[2]).toBeCloseTo(0.5, 6);
  });
});
