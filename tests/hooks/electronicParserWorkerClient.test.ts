import { describe, expect, it, vi } from 'vitest';
import { ElectronicParseError } from '../../src/analysis/electronic/types';
import type { Mat3 } from '../../src/core/types';
import {
  createElectronicParserWorkerClient,
  type ElectronicParserProgressEvent,
  type ElectronicParserWorkerLike,
} from '../../src/hooks/electronic/electronicParserWorkerClient';
import {
  attachElectronicParserWorker,
  type DedicatedWorkerScopeLike,
} from '../../src/workers/electronicParser.worker';
import {
  ElectronicDeflateLimitError,
  type ElectronicParserWorkerRequest,
  type ElectronicParserWorkerResponse,
} from '../../src/workers/electronicParserProtocol';

const ASYM_LATTICE: Mat3 = [
  [4.2, 0.7, 0.0],
  [0.0, 3.6, 0.5],
  [0.3, 0.0, 5.1],
];

const SAMPLE_DOSCAR_SPIN2 = [
  '   2   2   1   0',
  '  1.0000000E+01  4.0000000E-10  4.0000000E-10  4.0000000E-10  5.0000000E-16',
  '  1.0000000E-04',
  '  CAR',
  '  FeO spin-pol partial',
  '   1.0000  -1.0000    3    2.2500    1.0000',
  '  -1.000   1.1000E+00   0.3000E+00   0.0000E+00   0.0000E+00',
  '   0.000   2.2000E+00   0.7000E+00   1.1000E+00   0.3000E+00',
  '   1.000   0.5000E+00   0.1500E+00   2.6000E+00   0.8500E+00',
  '   1.0000  -1.0000    3    2.2500    1.0000',
  '  -1.000   0.1200   0.0400   0.2200   0.0800   0.5200   0.1600',
  '   0.000   0.2400   0.0800   0.4400   0.1600   1.0400   0.3200',
  '   1.000   0.0600   0.0200   0.1100   0.0400   0.2600   0.0800',
  '   1.0000  -1.0000    3    2.2500    1.0000',
  '  -1.000   0.0400   0.0100   0.3600   0.1400   0.0000   0.0000',
  '   0.000   0.0800   0.0200   0.7200   0.2800   0.0000   0.0000',
  '   1.000   0.0200   0.0050   0.1800   0.0700   0.0000   0.0000',
].join('\n');

const SAMPLE_PROCAR_SPIN2 = [
  'PROCAR lm decomposed',
  '# of k-points:    2         # of bands:    2         # of ions:    2',
  '',
  ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 0.50000000',
  '',
  'band   1 # energy   -1.20000000 # occ.  1.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.200 0.150 0.350 0.700',
  '  2  0.050 0.250 0.000 0.300',
  'tot  0.250 0.400 0.350 1.000',
  '',
  'band   2 # energy    1.40000000 # occ.  0.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.100 0.200 0.450 0.750',
  '  2  0.050 0.200 0.000 0.250',
  'tot  0.150 0.400 0.450 1.000',
  '',
  ' k-point    2 :    0.50000000 0.25000000 0.00000000     weight = 0.50000000',
  '',
  'band   1 # energy   -0.80000000 # occ.  1.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.180 0.120 0.400 0.700',
  '  2  0.050 0.250 0.000 0.300',
  'tot  0.230 0.370 0.400 1.000',
  '',
  'band   2 # energy    1.95000000 # occ.  0.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.080 0.220 0.450 0.750',
  '  2  0.050 0.200 0.000 0.250',
  'tot  0.130 0.420 0.450 1.000',
  '# of k-points:    2         # of bands:    2         # of ions:    2',
  '',
  ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 0.50000000',
  '',
  'band   1 # energy   -0.90000000 # occ.  1.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.150 0.100 0.450 0.700',
  '  2  0.050 0.250 0.000 0.300',
  'tot  0.200 0.350 0.450 1.000',
  '',
  'band   2 # energy    1.85000000 # occ.  0.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.050 0.150 0.550 0.750',
  '  2  0.050 0.200 0.000 0.250',
  'tot  0.100 0.350 0.550 1.000',
  '',
  ' k-point    2 :    0.50000000 0.25000000 0.00000000     weight = 0.50000000',
  '',
  'band   1 # energy   -0.55000000 # occ.  1.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.140 0.110 0.450 0.700',
  '  2  0.050 0.250 0.000 0.300',
  'tot  0.190 0.360 0.450 1.000',
  '',
  'band   2 # energy    2.30000000 # occ.  0.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.060 0.190 0.500 0.750',
  '  2  0.050 0.200 0.000 0.250',
  'tot  0.110 0.390 0.500 1.000',
].join('\n');

