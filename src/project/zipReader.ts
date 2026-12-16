/**
 * Zero-dependency lazy ZIP archive reader built on `Blob.slice()` and native
 * `DecompressionStream('deflate-raw')`.
 *
 * Reads only the EOCD tail (<= 65,557 bytes) and Central Directory to index
 * arbitrarily large archives without decompressing untouched entries (such as
 * multi-hundred-MB VASP WAVECAR/CHGCAR files), then extracts individual files
 * on demand via exact Local File Header offsets.
 *
 * Architecture invariant: zero React, Three.js, DOM, Node.js, or WASM dependencies.
 */
import type {
  ZipBlobLike,
  ZipEntryRecord,
  ZipErrorCode,
  ZipIndexResult,
  ZipUnreadableReason,
} from './types';

const SIG_LOCAL_FILE_HEADER = 0x04034b50;
const SIG_CENTRAL_DIR_HEADER = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_EOCD_LOCATOR = 0x07064b50;

const EOCD_MIN_LENGTH = 22;
const EOCD_MAX_COMMENT = 0xffff;
const EOCD_MAX_TAIL = EOCD_MIN_LENGTH + EOCD_MAX_COMMENT; // 65,557 bytes
const LOCAL_HEADER_FIXED_SIZE = 30;
const LOCAL_EXTRA_PREFETCH_BYTES = 128;
const CENTRAL_DIR_FIXED_SIZE = 46;
const utf8Encoder = new TextEncoder();

const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const FLAG_ENCRYPTED = 0x0001;
const FLAG_UTF8_FILENAME = 0x0800;

const UINT16_MAX = 0xffff;
const UINT32_MAX = 0xffffffff;

export class ZipReaderError extends Error {
  readonly code: ZipErrorCode;

  constructor(code: ZipErrorCode, message: string) {
    super(message);
    this.name = 'ZipReaderError';
    this.code = code;
  }
}

/**
 * Normalize an archive path to forward slashes, strip leading `/` and `./`,
 * collapse duplicate slashes, and reject path traversal (`..`) or control chars.
 * Returns `null` if the path is unsafe or empty.
 */
export function normalizeArchivePath(rawPath: string): string | null {
  if (rawPath.length === 0) return null;
  // Reject NUL bytes and ASCII control characters
  for (let i = 0; i < rawPath.length; i++) {
    const code = rawPath.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return null;
    }
  }

  const unified = rawPath.replace(/\\/g, '/');
  const rawSegments = unified.split('/');
  const cleanSegments: string[] = [];

  for (const segment of rawSegments) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      return null;
    }
    cleanSegments.push(segment);
  }

  if (cleanSegments.length === 0) {
    return null;
  }
  return cleanSegments.join('/');
}

/**
 * Quick magic-bytes signature check for a ZIP archive (`PK\x03\x04` or empty `PK\x05\x06`).
 */
export async function isZipSignature(blob: ZipBlobLike): Promise<boolean> {
  if (blob.size < EOCD_MIN_LENGTH) return false;
  const headBuf = await blob.slice(0, 4).arrayBuffer();
  if (headBuf.byteLength < 4) return false;
  const sig = new DataView(headBuf).getUint32(0, true);
  return sig === SIG_LOCAL_FILE_HEADER || sig === SIG_EOCD;
}

function decodeEntryName(bytes: Uint8Array, flags: number): string {
  const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
  if ((flags & FLAG_UTF8_FILENAME) !== 0) {
    return utf8Decoder.decode(bytes);
  }
  // Many archive tools emit valid UTF-8 without setting bit 11; try strict UTF-8 first
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Fall back to byte-preserving Latin-1 decoding
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      out += String.fromCharCode(bytes[i]!);
    }
    return out;
  }
}

function findEocdOffset(view: DataView, byteLength: number): number {
  const maxStart = byteLength - EOCD_MIN_LENGTH;
  for (let pos = maxStart; pos >= 0; pos--) {
    if (view.getUint32(pos, true) !== SIG_EOCD) continue;
    const commentLen = view.getUint16(pos + 20, true);
    if (pos + EOCD_MIN_LENGTH + commentLen === byteLength) {
      return pos;
    }
  }
  return -1;
}

