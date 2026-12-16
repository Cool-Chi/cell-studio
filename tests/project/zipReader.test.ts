import { describe, expect, it, vi } from 'vitest';
import {
  MAX_ZIP_INFLATE_BYTES,
  ZipReaderError,
  extractZipEntryBytes,
  extractZipEntryStream,
  extractZipEntryTailText,
  extractZipEntryText,
  isZipSignature,
  normalizeArchivePath,
  readZipIndex,
  resolveLocalEntryDataRange,
  type ZipBlobLike,
} from '../../src/project';

// Standard IEEE 802.3 CRC-32 table for constructing valid test ZIP archives
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(input: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();

  const copy = new Uint8Array(input.byteLength);
  copy.set(input);

  const writePromise = (async () => {
    await writer.write(copy);
    await writer.close();
  })();

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  await writePromise;

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

interface SyntheticZipEntrySpec {
  readonly name: string;
  readonly content: string | Uint8Array;
  readonly method?: number;
  readonly encrypted?: boolean;
  readonly utf8Flag?: boolean;
  readonly localExtraLength?: number;
  readonly cdExtraLength?: number;
}

interface BuiltTestZip {
  readonly bytes: Uint8Array;
  readonly payloadRanges: ReadonlyMap<string, { readonly start: number; readonly end: number }>;
}

async function buildTestZip(
  specs: readonly SyntheticZipEntrySpec[],
  options?: {
    readonly archiveComment?: string;
    readonly simulateZip64Eocd?: boolean;
  },
): Promise<BuiltTestZip> {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  const payloadRanges = new Map<string, { readonly start: number; readonly end: number }>();

  let offset = 0;

  for (const spec of specs) {
    const rawBytes =
      typeof spec.content === 'string' ? encoder.encode(spec.content) : spec.content;
    const method = spec.method ?? 0;
    const compressed =
      method === 8 ? await deflateRaw(rawBytes) : rawBytes;
    const nameBytes = encoder.encode(spec.name);
    const flags =
      (spec.encrypted ? 0x0001 : 0) | ((spec.utf8Flag ?? true) ? 0x0800 : 0);
    const localExtraLen = spec.localExtraLength ?? 0;
    const cdExtraLen = spec.cdExtraLength ?? 0;
    const checksum = crc32(rawBytes);

    // Local File Header (30 + name + localExtra + payload)
    const localHeader = new Uint8Array(30 + nameBytes.length + localExtraLen);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, compressed.byteLength, true);
    lv.setUint32(22, rawBytes.byteLength, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, localExtraLen, true);
    localHeader.set(nameBytes, 30);

    const payloadStart = offset + localHeader.byteLength;
    const payloadEnd = payloadStart + compressed.byteLength;
    payloadRanges.set(spec.name, { start: payloadStart, end: payloadEnd });

    localParts.push(localHeader, compressed);

    // Central Directory Header (46 + name + cdExtra)
    const cdHeader = new Uint8Array(46 + nameBytes.length + cdExtraLen);
    const cv = new DataView(cdHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, compressed.byteLength, true);
    cv.setUint32(24, rawBytes.byteLength, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, cdExtraLen, true);
    cv.setUint16(32, 0, true);
    cv.setUint32(42, offset, true);
    cdHeader.set(nameBytes, 46);
    cdParts.push(cdHeader);

    offset = payloadEnd;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const part of cdParts) cdSize += part.byteLength;

  const commentBytes = encoder.encode(options?.archiveComment ?? '');
  const eocd = new Uint8Array(22 + commentBytes.length);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, options?.simulateZip64Eocd ? 0xffff : specs.length, true);
  ev.setUint16(10, options?.simulateZip64Eocd ? 0xffff : specs.length, true);
  ev.setUint32(12, options?.simulateZip64Eocd ? 0xffffffff : cdSize, true);
  ev.setUint32(16, options?.simulateZip64Eocd ? 0xffffffff : cdOffset, true);
  ev.setUint16(20, commentBytes.length, true);
  eocd.set(commentBytes, 22);

  const totalBytes = cdOffset + cdSize + eocd.byteLength;
  const archive = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const part of localParts) {
    archive.set(part, cursor);
    cursor += part.byteLength;
  }
  for (const part of cdParts) {
    archive.set(part, cursor);
    cursor += part.byteLength;
  }
  archive.set(eocd, cursor);

  return { bytes: archive, payloadRanges };
}

