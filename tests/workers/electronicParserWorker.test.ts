import { describe, expect, it } from 'vitest';
import type { Mat3 } from '../../src/core/types';
import {
  attachElectronicParserWorker,
  type DedicatedWorkerScopeLike,
} from '../../src/workers/electronicParser.worker';
import {
  collectDosTransferables,
  collectProcarTransferables,
  type ElectronicParserWorkerRequest,
  type ElectronicParserWorkerResponse,
} from '../../src/workers/electronicParserProtocol';

interface PostedRecord {
  readonly message: ElectronicParserWorkerResponse;
  readonly transfer: readonly Transferable[] | undefined;
}

function createWorkerHarness(): {
  readonly scope: DedicatedWorkerScopeLike;
  readonly posted: PostedRecord[];
  readonly dispatch: (request: ElectronicParserWorkerRequest) => void;
  readonly waitForTerminal: (seq: number, timeoutMs?: number) => Promise<PostedRecord>;
} {
  const posted: PostedRecord[] = [];
  let waiters: Array<{
    readonly seq: number;
    readonly resolve: (rec: PostedRecord) => void;
  }> = [];

  const scope: DedicatedWorkerScopeLike = {
    onmessage: null,
    postMessage(message: ElectronicParserWorkerResponse, transfer?: Transferable[]) {
      const rec: PostedRecord = { message, transfer };
      posted.push(rec);
      if (
        message.type === 'doscar-result' ||
        message.type === 'procar-result' ||
        message.type === 'error'
      ) {
        const matched = waiters.filter((w) => w.seq === message.seq);
        waiters = waiters.filter((w) => w.seq !== message.seq);
        for (const w of matched) {
          w.resolve(rec);
        }
      }
    },
  };

  attachElectronicParserWorker(scope);

  const dispatch = (request: ElectronicParserWorkerRequest): void => {
    expect(scope.onmessage).not.toBeNull();
    scope.onmessage!({ data: request } as MessageEvent<ElectronicParserWorkerRequest>);
  };

  const waitForTerminal = (seq: number, timeoutMs = 2000): Promise<PostedRecord> => {
    const existing = posted.find(
      (r) =>
        r.message.seq === seq &&
        (r.message.type === 'doscar-result' ||
          r.message.type === 'procar-result' ||
          r.message.type === 'error'),
    );
    if (existing) return Promise.resolve(existing);
    return new Promise<PostedRecord>((resolve, reject) => {
      const entry = {
        seq,
        resolve: (rec: PostedRecord) => {
          clearTimeout(timer);
          resolve(rec);
        },
      };
      const timer = setTimeout(() => {
        waiters = waiters.filter((w) => w !== entry);
        reject(new Error(`Timed out waiting for worker response seq=${seq}`));
      }, timeoutMs);
      waiters.push(entry);
    });
  };

  return { scope, posted, dispatch, waitForTerminal };
}

/** Asymmetric non-diagonal lattice matrix (M != M^T, AGENTS.md §4.3(1)). */
const ASYM_LATTICE: Mat3 = [
  [4.0, 0.8, 0.0],
  [0.0, 3.5, 0.6],
  [0.2, 0.0, 5.0],
];

/**
 * Independent analytical reciprocal lattice distance between fractional k0 and k1:
 * B = 2*pi * (A^-1)^T; dk_cart = (k1 - k0) * B (VASP row-vector convention).
 */