/**
 * Wraps the real `attachElectronicParserWorker` implementation as a
 * `ElectronicParserWorkerLike` instance with spies on `postMessage` and `terminate`.
 */
function createRealBackedWorkerSpy() {
  const terminate = vi.fn();
  const postMessageSpy = vi.fn<
    (message: ElectronicParserWorkerRequest, transfer?: Transferable[]) => void
  >();
  let terminated = false;

  const worker: ElectronicParserWorkerLike = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message, transfer) {
      postMessageSpy(message, transfer);
      if (terminated) return;
      scope.onmessage?.({ data: message } as MessageEvent<ElectronicParserWorkerRequest>);
    },
    terminate() {
      terminated = true;
      terminate();
    },
  };

  const scope: DedicatedWorkerScopeLike = {
    onmessage: null,
    postMessage(message: ElectronicParserWorkerResponse) {
      if (terminated) return;
      worker.onmessage?.({ data: message } as MessageEvent<ElectronicParserWorkerResponse>);
    },
  };

  attachElectronicParserWorker(scope);
  return { worker, terminate, postMessageSpy };
}

function createHangingWorkerSpy() {
  const terminate = vi.fn();
  const posted: Array<{
    readonly message: ElectronicParserWorkerRequest;
    readonly transfer: readonly Transferable[] | undefined;
  }> = [];

  const worker: ElectronicParserWorkerLike = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message, transfer) {
      posted.push({ message, transfer });
    },
    terminate,
  };

  return { worker, terminate, posted };
}