/**
 * Lazily index all file entries in a ZIP archive by reading only the EOCD tail
 * and Central Directory slice. Never decompresses any file payloads.
 *
 * - Rejects invalid signatures, truncated/corrupt archives, and archive-level ZIP64.
 * - Marks individual encrypted, unsupported-compression, or ZIP64-overflow entries as
 *   `readable: false` so healthy entries in the same archive remain accessible.
 */
export async function readZipIndex(blob: ZipBlobLike): Promise<ZipIndexResult> {
  if (blob.size < EOCD_MIN_LENGTH) {
    throw new ZipReaderError(
      'INVALID_SIGNATURE',
      'File is too small to be a valid ZIP archive.',
    );
  }

  const headValid = await isZipSignature(blob);
  if (!headValid) {
    throw new ZipReaderError(
      'INVALID_SIGNATURE',
      'File does not start with a valid ZIP header signature.',
    );
  }

  // Fast path: probe only the final 42 bytes (20-byte ZIP64 locator + 22-byte
  // comment-free EOCD) so standard archives never slice into preceding payloads.
  const fastTailLen = Math.min(blob.size, EOCD_MIN_LENGTH + 20);
  const fastTailBuffer = await blob
    .slice(blob.size - fastTailLen, blob.size)
    .arrayBuffer();
  let tailView = new DataView(fastTailBuffer);
  const fastCandidatePos = fastTailBuffer.byteLength - EOCD_MIN_LENGTH;
  let eocdPos = -1;

  if (
    fastCandidatePos >= 0 &&
    tailView.getUint32(fastCandidatePos, true) === SIG_EOCD &&
    tailView.getUint16(fastCandidatePos + 20, true) === 0
  ) {
    eocdPos = fastCandidatePos;
  } else {
    const tailStart = Math.max(0, blob.size - EOCD_MAX_TAIL);
    const tailBuffer = await blob.slice(tailStart, blob.size).arrayBuffer();
    tailView = new DataView(tailBuffer);
    eocdPos = findEocdOffset(tailView, tailBuffer.byteLength);
  }

  if (eocdPos < 0) {
    throw new ZipReaderError(
      'INVALID_SIGNATURE',
      'ZIP End of Central Directory (EOCD) record was not found.',
    );
  }

  // Detect ZIP64 EOCD Locator immediately preceding EOCD
  if (
    eocdPos >= 20 &&
    tailView.getUint32(eocdPos - 20, true) === SIG_ZIP64_EOCD_LOCATOR
  ) {
    throw new ZipReaderError(
      'ZIP64_UNSUPPORTED',
      'ZIP64 archives are not supported. Please split or re-pack into a standard ZIP archive.',
    );
  }

  const diskNumber = tailView.getUint16(eocdPos + 4, true);
  const cdStartDisk = tailView.getUint16(eocdPos + 6, true);
  const entriesOnDisk = tailView.getUint16(eocdPos + 8, true);
  const totalEntries = tailView.getUint16(eocdPos + 10, true);
  const cdSize = tailView.getUint32(eocdPos + 12, true);
  const cdOffset = tailView.getUint32(eocdPos + 16, true);

  if (
    diskNumber === UINT16_MAX ||
    cdStartDisk === UINT16_MAX ||
    entriesOnDisk === UINT16_MAX ||
    totalEntries === UINT16_MAX ||
    cdSize === UINT32_MAX ||
    cdOffset === UINT32_MAX
  ) {
    throw new ZipReaderError(
      'ZIP64_UNSUPPORTED',
      'ZIP64 archive fields detected. Standard 32-bit ZIP archives are required.',
    );
  }

  if (diskNumber !== 0 || cdStartDisk !== 0) {
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      'Multi-disk spanned ZIP archives are not supported.',
    );
  }

  if (totalEntries === 0) {
    return {
      entries: [],
      totalEntryCount: 0,
      unreadableEntryCount: 0,
      skippedUnsafePathCount: 0,
    };
  }

  const cdEnd = cdOffset + cdSize;
  if (cdOffset > blob.size || cdEnd > blob.size || cdSize < CENTRAL_DIR_FIXED_SIZE) {
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      'ZIP Central Directory range exceeds archive bounds.',
    );
  }

  const cdBuffer = await blob.slice(cdOffset, cdEnd).arrayBuffer();
  if (cdBuffer.byteLength < cdSize) {
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      'ZIP Central Directory slice was truncated.',
    );
  }

  const cdView = new DataView(cdBuffer);
  const cdBytes = new Uint8Array(cdBuffer);
  const entries: ZipEntryRecord[] = [];
  let cursor = 0;
  let unreadableEntryCount = 0;
  let skippedUnsafePathCount = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + CENTRAL_DIR_FIXED_SIZE > cdBytes.byteLength) {
      throw new ZipReaderError(
        'CORRUPT_ARCHIVE',
        'Unexpected end of ZIP Central Directory.',
      );
    }

    const sig = cdView.getUint32(cursor, true);
    if (sig !== SIG_CENTRAL_DIR_HEADER) {
      throw new ZipReaderError(
        'CORRUPT_ARCHIVE',
        `Invalid Central Directory signature at entry ${i}.`,
      );
    }

    const generalPurposeFlags = cdView.getUint16(cursor + 8, true);
    const compressionMethod = cdView.getUint16(cursor + 10, true);
    const crc32 = cdView.getUint32(cursor + 16, true);
    const compressedSize = cdView.getUint32(cursor + 20, true);
    const uncompressedSize = cdView.getUint32(cursor + 24, true);
    const fileNameLength = cdView.getUint16(cursor + 28, true);
    const extraFieldLength = cdView.getUint16(cursor + 30, true);
    const commentLength = cdView.getUint16(cursor + 32, true);
    const localHeaderOffset = cdView.getUint32(cursor + 42, true);

    const recordEnd =
      cursor + CENTRAL_DIR_FIXED_SIZE + fileNameLength + extraFieldLength + commentLength;
    if (recordEnd > cdBytes.byteLength) {
      throw new ZipReaderError(
        'CORRUPT_ARCHIVE',
        `Truncated Central Directory record at entry ${i}.`,
      );
    }

    const nameBytes = cdBytes.subarray(
      cursor + CENTRAL_DIR_FIXED_SIZE,
      cursor + CENTRAL_DIR_FIXED_SIZE + fileNameLength,
    );
    const rawName = decodeEntryName(nameBytes, generalPurposeFlags);
    cursor = recordEnd;

    // Skip explicit directory entries (trailing slash)
    if (rawName.endsWith('/') || rawName.endsWith('\\')) {
      continue;
    }

    const normalizedPath = normalizeArchivePath(rawName);
    if (normalizedPath === null) {
      skippedUnsafePathCount++;
      continue;
    }

    let readable = true;
    let unreadableReason: ZipUnreadableReason | null = null;

    if (
      compressedSize === UINT32_MAX ||
      uncompressedSize === UINT32_MAX ||
      localHeaderOffset === UINT32_MAX
    ) {
      readable = false;
      unreadableReason = 'zip64-entry';
    } else if ((generalPurposeFlags & FLAG_ENCRYPTED) !== 0) {
      readable = false;
      unreadableReason = 'encrypted';
    } else if (
      compressionMethod !== METHOD_STORE &&
      compressionMethod !== METHOD_DEFLATE
    ) {
      readable = false;
      unreadableReason = 'unsupported-compression';
    }

    if (!readable) {
      unreadableEntryCount++;
    }

    entries.push({
      path: normalizedPath,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      generalPurposeFlags,
      crc32,
      fileNameByteLength: fileNameLength,
      readable,
      unreadableReason,
    });
  }

  return {
    entries,
    totalEntryCount: entries.length,
    unreadableEntryCount,
    skippedUnsafePathCount,
  };
}