function computeIndependentReciprocalDist(
  lattice: Mat3,
  k0: readonly [number, number, number],
  k1: readonly [number, number, number],
): number {
  const [a0, a1, a2] = lattice;
  const cross = (u: readonly [number, number, number], v: readonly [number, number, number]): [number, number, number] => [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const dot = (u: readonly [number, number, number], v: readonly [number, number, number]): number =>
    u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const vol = dot(a0, cross(a1, a2));
  const f = (2 * Math.PI) / vol;
  const b0 = cross(a1, a2).map((x) => x * f) as [number, number, number];
  const b1 = cross(a2, a0).map((x) => x * f) as [number, number, number];
  const b2 = cross(a0, a1).map((x) => x * f) as [number, number, number];
  const df0 = k1[0] - k0[0];
  const df1 = k1[1] - k0[1];
  const df2 = k1[2] - k0[2];
  const cx = df0 * b0[0] + df1 * b1[0] + df2 * b2[0];
  const cy = df0 * b0[1] + df1 * b1[1] + df2 * b2[1];
  const cz = df0 * b0[2] + df1 * b1[2] + df2 * b2[2];
  return Math.hypot(cx, cy, cz);
}

async function compressRawDeflate(text: string): Promise<Blob> {
  const bytes = new TextEncoder().encode(text);
  const inputStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  const compressedStream = inputStream.pipeThrough(
    new CompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>,
  );
  const reader = compressedStream.getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return new Blob(chunks as BlobPart[]);
}

const DOSCAR_ISPIN1_TOTAL = [
  '   2   2   0   0',
  '  1.0000000E+01  4.0000000E-10  4.0000000E-10  4.0000000E-10  5.0000000E-16',
  '  1.0000000E-04',
  '  CAR',
  '  Si2 total only',
  '   2.0000  -2.0000    3    0.7500    1.0000',
  '  -2.000   0.5000E+00   0.0000E+00',
  '   0.000   1.2500E+00   1.0000E+00',
  '   2.000   0.7500E+00   2.5000E+00',
].join('\n');

const DOSCAR_ISPIN2_PARTIAL = [
  '   2   2   1   0',
  '  1.0000000E+01  4.0000000E-10  4.0000000E-10  4.0000000E-10  5.0000000E-16',
  '  1.0000000E-04',
  '  CAR',
  '  MnO spin-pol partial LORBIT=10',
  '   1.0000  -1.0000    3    1.5000    1.0000',
  '  -1.000   1.2000E+00   0.4000E+00   0.0000E+00   0.0000E+00',
  '   0.000   2.4000E+00   0.8000E+00   1.2000E+00   0.4000E+00',
  '   1.000   0.6000E+00   0.2000E+00   3.0000E+00   1.0000E+00',
  '   1.0000  -1.0000    3    1.5000    1.0000',
  '  -1.000   0.1000   0.0500   0.2000   0.1000   0.5000   0.1500',
  '   0.000   0.2000   0.1000   0.4000   0.2000   1.0000   0.3000',
  '   1.000   0.0500   0.0200   0.1000   0.0500   0.2500   0.0800',
  '   1.0000  -1.0000    3    1.5000    1.0000',
  '  -1.000   0.0500   0.0200   0.3500   0.1500   0.0000   0.0000',
  '   0.000   0.1000   0.0400   0.7000   0.3000   0.0000   0.0000',
  '   1.000   0.0200   0.0100   0.1500   0.0600   0.0000   0.0000',
].join('\n');

const DOSCAR_SOC_16COL = [
  '   1   1   1   0',
  '  1.0000000E+01  4.0000000E-10  4.0000000E-10  4.0000000E-10  5.0000000E-16',
  '  1.0000000E-04',
  '  CAR',
  '  Bi2Se3 SOC 16-col',
  '   1.0000  -1.0000    2    0.5000    1.0000',
  '  -1.000   1.0000   0.0000',
  '   1.000   2.0000   2.0000',
  '   1.0000  -1.0000    2    0.5000    1.0000',
  '  -1.000   0.10 0.01 0.02 0.03   0.20 0.01 0.02 0.03   0.30 0.01 0.02 0.03   0.40 0.01 0.02 0.03',
  '   1.000   0.15 0.01 0.02 0.03   0.25 0.01 0.02 0.03   0.35 0.01 0.02 0.03   0.45 0.01 0.02 0.03',
].join('\n');

function buildProcarFixture(spinMode: 1 | 2, soc = false): string {
  const lines: string[] = ['PROCAR lm decomposed'];
  const buildSpinBlock = (energyShift: number, weightBase: number) => {
    lines.push('# of k-points:    2         # of bands:    2         # of ions:    2');
    const kpts: Array<[number, number, number]> = [
      [0.0, 0.0, 0.0],
      [0.5, 0.25, 0.0],
    ];
    for (let k = 0; k < kpts.length; k++) {
      const [kx, ky, kz] = kpts[k]!;
      lines.push('');
      lines.push(
        ` k-point    ${k + 1} :    ${kx.toFixed(8)} ${ky.toFixed(8)} ${kz.toFixed(8)}     weight = 0.50000000`,
      );
      for (let b = 0; b < 2; b++) {
        const energy = -1.5 + b * 2.5 + k * 0.4 + energyShift;
        const occ = b === 0 ? (spinMode === 1 ? 2.0 : 1.0) : 0.0;
        lines.push('');
        lines.push(
          `band   ${b + 1} # energy   ${energy.toFixed(8)} # occ.  ${occ.toFixed(8)}`,
        );
        lines.push('');
        lines.push('ion      s     p     d    tot');
        const w1s = (weightBase + b * 0.1).toFixed(3);
        const w1p = (0.2).toFixed(3);
        const w1d = (0.1).toFixed(3);
        const w1t = (weightBase + b * 0.1 + 0.3).toFixed(3);
        lines.push(`  1  ${w1s} ${w1p} ${w1d} ${w1t}`);
        lines.push(`  2  0.050 0.300 0.000 0.350`);
        lines.push(`tot  0.350 0.500 0.100 0.950`);
        if (soc) {
          // 3 magnetization sub-blocks (mx, my, mz)
          for (let comp = 0; comp < 3; comp++) {
            lines.push('  1  0.010 0.020 0.000 0.030');
            lines.push('  2 -0.010 0.010 0.000 0.000');
            lines.push('tot  0.000 0.030 0.000 0.030');
          }
        }
      }
    }
  };
  buildSpinBlock(0.0, 0.25);
  if (spinMode === 2) {
    buildSpinBlock(0.35, 0.15);
  }
  return lines.join('\n');
}

describe('workers/electronicParser.worker (real worker integration, AGENTS.md §4.3(3))', () => {
  it('parses ISPIN=1 total DOSCAR from blob payload with 2 unique Transferables', async () => {
    const { dispatch, waitForTerminal, posted } = createWorkerHarness();
    const blob = new Blob([DOSCAR_ISPIN1_TOTAL]);

    dispatch({
      type: 'parse-doscar',
      seq: 1,
      payload: { kind: 'blob', blob, totalBytes: blob.size },
      progressIntervalMs: 0,
    });

    const terminal = await waitForTerminal(1);
    expect(terminal.message.type).toBe('doscar-result');
    if (terminal.message.type !== 'doscar-result') throw new Error('Expected doscar-result');

    const dos = terminal.message.result;
    expect(dos.spinMode).toBe(1);
    expect(dos.nGrid).toBe(3);
    expect(dos.eFermi).toBeCloseTo(0.75, 10);
    expect(Array.from(dos.energies)).toEqual([-2.0, 0.0, 2.0]);
    expect(Array.from(dos.totalUp)).toEqual([0.5, 1.25, 0.75]);
    expect(dos.totalDown).toBeNull();
    expect(dos.partialUp).toBeNull();

    const expectedTransfer = collectDosTransferables(dos);
    expect(expectedTransfer).toHaveLength(2);
    expect(terminal.transfer).toEqual(expectedTransfer);
    expect(posted.some((r) => r.message.type === 'progress' && r.message.seq === 1)).toBe(true);
  });

  it('parses ISPIN=2 partial DOSCAR via legacy slice().arrayBuffer() fallback with 5 unique Transferables', async () => {
    const { dispatch, waitForTerminal } = createWorkerHarness();
    const rawBlob = new Blob([DOSCAR_ISPIN2_PARTIAL]);
    // Simulate older engine Blob without `.stream()` method
    const legacyBlobLike = {
      size: rawBlob.size,
      slice: (start?: number, end?: number) => rawBlob.slice(start, end),
    } as unknown as Blob;

    dispatch({
      type: 'parse-doscar',
      seq: 2,
      payload: { kind: 'blob', blob: legacyBlobLike, totalBytes: rawBlob.size },
      context: { speciesPerIon: ['Mn', 'O'] },
      progressIntervalMs: 0,
    });

    const terminal = await waitForTerminal(2);
    expect(terminal.message.type).toBe('doscar-result');
    if (terminal.message.type !== 'doscar-result') throw new Error('Expected doscar-result');

    const dos = terminal.message.result;
    expect(dos.spinMode).toBe(2);
    expect(dos.hasPartial).toBe(true);
    expect(dos.speciesNames).toEqual(['Mn', 'O']);
    expect(dos.orbitalLabels).toEqual(['s', 'p', 'd']);
    expect(dos.eFermi).toBeCloseTo(1.5, 10);
    // Mn d-orbital spin-up at E=0.0 (grid index 1) = 1.0000
    expect(dos.partialUp![2 * 3 + 1]).toBeCloseTo(1.0, 5);
    // O p-orbital spin-down at E=0.0 (species 1, orbital 1, grid 1) = 0.3000
    expect(dos.partialDown![(1 * 3 + 1) * 3 + 1]).toBeCloseTo(0.3, 5);

    const expectedTransfer = collectDosTransferables(dos);
    expect(expectedTransfer).toHaveLength(5);
    expect(terminal.transfer).toEqual(expectedTransfer);
  });

  it('parses bytes payload with isNonCollinear=true to disambiguate 16-column SOC DOSCAR', async () => {
    const { dispatch, waitForTerminal } = createWorkerHarness();
    const bytes = new TextEncoder().encode(DOSCAR_SOC_16COL);

    dispatch({
      type: 'parse-doscar',
      seq: 3,
      payload: { kind: 'bytes', bytes, totalBytes: bytes.byteLength },
      context: { speciesPerIon: ['Bi'] },
      isNonCollinear: true,
    });

    const terminal = await waitForTerminal(3);
    expect(terminal.message.type).toBe('doscar-result');
    if (terminal.message.type !== 'doscar-result') throw new Error('Expected doscar-result');

    const dos = terminal.message.result;
    expect(dos.orbitalLabels).toEqual(['s', 'p', 'd', 'f']);
    expect(dos.partialUp![0]).toBeCloseTo(0.1, 5); // s at grid 0
    expect(dos.partialUp![2]).toBeCloseTo(0.2, 5); // p at grid 0
    expect(dos.partialUp![4]).toBeCloseTo(0.3, 5); // d at grid 0
    expect(dos.partialUp![6]).toBeCloseTo(0.4, 5); // f at grid 0
    expect(terminal.transfer).toHaveLength(3);
  });

  it('decompresses deflate-blob inside Worker and rejects decompression bombs exceeding maxInflateBytes', async () => {
    const { dispatch, waitForTerminal } = createWorkerHarness();
    const uncompressedBytes = new TextEncoder().encode(DOSCAR_ISPIN1_TOTAL);
    const deflatedBlob = await compressRawDeflate(DOSCAR_ISPIN1_TOTAL);

    // 1. Valid deflate-blob within safety limit
    dispatch({
      type: 'parse-doscar',
      seq: 4,
      payload: {
        kind: 'deflate-blob',
        blob: deflatedBlob,
        uncompressedSize: uncompressedBytes.byteLength,
        maxInflateBytes: 1024 * 1024,
      },
      progressIntervalMs: 0,
    });
    const okTerminal = await waitForTerminal(4);
    expect(okTerminal.message.type).toBe('doscar-result');
    if (okTerminal.message.type !== 'doscar-result') throw new Error('Expected doscar-result');
    expect(okTerminal.message.result.eFermi).toBeCloseTo(0.75, 10);
    expect(Array.from(okTerminal.message.result.totalUp)).toEqual([0.5, 1.25, 0.75]);

    // 2. Bomb guard A: declared uncompressedSize exceeds maxInflateBytes
    dispatch({
      type: 'parse-doscar',
      seq: 5,
      payload: {
        kind: 'deflate-blob',
        blob: deflatedBlob,
        uncompressedSize: 999_999,
        maxInflateBytes: 128,
      },
    });
    const bombDeclared = await waitForTerminal(5);
    expect(bombDeclared.message.type).toBe('error');
    if (bombDeclared.message.type === 'error') {
      expect(bombDeclared.message.code).toBe('DEFLATE_LIMIT');
    }

    // 3. Bomb guard B: forged tiny uncompressedSize header whose inflated output exceeds maxInflateBytes
    dispatch({
      type: 'parse-doscar',
      seq: 6,
      payload: {
        kind: 'deflate-blob',
        blob: deflatedBlob,
        uncompressedSize: 16,
        maxInflateBytes: 64,
      },
    });
    const bombStream = await waitForTerminal(6);
    expect(bombStream.message.type).toBe('error');
    if (bombStream.message.type === 'error') {
      expect(bombStream.message.code).toBe('DEFLATE_LIMIT');
    }
  });

  it('parses ISPIN=1 (5 Transferables), ISPIN=2 (8 Transferables), and SOC PROCAR with asymmetric lattice', async () => {
    const { dispatch, waitForTerminal } = createWorkerHarness();
    const expectedDist = computeIndependentReciprocalDist(
      ASYM_LATTICE,
      [0, 0, 0],
      [0.5, 0.25, 0],
    );

    // ISPIN=1 PROCAR
    const procar1 = new Blob([buildProcarFixture(1, false)]);
    dispatch({
      type: 'parse-procar',
      seq: 7,
      payload: { kind: 'blob', blob: procar1, totalBytes: procar1.size },
      context: { lattice: ASYM_LATTICE, speciesPerIon: ['Mn', 'O'] },
      progressIntervalMs: 0,
    });
    const res1 = await waitForTerminal(7);
    expect(res1.message.type).toBe('procar-result');
    if (res1.message.type !== 'procar-result') throw new Error('Expected procar-result');
    expect(res1.message.result.bandStructure.spinMode).toBe(1);
    expect(res1.message.result.bandStructure.kDistances[1]).toBeCloseTo(expectedDist, 10);
    expect(collectProcarTransferables(res1.message.result)).toHaveLength(5);
    expect(res1.transfer).toEqual(collectProcarTransferables(res1.message.result));

    // ISPIN=2 PROCAR
    const procar2 = new Blob([buildProcarFixture(2, false)]);
    dispatch({
      type: 'parse-procar',
      seq: 8,
      payload: { kind: 'blob', blob: procar2, totalBytes: procar2.size },
      context: { lattice: ASYM_LATTICE, speciesPerIon: ['Mn', 'O'] },
      progressIntervalMs: 0,
    });
    const res2 = await waitForTerminal(8);
    expect(res2.message.type).toBe('procar-result');
    if (res2.message.type !== 'procar-result') throw new Error('Expected procar-result');
    expect(res2.message.result.bandStructure.spinMode).toBe(2);
    expect(res2.message.result.bandStructure.energiesDown![0]).toBeCloseTo(-1.15, 6);
    expect(collectProcarTransferables(res2.message.result)).toHaveLength(8);
    expect(res2.transfer).toEqual(collectProcarTransferables(res2.message.result));

    // SOC 4-component PROCAR
    const procarSoc = new Blob([buildProcarFixture(1, true)]);
    dispatch({
      type: 'parse-procar',
      seq: 9,
      payload: { kind: 'blob', blob: procarSoc, totalBytes: procarSoc.size },
      context: { lattice: ASYM_LATTICE, speciesPerIon: ['Mn', 'O'] },
    });
    const resSoc = await waitForTerminal(9);
    expect(resSoc.message.type).toBe('procar-result');
    if (resSoc.message.type !== 'procar-result') throw new Error('Expected procar-result');
    expect(resSoc.message.result.projected.isNonCollinear).toBe(true);
  });

  it('serializes ElectronicParseError with code PARSE_ERROR and exact line metadata', async () => {
    const { dispatch, waitForTerminal } = createWorkerHarness();
    const malformed = new Blob(['only two lines\nmissing header']);

    dispatch({
      type: 'parse-doscar',
      seq: 10,
      payload: { kind: 'blob', blob: malformed, totalBytes: malformed.size },
    });

    const terminal = await waitForTerminal(10);
    expect(terminal.message.type).toBe('error');
    if (terminal.message.type === 'error') {
      expect(terminal.message.code).toBe('PARSE_ERROR');
      expect(terminal.message.line).toBe(1);
      expect(terminal.message.message).toContain('header');
    }
  });
});
