import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mulMat3 } from '../../src/core/math';
import type { Mat3, Vec3 } from '../../src/core/types';
import {
  generateGvectors,
  generateUnfoldingKpoints,
} from '../../src/analysis/electronic/unfolding';
import type {
  UnfoldingWorkerRequest,
  UnfoldingWorkerResponse,
  UnfoldingWorkerRunParams,
} from '../../src/workers/unfoldingWorkerProtocol';
import { createDeferred } from '../helpers/deferred';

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

const SUPER_CUBIC_2X2X2: Mat3 = mulMat3(M_2X2X2, PRIM_CUBIC);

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
  const kPath = generateUnfoldingKpoints({
    primitiveLattice: PRIM_CUBIC,
    transformMatrix: M_2X2X2,
    vertices: [
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'X', frac: [0.5, 0, 0] },
    ],
    pointsPerSegment: 4,
  });

  const kPoints = kPath.uniqueSuperKpoints.map((entry, idx) => ({
    kFrac: entry.frac as Vec3,
    energiesUp: [-1.0 + idx * 0.2, 2.4 + idx * 0.15],
  }));

  const nKpoints = kPoints.length;
  const nBands = 2;
  const gAllByK: Int32Array[] = [];
  const nplws: number[] = [];
  let maxNplw = 0;

  for (let ik = 0; ik < nKpoints; ik++) {
    const gAll = generateGvectors(SUPER_CUBIC_2X2X2, encut, kPoints[ik]!.kFrac);
    gAllByK.push(gAll);
    const nplw = gAll.length / 3;
    nplws.push(nplw);
    if (nplw > maxNplw) maxNplw = nplw;
  }

  const recl = Math.max(128, (4 + 3 * nBands) * 8, maxNplw * 8);
  const totalRecords = 2 + nKpoints * (nBands + 1);
  const buffer = new ArrayBuffer(totalRecords * recl);
  const view = new DataView(buffer);

  view.setFloat64(0, recl, true);
  view.setFloat64(8, 1, true);
  view.setFloat64(16, rtag, true);

  view.setFloat64(recl + 0, nKpoints, true);
  view.setFloat64(recl + 8, nBands, true);
  view.setFloat64(recl + 16, encut, true);
  let off = recl + 24;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      view.setFloat64(off, SUPER_CUBIC_2X2X2[r]![c]!, true);
      off += 8;
    }
  }
  view.setFloat64(recl + 96, eFermi, true);

  for (let ik = 0; ik < nKpoints; ik++) {
    const nplw = nplws[ik]!;
    const kRec = 2 + ik * (nBands + 1);
    const kOff = kRec * recl;
    view.setFloat64(kOff + 0, nplw, true);
    view.setFloat64(kOff + 8, kPoints[ik]!.kFrac[0], true);
    view.setFloat64(kOff + 16, kPoints[ik]!.kFrac[1], true);
    view.setFloat64(kOff + 24, kPoints[ik]!.kFrac[2], true);

    for (let b = 0; b < nBands; b++) {
      const bMeta = kOff + (4 + 3 * b) * 8;
      const energy = kPoints[ik]!.energiesUp[b]!;
      view.setFloat64(bMeta, energy, true);
      view.setFloat64(bMeta + 8, 0, true);
      view.setFloat64(bMeta + 16, energy <= eFermi ? 1 : 0, true);

      // Pure G = (0,0,0) plane wave (index 0): unfolds with weight 1.0 at Gamma and 0.0 at X
      const bandOff = (kRec + 1 + b) * recl;
      view.setFloat32(bandOff, 1.0, true);
      view.setFloat32(bandOff + 4, 0.0, true);
    }
  }

  return {
    buffer,
    params: {
      transformMatrix: M_2X2X2,
      sampledPath: kPath.sampledPath,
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
});