/**
 * Maximum decompressed byte size allowed for single-entry full-buffer extraction
 * (`extractZipEntryBytes` / `extractZipEntryText`, 256 MB). Large VASP files such as
 * `PROCAR` and `OUTCAR` use `extractZipEntryStream` / `extractZipEntryTailText` instead.
 */
export const MAX_ZIP_INFLATE_BYTES = 256 * 1024 * 1024;

async function inflateRawBytes(
  compressed: Uint8Array,
  maxOutputBytes: number = MAX_ZIP_INFLATE_BYTES,
): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new ZipReaderError(
      'UNSUPPORTED_RUNTIME',
      'Native DecompressionStream is not available in this environment.',
    );
  }

  const safeMaxBytes =
    Number.isFinite(maxOutputBytes) && maxOutputBytes > 0
      ? Math.floor(maxOutputBytes)
      : MAX_ZIP_INFLATE_BYTES;

  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();

  // Copy into a dedicated ArrayBuffer-backed Uint8Array for strict BufferSource typing
  const payload = new Uint8Array(compressed.byteLength);
  payload.set(compressed);

  const writePromise = (async () => {
    try {
      await writer.write(payload);
      await writer.close();
    } catch (err) {
      try {
        await writer.abort(err);
      } catch {
        // Ignore secondary abort failure; reader will surface the decompression error
      }
    } finally {
      try {
        writer.releaseLock();
      } catch {
        // Ignore if writer lock was already released
      }
    }
  })();

  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        totalLength += value.byteLength;
        if (totalLength > safeMaxBytes) {
          throw new ZipReaderError(
            'CORRUPT_ARCHIVE',
            `Decompressed ZIP entry exceeds maximum allowed size (${safeMaxBytes} bytes).`,
          );
        }
        chunks.push(value);
      }
    }
    await writePromise;
  } catch (err) {
    try {
      await reader.cancel(err);
    } catch {
      // Ignore secondary cancel failures when stream already closed or errored
    }
    if (err instanceof ZipReaderError) {
      throw err;
    }
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      `Failed to decompress DEFLATE entry: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    reader.releaseLock();
    await writePromise.catch(() => {});
  }

  let output: Uint8Array;
  try {
    output = new Uint8Array(totalLength);
  } catch (err) {
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      `Failed to allocate decompressed buffer (${totalLength} bytes): ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

const DEFAULT_STREAM_CHUNK_BYTES = 256 * 1024;
const DEFAULT_HEAD_TEXT_BYTES = 128 * 1024;
const DEFAULT_TAIL_TEXT_BYTES = 256 * 1024;

export interface LocalEntryDataRange {
  readonly dataStart: number;
  readonly dataEnd: number;
}

function assertEntryReadable(entry: ZipEntryRecord): void {
  if (entry.readable) return;
  if (entry.unreadableReason === 'encrypted') {
    throw new ZipReaderError(
      'ENCRYPTED_ENTRY',
      `Entry "${entry.path}" is encrypted and cannot be extracted.`,
    );
  }
  if (entry.unreadableReason === 'zip64-entry') {
    throw new ZipReaderError(
      'ZIP64_UNSUPPORTED',
      `Entry "${entry.path}" requires ZIP64 offsets or sizes which are not supported.`,
    );
  }
  throw new ZipReaderError(
    'UNSUPPORTED_COMPRESSION',
    `Entry "${entry.path}" uses unsupported compression method ${entry.compressionMethod}.`,
  );
}

/**
 * Resolve the exact payload byte range `[dataStart, dataEnd)` inside a ZIP archive
 * by reading only the 30-byte Local File Header. Enables O(1) `blob.slice(dataStart, dataEnd)`
 * random access for uncompressed `METHOD_STORE (0)` entries such as `WAVECAR`.
 */
export async function resolveLocalEntryDataRange(
  blob: ZipBlobLike,
  entry: ZipEntryRecord,
): Promise<LocalEntryDataRange> {
  assertEntryReadable(entry);

  if (entry.localHeaderOffset + LOCAL_HEADER_FIXED_SIZE > blob.size) {
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      `Local File Header for "${entry.path}" lies outside archive bounds.`,
    );
  }

  const localBuf = await blob
    .slice(entry.localHeaderOffset, entry.localHeaderOffset + LOCAL_HEADER_FIXED_SIZE)
    .arrayBuffer();
  if (localBuf.byteLength < LOCAL_HEADER_FIXED_SIZE) {
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      `Truncated Local File Header for "${entry.path}".`,
    );
  }

  const localView = new DataView(localBuf);
  const localSig = localView.getUint32(0, true);
  if (localSig !== SIG_LOCAL_FILE_HEADER) {
    throw new ZipReaderError(
      'INVALID_SIGNATURE',
      `Invalid Local File Header signature for "${entry.path}".`,
    );
  }

  const localNameLen = localView.getUint16(26, true);
  const localExtraLen = localView.getUint16(28, true);
  const dataStart =
    entry.localHeaderOffset + LOCAL_HEADER_FIXED_SIZE + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;

  if (dataStart > blob.size || dataEnd > blob.size) {
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      `Compressed payload for "${entry.path}" exceeds archive bounds.`,
    );
  }

  return { dataStart, dataEnd };
}