class TrackingZipBlob implements ZipBlobLike {
  readonly slices: Array<{ readonly start: number; readonly end: number }> = [];
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  get size(): number {
    return this.bytes.byteLength;
  }

  slice(start = 0, end = this.bytes.byteLength): { arrayBuffer(): Promise<ArrayBuffer> } {
    const clampedStart = Math.max(0, Math.min(this.bytes.byteLength, start));
    const clampedEnd = Math.max(clampedStart, Math.min(this.bytes.byteLength, end));
    this.slices.push({ start: clampedStart, end: clampedEnd });
    const sliceBytes = this.bytes.slice(clampedStart, clampedEnd);
    return {
      async arrayBuffer(): Promise<ArrayBuffer> {
        return sliceBytes.buffer;
      },
    };
  }
}

describe('zipReader (zero-dependency lazy ZIP reader)', () => {
  it('normalizes archive paths and rejects traversal or control chars', () => {
    expect(normalizeArchivePath('./Vanilla\\relax//CONTCAR')).toBe('Vanilla/relax/CONTCAR');
    expect(normalizeArchivePath('/Doped_Sn/./POSCAR')).toBe('Doped_Sn/POSCAR');
    expect(normalizeArchivePath('../etc/passwd')).toBeNull();
    expect(normalizeArchivePath('safe/../../escape.txt')).toBeNull();
    expect(normalizeArchivePath('bad\u0000name')).toBeNull();
    expect(normalizeArchivePath('/')).toBeNull();
  });

  it('lazily indexes and extracts STORE and DEFLATE entries with differing local extra fields and UTF-8 BOM', async () => {
    const storeText = '\uFEFFCsPbBr3 STORE\n1.0\n';
    const deflateText = 'CsPbBr3 DEFLATE\n1.0\n5.87 0 0\n0 5.87 0\n0 0 5.87\n';

    const { bytes } = await buildTestZip(
      [
        {
          name: 'CsPbBr3/relax/POSCAR',
          content: storeText,
          method: 0,
          localExtraLength: 16,
          cdExtraLength: 4,
        },
        {
          name: 'CsPbBr3/relax/CONTCAR',
          content: deflateText,
          method: 8,
          localExtraLength: 12,
          cdExtraLength: 0,
        },
        {
          name: 'CsPbBr3/empty/CONTCAR',
          content: '',
          method: 0,
        },
      ],
      { archiveComment: 'CellStudio test archive comment' },
    );

    const blob = new Blob([bytes.buffer as ArrayBuffer]);
    expect(await isZipSignature(blob)).toBe(true);

    const index = await readZipIndex(blob);
    expect(index.totalEntryCount).toBe(3);
    expect(index.unreadableEntryCount).toBe(0);
    expect(index.skippedUnsafePathCount).toBe(0);

    const poscar = index.entries.find((e) => e.path === 'CsPbBr3/relax/POSCAR')!;
    const contcar = index.entries.find((e) => e.path === 'CsPbBr3/relax/CONTCAR')!;
    const emptyContcar = index.entries.find((e) => e.path === 'CsPbBr3/empty/CONTCAR')!;

    expect(await extractZipEntryText(blob, poscar)).toBe('CsPbBr3 STORE\n1.0\n');
    expect(await extractZipEntryText(blob, contcar)).toBe(deflateText);
    expect(await extractZipEntryText(blob, emptyContcar)).toBe('');
  });

  it('decodes UTF-8 Chinese/Unicode nested paths and drops traversal or explicit directory records', async () => {
    const { bytes } = await buildTestZip([
      { name: '鈣鈦礦_實驗/', content: '', method: 0 },
      { name: '鈣鈦礦_實驗\\Sn摻雜/relax/CONTCAR', content: 'Sn-doped structure\n', method: 8 },
      { name: '../malicious/POSCAR', content: 'evil', method: 0 },
    ]);

    const blob = new TrackingZipBlob(bytes);
    const index = await readZipIndex(blob);

    expect(index.skippedUnsafePathCount).toBe(1);
    expect(index.entries.map((e) => e.path)).toEqual(['鈣鈦礦_實驗/Sn摻雜/relax/CONTCAR']);
    expect(await extractZipEntryText(blob, index.entries[0]!)).toBe('Sn-doped structure\n');
  });

  it('never slices large untouched WAVECAR payload when indexing or extracting CONTCAR', async () => {
    // Place a 512 KB WAVECAR near the start so EOCD tail (65,557 B) does not overlap it
    const fakeWavecar = new Uint8Array(512 * 1024);
    fakeWavecar.fill(0x5a);
    const contcarText = 'Converged CsPbBr3\n1.0\n';

    const { bytes, payloadRanges } = await buildTestZip([
      { name: 'proj/relax/WAVECAR', content: fakeWavecar, method: 0 },
      { name: 'proj/relax/CONTCAR', content: contcarText, method: 8 },
    ]);

    const wavecarRange = payloadRanges.get('proj/relax/WAVECAR')!;
    const trackingBlob = new TrackingZipBlob(bytes);

    const index = await readZipIndex(trackingBlob);
    const contcarEntry = index.entries.find((e) => e.path === 'proj/relax/CONTCAR')!;
    const extracted = await extractZipEntryText(trackingBlob, contcarEntry);
    expect(extracted).toBe(contcarText);

    // Ensure no slice overlapped the interior of the 512 KB WAVECAR payload
    for (const s of trackingBlob.slices) {
      const overlapsWavecar = s.start < wavecarRange.end && s.end > wavecarRange.start;
      expect(overlapsWavecar).toBe(false);
    }
  });

  it('marks encrypted and unsupported-compression entries unreadable without breaking healthy entries', async () => {
    const { bytes } = await buildTestZip([
      { name: 'proj/secret.txt', content: 'encrypted', method: 0, encrypted: true },
      { name: 'proj/bzip2.dat', content: 'bzip2-data', method: 12 },
      { name: 'proj/relax/POSCAR', content: 'Valid POSCAR\n', method: 8 },
    ]);

    const blob = new TrackingZipBlob(bytes);
    const index = await readZipIndex(blob);

    expect(index.totalEntryCount).toBe(3);
    expect(index.unreadableEntryCount).toBe(2);

    const secret = index.entries.find((e) => e.path === 'proj/secret.txt')!;
    const bzip2 = index.entries.find((e) => e.path === 'proj/bzip2.dat')!;
    const poscar = index.entries.find((e) => e.path === 'proj/relax/POSCAR')!;

    expect(secret.readable).toBe(false);
    expect(secret.unreadableReason).toBe('encrypted');
    expect(bzip2.readable).toBe(false);
    expect(bzip2.unreadableReason).toBe('unsupported-compression');
    expect(poscar.readable).toBe(true);
    expect(await extractZipEntryText(blob, poscar)).toBe('Valid POSCAR\n');

    await expect(extractZipEntryText(blob, secret)).rejects.toMatchObject({
      name: 'ZipReaderError',
      code: 'ENCRYPTED_ENTRY',
    });
    await expect(extractZipEntryText(blob, bzip2)).rejects.toMatchObject({
      name: 'ZipReaderError',
      code: 'UNSUPPORTED_COMPRESSION',
    });
  });

  it('rejects invalid signatures, archive-level ZIP64, and accepts empty 22-byte ZIP archives', async () => {
    const plainTextBlob = new TrackingZipBlob(new TextEncoder().encode('Not a zip archive at all!'));
    expect(await isZipSignature(plainTextBlob)).toBe(false);
    await expect(readZipIndex(plainTextBlob)).rejects.toBeInstanceOf(ZipReaderError);
    await expect(readZipIndex(plainTextBlob)).rejects.toMatchObject({ code: 'INVALID_SIGNATURE' });

    const { bytes: zip64Bytes } = await buildTestZip(
      [{ name: 'proj/POSCAR', content: 'data', method: 0 }],
      { simulateZip64Eocd: true },
    );
    await expect(readZipIndex(new TrackingZipBlob(zip64Bytes))).rejects.toMatchObject({
      code: 'ZIP64_UNSUPPORTED',
    });

    const { bytes: emptyZipBytes } = await buildTestZip([]);
    const emptyIndex = await readZipIndex(new TrackingZipBlob(emptyZipBytes));
    expect(emptyIndex.entries).toEqual([]);
    expect(emptyIndex.totalEntryCount).toBe(0);
  });

  it('streams STORE and DEFLATE entries chunk-by-chunk via extractZipEntryStream', async () => {
    const storeLines = Array.from({ length: 400 }, (_, i) => `STORE_LINE_${i.toString().padStart(4, '0')}\n`).join('');
    const deflateLines = Array.from({ length: 240 }, (_, i) => `DEFLATE_LINE_${i.toString().padStart(4, '0')} 0.50000000-0.50000000\n`).join('');

    const { bytes } = await buildTestZip([
      { name: 'proj/band/PROCAR_STORE', content: storeLines, method: 0 },
      { name: 'proj/band/PROCAR_DEFLATE', content: deflateLines, method: 8 },
    ]);

    const blob = new Blob([bytes.buffer as ArrayBuffer]);
    const index = await readZipIndex(blob);
    const storeEntry = index.entries.find((e) => e.path === 'proj/band/PROCAR_STORE')!;
    const deflateEntry = index.entries.find((e) => e.path === 'proj/band/PROCAR_DEFLATE')!;

    const decoder = new TextDecoder();

    // 1024-byte chunkSize forces multi-chunk STORE streaming over ~6.4 KB payload
    let storeChunks = 0;
    let storeOut = '';
    for await (const chunk of extractZipEntryStream(blob, storeEntry, 1024)) {
      storeChunks++;
      storeOut += decoder.decode(chunk, { stream: true });
    }
    storeOut += decoder.decode();
    expect(storeChunks).toBeGreaterThan(2);
    expect(storeOut).toBe(storeLines);

    // DEFLATE streaming via DecompressionStream('deflate-raw')
    let deflateOut = '';
    for await (const chunk of extractZipEntryStream(blob, deflateEntry, 512)) {
      deflateOut += decoder.decode(chunk, { stream: true });
    }
    deflateOut += decoder.decode();
    expect(deflateOut).toBe(deflateLines);

    // Also verify minimal ZipBlobLike without slice().stream() fallback works for DEFLATE
    const minimalBlob = new TrackingZipBlob(bytes);
    let fallbackOut = '';
    for await (const chunk of extractZipEntryStream(minimalBlob, deflateEntry, 512)) {
      fallbackOut += decoder.decode(chunk, { stream: true });
    }
    fallbackOut += decoder.decode();
    expect(fallbackOut).toBe(deflateLines);
  });

  it('extracts tail text via direct slice for STORE and bounded sliding window for DEFLATE without touching front bytes on STORE', async () => {
    const storePrefix = 'A'.repeat(200_000);
    const storeTailMarker = '\n E-fermi :   3.4567     XC(G=0):  -5.1234\n';
    const storeOutcar = storePrefix + storeTailMarker;

    const deflatePrefix = '雜訊與前段迭代輸出_'.repeat(18_000);
    const deflateTailMarker = '\n E-fermi :   4.8125     XC(G=0):  -4.9001\n';
    const deflateOutcar = deflatePrefix + deflateTailMarker;

    const { bytes, payloadRanges } = await buildTestZip([
      { name: 'proj/scf/OUTCAR_STORE', content: storeOutcar, method: 0 },
      { name: 'proj/scf/OUTCAR_DEFLATE', content: deflateOutcar, method: 8 },
    ]);

    const trackingBlob = new TrackingZipBlob(bytes);
    const index = await readZipIndex(trackingBlob);
    const storeEntry = index.entries.find((e) => e.path === 'proj/scf/OUTCAR_STORE')!;
    const deflateEntry = index.entries.find((e) => e.path === 'proj/scf/OUTCAR_DEFLATE')!;

    trackingBlob.slices.length = 0;
    const storeRange = payloadRanges.get('proj/scf/OUTCAR_STORE')!;
    const storeTail = await extractZipEntryTailText(trackingBlob, storeEntry, 1024);
    expect(storeTail).toContain('E-fermi :   3.4567');
    expect(storeTail.length).toBeLessThanOrEqual(1024);

    // Verify STORE tail read never sliced the first 150 KB of the payload
    for (const s of trackingBlob.slices) {
      const touchesFront = s.start < storeRange.start + 150_000 && s.end > storeRange.start;
      expect(touchesFront).toBe(false);
    }

    // Verify DEFLATE sliding window preserves UTF-8 validity and final E-fermi marker
    const realBlob = new Blob([bytes.buffer as ArrayBuffer]);
    const deflateTail = await extractZipEntryTailText(realBlob, deflateEntry, 2048);
    expect(deflateTail).toContain('E-fermi :   4.8125');
    expect(new TextEncoder().encode(deflateTail).byteLength).toBeLessThanOrEqual(2048);
    expect(deflateTail.includes('\uFFFD')).toBe(false);
  });

  it('merges Local File Header and payload into a single blob.slice for standard extra fields (<= 128 B)', async () => {
    const storePoscar = 'CsPbBr3_store\n1.0\n5.8 0 0\n0 5.8 0\n0 0 5.8\nCs\n1\nDirect\n0 0 0\n';
    const deflateContcar =
      'CsPbBr3_deflate\n1.0\n5.85 0 0\n0 5.85 0\n0 0 5.85\nCs Pb Br\n1 1 3\nDirect\n' +
      '0.0 0.0 0.0\n0.5 0.5 0.5\n0.5 0.5 0.0\n0.5 0.0 0.5\n0.0 0.5 0.5\n'.repeat(4);

    const { bytes } = await buildTestZip([
      {
        name: 'VASP/relax/POSCAR',
        content: storePoscar,
        method: 0,
        localExtraLength: 0,
      },
      {
        name: 'VASP/relax/CONTCAR',
        content: deflateContcar,
        method: 8,
        localExtraLength: 36,
      },
    ]);

    const trackingBlob = new TrackingZipBlob(bytes);
    const index = await readZipIndex(trackingBlob);
    const storeEntry = index.entries.find((e) => e.path === 'VASP/relax/POSCAR')!;
    const deflateEntry = index.entries.find((e) => e.path === 'VASP/relax/CONTCAR')!;

    trackingBlob.slices.length = 0;
    const storeText = await extractZipEntryText(trackingBlob, storeEntry);
    expect(storeText).toBe(storePoscar);
    expect(trackingBlob.slices.length).toBe(1);

    trackingBlob.slices.length = 0;
    const deflateText = await extractZipEntryText(trackingBlob, deflateEntry);
    expect(deflateText).toBe(deflateContcar);
    expect(trackingBlob.slices.length).toBe(1);
  });

  it('automatically falls back to a second slice when localExtraLength exceeds 128 bytes', async () => {
    const storeTextExpected = 'STORE_LARGE_EXTRA_PAYLOAD\n'.repeat(12);
    const deflateTextExpected = 'DEFLATE_LARGE_EXTRA_PAYLOAD\n'.repeat(24);

    const { bytes } = await buildTestZip([
      {
        name: 'VASP/ext/POSCAR_STORE',
        content: storeTextExpected,
        method: 0,
        localExtraLength: 256,
      },
      {
        name: 'VASP/ext/CONTCAR_DEFLATE',
        content: deflateTextExpected,
        method: 8,
        localExtraLength: 300,
      },
    ]);

    const trackingBlob = new TrackingZipBlob(bytes);
    const index = await readZipIndex(trackingBlob);
    const storeEntry = index.entries.find((e) => e.path === 'VASP/ext/POSCAR_STORE')!;
    const deflateEntry = index.entries.find((e) => e.path === 'VASP/ext/CONTCAR_DEFLATE')!;

    trackingBlob.slices.length = 0;
    expect(await extractZipEntryText(trackingBlob, storeEntry)).toBe(storeTextExpected);
    expect(trackingBlob.slices.length).toBe(2);

    trackingBlob.slices.length = 0;
    expect(await extractZipEntryText(trackingBlob, deflateEntry)).toBe(deflateTextExpected);
    expect(trackingBlob.slices.length).toBe(2);
  });

  it('enforces maxUncompressedBytes limit on both declared size and spoofed DEFLATE expansion without OOM', async () => {
    expect(MAX_ZIP_INFLATE_BYTES).toBe(256 * 1024 * 1024);

    // Highly compressible 64 KB payload compressed with DEFLATE
    const bigPayload = 'A'.repeat(64 * 1024);
    const { bytes } = await buildTestZip([
      { name: 'proj/dos/DOSCAR_STORE', content: bigPayload, method: 0 },
      { name: 'proj/dos/DOSCAR_DEFLATE', content: bigPayload, method: 8 },
    ]);

    const blob = new Blob([bytes.buffer as ArrayBuffer]);
    const index = await readZipIndex(blob);
    const storeEntry = index.entries.find((e) => e.path === 'proj/dos/DOSCAR_STORE')!;
    const deflateEntry = index.entries.find((e) => e.path === 'proj/dos/DOSCAR_DEFLATE')!;

    // 1. Declared size exceeding cap fails immediately with structured ZipReaderError
    await expect(extractZipEntryBytes(blob, storeEntry, 1024)).rejects.toSatisfy(
      (err: unknown) => err instanceof ZipReaderError && err.code === 'CORRUPT_ARCHIVE',
    );
    await expect(extractZipEntryBytes(blob, deflateEntry, 1024)).rejects.toSatisfy(
      (err: unknown) => err instanceof ZipReaderError && err.code === 'CORRUPT_ARCHIVE',
    );

    // 2. Spoofed tiny uncompressedSize in entry metadata still trips streaming inflate cap
    const spoofedEntry = {
      ...deflateEntry,
      uncompressedSize: 128,
    };
    await expect(extractZipEntryBytes(blob, spoofedEntry, 4096)).rejects.toSatisfy(
      (err: unknown) => err instanceof ZipReaderError && err.code === 'CORRUPT_ARCHIVE',
    );
  });

  it('always releases reader and writer locks when DEFLATE stream throws or exceeds maxUncompressedBytes', async () => {
    const { bytes } = await buildTestZip([
      { name: 'proj/band/EIGENVAL', content: 'EIGENVAL_PAYLOAD_'.repeat(64), method: 8 },
    ]);
    const blob = new Blob([bytes.buffer as ArrayBuffer]);
    const index = await readZipIndex(blob);
    const entry = index.entries[0]!;

    const origDecompressionStream = globalThis.DecompressionStream;
    let mode: 'oversize' | 'error' = 'oversize';
    const readerReleaseSpy = vi.fn();
    const readerCancelSpy = vi.fn(async () => {});
    const writerReleaseSpy = vi.fn();

    class SpyDecompressionStream {
      readonly writable = {
        getWriter() {
          return {
            write: vi.fn(async () => {}),
            close: vi.fn(async () => {}),
            releaseLock: writerReleaseSpy,
          };
        },
      };
      readonly readable = {
        getReader() {
          let step = 0;
          return {
            read: vi.fn(async () => {
              if (mode === 'error') {
                throw new Error('Corrupted raw deflate block');
              }
              step += 1;
              if (step === 1) {
                return { value: new Uint8Array(2048), done: false };
              }
              return { value: undefined, done: true };
            }),
            cancel: readerCancelSpy,
            releaseLock: readerReleaseSpy,
          };
        },
      };
    }

    vi.stubGlobal('DecompressionStream', SpyDecompressionStream);
    try {
      // Case A: stream exceeds cap mid-inflate
      mode = 'oversize';
      await expect(
        extractZipEntryBytes(blob, { ...entry, uncompressedSize: 64 }, 512),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof ZipReaderError && err.code === 'CORRUPT_ARCHIVE',
      );
      expect(readerCancelSpy).toHaveBeenCalledTimes(1);
      expect(readerReleaseSpy).toHaveBeenCalledTimes(1);
      expect(writerReleaseSpy).toHaveBeenCalledTimes(1);

      // Case B: stream read throws error mid-inflate
      mode = 'error';
      readerCancelSpy.mockClear();
      readerReleaseSpy.mockClear();
      writerReleaseSpy.mockClear();
      await expect(extractZipEntryBytes(blob, entry)).rejects.toSatisfy(
        (err: unknown) => err instanceof ZipReaderError && err.code === 'CORRUPT_ARCHIVE',
      );
      expect(readerReleaseSpy).toHaveBeenCalledTimes(1);
      expect(writerReleaseSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.stubGlobal('DecompressionStream', origDecompressionStream);
    }
  });

  it('resolves exact local data ranges in O(1) for METHOD_STORE entries so callers can slice binary payloads directly', async () => {
    const wavecarPayload = new Uint8Array(4096);
    for (let i = 0; i < wavecarPayload.length; i++) {
      wavecarPayload[i] = (i * 31 + 7) & 0xff;
    }
    const deflatePayload = new TextEncoder().encode('DEFLATE_WAVECAR_SAMPLE_'.repeat(32));

    const { bytes, payloadRanges } = await buildTestZip([
      {
        name: 'study/band/WAVECAR',
        content: wavecarPayload,
        method: 0,
        localExtraLength: 24,
        cdExtraLength: 8,
      },
      {
        name: 'study/band_deflate/WAVECAR',
        content: deflatePayload,
        method: 8,
        localExtraLength: 12,
      },
    ]);

    const trackingBlob = new TrackingZipBlob(bytes);
    const index = await readZipIndex(trackingBlob);
    const storeEntry = index.entries.find((e) => e.path === 'study/band/WAVECAR')!;
    const deflateEntry = index.entries.find((e) => e.path === 'study/band_deflate/WAVECAR')!;

    trackingBlob.slices.length = 0;
    const storeRange = await resolveLocalEntryDataRange(trackingBlob, storeEntry);
    const expectedStoreRange = payloadRanges.get('study/band/WAVECAR')!;

    expect(storeRange.dataStart).toBe(expectedStoreRange.start);
    expect(storeRange.dataEnd).toBe(expectedStoreRange.end);
    expect(storeRange.dataEnd - storeRange.dataStart).toBe(wavecarPayload.byteLength);
    // Resolving the range must only read the 30-byte Local File Header, never the payload itself
    expect(trackingBlob.slices).toHaveLength(1);
    expect(trackingBlob.slices[0]!.end - trackingBlob.slices[0]!.start).toBe(30);

    // Direct O(1) Blob slice produces bit-exact payload bytes
    const realBlob = new Blob([bytes.buffer as ArrayBuffer]);
    const slicedBlob = realBlob.slice(storeRange.dataStart, storeRange.dataEnd);
    const slicedBytes = new Uint8Array(await slicedBlob.arrayBuffer());
    expect(slicedBytes).toEqual(wavecarPayload);

    // Also resolves compressed byte range for DEFLATE entries (callers inspect entry.compressionMethod)
    const deflateRange = await resolveLocalEntryDataRange(trackingBlob, deflateEntry);
    const expectedDeflateRange = payloadRanges.get('study/band_deflate/WAVECAR')!;
    expect(deflateRange.dataStart).toBe(expectedDeflateRange.start);
    expect(deflateRange.dataEnd).toBe(expectedDeflateRange.end);
    expect(deflateEntry.compressionMethod).toBe(8);
  });
});