describe('hooks/electronic/electronicParserWorkerClient', () => {
  it('terminates dedicated Worker immediately on completion and transfers owned bytes payload', async () => {
    const spies: Array<ReturnType<typeof createRealBackedWorkerSpy>> = [];
    const client = createElectronicParserWorkerClient({
      workerFactory: () => {
        const s = createRealBackedWorkerSpy();
        spies.push(s);
        return s.worker;
      },
    });

    const bytes = new TextEncoder().encode(SAMPLE_DOSCAR_SPIN2);
    const backingBuf = bytes.buffer;
    const progressEvents: ElectronicParserProgressEvent[] = [];

    const dos = await client.parseDoscar({
      payload: { kind: 'bytes', bytes, totalBytes: bytes.byteLength },
      context: { speciesPerIon: ['Fe', 'O'] },
      progressIntervalMs: 0,
      onProgress: (ev) => progressEvents.push(ev),
    });

    expect(spies).toHaveLength(1);
    expect(spies[0]!.terminate).toHaveBeenCalledTimes(1);
    expect(spies[0]!.postMessageSpy.mock.calls[0]?.[1]).toEqual([backingBuf]);
    expect(dos.eFermi).toBeCloseTo(2.25, 10);
    expect(progressEvents.length).toBeGreaterThanOrEqual(1);
  });

  it('terminates Worker on parse error / deflate limit / worker.onerror and reconstructs typed errors', async () => {
    const spies: Array<ReturnType<typeof createRealBackedWorkerSpy>> = [];
    const client = createElectronicParserWorkerClient({
      workerFactory: () => {
        const s = createRealBackedWorkerSpy();
        spies.push(s);
        return s.worker;
      },
    });

    // 1. PARSE_ERROR -> ElectronicParseError with line
    const badBlob = new Blob(['bad\nshort']);
    await expect(
      client.parseDoscar({
        payload: { kind: 'blob', blob: badBlob, totalBytes: badBlob.size },
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return err instanceof ElectronicParseError && err.line === 1;
    });
    expect(spies[0]!.terminate).toHaveBeenCalledTimes(1);

    // 2. DEFLATE_LIMIT -> ElectronicDeflateLimitError
    await expect(
      client.parseDoscar({
        payload: {
          kind: 'deflate-blob',
          blob: new Blob([new Uint8Array([1, 2, 3])]),
          uncompressedSize: 1000,
          maxInflateBytes: 100,
        },
      }),
    ).rejects.toBeInstanceOf(ElectronicDeflateLimitError);
    expect(spies[1]!.terminate).toHaveBeenCalledTimes(1);

    // 3. worker.onerror -> rejects and terminates immediately
    const hanging = createHangingWorkerSpy();
    const errorPromise = client.parseProcar({
      payload: { kind: 'blob', blob: new Blob(['']), totalBytes: 0 },
      workerFactory: () => hanging.worker,
    });
    hanging.worker.onerror?.({ message: 'Simulated Worker crash' } as ErrorEvent);
    await expect(errorPromise).rejects.toThrow('Simulated Worker crash');
    expect(hanging.terminate).toHaveBeenCalledTimes(1);
  });

  it('terminates Worker immediately on AbortSignal and dispose() for hard preemption', async () => {
    // 1. Pre-aborted signal spawns 0 workers
    const factorySpy = vi.fn(() => createHangingWorkerSpy().worker);
    const client = createElectronicParserWorkerClient({ workerFactory: factorySpy });
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      client.parseDoscar({
        payload: { kind: 'blob', blob: new Blob(['']), totalBytes: 0 },
        signal: preAborted.signal,
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof Error && err.name === 'AbortError');
    expect(factorySpy).toHaveBeenCalledTimes(0);

    // 2. In-flight AbortSignal immediately calls worker.terminate()
    const inFlight = createHangingWorkerSpy();
    const abortCtrl = new AbortController();
    const runPromise = client.parseProcar({
      payload: { kind: 'blob', blob: new Blob(['PROCAR']), totalBytes: 6 },
      signal: abortCtrl.signal,
      workerFactory: () => inFlight.worker,
    });
    expect(inFlight.terminate).toHaveBeenCalledTimes(0);
    abortCtrl.abort();
    await expect(runPromise).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
    expect(inFlight.terminate).toHaveBeenCalledTimes(1);

    // 3. dispose() terminates all active workers immediately
    const w1 = createHangingWorkerSpy();
    const w2 = createHangingWorkerSpy();
    const p1 = client.parseDoscar({
      payload: { kind: 'blob', blob: new Blob(['A']), totalBytes: 1 },
      workerFactory: () => w1.worker,
    });
    const p2 = client.parseProcar({
      payload: { kind: 'blob', blob: new Blob(['B']), totalBytes: 1 },
      workerFactory: () => w2.worker,
    });
    client.dispose();
    await expect(p1).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
    await expect(p2).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
    expect(w1.terminate).toHaveBeenCalledTimes(1);
    expect(w2.terminate).toHaveBeenCalledTimes(1);
  });

  it('produces bit-for-bit identical DOSCAR and PROCAR buffers between real Worker and forceFallback', async () => {
    const workerClient = createElectronicParserWorkerClient({
      workerFactory: () => createRealBackedWorkerSpy().worker,
    });
    const fallbackClient = createElectronicParserWorkerClient({
      forceFallback: true,
    });

    // 1. DOSCAR ISPIN=2 + partial
    const dosBlob = new Blob([SAMPLE_DOSCAR_SPIN2]);
    const [dosWorker, dosFallback] = await Promise.all([
      workerClient.parseDoscar({
        payload: { kind: 'blob', blob: dosBlob, totalBytes: dosBlob.size },
        context: { speciesPerIon: ['Fe', 'O'] },
      }),
      fallbackClient.parseDoscar({
        payload: { kind: 'blob', blob: dosBlob, totalBytes: dosBlob.size },
        context: { speciesPerIon: ['Fe', 'O'] },
      }),
    ]);

    expect(dosWorker.spinMode).toBe(dosFallback.spinMode);
    expect(dosWorker.eFermi).toBe(dosFallback.eFermi);
    expect(Array.from(dosWorker.energies)).toEqual(Array.from(dosFallback.energies));
    expect(Array.from(dosWorker.totalUp)).toEqual(Array.from(dosFallback.totalUp));
    expect(Array.from(dosWorker.totalDown!)).toEqual(Array.from(dosFallback.totalDown!));
    expect(Array.from(dosWorker.partialUp!)).toEqual(Array.from(dosFallback.partialUp!));
    expect(Array.from(dosWorker.partialDown!)).toEqual(Array.from(dosFallback.partialDown!));

    // 2. PROCAR ISPIN=2 with asymmetric non-diagonal lattice
    const procarBlob = new Blob([SAMPLE_PROCAR_SPIN2]);
    const [procarWorker, procarFallback] = await Promise.all([
      workerClient.parseProcar({
        payload: { kind: 'blob', blob: procarBlob, totalBytes: procarBlob.size },
        context: { lattice: ASYM_LATTICE, speciesPerIon: ['Fe', 'O'] },
      }),
      fallbackClient.parseProcar({
        payload: { kind: 'blob', blob: procarBlob, totalBytes: procarBlob.size },
        context: { lattice: ASYM_LATTICE, speciesPerIon: ['Fe', 'O'] },
      }),
    ]);

    expect(Array.from(procarWorker.bandStructure.kPointsFrac)).toEqual(
      Array.from(procarFallback.bandStructure.kPointsFrac),
    );
    expect(Array.from(procarWorker.bandStructure.kDistances)).toEqual(
      Array.from(procarFallback.bandStructure.kDistances),
    );
    expect(Array.from(procarWorker.bandStructure.energiesUp)).toEqual(
      Array.from(procarFallback.bandStructure.energiesUp),
    );
    expect(Array.from(procarWorker.bandStructure.energiesDown!)).toEqual(
      Array.from(procarFallback.bandStructure.energiesDown!),
    );
    expect(Array.from(procarWorker.bandStructure.occupationsUp!)).toEqual(
      Array.from(procarFallback.bandStructure.occupationsUp!),
    );
    expect(Array.from(procarWorker.bandStructure.occupationsDown!)).toEqual(
      Array.from(procarFallback.bandStructure.occupationsDown!),
    );
    expect(Array.from(procarWorker.projected.weightsUp)).toEqual(
      Array.from(procarFallback.projected.weightsUp),
    );
    expect(Array.from(procarWorker.projected.weightsDown!)).toEqual(
      Array.from(procarFallback.projected.weightsDown!),
    );
  });

  it('automatically falls back to main-thread streaming when Worker is undefined', async () => {
    // Node Vitest environment has typeof Worker === 'undefined' by default
    expect(typeof Worker).toBe('undefined');
    const client = createElectronicParserWorkerClient();
    const dosBlob = new Blob([SAMPLE_DOSCAR_SPIN2]);
    const progressEvents: ElectronicParserProgressEvent[] = [];

    const dos = await client.parseDoscar({
      payload: { kind: 'blob', blob: dosBlob, totalBytes: dosBlob.size },
      context: { speciesPerIon: ['Fe', 'O'] },
      progressIntervalMs: 0,
      onProgress: (ev) => progressEvents.push(ev),
    });

    expect(dos.eFermi).toBeCloseTo(2.25, 10);
    expect(dos.spinMode).toBe(2);
    expect(progressEvents.length).toBeGreaterThanOrEqual(1);
  });
});