function createSliceReadableStream(
  blob: ZipBlobLike,
  dataStart: number,
  dataEnd: number,
  chunkSize: number,
): ReadableStream<Uint8Array> {
  const sliced = blob.slice(dataStart, dataEnd);
  if (typeof sliced.stream === 'function') {
    return sliced.stream();
  }

  let cursor = dataStart;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cursor >= dataEnd) {
        controller.close();
        return;
      }
      const next = Math.min(dataEnd, cursor + chunkSize);
      const buf = await blob.slice(cursor, next).arrayBuffer();
      cursor = next;
      if (buf.byteLength > 0) {
        controller.enqueue(new Uint8Array(buf));
      }
      if (cursor >= dataEnd) {
        controller.close();
      }
    },
  });
}

function decodeHeadUtf8Bytes(bytes: Uint8Array, mayBeTruncated: boolean): string {
  let endOffset = bytes.length;
  if (mayBeTruncated && endOffset > 0) {
    // Walk back past trailing continuation bytes (10xxxxxx) to inspect the lead byte
    let leadIndex = endOffset - 1;
    let continuationCount = 0;
    while (leadIndex >= 0 && (bytes[leadIndex]! & 0xc0) === 0x80 && continuationCount < 3) {
      leadIndex -= 1;
      continuationCount += 1;
    }
    if (leadIndex >= 0) {
      const lead = bytes[leadIndex]!;
      let expectedLength = 1;
      if ((lead & 0xe0) === 0xc0) expectedLength = 2;
      else if ((lead & 0xf0) === 0xe0) expectedLength = 3;
      else if ((lead & 0xf8) === 0xf0) expectedLength = 4;

      if (expectedLength > 1 && endOffset - leadIndex < expectedLength) {
        endOffset = leadIndex;
      }
    }
  }
  const view = endOffset < bytes.length ? bytes.subarray(0, endOffset) : bytes;
  const text = new TextDecoder('utf-8', { fatal: false }).decode(view);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function decodeTailUtf8Bytes(bytes: Uint8Array, mayBeMidChar: boolean): string {
  let startOffset = 0;
  if (mayBeMidChar) {
    // Skip any leading UTF-8 continuation bytes (10xxxxxx) created by a mid-character tail cut
    while (startOffset < bytes.length && (bytes[startOffset]! & 0xc0) === 0x80) {
      startOffset += 1;
    }
  }
  const view = startOffset > 0 ? bytes.subarray(startOffset) : bytes;
  const text = new TextDecoder('utf-8', { fatal: false }).decode(view);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Extract raw decompressed bytes for a single indexed entry using a single merged
 * `Blob.slice()` prefetch covering the Local File Header, filename, up to 128 bytes
 * of extra field, and compressed payload. Falls back automatically to a second exact
 * slice only when `localExtraLen > 128` or the actual payload extends past the prefetch.
 */
export async function extractZipEntryBytes(
  blob: ZipBlobLike,
  entry: ZipEntryRecord,
  maxUncompressedBytes: number = MAX_ZIP_INFLATE_BYTES,
): Promise<Uint8Array> {
  assertEntryReadable(entry);

  const safeMaxBytes =
    Number.isFinite(maxUncompressedBytes) && maxUncompressedBytes > 0
      ? Math.floor(maxUncompressedBytes)
      : MAX_ZIP_INFLATE_BYTES;

  if (entry.uncompressedSize > safeMaxBytes) {
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      `ZIP entry "${entry.path}" declared size (${entry.uncompressedSize} bytes) exceeds maximum allowed size (${safeMaxBytes} bytes).`,
    );
  }

  if (entry.localHeaderOffset + LOCAL_HEADER_FIXED_SIZE > blob.size) {
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      `Local File Header for "${entry.path}" lies outside archive bounds.`,
    );
  }

  const estimatedNameByteLen =
    typeof entry.fileNameByteLength === 'number' && entry.fileNameByteLength >= 0
      ? entry.fileNameByteLength
      : utf8Encoder.encode(entry.path).byteLength;

  const prefetchEnd = Math.min(
    blob.size,
    entry.localHeaderOffset +
      LOCAL_HEADER_FIXED_SIZE +
      estimatedNameByteLen +
      LOCAL_EXTRA_PREFETCH_BYTES +
      entry.compressedSize,
  );

  const prefetchBuf = await blob.slice(entry.localHeaderOffset, prefetchEnd).arrayBuffer();
  if (prefetchBuf.byteLength < LOCAL_HEADER_FIXED_SIZE) {
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      `Truncated Local File Header for "${entry.path}".`,
    );
  }

  const localView = new DataView(prefetchBuf);
  const localSig = localView.getUint32(0, true);
  if (localSig !== SIG_LOCAL_FILE_HEADER) {
    throw new ZipReaderError(
      'INVALID_SIGNATURE',
      `Invalid Local File Header signature for "${entry.path}".`,
    );
  }

  const localNameLen = localView.getUint16(26, true);
  const localExtraLen = localView.getUint16(28, true);
  const relDataStart = LOCAL_HEADER_FIXED_SIZE + localNameLen + localExtraLen;
  const dataStart = entry.localHeaderOffset + relDataStart;
  const dataEnd = dataStart + entry.compressedSize;

  if (dataStart > blob.size || dataEnd > blob.size) {
    throw new ZipReaderError(
      'CORRUPT_ARCHIVE',
      `Compressed payload for "${entry.path}" exceeds archive bounds.`,
    );
  }

  if (entry.compressedSize === 0 && entry.uncompressedSize === 0) {
    return new Uint8Array(0);
  }

  const relDataEnd = relDataStart + entry.compressedSize;
  let compressedBytes: Uint8Array;
  let ownsBuffer = false;

  if (relDataEnd <= prefetchBuf.byteLength) {
    compressedBytes = new Uint8Array(prefetchBuf, relDataStart, entry.compressedSize);
  } else {
    const compressedBuf = await blob.slice(dataStart, dataEnd).arrayBuffer();
    if (compressedBuf.byteLength < entry.compressedSize) {
      throw new ZipReaderError(
        'CORRUPT_ARCHIVE',
        `Compressed payload for "${entry.path}" was truncated.`,
      );
    }
    compressedBytes = new Uint8Array(compressedBuf);
    ownsBuffer = true;
  }

  if (entry.compressionMethod === METHOD_STORE) {
    if (compressedBytes.byteLength > safeMaxBytes) {
      throw new ZipReaderError(
        'CORRUPT_ARCHIVE',
        `ZIP entry "${entry.path}" exceeds maximum allowed size (${safeMaxBytes} bytes).`,
      );
    }
    // Return a right-sized buffer copy when sliced from a larger prefetch buffer
    return ownsBuffer ? compressedBytes : compressedBytes.slice();
  }

  if (entry.compressionMethod === METHOD_DEFLATE) {
    return inflateRawBytes(compressedBytes, safeMaxBytes);
  }

  throw new ZipReaderError(
    'UNSUPPORTED_COMPRESSION',
    `Entry "${entry.path}" uses unsupported compression method ${entry.compressionMethod}.`,
  );
}

/**
 * Extract a single ZIP entry as a low-memory async byte stream.
 * - Method 0 (STORE): slices and yields `chunkSize` windows directly from `blob`.
 * - Method 8 (DEFLATE): pipes `blob.slice().stream()` through native
 *   `DecompressionStream('deflate-raw')` without buffering the whole entry in RAM.
 */
export async function* extractZipEntryStream(
  blob: ZipBlobLike,
  entry: ZipEntryRecord,
  chunkSize: number = DEFAULT_STREAM_CHUNK_BYTES,
): AsyncIterable<Uint8Array> {
  const safeChunkSize = Math.max(1024, Math.floor(chunkSize));
  const { dataStart, dataEnd } = await resolveLocalEntryDataRange(blob, entry);

  if (entry.compressedSize === 0 && entry.uncompressedSize === 0) {
    return;
  }

  if (entry.compressionMethod === METHOD_STORE) {
    let cursor = dataStart;
    while (cursor < dataEnd) {
      const next = Math.min(dataEnd, cursor + safeChunkSize);
      const buf = await blob.slice(cursor, next).arrayBuffer();
      cursor = next;
      if (buf.byteLength > 0) {
        yield new Uint8Array(buf);
      }
    }
    return;
  }

  if (entry.compressionMethod === METHOD_DEFLATE) {
    if (typeof DecompressionStream !== 'function') {
      throw new ZipReaderError(
        'UNSUPPORTED_RUNTIME',
        'Native DecompressionStream is not available in this environment.',
      );
    }

    const compressedStream = createSliceReadableStream(blob, dataStart, dataEnd, safeChunkSize);
    const decompressedStream = compressedStream.pipeThrough(
      new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>,
    );
    const reader = decompressedStream.getReader();

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          yield value;
        }
      }
    } catch (err) {
      if (err instanceof ZipReaderError) throw err;
      throw new ZipReaderError(
        'CORRUPT_ARCHIVE',
        `Failed to stream-decompress DEFLATE entry "${entry.path}": ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      try {
        await reader.cancel();
      } catch {
        // Ignore secondary cancel failures when stream already closed or errored
      }
      reader.releaseLock();
    }
    return;
  }

  throw new ZipReaderError(
    'UNSUPPORTED_COMPRESSION',
    `Entry "${entry.path}" uses unsupported compression method ${entry.compressionMethod}.`,
  );
}

/**
 * Extract only the leading `headBytes` (default 128 KB) of a ZIP entry as UTF-8 text.
 * - Method 0 (STORE): slices only the head byte range directly without reading trailing bytes.
 * - Method 8 (DEFLATE): pulls from `extractZipEntryStream` and cancels decompression
 *   immediately once `headBytes` have been collected.
 */
export async function extractZipEntryHeadText(
  blob: ZipBlobLike,
  entry: ZipEntryRecord,
  headBytes: number = DEFAULT_HEAD_TEXT_BYTES,
): Promise<string> {
  const maxHead = Math.max(1, Math.floor(headBytes));
  const { dataStart, dataEnd } = await resolveLocalEntryDataRange(blob, entry);

  if (entry.compressedSize === 0 && entry.uncompressedSize === 0) {
    return '';
  }

  if (entry.compressionMethod === METHOD_STORE) {
    const headEnd = Math.min(dataEnd, dataStart + maxHead);
    const buf = await blob.slice(dataStart, headEnd).arrayBuffer();
    return decodeHeadUtf8Bytes(new Uint8Array(buf), headEnd < dataEnd);
  }

  if (entry.compressionMethod === METHOD_DEFLATE) {
    const collected: Uint8Array[] = [];
    let totalBytes = 0;
    let truncated = false;

    for await (const chunk of extractZipEntryStream(
      blob,
      entry,
      Math.min(DEFAULT_STREAM_CHUNK_BYTES, Math.max(16 * 1024, maxHead)),
    )) {
      if (chunk.byteLength === 0) continue;
      const remaining = maxHead - totalBytes;
      if (chunk.byteLength >= remaining) {
        if (remaining > 0) {
          const slice = new Uint8Array(remaining);
          slice.set(chunk.subarray(0, remaining));
          collected.push(slice);
          totalBytes += remaining;
        }
        if (chunk.byteLength > remaining || entry.uncompressedSize > maxHead) {
          truncated = true;
        }
        break;
      }
      collected.push(chunk);
      totalBytes += chunk.byteLength;
    }

    if (totalBytes === 0) return '';
    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of collected) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return decodeHeadUtf8Bytes(merged, truncated);
  }

  throw new ZipReaderError(
    'UNSUPPORTED_COMPRESSION',
    `Entry "${entry.path}" uses unsupported compression method ${entry.compressionMethod}.`,
  );
}

/**
 * Extract only the trailing `tailBytes` (default 256 KB) of a ZIP entry as UTF-8 text.
 * - Method 0 (STORE): slices only the tail byte range directly without reading earlier bytes.
 * - Method 8 (DEFLATE): streams decompression through a bounded `tailBytes` sliding window
 *   so arbitrarily large `OUTCAR` files never accumulate full text in memory.
 */
export async function extractZipEntryTailText(
  blob: ZipBlobLike,
  entry: ZipEntryRecord,
  tailBytes: number = DEFAULT_TAIL_TEXT_BYTES,
): Promise<string> {
  const maxTail = Math.max(1, Math.floor(tailBytes));
  const { dataStart, dataEnd } = await resolveLocalEntryDataRange(blob, entry);

  if (entry.compressedSize === 0 && entry.uncompressedSize === 0) {
    return '';
  }

  if (entry.compressionMethod === METHOD_STORE) {
    const tailStart = Math.max(dataStart, dataEnd - maxTail);
    const buf = await blob.slice(tailStart, dataEnd).arrayBuffer();
    return decodeTailUtf8Bytes(new Uint8Array(buf), tailStart > dataStart);
  }

  if (entry.compressionMethod === METHOD_DEFLATE) {
    const windowChunks: Uint8Array[] = [];
    let windowLength = 0;
    let truncated = false;

    for await (const chunk of extractZipEntryStream(blob, entry)) {
      if (chunk.byteLength === 0) continue;

      if (chunk.byteLength >= maxTail) {
        windowChunks.length = 0;
        // Copy only the last `maxTail` bytes so the larger chunk can be GC'd
        const slice = new Uint8Array(maxTail);
        slice.set(chunk.subarray(chunk.byteLength - maxTail));
        windowChunks.push(slice);
        windowLength = maxTail;
        truncated = true;
        continue;
      }

      windowChunks.push(chunk);
      windowLength += chunk.byteLength;

      while (windowLength > maxTail && windowChunks.length > 0) {
        truncated = true;
        const overflow = windowLength - maxTail;
        const head = windowChunks[0]!;
        if (head.byteLength <= overflow) {
          windowChunks.shift();
          windowLength -= head.byteLength;
        } else {
          windowChunks[0] = head.subarray(overflow);
          windowLength -= overflow;
        }
      }
    }

    if (windowLength === 0) return '';
    const merged = new Uint8Array(windowLength);
    let offset = 0;
    for (const chunk of windowChunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return decodeTailUtf8Bytes(merged, truncated);
  }

  throw new ZipReaderError(
    'UNSUPPORTED_COMPRESSION',
    `Entry "${entry.path}" uses unsupported compression method ${entry.compressionMethod}.`,
  );
}

/**
 * Extract a single ZIP entry on demand and decode it as UTF-8 text (stripping
 * any leading UTF-8 BOM).
 */
export async function extractZipEntryText(
  blob: ZipBlobLike,
  entry: ZipEntryRecord,
  maxUncompressedBytes: number = MAX_ZIP_INFLATE_BYTES,
): Promise<string> {
  const bytes = await extractZipEntryBytes(blob, entry, maxUncompressedBytes);
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
